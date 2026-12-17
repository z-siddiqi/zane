/**
 * The Zane API: everything the phone and Anchor say to each other. The phone never sees an
 * engine's own protocol, so swapping engines (Codex app-server, an ACP agent) never changes it.
 */

export type Role = "user" | "assistant" | "tool";

export type MessageKind =
  | "reasoning"
  | "command"
  | "file"
  | "mcp"
  | "web"
  | "review"
  | "image"
  | "terminal"
  | "wait"
  | "plan"
  | "collab"
  | "agentActivity"
  | "result"
  | "hook"
  | "sleep"
  | "worked"
  | "compaction"
  | "error"
  | "warning"
  | "diff";

export interface Message {
  id: string;
  role: Role;
  kind?: MessageKind;
  text: string;
  /** Photos and screenshots: a path on the Mac, or a data URL. */
  images?: string[];
  /** For commands, file changes and tool calls. */
  status?: "running" | "done" | "failed" | "declined";
  exitCode?: number;
  /** Still receiving text. */
  streaming?: boolean;
  /** Sent from the phone, not yet recorded by the engine. */
  sending?: boolean;
  /** For `worked`, which marks a finished turn: how long it took. */
  durationMs?: number;
  /** Subagents this item started, messaged or heard back from. */
  agents?: Subagent[];
}

/** What one item says about a subagent. Later items fill in the rest. */
export interface Subagent {
  /** Its own task. */
  id: string;
  name?: string;
  model?: string;
  state?: "running" | "done" | "failed";
  /** Its last message, once it has one. */
  answer?: string;
}

export interface Question {
  id: string;
  header: string;
  question: string;
  isOther?: boolean;
  isSecret?: boolean;
  options?: { label: string; description: string }[];
}

export interface FormField {
  name: string;
  label: string;
  description?: string;
  required: boolean;
  type: "text" | "email" | "url" | "date" | "date-time" | "number" | "integer" | "select" | "multiple" | "boolean";
  options?: { value: string; label: string }[];
  initial?: string[];
  /** Text length, numeric bounds or number of choices. */
  min?: number;
  max?: number;
}

export type ToolInput = { tool: string; message: string } & (
  | { kind: "form"; fields: FormField[] }
  | { kind: "link"; url: string }
  | { kind: "unsupported" }
);

/** Something the agent is waiting on the user for. */
export interface Request {
  id: string;
  /** The message it holds up, when known. */
  messageId?: string;
  approval?: {
    type: "command" | "file" | "permissions" | "mcp" | "other";
    description: string;
    command?: string;
    cwd?: string;
    grantRoot?: string;
    toolName?: string;
  };
  questions?: Question[];
  input?: ToolInput;
}

export type Answer =
  | { decision: "allow" | "allowAlways" | "deny" | "stop" }
  | { answers: Record<string, string[]> }
  | { fields: Record<string, string[]> };

export type TaskState = "idle" | "working" | "waiting";

export interface TaskSummary {
  id: string;
  title: string;
  cwd: string;
  /** Unix seconds. */
  updatedAt: number;
  state: TaskState;
  branch?: string;
  /** The repo's name from its git remote. */
  repo?: string;
  /** What it's waiting for, when Anchor knows. */
  request?: Request;
}

/** The model decides which efforts it offers. */
export type ReasoningEffort = string;
export type Personality = "default" | "friendly" | "pragmatic" | "none";

export interface TaskOptions {
  model: string;
  reasoningEffort: ReasoningEffort;
  serviceTier: string;
  personality: Personality;
  /** Full access is never allowed: every task can at most write inside its folder. */
  sandbox: "read-only" | "workspace-write";
  mode: "code" | "plan";
}

export const DEFAULT_OPTIONS: TaskOptions = {
  model: "",
  reasoningEffort: "medium",
  serviceTier: "default",
  personality: "default",
  sandbox: "workspace-write",
  mode: "code",
};

export interface TaskView {
  task: TaskSummary;
  options: TaskOptions;
  /** Unix ms when the running turn started. */
  startedAt: number | null;
  messages: Message[];
  requests: Request[];
  olderCursor: string | null;
}

/** Anchor → phone: what changed in an open task. `messages` are upserts; new ones go at the end. */
export interface TaskUpdate {
  taskId: string;
  state: TaskState;
  startedAt: number | null;
  messages: Message[];
  removed: string[];
  requests: Request[];
}

export interface StartTask {
  /** An agent's folder makes it that agent's task: its files decide its instructions and tools. */
  cwd: string;
  text: string;
  images: string[];
  options: Partial<TaskOptions>;
}

/** A task linked to this one by delegation, and the agent it belongs to. */
interface LinkedTask {
  taskId: string;
  agent: string;
}

