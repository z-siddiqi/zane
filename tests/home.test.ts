import { describe, expect, test } from "bun:test";
import { agentLines, agentName, heatLevels, inScope, taskOwner, weeklyLimit } from "../src/lib/home";
import type { Project, TaskSummary } from "../src/lib/types";

const NOW = new Date(2026, 11, 5, 15, 0).getTime();

describe("agentName", () => {
  test("uses the git remote", () => {
    expect(agentName({ cwd: "/w", repo: "forecast-api" })).toBe("forecast-api");
  });

  test("falls back to the folder", () => {
    expect(agentName({ cwd: "/Users/me/code/infra/" })).toBe("infra");
    expect(agentName({ cwd: "" })).toBe("codex");
  });
});

describe("home", () => {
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
    task("x", "/elsewhere", "idle", 1),
  ];

  test("puts waiting agents first in the strip", () => {
    expect(agentLines([augur], tasks).map((l) => [l.agent.name, l.state, l.waitingTask?.id ?? null])).toEqual([["Writer", "waiting", "w"], ["Analyst", "working", null]]);
  });

  test("scopes tasks to a project or the folders outside them", () => {
    const ids = (scope: Parameters<typeof inScope>[1]) => tasks.filter((t) => inScope(t, scope, [augur])).map((t) => t.id);
    expect(ids("all")).toHaveLength(5);
    expect(ids(augur)).toEqual(["a1", "a0", "w", "p"]);
    expect(ids("other")).toEqual(["x"]);
  });

  test("names a task by its agent and project", () => {
    expect(taskOwner(tasks[2], [augur])).toMatchObject({ name: "Writer", project: { name: "Augur" } });
    expect(taskOwner(tasks[4], [augur])).toMatchObject({ name: "elsewhere", project: null, agent: null });
  });
});

describe("heatLevels", () => {
  test("covers whole weeks with levels 0 to 3", () => {
    const levels = heatLevels(
      [
        { startDate: "2026-12-01", tokens: 10 },
        { startDate: "2026-12-02", tokens: 100 },
        { startDate: "2026-12-03", tokens: 1000 },
        { startDate: "2026-12-04", tokens: 10_000 },
      ],
      2,
      NOW,
    );
    expect(levels).toHaveLength(14);
    expect(Math.max(...levels)).toBe(3);
    expect(levels.filter((l) => l > 0)).toHaveLength(4);
  });

  test("is empty without usage", () => {
    expect(heatLevels([], 1, NOW)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });
});

describe("weeklyLimit", () => {
  test("picks the weekly window", () => {
    expect(weeklyLimit({
      primary: { usedPercent: 12, windowDurationMins: 300 },
      secondary: { usedPercent: 40.6, windowDurationMins: 10_080 },
    })).toBe(41);
    expect(weeklyLimit({ primary: { usedPercent: 12, windowDurationMins: 300 } })).toBeNull();
    expect(weeklyLimit(null)).toBeNull();
  });
});
