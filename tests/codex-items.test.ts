import { expect, test } from "bun:test";

import { toolsOff } from "../services/anchor/src/engines/codex";
import { messageFromItem, turnFromSnapshot } from "../services/anchor/src/engines/codex/items";
import { answerResult, requestFrom } from "../services/anchor/src/engines/codex/requests";
import { chatBlocks } from "../src/lib/labels";

test("tool screenshots stay visible when the tool output is folded", () => {
  const tool = messageFromItem({
    id: "m", type: "mcpToolCall", tool: "take_screenshot", status: "completed",
    result: { content: [{ type: "text", text: "done" }, { type: "image", data: "QUJD", mimeType: "image/jpeg" }] },
  });
  if (!tool) throw new Error("Missing screenshot");
  expect(tool.text).not.toContain("QUJD");
  expect(chatBlocks([tool])).toMatchObject([
    { kind: "steps", steps: [{ detail: expect.stringContaining("done") }] },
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
  expect(answerResult("item/tool/requestUserInput", {}, { fields: { q: ["yes"] } }))
    .toEqual({ answers: { q: { answers: ["yes"] } } });
  const questions = [{ id: "q", header: "Style", question: "Which style?", isOther: true, options: [{ label: "No", description: "Plain" }] }];
  expect(requestFrom("item/tool/requestUserInput", 1, { itemId: "i", questions })?.input).toMatchObject({
    kind: "form", message: "Which style?", fields: [{ name: "q", label: "Style", type: "select", other: true, options: [{ value: "No" }] }],
  });
});

test("approvals say what they open up", () => {
  const network = requestFrom("item/commandExecution/requestApproval", 1, {
    itemId: "i", command: null, networkApprovalContext: { host: "example.com", protocol: "https" },
  });
  expect(network?.approval).toMatchObject({ access: ["Connect to example.com"] });
  const files = requestFrom("item/permissions/requestApproval", 2, {
    itemId: "i", permissions: {
      network: { enabled: true },
      fileSystem: { entries: [
        { path: { type: "path", path: "/w" }, access: "write" },
        { path: { type: "special", value: { kind: "root" } }, access: "read" },
      ] },
    },
  });
  expect(files?.approval?.access).toEqual(["Use the network", "Write to /w", "Read the whole disk"]);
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

test("subagent answers and finished turn durations come through for Chat", () => {
  const heard = messageFromItem({
    id: "w", type: "collabAgentToolCall", tool: "wait", receiverThreadIds: ["sub"],
    agentsStates: { sub: { status: "completed", message: "Looks good" } },
  });
  expect(heard?.agents).toEqual([{ id: "sub", state: "done", answer: "Looks good" }]);
  const turn = turnFromSnapshot({ id: "t", status: "completed", durationMs: 4200, items: [] });
  expect(turn?.messages).toEqual([{ id: "worked-t", role: "tool", kind: "worked", text: "", durationMs: 4200 }]);
});
