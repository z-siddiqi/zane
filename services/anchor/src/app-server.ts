import { parseJsonMessage } from "../../../shared/json";
import { CodexRequests } from "./codex-requests";

/**
 * Anchor's connection to Codex: the app-server daemon Codex keeps running on the Mac, shared with
 * the Codex app and terminal. Anchor is one client among several there, so tasks started anywhere
 * show up live, and Codex keeps running when Anchor restarts.
 */

const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000];
/** How long a connection attempt gets, from starting the daemon to its handshake, before Anchor gives up and retries. */
const CONNECT_TIMEOUT_MS = 20_000;
const requests = new CodexRequests();

let socket: WebSocket | null = null;
let connecting = false;
let ready = false;
let attempts = 0;
let everConnected = false;

type Listener = (message: Record<string, unknown>) => void;
const listeners: Listener[] = [];

/** Internal listeners handle Codex events and keep Orbit subscriptions current. */
export function onAppServerMessage(listener: Listener): void {
  listeners.push(listener);
}

export function codexStatus(): { connected: boolean } {
  return { connected: ready };
}

export function requestAppServer<T>(method: string, params: unknown = {}): Promise<T> {
  connectCodex();
  return requests.send<T>(method, params, ready ? socket : null);
}

/** Answers one of Codex's own requests (an approval, a question). */
export function respondToAppServer(id: string | number, reply: { result: unknown } | { error: { code: number; message: string } }): void {
  // Replies belong to this connection only.
  if (!ready || socket?.readyState !== WebSocket.OPEN) throw new Error("Codex disconnected");
  socket.send(JSON.stringify({ id, ...reply }));
}

/** Connects to the Codex daemon, starting it if needed. Safe to call any time. */
export function connectCodex(): void {
  if (socket || connecting) return;
  connecting = true;
  open()
    .catch((err) => {
      console.warn(`[anchor] couldn't reach Codex: ${err instanceof Error ? err.message : err}`);
      closed();
    })
    .finally(() => (connecting = false));
}

async function open(): Promise<void> {
  const ws = new WebSocket(`ws+unix://${await daemonSocket()}`);
  socket = ws;
  setTimeout(() => {
    if (socket === ws && !ready) {
      console.warn("[anchor] Codex didn't finish connecting; retrying");
      ws.close();
    }
  }, CONNECT_TIMEOUT_MS);
  ws.onopen = () => {
    ws.send(JSON.stringify({
      id: "anchor:init",
      method: "initialize",
      params: { clientInfo: { name: "zane-anchor", title: "Zane Anchor", version: "dev" }, capabilities: { experimentalApi: true } },
    }));
  };
  ws.onmessage = (event) => {
    if (socket === ws) receive(ws, String(event.data));
  };
  ws.onclose = () => {
    if (socket === ws) closed();
  };
}

/** Starts the daemon if it isn't running, and returns its socket. */
async function daemonSocket(): Promise<string> {
  await run(["codex", "app-server", "daemon", "start"]);
  const { socketPath } = JSON.parse(await run(["codex", "app-server", "daemon", "version"])) as { socketPath?: string };
  if (!socketPath) throw new Error("the Codex daemon didn't report its socket");
  return socketPath;
}

async function run(cmd: string[]): Promise<string> {
  const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe", timeout: CONNECT_TIMEOUT_MS });
  const code = await proc.exited;
  if (proc.signalCode) throw new Error(`${cmd.slice(1).join(" ")} timed out`);
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  if (code !== 0) throw new Error(`${cmd.slice(1).join(" ")} failed: ${err.trim() || `exit ${code}`}`);
  return out;
}

function receive(ws: WebSocket, line: string): void {
  const message = parseJsonMessage(line);
  if (!message) return;
  if (message.id === "anchor:init") {
    if (message.error) {
      console.error(`[anchor] Codex refused to initialize: ${JSON.stringify(message.error)}`);
      ws.close();
      return;
    }
    ws.send(JSON.stringify({ method: "initialized" }));
    ready = true;
    attempts = 0;
    console.log("[anchor] connected to Codex");
    requests.flush(ws);
    if (everConnected) notify({ method: "zane/codex/reconnected" });
    everConnected = true;
    return;
  }
  if (!message.method) {
    requests.settle(message);
    return;
  }
  notify(message);
}

function closed(): void {
  const wasReady = ready;
  socket = null;
  ready = false;
  requests.disconnect();
  if (wasReady) {
    console.warn("[anchor] lost the connection to Codex; reconnecting");
    notify({ method: "zane/codex/disconnected" });
  }
  const delay = RETRY_MS[Math.min(attempts++, RETRY_MS.length - 1)];
  setTimeout(connectCodex, delay);
}

function notify(message: Record<string, unknown>): void {
  for (const listener of listeners) listener(message);
}
