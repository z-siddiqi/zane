import { describe, expect, test } from "bun:test";
import { chatBlocks, diffStats, latestThought, stepOf, traceOf, unwrapShell } from "../src/lib/labels";
import type { Message } from "../src/lib/types";

const msg = (id: string, extra: Partial<Message>): Message => ({ id, threadId: "t", role: "tool", text: "", ...extra });

describe("unwrapShell", () => {
  test("strips the shell wrapper and a leading cd", () => {
    expect(unwrapShell(`/bin/zsh -lc 'cd /repo && rg "forecast"'`)).toBe(`rg "forecast"`);
    expect(unwrapShell(`bash -c "go test ./..."`)).toBe("go test ./...");
    expect(unwrapShell("ls -la")).toBe("ls -la");
  });
});

describe("stepOf", () => {
  test("labels commands by rule", () => {
    const title = (command: string) => stepOf(msg("c", { kind: "command", text: `$ ${command}\nout` })).title;
    expect(title(`rg "forecast"`)).toBe("Searched the code");
    expect(title("go test ./... -race")).toBe("Ran the tests");
    expect(title("sed -n 1,80p src/app.ts")).toBe("Read app.ts");
    expect(title("git status --short")).toBe("Checked git");
    expect(title("bun add marked")).toBe("Installed packages");
    expect(title("make")).toBe("Ran make");
  });

  test("keeps the raw command and output", () => {
    const step = stepOf(msg("c", { kind: "command", text: "$ bash -lc 'ls'\na\nb", metadata: { exitCode: 0 } }));
    expect(step).toMatchObject({ detail: "ls", body: "a\nb", state: "done" });
  });

  test("reads state from status and exit code", () => {
    expect(stepOf(msg("c", { kind: "command", text: "$ x", streaming: true })).state).toBe("running");
    expect(stepOf(msg("c", { kind: "command", text: "$ x", metadata: { exitCode: 1 } })).state).toBe("failed");
    expect(stepOf(msg("c", { kind: "command", text: "$ x", awaitingApproval: true })).state).toBe("waiting");
  });

  test("summarises file changes", () => {
    const step = stepOf(msg("f", { kind: "file", text: "cmd/api/routes.go\n@@ -1 +1,2 @@\n-old\n+new\n+more" }));
    expect(step).toMatchObject({ title: "Edited routes.go", detail: "cmd/api/routes.go", added: 2, removed: 1 });
    const two = stepOf(msg("f", { kind: "file", text: "a.go\n+x\n\nb.go\n+y" }));
    expect(two.title).toBe("Edited 2 files");
  });
});

describe("diffStats", () => {
  test("counts files and lines, not headers", () => {
    const diff = "--- a/x\n+++ b/x\n@@\n-a\n+b\n+c\n--- a/y\n+++ b/y\n+d";
    expect(diffStats(diff)).toEqual({ files: 2, added: 3, removed: 1 });
  });
});

describe("chatBlocks", () => {
  test("folds runs of steps and hides reasoning", () => {
    const blocks = chatBlocks([
      msg("u", { role: "user", text: "hi" }),
      msg("r", { role: "assistant", kind: "reasoning", text: "thinking" }),
      msg("c1", { kind: "command", text: "$ ls" }),
      msg("c2", { kind: "file", text: "a.go\n+x" }),
      msg("a", { role: "assistant", text: "done" }),
      msg("c3", { kind: "web", text: "Search: svelte" }),
    ]);
    expect(blocks.map((b) => (b.kind === "steps" ? b.steps.map((s) => s.id) : b.message.id))).toEqual([
      "u", ["c1", "c2"], "a", ["c3"],
    ]);
  });
});

describe("latestThought", () => {
  test("uses the newest reasoning headline", () => {
    expect(latestThought([
      msg("r1", { kind: "reasoning", text: "**Old**" }),
      msg("r2", { kind: "reasoning", text: "\n**Reading CI build logs**\n\nmore" }),
    ])).toBe("Reading CI build logs");
    expect(latestThought([])).toBeNull();
  });
});

describe("traceOf", () => {
  test("covers the current turn only", () => {
    const trace = traceOf([
      msg("old", { kind: "command", text: "$ ls" }),
      msg("u", { role: "user", text: "go" }),
      msg("c1", { kind: "command", text: "$ rg x" }),
      msg("f1", { kind: "file", text: "a.go\n+x" }),
      msg("d", { kind: "diff", text: "+++ b/a.go\n+x" }),
      msg("c2", { kind: "command", text: "$ go test ./...", streaming: true }),
    ]);
    expect(trace.running?.id).toBe("c2");
    expect(trace.earlier.map((s) => s.id)).toEqual(["f1", "c1"]);
    expect(trace.changes?.diff).toBe("+++ b/a.go\n+x");
  });

  test("falls back to file edits when there's no live diff", () => {
    const trace = traceOf([
      msg("u", { role: "user", text: "go" }),
      msg("f1", { kind: "file", text: "a.go\n-x\n+y" }),
      msg("f2", { kind: "file", text: "b.go\n+z\n\na.go\n+w" }),
    ]);
    expect(trace.changes?.stats).toEqual({ files: 2, added: 3, removed: 1 });
  });

  test("is empty before any steps", () => {
    expect(traceOf([msg("u", { role: "user", text: "hi" })])).toEqual({ running: null, earlier: [], changes: null });
  });
});
