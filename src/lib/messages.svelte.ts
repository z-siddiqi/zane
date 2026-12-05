import type {
  ApprovalRequest,
  CollaborationMode,
  Message,
  MessageDelivery,
  PlanStep,
  RpcMessage,
  TurnStatus,
  UserInputQuestion,
  UserInputRequest,
} from "./types";
import {
  activeTurn,
  addEntry,
  applyNotification,
  applySnapshot,
  createThreadState,
  errorNotice,
  latestTurnStatus,
  removeEntry,
  removeRequest,
  threadMessages,
  upsertRequest,
  type ThreadState,
  type TurnSnapshot,
} from "./thread-state";
import { codexTextInput } from "./codex-input";
import { ConnectionError, RpcError, randomId, socket } from "./socket.svelte";
import { threads } from "./threads.svelte";

const STORE_KEY = "__zane_messages_store__";
const TURN_PAGE_SIZE = 20;

interface ThreadPresentation {
  plan: PlanStep[];
  planExplanation: string | null;
}

interface HistoryState {
  /** First page of turns has arrived. */
  loaded: boolean;
  /** The first page failed to load. */
  error: string | null;
  /** Cursor for the page before the oldest loaded turn; null when history is complete. */
  olderCursor: string | null;
  /** Newest turn in the last loaded snapshot, excluding subsequent live events. */
  newestLoadedTurnId: string | null;
  loadingOlder: boolean;
}

/** A prompt we've sent that codex hasn't recorded yet. */
interface OutgoingMessage {
  id: string;
  text: string;
  /** Full `turn/start` params, kept for retries. */
  params: Record<string, unknown>;
  turnId: string | null;
  delivery: MessageDelivery;
  /** Only turns created after this attempt can acknowledge it (turn ids are chronological). */
  afterTurnId: string;
}

interface TurnsPage {
  data: TurnSnapshot[];
  nextCursor: string | null;
}

export interface PendingThreadRequest {
  count: number;
  threadId: string;
}

class MessagesStore {
  #threads = $state<Map<string, ThreadState>>(new Map());
  #history = $state<Map<string, HistoryState>>(new Map());
  #presentation = $state<Map<string, ThreadPresentation>>(new Map());
  #approvedPlanIds = $state<Set<string>>(new Set());
  #outbox = $state<Map<string, OutgoingMessage[]>>(new Map());
  #interruptPending = new Set<string>();
  #execCommands = new Map<string, string>();
  #latestLoadIds = new Map<string, number>();

