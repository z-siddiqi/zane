import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openDb } from "../services/anchor/src/db";
import type { TaskEvent } from "../services/anchor/src/engine";
import { createWakeups } from "../services/anchor/src/wakeups";
import type { TaskState, TaskSummary } from "../shared/api";

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "zane-wakeups-"));
  const db = openDb(join(dir, "zane.db"));
  const sent: string[] = [];
  const fake = {
    states: new Map<string, TaskState>(),
    offline: null as string | null,
    refuse: false,
    during: null as (() => Promise<void>) | null,
  };
  let onEvent: (event: TaskEvent) => void = () => {};
  const engine = {
    onEvent: (listener: typeof onEvent) => { onEvent = listener; },
    readTask: async (taskId: string) => {
      if (fake.offline) throw new Error(fake.offline);
      const state = fake.states.get(taskId);
      if (!state) throw new Error(`thread not found: ${taskId}`);
      return { id: taskId, title: "", cwd: "/a", updatedAt: 0, state } satisfies TaskSummary;
    },
  };
  const send = async (_taskId: string, text: string) => {
    await fake.during?.();
    if (fake.refuse) throw new Error("turn/start failed");
    sent.push(text);
  };
  const wakeups = createWakeups(send, engine, () => {}, { db });
  const due = () => db.run("UPDATE wakeups SET at = ?", [Date.now() - 1]);
  const rows = () => db.query<{ failures: number }, []>("SELECT failures FROM wakeups").all();
  const cleanup = () => {
    db.close();
    return rm(dir, { recursive: true });
  };
  return { sent, fake, wakeups, due, rows, deleted: (taskId: string) => onEvent({ type: "deleted", taskId }), cleanup };
}

const soon = () => Date.now() + 61_000;

test("wake-ups stay within limits and wait for a busy task", async () => {
  const { sent, fake, wakeups, due, cleanup } = await setup();
  try {
    await expect(wakeups.add("t", Date.now() + 5_000, "too soon")).rejects.toThrow("at least a minute");
    for (let i = 0; i < 5; i++) await wakeups.add("t", soon(), `note ${i}`);
    await expect(wakeups.add("t", soon(), "sixth")).rejects.toThrow("cancel one first");
    const first = (await wakeups.list("t")).find((w) => w.note === "note 0")!;
    await wakeups.cancel("t", first.id);

    due();
    fake.states.set("t", "working");
    await wakeups.tick();
    expect(sent).toEqual([]);
    fake.states.set("t", "idle");
    await wakeups.tick();
    expect(sent.sort()).toEqual(["Wake-up: note 1", "Wake-up: note 2", "Wake-up: note 3", "Wake-up: note 4"]);
    expect(await wakeups.list("t")).toEqual([]);
  } finally {
    await cleanup();
  }
});

test("a wake-up is kept until Codex accepts it, and retried through outages", async () => {
  const { sent, fake, wakeups, due, rows, cleanup } = await setup();
  try {
    await wakeups.add("t", soon(), "check");
    due();
    fake.states.set("t", "idle");
    fake.offline = "request not found";
    await wakeups.tick();
    fake.offline = null;
    fake.refuse = true;
    await wakeups.tick();
    expect(rows()).toEqual([{ failures: 2 }]);

    fake.refuse = false;
    fake.during = async () => {
      expect(rows()).toHaveLength(1);
      const [pending] = await wakeups.list("t");
      await expect(wakeups.cancel("t", pending.id)).rejects.toThrow("being sent");
    };
    await wakeups.tick();
    expect(sent).toEqual(["Wake-up: check"]);
    expect(rows()).toEqual([]);
  } finally {
    await cleanup();
  }
});

test("a deleted task's wake-ups go, even mid-send, and missing threads drop theirs", async () => {
  const { sent, fake, wakeups, due, deleted, cleanup } = await setup();
  try {
    await wakeups.add("t", soon(), "check");
    await wakeups.add("missing", soon(), "check");
    due();
    fake.states.set("t", "idle");
    fake.refuse = true;
    fake.during = async () => deleted("t");
    await wakeups.tick();
    expect(sent).toEqual([]);
    expect(await wakeups.list("t")).toEqual([]);
    expect(await wakeups.list("missing")).toEqual([]);
  } finally {
    await cleanup();
  }
});
