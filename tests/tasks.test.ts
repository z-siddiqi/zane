import { expect, mock, test } from "bun:test";
import { EventEmitter, once } from "node:events";
import { join } from "node:path";

import { DEFAULT_OPTIONS, EVENTS, type TaskSummary, type TaskView } from "../shared/api";
import type { TaskSpec, TurnInput } from "../services/anchor/src/engine";
import { CodexEngine } from "../services/anchor/src/engines/codex";
import { turnFromSnapshot } from "../services/anchor/src/engines/codex/items";
import { asyncAnswer } from "../services/anchor/src/engines/codex/questions";
import { chatBlocks } from "../src/lib/labels";
import { UPLOADS } from "../services/anchor/src/rpc/images";
import { createRouter } from "../services/anchor/src/rpc/router";
import { createTasks } from "../services/anchor/src/tasks";

const task: TaskSummary = { id: "x", title: "Task", cwd: "/w", updatedAt: 0, state: "idle" };
const params = { threadId: task.id, turnId: "turn" };
const snapshot = { task, options: DEFAULT_OPTIONS, olderCursor: "before" };

function session() {
  const codex = new CodexEngine();
  codex.openTask = async () => ({ ...snapshot, turns: [] });
  const phone = new EventEmitter();
  const { handlers } = createTasks(codex, (frame) => {
    const { method, params } = frame as { method: string; params: unknown };
    phone.emit(method, params);
  });
  const open = () => handlers["zane.task.open"]({ taskId: task.id }) as Promise<TaskView>;
  return { codex, handlers, open, phone };
}

test("task start rejects empty input, filters attachments and enforces access limits", async () => {
  const { codex, handlers } = session();
  const start = mock(async ({ options }: TaskSpec) => ({ task, options }));
  codex.startTask = start;
  const send = mock(async () => {});
  codex.send = send;
  const answer = createRouter(handlers);
  const launch = async (params: object) => (await answer({ id: 1, method: "zane.task.start", params }))?.error;
  expect(await launch({ cwd: task.cwd, images: ["/etc/hosts"] })).toMatchObject({ message: "Nothing to send." });
  expect(await launch({ cwd: task.cwd, text: "hi", options: { sandbox: "danger-full-access" } })).toMatchObject({ code: -32602 });
  expect(start).not.toHaveBeenCalled();

  const photo = join(UPLOADS, "a.jpg");
  expect(await launch({ cwd: task.cwd, images: [photo, "/etc/hosts"], options: { sandbox: "workspace-write", network: true } })).toBeUndefined();
  expect(start.mock.calls[0][0].options.sandbox).toBe("workspace-write");
  expect(send).toHaveBeenCalledWith(
    task.id,
    expect.objectContaining({ images: [photo] }),
    expect.objectContaining({ sandbox: "workspace-write", network: false }),
  );
});

test("Codex replaces the pending message and finishes the streamed reply in place", async () => {
  const { codex, handlers, open, phone } = session();
  codex.startTask = async () => snapshot;
  let clientId = "";
  codex.send = async (_, input) => {
    clientId = input.clientId;
  };
  const photo = join(UPLOADS, "a.jpg");
  const sending = once(phone, EVENTS.taskUpdated);
  await handlers["zane.task.start"]({ cwd: task.cwd, text: "hi", images: [photo], options: {} });
  const [pending] = await sending;
  expect(pending.messages).toMatchObject([{ id: clientId, text: "hi", sending: true, images: [photo] }]);

  const item = {
    type: "userMessage", id: "u", clientId,
    content: [{ type: "text", text: "hi" }, { type: "localImage", path: photo }],
  };
  codex.handle({ method: "item/completed", params: { ...params, item } });
  for (const delta of ["Hel", "lo"]) {
    codex.handle({ method: "item/agentMessage/delta", params: { ...params, itemId: "a", delta } });
  }
  expect((await open()).messages).toMatchObject([
    { id: clientId, role: "user", images: [photo] },
    { id: "a", text: "Hello", streaming: true },
  ]);

  codex.handle({ method: "item/completed", params: { ...params, item: { type: "agentMessage", id: "a", text: "Hello!" } } });
  codex.handle({ method: "turn/completed", params: { ...params, turn: { status: "completed" } } });
  const [done] = await once(phone, EVENTS.taskUpdated);
  expect(done.state).toBe("idle");
  expect(done.messages).toEqual([
    { id: clientId, role: "user", text: "hi", images: [photo] },
    { id: "a", role: "assistant", text: "Hello!" },
    { id: "worked-turn", role: "tool", kind: "worked", text: "" },
  ]);
});