  get current(): Message[] {
    const state = this.#state(threads.currentId);
    if (!state) return [];
    const gated = new Set(state.requests.map((request) => request.approval?.itemId).filter(Boolean));
    const outgoing: Message[] = this.#outgoing(state.threadId).map((entry) => ({
      id: entry.id,
      threadId: state.threadId,
      role: "user",
      text: entry.text,
      delivery: entry.delivery,
    }));
    const messages = threadMessages(state).map((message): Message => {
      if (this.#approvedPlanIds.has(message.id)) return { ...message, planStatus: "approved" };
      if (gated.has(message.id)) return { ...message, awaitingApproval: true };
      return message;
    });
    return [...messages, ...outgoing];
  }

  /** Pending approvals and questions for the current thread, oldest first. */
  get currentRequests(): Message[] {
    return this.#state(threads.currentId)?.requests ?? [];
  }

  get turnStatus(): TurnStatus | null {
    const state = this.#state(threads.currentId);
    return state ? latestTurnStatus(state) : null;
  }

  /** Unix ms when the running turn started, from codex (survives reloads). */
  get activeTurnStartedAt(): number | null {
    const state = this.#state(threads.currentId);
    const startedAt = state ? activeTurn(state)?.startedAt : null;
    return startedAt ? startedAt * 1_000 : null;
  }

  /** True until the current thread's first page of history arrives, including before it's attached. */
  get isLoading(): boolean {
    return !threads.currentId || !this.#history.get(threads.currentId)?.loaded;
  }

  get loadError(): string | null {
    return threads.currentId ? this.#history.get(threads.currentId)?.error ?? null : null;
  }

  get canLoadOlder(): boolean {
    return !!threads.currentId && !!this.#history.get(threads.currentId)?.olderCursor;
  }

  get isLoadingOlder(): boolean {
    return !!threads.currentId && !!this.#history.get(threads.currentId)?.loadingOlder;
  }

  get plan(): PlanStep[] {
    return this.#view(threads.currentId).plan;
  }

  get planExplanation(): string | null {
    return this.#view(threads.currentId).planExplanation;
  }

  get isReasoningStreaming(): boolean {
    const state = this.#state(threads.currentId);
    const turn = state ? activeTurn(state) : null;
    return !!turn?.items.some((item) => item.kind === "reasoning" && item.streaming);
  }

  get pendingThreadRequests(): PendingThreadRequest[] {
    const pending: PendingThreadRequest[] = [];
    for (const [threadId, state] of this.#threads) {
      if (state.requests.length > 0) pending.push({ threadId, count: state.requests.length });
    }
    return pending;
  }

  get pendingRequests(): Message[] {
    return [...this.#threads.values()].flatMap((state) => state.requests);
  }

  /** Fetch the newest page of turns and reconcile it with what we have. */
  async loadLatest(threadId: string): Promise<void> {
    const loadId = (this.#latestLoadIds.get(threadId) ?? 0) + 1;
    this.#latestLoadIds.set(threadId, loadId);
    const previousNewest = this.#history.get(threadId)?.newestLoadedTurnId;
    const completedAtRequest = new Set(this.#state(threadId)?.turns
      .filter((turn) => turn.status !== "InProgress").map((turn) => turn.id));
    this.#setHistory(threadId, { error: null });

    try {
      const page = await this.#fetchRecentTurns(threadId, previousNewest, loadId);
      if (!page || this.#latestLoadIds.get(threadId) !== loadId) return;
      const existing = this.#state(threadId);
      const oldest = page.data.at(-1)?.id;
      const reachesOldest = !previousNewest || !existing?.turns.length || !oldest
        || oldest <= existing.turns[0].id;
      this.#update(threadId, (state) => applySnapshot(state, page.data, { latest: true, completedAtRequest }));
      this.#setHistory(threadId, {
        loaded: true,
        newestLoadedTurnId: page.data[0]?.id ?? null,
        ...(reachesOldest ? { olderCursor: page.nextCursor } : {}),
      });
      this.#afterSnapshot(threadId);
      this.#pruneOutbox(threadId);
    } catch (error) {
      if (this.#latestLoadIds.get(threadId) !== loadId) return;
      const message = error instanceof Error ? error.message : String(error);
      // A thread has no stored history until its first message lands.
      if (message.includes("not materialized")) {
        this.#setHistory(threadId, { loaded: true });
      } else if (!(error instanceof ConnectionError)) {
        // Connection drops reload on reconnect; anything else needs a retry from the user.
        this.#setHistory(threadId, { error: message });
      }
    }
  }

  /** The thread couldn't be attached at all, so there's no history to load. */
  failLoad(threadId: string, message: string): void {
    this.#setHistory(threadId, { error: message });
  }

  async loadOlder(threadId: string): Promise<void> {
    const history = this.#history.get(threadId);
    if (!history?.olderCursor || history.loadingOlder) return;
    this.#setHistory(threadId, { loadingOlder: true });
    try {
      const page = await this.#fetchTurns(threadId, history.olderCursor);
      if (this.#history.get(threadId)?.olderCursor !== history.olderCursor) return;
      this.#update(threadId, (state) => applySnapshot(state, page.data, { latest: false }));
      this.#setHistory(threadId, { olderCursor: page.nextCursor });
    } catch (error) {
      console.warn(`Failed to load older turns for ${threadId}:`, error);
    } finally {
      this.#setHistory(threadId, { loadingOlder: false });
    }
  }

  /** Start a turn, showing `text` straight away until codex records the real user message. */
  startTurn(threadId: string, text: string, params: Record<string, unknown>): void {
    this.#ensureState(threadId);
    const entry: OutgoingMessage = {
      id: `outgoing-${randomId()}`, text, params, turnId: null,
      delivery: { status: "sending" },
      afterTurnId: "",
    };
    this.#setOutgoing(threadId, [...this.#outgoing(threadId), entry]);
    void this.#deliver(threadId, entry.id);
  }

  retrySend(threadId: string, id: string): void {
    const entry = this.#outgoing(threadId).find((candidate) => candidate.id === id);
    if (entry?.delivery.status !== "failed") return;
    void this.#deliver(threadId, id);
  }

  discardSend(threadId: string, id: string): void {
    this.#setOutgoing(threadId, this.#outgoing(threadId).filter((entry) => entry.id !== id));
  }

  async steer(threadId: string, text: string): Promise<void> {
    const turn = this.#activeTurnId(threadId);
    if (!turn) throw new Error("No active turn to steer");
    await socket.request("turn/steer", {
      threadId,
      input: [codexTextInput(text)],
      expectedTurnId: turn,
    });
  }

  async interrupt(threadId: string): Promise<void> {
    const turnId = this.#activeTurnId(threadId);
    if (!turnId || this.#interruptPending.has(threadId)) return;

    this.#interruptPending.add(threadId);
    try {
      await socket.request("turn/interrupt", { threadId, turnId });
    } catch (error) {
      this.#interruptPending.delete(threadId);
      throw error;
    }
  }

  approve(approvalId: string, forSession = false, _collaborationMode?: CollaborationMode): void {
    const found = this.#findApproval(approvalId);
    if (!found) return;
    if (socket.respond(found.approval.rpcId, approvalAcceptResult(found.approval, forSession))) {
      this.#update(found.threadId, (state) => removeRequest(state, found.messageId));
    }
  }

  decline(approvalId: string, _collaborationMode?: CollaborationMode): void {
    const found = this.#findApproval(approvalId);
    if (!found) return;
    if (socket.respond(found.approval.rpcId, approvalRejectResult(found.approval, "decline"))) {
      this.#update(found.threadId, (state) => removeRequest(state, found.messageId));
    }
  }

  cancel(approvalId: string): void {
    const found = this.#findApproval(approvalId);
    if (!found) return;
    if (socket.respond(found.approval.rpcId, approvalRejectResult(found.approval, "cancel"))) {
      this.#update(found.threadId, (state) => removeRequest(state, found.messageId));
    }
  }

  respondToUserInput(
    messageId: string,
    answers: Record<string, string[]>,
    collaborationMode?: CollaborationMode,
  ): void {
    const threadId = threads.currentId;
    const request = this.#state(threadId)?.requests.find((candidate) => candidate.id === messageId);
    if (!threadId || !request?.userInputRequest) return;

    const formattedAnswers: Record<string, { answers: string[] }> = {};
    for (const [questionId, selected] of Object.entries(answers)) {
      formattedAnswers[questionId] = { answers: selected };
    }
    const sent = socket.respond(request.userInputRequest.rpcId, {
      answers: formattedAnswers,
      ...(collaborationMode ? { collaborationMode } : {}),
    });
    if (sent) this.#update(threadId, (state) => removeRequest(state, messageId));
  }

  approvePlan(messageId: string): void {
    this.#approvedPlanIds = new Set(this.#approvedPlanIds).add(messageId);
  }

  handleMessage(message: RpcMessage): void {
    if (this.#handleHostRequest(message)) return;

    const method = message.method;
    const params = isRecord(message.params) ? message.params : null;
    if (!method || !params) return;
    const threadId = extractThreadId(params);
    if (!threadId) return;
    const turnId = extractTurnId(params);

    let changed = false;
    this.#update(threadId, (state) => {
      const next = applyNotification(state, method, params);
      changed = next !== null;
      return next ?? state;
    });
    if (changed) {
      this.#afterTranscriptEvent(threadId, method, params);
      return;
    }

    switch (method) {
      case "item/commandExecution/terminalInteraction":
        return this.#handleTerminalInteraction(threadId, turnId, params);
      case "turn/plan/updated": {
        const plan = Array.isArray(params.plan)
          ? params.plan.filter(isRecord).map((step) => ({
            step: stringValue(step.step),
            status: normalizePlanStepStatus(step.status),
          }))
          : this.#view(threadId).plan;
        this.#setView(threadId, {
          plan,
          planExplanation: typeof params.explanation === "string"
            ? params.explanation
            : this.#view(threadId).planExplanation,
        });
        return;
      }
      case "serverRequest/resolved":
        if (params.requestId != null) this.#resolveRequestByRpcId(threadId, params.requestId as string | number);
        return;
      case "turn/diff/updated":
        if (typeof params.diff !== "string") return;
        this.#update(threadId, (state) => addEntry(state, turnId, {
          id: `diff-${threadId}-${turnId ?? "current"}`,
          role: "tool",
          kind: "diff",
          text: params.diff as string,
          threadId,
        }));
        return;
      case "error":
      case "deprecationNotice":
      case "configWarning":
      case "model/rerouted":
        this.#addNotice(threadId, turnId, method, params);
        return;
    }

    if (method === "item/tool/requestUserInput" && message.id != null) {
      this.#addUserInputRequest(threadId, turnId, message.id, params);
    } else if (method === "mcpServer/elicitation/request" && message.id != null) {
      this.#addApproval(threadId, turnId, message.id, method, params, "elicitation");
    } else if (isApprovalMethod(method) && message.id != null) {
      this.#addApproval(threadId, turnId, message.id, method, params, approvalType(method));
    }
  }

  #handleHostRequest(message: RpcMessage): boolean {
    if (message.method === "currentTime/read") {
      if (message.id != null) {
        socket.respond(message.id, { currentTimeAt: Math.floor(Date.now() / 1_000) });
      }
      return true;
    }

    if (message.method === "account/chatgptAuthTokens/refresh" || message.method === "attestation/generate") {
      if (message.id != null) {
        socket.respondError(message.id, { code: -32000, message: `Zane cannot handle ${message.method} yet.` });
      }
      return true;
    }

    if (message.method === "item/tool/call") {
      const params = isRecord(message.params) ? message.params : {};
      const threadId = extractThreadId(params);
      const description = `${stringValue(params.namespace) ? `${stringValue(params.namespace)}.` : ""}${stringValue(params.tool) || "dynamic tool"} is not available in Zane yet.`;
      if (threadId) {
        this.#update(threadId, (state) => addEntry(state, extractTurnId(params), {
          id: `dynamic-tool-${stringValue(params.callId) || String(message.id ?? Date.now())}`,
          role: "tool",
          kind: "mcp",
          text: description,
          threadId,
        }));
      }
      if (message.id != null) {
        socket.respond(message.id, { success: false, contentItems: [{ type: "inputText", text: description }] });
      }
      return true;
    }
    return false;
  }

  async #deliver(threadId: string, id: string): Promise<void> {
    const entry = this.#outgoing(threadId).find((candidate) => candidate.id === id);
    if (!entry) return;
    const afterTurnId = this.#state(threadId)?.turns.at(-1)?.id ?? "";
    this.#updateOutgoing(threadId, id, { delivery: { status: "sending" } });
    try {
      const { turn } = await socket.request<{ turn?: { id?: string } }>("turn/start", entry.params);
      if (turn?.id) {
        this.#updateOutgoing(threadId, id, { turnId: turn.id });
        this.#pruneOutbox(threadId);
      } else {
        this.discardSend(threadId, id);
      }
    } catch (error) {
      this.#updateOutgoing(threadId, id, {
        afterTurnId,
        delivery: {
          status: error instanceof RpcError && error.deliveryUnknown ? "unconfirmed" : "failed",
          error: error instanceof Error ? error.message : "Failed to send",
        },
      });
      this.#pruneOutbox(threadId);
    }
  }

  /** Drop outgoing prompts whose turn now carries codex's own user message. */
  #pruneOutbox(threadId: string): void {
    const outgoing = this.#outgoing(threadId);
    const state = this.#state(threadId);
    if (!outgoing.length || !state) return;
    const recorded = new Set(state.turns
      .filter((turn) => turn.items.some((item) => item.role === "user"))
      .map((turn) => turn.id));
    const matched = new Set(outgoing.flatMap((entry) => entry.turnId ? [entry.turnId] : []));
    const pending = outgoing.filter((entry) => {
      if (entry.turnId) return !recorded.has(entry.turnId);
      if (entry.delivery.status !== "unconfirmed") return true;
      const turn = state.turns.find((turn) => turn.id > entry.afterTurnId && !matched.has(turn.id)
        && turn.items.some((item) => item.role === "user" && item.text === entry.text));
      if (!turn) return true;
      matched.add(turn.id);
      return false;
    });
    if (pending.length !== outgoing.length) this.#setOutgoing(threadId, pending);
  }

  #outgoing(threadId: string): OutgoingMessage[] {
    return this.#outbox.get(threadId) ?? [];
  }

  #setOutgoing(threadId: string, entries: OutgoingMessage[]): void {
    this.#outbox = new Map(this.#outbox).set(threadId, entries);
  }

  #updateOutgoing(threadId: string, id: string, update: Partial<OutgoingMessage>): void {
    this.#setOutgoing(threadId, this.#outgoing(threadId).map((entry) => entry.id === id ? { ...entry, ...update } : entry));
  }

  /** Store-side effects of transcript events; the transcript itself is handled by `applyNotification`. */
  #afterTranscriptEvent(threadId: string, method: string, params: Record<string, unknown>): void {
    const item = isRecord(params.item) ? params.item : null;
    const itemId = typeof item?.id === "string" ? item.id : null;
    if (item?.type === "userMessage") this.#pruneOutbox(threadId);
    if (method === "turn/started") {
      this.#interruptPending.delete(threadId);
      this.#presentation = new Map(this.#presentation).set(threadId, emptyPresentation());
    } else if (method === "turn/completed") {
      this.#interruptPending.delete(threadId);
    } else if (method === "item/started" && item?.type === "commandExecution" && itemId) {
      this.#execCommands.set(itemId, stringValue(item.command));
    } else if (method === "item/completed" && itemId) {
      this.#execCommands.delete(itemId);
      this.#update(threadId, (state) => removeEntry(state, `terminal-wait-${itemId}`));
    }
  }

  /** Fetch newest-first pages until they reach the previous snapshot. */
  async #fetchRecentTurns(threadId: string, previousNewest: string | null | undefined, loadId: number): Promise<TurnsPage | null> {
    const data: TurnSnapshot[] = [];
    let cursor: string | null = null;
    do {
      const page = await this.#fetchTurns(threadId, cursor);
      if (this.#latestLoadIds.get(threadId) !== loadId) return null;
      data.push(...page.data);
      cursor = page.nextCursor;
      if (!previousNewest || (page.data.at(-1)?.id ?? "") <= previousNewest) break;
    } while (cursor);
    return { data, nextCursor: cursor };
  }

  async #fetchTurns(threadId: string, cursor: string | null): Promise<TurnsPage> {
    const page = await socket.request<Partial<TurnsPage>>("thread/turns/list", {
      threadId,
      cursor,
      limit: TURN_PAGE_SIZE,
      sortDirection: "desc",
      itemsView: "full",
    });
    return { data: page.data ?? [], nextCursor: page.nextCursor ?? null };
  }

  #afterSnapshot(threadId: string): void {
    const state = this.#state(threadId);
    if (state && !activeTurn(state)) this.#interruptPending.delete(threadId);
  }

  #handleTerminalInteraction(threadId: string, turnId: string | null, params: Record<string, unknown>): void {
    const itemId = firstString(params.itemId, params.item_id);
    if (!itemId) return;
    const stdin = stringValue(params.stdin).replace(/\r?\n$/, "");
    const waitId = `terminal-wait-${itemId}`;
    if (!stdin) {
      const command = this.#execCommands.get(itemId);
      this.#update(threadId, (state) => addEntry(state, turnId, {
        id: waitId,
        role: "tool",
        kind: "wait",
        text: command ? `(waiting for ${command})` : "(waiting for command output)",
        threadId,
      }));
      return;
    }
    const terminalId = `terminal-${itemId}`;
    this.#update(threadId, (state) => {
      const next = removeEntry(state, waitId);
      const existing = next.turns.flatMap((turn) => turn.items).find((item) => item.id === terminalId);
      return addEntry(next, turnId, {
        id: terminalId,
        role: "tool",
        kind: "terminal",
        text: `${existing?.text ?? ""}${stdin}\n`,
        threadId,
      });
    });
  }

  #addUserInputRequest(
    threadId: string,
    turnId: string | null,
    rpcId: string | number,
    params: Record<string, unknown>,
  ): void {
    const questions = Array.isArray(params.questions) ? params.questions as UserInputQuestion[] : [];
    const request: UserInputRequest = { rpcId, questions, status: "pending" };
    this.#update(threadId, (state) => upsertRequest(state, turnId, {
      id: `user-input-${stableRequestId("input", rpcId, params)}`,
      role: "assistant",
      kind: "user-input-request",
      text: questions.map((question) => question.question).join("\n"),
      threadId,
      userInputRequest: request,
    }));
  }

  #addApproval(
    threadId: string,
    turnId: string | null,
    rpcId: string | number,
    method: string,
    params: Record<string, unknown>,
    type: ApprovalRequest["type"],
  ): void {
    const id = stableRequestId("approval", rpcId, params);
    const request = isRecord(params.request) ? params.request : null;
    const rawCommand = params.command;
    const approval: ApprovalRequest = {
      id,
      rpcId,
      method,
      itemId: firstString(params.itemId, params.item_id) ?? undefined,
      type,
      description: stringValue(params.reason) || stringValue(request?.message) || approvalDescription(type),
      command: Array.isArray(rawCommand) ? rawCommand.map(String).join(" ") : stringValue(rawCommand) || undefined,
      cwd: stringValue(params.cwd) || undefined,
      grantRoot: stringValue(params.grantRoot) || undefined,
      toolName: stringValue(params.serverName) || undefined,
      requestedPermissions: isRecord(params.permissions) ? params.permissions : undefined,
      status: "pending",
    };
    this.#update(threadId, (state) => upsertRequest(state, turnId, {
      id: `approval-${id}`,
      role: "approval",
      kind: "approval-request",
      text: approval.description,
      threadId,
      approval,
    }));
  }

  #addNotice(
    threadId: string,
    turnId: string | null,
    method: string,
    params: Record<string, unknown>,
  ): void {
    let text = stringValue(params.message) || stringValue(params.summary) || stringValue(params.error);
    if (isRecord(params.error)) text = stringValue(params.error.message) || text;
    if (method === "error") {
      this.#update(threadId, (state) => addEntry(state, turnId, errorNotice(threadId, turnId, text || "Unknown error")));
      return;
    }
    if (method === "deprecationNotice" && stringValue(params.details)) {
      text = `${text}\n${stringValue(params.details)}`;
    }
    if (method === "model/rerouted") {
      text = `Model changed from ${stringValue(params.fromModel)} to ${stringValue(params.toModel)}${stringValue(params.reason) ? `: ${stringValue(params.reason)}` : ""}`;
    }
    this.#update(threadId, (state) => addEntry(state, turnId, {
      id: `${method}-${turnId ?? threadId}-${text}`,
      role: "tool",
      kind: "warning",
      text: text || "Unknown warning",
      threadId,
    }));
  }

  #resolveRequestByRpcId(threadId: string, rpcId: string | number): void {
    const request = this.#state(threadId)?.requests.find((candidate) =>
      String(candidate.approval?.rpcId ?? candidate.userInputRequest?.rpcId ?? "") === String(rpcId));
    if (request) this.#update(threadId, (state) => removeRequest(state, request.id));
  }

  #findApproval(approvalId: string): {
    threadId: string;
    messageId: string;
    approval: ApprovalRequest;
  } | null {
    for (const [threadId, state] of this.#threads) {
      const request = state.requests.find((candidate) => candidate.approval?.id === approvalId);
      if (request?.approval) return { threadId, messageId: request.id, approval: request.approval };
    }
    return null;
  }

  #activeTurnId(threadId: string): string | null {
    const state = this.#state(threadId);
    return state ? activeTurn(state)?.id ?? null : null;
  }

  #state(threadId: string | null): ThreadState | null {
    return threadId ? this.#threads.get(threadId) ?? null : null;
  }

  #ensureState(threadId: string): ThreadState {
    const existing = this.#threads.get(threadId);
    if (existing) return existing;
    const state = createThreadState(threadId);
    this.#threads = new Map(this.#threads).set(threadId, state);
    return state;
  }

  #update(threadId: string, update: (state: ThreadState) => ThreadState): void {
    const current = this.#ensureState(threadId);
    const next = update(current);
    if (next !== current) this.#threads = new Map(this.#threads).set(threadId, next);
  }

  #setHistory(threadId: string, update: Partial<HistoryState>): void {
    const current = this.#history.get(threadId) ?? {
      loaded: false, error: null, olderCursor: null, newestLoadedTurnId: null, loadingOlder: false,
    };
    this.#history = new Map(this.#history).set(threadId, { ...current, ...update });
  }

  #view(threadId: string | null): ThreadPresentation {
    return threadId ? this.#presentation.get(threadId) ?? emptyPresentation() : emptyPresentation();
  }

  #setView(threadId: string, update: Partial<ThreadPresentation>): void {
    this.#presentation = new Map(this.#presentation).set(threadId, { ...this.#view(threadId), ...update });
  }
}

