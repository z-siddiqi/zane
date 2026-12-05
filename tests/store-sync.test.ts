import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import "./helpers/svelte";

mock.module("../src/router", () => ({ navigate() {} }));

const { socket, ConnectionError, RpcError } = await import("../src/lib/socket.svelte");
const { threads } = await import("../src/lib/threads.svelte");
const { messages } = await import("../src/lib/messages.svelte");

let sequence = 0;
function openThread() {
  const id = `store-test-${++sequence}`;
  threads.currentId = id;
  return id;
}

function requestWith(handler: (method: string, params: object) => unknown) {
  const request = spyOn(socket, "request");
  request.mockClear();
  return request.mockImplementation(async <T>(method: string, params: object = {}) =>
    await handler(method, params) as T);
}

const user = (text: string) => ({ id: "user-1", type: "userMessage", content: [{ type: "text", text }] });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  mock.restore();
  socket.disconnect();
});

describe("history reconciliation", () => {
  const page = (first: number, last: number, nextCursor: string | null = null) => ({
    data: Array.from({ length: last - first + 1 }, (_, index) => {
      const number = last - index;
      return { id: String(number).padStart(3, "0"), status: "completed", items: [{
        ...user(`Prompt ${number}`), id: `user-${number}`,
      }] };
    }),
    nextCursor,
  });

  test("reconnect fills a gap larger than one page even when newer live turns are cached", async () => {
    const threadId = openThread();
    requestWith(() => page(1, 1));
    await messages.loadLatest(threadId);
    messages.handleMessage({ method: "turn/started", params: { threadId, turn: { id: "041" } } });
    messages.handleMessage({ method: "item/completed", params: { threadId, turnId: "041", item: {
      ...user("Prompt 41"), id: "user-41",
    } } });
    const rpc = requestWith((_method, params) => {
      const { cursor } = params as { cursor: string | null };
      if (!cursor) return page(22, 41, "before-022");
      if (cursor === "before-022") return page(2, 21, "before-002");
      return page(1, 1);
    });
    await messages.loadLatest(threadId);
    expect(messages.current.map((message) => message.text)).toEqual(
      Array.from({ length: 41 }, (_, index) => `Prompt ${index + 1}`),
    );
    expect(rpc).toHaveBeenCalledTimes(3);
    expect(messages.canLoadOlder).toBe(false);
  });

  test("bridging a reconnect keeps the cursor for the oldest cached page", async () => {
    const threadId = openThread();
    requestWith(() => page(41, 60, "before-041"));
    await messages.loadLatest(threadId);
    requestWith(() => page(21, 40, "before-021"));
    await messages.loadOlder(threadId);
    const cursors: Array<string | null> = [];
    requestWith((_method, params) => {
      const { cursor } = params as { cursor: string | null };
      cursors.push(cursor);
      if (!cursor) return page(82, 101, "before-082");
      if (cursor === "before-082") return page(62, 81, "before-062");
      if (cursor === "before-062") return page(42, 61, "before-042");
      return page(1, 20);
    });
    await messages.loadLatest(threadId);
    expect(messages.current).toHaveLength(81);
    expect(messages.canLoadOlder).toBe(true);
    await messages.loadOlder(threadId);
    expect(cursors).toEqual([null, "before-082", "before-062", "before-021"]);
    expect(messages.current).toHaveLength(101);
    expect(new Set(messages.current.map((message) => message.id)).size).toBe(101);
    expect(messages.canLoadOlder).toBe(false);
  });

  test("a rollback before the oldest cached turn replaces its pagination cursor", async () => {
    const threadId = openThread();
    requestWith(() => page(41, 60, "before-041"));
    await messages.loadLatest(threadId);
    requestWith(() => page(11, 30, "before-011"));
    await messages.loadLatest(threadId);
    expect(messages.current).toHaveLength(20);
    const rpc = requestWith(() => page(1, 10));
    await messages.loadOlder(threadId);
    expect(rpc.mock.calls[0][1]).toMatchObject({ cursor: "before-011" });
    expect(messages.current).toHaveLength(30);
  });

  test("an older overlapping reload cannot replace a newer history result", async () => {
    const threadId = openThread();
    let finish: (value: object) => void = () => {};
    requestWith(() => new Promise((resolve) => { finish = resolve; }));
    const oldLoad = messages.loadLatest(threadId);
    requestWith(() => page(21, 40, "before-021"));
    await messages.loadLatest(threadId);
    finish(page(1, 20));
    await oldLoad;
    expect(messages.current.map((message) => message.text)).toEqual(
      Array.from({ length: 20 }, (_, index) => `Prompt ${index + 21}`),
    );
    expect(messages.canLoadOlder).toBe(true);
  });

  test("a failed gap fetch leaves cached history and its cursor available", async () => {
    const threadId = openThread();
    requestWith(() => page(21, 40, "before-021"));
    await messages.loadLatest(threadId);
    requestWith((_method, params) => {
      if ((params as { cursor: string | null }).cursor) throw new Error("History unavailable");
      return page(62, 81, "before-062");
    });
    await messages.loadLatest(threadId);
    expect(messages.current).toHaveLength(20);
    expect(messages.current[0].text).toBe("Prompt 21");
    expect(messages.loadError).toBe("History unavailable");
    const rpc = requestWith(() => page(1, 20));
    await messages.loadOlder(threadId);
    expect(rpc.mock.calls[0][1]).toMatchObject({ cursor: "before-021" });
    expect(messages.current).toHaveLength(40);
  });

  test("a superseded older-page request cannot restore rolled-back turns", async () => {
    const threadId = openThread();
    requestWith(() => page(41, 60, "before-041"));
    await messages.loadLatest(threadId);
    let finish: (value: object) => void = () => {};
    requestWith(() => new Promise((resolve) => { finish = resolve; }));
    const oldLoad = messages.loadOlder(threadId);
    requestWith(() => page(1, 10));
    await messages.loadLatest(threadId);
    finish(page(21, 40, "before-021"));
    await oldLoad;
    expect(messages.current).toHaveLength(10);
    expect(messages.canLoadOlder).toBe(false);
    expect(messages.isLoadingOlder).toBe(false);
  });

  test("reconnecting clears expired requests from the dock and inbox", async () => {
    const threadId = openThread();
    messages.handleMessage({ method: "turn/started", params: { threadId, turn: { id: "turn-1" } } });
    messages.handleMessage({
      id: "approval-rpc",
      method: "item/commandExecution/requestApproval",
      params: { threadId, turnId: "turn-1", itemId: "command-1", command: "ls" },
    });
    expect(messages.currentRequests).toHaveLength(1);
    requestWith(() => ({ data: [{ id: "turn-1", status: "completed", items: [] }], nextCursor: null }));
    await messages.loadLatest(threadId);
    expect(messages.currentRequests).toEqual([]);
    expect(messages.pendingRequests.filter((request) => request.threadId === threadId)).toEqual([]);
  });

  test("live turns that finish during a history request survive its response", async () => {
    const threadId = openThread();
    let finish: (page: object) => void = () => {};
    requestWith(() => new Promise((resolve) => { finish = resolve; }));
    const loading = messages.loadLatest(threadId);
    messages.handleMessage({ method: "turn/started", params: { threadId, turn: { id: "new-turn" } } });
    messages.handleMessage({ method: "item/completed", params: { threadId, turnId: "new-turn", item: user("New prompt") } });
    messages.handleMessage({ method: "turn/completed", params: { threadId, turn: { id: "new-turn", status: "completed" } } });
    finish({ data: [], nextCursor: null });
    await loading;
    expect(messages.current.map((message) => message.text)).toEqual(["New prompt"]);
  });
});

