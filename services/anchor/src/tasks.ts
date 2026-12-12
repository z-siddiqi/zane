import {
  EVENTS,
  type Answer,
  type Message,
  type Request,
  type StartTask,
  type TaskOptions,
  type TaskState,
  type TaskSummary,
  type TaskUpdate,
  type TaskView,
} from "../../../shared/api";
import { broadcast } from "./config";
import type { Engine, TaskEvent, TurnSnapshot } from "./engine";
import { UPLOADS } from "./rpc/images";
import { taskContext } from "./rpc/projects";

// Zane's side of every task, whatever engine runs it: the rules a task starts under, each open
// task's state, and the updates phones get. Engines only translate their protocol into events.

const MAX_OPEN = 50;
const FLUSH_MS = 100;

const DEFAULT_OPTIONS: TaskOptions = {
  model: "",
  reasoningEffort: "medium",
  serviceTier: "default",
  personality: "default",
  sandbox: "workspace-write",
  mode: "code",
};

interface Open {
  task: TaskSummary;
  options: TaskOptions;
  turns: TurnSnapshot[];
  requests: (Request & { turnId: string | null })[];
  /** Sent from a phone, not yet recorded by the engine. */
  sending: Message[];
  olderCursor: string | null;
  /** Events that arrive while the task loads, applied once it has. */
  backlog: TaskEvent[] | null;
  loaded: Promise<void>;
  changed: Set<string>;
  removed: Set<string>;
  flush: ReturnType<typeof setTimeout> | null;
  touched: number;
}