test("interrupting a turn clears its approval and stops the running command", async () => {
  const { codex, open, phone } = session();
  await open();
  const item = { id: "c", type: "commandExecution", status: "inProgress", command: "ls" };
  codex.handle({ method: "item/started", params: { ...params, item } });
  const waiting = once(phone, EVENTS.taskWaiting);
  codex.handle({ id: 7, method: "item/commandExecution/requestApproval", params: { ...params, itemId: item.id, command: "ls" } });
  expect(await waiting).toMatchObject([{ taskId: task.id }]);
  expect(await open()).toMatchObject({ task: { state: "waiting" }, requests: [{ messageId: "c", approval: { command: "ls" } }] });

  codex.handle({ method: "turn/completed", params: { ...params, turn: { status: "interrupted" } } });
  const [update] = await once(phone, EVENTS.taskUpdated);
  expect(update).toMatchObject({ state: "idle", requests: [] });
  expect(update.messages).toContainEqual(expect.objectContaining({ id: "c", status: "failed", streaming: false }));
});

test("an async question stays open past its turn, and the answer closes it", async () => {
  const { codex, handlers, open, phone } = session();
  await open();
  const waiting = mock(() => {});
  phone.on(EVENTS.taskWaiting, waiting);
  const item = { id: "ask", type: "agentMessage", text: "Which?\n- Red", questions: [{ title: "Which?", options: ["Red"] }] };
  codex.handle({ method: "item/started", params: { ...params, item } });
  codex.handle({ method: "item/completed", params: { ...params, item } });
  codex.handle({ method: "turn/completed", params: { ...params, turn: { status: "completed" } } });
  expect(await open()).toMatchObject({ task: { state: "waiting" }, startedAt: null, requests: [{ id: "ask", input: { message: "Which?" } }] });
  expect(waiting).toHaveBeenCalledTimes(1);

  const name = '["request_user_input_async","ask",0]';
  let sent: TurnInput | undefined;
  codex.send = async (_, input) => { sent = input; };
  await handlers["zane.task.answer"]({ taskId: task.id, requestId: "ask", answer: { fields: { [name]: ["Red"] } } });
  expect(sent).toMatchObject({ text: "Red", answers: { fields: { [name]: ["Red"] } } });
  expect(await open()).toMatchObject({ task: { state: "idle" }, requests: [] });

  const recorded = turnFromSnapshot({ id: "t", items: [{ id: "u", type: "userMessage", content: [{ type: "text", text: asyncAnswer(sent!.answers!.form, sent!.answers!.fields) }] }] });
  expect(recorded?.messages[0]).toMatchObject({ role: "user", text: "Red" });
});

