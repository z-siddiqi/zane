import { SvelteSet } from "svelte/reactivity";

import { EVENTS, type Answer, type Message, type StartTask, type TaskOptions, type TaskSummary, type TaskUpdate, type TaskView } from "../../shared/api";
import { socket } from "./socket.svelte";

/**
 * Tasks as Anchor reports them. Anchor keeps each task's state, so this only shows it: a list
 * for Home, and the one task that's open, kept current by Anchor's updates.
 */
class TasksStore {
  /** Recent tasks, newest first. */
  list = $state<TaskSummary[]>([]);
  /** The open task. */
  current = $state<TaskView | null>(null);
  error = $state<string | null>(null);
  /** The task the delete sheet is asking about. */
  confirming = $state<TaskSummary | null>(null);
  /** Tasks deleted while the app is open, from here or anywhere else. */
  deleted = new SvelteSet<string>();
  #openId: string | null = null;
  #listVersion = 0;

  constructor() {
    const offMessage = socket.onMessage((message) => this.#handle(message.method, message.params));
    const offConnect = socket.onConnect(() => {
      void this.fetch();
      // After a reconnect Anchor sends the whole task again, so nothing missed needs merging.
      if (this.#openId) void this.open(this.#openId);
    });
    import.meta.hot?.dispose(() => {
      offMessage();
      offConnect();
      this.close();
    });
  }

  async fetch(): Promise<void> {
    const version = ++this.#listVersion;
    try {
      const { tasks } = await socket.request<{ tasks: TaskSummary[] }>("zane.tasks.list", { limit: 50 });
      if (version === this.#listVersion) this.list = tasks.filter((task) => !this.deleted.has(task.id));
    } catch (err) {
      if (socket.isHealthy) console.warn("Couldn't load recent tasks", err);
    }
  }

  /** One page of a folder's tasks, newest first. */
  page(path: string, cursor: string | null) {
    return socket.request<{ tasks: TaskSummary[]; nextCursor: string | null }>("zane.tasks.list", { path, cursor, limit: 30 });
  }

  async open(taskId: string): Promise<void> {
    if (this.#openId !== taskId) this.close();
    this.#openId = taskId;
    this.error = null;
    if (!socket.isHealthy) return;
    socket.send({ type: "orbit.subscribe", threadId: taskId });
    try {
      const view = await socket.request<TaskView>("zane.task.open", { taskId });
      if (this.#openId === taskId) this.current = view;
    } catch (err) {
      if (this.#openId === taskId) this.error = err instanceof Error ? err.message : "Couldn't load this task.";
    }
  }

  close() {
    if (this.#openId) socket.send({ type: "orbit.unsubscribe", threadId: this.#openId });
    this.#openId = null;
    this.current = null;
    this.error = null;
  }

  clear() {
    this.#listVersion++;
    this.close();
    this.list = [];
    this.deleted.clear();
    this.confirming = null;
  }

  async older(): Promise<void> {
    const taskId = this.current?.task.id;
    const cursor = this.current?.olderCursor;
    if (!taskId || !cursor) return;
    const page = await socket.request<{ messages: Message[]; olderCursor: string | null }>("zane.task.older", { taskId, cursor });
    const view = this.current;
    if (view?.task.id !== taskId || view.olderCursor !== cursor) return;
    const known = new Set(view.messages.map((message) => message.id));
    const older = page.messages.filter((message) => !known.has(message.id));
    this.current = { ...view, messages: [...older, ...view.messages], olderCursor: page.olderCursor };
  }

  start(task: StartTask) {
    return socket.request<{ taskId: string }>("zane.task.start", task);
  }

  /** Replies to the open task: a new turn, or more input for the running one. */
  async send(text: string, images: string[], options?: Partial<TaskOptions>): Promise<void> {
    if (!this.current) throw new Error("No task is open.");
    const { task, options: previous } = this.current;
    await socket.request("zane.task.send", { taskId: task.id, text, images, options });
    if (options && this.current?.options === previous) Object.assign(previous, options);
  }

  /** Stops the task if it's running, then deletes it for good. */
  async delete(taskId: string): Promise<void> {
    await socket.request("zane.task.delete", { taskId });
    this.#forget(taskId);
  }

  #forget(taskId: string): void {
    if (this.#openId === taskId) this.close();
    this.deleted.add(taskId);
    this.list = this.list.filter((t) => t.id !== taskId);
  }

  async stop(): Promise<void> {
    if (this.current) await socket.request("zane.task.stop", { taskId: this.current.task.id });
  }

  async answer(requestId: string, answer: Answer): Promise<void> {
    if (this.current) await socket.request("zane.task.answer", { taskId: this.current.task.id, requestId, answer });
  }

  #handle(method: unknown, params: unknown): void {
    if (method === EVENTS.taskDeleted) {
      this.#forget((params as { taskId: string }).taskId);
    } else if (method === EVENTS.tasksChanged) {
      const task = (params as { task: TaskSummary }).task;
      // A late update mustn't bring a deleted task back.
      if (this.deleted.has(task.id)) return;
      this.list = [task, ...this.list.filter((t) => t.id !== task.id)].sort((a, b) => b.updatedAt - a.updatedAt);
      if (this.current?.task.id === task.id) this.current = { ...this.current, task: { ...task, state: this.current.task.state } };
    } else if (method === EVENTS.taskUpdated) {
      const update = params as TaskUpdate;
      const view = this.current;
      if (view?.task.id !== update.taskId) return;
      const messages = view.messages.filter((m) => !update.removed.includes(m.id));
      for (const message of update.messages) {
        const index = messages.findIndex((m) => m.id === message.id);
        if (index >= 0) messages[index] = message;
        else messages.push(message);
      }
      this.current = { ...view, task: { ...view.task, state: update.state }, startedAt: update.startedAt, requests: update.requests, messages };
    }
  }
}

export const tasks = new TasksStore();
