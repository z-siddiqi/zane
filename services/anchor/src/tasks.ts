import { DEFAULT_OPTIONS, EVENTS, type Answer, type Message, type StartTask, type TaskOptions, type TaskSummary } from "../../../shared/api";
import type { Engine, FormAnswers } from "./engine";
import { UPLOADS } from "./rpc/images";
import { taskContext } from "./rpc/projects";
import type { Handlers } from "./rpc/methods";
import { applyEvent, messages, openQuestion, shownRequests, takeUpdate, view, type OpenTask, type OpenEvent } from "./task-state";

// Zane's side of every task, whatever engine runs it: the rules a task starts under, each open
// task's state, and the updates phones get. Engines only translate their protocol into events.

const MAX_OPEN = 50;
const FLUSH_MS = 100;

interface TrackedTask extends OpenTask {
  /** Events that arrive while the task loads, applied once it has. */
  backlog: OpenEvent[] | null;
  loaded: Promise<void>;
  flush: ReturnType<typeof setTimeout> | null;
  touched: number;
}

/** Zane's task API over `engine`, telling phones about changes through `broadcast`. */
export function createTasks(engine: Engine, broadcast: (message: unknown) => void) {
  const open = new Map<string, TrackedTask>();

  engine.onEvent((event) => {
    if (event.type === "account") {
      broadcast({ method: EVENTS.accountChanged });
      return;
    }
    if (event.type === "reset") {
      for (const task of open.values()) {
        // The handshake already sent any queued open. Keep its snapshot and live events together.
        if (task.backlog || (event.taskId && event.taskId !== task.task.id)) continue;
        task.loaded = reload(task).catch((err) => console.warn(`[anchor] couldn't reload task ${task.task.id}`, err));
      }
      return;
    }
    if (event.type === "deleted") {
      const task = open.get(event.taskId);
      if (task?.flush) clearTimeout(task.flush);
      open.delete(event.taskId);
      broadcast({ method: EVENTS.taskDeleted, params: { taskId: event.taskId } });
      return;
    }
    if (event.type === "summary") {
      const task = open.get(event.task.id);
      if (task) task.task = event.task;
      announce(event.task);
      return;
    }
    const task = open.get(event.taskId);
    if (!task) return;
    if (task.backlog) task.backlog.push(event);
    else apply(task, event);
  });

  // Requests from phones

  const handlers = {
    "zane.tasks.list": async ({ path, cursor, limit }) => {
      const page = await engine.listTasks({ path: path || undefined, cursor: cursor || null, limit });
      return { ...page, tasks: page.tasks.map(withRequest) };
    },
    "zane.task.open": async ({ taskId }) => view(await load(taskId)),
    "zane.task.older": ({ taskId, cursor }) => older(taskId, cursor),
    "zane.task.start": ({ cwd, text, images, options }) => start({ cwd, text, images: uploads(images), options }),
    "zane.task.send": ({ taskId, text, images, options }) => send(taskId, text, uploads(images), options),
    "zane.task.stop": ({ taskId }) => engine.stop(taskId),
    /** Stops the task if it's running, then deletes it for good. */
    "zane.task.delete": async ({ taskId }) => {
      await engine.stop(taskId);
      await engine.delete(taskId);
    },
    "zane.task.answer": ({ taskId, requestId, answer }) => answerRequest(taskId, requestId, answer),
    "zane.task.skills": async ({ taskId }) => {
      const { task } = await load(taskId);
      return { skills: await engine.skills(task.cwd) };
    },
    "zane.task.files": async ({ taskId, query }) => {
      const { task } = await load(taskId);
      return { files: await engine.searchFiles(task.cwd, query) };
    },
    "zane.models": async () => ({ models: await engine.models() }),
    "zane.account": () => engine.account(),
    "zane.account.resetLimits": async ({ creditId }) => ({ outcome: await engine.resetLimits(creditId || undefined) }),
  } satisfies Handlers;

  /** `title` names the task; only Anchor's own tasks (scheduled runs) pass one. */
  async function start(params: StartTask, title?: string): Promise<{ taskId: string }> {
    const { cwd, text, images: photos } = params;
    if (!text.trim() && !photos.length) throw new Error("Nothing to send.");
    const options = { ...DEFAULT_OPTIONS, ...params.options };
    const { task, options: started } = await engine.startTask({ cwd, options, title, ...(await taskContext(cwd)) });
    track(task.id, { task, options: started, turns: [], olderCursor: null });
    await send(task.id, text, photos);
    return { taskId: task.id };
  }

  async function answerRequest(taskId: string, requestId: string, answer: Answer): Promise<void> {
    const question = openQuestion(await load(taskId));
    if (question?.id !== requestId) return engine.answer(taskId, requestId, answer);
    const form = question.input;
    const fields = "fields" in answer ? answer.fields : Object.fromEntries(form.fields.map(({ name }) => [name, ["I'd rather not answer."]]));
    await send(taskId, Object.values(fields).flat().join("\n"), [], undefined, { form, fields });
  }

  async function send(taskId: string, text: string, photos: string[], options?: Partial<TaskOptions>, answers?: FormAnswers): Promise<void> {
    if (!text.trim() && !photos.length) throw new Error("Nothing to send.");
    const task = await load(taskId);
    if (options) task.options = { ...task.options, ...options };
    const message: Message = { id: `sent-${crypto.randomUUID()}`, role: "user", text, ...(photos.length ? { images: photos } : {}), sending: true };
    task.sending.push(message);
    task.changed.add(message.id);
    schedule(task);
    announce(task.task);
    try {
      // Read from disk each turn, so a phone can never turn the network on.
      const { network = false } = await taskContext(task.task.cwd);
      await engine.send(taskId, { text, images: photos, clientId: message.id, answers }, { ...task.options, network });
    } catch (err) {
      task.sending = task.sending.filter((m) => m.id !== message.id);
      task.removed.add(message.id);
      schedule(task);
      announce(task.task);
      throw err;
    }
  }

  async function lastReply(taskId: string): Promise<string> {
    const { turns } = await load(taskId);
    return turns.flatMap((turn) => turn.messages).findLast((m) => m.role === "assistant" && !m.kind)?.text ?? "";
  }

  async function older(taskId: string, cursor: string): Promise<{ messages: Message[]; olderCursor: string | null }> {
    // Each phone pages independently. Only the live window belongs in the shared cache.
    const page = await engine.olderTurns(taskId, cursor);
    return { messages: page.turns.flatMap((turn) => turn.messages), olderCursor: page.olderCursor };
  }

  // State

  /** An open task, loading it from the engine the first time. */
  async function load(taskId: string): Promise<TrackedTask> {
    let task = open.get(taskId);
    if (!task) {
      const created = track(taskId, null);
      created.loaded = readSnapshot(created).catch((err) => {
        if (open.get(taskId) === created) open.delete(taskId);
        throw err;
      });
      task = created;
    }
    await task.loaded;
    task.touched = Date.now();
    return task;
  }

  async function readSnapshot(task: TrackedTask): Promise<void> {
    const backlog: OpenEvent[] = [];
    task.backlog = backlog;
    try {
      const { task: summary, options, turns, olderCursor } = await engine.openTask(task.task.id, taskContext);
      Object.assign(task, { task: summary, options, turns, olderCursor });
    } finally {
      task.backlog = null;
      for (const event of backlog) apply(task, event);
    }
  }

  async function reload(task: TrackedTask): Promise<void> {
    const before = messages(task);
    task.requests = [];
    await readSnapshot(task);
    const after = new Set(messages(task).map((message) => message.id));
    for (const { id } of before) if (!after.has(id)) task.removed.add(id);
    for (const id of after) task.changed.add(id);
    schedule(task);
  }

  function track(taskId: string, page: Pick<OpenTask, "task" | "options" | "turns" | "olderCursor"> | null): TrackedTask {
    const task: TrackedTask = {
      task: { id: taskId, title: "", cwd: "", updatedAt: 0, state: "idle" },
      options: DEFAULT_OPTIONS,
      turns: [],
      requests: [],
      sending: [],
      olderCursor: null,
      backlog: page ? null : [],
      loaded: Promise.resolve(),
      changed: new Set(),
      removed: new Set(),
      flush: null,
      touched: Date.now(),
      ...page,
    };
    open.set(taskId, task);
    evict();
    return task;
  }

  /** Forget the least recently used idle tasks; they reload from the engine when opened again. */
  function evict(): void {
    const idle = [...open.entries()]
      .filter(([, task]) => !task.backlog && !task.turns.some((turn) => turn.status === "running") && !task.requests.length)
      .sort(([, a], [, b]) => a.touched - b.touched);
    while (open.size > MAX_OPEN && idle.length) open.delete(idle.shift()![0]);
  }

  function apply(task: TrackedTask, event: OpenEvent): void {
    const before = shownRequests(task).map((request) => request.id);
    if (!applyEvent(task, event)) return;
    const waiting = shownRequests(task);
    const added = waiting.filter((request) => !before.includes(request.id));
    if (added.length || waiting.length !== before.length) announce(task.task);
    for (const { input, approval } of added) {
      const text = input?.message ?? approval?.description ?? "";
      broadcast({ method: EVENTS.taskWaiting, params: { taskId: task.task.id, title: task.task.title, text } });
    }
    schedule(task);
  }

  // Views and updates

  /** A summary with what the task is waiting for, when it's open here. */
  function withRequest(summary: TaskSummary): TaskSummary {
    const task = open.get(summary.id);
    const request = task && shownRequests(task)[0];
    return request ? { ...summary, state: "waiting", request } : summary;
  }

  /** Tells every phone a task's summary changed, so Home's lists stay current. */
  function announce(summary: TaskSummary): void {
    broadcast({ method: EVENTS.tasksChanged, params: { task: withRequest(summary) } });
  }

  /** Sends what changed at most every FLUSH_MS, so streaming text doesn't flood the phones. */
  function schedule(task: TrackedTask): void {
    task.flush ??= setTimeout(() => {
      task.flush = null;
      broadcast({ method: EVENTS.taskUpdated, params: takeUpdate(task) });
    }, FLUSH_MS);
  }

  return { handlers, start, send, lastReply };
}

export type Tasks = ReturnType<typeof createTasks>;

// Rules

/** Photos the phone saved through Anchor; a path anywhere else would show Codex any image on the Mac. */
function uploads(paths: string[]): string[] {
  return paths.filter((path) => path.startsWith(`${UPLOADS}/`) && !path.includes(".."));
}
