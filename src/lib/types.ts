import type { ReasoningEffort } from "../../shared/api";
export type { Answer, Message, MessageKind, Personality, ReasoningEffort, Request, TaskOptions, TaskSummary } from "../../shared/api";

export type ConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error";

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

// JSON-RPC style message envelope
export interface RpcMessage {
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: unknown;
}

// Turn status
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
