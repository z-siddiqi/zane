import type { Message, MessageKind, MessageMetadata, MessageRole, TurnStatus } from "./types";

// Pure state for one thread's transcript. Every item is keyed by its codex id, so live events,
// paginated snapshots and Anchor replays reconcile by plain upsert. Text is never merged: a
// completed item replaces what was streamed, and the longer of two in-flight copies wins.

export interface TranscriptMessage extends Message {
  turnId: string | null;
  /** Client-only annotation (notice, diff, terminal input); never part of a codex snapshot. */
  local?: boolean;
}

export interface TurnState {
  /** Codex turn ids are UUIDv7, so sorting by id is chronological. */
  id: string;
  status: TurnStatus;
  /** Unix seconds. */
  startedAt: number | null;
  items: TranscriptMessage[];
}

export interface ThreadState {
  threadId: string;
  turns: TurnState[];
  /** Pending approvals and user-input requests, in arrival order. */
  requests: TranscriptMessage[];
}

export interface TurnSnapshot {
  id?: string;
  status?: string;
  startedAt?: number | null;
  error?: { message?: string } | null;
  items?: Array<Record<string, unknown>>;
}

export interface ReplayItem {
  itemId: string;
  role: MessageRole;
  kind?: MessageKind;
  /** Text streamed so far, on top of `item`. */
  text: string;
  /** The `item/started` payload, when the relay saw it. */
  item?: Record<string, unknown>;
}

export function createThreadState(threadId: string): ThreadState {
  return { threadId, turns: [], requests: [] };
}

// Queries

export function threadMessages(state: ThreadState): TranscriptMessage[] {
  return markApprovedPlans(state.turns.flatMap((turn) => turn.items));
}

export function activeTurn(state: ThreadState): TurnState | null {
  for (let index = state.turns.length - 1; index >= 0; index -= 1) {
    if (state.turns[index].status === "InProgress") return state.turns[index];
  }
  return null;
}

export function latestTurnStatus(state: ThreadState): TurnStatus | null {
  return activeTurn(state)?.status ?? state.turns.at(-1)?.status ?? null;
}

// Snapshots

/**
 * Reconcile a contiguous page of turns from `thread/turns/list`. Turns older than the page
 * (earlier pages) are kept; turns inside its range that it doesn't contain no longer exist
 * (rolled back) and are dropped. Turns newer than the page are kept, except that when the page
 * is the latest one, finished newer turns are dropped only if they were already complete
 * when the request began. Live work that finishes during the request must survive it.
 */
export function applySnapshot(
  state: ThreadState,
  snapshot: TurnSnapshot[],
  { latest, completedAtRequest }: { latest: boolean; completedAtRequest?: ReadonlySet<string> },
): ThreadState {
  const page = snapshot
    .map((turn) => turnFromSnapshot(state.threadId, turn))
    .filter((turn): turn is TurnState => turn !== null)
    .sort(byId);
  const oldest = page[0]?.id ?? "";
  const newest = page.at(-1)?.id ?? "";
  const local = new Map(state.turns.map((turn) => [turn.id, turn]));
  const completed = completedAtRequest ?? new Set(state.turns
    .filter((turn) => turn.status !== "InProgress").map((turn) => turn.id));
  const turns = [
    ...state.turns.filter((turn) => turn.id < oldest),
    ...page.map((turn) => {
      const existing = local.get(turn.id);
      return existing ? mergeTurn(existing, turn) : turn;
    }),
    ...state.turns.filter((turn) => turn.id > newest
      && (!latest || turn.status === "InProgress" || !completed.has(turn.id))),
  ];
  const retained = new Map(turns.map((turn) => [turn.id, turn]));
  return {
    ...state,
    turns,
    requests: state.requests.filter((request) => {
      if (!request.turnId) return true;
      const turn = retained.get(request.turnId);
      // Unknown turns may be on another page. Only expire confirmed finished or removed turns.
      return turn ? turn.status === "InProgress" : !local.has(request.turnId);
    }),
  };
}

/** Restore items that were mid-stream when we (re)joined, as recorded by Anchor. */
export function applyReplay(state: ThreadState, turnId: string, items: ReplayItem[]): ThreadState {
  let next = ensureTurn(state, turnId);
  for (const entry of items) {
    const base = entry.item ? messageFromItem(state.threadId, turnId, entry.item) : null;
    const message: TranscriptMessage = {
      ...(base ?? makeMessage(entry.itemId, state.threadId, turnId, entry.role, "", entry.kind)),
      text: `${base?.text ?? ""}${entry.text}`,
      streaming: true,
    };
    next = updateTurn(next, turnId, (turn) => {
      const existing = turn.items.find((candidate) => candidate.id === message.id);
      if (!existing) return { ...turn, items: [...turn.items, message] };
      return { ...turn, items: replaceItem(turn.items, preferItem(existing, message)) };
    });
  }
  return next;
}

