import { expect, test } from "bun:test";

import { agentLines, inScope, weeklyLimit } from "../src/lib/home";
import type { Project, TaskSummary } from "../src/lib/types";

const augur: Project = {
  name: "Augur",
  path: "/p/augur",
  brief: "",
  repos: ["/p/augur/platform", "/p/augur/agent"],
  agents: [
    { name: "Analyst", path: "/p/augur/.zane/agents/analyst", job: "", tools: [] },
    { name: "Writer", path: "/p/augur/.zane/agents/writer", job: "", tools: [] },
  ],
};
const task = (id: string, cwd: string, state: TaskSummary["state"], updatedAt: number): TaskSummary => ({ id, title: id, cwd, state, updatedAt });
const tasks = [
  task("a1", augur.agents[0].path, "working", 5),
  task("a0", augur.agents[0].path, "idle", 9),
  task("w", augur.agents[1].path, "waiting", 3),
  task("p", "/p/augur/platform/src", "idle", 4),
  task("x", "/p/augur-copy", "idle", 1),
];

test("Home prioritizes the task that needs an answer over newer work", () => {
  const [first, second] = agentLines([augur], tasks);
  expect(first).toMatchObject({ agent: { name: "Writer" }, state: "waiting", waitingTask: { id: "w" } });
  expect(second).toMatchObject({ agent: { name: "Analyst" }, state: "working", waitingTask: null });
});

test("project scope includes nested folders and excludes similarly named siblings", () => {
  expect(tasks.filter((task) => inScope(task, augur, [augur])).map((task) => task.id)).toEqual(["a1", "a0", "w", "p"]);
  expect(tasks.filter((task) => inScope(task, "other", [augur])).map((task) => task.id)).toEqual(["x"]);
});

test("the weekly limit ignores short usage windows", () => {
  const primary = { usedPercent: 12, windowDurationMins: 300 };
  expect(weeklyLimit({ primary, secondary: { usedPercent: 41, windowDurationMins: 10_080 } })).toBe(41);
  expect(weeklyLimit({ primary })).toBeNull();
});
