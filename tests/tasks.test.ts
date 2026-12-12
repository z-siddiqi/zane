import { describe, expect, test } from "bun:test";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Message, TaskOptions, TaskUpdate } from "../shared/api";
import type { Engine, TaskEvent, TaskSpec } from "../services/anchor/src/engine";
import { CodexEngine } from "../services/anchor/src/engines/codex";
import { createTasks } from "../services/anchor/src/tasks";
import recording from "./fixtures/codex-join-mid-turn.json";

const UPLOAD = join(homedir(), ".local", "share", "zane", "uploads", "a.jpg");

/** An engine that records what it's asked and lets the test emit events. */
function fakeEngine() {
  let listener: (event: TaskEvent) => void = () => {};
  const calls: { started: TaskSpec[]; sent: { text: string; images: string[]; clientId: string; options?: TaskOptions }[] } = { started: [], sent: [] };
  const engine: Engine = {
    listTasks: async () => ({ tasks: [], nextCursor: null }),
    openTask: async (taskId) => ({ task: { id: taskId, title: "t", cwd: "/w", updatedAt: 0, state: "idle" }, options: {} as TaskOptions, turns: [], olderCursor: null }),
    olderTurns: async () => ({ turns: [], olderCursor: null }),
    startTask: async (spec) => {
      calls.started.push(spec);
      return { task: { id: "task", title: "", cwd: spec.cwd, updatedAt: 0, state: "idle" }, options: spec.options };
    },
    send: async (_taskId, input, options) => {
      calls.sent.push({ ...input, options });
      return "turn-1";
    },
    stop: async () => {},
    answer: async () => {},
    onEvent: (fn) => (listener = fn),
  };
  return { engine, calls, emit: (event: TaskEvent) => listener(event) };
}

