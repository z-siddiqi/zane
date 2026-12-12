import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { EVENTS } from "../../../shared/api";
import { nextRun, parseRepeat, type Schedule, type ScheduleView } from "../../../shared/schedules";
import { broadcast } from "./config";
import type { Engine } from "./engine";
import { listProjects } from "./rpc/projects";
import type { Tasks } from "./tasks";
import type { JsonObject } from "./types";
import { asRecord, getParamString } from "./utils";

// Scheduled tasks. What runs when lives in each agent's schedules.json, so it travels with the
// project; when each last ran stays on this Mac. A run is an ordinary task in the agent's folder.

/** Per schedule: the time its next run is counted from, and its recent runs. */
const STATE_FILE = join(homedir(), ".local", "share", "zane", "schedules.json");
const TICK_MS = 60_000;
/** Gives the engine time to connect before the first run. */
const FIRST_TICK_MS = 30_000;
const KEEP_RUNS = 20;
const ID = /^[a-z0-9-]+$/;

interface Runs {
  /** Unix ms. */
  from: number;
  runs: string[];
}

let state: Record<string, Runs> | null = null;

async function runsOf(agent: string, id: string): Promise<Runs> {
  state ??= (asRecord(JSON.parse(await readFile(STATE_FILE, "utf8").catch(() => "{}"))) as Record<string, Runs> | null) ?? {};
  return (state[`${agent}#${id}`] ??= { from: Date.now(), runs: [] });
}

