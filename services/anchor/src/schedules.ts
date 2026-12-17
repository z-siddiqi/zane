import type { Database } from "bun:sqlite";
import { resolve } from "node:path";

import { EVENTS } from "../../../shared/api";
import { nextRun, parseRepeat, type Schedule, type ScheduleView } from "../../../shared/schedules";
import { isRecord } from "../../../shared/json";
import { zaneDb } from "./db";
import type { Engine } from "./engine";
import type { Handlers } from "./rpc/methods";
import { listProjects, lockGrants, readGrants, runOptions, writeGrants } from "./rpc/projects";
import type { Tasks } from "./tasks";

// Scheduled tasks. What runs when lives in the agent's grants file, so it travels with the
// project; when each last ran stays on this Mac. A run is an ordinary task in the agent's folder.

const KEEP_RUNS = 20;
const ID = /^[a-z0-9-]+$/;

interface ScheduleOptions {
  db?: Database;
  agents?: () => Promise<string[]>;
}

function parseSchedule(raw: unknown): Schedule | null {
  if (!isRecord(raw)) return null;
  const repeat = parseRepeat(raw.repeat);
  const id = typeof raw.id === "string" && ID.test(raw.id) ? raw.id : "";
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  const prompt = typeof raw.prompt === "string" ? raw.prompt.trim() : "";
  const check = typeof raw.check === "string" ? raw.check.trim() : "";
  if (!repeat || !id || !name || !prompt) return null;
  return { id, name, prompt, repeat, ...(raw.paused === true ? { paused: true } : {}), ...(check ? { check } : {}) };
}

async function readSchedules(agent: string): Promise<Schedule[]> {
  const { schedules } = await readGrants(agent);
  return (Array.isArray(schedules) ? schedules : []).map(parseSchedule).filter((s): s is Schedule => s !== null);
}

async function agentPaths(): Promise<string[]> {
  return (await listProjects()).projects.flatMap((project) => project.agents.map((agent) => agent.path));
}

