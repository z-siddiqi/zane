import { expect, test } from "bun:test";

import { DEFAULT_OPTIONS } from "../shared/api";
import { replyOptions } from "../src/lib/runtime-controls";
import { findTrigger, insertFile } from "../src/lib/composer";

test("suggest skills at the start and replace only the file query at the cursor", () => {
  expect(findTrigger("/rev", 4)).toEqual({ kind: "skill", query: "rev" });
  expect(findTrigger("x /rev", 6)).toBeNull();
  expect(findTrigger("fix @ap then test", 7)).toEqual({ kind: "file", query: "ap" });
  expect(insertFile("fix @ap", 7, "src/app.ts").trim()).toBe("fix @src/app.ts");
});

test("replies preserve inherited options until a model switch requires a reset", () => {
  const base = {
    ...DEFAULT_OPTIONS, model: "old", reasoningEffort: "high", serviceTier: "priority",
    personality: "friendly", sandbox: "read-only",
  } as const;
  const model = {
    value: "old", label: "Old", supportedReasoningEfforts: ["medium"], serviceTiers: [],
    supportsPersonality: false, isDefault: false,
  };
  const models = [model, { ...model, value: "new", label: "New" }];

  expect(replyOptions(base, {}, models)).toEqual({});
  expect(replyOptions(base, { mode: "plan" }, models)).toEqual({ mode: "plan" });
  expect(replyOptions(base, { model: "new" }, models)).toEqual({
    model: "new", reasoningEffort: "medium", serviceTier: "default", personality: "default",
  });
});
