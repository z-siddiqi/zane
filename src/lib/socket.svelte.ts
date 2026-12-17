import { isRecord, parseJsonMessage, type JsonObject } from "../../shared/json";
import type { Method, Params, Results } from "../../services/anchor/src/rpc/methods";

const HEARTBEAT_INTERVAL = 30_000;
const HEARTBEAT_TIMEOUT = 10_000;
const RESUME_HEALTH_TIMEOUT = 5_000;
const RECONNECT_DELAY = 2_000;
const REQUEST_TIMEOUT = 60_000;
const PAGE_CLIENT_ID = typeof window === "undefined" ? null : randomId();

/** UUID where available; `crypto.randomUUID` is missing outside secure contexts (plain-HTTP LAN). */
function randomId(): string {
  const fallback = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return typeof crypto?.randomUUID === "function" ? crypto.randomUUID() : fallback;
}

/** A request was sent but we lost its reply. Retrying can duplicate work. */
export class DeliveryUnknownError extends Error {}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

class SocketStore {
  status = $state<"disconnected" | "connecting" | "connected" | "reconnecting" | "error">("disconnected");
  error = $state<string | null>(null);

  #socket: WebSocket | null = null;
  #url = "";
  #messageHandlers = new Set<(msg: JsonObject) => void>();
  #connectHandlers = new Set<() => void>();
  #heartbeatInterval: ReturnType<typeof setInterval> | null = null;
  #heartbeatTimeout: ReturnType<typeof setTimeout> | null = null;
  #reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
  #rpcIdCounter = 0;
  #pendingRpc = new Map<string, PendingRpc>();

  constructor() {
    if (typeof window === "undefined") return;
    const events = new AbortController();
    const { signal } = events;
    window.addEventListener("pagehide", () => this.#suspendPage(), { signal });
    window.addEventListener("pageshow", () => this.#resumePage(), { signal });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") this.#resumePage();
    }, { signal });
    import.meta.hot?.dispose(() => {
      events.abort();
      this.disconnect();
    });
  }

  get isHealthy() {
    return this.status === "connected" && this.#socket?.readyState === WebSocket.OPEN;
  }

  /** Same-origin connections to Orbit carry the session cookie; local Anchor needs `?token=` in the URL. */
  connect(url: string) {
    this.#cleanup();

    const trimmed = url.trim();
    this.#url = trimmed;
    if (!trimmed) {
      this.status = "error";
      this.error = "No server URL configured. Set one in Settings.";
      return;
    }

    this.status = "connecting";
    this.error = null;

    try {
      const wsUrl = new URL(trimmed);
      if (PAGE_CLIENT_ID) wsUrl.searchParams.set("clientId", PAGE_CLIENT_ID);
      this.#socket = new WebSocket(wsUrl);
    } catch {
      this.status = "error";
      this.error = `Invalid URL: ${trimmed}`;
      return;
    }

    this.#socket.onopen = () => {
      this.status = "connected";
      this.error = null;
      this.#startHeartbeat();
      for (const handler of this.#connectHandlers) {
        handler();
      }
    };

    this.#socket.onclose = (event) => {
      this.#stopHeartbeat();
      this.#socket = null;
      this.#rejectPending();

