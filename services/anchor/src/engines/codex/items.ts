import type { Answer, Message, Request } from "../../../../../shared/api";
import type { TurnSnapshot, TurnStatus } from "../../engine";

// Codex's items, requests and answers in Zane's terms. Pure functions, so they're easy to test.

type Json = Record<string, unknown>;

export function messageFromItem(item: Json): Message | null {
  const id = str(item.id);
  if (!id) return null;
  const status = itemStatus(item.status);
  const running = status === "running" ? { streaming: true } : {};

  switch (item.type) {
    case "userMessage": {
      const content = Array.isArray(item.content) ? item.content : [];
      const text = content.map((part) => isJson(part) && part.type === "text" ? str(part.text) : "").join("");
      // The phone's own id, so Codex's copy replaces the "sending" bubble in place.
      return withImages({ id: str(item.clientId) || id, role: "user", text }, imagesFromInput(content));
    }
    case "agentMessage": {
      const text = stripPlanTags(str(item.text)).trim();
      return text ? { id, role: "assistant", text } : null;
    }
    case "reasoning": {
      // Summaries are what streams, joined the way summaryPartAdded separates them.
      const summary = Array.isArray(item.summary) ? item.summary.map(String).join("\n\n") : "";
      const content = Array.isArray(item.content) ? item.content.map(String).join("") : "";
      const text = (summary || content).trim();
      return text ? { id, role: "assistant", kind: "reasoning", text } : null;
    }
    case "commandExecution": {
      const command = unwrapShell(str(item.command));
      const output = str(item.aggregatedOutput);
      return {
        id, role: "tool", kind: "command", text: command ? `$ ${command}\n${output}` : output,
        ...(status ? { status } : {}),
        ...(typeof item.exitCode === "number" ? { exitCode: item.exitCode } : {}),
        ...running,
      };
    }
    case "fileChange": {
      const changes = Array.isArray(item.changes) ? item.changes.filter(isJson) : [];
      const text = changes.map((change) => `${str(change.path)}\n${str(change.diff)}`).join("\n\n");
      return { id, role: "tool", kind: "file", text, ...(status ? { status } : {}), ...running };
    }
    case "mcpToolCall": {
      const result = isJson(item.result) ? item.result : null;
      const content = Array.isArray(result?.content) ? result.content : [];
      const isImage = (part: unknown): part is Json => isJson(part) && part.type === "image" && typeof part.data === "string";
      const images = content.filter(isImage).map((part) => `data:${str(part.mimeType) || "image/png"};base64,${part.data}`);
      const shown = images.length ? { ...result, content: content.filter((part) => !isImage(part)) } : item.result;
      return withImages({
        id, role: "tool", kind: "mcp", text: `Tool: ${str(item.tool)}\n${json(item.error ?? shown)}`,
        ...(status ? { status } : {}), ...running,
      }, images);
    }
    case "dynamicToolCall":
      return { id, role: "tool", kind: "mcp", text: `Tool: ${str(item.tool)}\n${json(item.contentItems)}` };
    case "webSearch":
      return { id, role: "tool", kind: "web", text: `Search: ${str(item.query)}` };
    case "imageView":
    case "imageGeneration": {
      const path = str(item.path ?? item.savedPath);
      return path ? { id, role: "assistant", kind: "image", text: "", images: [path] } : null;
    }
    case "enteredReviewMode":
      return { id, role: "tool", kind: "review", text: str(item.review) ? `Review started: ${str(item.review)}` : "Review started." };
    case "exitedReviewMode":
      return { id, role: "tool", kind: "review", text: str(item.review) || "Review complete." };
    case "plan": {
      const text = stripPlanTags(str(item.text)).trim();
      return text ? { id, role: "tool", kind: "plan", text } : null;
    }
    case "collabAgentToolCall": {
      const receivers = Array.isArray(item.receiverThreadIds) ? item.receiverThreadIds.map(String) : [];
      const lines = [`${str(item.tool) || "agent"}: ${receivers.join(", ") || "—"}`];
      if (str(item.prompt)) lines.push(str(item.prompt));
      lines.push(`Status: ${str(item.status) || "completed"}`);
      return { id, role: "tool", kind: "collab", text: lines.join("\n") };
    }
    case "contextCompaction":
      return { id, role: "tool", kind: "compaction", text: "Context compacted" };
    default:
      return null;
  }
}

/** Photos in a message's input: `localImage` paths and `image` URLs. */
export function imagesFromInput(content: unknown[]): string[] {
  return content
    .map((part) => !isJson(part) ? "" : part.type === "localImage" ? str(part.path) : part.type === "image" ? str(part.url) : "")
    .filter(Boolean);
}

/** A page of `thread/turns/list`, oldest first, with a note on turns that failed or were stopped. */
export function turnFromSnapshot(turn: Json): TurnSnapshot | null {
  const id = str(turn.id);
  if (!id) return null;
  const status = turnStatus(turn.status) ?? "completed";
  const messages = (Array.isArray(turn.items) ? turn.items : []).filter(isJson).flatMap((item) => messageFromItem(item) ?? []);
  const outcome = turnOutcome(id, status, turn.error);
  return { id, status, startedAt: typeof turn.startedAt === "number" ? turn.startedAt * 1000 : null, messages: outcome ? [...messages, outcome] : messages };
}

