import type { Form, Message, Request, TaskOptions, TaskState, TaskSummary, TaskUpdate, TaskView } from "../../../shared/api";
import type { TaskEvent, TurnSnapshot } from "./engine";

export type OpenEvent = Exclude<TaskEvent, { type: "summary" | "account" | "deleted" | "reset" }>;

export interface OpenTask {
  task: TaskSummary;
  options: TaskOptions;
  turns: TurnSnapshot[];
  requests: (Request & { turnId: string | null })[];
  /** Sent from a phone, not yet recorded by the engine. */
  sending: Message[];
  olderCursor: string | null;
  changed: Set<string>;
  removed: Set<string>;
}

export function applyEvent(task: OpenTask, event: OpenEvent): boolean {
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
        if (!message.streaming) return false;
        message.text += event.text;
      }
      task.changed.add(event.messageId);
      break;
    }
    case "remove": {
      const found = find(task, event.messageId);
      if (!found) return false;
      found.turn.messages.splice(found.index, 1);
      task.changed.delete(event.messageId);
      task.removed.add(event.messageId);
      break;
    }
    case "request":
      task.requests = [...task.requests.filter((r) => r.id !== event.request.id), { ...event.request, turnId: event.turnId }];
      break;
    case "resolved":
      task.requests = task.requests.filter((request) => request.id !== event.requestId);
      break;
  }
  return true;
}

function state(task: OpenTask): { state: TaskState; startedAt: number | null } {
  const running = task.turns.findLast((turn) => turn.status === "running");
  return { state: shownRequests(task).length ? "waiting" : running ? "working" : "idle", startedAt: running?.startedAt ?? null };
}

export function messages(task: OpenTask): Message[] {
  return [...task.turns.flatMap((turn) => turn.messages), ...task.sending];
}

export function view(task: OpenTask): TaskView {
  const { state: taskState, startedAt } = state(task);
  return {
    task: { ...task.task, state: taskState },
    options: task.options,
    startedAt,
    messages: messages(task),
    requests: shownRequests(task),
    olderCursor: task.olderCursor,
  };
}

export function shownRequests(task: OpenTask): Request[] {
  return [...task.requests.map(({ turnId: _turnId, ...request }) => request), openQuestion(task) ?? []].flat();
}

export function openQuestion(task: OpenTask): (Request & { input: Form }) | null {
  const turn = task.turns.at(-1);
  if (!turn || turn.status === "interrupted" || turn.status === "failed") return null;
  const last = [...turn.messages, ...task.sending].findLast((message) => message.question || message.role === "user");
  return last?.question ? { id: last.id, messageId: last.id, input: last.question } : null;
}

export function takeUpdate(task: OpenTask): TaskUpdate {
  const update = {
    taskId: task.task.id,
    ...state(task),
    messages: messages(task).filter((message) => task.changed.has(message.id)),
    removed: [...task.removed],
    requests: shownRequests(task),
  };
  task.changed.clear();
  task.removed.clear();
  return update;
}

/** A finished copy beats a streaming one; between two streaming copies the longer wins. */
function prefer(current: Message, incoming: Message): Message {
  if (!incoming.streaming || !current.streaming) return incoming.streaming ? current : incoming;
  return incoming.text.length > current.text.length ? incoming : current;
}

function turnOf(task: OpenTask, turnId: string): TurnSnapshot {
  let turn = task.turns.find((candidate) => candidate.id === turnId);
  if (!turn) {
    turn = { id: turnId, status: "running", startedAt: null, messages: [] };
    task.turns.push(turn);
  }
  return turn;
}

function find(task: OpenTask, messageId: string): { turn: TurnSnapshot; index: number } | null {
  for (const turn of task.turns) {
    const index = turn.messages.findIndex((message) => message.id === messageId);
    if (index >= 0) return { turn, index };
  }
  return null;
}