// Live events

/** Apply a codex notification that changes the transcript; null if `method` doesn't. */
export function applyNotification(
  state: ThreadState,
  method: string,
  params: Record<string, unknown>,
): ThreadState | null {
  const turnId = firstString(params.turnId, params.turn_id, isRecord(params.turn) ? params.turn.id : null);
  const item = isRecord(params.item) ? params.item : null;
  const delta = (role: MessageRole, kind?: MessageKind, text = stringValue(params.delta)) => {
    const itemId = firstString(params.itemId, params.item_id);
    return itemId ? appendDelta(state, { turnId, itemId, delta: text, role, kind }) : state;
  };

  switch (method) {
    case "zane/thread/replay":
      if (!turnId || !Array.isArray(params.items)) return state;
      return applyReplay(state, turnId, params.items.filter(isRecord).flatMap(replayItem));
    case "turn/started":
      return isRecord(params.turn) ? turnStarted(state, params.turn as TurnSnapshot) : state;
    case "turn/completed":
      return turnCompleted(state, isRecord(params.turn) ? params.turn as TurnSnapshot : { id: turnId ?? undefined });
    case "item/started":
      return item ? itemStarted(state, turnId, item) : state;
    case "item/completed":
      return item ? itemCompleted(state, turnId, item) : state;
    case "item/agentMessage/delta":
      return delta("assistant");
    case "item/commandExecution/outputDelta":
      return delta("tool", "command");
    case "item/fileChange/outputDelta":
      return delta("tool", "file");
    case "item/mcpToolCall/progress":
      return delta("tool", "mcp", `${stringValue(params.message)}\n`);
    case "item/plan/delta":
      return delta("tool", "plan");
    case "item/reasoning/summaryTextDelta":
      return delta("assistant", "reasoning");
    case "item/reasoning/summaryPartAdded":
      // Separate summary sections exactly as the completed item joins them.
      return typeof params.summaryIndex === "number" && params.summaryIndex > 0
        ? delta("assistant", "reasoning", "\n\n")
        : state;
    default:
      return null;
  }
}

function replayItem(raw: Record<string, unknown>): ReplayItem[] {
  const itemId = firstString(raw.itemId, raw.item_id);
  const role = raw.role;
  if (!itemId || (role !== "user" && role !== "assistant" && role !== "tool")) return [];
  return [{
    itemId,
    role,
    kind: typeof raw.kind === "string" ? raw.kind as MessageKind : undefined,
    text: stringValue(raw.text),
    item: isRecord(raw.item) ? raw.item : undefined,
  }];
}

export function turnStarted(state: ThreadState, turn: TurnSnapshot): ThreadState {
  if (!turn.id) return state;
  const next = ensureTurn(state, turn.id);
  return updateTurn(next, turn.id, (current) => ({
    ...current,
    status: normalizeStatus(turn.status) ?? "InProgress",
    startedAt: turn.startedAt ?? current.startedAt,
  }));
}

export function turnCompleted(state: ThreadState, turn: TurnSnapshot): ThreadState {
  const turnId = turn.id ?? activeTurn(state)?.id;
  if (!turnId) return state;
  let next = updateTurn(ensureTurn(state, turnId), turnId, (current) => ({
    ...current,
    status: normalizeStatus(turn.status) ?? "Completed",
    items: current.items.map((item) => {
      if (!item.streaming && item.metadata?.status !== "inProgress") return item;
      // Whatever was still running ended with the turn (an interrupt kills it, as history later shows).
      const status = item.metadata?.status === "inProgress" ? "failed" : item.metadata?.status;
      return { ...item, streaming: false, metadata: item.metadata && { ...item.metadata, status } };
    }),
  }));
  const outcome = turnOutcome(state.threadId, turnId, turn);
  if (outcome) next = addEntry(next, turnId, outcome);
  // Requests die with their turn; codex will not accept answers to them anymore.
  return { ...next, requests: next.requests.filter((request) => request.turnId !== turnId) };
}

export function itemStarted(
  state: ThreadState,
  turnId: string | null,
  item: Record<string, unknown>,
): ThreadState {
  const resolvedTurnId = turnId ?? activeTurn(state)?.id;
  if (!resolvedTurnId) return state;
  const message = messageFromItem(state.threadId, resolvedTurnId, item);
  // A start for an item we already hold (from a replay or snapshot) carries nothing new.
  if (!message || state.turns.some((turn) => turn.items.some((existing) => existing.id === message.id))) return state;
  return upsertItem(ensureTurn(state, resolvedTurnId), resolvedTurnId, { ...message, streaming: true });
}

