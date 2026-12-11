import type { AccountTokenUsageDailyBucket, Agent, Project, RateLimitSnapshot, Request, TaskSummary } from "./types";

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

const REQUEST_SUMMARIES: Record<string, string> = {
  file: "Wants to edit files",
  permissions: "Wants more access",
  mcp: "Wants to use a tool",
  elicitation: "Has a question",
};

/** What a waiting row says when there's no command to show. */
export function requestSummary(request: Request | undefined): string {
  if (request?.questions) return "Has a question";
  return (request?.approval && REQUEST_SUMMARIES[request.approval.type]) || "Needs your OK";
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

type LineState = "waiting" | "running" | null;

/** An agent or repo row: the task to show (waiting, else running, else newest) and its state. */
export interface Line {
  name: string;
  path: string;
  task: TaskSummary | null;
  state: LineState;
  agent: Agent | null;
}

export interface ProjectSection {
  project: Project;
  agents: Line[];
  /** Up to three repos that have tasks, newest first. */
  repos: Line[];
  /** "Analyst running · Writer waiting", or empty when nothing is going on. */
  status: string;
}

const MAX_REPOS = 3;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const STATES = { waiting: "waiting", working: "running", idle: null } as const;

/** Home's project sections, and the five newest tasks that belong to none of their rows. */
export function projectSections(projects: Project[], tasks: TaskSummary[]): { projects: ProjectSection[]; other: TaskSummary[] } {
  const sorted = [...tasks].sort((a, b) => b.updatedAt - a.updatedAt);
  const claimed = new Set<string>();

  const line = (name: string, path: string, agent: Agent | null, matches: (t: TaskSummary) => boolean): Line => {
    const mine = sorted.filter((t) => !claimed.has(t.id) && matches(t));
    for (const t of mine) claimed.add(t.id);
    const task = mine.find((t) => t.state === "waiting") ?? mine.find((t) => t.state === "working") ?? mine[0] ?? null;
    return { name, path, task, state: task ? STATES[task.state] : null, agent };
  };

  const result = projects.map((project) => {
    const agents = project.agents.map((agent) => line(agent.name, agent.path, agent, (t) => t.cwd === agent.path));
    // Only repos with tasks, newest first; the rest are a tap away in the To picker.
    const repos = project.repos
      .map((repo) => line(agentName({ cwd: repo }), repo, null, (t) => inside(t.cwd, repo)))
      .filter((l): l is Line & { task: TaskSummary } => l.task !== null)
      .sort((a, b) => b.task.updatedAt - a.task.updatedAt)
      .slice(0, MAX_REPOS);
    const busy = agents.filter((l) => l.state).map((l) => `${l.name} ${l.state}`);
    const repoRunning = repos.filter((l) => l.state === "running").length;
    const repoWaiting = repos.filter((l) => l.state === "waiting").length;
    if (repoWaiting) busy.push(`${plural(repoWaiting, "task")} waiting`);
    if (repoRunning) busy.push(`${plural(repoRunning, "task")} running`);
    return { project, agents, repos, status: busy.join(" · ") };
  });

  return { projects: result, other: sorted.filter((t) => !claimed.has(t.id)).slice(0, 5) };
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
