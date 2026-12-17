import { isRecord, type JsonObject } from "../../../shared/json";

interface Pending {
  /** Only unsent requests retain their payload. */
  payload: string | null;
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

type Sender = Pick<WebSocket, "send">;

/** The pending map is also the startup queue. A settled request can never be flushed. */
export class CodexRequests {
  #pending = new Map<string, Pending>();
  #seq = 0;

  constructor(private timeoutMs = 60_000, private maxQueued = 500) {}

  send<T>(method: string, params: unknown, socket: Sender | null): Promise<T> {
    if (!socket && this.#pending.size >= this.maxQueued) {
      return Promise.reject(new Error("Codex request queue is full"));
    }
    const id = `anchor:${++this.#seq}`;
    return new Promise<T>((resolve, reject) => {
      const payload = JSON.stringify({ id, method, params });
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, this.timeoutMs);
      const request = { payload, resolve: (value: unknown) => resolve(value as T), reject, timer };
      this.#pending.set(id, request);
      if (socket) this.#write(socket, id, request);
    });
  }

  flush(socket: Sender): void {
    for (const [id, request] of this.#pending) this.#write(socket, id, request);
  }

  #write(socket: Sender, id: string, request: Pending): void {
    if (!request.payload) return;
    try {
      socket.send(request.payload);
      request.payload = null;
    } catch (err) {
      clearTimeout(request.timer);
      this.#pending.delete(id);
      request.reject(err instanceof Error ? err : new Error("Failed to send to Codex"));
    }
  }

  settle(message: JsonObject): void {
    if (typeof message.id !== "string") return;
    const request = this.#pending.get(message.id);
    if (!request) return;
    clearTimeout(request.timer);
    this.#pending.delete(message.id);
    const error = isRecord(message.error) && typeof message.error.message === "string" ? message.error.message : "Codex request failed";
    if (message.error) request.reject(new Error(error));
    else request.resolve(message.result);
  }

  disconnect(): void {
    for (const request of this.#pending.values()) {
      clearTimeout(request.timer);
      request.reject(new Error("Lost the connection to Codex"));
    }
    this.#pending.clear();
  }
}
