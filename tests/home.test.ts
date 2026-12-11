import { describe, expect, test } from "bun:test";
import { agentConfig, agentName, heatLevels, homeSections, projectSections, requestSummary, threadOwner, weeklyLimit } from "../src/lib/home";
import type { Message, Project, ThreadInfo } from "../src/lib/types";

const NOW = new Date(2026, 11, 5, 15, 0).getTime();

describe("agentName", () => {
  test("uses the git remote", () => {
    expect(agentName({ gitInfo: { originUrl: "git@github.com:me/forecast-api.git" } })).toBe("forecast-api");
    expect(agentName({ gitInfo: { originUrl: "https://github.com/me/web-client" } })).toBe("web-client");
  });

  test("falls back to the folder", () => {
    expect(agentName({ cwd: "/Users/me/code/infra/" })).toBe("infra");
    expect(agentName({})).toBe("codex");
  });
});

describe("homeSections", () => {
  const thread = (id: string, extra: Partial<ThreadInfo>): ThreadInfo => ({ id, ...extra });
  const request = { id: "r1", threadId: "a", role: "approval", text: "" } as Message;

  test("separates waiting and running tasks", () => {
    const sections = homeSections(
      [
        thread("a", { status: { type: "active", activeFlags: [] } }),
        thread("b", { status: { type: "active", activeFlags: ["waitingOnUserInput"] } }),
        thread("c", { status: { type: "active", activeFlags: [] } }),
        thread("d", { status: { type: "idle" } }),
      ],
      [request],
    );
    expect(sections.waiting.map((row) => [row.thread.id, row.request?.id ?? null])).toEqual([["a", "r1"], ["b", null]]);
    expect(sections.running.map((t) => t.id)).toEqual(["c"]);
  });
});

describe("projectSections", () => {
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
  const idle = { type: "idle" } as const;
  const active = { type: "active", activeFlags: [] } as const;
  const threads: ThreadInfo[] = [
    { id: "a1", cwd: augur.agents[0].path, status: active, updatedAt: 5 },
    { id: "a0", cwd: augur.agents[0].path, status: idle, updatedAt: 9 },
    { id: "w", cwd: augur.agents[1].path, status: active, updatedAt: 3 },
    { id: "p", cwd: "/p/augur/platform/src", status: idle, updatedAt: 4 },
    { id: "x", cwd: "/elsewhere", status: idle, updatedAt: 1 },
  ];
  const sections = homeSections(threads, [{ id: "r", threadId: "w", role: "approval", text: "" } as Message]);

  test("groups agents and repos under their project", () => {
    const { projects, other } = projectSections([augur], threads, sections);
    const [section] = projects;
    expect(section.agents.map((l) => [l.name, l.thread?.id, l.state])).toEqual([["Analyst", "a1", "running"], ["Writer", "w", "waiting"]]);
    expect(section.repos.map((l) => [l.name, l.thread?.id])).toEqual([["platform", "p"]]);
    expect(section.status).toBe("Analyst running · Writer waiting");
    expect(other.map((t) => t.id)).toEqual(["x"]);
  });

  test("names a thread by its agent and project", () => {
    expect(threadOwner(threads[2], [augur])).toMatchObject({ name: "Writer", project: { name: "Augur" } });
    expect(threadOwner(threads[4], [augur])).toMatchObject({ name: "elsewhere", project: null, agent: null });
  });
});

describe("requestSummary", () => {
  test("says what the agent is asking for", () => {
    const approval = (type: string) => ({ approval: { type } }) as unknown as Message;
    expect(requestSummary(approval("file"))).toBe("Wants to edit files");
    expect(requestSummary({ userInputRequest: {} } as unknown as Message)).toBe("Has a question");
    expect(requestSummary(approval("other"))).toBe("Needs your OK");
    expect(requestSummary(null)).toBe("Needs your OK");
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

describe("agentConfig", () => {
  const tool = (name: string, appIds: string[], mcpServer: string | null = null) =>
    ({ name, displayName: name, description: "", logoUrl: null, installed: true, ready: true, signInUrl: null, appIds, mcpServer, signInCommand: null });
  const tools = [tool("gmail", ["app_gmail"]), tool("stripe", ["app_stripe"]), tool("mac:stripe", [], "stripe"), tool("mac:paper", [], "paper")];

  test("switches off every app and Mac server the agent wasn't given", () => {
    const agent = { name: "Ops", path: "/p/.zane/agents/ops", job: "", tools: ["gmail", "mac:stripe"] };
    expect(agentConfig(agent, tools, ["app_gmail", "app_stripe", "app_sites"])).toEqual({
      apps: { app_stripe: { enabled: false }, app_sites: { enabled: false } },
      mcp_servers: { paper: { enabled: false } },
    });
  });
});
