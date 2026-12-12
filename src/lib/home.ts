import type { AccountTokenUsageDailyBucket, Agent, Project, RateLimitSnapshot, TaskSummary } from "./types";

const DAY_MS = 86_400_000;
const WEEK_MINS = 7 * 24 * 60;

type Place = { cwd: string; repo?: string };

/** A repo's name: from its git remote, else its folder. */
export function agentName(task: Place): string {
  return task.repo || task.cwd.split("/").filter(Boolean).pop() || "codex";
}

export function taskTitle(task: TaskSummary): string {
  return task.title || "New task";
}

const relativeDays = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const shortDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

/** "today", "3 days ago", then a short date once it's over a week old. */
export function taskDate(task: TaskSummary, now = Date.now()): string {
  const seconds = task.updatedAt;
  if (!seconds) return "";
  const days = Math.round((new Date(seconds * 1000).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / DAY_MS);
  return days > -7 ? relativeDays.format(days, "day") : shortDate.format(seconds * 1000);
}

const inside = (cwd: string, path: string) => cwd === path || cwd.startsWith(`${path}/`);

export interface Owner {
  /** The agent's name, else the repo's. */
  name: string;
  project: Project | null;
  agent: Agent | null;
}

/** Where a new task goes: an agent's folder or a repo, with the project it belongs to. */
export interface Target extends Owner {
  path: string;
}

/** Who a task belongs to: an agent if it runs in one's folder, else its repo, within its project. */
export function taskOwner(task: Place, projects: Project[]): Owner {
  const project = projects.find((p) => inside(task.cwd, p.path)) ?? null;
  const agent = project?.agents.find((a) => a.path === task.cwd) ?? null;
  return { name: agent?.name ?? agentName(task), project, agent };
}

/** The page listing every task for an agent, or in a folder. */
export const tasksHref = (path: string) => `/tasks/${encodeURIComponent(path)}`;

/** What Home shows: everything, one project, or the folders outside every project. */
export type Scope = "all" | "other" | Project;

export function inScope(task: Place, scope: Scope, projects: Project[]): boolean {
  if (scope === "all") return true;
  const project = taskOwner(task, projects).project;
  return scope === "other" ? !project : project?.path === scope.path;
}

/** The loudest state among some tasks: waiting beats working beats idle. */
export function loudest(tasks: TaskSummary[]): TaskSummary["state"] {
  if (tasks.some((t) => t.state === "waiting")) return "waiting";
  return tasks.some((t) => t.state === "working") ? "working" : "idle";
}

/** An agent in Home's strip, with the task a tap should open when it's waiting. */
export interface AgentLine {
  agent: Agent;
  project: Project;
  state: TaskSummary["state"];
  waitingTask: TaskSummary | null;
}

const RANK = { waiting: 0, working: 1, idle: 2 } as const;

/** Every agent, waiting first, then working, then idle. */
export function agentLines(projects: Project[], tasks: TaskSummary[]): AgentLine[] {
  return projects
    .flatMap((project) => project.agents.map((agent) => {
      const mine = tasks.filter((t) => t.cwd === agent.path);
      return { agent, project, state: loudest(mine), waitingTask: mine.find((t) => t.state === "waiting") ?? null };
    }))
    .sort((a, b) => RANK[a.state] - RANK[b.state]);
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
