import type { ConnectionStatus, RpcMessage } from "./types";
const HEARTBEAT_INTERVAL = 30_000;
const HEARTBEAT_TIMEOUT = 10_000;
const RESUME_HEALTH_TIMEOUT = 5_000;
const RECONNECT_DELAY = 2_000;
const REQUEST_TIMEOUT = 60_000;
const PAGE_CLIENT_ID = typeof window === "undefined" ? null : randomId();

function getClientId(): string | null {
  return PAGE_CLIENT_ID;
}

/** UUID where available; `crypto.randomUUID` is missing outside secure contexts (plain-HTTP LAN). */
export function randomId(): string {
  const fallback = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return typeof crypto?.randomUUID === "function" ? crypto.randomUUID() : fallback;
}

interface RpcErrorOptions {
  code?: number;
  deliveryUnknown?: boolean;
}

export class RpcError extends Error {
  readonly code?: number;
  readonly deliveryUnknown: boolean;

  constructor(message: string, options: RpcErrorOptions = {}) {
    super(message);
    this.name = "RpcError";
    this.code = options.code;
    this.deliveryUnknown = options.deliveryUnknown ?? false;
  }
}

/** A connection failure; only requests that weren't sent can be retried safely. */
export class ConnectionError extends RpcError {
  constructor(message: string, options: RpcErrorOptions = {}) {
    super(message, options);
    this.name = "ConnectionError";
  }
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

class SocketStore {
  status = $state<ConnectionStatus>("disconnected");
  error = $state<string | null>(null);

  #socket: WebSocket | null = null;
  #url = "";
  #getToken: () => string | null = () => null;
  #messageHandlers = new Set<(msg: RpcMessage) => void>();
  #connectHandlers = new Set<() => void>();
  #protocolHandlers = new Set<(msg: Record<string, unknown>) => void>();
  #heartbeatInterval: ReturnType<typeof setInterval> | null = null;
  #heartbeatTimeout: ReturnType<typeof setTimeout> | null = null;
  #reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
  #intentionalDisconnect = false;
  #subscribedThreads = new Set<string>();
  #rpcIdCounter = 0;
  #pendingRpc = new Map<string, PendingRpc>();
  #pageSuspended = false;

  constructor() {
    if (typeof window === "undefined") return;
    window.addEventListener("pagehide", () => this.#suspendPage());
    window.addEventListener("pageshow", () => this.#resumePage());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") this.#resumePage();
    });
  }

  get url() {
    return this.#url;
  }

  get isHealthy() {
    return this.status === "connected" && this.#socket?.readyState === WebSocket.OPEN;
  }

  /** `getToken` is read on every (re)connect so refreshed credentials are picked up. */
  connect(url: string, getToken: () => string | null = () => null) {
    this.#intentionalDisconnect = false;
    this.#getToken = getToken;
    this.#connect(url);
  }

  #connect(url: string) {
    if (this.#socket) {
      this.#cleanup();
    }
    this.#clearReconnectTimeout();

    const trimmed = url.trim();
    if (!trimmed) {
      this.status = "error";
      this.error = "No server URL configured. Set one in Settings.";
      return;
    }

    this.#url = trimmed;
    const token = this.#getToken();
    this.status = "connecting";
    this.error = null;

    try {
      const wsUrl = new URL(trimmed);
      if (token) {
        wsUrl.searchParams.set("token", token);
      }
      const clientId = getClientId();
      if (clientId) {
        wsUrl.searchParams.set("clientId", clientId);
      }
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
      this.#resubscribeThreads();
      for (const handler of this.#connectHandlers) {
        handler();
      }
    };

    this.#socket.onclose = (event) => {
      this.#stopHeartbeat();
      this.#socket = null;
      this.#rejectPending("Connection closed");

      if (this.#intentionalDisconnect) {
        this.status = "disconnected";
        return;
      }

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

