import { describe, expect, test } from "bun:test";
import { agentName, heatLevels, homeSections, requestSummary, weeklyLimit } from "../src/lib/home";
import type { Message, ThreadInfo } from "../src/lib/types";

const NOW = new Date(2026, 11, 5, 15, 0).getTime();
const secs = (ms: number) => Math.floor(ms / 1000);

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

  test("puts each thread in one section", () => {
    const sections = homeSections(
      [
        thread("a", { status: { type: "active", activeFlags: [] } }),
        thread("b", { status: { type: "active", activeFlags: ["waitingOnUserInput"] } }),
        thread("c", { status: { type: "active", activeFlags: [] } }),
        thread("d", { status: { type: "idle" }, updatedAt: secs(NOW - 60_000) }),
        thread("e", { status: { type: "idle" }, updatedAt: secs(NOW - 2 * 86_400_000) }),
      ],
      [request],
      NOW,
    );
    expect(sections.waiting.map((row) => [row.thread.id, row.request?.id ?? null])).toEqual([["a", "r1"], ["b", null]]);
    expect(sections.running.map((t) => t.id)).toEqual(["c"]);
    expect(sections.doneToday.map((t) => t.id)).toEqual(["d"]);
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
