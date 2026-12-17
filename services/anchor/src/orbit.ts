import { hostname } from "node:os";

import { isRecord, parseJsonMessage, type JsonObject } from "../../../shared/json";
import { onAppServerMessage } from "./app-server";
import { ORBIT_URL } from "./config";
import type { AnswerClient } from "./rpc/router";

const MAX_SUBSCRIBED_THREADS = 1000;
const subscribedThreads = new Set<string>();
let orbitSocket: WebSocket | null = null;

function extractThreadId(message: JsonObject): string | null {
  const params = isRecord(message.params) ? message.params : {};
  for (const id of [params.taskId, params.threadId, isRecord(params.thread) ? params.thread.id : null]) {
    if (typeof id === "string" && id.trim()) return id;
  }
  return null;
}

// Orbit routes a phone's messages to the Mac subscribed to that thread.
if (ORBIT_URL) {
  onAppServerMessage((message) => {
    const threadId = extractThreadId(message);
    if (threadId) subscribeToThread(threadId);
  });
}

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

export async function preflightOrbitConnection(headers: Record<string, string>): Promise<{ kind: "auth" | "config" | "network"; detail: string } | null> {
  const url = URL.parse(ORBIT_URL);
  if (!url || !["ws:", "wss:"].includes(url.protocol) || url.hash || url.username || url.password) {
    return { kind: "config", detail: "invalid ANCHOR_ORBIT_URL" };
  }

  try {
    url.protocol = url.protocol === "wss:" ? "https:" : "http:";
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(8_000) });
    if (res.status === 426) return null;

    const body = (await res.text().catch(() => "")).trim();
    const detail = body || `HTTP ${res.status}`;
    const { status } = res;
    if (status === 401) return { kind: "auth", detail };
    const config = status >= 400 && status < 500 && status !== 408 && status !== 429;
    return { kind: config ? "config" : "network", detail };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { kind: "network", detail };
  }
}

export function connectOrbit(answerClient: AnswerClient, headers: Record<string, string>, attempt = 0): void {
  if (orbitSocket) return;
  // Bun's WebSocket can send headers, which keeps the token out of the URL.
  let ws: WebSocket;
  try {
    ws = new WebSocket(ORBIT_URL, { headers });
  } catch (err) {
    console.error("[anchor] Cannot open Orbit socket. Check the configuration and restart Anchor.", err);
    return;
  }
  orbitSocket = ws;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let heartbeatTimeout: ReturnType<typeof setTimeout> | undefined;

  ws.addEventListener("open", () => {
    if (orbitSocket !== ws) return ws.close();
    attempt = 0;
    sendToOrbit(JSON.stringify({ type: "anchor.hello", hostname: hostname() }));
    console.log("[anchor] connected to orbit");
    heartbeat = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return;
      sendToOrbit(JSON.stringify({ type: "ping" }));
      heartbeatTimeout = setTimeout(() => ws.close(), 5_000);
    }, 5_000);
    for (const threadId of subscribedThreads) {
      sendToOrbit(JSON.stringify({ type: "orbit.subscribe", threadId }));
    }
  });

  ws.addEventListener("message", (event) => {
    if (orbitSocket !== ws) return;
    const text = typeof event.data === "string" ? event.data : new TextDecoder().decode(event.data as ArrayBuffer);
    if (text === '{"type":"pong"}') {
      clearTimeout(heartbeatTimeout);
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
    clearInterval(heartbeat);
    clearTimeout(heartbeatTimeout);

    const backoff = Math.min(1_000 * 2 ** attempt, 30_000);
    const delay = backoff + Math.floor(backoff * 0.2 * Math.random());
    console.warn(`[anchor] reconnecting to orbit in ${delay}ms (${reason}; attempt ${attempt + 1})`);
    setTimeout(async () => {
      // A failed upgrade doesn't say why, so ask first: a revoked Mac shouldn't keep retrying.
      const issue = await preflightOrbitConnection(headers);
      if (issue?.kind === "auth") {
        console.error("[anchor] Orbit no longer accepts this Mac. Run 'zane login', then restart Anchor. Local access stays available.");
        return;
      }
      connectOrbit(answerClient, headers, attempt + 1);
    }, delay);
  }

  ws.addEventListener("close", (event) => disconnected(`code=${event.code}${event.reason ? ` reason="${event.reason}"` : ""} clean=${event.wasClean}`));
  ws.addEventListener("error", () => {
    disconnected("socket error");
    ws.close();
  });
}