async function saveState(): Promise<void> {
  if (!state) return;
  await mkdir(dirname(STATE_FILE), { recursive: true });
  await writeFile(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
}

function parseSchedule(raw: unknown): Schedule | null {
  const r = asRecord(raw);
  const repeat = parseRepeat(r?.repeat);
  const id = typeof r?.id === "string" && ID.test(r.id) ? r.id : "";
  const name = typeof r?.name === "string" ? r.name.trim() : "";
  const prompt = typeof r?.prompt === "string" ? r.prompt.trim() : "";
  if (!repeat || !id || !name || !prompt) return null;
  return { id, name, prompt, repeat, ...(r?.paused === true ? { paused: true } : {}) };
}

async function readSchedules(agent: string): Promise<Schedule[]> {
  try {
    const file = asRecord(JSON.parse(await readFile(join(agent, "schedules.json"), "utf8")));
    return (Array.isArray(file?.schedules) ? file.schedules : []).map(parseSchedule).filter((s): s is Schedule => s !== null);
  } catch {
    return [];
  }
}

async function writeSchedules(agent: string, schedules: Schedule[]): Promise<void> {
  await writeFile(join(agent, "schedules.json"), `${JSON.stringify({ schedules }, null, 2)}\n`);
}

async function agentPaths(): Promise<string[]> {
  return (await listProjects()).projects.flatMap((project) => project.agents.map((agent) => agent.path));
}

/** The agent folder a phone named; schedules belong only to agents. */
async function agentOf(params: JsonObject): Promise<string> {
  const path = resolve(getParamString(params, "path"));
  if (!(await agentPaths()).includes(path)) throw new Error("Only agents have schedules.");
  return path;
}

async function view(agent: string, schedule: Schedule): Promise<ScheduleView> {
  const runs = await runsOf(agent, schedule.id);
  const next = schedule.paused ? null : nextRun(schedule.repeat, new Date(runs.from));
  return { ...schedule, nextRunAt: next?.getTime() ?? null, runs: runs.runs };
}

function changed(agent: string): void {
  broadcast({ method: EVENTS.schedulesChanged, params: { path: agent } });
}

export function createSchedules(tasks: Tasks, engine: Engine) {
  const firing = new Set<string>();

  // A deleted run leaves its schedule's history.
  engine.onEvent((event) => {
    if (event.type !== "deleted" || !state) return;
    const touched = Object.entries(state).filter(([, runs]) => runs.runs.includes(event.taskId));
    for (const [key, runs] of touched) {
      runs.runs = runs.runs.filter((id) => id !== event.taskId);
      changed(key.slice(0, key.lastIndexOf("#")));
    }
    if (touched.length) void saveState().catch((err) => console.warn("[anchor] couldn't save schedule runs", err));
  });

  /**
   * Starts a run. A previous run that's still going is stopped first: a run stuck waiting on
   * you only ever holds up its own schedule, and never piles up behind the next one.
   */
  async function fire(agent: string, schedule: Schedule): Promise<void> {
    const key = `${agent}#${schedule.id}`;
    if (firing.has(key)) return;
    firing.add(key);
    try {
      const runs = await runsOf(agent, schedule.id);
      // Stopping a run that already finished does nothing; one that won't stop mustn't block the next.
      const previous = runs.runs[0];
      if (previous) await engine.stop(previous).catch((err) => console.warn(`[anchor] couldn't stop scheduled run ${previous}`, err));
      runs.from = Date.now();
      await saveState();
      const { taskId } = await tasks.start({ cwd: agent, text: schedule.prompt, images: [], options: {} }, schedule.name);
      runs.runs = [taskId, ...runs.runs].slice(0, KEEP_RUNS);
      await saveState();
      changed(agent);
    } finally {
      firing.delete(key);
    }
  }

  /** Runs whatever is due, once each: a run missed while the Mac was off happens once on waking. */
  async function tick(): Promise<void> {
    const now = Date.now();
    for (const agent of await agentPaths()) {
      for (const schedule of await readSchedules(agent)) {
        if (schedule.paused) continue;
        const due = nextRun(schedule.repeat, new Date((await runsOf(agent, schedule.id)).from));
        if (due && due.getTime() <= now) {
          await fire(agent, schedule).catch((err) => console.warn(`[anchor] scheduled run ${schedule.id} in ${agent} failed`, err));
        }
      }
    }
    await saveState().catch(() => {});
  }

  const handlers: Record<string, (params: JsonObject) => Promise<unknown>> = {
    "zane.schedules.list": async (p) => {
      const agent = await agentOf(p);
      return { schedules: await Promise.all((await readSchedules(agent)).map((s) => view(agent, s))) };
    },
    /** Adds a schedule, or replaces the one with its id. Its next run counts from now. */
    "zane.schedules.save": async (p) => {
      const agent = await agentOf(p);
      const given = asRecord(p.schedule) ?? {};
      const schedules = await readSchedules(agent);
      const existing = typeof given.id === "string" && schedules.some((s) => s.id === given.id) ? given.id : null;
      const schedule = parseSchedule({ ...given, id: existing ?? freeId(String(given.name ?? ""), schedules) });
      if (!schedule) throw new Error("A schedule needs a name, what to do and when.");
      await writeSchedules(agent, existing ? schedules.map((s) => (s.id === existing ? schedule : s)) : [...schedules, schedule]);
      (await runsOf(agent, schedule.id)).from = Date.now();
      await saveState();
      changed(agent);
      return { schedule: await view(agent, schedule) };
    },
    "zane.schedules.delete": async (p) => {
      const agent = await agentOf(p);
      const id = getParamString(p, "id");
      await writeSchedules(agent, (await readSchedules(agent)).filter((s) => s.id !== id));
      changed(agent);
      return {};
    },
    "zane.schedules.run": async (p) => {
      const agent = await agentOf(p);
      const schedule = (await readSchedules(agent)).find((s) => s.id === getParamString(p, "id"));
      if (!schedule) throw new Error("That schedule is gone.");
      await fire(agent, schedule);
      return {};
    },
  };

  return { handlers, tick };
}

/** "Sync prayer times" → "sync-prayer-times", made unique among the agent's schedules. */
function freeId(name: string, schedules: Schedule[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "schedule";
  let id = base;
  for (let n = 2; schedules.some((s) => s.id === id); n++) id = `${base}-${n}`;
  return id;
}

/** The schedule methods Anchor serves, filled once index.ts starts the ticker. */
export const handlers: ReturnType<typeof createSchedules>["handlers"] = {};

export function serveSchedules(tasks: Tasks, engine: Engine): void {
  const schedules = createSchedules(tasks, engine);
  Object.assign(handlers, schedules.handlers);
  const tick = () => void schedules.tick().catch((err) => console.warn("[anchor] schedule check failed", err));
  setTimeout(() => {
    tick();
    setInterval(tick, TICK_MS);
  }, FIRST_TICK_MS);
}
