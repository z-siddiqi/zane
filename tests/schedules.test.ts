import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createSchedules } from "../services/anchor/src/schedules";
import { nextRun, parseRepeat } from "../shared/schedules";

test("the next run respects the time boundary, allowed days and hourly interval", () => {
  const at = (day: number, hours: number, minutes = 0) => new Date(2025, 11, day, hours, minutes);
  const friday = at(12, 14, 30);
  expect(nextRun({ type: "daily", time: "14:30" }, friday)).toEqual(at(13, 14, 30));
  expect(nextRun({ type: "daily", time: "15:00" }, friday)).toEqual(at(12, 15));
  expect(nextRun({ type: "weekdays", time: "09:00" }, friday)).toEqual(at(15, 9));
  expect(nextRun({ type: "weekly", days: ["FR"], time: "09:00" }, friday)).toEqual(at(19, 9));
  expect(nextRun({ type: "hourly", intervalHours: 4 }, friday)).toEqual(at(12, 16));
  expect(nextRun({ type: "hourly", intervalHours: 4, days: ["MO"] }, friday)).toEqual(at(15, 0));
});

test("invalid schedules cannot run", () => {
  expect(parseRepeat({ type: "daily", time: "25:00" })).toBeNull();
  expect(parseRepeat({ type: "weekly", days: [], time: "09:00" })).toBeNull();
  expect(parseRepeat({ type: "hourly", intervalHours: 0 })).toBeNull();
});

test("a failed history read can be retried without overwriting saved runs", async () => {
  const path = await mkdtemp(join(tmpdir(), "zane-history-"));
  const stateFile = join(path, "history.json");
  const { handlers } = createSchedules(
    { start: async () => ({ taskId: "unused" }) },
    { onEvent() {}, stop: async () => {} },
    () => {},
    { stateFile, agents: async () => [path] },
  );

  try {
    const schedule = { id: "daily", name: "Daily", prompt: "Hello", repeat: { type: "daily", time: "09:00" } };
    await Bun.write(`${path}.json`, JSON.stringify({ schedules: [schedule] }));
    await Bun.write(stateFile, "{");
    const list = () => handlers["zane.schedules.list"]({ path });
    await expect(list()).rejects.toThrow();
    await Bun.write(stateFile, JSON.stringify({ [`${path}#daily`]: { from: Date.now(), runs: ["saved"] } }));
    expect(await list()).toMatchObject({ schedules: [{ runs: ["saved"] }] });
  } finally {
    await rm(path, { recursive: true });
    await rm(`${path}.json`, { force: true });
  }
});

test("edits preserve an in-flight run, but a recreated schedule starts fresh", async () => {
  const path = await mkdtemp(join(tmpdir(), "zane-schedule-"));
  const stateFile = join(path, "history.json");
  const stopped: string[] = [];
  const schedule = { name: "Daily", prompt: "Hello", repeat: { type: "daily", time: "09:00" } };
  const params = { path, id: "daily" };
  let run = 0;
  const load = () => createSchedules(
    { start: async () => {
      run++;
      if (run === 1) {
        await handlers["zane.schedules.save"]({ path, schedule: { ...schedule, id: params.id, prompt: "Updated" } });
      }
      return { taskId: `run-${run}` };
    } },
    { onEvent() {}, stop: async (taskId) => { stopped.push(taskId); } },
    () => {},
    { stateFile, agents: async () => [path] },
  ).handlers;

  const handlers = load();
  try {
    await handlers["zane.schedules.save"]({ path, schedule });
    await handlers["zane.schedules.run"](params);
    expect(await handlers["zane.schedules.list"]({ path })).toMatchObject({ schedules: [{ runs: ["run-1"] }] });
    await handlers["zane.schedules.run"](params);
    expect(stopped).toEqual(["run-1"]);
    await handlers["zane.schedules.delete"](params);
    const restarted = load();
    const replacement = await restarted["zane.schedules.save"]({ path, schedule });
    expect(replacement).toMatchObject({ schedule: { id: "daily", runs: [] } });
    await restarted["zane.schedules.run"](params);
    expect(stopped).toEqual(["run-1"]);
  } finally {
    await rm(path, { recursive: true });
    await rm(`${path}.json`, { force: true });
  }
});

test("grants are never overwritten when unreadable, and concurrent saves all persist", async () => {
  const path = await mkdtemp(join(tmpdir(), "zane-grants-"));
  const { handlers } = createSchedules(
    { start: async () => ({ taskId: "unused" }) },
    { onEvent() {}, stop: async () => {} },
    () => {},
    { stateFile: join(path, "history.json"), agents: async () => [path] },
  );
  const repeat = { type: "daily", time: "09:00" };
  const save = (name: string) => handlers["zane.schedules.save"]({ path, schedule: { name, prompt: "Hi", repeat } });

  try {
    await Bun.write(`${path}.json`, '{"tools": ["mac:stripe"],');
    await expect(save("Broken")).rejects.toThrow("isn't valid JSON");
    expect(await Bun.file(`${path}.json`).text()).toBe('{"tools": ["mac:stripe"],');

    await Bun.write(`${path}.json`, JSON.stringify({ tools: ["mac:stripe"] }));
    await Promise.all([save("One"), save("Two"), save("Three")]);
    const grants = await Bun.file(`${path}.json`).json();
    expect(grants.tools).toEqual(["mac:stripe"]);
    expect(grants.schedules.map((s: { name: string }) => s.name).sort()).toEqual(["One", "Three", "Two"]);
  } finally {
    await rm(path, { recursive: true });
    await rm(`${path}.json`, { force: true });
  }
});
