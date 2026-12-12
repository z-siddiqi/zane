import { extractThreadId, parseJsonRpcMessage } from "./utils";
import { subscribeToThread } from "./orbit";

/**
 * Anchor's connection to Codex: the app-server daemon Codex keeps running on the Mac, shared with
 * the Codex app and terminal. Anchor is one client among several there, so tasks started anywhere
 * show up live, and Codex keeps running when Anchor restarts.
 */

const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000];
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_QUEUED = 500;

let socket: WebSocket | null = null;
let connecting = false;
let ready = false;
let attempts = 0;
let everConnected = false;
const queue: string[] = [];

/** Anchor's own requests to Codex, by id. */
const own = new Map<string, { resolve: (result: unknown) => void; reject: (error: Error) => void }>();
let seq = 0;

type Listener = (message: Record<string, unknown>) => void;
const listeners: Listener[] = [];

/** Lets an engine see every Codex message. Only engines do: phones never see Codex's own protocol. */
export function onAppServerMessage(listener: Listener): void {
  listeners.push(listener);
}

export function codexStatus(): { connected: boolean } {
  return { connected: ready };
}

export function requestAppServer<T>(method: string, params: unknown = {}): Promise<T> {
  connectCodex();
  const id = `anchor:${++seq}`;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      own.delete(id);
      reject(new Error(`${method} timed out`));
    }, REQUEST_TIMEOUT_MS);
    own.set(id, {
      resolve: (result) => (clearTimeout(timer), resolve(result as T)),
      reject: (error) => (clearTimeout(timer), reject(error)),
    });
    send({ id, method, params });
  });
}

/** Answers one of Codex's own requests (an approval, a question). */
export function respondToAppServer(id: string | number, reply: { result: unknown } | { error: { code: number; message: string } }): void {
  send({ id, ...reply });
}

function send(message: unknown): void {
  const payload = JSON.stringify(message);
  if (ready && socket?.readyState === WebSocket.OPEN) {
    socket.send(payload);
    return;
  }
  if (queue.length >= MAX_QUEUED) queue.shift();
  queue.push(payload);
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
  ws.onopen = () => {
    ws.send(JSON.stringify({
      id: "anchor:init",
      method: "initialize",
      params: { clientInfo: { name: "zane-anchor", title: "Zane Anchor", version: "dev" }, capabilities: { experimentalApi: true } },
    }));
  };
  ws.onmessage = (event) => receive(String(event.data));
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
  const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) throw new Error(`${cmd.slice(1).join(" ")} failed: ${err.trim() || `exit ${code}`}`);
  return out;
}

function receive(line: string): void {
  const message = parseJsonRpcMessage(line);
  if (!message) return;
  if (message.id === "anchor:init") {
    if (message.error) {
      console.error(`[anchor] Codex refused to initialize: ${JSON.stringify(message.error)}`);
      socket?.close();
      return;
    }
    socket?.send(JSON.stringify({ method: "initialized" }));
    ready = true;
    attempts = 0;
    console.log("[anchor] connected to Codex");
    for (const payload of queue.splice(0)) socket?.send(payload);
    if (everConnected) notify({ method: "zane/codex/reconnected" });
    everConnected = true;
    return;
  }
  const mine = typeof message.id === "string" && !message.method ? own.get(message.id) : undefined;
  if (mine) {
    own.delete(message.id as string);
    const error = message.error as { message?: string } | undefined;
    if (error) mine.reject(new Error(error.message ?? "Codex request failed"));
    else mine.resolve(message.result);
    return;
  }
  const threadId = extractThreadId(message);
  if (threadId) subscribeToThread(threadId);
  notify(message);
}

function closed(): void {
  const wasReady = ready;
  socket = null;
  ready = false;
  for (const pending of own.values()) pending.reject(new Error("Lost the connection to Codex"));
  own.clear();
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