describe("turn delivery", () => {
  test("socket errors distinguish unsent requests from requests awaiting a reply", async () => {
    await expect(socket.request("turn/start")).rejects.toMatchObject({ deliveryUnknown: false });
    const OriginalWebSocket = globalThis.WebSocket;
    class FakeWebSocket {
      static OPEN = 1;
      readyState = 1;
      send() {}
      close() {}
    }
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
    try {
      socket.connect("ws://localhost/ws");
      const pending = socket.request("turn/start");
      socket.disconnect();
      await expect(pending).rejects.toMatchObject({ deliveryUnknown: true });
    } finally {
      globalThis.WebSocket = OriginalWebSocket;
    }
  });

  test("an accepted prompt with a lost response is reconciled from history", async () => {
    const threadId = openThread();
    const rpc = requestWith((method) => {
      if (method === "turn/start") throw new ConnectionError("Connection closed", { deliveryUnknown: true });
      return { data: [{ id: "turn-1", status: "completed", items: [user("Do it")] }], nextCursor: null };
    });
    messages.startTurn(threadId, "Do it", { threadId });
    await tick();
    expect(messages.current[0]?.delivery?.status).toBe("unconfirmed");
    messages.retrySend(threadId, messages.current[0].id);
    expect(rpc).toHaveBeenCalledTimes(1);
    await messages.loadLatest(threadId);
    expect(messages.current.map((message) => message.text)).toEqual(["Do it"]);
    expect(messages.current[0].delivery).toBeUndefined();
    expect(rpc.mock.calls.filter(([method]) => method === "turn/start")).toHaveLength(1);
  });

  test("a user message received before the lost response clears the outbox", async () => {
    const threadId = openThread();
    let fail: (error: Error) => void = () => {};
    requestWith(() => new Promise((_, reject) => { fail = reject; }));
    messages.startTurn(threadId, "Do it", { threadId });
    messages.handleMessage({ method: "turn/started", params: { threadId, turn: { id: "turn-1" } } });
    messages.handleMessage({ method: "item/completed", params: { threadId, turnId: "turn-1", item: user("Do it") } });
    fail(new ConnectionError("Connection closed", { deliveryUnknown: true }));
    await tick();
    expect(messages.current.map((message) => message.text)).toEqual(["Do it"]);
    expect(messages.current[0].delivery).toBeUndefined();
  });

  test("an uncertain prompt is not retried when history has no matching message", async () => {
    const threadId = openThread();
    const rpc = requestWith((method) => {
      if (method === "turn/start") throw new ConnectionError("Connection closed", { deliveryUnknown: true });
      return { data: [], nextCursor: null };
    });
    messages.startTurn(threadId, "Do it", { threadId });
    await tick();
    await messages.loadLatest(threadId);
    messages.retrySend(threadId, messages.current[0].id);
    expect(messages.current[0].delivery?.status).toBe("unconfirmed");
    expect(rpc.mock.calls.filter(([method]) => method === "turn/start")).toHaveLength(1);
  });

  test("a timed out request remains unconfirmed instead of offering a retry", async () => {
    const threadId = openThread();
    const rpc = requestWith(() => { throw new RpcError("turn/start timed out", { deliveryUnknown: true }); });
    messages.startTurn(threadId, "Do it", { threadId });
    await tick();
    messages.retrySend(threadId, messages.current[0].id);
    expect(messages.current[0].delivery?.status).toBe("unconfirmed");
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  test("an old identical prompt does not acknowledge a new uncertain send", async () => {
    const threadId = openThread();
    requestWith(() => ({ data: [{ id: "old-turn", status: "completed", items: [user("Do it")] }], nextCursor: null }));
    await messages.loadLatest(threadId);
    requestWith(() => { throw new ConnectionError("Connection closed", { deliveryUnknown: true }); });
    messages.startTurn(threadId, "Do it", { threadId });
    await tick();
    expect(messages.current).toHaveLength(2);
    expect(messages.current[1].delivery?.status).toBe("unconfirmed");
  });

  test("loading an older identical prompt does not acknowledge an uncertain send", async () => {
    const threadId = openThread();
    const latest = { id: "040", status: "completed", items: [user("Previous prompt")] };
    requestWith(() => ({ data: [latest], nextCursor: "before-040" }));
    await messages.loadLatest(threadId);
    requestWith(() => { throw new ConnectionError("Connection closed", { deliveryUnknown: true }); });
    messages.startTurn(threadId, "Do it", { threadId });
    await tick();
    requestWith(() => ({ data: [latest, { id: "001", status: "completed", items: [{
      ...user("Do it"), id: "older-user",
    }] }], nextCursor: null }));
    await messages.loadLatest(threadId);
    expect(messages.current.at(-1)?.delivery?.status).toBe("unconfirmed");
  });

  test("a retry only reconciles turns newer than that attempt", async () => {
    const threadId = openThread();
    const rpc = requestWith(() => { throw new ConnectionError("Not connected"); });
    messages.startTurn(threadId, "Do it", { threadId });
    await tick();
    const id = messages.current[0].id;
    messages.handleMessage({ method: "turn/started", params: { threadId, turn: { id: "050" } } });
    messages.handleMessage({ method: "item/completed", params: { threadId, turnId: "050", item: user("Do it") } });
    rpc.mockImplementation(async () => { throw new ConnectionError("Connection closed", { deliveryUnknown: true }); });
    messages.retrySend(threadId, id);
    await tick();
    expect(messages.current.at(-1)?.delivery?.status).toBe("unconfirmed");
  });

  test("a request that was never sent can be retried", async () => {
    const threadId = openThread();
    const rpc = requestWith(() => { throw new ConnectionError("Not connected"); });
    messages.startTurn(threadId, "Do it", { threadId });
    await tick();
    const id = messages.current[0].id;
    expect(messages.current[0].delivery?.status).toBe("failed");
    rpc.mockImplementation(async <T>() => ({ turn: { id: "turn-1" } }) as T);
    messages.retrySend(threadId, id);
    await tick();
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  test("creating a thread leaves its first prompt to the outbox", async () => {
    const threadId = `created-${++sequence}`;
    const rpc = requestWith(() => ({ thread: { id: threadId, cwd: "/tmp" } }));
    await threads.start("/tmp");
    expect(threads.currentId).toBe(threadId);
    expect(rpc.mock.calls.filter(([method]) => method === "thread/start")).toHaveLength(1);
    expect(rpc.mock.calls.filter(([method]) => method === "turn/start")).toHaveLength(0);
  });
});