export function createSchedules(
  tasks: Pick<Tasks, "start">,
  engine: Pick<Engine, "onEvent" | "stop">,
  broadcast: (message: unknown) => void,
  { db = zaneDb(), agents = agentPaths }: ScheduleOptions = {},
) {
  function countsFrom(agent: string, id: string): number {
    const row = db.query<{ at: number }, [string, string]>("SELECT counts_from AS at FROM schedules WHERE agent = ? AND id = ?").get(agent, id);
    return row?.at ?? Date.now();
  }

  function countFrom(agent: string, id: string, at: number): void {
    db.run("INSERT INTO schedules (agent, id, counts_from) VALUES (?, ?, ?) ON CONFLICT (agent, id) DO UPDATE SET counts_from = excluded.counts_from", [agent, id, at]);
  }

  function runsOf(agent: string, id: string): string[] {
    return db.query<{ taskId: string }, [string, string]>("SELECT task_id AS taskId FROM schedule_runs WHERE agent = ? AND id = ? ORDER BY started DESC")
      .all(agent, id).map((run) => run.taskId);
  }

  const forget = db.transaction((agent: string, id: string) => {
    db.run("DELETE FROM schedules WHERE agent = ? AND id = ?", [agent, id]);
    db.run("DELETE FROM schedule_runs WHERE agent = ? AND id = ?", [agent, id]);
  });

  const record = db.transaction((agent: string, id: string, taskId: string) => {
    const now = Date.now();
    countFrom(agent, id, now);
    db.run("INSERT INTO schedule_runs (agent, id, task_id, started) VALUES (?, ?, ?, ?)", [agent, id, taskId, now]);
    db.run(`DELETE FROM schedule_runs WHERE agent = ? AND id = ? AND rowid NOT IN
      (SELECT rowid FROM schedule_runs WHERE agent = ? AND id = ? ORDER BY started DESC LIMIT ?)`, [agent, id, agent, id, KEEP_RUNS]);
  });

  function view(agent: string, schedule: Schedule): ScheduleView {
    const next = schedule.paused ? null : nextRun(schedule.repeat, new Date(countsFrom(agent, schedule.id)));
    return { ...schedule, nextRunAt: next?.getTime() ?? null, runs: runsOf(agent, schedule.id) };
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
    const agents = db.query<{ agent: string }, [string]>("DELETE FROM schedule_runs WHERE task_id = ? RETURNING agent").all(event.taskId);
    for (const agent of new Set(agents.map((row) => row.agent))) changed(agent);
  });

  /**
   * Starts a run, unless its check says skip: a skip counts as the run, and what a passing check
   * printed goes after the prompt. A previous run that's still going is stopped first: a run stuck
   * waiting on you only ever holds up its own schedule, and never piles up behind the next one.
   */
  async function fire(agent: string, schedule: Schedule): Promise<void> {
    const key = `${agent}#${schedule.id}`;
    if (firing.has(key)) return;
    firing.add(key);
    try {
      const check = schedule.check ? Bun.spawn(["sh", "-c", schedule.check], { cwd: agent, stdout: "pipe", timeout: 60_000 }) : null;
      const found = check ? (await new Response(check.stdout).text()).trim() : "";
      if (check && (await check.exited) !== 0) {
        console.log(`[anchor] check skipped ${schedule.id} in ${agent}`);
        countFrom(agent, schedule.id, Date.now());
        return changed(agent);
      }
      // Stopping a run that already finished does nothing; one that won't stop mustn't block the next.
      const previous = runsOf(agent, schedule.id)[0];
      if (previous) await engine.stop(previous).catch((err) => console.warn(`[anchor] couldn't stop scheduled run ${previous}`, err));
      const { taskId } = await tasks.start({ cwd: agent, text: found ? `${schedule.prompt}\n\n${found}` : schedule.prompt, images: [], options: await runOptions(agent) }, schedule.name);
      // Recorded only once started, and not for a schedule deleted meanwhile.
      await lockGrants(agent, async () => {
        if ((await readSchedules(agent)).some((s) => s.id === schedule.id)) record(agent, schedule.id, taskId);
      });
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
        db.run("INSERT OR IGNORE INTO schedules (agent, id, counts_from) VALUES (?, ?, ?)", [agent, schedule.id, now]);
        const due = nextRun(schedule.repeat, new Date(countsFrom(agent, schedule.id)));
        if (due && due.getTime() <= now) {
          await fire(agent, schedule).catch((err) => console.warn(`[anchor] scheduled run ${schedule.id} in ${agent} failed`, err));
        }
      }
    }
  }

  const handlers = {
    "zane.schedules.list": async ({ path }) => {
      const agent = await agentOf(path);
      return { schedules: (await readSchedules(agent)).map((s) => view(agent, s)) };
    },
    /** Adds a schedule, or replaces the one with its id. Its next run counts from now. */
    "zane.schedules.save": async ({ path, schedule: given }) => {
      const agent = await agentOf(path);
      return lockGrants(agent, async () => {
        const schedules = await readSchedules(agent);
        const existing = schedules.find((s) => s.id === given.id);
        const schedule = parseSchedule({ ...given, id: existing?.id ?? freeId(String(given.name ?? ""), schedules), check: existing?.check });
        if (!schedule) throw new Error("A schedule needs a name, what to do and when.");
        await writeGrants(agent, { schedules: existing ? schedules.map((s) => (s.id === existing.id ? schedule : s)) : [...schedules, schedule] });
        // An edit keeps its runs; a reused name gets fresh history. Either way the next run counts from now.
        if (!existing) forget(agent, schedule.id);
        countFrom(agent, schedule.id, Date.now());
        changed(agent);
        return { schedule: view(agent, schedule) };
      });
    },
    "zane.schedules.delete": async ({ path, id }) => {
      const agent = await agentOf(path);
      await lockGrants(agent, async () => {
        await writeGrants(agent, { schedules: (await readSchedules(agent)).filter((s) => s.id !== id) });
        forget(agent, id);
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

/** Every minute, runs what's due. The first check waits for the engine to connect. */
export function startTicker(check: () => Promise<void>): void {
  const tick = () => void check().catch((err) => console.warn("[anchor] schedule check failed", err));
  setTimeout(() => {
    tick();
    setInterval(tick, 60_000);
  }, 30_000);
}