function phones() {
  const sent: { method: string; params: Record<string, unknown> }[] = [];
  return { sent, broadcast: (message: unknown) => sent.push(message as (typeof sent)[number]) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

/** What a phone shows after applying every update it got. */
function shown(sent: { method: string; params: Record<string, unknown> }[]): Message[] {
  const messages: Message[] = [];
  for (const { method, params } of sent) {
    if (method !== "zane.task.updated") continue;
    const update = params as unknown as TaskUpdate;
    for (const message of update.messages) {
      const index = messages.findIndex((m) => m.id === message.id);
      if (index >= 0) messages[index] = message;
      else messages.push(message);
    }
    for (const id of update.removed) messages.splice(messages.findIndex((m) => m.id === id), 1);
  }
  return messages;
}

describe("tasks", () => {
  test("a new task shows the message at once, then the engine's copy replaces it", async () => {
    const { engine, calls, emit } = fakeEngine();
    const { sent, broadcast } = phones();
    const { handlers } = createTasks(engine, broadcast);
    await handlers["zane.task.start"]({ cwd: "/w", text: "hi", images: [UPLOAD, "/etc/hosts"], options: { sandbox: "danger-full-access" } });
    await settle();
    const [sending] = shown(sent);
    expect(sending).toMatchObject({ role: "user", text: "hi", sending: true, images: [UPLOAD] });
    expect(calls.started[0].options.sandbox).toBe("workspace-write");
    expect(calls.sent[0].clientId).toBe(sending.id);

    emit({ type: "message", taskId: "task", turnId: "turn-1", message: { id: sending.id, role: "user", text: "hi" } });
    emit({ type: "delta", taskId: "task", turnId: "turn-1", messageId: "a", role: "assistant", text: "Hel" });
    emit({ type: "delta", taskId: "task", turnId: "turn-1", messageId: "a", role: "assistant", text: "lo" });
    await settle();
    expect(shown(sent).map(({ id, text, sending }) => ({ id, text, sending }))).toEqual([
      { id: sending.id, text: "hi", sending: undefined },
      { id: "a", text: "Hello", sending: undefined },
    ]);
  });

  test("a finished turn stops what was still running and drops its requests", async () => {
    const { engine, emit } = fakeEngine();
    const { sent, broadcast } = phones();
    const { handlers } = createTasks(engine, broadcast);
    await handlers["zane.task.open"]({ taskId: "x" });
    emit({ type: "turn", taskId: "x", turnId: "t", status: "running", startedAt: 5 });
    emit({ type: "message", taskId: "x", turnId: "t", message: { id: "c", role: "tool", kind: "command", text: "$ ls", status: "running", streaming: true } });
    emit({ type: "request", taskId: "x", turnId: "t", request: { id: "r", approval: { type: "command", description: "May I?" } } });
    await settle();
    expect(sent.find((m) => m.method === "zane.task.waiting")?.params).toMatchObject({ taskId: "x", text: "May I?" });
    expect((sent.at(-1)?.params as unknown as TaskUpdate).state).toBe("waiting");

    emit({ type: "turn", taskId: "x", turnId: "t", status: "interrupted" });
    await settle();
    const last = sent.at(-1)?.params as unknown as TaskUpdate;
    expect(last).toMatchObject({ state: "idle", requests: [] });
    expect(last.messages).toEqual([{ id: "c", role: "tool", kind: "command", text: "$ ls", status: "failed", streaming: false }]);
  });

  test("events that arrive while a task loads aren't lost", async () => {
    const { engine, emit } = fakeEngine();
    let finish: () => void = () => {};
    engine.openTask = (taskId) => new Promise((resolve) => (finish = () => resolve({
      task: { id: taskId, title: "", cwd: "", updatedAt: 0, state: "idle" }, options: {} as TaskOptions, olderCursor: null,
      turns: [{ id: "t", status: "running", startedAt: null, messages: [{ id: "u", role: "user", text: "go" }] }],
    })));
    const { handlers } = createTasks(engine, () => {});
    const opening = handlers["zane.task.open"]({ taskId: "x" });
    await Promise.resolve();
    emit({ type: "delta", taskId: "x", turnId: "t", messageId: "a", role: "assistant", text: "ok" });
    finish();
    const view = (await opening) as { messages: Message[] };
    expect(view.messages.map((m) => m.id)).toEqual(["u", "a"]);
  });

  test("after the engine reconnects, open tasks reload and phones get the difference", async () => {
    const { engine, emit } = fakeEngine();
    const { sent, broadcast } = phones();
    let turns = [{ id: "t", status: "running" as const, startedAt: null, messages: [{ id: "u", role: "user" as const, text: "go" }, { id: "a", role: "assistant" as const, text: "Work", streaming: true }] }];
    engine.openTask = async (taskId) => ({ task: { id: taskId, title: "", cwd: "", updatedAt: 0, state: "idle" }, options: {} as TaskOptions, turns, olderCursor: null });
    const { handlers } = createTasks(engine, broadcast);
    await handlers["zane.task.open"]({ taskId: "x" });
    emit({ type: "request", taskId: "x", turnId: "t", request: { id: "r", approval: { type: "command", description: "May I?" } } });
    await settle();
    turns = [{ id: "t", status: "completed" as const, startedAt: null, messages: [{ id: "u", role: "user" as const, text: "go" }, { id: "b", role: "assistant" as const, text: "Done" }] }];
    emit({ type: "reset" });
    await settle();
    const last = sent.at(-1)?.params as unknown as TaskUpdate;
    expect(last).toMatchObject({ state: "idle", requests: [], removed: ["a"] });
    expect(last.messages.map((m) => m.id)).toEqual(["u", "b"]);
  });

  test("a recorded Codex session plays through the Codex engine", async () => {
    const codex = new CodexEngine();
    codex.openTask = async (taskId) => ({ task: { id: taskId, title: "", cwd: "", updatedAt: 0, state: "idle" }, options: {} as TaskOptions, turns: [], olderCursor: null });
    const { sent, broadcast } = phones();
    const { handlers } = createTasks(codex, broadcast);
    const frames = recording.live as { method: string; params: Record<string, unknown> }[];
    await handlers["zane.task.open"]({ taskId: String(frames[0].params.threadId) });
    for (const frame of frames) codex.handle(frame);
    await settle();
    expect(shown(sent).map((m) => m.role)).toEqual(["user", "assistant", "tool", "assistant"]);
    expect(shown(sent).every((m) => !m.streaming)).toBe(true);
  });
});
