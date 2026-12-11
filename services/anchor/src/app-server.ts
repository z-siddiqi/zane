import {
  appServer,
  appServerStarting,
  appServerInitialized,
  appServerInitializeId,
  warnedNoAppServer,
  setAppServer,
  setAppServerStarting,
  setAppServerInitialized,
  setAppServerInitializeId,
  setWarnedNoAppServer,
  clients,
  orbitSocket,
} from "./config";
import { parseJsonRpcMessage, extractThreadId } from "./utils";
import { subscribeToThread } from "./orbit";
import { clearRelaySnapshots, recordRelayMessage } from "./relay-state";

const MAX_QUEUED_PAYLOADS = 500;
const queuedPayloads: string[] = [];

/** Anchor's own requests to Codex, answered here instead of broadcast to clients. */
const ownRequests = new Map<string, { resolve: (result: unknown) => void; reject: (error: Error) => void }>();
let ownRequestSeq = 0;
const OWN_REQUEST_TIMEOUT_MS = 60_000;

export function requestAppServer<T>(method: string, params: unknown = {}): Promise<T> {
  ensureAppServer();
  const id = `anchor:${++ownRequestSeq}`;
  return new Promise<T>((resolve, reject) => {
    // A request sent before Codex is up is dropped, so don't wait forever.
    const timer = setTimeout(() => {
      ownRequests.delete(id);
      reject(new Error(`${method} timed out`));
    }, OWN_REQUEST_TIMEOUT_MS);
    const settle = <A>(fn: (arg: A) => void) => (arg: A) => {
      clearTimeout(timer);
      fn(arg);
    };
    ownRequests.set(id, { resolve: settle(resolve as (result: unknown) => void), reject: settle(reject) });
    sendToAppServer(JSON.stringify({ id, method, params }) + "\n");
  });
}

function handleOwnResponse(message: Record<string, unknown>): boolean {
  const pending = typeof message.id === "string" ? ownRequests.get(message.id) : undefined;
  if (!pending) return false;
  ownRequests.delete(message.id as string);
  const error = message.error as { message?: string } | undefined;
  if (error) pending.reject(new Error(error.message ?? "Codex request failed"));
  else pending.resolve(message.result);
  return true;
}

type Listener = (message: Record<string, unknown>) => boolean | void;
const listeners: Listener[] = [];

/** Lets an engine see every Codex message. A listener that returns true has handled it, so it isn't relayed. */
export function onAppServerMessage(listener: Listener): void {
  listeners.push(listener);
}

/** Answers one of Codex's own requests (an approval, a question). */
export function respondToAppServer(id: string | number, reply: { result: unknown } | { error: { code: number; message: string } }): void {
  sendToAppServer(JSON.stringify({ id, ...reply }) + "\n");
}

export function sendToAppServer(payload: string): void {
  if (!appServer || appServer.stdin === undefined || typeof appServer.stdin === "number") {
    if (!warnedNoAppServer) {
      console.warn("[anchor] app-server not running; cannot forward payload");
      setWarnedNoAppServer(true);
    }
    return;
  }

  if (!appServerInitialized) {
    queuePayload(payload);
    return;
  }

  writeToAppServer(payload);
}

function queuePayload(payload: string): void {
  if (queuedPayloads.length >= MAX_QUEUED_PAYLOADS) {
    queuedPayloads.shift();
    console.warn("[anchor] app-server payload queue full; dropped oldest payload");
  }
  queuedPayloads.push(payload);
}

function writeToAppServer(payload: string): void {
  if (!appServer || appServer.stdin === undefined || typeof appServer.stdin === "number") {
    return;
  }

  const stdin = appServer.stdin;
  if (isWritableStream(stdin)) {
    const writer = stdin.getWriter();
    writer.write(new TextEncoder().encode(payload));
    writer.releaseLock();
    return;
  }
  if (isFileSink(stdin)) {
    stdin.write(payload);
  }
}

function flushQueuedPayloads(): void {
  while (appServerInitialized && queuedPayloads.length > 0) {
    const payload = queuedPayloads.shift();
    if (payload) writeToAppServer(payload);
  }
}

