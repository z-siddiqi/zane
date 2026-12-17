import { isRecord, type JsonObject as Json } from "../../../../../shared/json";
import type { Answer, Message, Request, Subagent } from "../../../../../shared/api";
import type { TurnSnapshot, TurnStatus } from "../../engine";
import { toolInput, toolResponse } from "./elicitation";

// Codex's items, requests and answers in Zane's terms. Pure functions, so they're easy to test.

/** Codex's words for how a subagent is doing, from its activity and its agents' states. */
const AGENT_STATES: Record<string, Subagent["state"]> = {
  started: "running", interacted: "running", pendingInit: "running", running: "running",
  completed: "done", shutdown: "done",
  interrupted: "failed", errored: "failed", notFound: "failed",
};

export function messageFromItem(item: Json): Message | null {
  const id = str(item.id);
  if (!id) return null;
  const status = itemStatus(item.status);
  const running = status === "running" ? { streaming: true } : {};

  switch (item.type) {
    case "userMessage": {
      const content = Array.isArray(item.content) ? item.content : [];
      const text = content.map((part) => isRecord(part) && part.type === "text" ? str(part.text) : "").join("");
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
      const changes = Array.isArray(item.changes) ? item.changes.filter(isRecord) : [];
      const text = changes.map((change) => `${str(change.path)}\n${str(change.diff)}`).join("\n\n");
      return { id, role: "tool", kind: "file", text, ...(status ? { status } : {}), ...running };
    }
    case "mcpToolCall": {
      const result = isRecord(item.result) ? item.result : null;
      const content = Array.isArray(result?.content) ? result.content : [];
      const isImage = (part: unknown): part is Json => isRecord(part) && part.type === "image" && typeof part.data === "string";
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
    case "hookPrompt": {
      const fragments = Array.isArray(item.fragments) ? item.fragments.filter(isRecord) : [];
      return { id, role: "tool", kind: "hook", text: fragments.map((part) => str(part.text)).join("\n") };
    }
    case "functionCallOutput": {
      const name = [str(item.namespace), str(item.name)].filter(Boolean).join(".");
      const images: string[] = [];
      const lines = [name];
      if (typeof item.output === "string") lines.push(item.output);
      const parts = Array.isArray(item.output) ? item.output.filter(isRecord) : [];
      for (const part of parts) {
        switch (part.type) {
          case "input_text":
            lines.push(str(part.text));
            break;
          case "input_image": {
            const url = str(part.image_url);
            if (/^data:image\/(png|jpeg|gif|webp);base64,/i.test(url)) images.push(url);
            else lines.push("Image available in Codex");
            break;
          }
          case "input_audio":
            lines.push("Audio available in Codex");
            break;
          case "encrypted_content":
            lines.push("Encrypted content");
            break;
        }
      }
      return withImages({ id, role: "tool", kind: "result", text: lines.join("\n") }, images);
    }
    case "subAgentActivity": {
      const agent = str(item.agentPath) || str(item.agentThreadId);
      const activity = item.kind === "interacted" ? "received input" : str(item.kind);
      const details = [agent, str(item.model), str(item.reasoningEffort)].filter(Boolean).join(" · ");
      const title = ["Agent", agent.split("/").at(-1), activity].filter(Boolean).join(" ");
      const thread = str(item.agentThreadId);
      const message: Message = { id, role: "tool", kind: "agentActivity", text: `${title}\n${details}` };
      if (!thread) return message; // No task to open, so it stays a step.
      const name = agent.split("/").filter(Boolean).at(-1);
      return { ...message, agents: [{ id: thread, name, model: str(item.model) || undefined, state: AGENT_STATES[str(item.kind)] }] };
    }
    case "sleep": {
      const ms = item.durationMs;
      if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
      const text = ms >= 1000 ? `${ms / 1000}s` : `${ms}ms`;
      return { id, role: "tool", kind: "sleep", text };
    }
    case "collabAgentToolCall": {
      const receivers = Array.isArray(item.receiverThreadIds) ? item.receiverThreadIds.map(String) : [];
      const lines = [`${str(item.tool) || "agent"}: ${receivers.join(", ") || "—"}`];
      if (str(item.prompt)) lines.push(str(item.prompt));
      lines.push(`Status: ${str(item.status) || "completed"}`);
      const states = isRecord(item.agentsStates) ? item.agentsStates : {};
      const agents = receivers.map((receiver): Subagent => {
        const known = isRecord(states[receiver]) ? states[receiver] : {};
        // A failed call leaves its agents failed unless Codex says otherwise.
        const state = AGENT_STATES[str(known.status)] ?? (item.status === "failed" ? "failed" : undefined);
        return { id: receiver, state, answer: str(known.message) || undefined };
      });
      return { id, role: "tool", kind: "collab", text: lines.join("\n"), agents, ...(status ? { status } : {}) };
    }
    case "contextCompaction":
      return { id, role: "tool", kind: "compaction", text: "Context compacted" };
    default:
      return null;
  }
}

/** Photos in a message's input: `localImage` paths and `image` URLs. */
function imagesFromInput(content: unknown[]): string[] {
  return content
    .map((part) => !isRecord(part) ? "" : part.type === "localImage" ? str(part.path) : part.type === "image" ? str(part.url) : "")
    .filter(Boolean);
}

/** A page of `thread/turns/list`, oldest first, with a note on turns that failed or were stopped. */
export function turnFromSnapshot(turn: Json): TurnSnapshot | null {
  const id = str(turn.id);
  if (!id) return null;
  const status = turnStatus(turn.status) ?? "completed";
  const items = Array.isArray(turn.items) ? turn.items.filter(isRecord) : [];
  const messages = items.flatMap((item, index) => {
    const message = messageFromItem(item);
    if (!message) return [];
    if (message.kind === "sleep" && status === "running" && index === items.length - 1 && item.completedAtMs == null) {
      message.streaming = true;
    }
    return message;
  });
  const outcome = turnOutcome(id, status, turn.error, turn.durationMs);
  return { id, status, startedAt: typeof turn.startedAt === "number" ? turn.startedAt * 1000 : null, messages: outcome ? [...messages, outcome] : messages };
}

/** How a turn ended: its error, that it was stopped, or how long a finished one took. */
export function turnOutcome(turnId: string, status: TurnStatus, error: unknown, durationMs: unknown): Message | null {
  const message = isRecord(error) ? str(error.message) : "";
  if (message) return errorNotice(turnId, message);
  if (status === "interrupted") return { id: `interrupted-${turnId}`, role: "tool", kind: "warning", text: "Interrupted" };
  if (status !== "completed") return null;
  return { id: `worked-${turnId}`, role: "tool", kind: "worked", text: "", ...(typeof durationMs === "number" ? { durationMs } : {}) };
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
  if (method === "mcpServer/elicitation/request") {
    return { id, messageId, input: toolInput(params) };
  }
  const type = approvalType(method);
  if (!type) return null;
  const nested = isRecord(params.request) ? params.request : null;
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
function unwrapShell(command: string): string {
  const wrapped = command.match(/^(?:\/\S*\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/);
  const inner = wrapped ? wrapped[2] : command;
  return inner.replace(/^cd\s+\S+\s*&&\s*/, "").trim();
}

/** The reply Codex expects for `answer` to a request made with `method`. */
export function answerResult(method: string, params: Json, answer: Answer): Json {
  if (method === "mcpServer/elicitation/request") return toolResponse(params, answer);
  if ("fields" in answer) throw new Error("This request doesn't take form answers.");
  if ("answers" in answer) {
    return { answers: Object.fromEntries(Object.entries(answer.answers).map(([id, answers]) => [id, { answers }])) };
  }
  const allow = answer.decision === "allow" || answer.decision === "allowAlways";
  const always = answer.decision === "allowAlways";
  if (method === "item/permissions/requestApproval") {
    const requested = isRecord(params.permissions) ? params.permissions : {};
    const granted = allow ? { ...(isRecord(requested.network) ? { network: requested.network } : {}), ...(isRecord(requested.fileSystem) ? { fileSystem: requested.fileSystem } : {}) } : {};
    return { permissions: granted, scope: always ? "session" : "turn" };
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