function emptyPresentation(): ThreadPresentation {
  return { plan: [], planExplanation: null };
}

function extractThreadId(params: Record<string, unknown>): string | null {
  return firstString(params.threadId, params.thread_id, params.conversationId, params.conversation_id);
}

function extractTurnId(params: Record<string, unknown>): string | null {
  const turn = isRecord(params.turn) ? params.turn : null;
  return firstString(params.turnId, params.turn_id, turn?.id);
}

function stableRequestId(prefix: string, rpcId: string | number, params: Record<string, unknown>): string {
  return firstString(params.approvalId, params.itemId, params.item_id, params.callId, params.call_id)
    ?? `${prefix}-${String(rpcId)}`;
}

function isApprovalMethod(method: string): boolean {
  return method.includes("/requestApproval") || method === "applyPatchApproval" || method === "execCommandApproval";
}

function approvalType(method: string): ApprovalRequest["type"] {
  if (method.includes("fileChange") || method === "applyPatchApproval") return "file";
  if (method.includes("commandExecution") || method === "execCommandApproval") return "command";
  if (method.includes("permissions")) return "permissions";
  if (method.includes("mcpToolCall")) return "mcp";
  return "other";
}

function approvalDescription(type: ApprovalRequest["type"]): string {
  switch (type) {
    case "file": return "File change requires approval";
    case "command": return "Command execution requires approval";
    case "permissions": return "Additional permissions required";
    case "mcp": return "MCP tool call requires approval";
    case "elicitation": return "MCP server requires input";
    default: return "Action requires approval";
  }
}

