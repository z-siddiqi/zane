import type { AccountTokenUsageDailyBucket, Message, RateLimitSnapshot, ThreadInfo } from "./types";

const DAY_MS = 86_400_000;
const WEEK_MINS = 7 * 24 * 60;

/** An agent is a repo: named from the git remote, else the working folder. */
export function agentName(thread: Pick<ThreadInfo, "cwd" | "gitInfo">): string {
  const remote = thread.gitInfo?.originUrl?.replace(/\.git$/, "").split(/[/:]/).filter(Boolean).pop();
  return remote || thread.cwd?.split("/").filter(Boolean).pop() || "codex";
}

export function taskTitle(thread: ThreadInfo): string {
  return thread.name || thread.preview || "New task";
}

export interface WaitingRow {
  thread: ThreadInfo;
  /** The first open request, when its details have arrived. */
  request: Message | null;
}

const REQUEST_SUMMARIES: Partial<Record<NonNullable<Message["approval"]>["type"], string>> = {
  file: "Wants to edit files",
  permissions: "Wants more access",
  mcp: "Wants to use a tool",
  "dynamic-tool": "Wants to use a tool",
  elicitation: "Has a question",
};

/** What a waiting row says when there's no command to show. */
export function requestSummary(request: Message | null): string {
  if (request?.userInputRequest) return "Has a question";
  return (request?.approval && REQUEST_SUMMARIES[request.approval.type]) || "Needs your OK";
}

export interface HomeSections {
  waiting: WaitingRow[];
  running: ThreadInfo[];
  doneToday: ThreadInfo[];
}

/** Home's three sections. A thread sits in exactly one, waiting first. */
export function homeSections(threads: ThreadInfo[], requests: Message[], now = Date.now()): HomeSections {
  const firstRequest = new Map<string, Message>();
  for (const request of requests) {
    if (!firstRequest.has(request.threadId)) firstRequest.set(request.threadId, request);
  }
  const startOfDay = new Date(now).setHours(0, 0, 0, 0) / 1000;
  const sections: HomeSections = { waiting: [], running: [], doneToday: [] };

  for (const thread of threads) {
    const status = thread.status;
    const request = firstRequest.get(thread.id) ?? null;
    if (request || (status?.type === "active" && status.activeFlags.length > 0)) {
      sections.waiting.push({ thread, request });
    } else if (status?.type === "active") {
      sections.running.push(thread);
    } else if ((thread.updatedAt ?? 0) >= startOfDay) {
      sections.doneToday.push(thread);
    }
  }
  return sections;
}

/** Usage levels 0–3 for the last `weeks` weeks, column by column (Sunday first). */
export function heatLevels(buckets: AccountTokenUsageDailyBucket[], weeks: number, now = Date.now()): number[] {
  const byDate = new Map(buckets.map((bucket) => [bucket.startDate, bucket.tokens]));
  const today = new Date(now);
  const todayMs = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const lastSaturday = todayMs + (6 - new Date(todayMs).getUTCDay()) * DAY_MS;
  const start = lastSaturday - (weeks * 7 - 1) * DAY_MS;

  const tokens: number[] = [];
  for (let ms = start; ms <= lastSaturday; ms += DAY_MS) {
    tokens.push(ms > todayMs ? 0 : byDate.get(new Date(ms).toISOString().slice(0, 10)) ?? 0);
  }
  // Tertiles of active days, so one outlier day doesn't flatten the rest of the grid.
  const active = tokens.filter((t) => t > 0).sort((a, b) => a - b);
  const cuts = [1 / 3, 2 / 3].map((q) => active[Math.floor(q * (active.length - 1))] ?? 0);
  return tokens.map((t) => (t <= 0 ? 0 : 1 + cuts.filter((cut) => t > cut).length));
}

/** Percent of the weekly limit used, if Codex reports one. */
export function weeklyLimit(limits: RateLimitSnapshot | null): number | null {
  const week = [limits?.secondary, limits?.primary].find((w) => (w?.windowDurationMins ?? 0) >= WEEK_MINS);
  return week ? Math.round(week.usedPercent) : null;
}
