import type { AccountTokenUsageDailyBucket, Agent, Message, Project, RateLimitSnapshot, ThreadInfo, Tool } from "./types";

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

const relativeDays = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const shortDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

/** "today", "3 days ago", then a short date once it's over a week old. */
export function taskDate(thread: ThreadInfo, now = Date.now()): string {
  const seconds = thread.updatedAt ?? thread.createdAt;
  if (seconds == null) return "";
  const days = Math.round((new Date(seconds * 1000).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / DAY_MS);
  return days > -7 ? relativeDays.format(days, "day") : shortDate.format(seconds * 1000);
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
}

/** Tasks that need an answer, and tasks Codex is working on. */
export function homeSections(threads: ThreadInfo[], requests: Message[]): HomeSections {
  const firstRequest = new Map<string, Message>();
  for (const request of requests) {
    if (!firstRequest.has(request.threadId)) firstRequest.set(request.threadId, request);
  }
  const sections: HomeSections = { waiting: [], running: [] };
  for (const thread of threads) {
    const status = thread.status;
    const request = firstRequest.get(thread.id) ?? null;
    if (request || (status?.type === "active" && status.activeFlags.length > 0)) {
      sections.waiting.push({ thread, request });
    } else if (status?.type === "active") {
      sections.running.push(thread);
    }
  }
  return sections;
}

const inside = (cwd: string | undefined, path: string) => !!cwd && (cwd === path || cwd.startsWith(`${path}/`));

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

/** Who a thread belongs to: an agent if it runs in one's folder, else its repo, within its project. */
export function threadOwner(thread: ThreadInfo, projects: Project[]): Owner {
  const project = projects.find((p) => inside(thread.cwd, p.path)) ?? null;
  const agent = project?.agents.find((a) => a.path === thread.cwd) ?? null;
  return { name: agent?.name ?? agentName(thread), project, agent };
}

/** The page listing every task for an agent, or in a folder. */
export const tasksHref = (path: string) => `/tasks/${encodeURIComponent(path)}`;

/** Instructions that tell a thread which project it works in. */
export function projectInstructions(project: Project): string {
  const repos = project.repos.map((repo) => `- ${repo}`).join("\n");
  return [`You work on ${project.name}, at ${project.path}.`, repos && `Its repos:\n${repos}`, project.brief.trim()]
    .filter(Boolean)
    .join("\n\n");
}

type Off = Record<string, { enabled: false }>;

/** Thread config that switches off every installed app and Mac MCP server the agent wasn't given. */
export function agentConfig(agent: Agent, tools: Tool[], appIds: string[]): { apps: Off; mcp_servers: Off } {
  const given = tools.filter((tool) => agent.tools.includes(tool.name));
  const allowed = new Set(given.flatMap((tool) => tool.appIds));
  const off = (ids: string[]): Off => Object.fromEntries(ids.map((id) => [id, { enabled: false }]));
  return {
    apps: off(appIds.filter((id) => !allowed.has(id))),
    mcp_servers: off(tools.flatMap((tool) => (tool.mcpServer && !given.includes(tool) ? [tool.mcpServer] : []))),
  };
}

type LineState = "waiting" | "running" | null;

/** An agent or repo row: the thread to open (waiting, else running, else newest) and its state. */
export interface Line {
  name: string;
  path: string;
  thread: ThreadInfo | null;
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
const newest = (a: ThreadInfo, b: ThreadInfo) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Home's project sections, and the five newest tasks that belong to none of their rows. */
export function projectSections(
  projects: Project[],
  threads: ThreadInfo[],
  sections: HomeSections,
): { projects: ProjectSection[]; other: ThreadInfo[] } {
  const waiting = new Set(sections.waiting.map((row) => row.thread.id));
  const running = new Set(sections.running.map((thread) => thread.id));
  const sorted = [...threads].sort(newest);
  const claimed = new Set<string>();

  const line = (name: string, path: string, agent: Agent | null, matches: (t: ThreadInfo) => boolean): Line => {
    const mine = sorted.filter((t) => !claimed.has(t.id) && matches(t));
    for (const t of mine) claimed.add(t.id);
    const thread = mine.find((t) => waiting.has(t.id)) ?? mine.find((t) => running.has(t.id)) ?? mine[0] ?? null;
    const state: LineState = thread && waiting.has(thread.id) ? "waiting" : thread && running.has(thread.id) ? "running" : null;
    return { name, path, thread, state, agent };
  };

  const result = projects.map((project) => {
    const agents = project.agents.map((agent) => line(agent.name, agent.path, agent, (t) => t.cwd === agent.path));
    // Only repos with tasks, newest first; the rest are a tap away in the To picker.
    const repos = project.repos
      .map((repo) => line(agentName({ cwd: repo }), repo, null, (t) => inside(t.cwd, repo)))
      .filter((l): l is Line & { thread: ThreadInfo } => l.thread !== null)
      .sort((a, b) => newest(a.thread, b.thread))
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