function approvalAcceptResult(approval: ApprovalRequest, forSession: boolean): Record<string, unknown> {
  if (approval.method === "item/permissions/requestApproval") {
    return {
      permissions: grantedPermissions(approval.requestedPermissions),
      scope: forSession ? "session" : "turn",
    };
  }
  if (approval.method === "mcpServer/elicitation/request") {
    return { action: "accept", content: {}, _meta: null };
  }
  if (approval.method === "applyPatchApproval" || approval.method === "execCommandApproval") {
    return { decision: forSession ? "approved_for_session" : "approved" };
  }
  return { decision: forSession ? "acceptForSession" : "accept" };
}

function approvalRejectResult(
  approval: ApprovalRequest,
  action: "decline" | "cancel",
): Record<string, unknown> {
  if (approval.method === "item/permissions/requestApproval") {
    return { permissions: {}, scope: "turn" };
  }
  if (approval.method === "mcpServer/elicitation/request") {
    return { action, content: null, _meta: null };
  }
  if (approval.method === "applyPatchApproval" || approval.method === "execCommandApproval") {
    return { decision: action === "cancel" ? "abort" : "denied" };
  }
  return { decision: action };
}

function grantedPermissions(requested: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!requested) return {};
  const granted: Record<string, unknown> = {};
  if (isRecord(requested.network)) granted.network = requested.network;
  const fileSystem = requested.fileSystem ?? requested.file_system;
  if (isRecord(fileSystem)) granted.fileSystem = fileSystem;
  return granted;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizePlanStepStatus(value: unknown): PlanStep["status"] {
  if (typeof value !== "string") return "Pending";
  switch (value.replace(/[_-]/g, "").toLowerCase()) {
    case "completed": return "Completed";
    case "inprogress": return "InProgress";
    default: return "Pending";
  }
}

function getStore(): MessagesStore {
  const global = globalThis as Record<string, unknown>;
  if (!global[STORE_KEY]) {
    const store = new MessagesStore();
    global[STORE_KEY] = store;
    socket.onMessage((message) => store.handleMessage(message));
    threads.onResumed((threadId, error) => {
      if (error) store.failLoad(threadId, error.message);
      else void store.loadLatest(threadId);
    });
  }
  return global[STORE_KEY] as MessagesStore;
}

export const messages = getStore();
