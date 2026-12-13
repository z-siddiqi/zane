export type {
  Agent, Answer, Message, MessageKind, ModelOption, Personality, Project,
  ReasoningEffort, Request, Skill, TaskOptions, TaskSummary, Tool,
} from "../../shared/api";

export type ConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error";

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

export interface ListDirsResult {
  dirs: string[];
  parent: string;
  current: string;
}
