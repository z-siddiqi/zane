import type { WsClient } from "./types";

export const PORT = Number(process.env.ANCHOR_PORT ?? 8788);
export const ORBIT_URL = process.env.ANCHOR_ORBIT_URL ?? "";
export const AUTH_URL = process.env.AUTH_URL ?? "";
export const FORCE_LOGIN = process.env.ZANE_FORCE_LOGIN === "1";
export const CREDENTIALS_FILE = process.env.ZANE_CREDENTIALS_FILE ?? "";
export const startedAt = Date.now();
export const anchorInstanceId = crypto.randomUUID();

export const MAX_SUBSCRIBED_THREADS = 1000;

/** Anchor's Better Auth session token, from device login. Sent to Orbit as a bearer. */
export let sessionToken = "";

export function setSessionToken(token: string): void {
  sessionToken = token;
}

/** Headers that authenticate Anchor's requests and WebSocket to Orbit. */
export function orbitAuthHeaders(): Record<string, string> {
  return sessionToken ? { authorization: `Bearer ${sessionToken}` } : {};
}

export const clients = new Set<WsClient>();
export const subscribedThreads = new Set<string>();

export let appServer: Bun.Subprocess | null = null;
export let appServerStarting = false;
export let appServerInitialized = false;
export let appServerInitializeId: number | null = null;
export let warnedNoAppServer = false;

export function setAppServer(proc: Bun.Subprocess | null): void {
  appServer = proc;
}
export function setAppServerStarting(v: boolean): void {
  appServerStarting = v;
}
export function setAppServerInitialized(v: boolean): void {
  appServerInitialized = v;
}
export function setAppServerInitializeId(v: number | null): void {
  appServerInitializeId = v;
}
export function setWarnedNoAppServer(v: boolean): void {
  warnedNoAppServer = v;
}

export let orbitSocket: WebSocket | null = null;

/** Sends a message to every phone: local ones directly, the rest through Orbit. */
export function broadcast(message: unknown): void {
  const payload = JSON.stringify(message);
  for (const client of clients) {
    try {
      client.send(payload);
    } catch {
      // A closed client is removed when its socket closes.
    }
  }
  if (orbitSocket?.readyState === WebSocket.OPEN) orbitSocket.send(payload);
}
export let orbitConnecting = false;
export let orbitHeartbeatInterval: ReturnType<typeof setInterval> | null = null;
export let orbitHeartbeatTimeout: ReturnType<typeof setTimeout> | null = null;

export function setOrbitSocket(ws: WebSocket | null): void {
  orbitSocket = ws;
}
export function setOrbitConnecting(v: boolean): void {
  orbitConnecting = v;
}
export function setOrbitHeartbeatInterval(v: ReturnType<typeof setInterval> | null): void {
  orbitHeartbeatInterval = v;
}
export function setOrbitHeartbeatTimeout(v: ReturnType<typeof setTimeout> | null): void {
  orbitHeartbeatTimeout = v;
}
