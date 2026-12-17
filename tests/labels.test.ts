import { expect, test } from "bun:test";

import { chatBlocks, deviceLabel, diffStats, durationLabel, latestThought } from "../src/lib/labels";
import type { Message } from "../src/lib/types";

test("Chat groups steps into lines, shows subagents as bubbles and folds finished turns", () => {
  const messages: Message[] = [
    { id: "u", role: "user", text: "Add rate limiting" },
    { id: "r", role: "assistant", kind: "reasoning", text: "**Reading logs**\nDetails" },
    { id: "intro", role: "assistant", text: "I'll add a token bucket." },
    { id: "r1", role: "tool", kind: "command", text: "$ cat src/a.go" },
    { id: "r2", role: "tool", kind: "command", text: "$ cat src/b.go" },
    { id: "s", role: "tool", kind: "command", text: "$ rg limit" },
    { id: "e1", role: "tool", kind: "file", text: "a.go\n-old\n+new" },
    { id: "e2", role: "tool", kind: "file", text: "b.go\n+one\n+two" },
    { id: "steer", role: "user", text: "Log it too" },
    { id: "t", role: "tool", kind: "command", text: "$ bun test\nFAIL limiter\nexpected 429", exitCode: 1 },
    { id: "z", role: "tool", kind: "sleep", text: "30s" },
    { id: "spawn", role: "tool", kind: "agentActivity", text: "", agents: [{ id: "sub", name: "reviewer", state: "running" }] },
    { id: "reply", role: "assistant", text: "Done." },
    { id: "worked-1", role: "tool", kind: "worked", text: "", durationMs: 108_000 },
    { id: "u2", role: "user", text: "Ship it" },
    { id: "heard", role: "tool", kind: "collab", text: "", agents: [{ id: "sub", state: "done", answer: "Looks good" }] },
    { id: "p", role: "tool", kind: "file", text: "c.go\n+x", streaming: true },
  ];
  expect(latestThought(messages)).toBe("Reading logs");
  // Steering mid-turn stays in view without splitting the fold; the subagent also shows in the turn its answer came in.
  const [user, intro, worked, steer, reply, , agent, running] = chatBlocks(messages, new Set(["p"]));
  expect([user, intro, steer, reply]).toMatchObject([{ message: { id: "u" } }, { message: { id: "intro" } }, { message: { id: "steer" } }, { message: { id: "reply" } }]);
  expect(worked).toMatchObject({ kind: "worked", durationMs: 108_000, files: 2, added: 3, removed: 1 });
  if (worked.kind !== "worked") throw new Error("Missing fold");
  expect(worked.blocks).toMatchObject([
    { kind: "steps", steps: [
      { title: "Looked around", rest: "Read a.go and b.go, searched the code", state: "done" },
      { title: "Changed 2 files", added: 3, removed: 1 },
    ] },
    { kind: "steps", steps: [{ title: "Ran the tests", state: "failed", output: "FAIL limiter\nexpected 429", rest: "Waited 30s" }] },
    { kind: "agent", agent: { name: "reviewer", state: "done" } },
  ]);
  expect(agent).toMatchObject({ kind: "agent", agent: { name: "reviewer", state: "done", answer: "Looks good" } });
  expect(running).toMatchObject({ kind: "steps", steps: [{ title: "Edited c.go", state: "waiting" }] });
  expect(durationLabel(108_000)).toBe("1m 48s");
});

test("browsers are named by what they are, not everything they claim to be", () => {
  expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1")).toBe("Safari on iPhone");
  expect(deviceLabel("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0")).toBe("Edge on Mac");
  expect(deviceLabel("")).toBe("Unknown browser");
});

test("diff totals exclude file headers", () => {
  const diff = "--- a/x\n+++ b/x\n@@\n-a\n+b\n+c\n--- a/y\n+++ b/y\n+d";
  expect(diffStats(diff)).toEqual({ files: 2, added: 3, removed: 1 });
});