      try {
        const msg = JSON.parse(event.data) as Record<string, unknown>;

        // Handle orbit protocol messages
        if (typeof msg.type === "string" && msg.type.startsWith("orbit.")) {
          if (
            msg.type === "orbit.anchors" ||
            msg.type === "orbit.anchor-connected" ||
            msg.type === "orbit.anchor-disconnected"
          ) {
            for (const handler of this.#protocolHandlers) {
              handler(msg);
            }
          }
          return;
        }

        // Responses belong to whoever made the request; other tabs' responses are dropped.
        if (msg.method === undefined && msg.id != null) {
          this.#settle(msg);
          return;
        }

        for (const handler of this.#messageHandlers) {
          handler(msg as RpcMessage);
        }
      } catch {
        console.error("Failed to parse message:", event.data);
      }
    };
  }

  disconnect() {
    this.#intentionalDisconnect = true;
    this.#subscribedThreads.clear();
    this.#cleanup();
    this.status = "disconnected";
    this.error = null;
  }

  /** Send a JSON-RPC request and resolve with its result. */
  request<T = unknown>(method: string, params: object = {}): Promise<T> {
    const id = `${getClientId() ?? "rpc"}:${++this.#rpcIdCounter}`;
    return new Promise<T>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.#pendingRpc.delete(id);
        reject(new RpcError(`${method} timed out`, { deliveryUnknown: true }));
      }, REQUEST_TIMEOUT);
      this.#pendingRpc.set(id, { resolve: (value) => resolve(value as T), reject, timeout });
      if (!this.#write({ id, method, params })) {
        clearTimeout(timeout);
        this.#pendingRpc.delete(id);
        reject(new ConnectionError("Not connected"));
      }
    });
  }

  /** Answer a request the server sent us (approvals, user input, host callbacks). */
  respond(id: string | number, result: unknown): boolean {
    return this.#write({ id, result });
  }

  respondError(id: string | number, error: { code: number; message: string }): boolean {
    return this.#write({ id, error });
  }

  /** Send an Orbit control message (`orbit.*`). */
  control(message: { type: string } & Record<string, unknown>): boolean {
    return this.#write(message);
  }

  /** Receives notifications and server requests; responses go to `request()` callers only. */
  onMessage(handler: (msg: RpcMessage) => void) {
    this.#messageHandlers.add(handler);
    return () => this.#messageHandlers.delete(handler);
  }

  onConnect(handler: () => void) {
    this.#connectHandlers.add(handler);
    if (this.status === "connected") handler();
    return () => this.#connectHandlers.delete(handler);
  }

  subscribedThreadIds(): string[] {
    return Array.from(this.#subscribedThreads);
  }

  onProtocol(handler: (msg: Record<string, unknown>) => void) {
    this.#protocolHandlers.add(handler);
    return () => this.#protocolHandlers.delete(handler);
  }

  reconnect() {
    if (this.status === "connected" || this.status === "connecting") return;
    this.#intentionalDisconnect = false;
    this.#clearReconnectTimeout();
    this.#connect(this.#url);
  }

  subscribeThread(threadId: string): boolean {
    this.#subscribedThreads.add(threadId);
    return this.control({ type: "orbit.subscribe", threadId });
  }

  unsubscribeThread(threadId: string): boolean {
    this.#subscribedThreads.delete(threadId);
    return this.control({ type: "orbit.unsubscribe", threadId });
  }

  #write(message: object): boolean {
    if (!this.#socket || this.#socket.readyState !== WebSocket.OPEN) return false;
    try {
      this.#socket.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  #settle(msg: Record<string, unknown>) {
    const id = String(msg.id);
    const pending = this.#pendingRpc.get(id);
    if (!pending) return;
    this.#pendingRpc.delete(id);
    clearTimeout(pending.timeout);
    if (msg.error) {
      const error = msg.error as { message?: unknown; code?: unknown };
      pending.reject(new RpcError(
        typeof error.message === "string" ? error.message : "Request failed",
        { code: typeof error.code === "number" ? error.code : undefined },
      ));
    } else {
      pending.resolve(msg.result);
    }
  }

  #rejectPending(reason: string) {
    for (const { reject, timeout } of this.#pendingRpc.values()) {
      clearTimeout(timeout);
      reject(new ConnectionError(reason, { deliveryUnknown: true }));
    }
    this.#pendingRpc.clear();
  }

  #resubscribeThreads() {
    for (const threadId of this.#subscribedThreads) {
      this.control({ type: "orbit.subscribe", threadId });
    }
  }

  #suspendPage() {
    if (this.#pageSuspended) return;
    this.#pageSuspended = true;
    this.#intentionalDisconnect = true;
    this.#cleanup();
    this.status = "disconnected";
  }

  #resumePage() {
    const wasSuspended = this.#pageSuspended;
    this.#pageSuspended = false;
    if (wasSuspended) this.#intentionalDisconnect = false;
    if (this.#intentionalDisconnect || !this.#url) return;

    if (this.#socket?.readyState === WebSocket.OPEN) {
      this.#probeConnection();
      return;
    }
    if (this.#socket?.readyState !== WebSocket.CONNECTING) {
      this.#connect(this.#url);
    }
  }

  #probeConnection() {
    this.#clearHeartbeatTimeout();
    try {
      this.#socket?.send(JSON.stringify({ type: "ping" }));
      this.#heartbeatTimeout = setTimeout(() => {
        console.warn("Connection did not recover after page became visible");
        this.#socket?.close();
      }, RESUME_HEALTH_TIMEOUT);
    } catch {
      this.#socket?.close();
    }
  }

  #startHeartbeat() {
    this.#stopHeartbeat();
    this.#heartbeatInterval = setInterval(() => {
      if (this.#socket?.readyState === WebSocket.OPEN) {
        try {
          this.#socket.send(JSON.stringify({ type: "ping" }));
          this.#heartbeatTimeout = setTimeout(() => {
            console.warn("Heartbeat timeout");
            this.#socket?.close();
          }, HEARTBEAT_TIMEOUT);
        } catch {
          this.#socket?.close();
        }
      }
    }, HEARTBEAT_INTERVAL);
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
      if (!this.#intentionalDisconnect) {
        this.#connect(this.#url);
      }
    }, RECONNECT_DELAY);
  }

  #clearReconnectTimeout() {
    if (this.#reconnectTimeout) {
      clearTimeout(this.#reconnectTimeout);
      this.#reconnectTimeout = null;
    }
  }

  #cleanup() {
    this.#clearReconnectTimeout();
    this.#stopHeartbeat();
    this.#rejectPending("Connection closed");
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