export function itemCompleted(
  state: ThreadState,
  turnId: string | null,
  item: Record<string, unknown>,
): ThreadState {
  const resolvedTurnId = turnId ?? activeTurn(state)?.id;
  if (!resolvedTurnId) return state;
  const message = messageFromItem(state.threadId, resolvedTurnId, item);
  if (message) return upsertItem(ensureTurn(state, resolvedTurnId), resolvedTurnId, message);
  // Nothing to show (e.g. empty reasoning): just stop streaming whatever deltas created.
  const id = typeof item.id === "string" ? item.id : null;
  return id ? mapItem(state, id, (existing) => ({ ...existing, streaming: false })) : state;
}

export function appendDelta(
  state: ThreadState,
  input: { turnId: string | null; itemId: string; delta: string; role: MessageRole; kind?: MessageKind },
): ThreadState {
  if (!input.delta) return state;
  const turnId = input.turnId ?? activeTurn(state)?.id;
  if (!turnId) return state;
  const next = ensureTurn(state, turnId);
  return updateTurn(next, turnId, (turn) => {
    const existing = turn.items.find((item) => item.id === input.itemId);
    if (!existing) {
      const created = makeMessage(input.itemId, state.threadId, turnId, input.role, input.delta, input.kind);
      return { ...turn, items: [...turn.items, { ...created, streaming: true }] };
    }
    // Deltas after completion are replays of text we already have.
    if (!existing.streaming) return turn;
    return { ...turn, items: replaceItem(turn.items, { ...existing, text: existing.text + input.delta }) };
  });
}

/** Add or replace a client-only annotation (notice, diff, terminal) in a turn. */
export function addEntry(state: ThreadState, turnId: string | null, message: Message): ThreadState {
  const resolvedTurnId = turnId ?? activeTurn(state)?.id ?? state.turns.at(-1)?.id;
  if (!resolvedTurnId) return state;
  const entry: TranscriptMessage = { ...message, turnId: resolvedTurnId, local: true };
  return upsertItem(ensureTurn(state, resolvedTurnId), resolvedTurnId, entry);
}

export function removeEntry(state: ThreadState, messageId: string): ThreadState {
  return {
    ...state,
    turns: state.turns.map((turn) => turn.items.some((item) => item.id === messageId)
      ? { ...turn, items: turn.items.filter((item) => item.id !== messageId) }
      : turn),
  };
}

export function upsertRequest(state: ThreadState, turnId: string | null, message: Message): ThreadState {
  const request: TranscriptMessage = { ...message, turnId: turnId ?? activeTurn(state)?.id ?? null };
  const index = state.requests.findIndex((candidate) => candidate.id === request.id);
  if (index < 0) return { ...state, requests: [...state.requests, request] };
  const requests = [...state.requests];
  requests[index] = request;
  return { ...state, requests };
}

export function removeRequest(state: ThreadState, messageId: string): ThreadState {
  return { ...state, requests: state.requests.filter((request) => request.id !== messageId) };
}

// Merging

function mergeTurn(local: TurnState, snapshot: TurnState): TurnState {
  // A turn we saw finish is never reopened by a snapshot taken before it finished.
  const status = local.status !== "InProgress" && snapshot.status === "InProgress" ? local.status : snapshot.status;
  const snapshotIds = new Set(snapshot.items.map((item) => item.id));
  const localById = new Map(local.items.map((item) => [item.id, item]));
  const items = snapshot.items.map((item) => {
    const existing = localById.get(item.id);
    return existing ? preferItem(existing, item) : item;
  });
  // An in-progress snapshot omits mid-stream items, even if we have since seen them finish.
  // Snapshots never contain our own annotations.
  for (const item of local.items) {
    if (snapshotIds.has(item.id)) continue;
    if (item.local || snapshot.status === "InProgress") items.push(item);
  }
  return { ...snapshot, status, startedAt: snapshot.startedAt ?? local.startedAt, items };
}

function preferItem(local: TranscriptMessage, incoming: TranscriptMessage): TranscriptMessage {
  if (!incoming.streaming) return incoming;
  if (!local.streaming) return local;
  return incoming.text.length > local.text.length ? incoming : local;
}

