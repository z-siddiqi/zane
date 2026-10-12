import type { ApprovalPolicy, CollaborationMode, CollaborationModeMask, ModeKind, Personality, ReasoningEffort, SandboxMode, ThreadInfo, RpcMessage, ThreadSettings, TokenUsage, ThreadStatus as ThreadStatusType } from "./types";
import { codexTextInput } from "./codex-input";
import { ConnectionError, socket } from "./socket.svelte";
import { models } from "./models.svelte";
import { navigate } from "../router";

const STORE_KEY = "__zane_threads_store__";
const SETTINGS_STORAGE_KEY = "zane_thread_settings";

const RESUME_RETRY_DELAYS = [50, 100, 250, 500, 1_000];

/** Thread as returned by thread/start, thread/resume and thread/fork (turns are loaded separately). */
type ThreadSnapshot = ThreadInfo & { turns?: unknown };

interface ThreadStartResponse {
  thread: ThreadSnapshot;
  model?: string;
  reasoningEffort?: ReasoningEffort;
  sandbox?: { type?: string } | string;
}

export interface StartThreadOptions {
  approvalPolicy?: ApprovalPolicy | string;
  sandbox?: SandboxMode | string;
  collaborationMode?: CollaborationMode;
  modelProvider?: string;
  baseInstructions?: string;
  developerInstructions?: string;
  serviceTier?: string;
  personality?: Personality;
}

/** `error` is set when the thread couldn't be attached (and won't be retried automatically). */
type ThreadResumedHandler = (threadId: string, error: Error | null) => void;

const DEFAULT_SETTINGS: ThreadSettings = {
  model: "",
  reasoningEffort: "medium",
  serviceTier: "default",
  personality: "default",
  sandbox: "workspace-write",
  mode: "code",
};

class ThreadsStore {
  list = $state<ThreadInfo[]>([]);
  currentId = $state<string | null>(null);
  loading = $state(false);
  nextCursor = $state<string | null>(null);
  #threadStatusById = $state<Map<string, ThreadStatusType>>(new Map());
  #tokenUsageById = $state<Map<string, TokenUsage>>(new Map());
  #infoById = $state<Map<string, ThreadInfo>>(new Map());

  #settings = $state<Map<string, ThreadSettings>>(new Map());
  #resumeRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  #resumedHandlers = new Set<ThreadResumedHandler>();
  #unsentTurn: { threadId: string; params: Record<string, unknown> } | null = null;
  #collaborationPresets: CollaborationModeMask[] = [];

  get currentThreadStatus(): ThreadStatusType | null {
    if (!this.currentId) return null;
    return this.#threadStatusById.get(this.currentId) ?? null;
  }

  get currentTokenUsage(): TokenUsage | null {
    if (!this.currentId) return null;
    return this.#tokenUsageById.get(this.currentId) ?? null;
  }

  constructor() {
    this.#loadSettings();
    socket.onConnect(() => {
      this.#reattachResumedThreads();
      this.#sendUnsentTurn();
    });
  }

  /** Thread metadata (cwd, name, …) from the list or the last resume. */
  info(threadId: string | null): ThreadInfo | null {
    if (!threadId) return null;
    return this.#infoById.get(threadId) ?? this.list.find((thread) => thread.id === threadId) ?? null;
  }

  /** Called whenever a thread is (re)attached, so its history can be (re)loaded, or fails to attach. */
  onResumed(handler: ThreadResumedHandler): () => void {
    this.#resumedHandlers.add(handler);
    return () => this.#resumedHandlers.delete(handler);
  }

  getSettings(threadId: string | null): ThreadSettings {
    if (!threadId) return { ...DEFAULT_SETTINGS };
    const settings = this.#settings.get(threadId);
    return settings ? { ...settings } : { ...DEFAULT_SETTINGS };
  }

  updateSettings(threadId: string, update: Partial<ThreadSettings>) {
    const current = this.#settings.get(threadId) ?? DEFAULT_SETTINGS;
    const next: ThreadSettings = { ...current, ...update };
    if (
      current.model === next.model &&
      current.reasoningEffort === next.reasoningEffort &&
      current.serviceTier === next.serviceTier &&
      current.personality === next.personality &&
      current.sandbox === next.sandbox &&
      current.mode === next.mode
    ) {
      return;
    }
    this.#settings = new Map(this.#settings).set(threadId, next);
    this.#saveSettings();
  }

  fetch() {
    void this.#loadPage(null);
  }

  fetchMore() {
    if (!this.nextCursor || this.loading) return;
    void this.#loadPage(this.nextCursor);
  }

