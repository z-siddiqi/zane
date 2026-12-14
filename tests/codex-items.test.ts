import { expect, test } from "bun:test";

import { toolsOff } from "../services/anchor/src/engines/codex";
import { answerResult, messageFromItem } from "../services/anchor/src/engines/codex/items";
import { chatBlocks } from "../src/lib/labels";

test("tool screenshots stay visible when the tool output is folded", () => {
  const tool = messageFromItem({
    id: "m", type: "mcpToolCall", tool: "take_screenshot", status: "completed",
    result: { content: [{ type: "text", text: "done" }, { type: "image", data: "QUJD", mimeType: "image/jpeg" }] },
  });
  if (!tool) throw new Error("Missing screenshot");
  expect(tool.text).not.toContain("QUJD");
  expect(chatBlocks([tool])).toMatchObject([
    { kind: "steps", steps: [{ body: expect.stringContaining("done") }] },
    { kind: "message", message: { images: ["data:image/jpeg;base64,QUJD"] } },
  ]);
});

test("Codex receives the selected approval scope, cancellation or answer", () => {
  const command = "item/commandExecution/requestApproval";
  expect(answerResult(command, {}, { decision: "allowAlways" })).toEqual({ decision: "acceptForSession" });
  expect(answerResult(command, {}, { decision: "stop" })).toEqual({ decision: "cancel" });
  const permissions = { network: { enabled: true } };
  expect(answerResult("item/permissions/requestApproval", { permissions }, { decision: "allow" }))
    .toEqual({ permissions, scope: "turn" });
  expect(answerResult("item/tool/requestUserInput", {}, { answers: { q: ["yes"] } }))
    .toEqual({ answers: { q: { answers: ["yes"] } } });
});

test("an agent's task gets only its tools", () => {
  const tool = (name: string, appIds: string[], mcpServer: string | null = null) =>
    ({ name, displayName: name, description: "", logoUrl: null, installed: true, ready: true, signInUrl: null, appIds, mcpServer, signInCommand: null });
  const tools = [tool("gmail", ["app_gmail"]), tool("stripe", ["app_stripe"]), tool("mac:stripe", [], "stripe"), tool("mac:paper", [], "paper")];
  expect(toolsOff(["gmail", "mac:stripe"], { tools, appIds: ["app_gmail", "app_stripe", "app_sites"] })).toEqual({
    apps: { app_stripe: { enabled: false }, app_sites: { enabled: false } },
    mcp_servers: { paper: { enabled: false }, stripe: { enabled: true } },
  });
});