function turnFromSnapshot(threadId: string, turn: TurnSnapshot): TurnState | null {
  if (!turn.id) return null;
  const items: TranscriptMessage[] = [];
  for (const item of turn.items ?? []) {
    const message = messageFromItem(threadId, turn.id, item);
    if (message) items.push(message);
  }
  const outcome = turnOutcome(threadId, turn.id, turn);
  if (outcome) items.push({ ...outcome, turnId: turn.id, local: true });
  return {
    id: turn.id,
    status: normalizeStatus(turn.status) ?? "Completed",
    startedAt: turn.startedAt ?? null,
    items,
  };
}

/** A note for turns that didn't finish normally: its error, or that it was interrupted. */
function turnOutcome(threadId: string, turnId: string, turn: TurnSnapshot): Message | null {
  const error = turn.error?.message;
  if (error) return errorNotice(threadId, turnId, error);
  if (normalizeStatus(turn.status) !== "Interrupted") return null;
  return { id: `interrupted-${turnId}`, threadId, role: "tool", kind: "warning", text: "Interrupted" };
}

/** Shared id so the `error` notification and `turn.error` render once. */
export function errorNotice(threadId: string, turnId: string | null, text: string): Message {
  return { id: `error-${turnId ?? threadId}`, threadId, role: "tool", kind: "error", text };
}

// Structural helpers

function byId(a: TurnState, b: TurnState): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function ensureTurn(state: ThreadState, turnId: string): ThreadState {
  if (state.turns.some((turn) => turn.id === turnId)) return state;
  const turn: TurnState = { id: turnId, status: "InProgress", startedAt: null, items: [] };
  return { ...state, turns: [...state.turns, turn].sort(byId) };
}

function updateTurn(state: ThreadState, turnId: string, update: (turn: TurnState) => TurnState): ThreadState {
  return { ...state, turns: state.turns.map((turn) => turn.id === turnId ? update(turn) : turn) };
}

function upsertItem(state: ThreadState, turnId: string, message: TranscriptMessage): ThreadState {
  return updateTurn(state, turnId, (turn) => turn.items.some((item) => item.id === message.id)
    ? { ...turn, items: replaceItem(turn.items, message) }
    : { ...turn, items: [...turn.items, message] });
}

function mapItem(
  state: ThreadState,
  itemId: string,
  update: (item: TranscriptMessage) => TranscriptMessage,
): ThreadState {
  return {
    ...state,
    turns: state.turns.map((turn) => turn.items.some((item) => item.id === itemId)
      ? { ...turn, items: turn.items.map((item) => item.id === itemId ? update(item) : item) }
      : turn),
  };
}

function replaceItem(items: TranscriptMessage[], next: TranscriptMessage): TranscriptMessage[] {
  return items.map((item) => item.id === next.id ? next : item);
}

// Codex item → message