export function ensureAppServer(): void {
  if (appServer || appServerStarting) return;
  setAppServerStarting(true);

  try {
    const proc = Bun.spawn({
      cmd: ["codex", "app-server"],
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    setAppServer(proc);
    setWarnedNoAppServer(false);
    setAppServerInitialized(false);
    setAppServerInitializeId(null);
    initializeAppServer();

    proc.exited.then((code) => {
      console.warn(`[anchor] app-server exited with code ${code}`);
      if (orbitSocket?.readyState === WebSocket.OPEN) {
        try {
          orbitSocket.send(JSON.stringify({ type: "anchor.app-server-reset" }));
        } catch {
          // A replacement Anchor process will also invalidate these requests.
        }
      }
      setAppServer(null);
      setAppServerInitialized(false);
      setAppServerInitializeId(null);
      queuedPayloads.length = 0;
      for (const pending of ownRequests.values()) pending.reject(new Error("Codex stopped"));
      ownRequests.clear();
      for (const listener of listeners) listener({ method: "zane/codex/exited" });
      clearRelaySnapshots();
    });

    streamLines(proc.stdout, (line) => {
      const parsed = parseJsonRpcMessage(line);
      if (parsed) {
        if (handleInitializeResponse(parsed) || handleOwnResponse(parsed)) {
          return;
        }
        let handled = false;
        for (const listener of listeners) handled = listener(parsed) === true || handled;
        if (handled) return;

        const threadId = extractThreadId(parsed);
        if (threadId) {
          subscribeToThread(threadId);
        }
        recordRelayMessage(parsed);
      }

      for (const client of clients) {
        try {
          client.send(line);
        } catch (err) {
          console.warn("[anchor] failed to send to client", err);
        }
      }

      if (orbitSocket && orbitSocket.readyState === WebSocket.OPEN) {
        try {
          orbitSocket.send(line);
        } catch (err) {
          console.warn("[anchor] failed to send to orbit", err);
        }
      }
    });

    streamLines(proc.stderr, (line) => {
      console.error(`[app-server] ${line}`);
    });
  } catch (err) {
    console.error("[anchor] failed to start codex app-server", err);
    setAppServer(null);
  } finally {
    setAppServerStarting(false);
  }
}

function initializeAppServer(): void {
  if (appServerInitialized || appServerInitializeId !== null) return;
  const id = Date.now();
  setAppServerInitializeId(id);
  const initPayload = JSON.stringify({
    method: "initialize",
    id,
    params: {
      clientInfo: {
        name: "zane-anchor",
        title: "Zane Anchor",
        version: "dev",
      },
      capabilities: {
        experimentalApi: true,
      },
    },
  });
  console.log("[anchor] app-server initialize");
  writeToAppServer(initPayload + "\n");
}

function handleInitializeResponse(message: Record<string, unknown>): boolean {
  if (appServerInitializeId === null || message.id !== appServerInitializeId) {
    return false;
  }

  if (message.error) {
    const error = message.error as { message?: unknown };
    const errorMessage = typeof error.message === "string" ? error.message : "unknown error";
    console.error(`[anchor] app-server initialize failed: ${errorMessage}`);
    setAppServerInitializeId(null);
    return true;
  }

  writeToAppServer(JSON.stringify({ method: "initialized" }) + "\n");
  setAppServerInitialized(true);
  setAppServerInitializeId(null);
  console.log("[anchor] app-server initialized");
  flushQueuedPayloads();
  return true;
}

function isWritableStream(input: unknown): input is WritableStream<Uint8Array> {
  return typeof (input as WritableStream<Uint8Array>)?.getWriter === "function";
}

function isFileSink(input: unknown): input is { write: (data: string | Uint8Array) => void } {
  return typeof (input as { write?: unknown })?.write === "function";
}

async function streamLines(
  stream: ReadableStream<Uint8Array> | number | null | undefined,
  onLine: (line: string) => void,
): Promise<void> {
  if (!stream || typeof stream === "number") return;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split(/\r?\n/);
    buffer = parts.pop() ?? "";
    for (const part of parts) {
      if (part.length === 0) continue;
      onLine(part);
    }
  }

  const tail = buffer.trim();
  if (tail.length > 0) onLine(tail);
}