export interface Delegations {
  /** The task that delegated this one. */
  from: LinkedTask | null;
  /** Tasks this one delegated that are still working or waiting on the user. */
  active: (LinkedTask & { state: TaskState })[];
}

/** A task's agent asked to continue it later: at `at`, `note` arrives in it as a new message. */
export interface Wakeup {
  id: string;
  /** Unix ms. */
  at: number;
  note: string;
}

/** The folders in `current`, for picking where a task runs. */
export interface FolderList {
  dirs: string[];
  parent: string;
  current: string;
}

/** An agent: a folder in its project's `.zane/agents/` whose AGENTS.md gives it a role. */
export interface Agent {
  name: string;
  path: string;
  /** First line of its AGENTS.md. */
  job: string;
  /** Plugin names it may use; its threads get no other tools. */
  tools: string[];
}

/** A ChatGPT plugin (Gmail, Stripe…) or a Mac MCP server, as the Tools screen shows it. */
export interface Tool {
  name: string;
  displayName: string;
  description: string;
  logoUrl: string | null;
  installed: boolean;
  /** Installed and signed in. */
  ready: boolean;
  /** ChatGPT's connect page, while it still needs signing in. */
  signInUrl: string | null;
  /** Set for an MCP server in the Mac's Codex config. */
  mcpServer: string | null;
  /** The command that signs a Mac MCP server in, while it needs one. */
  signInCommand: string | null;
}

/** A project folder from Anchor's ZANE_PROJECTS. */
export interface Project {
  name: string;
  path: string;
  /** PROJECT.md, sent to every thread started in the project. */
  brief: string;
  repos: string[];
  agents: Agent[];
}

interface ServiceTier {
  id: string;
  name: string;
  description?: string;
}

/** A model a task can use, and the options it supports. */
export interface ModelOption {
  value: string;
  label: string;
  supportedReasoningEfforts: ReasoningEffort[];
  defaultReasoningEffort?: ReasoningEffort;
  serviceTiers: ServiceTier[];
  supportsPersonality: boolean;
  isDefault: boolean;
}

export interface Skill {
  name: string;
  description?: string;
}

export interface AccountInfo {
  type?: string;
  email?: string | null;
  name?: string | null;
  plan?: string;
  planType?: string | null;
}

export interface RateLimitWindow {
  usedPercent: number;
  windowDurationMins?: number | null;
  resetsAt?: number | null;
}

export interface RateLimitSnapshot {
  limitId?: string | null;
  limitName?: string | null;
  primary?: RateLimitWindow | null;
  secondary?: RateLimitWindow | null;
  credits?: { unlimited: boolean; balance?: string | null } | null;
  individualLimit?: { limit: string; used: string } | null;
  spendControlReached?: boolean | null;
}

export interface RateLimitsResponse {
  rateLimits: RateLimitSnapshot;
  rateLimitsByLimitId?: Record<string, RateLimitSnapshot> | null;
  rateLimitResetCredits?: {
    credits?: { status: string; expiresAt?: number | null }[] | null;
  } | null;
}

export interface AccountTokenUsageDailyBucket {
  startDate: string;
  tokens: number;
}

/** The account, limits and usage: each is null when it couldn't be read. */
export interface AccountView {
  account: { account?: AccountInfo | null; requiresOpenaiAuth?: boolean } | null;
  limits: RateLimitsResponse | null;
  usage: { dailyUsageBuckets?: AccountTokenUsageDailyBucket[] | null } | null;
}

export const EVENTS = {
  /** TaskUpdate, sent to phones that have the task open. */
  taskUpdated: "zane.task.updated",
  /** { task: TaskSummary }, sent to every phone. */
  tasksChanged: "zane.tasks.changed",
  /** { taskId, title, text }, once per new request; Orbit sends a push for it. */
  taskWaiting: "zane.task.waiting",
  /** The account or its limits changed; phones read it again. */
  accountChanged: "zane.account.changed",
  /** { taskId }: a task was deleted, from a phone or anywhere else; phones drop it. */
  taskDeleted: "zane.task.deleted",
  /** { path }: an agent's schedules or their runs changed; phones showing it read them again. */
  schedulesChanged: "zane.schedules.changed",
  /** { taskId, title, text }: an agent asked to tell the user something; Orbit sends a push. */
  notify: "zane.notify",
  /** { taskId }: a task's wake-ups changed; phones showing it read them again. */
  wakeupsChanged: "zane.wakeups.changed",
  /** { taskId }: the task delegated something; phones showing it read its delegations again. */
  delegationsChanged: "zane.delegations.changed",
} as const;