export function messageFromItem(
  threadId: string,
  turnId: string | null,
  item: Record<string, unknown>,
): TranscriptMessage | null {
  const id = typeof item.id === "string" && item.id ? item.id : null;
  if (!id) return null;
  const status = itemStatus(item.status);
  const streaming = status === "inProgress" ? { streaming: true } : {};

  switch (item.type) {
    case "userMessage":
      return withImages(makeMessage(id, threadId, turnId, "user", textFromUserContent(item.content)), imagesFromInput(item.content));
    case "agentMessage": {
      const text = stripPlanTags(stringValue(item.text)).trim();
      return text ? makeMessage(id, threadId, turnId, "assistant", text) : null;
    }
    case "reasoning": {
      const text = reasoningText(item);
      return text ? makeMessage(id, threadId, turnId, "assistant", text, "reasoning") : null;
    }
    case "commandExecution": {
      const command = stringValue(item.command);
      const output = stringValue(item.aggregatedOutput);
      const metadata: MessageMetadata = {
        ...(typeof item.exitCode === "number" ? { exitCode: item.exitCode } : {}),
        ...(status ? { status } : {}),
      };
      return {
        ...makeMessage(id, threadId, turnId, "tool", command ? `$ ${command}\n${output}` : output, "command"),
        metadata,
        ...streaming,
      };
    }
    case "fileChange": {
      const changes = Array.isArray(item.changes) ? item.changes : [];
      const text = changes.map((change) => {
        if (!isRecord(change)) return "";
        return `${stringValue(change.path)}\n${stringValue(change.diff)}`;
      }).filter(Boolean).join("\n\n");
      return { ...makeMessage(id, threadId, turnId, "tool", text, "file"), metadata: status ? { status } : undefined, ...streaming };
    }
    case "mcpToolCall": {
      const content = isRecord(item.result) && Array.isArray(item.result.content) ? item.result.content : [];
      const isImage = (part: unknown) => isRecord(part) && part.type === "image" && typeof part.data === "string";
      const images = content.filter(isImage).map((part) => `data:${stringValue(part.mimeType) || "image/png"};base64,${part.data}`);
      const result = images.length ? { ...(item.result as object), content: content.filter((part) => !isImage(part)) } : item.result;
      return withImages({
        ...makeMessage(id, threadId, turnId, "tool", `Tool: ${stringValue(item.tool)}\n${jsonValue(item.error ?? result)}`, "mcp"),
        metadata: status ? { status } : undefined,
        ...streaming,
      }, images);
    }
    case "dynamicToolCall":
      return makeMessage(id, threadId, turnId, "tool", `Tool: ${stringValue(item.tool)}\n${jsonValue(item.contentItems)}`, "mcp");
    case "webSearch":
      return makeMessage(id, threadId, turnId, "tool", `Search: ${stringValue(item.query)}`, "web");
    case "imageView":
    case "imageGeneration": {
      const path = stringValue(item.path ?? item.savedPath);
      return path ? withImages(makeMessage(id, threadId, turnId, "assistant", "", "image"), [path]) : null;
    }
    case "enteredReviewMode":
      return makeMessage(id, threadId, turnId, "tool", stringValue(item.review) ? `Review started: ${stringValue(item.review)}` : "Review started.", "review");
    case "exitedReviewMode":
      return makeMessage(id, threadId, turnId, "tool", stringValue(item.review) || "Review complete.", "review");
    case "plan": {
      const text = stripPlanTags(stringValue(item.text)).trim();
      return text ? makeMessage(id, threadId, turnId, "tool", text, "plan") : null;
    }
    case "collabAgentToolCall": {
      const receivers = Array.isArray(item.receiverThreadIds) ? item.receiverThreadIds.map(String) : [];
      const lines = [`${stringValue(item.tool) || "agent"}: ${receivers.join(", ") || "—"}`];
      if (stringValue(item.prompt)) lines.push(stringValue(item.prompt));
      lines.push(`Status: ${stringValue(item.status) || "completed"}`);
      return makeMessage(id, threadId, turnId, "tool", lines.join("\n"), "collab");
    }
    case "contextCompaction":
      return makeMessage(id, threadId, turnId, "tool", "Context compacted", "compaction");
    default:
      return null;
  }
}

function makeMessage(
  id: string,
  threadId: string,
  turnId: string | null,
  role: MessageRole,
  text: string,
  kind?: MessageKind,
): TranscriptMessage {
  return { id, threadId, turnId, role, text, kind };
}

function itemStatus(value: unknown): MessageMetadata["status"] {
  return value === "inProgress" || value === "completed" || value === "failed" || value === "declined"
    ? value
    : undefined;
}

function markApprovedPlans(messages: TranscriptMessage[]): TranscriptMessage[] {
  let followedUp = false;
  const result = [...messages];
  for (let index = result.length - 1; index >= 0; index -= 1) {
    const message = result[index];
    if (message.kind === "plan") {
      result[index] = { ...message, planStatus: followedUp ? "approved" : "pending" };
    } else if (message.role === "user" || (message.role === "assistant" && message.kind !== "reasoning")) {
      followedUp = true;
    }
  }
  return result;
}

function withImages(message: TranscriptMessage, images: string[]): TranscriptMessage {
  return images.length ? { ...message, images } : message;
}

/** Photos in a message's input: `localImage` paths and `image` URLs. */
export function imagesFromInput(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((part) => !isRecord(part) ? "" : part.type === "localImage" ? stringValue(part.path) : part.type === "image" ? stringValue(part.url) : "")
    .filter(Boolean);
}

function textFromUserContent(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value.map((part) => isRecord(part) && part.type === "text" ? stringValue(part.text) : "").join("");
}

function reasoningText(item: Record<string, unknown>): string {
  // Summaries are what streams (`summaryTextDelta`), joined the same way `summaryPartAdded` separates them.
  const summary = Array.isArray(item.summary) ? item.summary.map(String).join("\n\n") : "";
  const content = Array.isArray(item.content) ? item.content.map(String).join("") : "";
  return (summary || content).trim();
}

function stripPlanTags(text: string): string {
  return text.replace(/<\/?proposed_plan>/g, "");
}

export function normalizeStatus(value: string | undefined): TurnStatus | null {
  switch (value?.toLowerCase()) {
    case "inprogress": return "InProgress";
    case "completed": return "Completed";
    case "interrupted": return "Interrupted";
    case "failed": return "Failed";
    default: return null;
  }
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value) return value;
    if (typeof value === "number") return String(value);
  }
  return null;
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function jsonValue(value: unknown): string {
  if (value == null || value === "") return "";
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
