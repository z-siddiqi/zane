export type ConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error";

export interface ThreadInfo {
  id: string;
  name?: string;
  preview?: string;
  /** Unix seconds. */
  createdAt?: number;
  /** Unix seconds. */
  updatedAt?: number;
  modelProvider?: string;
  cwd?: string;
  status?: ThreadStatus;
  gitInfo?: { branch?: string | null; sha?: string | null; originUrl?: string | null } | null;
  tokenUsage?: TokenUsage;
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
  appIds: string[];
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

export interface TokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export type ApprovalPolicy = "on-request" | "never";

export interface ModelOption {
  value: string;
  label: string;
  model?: string;
  upgrade?: string | null;
  description?: string;
  hidden?: boolean;
  supportedReasoningEfforts?: ReasoningEffort[];
  defaultReasoningEffort?: ReasoningEffort;
  serviceTiers?: ModelServiceTier[];
  defaultServiceTier?: string;
  inputModalities?: string[];
  supportsPersonality?: boolean;
  isDefault?: boolean;
}

export interface ModelServiceTier {
  id: string;
  name: string;
  description?: string;
}

export type ReasoningEffort = string;
export type Personality = "default" | "none" | "friendly" | "pragmatic";
export type SandboxMode = "read-only" | "workspace-write" | "danger-full-access";

export interface ThreadSettings {
  model: string;
  reasoningEffort: ReasoningEffort;
  serviceTier: string;
  personality: Personality;
  sandbox: SandboxMode;
  mode: ModeKind;
}

export type MessageRole = "user" | "assistant" | "tool" | "approval";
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
  | "approval-request"
  | "user-input-request"
  | "plan"
  | "collab"
  | "compaction"
  | "error"
  | "warning"
  | "diff";

export interface MessageMetadata {
  filePath?: string;
  exitCode?: number;
  /** Codex item status for commands, file changes and MCP calls. */
  status?: "inProgress" | "completed" | "failed" | "declined";
  linesAdded?: number;
  linesRemoved?: number;
}

export interface ApprovalRequest {
  id: string;
  rpcId: number | string; // The JSON-RPC request ID to respond to
  method: string;
  /** The transcript item this request gates, when codex says. */
  itemId?: string;
  type: "command" | "file" | "permissions" | "mcp" | "elicitation" | "dynamic-tool" | "other";
  description: string;
  command?: string;
  cwd?: string;
  filePath?: string;
  grantRoot?: string;
  toolName?: string;
  reason?: string;
  requestedPermissions?: Record<string, unknown>;
  status: "pending" | "approved" | "declined" | "cancelled";
}

export type ThreadStatus =
  | { type: "notLoaded" | "idle" | "systemError" }
  | { type: "active"; activeFlags: ("waitingOnApproval" | "waitingOnUserInput")[] };

export interface UserInputOption {
  label: string;
  description: string;
}

export interface UserInputQuestion {
  id: string;
  header: string;
  question: string;
  isOther?: boolean;
  isSecret?: boolean;
  options?: UserInputOption[];
}

export interface UserInputRequest {
  rpcId: number | string;
  questions: UserInputQuestion[];
  status: "pending" | "answered";
}

export interface MessageDelivery {
  status: "sending" | "failed" | "unconfirmed";
  error?: string;
}

export interface Message {
  id: string;
  role: MessageRole;
  kind?: MessageKind;
  text: string;
  /** Photos and screenshots: a path on the Mac, or a data URL. */
  images?: string[];
  threadId: string;
  language?: string;
  metadata?: MessageMetadata;
  approval?: ApprovalRequest;
  userInputRequest?: UserInputRequest;
  planStatus?: "pending" | "approved";
  /** Still receiving output. */
  streaming?: boolean;
  /** A pending approval is holding this item. */
  awaitingApproval?: boolean;
  /** A local prompt waiting for delivery or its recorded user message. */
  delivery?: MessageDelivery;
}

// JSON-RPC style message envelope
export interface RpcMessage {
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: unknown;
}

// Turn status
export type TurnStatus = "InProgress" | "Completed" | "Interrupted" | "Failed";

export type ModeKind = "plan" | "code";

export interface CollaborationMode {
  mode: ModeKind;
  settings: {
    model: string;
    reasoning_effort?: ReasoningEffort;
    developer_instructions?: string;
  };
}

export interface CollaborationModeMask {
  name: string;
  mode?: ModeKind;
  model?: string;
  reasoning_effort?: ReasoningEffort | null;
  developer_instructions?: string | null;
}

export interface AccountInfo {
  type?: string;
  authMode?: string | null;
  email?: string;
  name?: string;
  plan?: string;
  planType?: string | null;
  id?: string;
  requiresOpenaiAuth?: boolean;
}

export interface AccountPayload {
  type?: string;
  email?: string | null;
  name?: string | null;
  planType?: string | null;
  usesCodexManagedCredentials?: boolean;
}

export interface AccountReadResponse {
  account?: AccountPayload | AccountInfo | null;
  requiresOpenaiAuth?: boolean;
}

export interface RateLimitWindow {
  usedPercent: number;
  windowDurationMins?: number | null;
  resetsAt?: number | null;
}

export interface CreditsSnapshot {
  hasCredits: boolean;
  unlimited: boolean;
  balance?: string | null;
}

export interface SpendControlLimitSnapshot {
  limit: string;
  used: string;
  remainingPercent: number;
  resetsAt: number;
}

export interface RateLimitResetCredit {
  id: string;
  resetType: string;
  status: string;
  grantedAt: number;
  expiresAt?: number | null;
  title?: string | null;
  description?: string | null;
}

export interface RateLimitResetCreditsSummary {
  availableCount: number | string | bigint;
  credits?: RateLimitResetCredit[] | null;
}

export interface RateLimitSnapshot {
  limitId?: string | null;
  limitName?: string | null;
  primary?: RateLimitWindow | null;
  secondary?: RateLimitWindow | null;
  credits?: CreditsSnapshot | null;
  individualLimit?: SpendControlLimitSnapshot | null;
  spendControlReached?: boolean | null;
  planType?: string | null;
  rateLimitReachedType?: string | null;
}

export interface RateLimitsResponse {
  rateLimits: RateLimitSnapshot;
  rateLimitsByLimitId?: Record<string, RateLimitSnapshot> | null;
  rateLimitResetCredits?: RateLimitResetCreditsSummary | null;
}

export interface AccountTokenUsageSummary {
  lifetimeTokens?: number | null;
  peakDailyTokens?: number | null;
  longestRunningTurnSec?: number | null;
  currentStreakDays?: number | null;
  longestStreakDays?: number | null;
}

export interface AccountTokenUsageDailyBucket {
  startDate: string;
  tokens: number;
}

export interface AccountTokenUsageResponse {
  summary: AccountTokenUsageSummary;
  dailyUsageBuckets?: AccountTokenUsageDailyBucket[] | null;
}

export interface RateLimitResetCreditConsumeResponse {
  outcome: string;
}

export interface GitInspectResult {
  isGitRepo: boolean;
  repoRoot?: string;
  currentBranch?: string | null;
}

export interface GitWorktree {
  path: string;
  branch: string | null;
  head: string;
  isMain: boolean;
  locked: boolean;
  prunable: boolean;
}

export interface GitWorktreeListResult {
  repoRoot: string;
  mainPath: string;
  worktrees: GitWorktree[];
}

export interface GitWorktreeCreateParams {
  repoRoot: string;
  baseRef?: string;
  branchName?: string;
  path?: string;
}

export interface GitWorktreeCreateResult {
  repoRoot: string;
  path: string;
  branch: string;
  head: string;
}

export interface GitWorktreeRemoveResult {
  removed: boolean;
}

export interface GitWorktreePruneResult {
  prunedCount: number;
}

export interface ListDirsResult {
  dirs: string[];
  parent: string;
  current: string;
}

export interface Skill {
  name: string;
  description?: string;
}

export interface SkillsListResponse {
  data: Array<{ cwd: string; skills: Array<Skill & { enabled?: boolean }> }>;
}

export interface FuzzyFileResult {
  root: string;
  path: string;
  score?: number;
}

export interface FuzzyFileSearchResponse {
  files: FuzzyFileResult[];
}
