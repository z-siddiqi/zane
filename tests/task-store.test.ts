import { afterEach, expect, test } from "bun:test";

import { DEFAULT_OPTIONS, EVENTS, type TaskView } from "../shared/api";
import "./helpers/svelte";

const { socket } = await import("../src/lib/socket.svelte");
const { tasks } = await import("../src/lib/tasks.svelte");

class FakeSocket {
  static OPEN = 1;
  static latest: FakeSocket;
  readyState = 1;
  sent: { id: string; method?: string; type?: string }[] = [];
  onmessage?: (event: { data: string }) => void;
  onopen?: () => void;

  constructor() {
    FakeSocket.latest = this;
  }

  send(data: string) {
    this.sent.push(JSON.parse(data));
  }

  receive(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  reply(method: string, result: object) {
    const request = this.sent.findLast((call) => call.method === method);
    if (!request) throw new Error(`Missing request for ${method}`);
    this.receive({ id: request.id, result });
  }

  close() {
    this.readyState = 3;
  }
}

const original = globalThis.WebSocket;
const view: TaskView = {
  task: { id: "one", cwd: "/w", updatedAt: 0, title: "Task", state: "idle" },
  options: DEFAULT_OPTIONS,
  startedAt: null,
  messages: [],
  requests: [],
  olderCursor: "before",
};

function connect() {
  globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
  socket.connect("ws://localhost");
  const ws = FakeSocket.latest;
  ws.onopen?.();
  return ws;
}

afterEach(() => {
  tasks.clear();
  socket.disconnect();
  globalThis.WebSocket = original;
});

async function openTask() {
  const ws = connect();
  ws.reply("zane.tasks.list", { tasks: [view.task] });
  const opening = tasks.open(view.task.id);
  ws.reply("zane.task.open", view);
  await opening;
  return ws;
}

test("loading older messages preserves live updates and removes overlap", async () => {
  const ws = await openTask();
  const older = tasks.older();
  ws.receive({
    method: EVENTS.taskUpdated,
    params: {
      taskId: "one", state: "working", startedAt: 100, requests: [], removed: [],
      messages: [{ id: "a", role: "assistant", text: "latest" }],
    },
  });
  ws.reply("zane.task.older", {
    messages: [{ id: "u", role: "user", text: "earlier" }, { id: "a", role: "assistant", text: "stale" }],
    olderCursor: null,
  });
  await older;
  expect(tasks.current?.messages.map((message) => message.text)).toEqual(["earlier", "latest"]);
  expect(tasks.current?.task.state).toBe("working");
  expect(tasks.current?.olderCursor).toBeNull();
  tasks.close();
  expect(ws.sent.filter((message) => message.type === "orbit.unsubscribe")).toHaveLength(1);
});

test("reconnect resubscribes once and sign-out discards responses already received", async () => {
  await openTask();
  const ws = connect();
  expect(ws.sent.filter((message) => message.type === "orbit.subscribe")).toHaveLength(1);
  ws.reply("zane.tasks.list", { tasks: [view.task] });
  ws.reply("zane.task.open", view);
  socket.disconnect();
  tasks.clear();
  await Promise.resolve();

  expect(tasks.current).toBeNull();
  expect(tasks.list).toEqual([]);
  expect(tasks.error).toBeNull();
  expect(connect().sent.some((message) => message.method === "zane.task.open")).toBe(false);
});
