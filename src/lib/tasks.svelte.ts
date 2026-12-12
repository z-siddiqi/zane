import { EVENTS, type Answer, type Message, type StartTask, type TaskOptions, type TaskSummary, type TaskUpdate, type TaskView } from "../../shared/api";
import { SvelteSet } from "svelte/reactivity";
import { navigate } from "../router";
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

  constructor() {
    socket.onMessage((message) => this.#handle(message.method, message.params));
    socket.onConnect(() => {
      void this.fetch();
      // After a reconnect Anchor sends the whole task again, so nothing missed needs merging.
      if (this.#openId) void this.open(this.#openId);
    });
  }

  async fetch(): Promise<void> {
    const { tasks } = await socket.request<{ tasks: TaskSummary[] }>("zane.tasks.list", { limit: 50 }).catch(() => ({ tasks: this.list }));
    this.list = tasks;
  }

  /** One page of a folder's tasks, newest first. */
  page(path: string, cursor: string | null) {
    return socket.request<{ tasks: TaskSummary[]; nextCursor: string | null }>("zane.tasks.list", { path, cursor, limit: 30 });
  }

  async open(taskId: string): Promise<void> {
    if (this.#openId && this.#openId !== taskId) socket.unsubscribeThread(this.#openId);
    if (this.#openId !== taskId) this.current = null;
    this.#openId = taskId;
    this.error = null;
    socket.subscribeThread(taskId);
    try {
      const view = await socket.request<TaskView>("zane.task.open", { taskId });
      if (this.#openId === taskId) this.current = view;
    } catch (err) {
      if (this.#openId === taskId) this.error = err instanceof Error ? err.message : "Couldn't load this task.";
    }
  }

  async older(): Promise<void> {
    const view = this.current;
    if (!view?.olderCursor) return;
    const page = await socket.request<{ messages: Message[]; olderCursor: string | null }>("zane.task.older", { taskId: view.task.id, cursor: view.olderCursor });
    if (this.current !== view) return;
    this.current = { ...view, messages: [...page.messages, ...view.messages], olderCursor: page.olderCursor };
  }

  /** Starts a task in an agent's or a folder's `cwd`, then opens it. */
  async start(task: StartTask): Promise<void> {
    const { taskId } = await socket.request<{ taskId: string }>("zane.task.start", task);
    navigate("/thread/:id", { params: { id: taskId } });
  }

  /** Replies to the open task: a new turn, or more input for the running one. */
  async send(text: string, images: string[], options?: Partial<TaskOptions>): Promise<void> {
    if (this.current) await socket.request("zane.task.send", { taskId: this.current.task.id, text, images, options });
  }

  /** Stops the task if it's running, then deletes it for good. */
  async delete(taskId: string): Promise<void> {
    await socket.request("zane.task.delete", { taskId });
    this.#forget(taskId);
  }

  #forget(taskId: string): void {
    this.deleted.add(taskId);
    this.list = this.list.filter((t) => t.id !== taskId);
  }

  async stop(): Promise<void> {
    if (this.current) await socket.request("zane.task.stop", { taskId: this.current.task.id });
  }

  async answer(requestId: string, answer: Answer): Promise<void> {
    if (this.current) await socket.request("zane.task.answer", { taskId: this.current.task.id, requestId, answer });
  }

  #handle(method: string | undefined, params: unknown): void {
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
