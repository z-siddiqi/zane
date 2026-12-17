import { expect, test } from "bun:test";

import { chatBlocks, deviceLabel, diffStats, latestThought } from "../src/lib/labels";
import type { Message } from "../src/lib/types";

test("Chat folds adjacent tools, shows pending approvals and keeps reasoning out of the transcript", () => {
  const messages: Message[] = [
    { id: "u", role: "user", text: "Check the build" },
    { id: "r", role: "assistant", kind: "reasoning", text: "**Reading logs**\nDetails" },
    { id: "c", role: "tool", kind: "command", text: "$ bun test\nfailure", exitCode: 1 },
    { id: "f", role: "tool", kind: "file", text: "app.ts\n-old\n+new", streaming: true },
    { id: "a", role: "assistant", text: "Review this fix" },
  ];
  expect(latestThought(messages)).toBe("Reading logs");
  expect(chatBlocks(messages, new Set(["f"]))).toMatchObject([
    { kind: "message", message: { id: "u" } },
    { kind: "steps", steps: [
      { state: "failed", detail: "bun test", body: "failure" },
      { state: "waiting", detail: "app.ts", added: 1, removed: 1 },
    ] },
    { kind: "message", message: { id: "a" } },
  ]);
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
