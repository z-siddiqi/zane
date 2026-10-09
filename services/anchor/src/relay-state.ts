import type { JsonObject } from "./types";
import { asRecord, extractThreadId } from "./utils";

export interface RelayItemSnapshot {
  itemId: string;
  kind?: "reasoning" | "command" | "file" | "mcp" | "plan";
  role: "user" | "assistant" | "tool";
  /** Text streamed so far, on top of `item`. */
  text: string;
  /** The `item/started` payload. */
  item?: JsonObject;
}

export interface RelayThreadSnapshot {
  method: "zane/thread/replay";
  params: {
    threadId: string;
    turnId: string;
    items: RelayItemSnapshot[];
  };
}

const snapshots = new Map<string, RelayThreadSnapshot>();

export function recordRelayMessage(message: JsonObject): void {
  const method = typeof message.method === "string" ? message.method : null;
  const params = asRecord(message.params);
  const threadId = extractThreadId(message);
  if (!method || !params || !threadId) return;

  if (method === "turn/started") {
    const turn = asRecord(params.turn);
    if (typeof turn?.id !== "string") return;
    snapshots.set(threadId, {
      method: "zane/thread/replay",
      params: { threadId, turnId: turn.id, items: [] },
    });
    return;
  }
  if (method === "turn/completed") {
    snapshots.delete(threadId);
    return;
  }

  // `thread/turns/list` returns every finished item with its real id; it only lacks the
  // items still streaming. This relay holds exactly those, so a joining client can catch up.
  const snapshot = snapshots.get(threadId);
  if (!snapshot) return;
  if (method === "item/started" || method === "item/completed") {
    const item = asRecord(params.item);
    const itemId = stringValue(item?.id);
    if (!item || !itemId) return;
    const items = snapshot.params.items.filter((entry) => entry.itemId !== itemId);
    if (method === "item/started") {
      const shape = shapeForItem(item);
      if (shape) items.push({ itemId, ...shape, text: "", item });
    }
    snapshot.params.items = items;
    return;
  }

  const delta = deltaForMethod(method, params);
  if (!delta) return;
  const itemId = stringValue(params.itemId) || stringValue(params.item_id);
  if (!itemId) return;
  const existing = snapshot.params.items.find((item) => item.itemId === itemId);
  if (existing) {
    existing.text += delta.text;
  } else {
    snapshot.params.items.push({ itemId, role: delta.role, kind: delta.kind, text: delta.text });
  }
}

export function relaySnapshot(threadId: string): RelayThreadSnapshot | null {
  const snapshot = snapshots.get(threadId);
  return snapshot ? structuredClone(snapshot) : null;
}

export function clearRelaySnapshots(): void {
  snapshots.clear();
}

function deltaForMethod(
  method: string,
  params: JsonObject,
): Omit<RelayItemSnapshot, "itemId"> | null {
  if (method === "item/agentMessage/delta") {
    return { role: "assistant", text: stringValue(params.delta) };
  }
  if (method === "item/reasoning/summaryTextDelta") {
    return { role: "assistant", kind: "reasoning", text: stringValue(params.delta) };
  }
  if (method === "item/reasoning/summaryPartAdded") {
    const index = typeof params.summaryIndex === "number" ? params.summaryIndex : 0;
    return index > 0 ? { role: "assistant", kind: "reasoning", text: "\n\n" } : null;
  }
  if (method === "item/commandExecution/outputDelta") {
    return { role: "tool", kind: "command", text: stringValue(params.delta) };
  }
  if (method === "item/fileChange/outputDelta") {
    return { role: "tool", kind: "file", text: stringValue(params.delta) };
  }
  if (method === "item/mcpToolCall/progress") {
    return { role: "tool", kind: "mcp", text: `${stringValue(params.message)}\n` };
  }
  if (method === "item/plan/delta") {
    return { role: "tool", kind: "plan", text: stringValue(params.delta) };
  }
  return null;
}

function shapeForItem(item: JsonObject): Pick<RelayItemSnapshot, "role" | "kind"> | null {
  switch (item.type) {
    case "agentMessage": return { role: "assistant" };
    case "reasoning": return { role: "assistant", kind: "reasoning" };
    case "commandExecution": return { role: "tool", kind: "command" };
    case "fileChange": return { role: "tool", kind: "file" };
    case "mcpToolCall": return { role: "tool", kind: "mcp" };
    case "plan": return { role: "tool", kind: "plan" };
    default: return null;
  }
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}