test("opening mid-turn keeps live text and reconnect replaces it with the completed answer", async () => {
  const { codex, open, phone } = session();
  const question = { id: "u", role: "user", text: "go" } as const;
  const turn = { id: params.turnId, startedAt: null };
  const options = { ...DEFAULT_OPTIONS, sandbox: "read-only" } as const;
  codex.openTask = async () => ({ task, options, olderCursor: null, turns: [{ ...turn, status: "running", messages: [question] }] });
  const streamed = once(phone, EVENTS.taskUpdated);
  const opening = open();
  codex.handle({ method: "item/agentMessage/delta", params: { ...params, itemId: "a", delta: "Work" } });
  // The handshake flushes queued requests before it announces the reconnect.
  codex.openTask = async () => {
    await streamed;
    return { ...snapshot, turns: [] };
  };
  codex.handle({ method: "zane/codex/reconnected" });
  const view = await opening;
  expect(view).toMatchObject({ task: { title: task.title, cwd: task.cwd }, options });
  expect(view.messages.map((m) => m.text)).toEqual(["go", "Work"]);
  await streamed;

  const answer = { id: "b", role: "assistant", text: "Done" } as const;
  codex.openTask = async () => ({ ...snapshot, turns: [{ ...turn, status: "completed", messages: [question, answer] }] });
  codex.handle({ method: "zane/codex/reconnected" });
  const [update] = await once(phone, EVENTS.taskUpdated);
  expect(update).toMatchObject({ state: "idle", removed: ["a"] });
  expect(update.messages).toContainEqual(answer);
});

test("two phones can load the same history page independently", async () => {
  const { codex, handlers, open } = session();
  const message = { id: "earlier", role: "user", text: "hello" } as const;
  codex.olderTurns = async () => ({
    turns: [{ id: "old", status: "completed", startedAt: null, messages: [message] }],
    olderCursor: null,
  });
  for (const view of [await open(), await open()]) {
    const page = await handlers["zane.task.older"]({ taskId: task.id, cursor: view.olderCursor! });
    expect(page).toEqual({ messages: [message], olderCursor: null });
  }
});

test("new Codex items show as the same steps live and from history", async () => {
  const { codex, open } = session();
  await open();
  const image = "data:image/png;base64,QUJD";
  const items = [
    { id: "hook", type: "hookPrompt", fragments: [{ text: "First" }, { text: "Second" }] },
    { id: "agent", type: "subAgentActivity", agentPath: "/root/reviewer", agentThreadId: "child", kind: "started", model: "gpt" },
    { id: "sleep", type: "sleep", durationMs: 30000 },
    { id: "output", type: "functionCallOutput", name: "preview", output: [
      { type: "input_text", text: "done" }, { type: "input_image", image_url: image }, { type: "encrypted_content" },
    ] },
    { id: "unknown", type: "futureItem" },
  ];
  for (const item of items) codex.handle({ method: "item/completed", params: { ...params, item } });
  const live = (await open()).messages;
  expect(chatBlocks(live)).toMatchObject([
    { kind: "steps", steps: [{ title: "Hook instructions", rest: "First", detail: "First\nSecond" }] },
    { kind: "agent", agent: { id: "child", name: "reviewer", model: "gpt", state: "running" } },
    { kind: "steps", steps: [
      { title: "Waited 30s", state: "done" },
      { title: "Result from preview", rest: "done", detail: "preview\n\ndone\nEncrypted content" },
    ] },
    { kind: "message", message: { images: [image] } },
  ]);
  expect(turnFromSnapshot({ id: params.turnId, status: "completed", items })?.messages.slice(0, -1)).toEqual(live);
});

test("invalid form answers leave the request pending until resolved on another client", async () => {
  const { codex, handlers, open, phone } = session();
  await open();
  const waiting = once(phone, EVENTS.taskWaiting);
  codex.handle({ id: 42, method: "mcpServer/elicitation/request", params: {
    ...params, mode: "form", message: "Name the project",
    requestedSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
  } });
  expect(await waiting).toMatchObject([{ text: "Name the project" }]);
  const [request] = (await open()).requests;
  const reply = await createRouter(handlers)({ id: 1, method: "zane.task.answer", params: {
    taskId: task.id, requestId: request.id, answer: { fields: {} },
  } });
  expect(reply?.error).toMatchObject({ message: "name is required." });
  expect((await open()).requests).toEqual([request]);
  codex.handle({ method: "serverRequest/resolved", params: { ...params, requestId: 42 } });
  expect((await open()).requests).toEqual([]);
});
