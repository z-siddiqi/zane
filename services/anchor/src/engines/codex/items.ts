import { isRecord, list, str, type JsonObject as Json } from "../../../../../shared/json";
import type { Message, Subagent } from "../../../../../shared/api";
import type { TurnSnapshot, TurnStatus } from "../../engine";
import { asyncForm, readAsyncAnswer } from "./questions";

// Codex's items in Zane's terms. Pure functions, so they're easy to test.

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
      return withImages({ id: str(item.clientId) || id, role: "user", text: readAsyncAnswer(text) }, imagesFromInput(content));
    }
    case "agentMessage": {
      const text = stripPlanTags(str(item.text)).trim();
      const question = asyncForm(item);
      return text ? { id, role: "assistant", text, ...(question ? { question } : {}) } : null;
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
      const changes = list(item.changes);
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
    case "dynamicToolCall": {
      const { lines, images } = toolOutput(item.contentItems);
      return withImages({
        id, role: "tool", kind: "mcp", text: [`Tool: ${str(item.tool)}`, ...lines].join("\n"),
        ...(status ? { status } : {}), ...running,
      }, images);
    }
    case "webSearch":
      return { id, role: "tool", kind: "web", text: `Search: ${str(item.query)}` };
    case "imageView":
    case "imageGeneration": {
      if (isRecord(item.failure)) return { id, role: "tool", kind: "warning", text: "Couldn't make the image: usage limit reached" };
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
      const fragments = list(item.fragments);
      return { id, role: "tool", kind: "hook", text: fragments.map((part) => str(part.text)).join("\n") };
    }
    case "functionCallOutput": {
      const name = [str(item.namespace), str(item.name)].filter(Boolean).join(".");
      const { lines, images } = toolOutput(item.output);
      return withImages({ id, role: "tool", kind: "result", text: [name, ...lines].join("\n") }, images);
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

function toolOutput(output: unknown): { lines: string[]; images: string[] } {
  if (typeof output === "string") return { lines: [output], images: [] };
  const lines: string[] = [];
  const images: string[] = [];
  for (const part of list(output)) {
    const image = str(part.image_url ?? part.imageUrl);
    if (/^data:image\/(png|jpeg|gif|webp);base64,/i.test(image)) images.push(image);
    else if (/image$/i.test(str(part.type))) lines.push("Image available in Codex");
    else if (/audio$/i.test(str(part.type))) lines.push("Audio available in Codex");
    else if (part.type === "encrypted_content") lines.push("Encrypted content");
    else if (part.text != null) lines.push(str(part.text));
  }
  return { lines, images };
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
  const items = list(turn.items);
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

// Helpers

/** What a person would have typed: no `zsh -lc '…'` wrapper, no leading `cd dir &&`. */
export function unwrapShell(command: string): string {
  const wrapped = command.match(/^(?:\/\S*\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/);
  const inner = wrapped ? wrapped[2] : command;
  return inner.replace(/^cd\s+\S+\s*&&\s*/, "").trim();
}

function itemStatus(value: unknown): Message["status"] | undefined {
  switch (value) {
    case "inProgress": return "running";
    case "completed": return "done";
    case "failed":
    case "interrupted": return "failed";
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
  return value == null || value === "" ? "" : JSON.stringify(value, null, 2);
}
