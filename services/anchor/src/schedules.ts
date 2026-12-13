import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { EVENTS } from "../../../shared/api";
import { nextRun, parseRepeat, type Schedule, type ScheduleView } from "../../../shared/schedules";
import { asRecord, isRecord } from "../../../shared/json";
import type { Handlers } from "./rpc/router";
import type { Engine } from "./engine";
import { listProjects, lockGrants, readGrants, writeGrants } from "./rpc/projects";
import type { Tasks } from "./tasks";

// Scheduled tasks. What runs when lives in the agent's grants file, so it travels with the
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
  const { schedules } = await readGrants(agent);
  return (Array.isArray(schedules) ? schedules : []).map(parseSchedule).filter((s): s is Schedule => s !== null);
}

async function writeSchedules(agent: string, schedules: Schedule[]): Promise<void> {
  await writeGrants(agent, { schedules });
}

async function agentPaths(): Promise<string[]> {
  return (await listProjects()).projects.flatMap((project) => project.agents.map((agent) => agent.path));
}

export function createSchedules(
  tasks: Pick<Tasks, "start">,
  engine: Pick<Engine, "onEvent" | "stop">,
  broadcast: (message: unknown) => void,
  { stateFile = STATE_FILE, agents = agentPaths } = {},
) {
  let loading: Promise<Record<string, Runs>> | undefined;

  function history() {
    loading ??= readFile(stateFile, "utf8")
      .then((text) => {
        const state = JSON.parse(text);
        if (!isRecord(state)) throw new Error("Invalid schedule history.");
        return state as Record<string, Runs>;
      })
      .catch((error) => {
        if (error.code === "ENOENT") return {};
        // Retry on the next operation without overwriting unreadable history.
        loading = undefined;
        throw error;
      });
    return loading;
  }

  async function runsOf(agent: string, id: string): Promise<Runs> {
    const state = await history();
    return (state[`${agent}#${id}`] ??= { from: Date.now(), runs: [] });
  }

  let saving = Promise.resolve();
  function saveState(): Promise<void> {
    if (!loading) return saving;
    saving = saving.catch(() => {}).then(async () => {
      const state = await history();
      await mkdir(dirname(stateFile), { recursive: true });
      await writeFile(stateFile, `${JSON.stringify(state, null, 2)}\n`);
    });
    return saving;
  }

  async function view(agent: string, schedule: Schedule): Promise<ScheduleView> {
    const runs = await runsOf(agent, schedule.id);
    const next = schedule.paused ? null : nextRun(schedule.repeat, new Date(runs.from));
    return { ...schedule, nextRunAt: next?.getTime() ?? null, runs: runs.runs };
  }

  function changed(agent: string): void {
    broadcast({ method: EVENTS.schedulesChanged, params: { path: agent } });
  }

  /** The agent folder a phone named; schedules belong only to agents. */
  async function agentOf(given: string): Promise<string> {
    const path = resolve(given);
    if (!(await agents()).includes(path)) throw new Error("Only agents have schedules.");
    return path;
  }

  const firing = new Set<string>();

  // A deleted run leaves its schedule's history.
  engine.onEvent((event) => {
    if (event.type !== "deleted") return;
    void forgetRun(event.taskId).catch((err) => console.warn("[anchor] couldn't save schedule runs", err));
  });

  async function forgetRun(taskId: string) {
    const state = await history();
    const touched = Object.entries(state).filter(([, runs]) => runs.runs.includes(taskId));
    for (const [key, runs] of touched) {
      runs.runs = runs.runs.filter((id) => id !== taskId);
      changed(key.slice(0, key.lastIndexOf("#")));
    }
    if (touched.length) await saveState();
  }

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
    for (const agent of await agents()) {
      const schedules = await readSchedules(agent).catch((err) => {
        console.warn(`[anchor] skipped ${agent}'s schedules: ${err instanceof Error ? err.message : err}`);
        return [];
      });
      for (const schedule of schedules) {
        if (schedule.paused) continue;
        const due = nextRun(schedule.repeat, new Date((await runsOf(agent, schedule.id)).from));
        if (due && due.getTime() <= now) {
          await fire(agent, schedule).catch((err) => console.warn(`[anchor] scheduled run ${schedule.id} in ${agent} failed`, err));
        }
      }
    }
    await saveState();
  }

  const handlers = {
    "zane.schedules.list": async ({ path }) => {
      const agent = await agentOf(path);
      return { schedules: await Promise.all((await readSchedules(agent)).map((s) => view(agent, s))) };
    },
    /** Adds a schedule, or replaces the one with its id. Its next run counts from now. */
    "zane.schedules.save": async ({ path, schedule: given }) => {
      const agent = await agentOf(path);
      return lockGrants(agent, async () => {
        const schedules = await readSchedules(agent);
        const existing = typeof given.id === "string" && schedules.some((s) => s.id === given.id) ? given.id : null;
        const schedule = parseSchedule({ ...given, id: existing ?? freeId(String(given.name ?? ""), schedules) });
        if (!schedule) throw new Error("A schedule needs a name, what to do and when.");
        const state = await history();
        await writeSchedules(agent, existing ? schedules.map((s) => (s.id === existing ? schedule : s)) : [...schedules, schedule]);
        // Edits keep the object a starting run will update. A reused name gets fresh history.
        const key = `${agent}#${schedule.id}`;
        if (existing && state[key]) state[key].from = Date.now();
        else state[key] = { from: Date.now(), runs: [] };
        await saveState();
        changed(agent);
        return { schedule: await view(agent, schedule) };
      });
    },
    "zane.schedules.delete": async ({ path, id }) => {
      const agent = await agentOf(path);
      await lockGrants(agent, async () => {
        const state = await history();
        await writeSchedules(agent, (await readSchedules(agent)).filter((s) => s.id !== id));
        delete state[`${agent}#${id}`];
        await saveState();
        changed(agent);
      });
    },
    "zane.schedules.run": async ({ path, id }) => {
      const agent = await agentOf(path);
      const schedule = (await readSchedules(agent)).find((s) => s.id === id);
      if (!schedule) throw new Error("That schedule is gone.");
      await fire(agent, schedule);
    },
  } satisfies Handlers;

  return { handlers, tick };
}

/** "Sync prayer times" → "sync-prayer-times", made unique among the agent's schedules. */
function freeId(name: string, schedules: Schedule[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "schedule";
  let id = base;
  for (let n = 2; schedules.some((s) => s.id === id); n++) id = `${base}-${n}`;
  return id;
}

export function startTicker(check: () => Promise<void>): void {
  const tick = () => void check().catch((err) => console.warn("[anchor] schedule check failed", err));
  setTimeout(() => {
    tick();
    setInterval(tick, TICK_MS);
  }, FIRST_TICK_MS);
}