      this.status = "reconnecting";
      this.error = event.reason || "Connection lost";
      this.#scheduleReconnect();
    };

    this.#socket.onerror = () => {
      if (this.status === "connecting") {
        this.error = "Failed to connect";
      }
    };

    this.#socket.onmessage = (event) => {
      if (event.data === '{"type":"pong"}') {
        this.#clearHeartbeatTimeout();
        return;
      }

      const msg = parseJsonMessage(event.data);
      if (!msg) return;
      if (msg.method === undefined && msg.type === undefined && msg.id != null) {
        this.#settle(msg);
        return;
      }
      for (const handler of this.#messageHandlers) handler(msg);
    };
  }

  disconnect() {
    this.#url = "";
    this.#cleanup();
    this.status = "disconnected";
    this.error = null;
  }

  /** Calls a Zane method; its name, params and result are checked against Anchor's at compile time. */
  request<M extends Method>(method: M, ...[params]: {} extends Params<M> ? [Params<M>?] : [Params<M>]): Promise<Results[M]> {
    const id = `${PAGE_CLIENT_ID ?? "rpc"}:${++this.#rpcIdCounter}`;
    return new Promise<Results[M]>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.#pendingRpc.delete(id);
        reject(new DeliveryUnknownError(`${method} timed out`));
      }, REQUEST_TIMEOUT);
      this.#pendingRpc.set(id, { resolve: (value) => resolve(value as Results[M]), reject, timeout });
      if (!this.send({ id, method, params: params ?? {} })) {
        clearTimeout(timeout);
        this.#pendingRpc.delete(id);
        reject(new Error("Not connected"));
      }
    });
  }

  /** Anchor and Orbit events. RPC replies go only to the caller. */
  onMessage(handler: (msg: JsonObject) => void) {
    this.#messageHandlers.add(handler);
    return () => this.#messageHandlers.delete(handler);
  }

  onConnect(handler: () => void) {
    this.#connectHandlers.add(handler);
    if (this.status === "connected") handler();
    return () => this.#connectHandlers.delete(handler);
  }

  send(message: JsonObject): boolean {
    if (!this.#socket || this.#socket.readyState !== WebSocket.OPEN) return false;
    try {
      this.#socket.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  #settle(msg: JsonObject) {
    const id = String(msg.id);
    const pending = this.#pendingRpc.get(id);
    if (!pending) return;
    this.#pendingRpc.delete(id);
    clearTimeout(pending.timeout);
    if (msg.error) {
      const message = isRecord(msg.error) ? msg.error.message : null;
      pending.reject(new Error(typeof message === "string" ? message : "Request failed"));
    } else {
      pending.resolve(msg.result);
    }
  }

  #rejectPending() {
    for (const { reject, timeout } of this.#pendingRpc.values()) {
      clearTimeout(timeout);
      reject(new DeliveryUnknownError("Connection closed"));
    }
    this.#pendingRpc.clear();
  }

  #suspendPage() {
    this.#cleanup();
    this.status = "disconnected";
  }

  #resumePage() {
    if (!this.#url) return;

    if (this.#socket?.readyState === WebSocket.OPEN) {
      this.#ping(RESUME_HEALTH_TIMEOUT);
      return;
    }
    if (this.#socket?.readyState !== WebSocket.CONNECTING) {
      this.connect(this.#url);
    }
  }

  #ping(timeout: number) {
    const socket = this.#socket;
    if (socket?.readyState !== WebSocket.OPEN) return;
    this.#clearHeartbeatTimeout();
    if (!this.send({ type: "ping" })) {
      socket.close();
      return;
    }
    this.#heartbeatTimeout = setTimeout(() => socket.close(), timeout);
  }

  #startHeartbeat() {
    this.#stopHeartbeat();
    this.#heartbeatInterval = setInterval(() => this.#ping(HEARTBEAT_TIMEOUT), HEARTBEAT_INTERVAL);
  }

  #stopHeartbeat() {
    if (this.#heartbeatInterval) {
      clearInterval(this.#heartbeatInterval);
      this.#heartbeatInterval = null;
    }
    this.#clearHeartbeatTimeout();
  }

  #clearHeartbeatTimeout() {
    if (this.#heartbeatTimeout) {
      clearTimeout(this.#heartbeatTimeout);
      this.#heartbeatTimeout = null;
    }
  }

  #scheduleReconnect() {
    if (this.#reconnectTimeout) return;
    this.#reconnectTimeout = setTimeout(() => {
      this.#reconnectTimeout = null;
      if (this.#url) this.connect(this.#url);
    }, RECONNECT_DELAY);
  }

  #cleanup() {
    if (this.#reconnectTimeout) clearTimeout(this.#reconnectTimeout);
    this.#reconnectTimeout = null;
    this.#stopHeartbeat();
    this.#rejectPending();
    if (this.#socket) {
      this.#socket.onopen = null;
      this.#socket.onclose = null;
      this.#socket.onerror = null;
      this.#socket.onmessage = null;
      if (this.#socket.readyState === WebSocket.OPEN || this.#socket.readyState === WebSocket.CONNECTING) {
        this.#socket.close();
      }
      this.#socket = null;
    }
  }
}

export const socket = new SocketStore();