/** A note for a turn that didn't finish normally. Shares its id with the `error` notification. */
export function turnOutcome(turnId: string, status: TurnStatus, error: unknown): Message | null {
  const message = isJson(error) ? str(error.message) : "";
  if (message) return errorNotice(turnId, message);
  return status === "interrupted" ? { id: `interrupted-${turnId}`, role: "tool", kind: "warning", text: "Interrupted" } : null;
}

export function errorNotice(turnId: string, text: string): Message {
  return { id: `error-${turnId}`, role: "tool", kind: "error", text };
}

export function turnStatus(value: unknown): TurnStatus | null {
  switch (str(value).toLowerCase()) {
    case "inprogress": return "running";
    case "completed": return "completed";
    case "interrupted": return "interrupted";
    case "failed": return "failed";
    default: return null;
  }
}

// Requests

/** A Codex request the user must answer, or null if it isn't one. */
export function requestFrom(method: string, rpcId: string | number, params: Json): Request | null {
  const id = `request-${str(params.approvalId) || str(params.itemId) || str(params.callId) || String(rpcId)}`;
  const messageId = str(params.itemId) || undefined;
  if (method === "item/tool/requestUserInput") {
    return { id, messageId, questions: Array.isArray(params.questions) ? params.questions as Request["questions"] : [] };
  }
  const type = approvalType(method);
  if (!type) return null;
  const nested = isJson(params.request) ? params.request : null;
  return {
    id,
    messageId,
    approval: {
      type,
      description: str(params.reason) || str(nested?.message) || DESCRIPTIONS[type],
      command: commandText(params.command),
      cwd: str(params.cwd) || undefined,
      grantRoot: str(params.grantRoot) || undefined,
      toolName: str(params.serverName) || undefined,
    },
  };
}

function approvalType(method: string): NonNullable<Request["approval"]>["type"] | null {
  if (method === "mcpServer/elicitation/request") return "elicitation";
  if (!method.endsWith("/requestApproval")) return null;
  if (method.includes("fileChange")) return "file";
  if (method.includes("commandExecution")) return "command";
  if (method.includes("permissions")) return "permissions";
  if (method.includes("mcpToolCall")) return "mcp";
  return "other";
}

const DESCRIPTIONS = {
  file: "File change requires approval",
  command: "Command execution requires approval",
  permissions: "Additional permissions required",
  mcp: "MCP tool call requires approval",
  elicitation: "MCP server requires input",
  other: "Action requires approval",
};

/** What a person would have typed, not Codex's `zsh -lc '…'` wrapper. */
function commandText(command: unknown): string | undefined {
  if (Array.isArray(command)) {
    return (command.length === 3 && /-l?c$/.test(String(command[1])) ? String(command[2]) : command.map(String).join(" ")) || undefined;
  }
  return unwrapShell(str(command)) || undefined;
}

/** What a person would have typed: no `zsh -lc '…'` wrapper, no leading `cd dir &&`. */
export function unwrapShell(command: string): string {
  const wrapped = command.match(/^(?:\/\S*\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/);
  const inner = wrapped ? wrapped[2] : command;
  return inner.replace(/^cd\s+\S+\s*&&\s*/, "").trim();
}

/** The reply Codex expects for `answer` to a request made with `method`. */
export function answerResult(method: string, params: Json, answer: Answer): Json {
  if ("answers" in answer) {
    return { answers: Object.fromEntries(Object.entries(answer.answers).map(([id, answers]) => [id, { answers }])) };
  }
  const allow = answer.decision === "allow" || answer.decision === "allowAlways";
  const always = answer.decision === "allowAlways";
  if (method === "item/permissions/requestApproval") {
    const requested = isJson(params.permissions) ? params.permissions : {};
    const granted = allow ? { ...(isJson(requested.network) ? { network: requested.network } : {}), ...(isJson(requested.fileSystem) ? { fileSystem: requested.fileSystem } : {}) } : {};
    return { permissions: granted, scope: always ? "session" : "turn" };
  }
  if (method === "mcpServer/elicitation/request") {
    return { action: allow ? "accept" : answer.decision === "stop" ? "cancel" : "decline", content: allow ? {} : null, _meta: null };
  }
  return { decision: allow ? (always ? "acceptForSession" : "accept") : answer.decision === "stop" ? "cancel" : "decline" };
}

// Helpers

function itemStatus(value: unknown): Message["status"] | undefined {
  switch (value) {
    case "inProgress": return "running";
    case "completed": return "done";
    case "failed": return "failed";
    case "declined": return "declined";
    default: return undefined;
  }
}

function withImages(message: Message, images: string[]): Message {
  return images.length ? { ...message, images } : message;
}

function stripPlanTags(text: string): string {
  return text.replace(/<\/?proposed_plan>/g, "");
}

function json(value: unknown): string {
  if (value == null || value === "") return "";
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function str(value: unknown): string {
  return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

export function isJson(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
