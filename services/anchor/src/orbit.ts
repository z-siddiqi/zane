import { hostname } from "node:os";

import { parseJsonMessage } from "../../../shared/json";
import { ORBIT_URL, orbitAuthHeaders } from "./config";
import type { AnswerClient } from "./rpc/router";
import type { OrbitPreflightResult } from "./types";
import { extractThreadId } from "./utils";

const anchorInstanceId = crypto.randomUUID();
const MAX_SUBSCRIBED_THREADS = 1000;
const subscribedThreads = new Set<string>();
let orbitSocket: WebSocket | null = null;
let heartbeatInterval: ReturnType<typeof setInterval> | null = null;
let heartbeatTimeout: ReturnType<typeof setTimeout> | null = null;

const ORBIT_RECONNECT_BASE_DELAY_MS = 2_000;
const ORBIT_RECONNECT_MAX_DELAY_MS = 30_000;
const ORBIT_RECONNECT_JITTER_RATIO = 0.2;

let orbitReconnectAttempts = 0;
let orbitReconnectTimeout: ReturnType<typeof setTimeout> | null = null;

export function orbitConnected(): boolean {
  return orbitSocket?.readyState === WebSocket.OPEN;
}

export function sendToOrbit(payload: string): void {
  if (orbitSocket?.readyState !== WebSocket.OPEN) return;
  try {
    orbitSocket.send(payload);
  } catch (err) {
    console.warn("[anchor] couldn't send to Orbit", err);
    orbitSocket.close();
  }
}

export function subscribeToThread(threadId: string): void {
  if (subscribedThreads.has(threadId)) return;
  subscribedThreads.add(threadId);
  if (subscribedThreads.size > MAX_SUBSCRIBED_THREADS) {
    const oldest = subscribedThreads.values().next().value;
    if (oldest) {
      subscribedThreads.delete(oldest);
      sendToOrbit(JSON.stringify({ type: "orbit.unsubscribe", threadId: oldest }));
    }
  }
  sendToOrbit(JSON.stringify({ type: "orbit.subscribe", threadId }));
}

function startHeartbeat(ws: WebSocket): void {
  heartbeatInterval = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) return;
    sendToOrbit(JSON.stringify({ type: "ping" }));
    heartbeatTimeout = setTimeout(() => ws.close(), 10_000);
  }, 30_000);
}

function clearOrbitReconnectTimeout(): void {
  if (orbitReconnectTimeout) {
    clearTimeout(orbitReconnectTimeout);
    orbitReconnectTimeout = null;
  }
}

function scheduleOrbitReconnect(reason: string, answerClient: AnswerClient): void {
  if (orbitReconnectTimeout) return;

  const cappedDelay = Math.min(
    ORBIT_RECONNECT_BASE_DELAY_MS * 2 ** orbitReconnectAttempts,
    ORBIT_RECONNECT_MAX_DELAY_MS,
  );
  const jitter = Math.floor(cappedDelay * ORBIT_RECONNECT_JITTER_RATIO * Math.random());
  const delay = cappedDelay + jitter;
  const attempt = orbitReconnectAttempts + 1;
  orbitReconnectAttempts = attempt;

  console.warn(`[anchor] reconnecting to orbit in ${delay}ms (${reason}; attempt ${attempt})`);
  orbitReconnectTimeout = setTimeout(() => {
    orbitReconnectTimeout = null;
    connectOrbit(answerClient);
  }, delay);
}

function describeCloseEvent(event: CloseEvent): string {
  const reason = event.reason ? ` reason="${event.reason}"` : "";
  return `code=${event.code}${reason} clean=${event.wasClean}`;
}

export async function preflightOrbitConnection(): Promise<OrbitPreflightResult> {
  if (!ORBIT_URL) return { ok: true };

  if (!URL.canParse(ORBIT_URL)) {
    return { ok: false, kind: "config", detail: "invalid ANCHOR_ORBIT_URL" };
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    const res = await fetch(ORBIT_URL.replace(/^ws/, "http"), {
      headers: orbitAuthHeaders(),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (res.status === 426) return { ok: true };

    const body = (await res.text().catch(() => "")).trim();
    const detail = body || `HTTP ${res.status}`;
    if (res.status === 401 || res.status === 403) {
      return { ok: false, kind: "auth", detail };
    }
    if (res.status >= 400 && res.status < 500) {
      return { ok: false, kind: "config", detail };
    }
    return { ok: false, kind: "network", detail };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, kind: "network", detail };
  }
}

export function connectOrbit(answerClient: AnswerClient): void {
  if (!ORBIT_URL || orbitSocket) return;
  // Bun's WebSocket can send headers, which keeps the token out of the URL.
  const ws = new WebSocket(ORBIT_URL, { headers: orbitAuthHeaders() });
  orbitSocket = ws;
  let opened = false;

  ws.addEventListener("open", () => {
    if (orbitSocket !== ws) {
      try {
        ws.close(1000, "Superseded by newer connection");
      } catch {
        // ignore
      }
      return;
    }
    opened = true;
    orbitReconnectAttempts = 0;
    clearOrbitReconnectTimeout();
    sendToOrbit(JSON.stringify({
      type: "anchor.hello",
      id: anchorInstanceId,
      ts: new Date().toISOString(),
      hostname: hostname(),
      platform: process.platform,
    }));
    console.log("[anchor] connected to orbit");
    startHeartbeat(ws);
    for (const threadId of subscribedThreads) {
      sendToOrbit(JSON.stringify({ type: "orbit.subscribe", threadId }));
    }
  });

  ws.addEventListener("message", (event) => {
    if (orbitSocket !== ws) return;
    const text = typeof event.data === "string" ? event.data : new TextDecoder().decode(event.data as ArrayBuffer);
    if (text === '{"type":"pong"}') {
      if (heartbeatTimeout) clearTimeout(heartbeatTimeout);
      heartbeatTimeout = null;
      return;
    }

    const message = parseJsonMessage(text);
    if (!message || (typeof message.type === "string" && message.type.startsWith("orbit."))) return;
    const taskId = extractThreadId(message);
    if (taskId) subscribeToThread(taskId);
    void answerClient(message).then((reply) => {
      if (reply && orbitSocket === ws) sendToOrbit(JSON.stringify(reply));
    });
  });

  function disconnected(reason: string) {
    if (orbitSocket !== ws) return;
    orbitSocket = null;
    if (heartbeatInterval) clearInterval(heartbeatInterval);
    if (heartbeatTimeout) clearTimeout(heartbeatTimeout);
    heartbeatInterval = null;
    heartbeatTimeout = null;
    scheduleOrbitReconnect(opened ? reason : `before handshake: ${reason}`, answerClient);
  }

  ws.addEventListener("close", (event) => disconnected(describeCloseEvent(event)));
  ws.addEventListener("error", () => {
    disconnected("socket error");
    ws.close();
  });
}
