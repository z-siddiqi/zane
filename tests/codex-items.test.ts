import { describe, expect, test } from "bun:test";
import { toolsOff } from "../services/anchor/src/engines/codex";
import { answerResult, messageFromItem, requestFrom } from "../services/anchor/src/engines/codex/items";

describe("codex items", () => {
  test("a user's photos come from its input, under the phone's own id", () => {
    const message = messageFromItem({
      id: "u1",
      clientId: "sent-1",
      type: "userMessage",
      content: [
        { type: "text", text: "What's this?" },
        { type: "localImage", path: "/Users/me/.local/share/zane/uploads/a.jpg" },
        { type: "image", url: "data:image/png;base64,AAAA" },
      ],
    });
    expect(message).toEqual({
      id: "sent-1",
      role: "user",
      text: "What's this?",
      images: ["/Users/me/.local/share/zane/uploads/a.jpg", "data:image/png;base64,AAAA"],
    });
  });

  test("opened and generated images show as images", () => {
    expect(messageFromItem({ id: "v", type: "imageView", path: "shot.png" })?.images).toEqual(["shot.png"]);
    expect(messageFromItem({ id: "g", type: "imageGeneration", savedPath: "/g/1.png" })?.images).toEqual(["/g/1.png"]);
    expect(messageFromItem({ id: "p", type: "imageGeneration", status: "inProgress" })).toBeNull();
  });

  test("a tool's screenshot leaves its text", () => {
    const tool = messageFromItem({
      id: "m",
      type: "mcpToolCall",
      tool: "take_screenshot",
      status: "completed",
      result: { content: [{ type: "text", text: "done" }, { type: "image", data: "QUJD", mimeType: "image/jpeg" }] },
    });
    expect(tool?.images).toEqual(["data:image/jpeg;base64,QUJD"]);
    expect(tool?.text).not.toContain("QUJD");
    expect(tool?.status).toBe("done");
  });

  test("commands read as typed", () => {
    expect(messageFromItem({ id: "c", type: "commandExecution", command: "/bin/zsh -lc 'cd /w && ls -la'", status: "inProgress" }))
      .toEqual({ id: "c", role: "tool", kind: "command", text: "$ ls -la\n", status: "running", streaming: true });
  });

  test("approvals and their answers", () => {
    const params = { threadId: "t", turnId: "turn", itemId: "c", command: ["/bin/zsh", "-lc", "rm x"], cwd: "/w" };
    expect(requestFrom("item/commandExecution/requestApproval", 7, params)).toEqual({
      id: "request-c",
      messageId: "c",
      approval: { type: "command", description: "Command execution requires approval", command: "rm x", cwd: "/w", grantRoot: undefined, toolName: undefined },
    });
    expect(requestFrom("item/started", 7, params)).toBeNull();
    expect(answerResult("item/commandExecution/requestApproval", params, { decision: "allowAlways" })).toEqual({ decision: "acceptForSession" });
    expect(answerResult("item/commandExecution/requestApproval", params, { decision: "stop" })).toEqual({ decision: "cancel" });
    expect(answerResult("item/permissions/requestApproval", { permissions: { network: { enabled: true } } }, { decision: "allow" }))
      .toEqual({ permissions: { network: { enabled: true } }, scope: "turn" });
    expect(answerResult("item/tool/requestUserInput", {}, { answers: { q: ["yes"] } })).toEqual({ answers: { q: { answers: ["yes"] } } });
  });

  test("an agent's task gets only its tools", () => {
    const tool = (name: string, appIds: string[], mcpServer: string | null = null) =>
      ({ name, displayName: name, description: "", logoUrl: null, installed: true, ready: true, signInUrl: null, appIds, mcpServer, signInCommand: null });
    const tools = [tool("gmail", ["app_gmail"]), tool("stripe", ["app_stripe"]), tool("mac:stripe", [], "stripe"), tool("mac:paper", [], "paper")];
    expect(toolsOff(["gmail", "mac:stripe"], { tools, appIds: ["app_gmail", "app_stripe", "app_sites"] })).toEqual({
      apps: { app_stripe: { enabled: false }, app_sites: { enabled: false } },
      mcp_servers: { paper: { enabled: false } },
    });
  });
});