  async #loadPage(cursor: string | null) {
    this.loading = true;
    try {
      const result = await socket.request<{ data?: ThreadInfo[]; nextCursor?: string | null }>(
        "thread/list",
        { cursor, limit: 50 },
      );
      const page = result.data ?? [];
      const known = new Set(this.list.map((t) => t.id));
      this.list = cursor ? [...this.list, ...page.filter((t) => !known.has(t.id))] : page;
      this.nextCursor = result.nextCursor ?? null;
    } catch (error) {
      console.warn("Failed to list threads:", error);
    } finally {
      this.loading = false;
    }
  }

  open(threadId: string) {
    const previousId = this.currentId;
    if (previousId && previousId !== threadId) {
      socket.unsubscribeThread(previousId);
    }
    this.currentId = threadId;
    socket.subscribeThread(threadId);
    void this.#resumeThread(threadId);
  }

  /** Start a thread, open it, and send `input` as its first turn. Resolves with the thread id. */
  async start(cwd: string, input?: string, options: StartThreadOptions = {}): Promise<string> {
    const model = options.collaborationMode?.settings?.model?.trim() || models.defaultModel?.value || null;
    const serviceTier = options.serviceTier ?? "default";
    const personality = options.personality ?? "default";
    const result = await socket.request<ThreadStartResponse>("thread/start", {
      cwd,
      ...(model ? { model } : {}),
      ...(options.approvalPolicy ? { approvalPolicy: options.approvalPolicy } : {}),
      ...(options.sandbox ? { sandbox: options.sandbox } : {}),
      ...(options.modelProvider ? { modelProvider: options.modelProvider } : {}),
      ...(options.baseInstructions ? { baseInstructions: options.baseInstructions } : {}),
      ...(options.developerInstructions ? { developerInstructions: options.developerInstructions } : {}),
      ...(serviceTier !== "default" ? { serviceTier } : {}),
      ...(personality !== "default" ? { personality } : {}),
    });

    const thread = result.thread;
    const sandbox = this.#normalizeSandbox(result.sandbox);
    this.updateSettings(thread.id, {
      model: result.model ?? model ?? "",
      reasoningEffort: result.reasoningEffort
        ?? options.collaborationMode?.settings?.reasoning_effort
        ?? DEFAULT_SETTINGS.reasoningEffort,
      serviceTier,
      personality,
      mode: options.collaborationMode?.mode ?? DEFAULT_SETTINGS.mode,
      ...(sandbox ? { sandbox } : {}),
    });
    this.#attachCreatedThread(thread);

    const text = input?.trim();
    if (text) {
      const params = {
        threadId: thread.id,
        input: [codexTextInput(text)],
        ...(options.collaborationMode ? { collaborationMode: options.collaborationMode } : {}),
        serviceTier: serviceTier === "default" ? null : serviceTier,
        ...(personality !== "default" ? { personality } : {}),
      };
      try {
        await socket.request("turn/start", params);
      } catch (error) {
        // Rejections surface to the caller; a dropped connection sends the turn on reconnect.
        if (!(error instanceof ConnectionError)) throw error;
        this.#unsentTurn = { threadId: thread.id, params };
      }
    }
    navigate("/thread/:id", { params: { id: thread.id } });
    return thread.id;
  }

  async fetchCollaborationPresets() {
    try {
      const result = await socket.request<{ data?: CollaborationModeMask[] }>("collaborationMode/list");
      this.#collaborationPresets = result.data ?? [];
    } catch (error) {
      console.warn("Failed to load collaboration presets:", error);
    }
  }

  resolveCollaborationMode(
    mode: ModeKind,
    model: string,
    reasoningEffort?: ReasoningEffort,
  ): CollaborationMode {
    const preset = this.#collaborationPresets.find((p) => p.mode === mode);
    return {
      mode,
      settings: {
        model,
        ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
        ...(preset?.developer_instructions
          ? { developer_instructions: preset.developer_instructions }
          : {}),
      },
    };
  }

  setName(threadId: string, name: string) {
    // Optimistic update
    this.list = this.list.map((t) => (t.id === threadId ? { ...t, name } : t));
    socket.request("thread/name/set", { threadId, name }).catch((error) => {
      console.warn("Failed to rename thread:", error);
    });
  }

  compact(threadId: string) {
    socket.request("thread/compact/start", { threadId }).catch((error) => {
      console.warn("Failed to compact thread:", error);
    });
  }

  archive(threadId: string) {
    socket.unsubscribeThread(threadId);
    socket.request("thread/archive", { threadId }).catch((error) => {
      console.warn("Failed to archive thread:", error);
    });
    this.list = this.list.filter((t) => t.id !== threadId);
    if (this.currentId === threadId) {
      this.currentId = null;
    }
    if (this.#settings.has(threadId)) {
      const next = new Map(this.#settings);
      next.delete(threadId);
      this.#settings = next;
      this.#saveSettings();
    }
  }

  async fork(threadId: string) {
    try {
      const result = await socket.request<{ thread: ThreadSnapshot }>("thread/fork", { threadId });
      this.#attachCreatedThread(result.thread);
      navigate("/thread/:id", { params: { id: result.thread.id } });
    } catch (error) {
      console.warn("Failed to fork thread:", error);
    }
  }

  async rollback(threadId: string, numTurns = 1) {
    try {
      await socket.request("thread/rollback", { threadId, numTurns });
      await this.#resumeThread(threadId);
    } catch (error) {
      console.warn("Failed to roll back thread:", error);
    }
  }

  handleMessage(msg: RpcMessage) {
    if (msg.method === "thread/started") {
      const params = msg.params as { thread: ThreadInfo };
      if (params?.thread) {
        this.#upsertThread(params.thread);
      }
      return;
    }

    if (msg.method === "thread/settings/updated") {
      const params = msg.params as {
        threadId?: string;
        threadSettings?: {
          model?: string;
          serviceTier?: string | null;
          effort?: string | null;
          personality?: Personality | null;
          sandboxPolicy?: unknown;
        };
      };
      const threadId = params?.threadId;
      const settings = params?.threadSettings;
      if (threadId && settings) {
        const sandbox = this.#normalizeSandbox(settings.sandboxPolicy);
        this.updateSettings(threadId, {
          ...(settings.model ? { model: settings.model } : {}),
          ...(settings.effort ? { reasoningEffort: settings.effort } : {}),
          serviceTier: settings.serviceTier ?? "default",
          personality: settings.personality ?? "default",
          ...(sandbox ? { sandbox } : {}),
        });
      }
      return;
    }

    if (msg.method === "thread/name/updated") {
      const params = msg.params as { threadId: string; name: string };
      if (params?.threadId) {
        this.list = this.list.map((t) =>
          t.id === params.threadId ? { ...t, name: params.name } : t,
        );
      }
      return;
    }

    if (msg.method === "thread/status/changed") {
      const params = msg.params as { threadId: string; status: ThreadStatusType };
      if (params?.threadId) {
        this.#threadStatusById = new Map(this.#threadStatusById).set(params.threadId, params.status);
      }
      return;
    }

    if (msg.method === "thread/tokenUsage/updated") {
      const params = msg.params as Record<string, unknown> | undefined;
      const threadId = (params?.threadId as string) || null;
      if (threadId) {
        this.#tokenUsageById = new Map(this.#tokenUsageById).set(threadId, {
          inputTokens: params?.inputTokens as number | undefined,
          outputTokens: params?.outputTokens as number | undefined,
          totalTokens: params?.totalTokens as number | undefined,
        });
      }
      return;
    }

    if (msg.method === "thread/closed") {
      const params = msg.params as { threadId: string };
      if (params?.threadId) {
        this.#threadStatusById = new Map(this.#threadStatusById).set(params.threadId, "NotLoaded");
      }
      return;
    }

    if (msg.method === "thread/archived") {
      const params = msg.params as { threadId: string };
      if (params?.threadId) {
        this.list = this.list.filter((t) => t.id !== params.threadId);
        if (this.currentId === params.threadId) {
          this.currentId = null;
        }
      }
      return;
    }
  }

  async #resumeThread(threadId: string, attempt = 0) {
    this.#clearResumeRetry(threadId);
    try {
      const result = await socket.request<{ thread?: ThreadSnapshot }>("thread/resume", {
        threadId,
        excludeTurns: true,
      });
      if (result.thread) this.#loaded(result.thread);
    } catch (error) {
      if (attempt < RESUME_RETRY_DELAYS.length && this.#isTransientResumeError(error)) {
        const timer = setTimeout(() => {
          this.#resumeRetryTimers.delete(threadId);
          void this.#resumeThread(threadId, attempt + 1);
        }, RESUME_RETRY_DELAYS[attempt]);
        this.#resumeRetryTimers.set(threadId, timer);
        return;
      }
      // A dropped connection resumes again on reconnect; anything else is reported.
      if (!(error instanceof ConnectionError)) {
        const failure = error instanceof Error ? error : new Error(String(error));
        for (const handler of this.#resumedHandlers) handler(threadId, failure);
      }
    }
  }

  #clearResumeRetry(threadId: string) {
    const timer = this.#resumeRetryTimers.get(threadId);
    if (!timer) return;
    clearTimeout(timer);
    this.#resumeRetryTimers.delete(threadId);
  }

  #isTransientResumeError(error: unknown): boolean {
    const message = this.#getErrorMessage(error).toLowerCase();
    return message.includes("rollout") && (
      message.includes("empty") ||
      message.includes("failed to read") ||
      message.includes("session metadata")
    );
  }

  #reattachResumedThreads() {
    const threadIds = new Set(socket.subscribedThreadIds());
    if (this.currentId) {
      threadIds.add(this.currentId);
    }

    for (const threadId of threadIds) {
      void this.#resumeThread(threadId);
    }
  }

  /** Records a thread's metadata and notifies `onResumed` handlers. New threads join the list. */
  #loaded(thread: ThreadSnapshot, isNew = false) {
    const { turns: _turns, ...info } = thread;
    this.#infoById = new Map(this.#infoById).set(info.id, info);
    if (isNew || this.list.some((candidate) => candidate.id === info.id)) this.#upsertThread(info);
    for (const handler of this.#resumedHandlers) handler(info.id, null);
  }

  #upsertThread(thread: ThreadInfo) {
    const index = this.list.findIndex((candidate) => candidate.id === thread.id);
    if (index < 0) {
      this.list = [thread, ...this.list];
      return;
    }
    const list = [...this.list];
    list[index] = { ...list[index], ...thread };
    this.list = list;
  }

  #attachCreatedThread(thread: ThreadSnapshot) {
    if (this.currentId && this.currentId !== thread.id) socket.unsubscribeThread(this.currentId);
    this.currentId = thread.id;
    socket.subscribeThread(thread.id);
    this.#loaded(thread, true);
  }

  #sendUnsentTurn() {
    const unsent = this.#unsentTurn;
    if (!unsent) return;
    this.#unsentTurn = null;
    socket.request("turn/start", unsent.params).catch((error) => {
      if (error instanceof ConnectionError) this.#unsentTurn = unsent;
      else console.warn("Failed to send first turn:", error);
    });
  }

  #normalizeSandbox(input: unknown): SandboxMode | null {
    if (!input) return null;
    if (typeof input === "string") {
      if (input === "read-only" || input === "workspace-write" || input === "danger-full-access") {
        return input;
      }
      const lower = input.toLowerCase();
      if (lower.includes("readonly")) return "read-only";
      if (lower.includes("workspace")) return "workspace-write";
      if (lower.includes("danger") || lower.includes("full")) return "danger-full-access";
      return null;
    }
    if (typeof input === "object") {
      const type = (input as { type?: string }).type;
      if (!type) return null;
      if (type === "readOnly") return "read-only";
      if (type === "workspaceWrite") return "workspace-write";
      if (type === "dangerFullAccess") return "danger-full-access";
      return this.#normalizeSandbox(type);
    }
    return null;
  }

  #getErrorMessage(error: unknown): string {
    if (error instanceof Error && error.message.trim()) return error.message;
    if (typeof error === "string" && error.trim()) return error;
    if (error && typeof error === "object") {
      const message = (error as { message?: unknown }).message;
      if (typeof message === "string" && message.trim()) return message;
    }
    return "Failed to start thread";
  }

  #loadSettings() {
    try {
      const saved = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!saved) return;
      const data = JSON.parse(saved) as Record<string, ThreadSettings>;
      const next = new Map<string, ThreadSettings>();
      for (const [threadId, settings] of Object.entries(data)) {
        if (!threadId) continue;
        next.set(threadId, { ...DEFAULT_SETTINGS, ...settings });
      }
      this.#settings = next;
    } catch {
      // ignore
    }
  }

  #saveSettings() {
    try {
      const data: Record<string, ThreadSettings> = {};
      for (const [threadId, settings] of this.#settings) {
        data[threadId] = settings;
      }
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(data));
    } catch {
      // ignore
    }
  }
}

function getStore(): ThreadsStore {
  const global = globalThis as Record<string, unknown>;
  if (!global[STORE_KEY]) {
    const store = new ThreadsStore();
    global[STORE_KEY] = store;
    socket.onMessage((msg) => store.handleMessage(msg));
  }
  return global[STORE_KEY] as ThreadsStore;
}

export const threads = getStore();
