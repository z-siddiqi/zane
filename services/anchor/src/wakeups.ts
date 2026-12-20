import type { Database } from "bun:sqlite";

import { EVENTS, type Wakeup } from "../../../shared/api";
import { zaneDb } from "./db";
import type { Engine } from "./engine";
import type { Handlers } from "./rpc/methods";

const MIN_DELAY_MS = 60_000;
const MAX_DELAY_MS = 30 * 24 * 60 * 60_000;
const MAX_PER_TASK = 5;
const MAX_FAILURES = 30;

interface Pending extends Wakeup {
  taskId: string;
}

/** Only an explicit missing thread drops a wake-up; anything else could be temporary. */
const isGone = (err: unknown) => err instanceof Error && /\bthread not found\b|\bno such thread\b/i.test(err.message);

/** A task asks to continue later; at that time its note arrives in the same task. */
export function createWakeups(
  send: (taskId: string, text: string) => Promise<void>,
  engine: Pick<Engine, "onEvent" | "readTask">,
  broadcast: (message: unknown) => void,
  { db = zaneDb() }: { db?: Database } = {},
) {
  const changed = (taskId: string) => broadcast({ method: EVENTS.wakeupsChanged, params: { taskId } });

  const sending = new Set<string>();
  const key = (w: Pick<Pending, "taskId" | "id">) => `${w.taskId}#${w.id}`;

  function finish({ taskId, id }: Pending): void {
    if (db.run("DELETE FROM wakeups WHERE task_id = ? AND id = ?", [taskId, id]).changes) changed(taskId);
  }

  function retry({ taskId, id }: Pending, err: unknown): void {
    db.run("UPDATE wakeups SET failures = failures + 1 WHERE task_id = ? AND id = ?", [taskId, id]);
    if (db.run("DELETE FROM wakeups WHERE task_id = ? AND id = ? AND failures >= ?", [taskId, id, MAX_FAILURES]).changes) {
      console.warn(`[anchor] gave up on wake-up ${id} for ${taskId}`, err);
      changed(taskId);
    }
  }

  engine.onEvent((event) => {
    if (event.type !== "deleted") return;
    if (db.run("DELETE FROM wakeups WHERE task_id = ?", [event.taskId]).changes) changed(event.taskId);
  });

  async function list(taskId: string): Promise<Wakeup[]> {
    return db.query<Wakeup, [string]>("SELECT id, at, note FROM wakeups WHERE task_id = ? ORDER BY at").all(taskId);
  }

  function all(): Pending[] {
    return db.query<Pending, []>("SELECT task_id AS taskId, id, at, note FROM wakeups ORDER BY at").all();
  }

  async function add(taskId: string, at: number, note: string): Promise<Wakeup> {
    const now = Date.now();
    if (!(at >= now + MIN_DELAY_MS - 1000)) throw new Error("A wake-up must be at least a minute away.");
    if (at > now + MAX_DELAY_MS) throw new Error("A wake-up can be at most 30 days away.");
    const wakeup = { id: crypto.randomUUID().slice(0, 8), at, note };
    db.transaction(() => {
      const { count } = db.query<{ count: number }, [string]>("SELECT count(*) AS count FROM wakeups WHERE task_id = ?").get(taskId)!;
      if (count >= MAX_PER_TASK) throw new Error(`This task already has ${MAX_PER_TASK} wake-ups; cancel one first.`);
      db.run("INSERT INTO wakeups (task_id, id, at, note) VALUES (?, ?, ?, ?)", [taskId, wakeup.id, at, note]);
    })();
    changed(taskId);
    return wakeup;
  }

  async function cancel(taskId: string, id: string): Promise<void> {
    if (sending.has(key({ taskId, id }))) throw new Error("That wake-up is being sent right now.");
    if (!db.run("DELETE FROM wakeups WHERE task_id = ? AND id = ?", [taskId, id]).changes) throw new Error("No such wake-up.");
    changed(taskId);
  }

  /** Busy tasks get theirs on a later tick, so a wake-up never interrupts. */
  async function tick(): Promise<void> {
    const due = db.query<Pending, [number]>("SELECT task_id AS taskId, id, at, note FROM wakeups WHERE at <= ? ORDER BY at").all(Date.now());
    for (const wakeup of due) {
      const read = await engine.readTask(wakeup.taskId).then((task) => ({ task }), (err: unknown) => ({ err }));
      if ("err" in read) {
        if (isGone(read.err)) finish(wakeup);
        else retry(wakeup, read.err);
        continue;
      }
      if (read.task.state !== "idle") continue;
      // No await between check and claim, so a cancel either wins or is refused while sending.
      const pending = db.query("SELECT 1 FROM wakeups WHERE task_id = ? AND id = ?").get(wakeup.taskId, wakeup.id);
      if (!pending || sending.has(key(wakeup))) continue;
      sending.add(key(wakeup));
      try {
        const sent = await send(wakeup.taskId, `Wake-up: ${wakeup.note}`).then(() => true, (err: unknown) => {
          retry(wakeup, err);
          return false;
        });
        if (sent) finish(wakeup);
      } finally {
        sending.delete(key(wakeup));
      }
    }
  }

  const handlers = {
    "zane.wakeups.list": async ({ taskId }) => ({ wakeups: await list(taskId) }),
    "zane.wakeups.cancel": ({ taskId, id }) => cancel(taskId, id),
  } satisfies Handlers;

  return { handlers, tick, list, all, add, cancel };
}

export type Wakeups = ReturnType<typeof createWakeups>;
