import type { AccountView, Answer, Form, Message, MessageKind, ModelOption, Request, Role, Skill, TaskOptions, TaskSummary } from "../../../shared/api";

/**
 * What Anchor needs from an agent server. tasks.ts keeps every task's state and enforces Zane's
 * rules; an engine only translates its own protocol into these calls and events. Codex's
 * app-server is the model: a task has turns, a turn has messages, and the agent can ask for
 * approvals or answers.
 */

export type TurnStatus = "running" | "completed" | "interrupted" | "failed";

export interface TurnSnapshot {
  id: string;
  status: TurnStatus;
  /** Unix ms. */
  startedAt: number | null;
  messages: Message[];
}

export interface TaskPage {
  turns: TurnSnapshot[];
  /** Cursor for the turns before these; null when there are none. */
  olderCursor: string | null;
}

/** Everything a task starts with, already decided by tasks.ts. */
export interface TaskSpec {
  cwd: string;
  /** Project brief plus the agent's role. */
  instructions?: string;
  /** Names of the only tools the task may use (from an agent's grants file); undefined means every tool. */
  tools?: string[];
  /** Anchor's MCP server, for agents: where it is and the agent's token. */
  zane?: ZaneServer;
  /** Names the task, instead of letting the engine title it from the first message. */
  title?: string;
  options: TaskOptions;
}

export interface ZaneServer {
  url: string;
  token: string;
}

/** What an agent's folder decides about its tasks. */
export type AgentAccess = Pick<TaskSpec, "tools" | "zane">;

export interface TurnInput {
  text: string;
  images: string[];
  clientId: string;
  answers?: FormAnswers;
}

export interface FormAnswers {
  form: Form;
  fields: Record<string, string[]>;
}

/** A turn's options, plus what only the task's folder decides. */
export type TurnOptions = TaskOptions & { network: boolean };

export type TaskEvent =
  | { type: "turn"; taskId: string; turnId: string; status: TurnStatus; startedAt?: number | null }
  /** Adds or replaces a whole message. */
  | { type: "message"; taskId: string; turnId: string; message: Message }
  /** Appends streamed text, creating the message if it's new. */
  | { type: "delta"; taskId: string; turnId: string; messageId: string; role: Role; kind?: MessageKind; text: string }
  | { type: "remove"; taskId: string; messageId: string }
  | { type: "request"; taskId: string; turnId: string | null; request: Request }
  | { type: "resolved"; taskId: string; requestId: string }
  | { type: "summary"; task: TaskSummary }
  /** The task is gone, whoever deleted it. */
  | { type: "deleted"; taskId: string }
  | { type: "account" }
  /** Reload one task, or every open one (the engine reconnected). */
  | { type: "reset"; taskId?: string };

export interface Engine {
  listTasks(filter: { path?: string; cursor: string | null; limit: number }): Promise<{ tasks: TaskSummary[]; nextCursor: string | null }>;
  readTask(taskId: string): Promise<TaskSummary>;
  /**
   * Attaches to a task so its events flow, and returns its newest turns. `agentFor` gives the access
   * a task in that folder has, reapplied each time since Codex forgets it when it unloads one.
   */
  openTask(taskId: string, agentFor: (cwd: string) => Promise<AgentAccess>): Promise<{ task: TaskSummary; options: TaskOptions } & TaskPage>;
  olderTurns(taskId: string, cursor: string): Promise<TaskPage>;
  startTask(spec: TaskSpec): Promise<{ task: TaskSummary; options: TaskOptions }>;
  /** Starts or steers a turn. The recorded message echoes `clientId` to replace the sending copy. */
  send(taskId: string, input: TurnInput, options: TurnOptions): Promise<void>;
  stop(taskId: string): Promise<void>;
  /** Deletes the task and its history for good. */
  delete(taskId: string): Promise<void>;
  answer(taskId: string, requestId: string, answer: Answer): Promise<void>;
  onEvent(listener: (event: TaskEvent) => void): void;

  models(): Promise<ModelOption[]>;
  skills(cwd: string): Promise<Skill[]>;
  searchFiles(cwd: string, query: string): Promise<string[]>;
  account(): Promise<AccountView>;
  /** Spends a credit that resets the usage limit, and says how it went. */
  resetLimits(creditId?: string): Promise<string>;
}