/** Zane's task API over `engine`, telling phones about changes through `broadcast`. */
export function createTasks(engine: Engine, broadcast: (message: unknown) => void) {
  const open = new Map<string, Open>();

  engine.onEvent((event) => {
    if (event.type === "account") {
      broadcast({ method: EVENTS.accountChanged });
      return;
    }
    if (event.type === "reset") {
      for (const task of open.values()) void reload(task).catch((err) => console.warn(`[anchor] couldn't reload task ${task.task.id}`, err));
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

  const handlers: Record<string, (params: Record<string, unknown>) => Promise<unknown>> = {
    "zane.tasks.list": async (p) => {
      const page = await engine.listTasks({ path: string(p.path) || undefined, cursor: string(p.cursor) || null, limit: Number(p.limit) || 50 });
      return { ...page, tasks: page.tasks.map(withRequest) };
    },
    "zane.task.open": async (p) => view(await load(required(p, "taskId"))),
    "zane.task.older": (p) => older(required(p, "taskId"), required(p, "cursor")),
    "zane.task.start": (p) => start(p as unknown as StartTask),
    "zane.task.send": async (p) => {
      await send(required(p, "taskId"), string(p.text), images(p.images), p.options as Partial<TaskOptions> | undefined);
      return {};
    },
    "zane.task.stop": async (p) => {
      await engine.stop(required(p, "taskId"));
      return {};
    },
    /** Stops the task if it's running, then deletes it for good. */
    "zane.task.delete": async (p) => {
      const taskId = required(p, "taskId");
      await engine.stop(taskId);
      await engine.delete(taskId);
      return {};
    },
    "zane.task.answer": async (p) => {
      await engine.answer(required(p, "taskId"), required(p, "requestId"), p.answer as Answer);
      return {};
    },
    "zane.task.skills": async (p) => ({ skills: await engine.skills((await load(required(p, "taskId"))).task.cwd) }),
    "zane.task.files": async (p) => ({ files: await engine.searchFiles((await load(required(p, "taskId"))).task.cwd, string(p.query)) }),
    "zane.models": async () => ({ models: await engine.models() }),
    "zane.account": () => engine.account(),
    "zane.account.resetLimits": async (p) => ({ outcome: await engine.resetLimits(string(p.creditId) || undefined) }),
  };

  /** `title` names the task; only Anchor's own tasks (scheduled runs) pass one. */
  async function start(params: StartTask, title?: string): Promise<{ taskId: string }> {
    const cwd = string(params.cwd);
    if (!cwd) throw new Error("Pick a folder or agent first.");
    const options = safeOptions(params.options ?? {}, DEFAULT_OPTIONS);
    const { task, options: started } = await engine.startTask({ cwd, options, title, ...(await taskContext(cwd)) });
    track(task.id, { task, options: started, turns: [], olderCursor: null });
    await send(task.id, string(params.text), images(params.images), started);
    return { taskId: task.id };
  }

  async function send(taskId: string, text: string, photos: string[], options?: Partial<TaskOptions>): Promise<void> {
    if (!text.trim() && !photos.length) throw new Error("Nothing to send.");
    const task = await load(taskId);
    if (options) task.options = safeOptions(options, task.options);
    const message: Message = { id: `sent-${crypto.randomUUID()}`, role: "user", text, ...(photos.length ? { images: photos } : {}), sending: true };
    task.sending.push(message);
    changed(task, message.id);
    try {
      // Read from disk each turn, so a phone can never turn the network on.
      const { network = false } = await taskContext(task.task.cwd);
      await engine.send(taskId, { text, images: photos, clientId: message.id }, { ...task.options, network });
    } catch (err) {
      task.sending = task.sending.filter((m) => m.id !== message.id);
      task.removed.add(message.id);
      schedule(task);
      throw err;
    }
  }

  async function older(taskId: string, cursor: string): Promise<{ messages: Message[]; olderCursor: string | null }> {
    const task = await load(taskId);
    const page = await engine.olderTurns(taskId, cursor);
    const known = new Set(task.turns.map((turn) => turn.id));
    const turns = page.turns.filter((turn) => !known.has(turn.id));
    task.turns = [...turns, ...task.turns];
    task.olderCursor = page.olderCursor;
    return { messages: turns.flatMap((turn) => turn.messages), olderCursor: page.olderCursor };
  }

  // State

  /** An open task, loading it from the engine the first time. */
  async function load(taskId: string): Promise<Open> {
    let task = open.get(taskId);
    if (!task) {
      const created = track(taskId, null);
      created.loaded = engine.openTask(taskId).then((page) => {
        Object.assign(created, { task: page.task, options: page.options, turns: page.turns, olderCursor: page.olderCursor });
        const backlog = created.backlog ?? [];
        created.backlog = null;
        for (const event of backlog) apply(created, event);
      }, (err) => {
        open.delete(taskId);
        throw err;
      });
      task = created;
    }
    await task.loaded;
    task.touched = Date.now();
    return task;
  }

  /** Reads a task again from the engine, then tells phones what changed. */
  async function reload(task: Open): Promise<void> {
    const before = messages(task).map((message) => message.id);
    task.backlog = [];
    task.requests = [];
    const page = await engine.openTask(task.task.id).catch((err) => {
      task.backlog = null;
      throw err;
    });
    Object.assign(task, { task: page.task, options: page.options, turns: page.turns, olderCursor: page.olderCursor });
    const backlog = task.backlog ?? [];
    task.backlog = null;
    for (const event of backlog) apply(task, event);
    const after = messages(task).map((message) => message.id);
    for (const id of before) if (!after.includes(id)) task.removed.add(id);
    for (const id of after) task.changed.add(id);
    schedule(task);
  }

  function track(taskId: string, page: Pick<Open, "task" | "options" | "turns" | "olderCursor"> | null): Open {
    const task: Open = {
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

  function apply(task: Open, event: TaskEvent): void {
    switch (event.type) {
      case "turn": {
        const turn = turnOf(task, event.turnId);
        turn.status = event.status;
        if (event.startedAt !== undefined) turn.startedAt = event.startedAt;
        if (event.status !== "running") {
          // Whatever was still going ended with the turn, and the engine won't take answers for it.
          for (const message of turn.messages) {
            if (!message.streaming && message.status !== "running") continue;
            message.streaming = false;
            if (message.status === "running") message.status = "failed";
            task.changed.add(message.id);
          }
          task.requests = task.requests.filter((request) => request.turnId !== event.turnId);
        }
        break;
      }
      case "message": {
        const found = find(task, event.message.id);
        if (found) found.turn.messages[found.index] = prefer(found.turn.messages[found.index], event.message);
        else turnOf(task, event.turnId).messages.push(event.message);
        task.sending = task.sending.filter((message) => message.id !== event.message.id);
        task.changed.add(event.message.id);
        break;
      }
      case "delta": {
        const found = find(task, event.messageId);
        if (!found) {
          turnOf(task, event.turnId).messages.push({ id: event.messageId, role: event.role, kind: event.kind, text: event.text, streaming: true });
        } else {
          const message = found.turn.messages[found.index];
          // Deltas after completion repeat text we already have.
          if (!message.streaming) return;
          message.text += event.text;
        }
        task.changed.add(event.messageId);
        break;
      }
      case "remove": {
        const found = find(task, event.messageId);
        if (!found) return;
        found.turn.messages.splice(found.index, 1);
        task.changed.delete(event.messageId);
        task.removed.add(event.messageId);
        break;
      }
      case "request":
        task.requests = [...task.requests.filter((r) => r.id !== event.request.id), { ...event.request, turnId: event.turnId }];
        announce(task.task);
        broadcast({
          method: EVENTS.taskWaiting,
          params: { taskId: task.task.id, title: task.task.title, text: event.request.approval?.description ?? event.request.questions?.[0]?.question ?? "" },
        });
        break;
      case "resolved":
        task.requests = task.requests.filter((request) => request.id !== event.requestId);
        announce(task.task);
        break;
    }
    schedule(task);
  }

  // Views and updates

  /** A summary with what the task is waiting for, when it's open here. */
  function withRequest(summary: TaskSummary): TaskSummary {
    const request = open.get(summary.id)?.requests[0];
    if (!request) return summary;
    const { turnId: _turnId, ...shown } = request;
    return { ...summary, state: "waiting", request: shown };
  }

  /** Tells every phone a task's summary changed, so Home's lists stay current. */
  function announce(summary: TaskSummary): void {
    broadcast({ method: EVENTS.tasksChanged, params: { task: withRequest(summary) } });
  }

  function changed(task: Open, messageId: string): void {
    task.changed.add(messageId);
    schedule(task);
  }

  function state(task: Open): { state: TaskState; startedAt: number | null } {
    const running = task.turns.findLast((turn) => turn.status === "running");
    return { state: task.requests.length ? "waiting" : running ? "working" : "idle", startedAt: running?.startedAt ?? null };
  }

  function messages(task: Open): Message[] {
    return [...task.turns.flatMap((turn) => turn.messages), ...task.sending];
  }

  function view(task: Open): TaskView {
    const { state: taskState, startedAt } = state(task);
    return {
      task: { ...task.task, state: taskState },
      options: task.options,
      startedAt,
      messages: messages(task),
      requests: task.requests.map(({ turnId: _turnId, ...request }) => request),
      olderCursor: task.olderCursor,
    };
  }

  /** Sends what changed at most every FLUSH_MS, so streaming text doesn't flood the phones. */
  function schedule(task: Open): void {
    task.flush ??= setTimeout(() => {
      task.flush = null;
      const update: TaskUpdate = {
        taskId: task.task.id,
        ...state(task),
        messages: messages(task).filter((message) => task.changed.has(message.id)),
        removed: [...task.removed],
        requests: view(task).requests,
      };
      task.changed.clear();
      task.removed.clear();
      broadcast({ method: EVENTS.taskUpdated, params: update });
    }, FLUSH_MS);
  }

  return { handlers, start };
}

export type Tasks = ReturnType<typeof createTasks>;

/** The Zane methods Anchor serves, filled once index.ts picks the engine. */
export const handlers: Tasks["handlers"] = {};

export function serveTasks(engine: Engine): Tasks {
  const tasks = createTasks(engine, broadcast);
  Object.assign(handlers, tasks.handlers);
  return tasks;
}

/** A finished copy beats a streaming one; between two streaming copies the longer wins. */
function prefer(current: Message, incoming: Message): Message {
  if (!incoming.streaming || !current.streaming) return incoming.streaming ? current : incoming;
  return incoming.text.length > current.text.length ? incoming : current;
}

function turnOf(task: Open, turnId: string): TurnSnapshot {
  let turn = task.turns.find((candidate) => candidate.id === turnId);
  if (!turn) {
    turn = { id: turnId, status: "running", startedAt: null, messages: [] };
    task.turns.push(turn);
  }
  return turn;
}

function find(task: Open, messageId: string): { turn: TurnSnapshot; index: number } | null {
  for (const turn of task.turns) {
    const index = turn.messages.findIndex((message) => message.id === messageId);
    if (index >= 0) return { turn, index };
  }
  return null;
}

// Rules

/** Only known values, and never full disk access, whatever a phone sends. */
function safeOptions(picked: Partial<TaskOptions>, base: TaskOptions): TaskOptions {
  const personalities = ["default", "friendly", "pragmatic", "none"];
  return {
    model: typeof picked.model === "string" ? picked.model : base.model,
    reasoningEffort: typeof picked.reasoningEffort === "string" && picked.reasoningEffort ? picked.reasoningEffort : base.reasoningEffort,
    serviceTier: typeof picked.serviceTier === "string" && picked.serviceTier ? picked.serviceTier : base.serviceTier,
    personality: personalities.includes(picked.personality as string) ? picked.personality! : base.personality,
    sandbox: picked.sandbox === "read-only" ? "read-only" : picked.sandbox === "workspace-write" ? "workspace-write" : base.sandbox,
    mode: picked.mode === "plan" || picked.mode === "code" ? picked.mode : base.mode,
  };
}

function string(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function required(params: Record<string, unknown>, key: string): string {
  const value = string(params[key]).trim();
  if (!value) throw new Error(`${key} is required`);
  return value;
}

/** Photos the phone saved through Anchor; a path anywhere else would show Codex any image on the Mac. */
function images(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((path): path is string => typeof path === "string" && path.startsWith(`${UPLOADS}/`) && !path.includes(".."));
}
