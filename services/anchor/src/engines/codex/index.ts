import {
  DEFAULT_OPTIONS,
  type AccountView,
  type Answer,
  type Message,
  type MessageKind,
  type ModelOption,
  type Role,
  type Skill,
  type TaskOptions,
  type TaskSummary,
} from "../../../../../shared/api";
import { isRecord, type JsonObject as Json } from "../../../../../shared/json";
import { onAppServerMessage, requestAppServer, respondToAppServer } from "../../app-server";
import type { AgentAccess, Engine, TaskEvent, TaskPage, TaskSpec, TurnOptions } from "../../engine";
import { INTERNET } from "../../rpc/projects";
import { listTools } from "../../rpc/tools";
import { answerResult, errorNotice, messageFromItem, requestFrom, str, turnFromSnapshot, turnOutcome, turnStatus } from "./items";

const PAGE_SIZE = 20;
const SANDBOX = { "read-only": "readOnly", "workspace-write": "workspaceWrite" } as const;

/** Codex's app-server as a Zane engine: the gold standard the others are measured against. */
export class CodexEngine implements Engine {
  #listeners: ((event: TaskEvent) => void)[] = [];
  /** Requests waiting on the user, by Zane request id. */
  #pending = new Map<string, { taskId: string; rpcId: string | number; method: string; params: Json }>();
  /** Each task's running turn. */
  #running = new Map<string, string>();
  /** Running commands, so "waiting for output" can name them, and what was typed into them. */
  #commands = new Map<string, { command: string; typed: string }>();
  #summaries = new Map<string, TaskSummary>();
  #presets: Promise<Json[]> | null = null;

  constructor() {
    onAppServerMessage((message) => this.handle(message));
  }

  onEvent(listener: (event: TaskEvent) => void): void {
    this.#listeners.push(listener);
  }

  async listTasks({ path, cursor, limit = 50 }: { path?: string; cursor?: string | null; limit?: number }) {
    const page = await requestAppServer<{ data?: Json[]; nextCursor?: string | null }>("thread/list", {
      cursor: cursor ?? null, limit, sortKey: "updated_at", ...(path ? { cwd: path } : {}),
    });
    return { tasks: (page.data ?? []).map((thread) => this.#remember(thread)), nextCursor: page.nextCursor ?? null };
  }

  async readTask(taskId: string) {
    const { thread } = await requestAppServer<{ thread: Json }>("thread/read", { threadId: taskId, includeTurns: false });
    return this.#remember(thread);
  }

  async openTask(taskId: string, agentFor: (cwd: string) => Promise<AgentAccess>) {
    const task = await this.readTask(taskId);
    let resumed: Json;
    try {
      resumed = await resume(taskId, false, await agentConfig(await agentFor(task.cwd)));
    } catch (err) {
      // A task with no turns yet isn't on disk, so Codex can't resume it; it can still read it.
      if (!(err instanceof Error && /no rollout found/i.test(err.message))) throw err;
      return { task, options: optionsFrom({}), turns: [], olderCursor: null };
    }
    const page = await this.#turns(taskId, null);
    const running = page.turns.findLast((turn) => turn.status === "running");
    if (running) {
      this.#running.set(taskId, running.id);
      // Stored history lacks what's still in progress; only the live thread has it.
      const live = await resume(taskId, true);
      const turns = isRecord(live.thread) && Array.isArray(live.thread.turns) ? live.thread.turns.filter(isRecord) : [];
      const current = turnFromSnapshot(turns.find((turn) => turn.id === running.id) ?? {});
      if (current) page.turns[page.turns.indexOf(running)] = current;
    }
    return { task: this.#remember(resumed.thread), options: optionsFrom(resumed), ...page };
  }

  olderTurns(taskId: string, cursor: string): Promise<TaskPage> {
    return this.#turns(taskId, cursor);
  }

  async startTask(spec: TaskSpec) {
    const { options } = spec;
    const started = await requestAppServer<Json>("thread/start", {
      cwd: spec.cwd,
      approvalPolicy: "on-request",
      sandbox: options.sandbox,
      ...(options.model ? { model: options.model } : {}),
      ...(spec.instructions ? { developerInstructions: spec.instructions } : {}),
      ...(options.serviceTier !== "default" ? { serviceTier: options.serviceTier } : {}),
      ...(options.personality !== "default" ? { personality: options.personality } : {}),
      config: await agentConfig(spec),
    });
    const thread = isRecord(started.thread) ? started.thread : {};
    if (spec.title) await requestAppServer("thread/name/set", { threadId: thread.id, name: spec.title });
    const task = this.#remember(spec.title ? { ...thread, name: spec.title } : thread);
    return { task, options: optionsFrom(started, options) };
  }

  async send(taskId: string, input: { text: string; images: string[]; clientId: string }, options?: TurnOptions): Promise<string> {
    const content = [
      ...(input.text ? [{ type: "text", text: input.text, text_elements: [] }] : []),
      ...input.images.map((path) => ({ type: "localImage", path })),
    ];
    const running = this.#running.get(taskId);
    if (running) {
      const steered = await requestAppServer<{ turnId?: string }>("turn/steer", {
        threadId: taskId, input: content, expectedTurnId: running, clientUserMessageId: input.clientId,
      });
      return steered.turnId ?? running;
    }
    const started = await requestAppServer<{ turn: { id: string } }>("turn/start", {
      threadId: taskId, input: content, clientUserMessageId: input.clientId, approvalPolicy: "on-request",
      ...(options ? await this.#turnOptions(options) : {}),
    });
    this.#running.set(taskId, started.turn.id);
    return started.turn.id;
  }

  async stop(taskId: string): Promise<void> {
    // A turn started before Anchor did isn't known here; its stored history says if one runs.
    const turnId = this.#running.get(taskId)
      ?? (await this.#turns(taskId, null).catch(() => null))?.turns.findLast((turn) => turn.status === "running")?.id;
    if (turnId) await requestAppServer("turn/interrupt", { threadId: taskId, turnId });
  }

  async delete(taskId: string): Promise<void> {
    await requestAppServer("thread/delete", { threadId: taskId });
    this.#forget(taskId);
  }

  async answer(taskId: string, requestId: string, answer: Answer): Promise<void> {
    const pending = this.#pending.get(requestId);
    if (!pending || pending.taskId !== taskId) throw new Error("That request was already answered.");
    respondToAppServer(pending.rpcId, { result: answerResult(pending.method, pending.params, answer) });
    this.#pending.delete(requestId);
    this.#emit({ type: "resolved", taskId, requestId });
  }

  // Models, skills, files and the account

  async models(): Promise<ModelOption[]> {
    const { data = [] } = await requestAppServer<{ data?: Json[] }>("model/list", {});
    return data.filter((model) => !model.hidden).map((model) => ({
      value: str(model.id),
      label: str(model.displayName) || str(model.id),
      supportedReasoningEfforts: list(model.supportedReasoningEfforts).map((effort) => str(effort.reasoningEffort)).filter(Boolean),
      defaultReasoningEffort: str(model.defaultReasoningEffort) || undefined,
      serviceTiers: list(model.serviceTiers).map((tier) => ({ id: str(tier.id), name: str(tier.name) || str(tier.id), description: str(tier.description) || undefined })),
      supportsPersonality: model.supportsPersonality === true,
      isDefault: model.isDefault === true,
    }));
  }

  async skills(cwd: string): Promise<Skill[]> {
    const { data = [] } = await requestAppServer<{ data?: Json[] }>("skills/list", { cwds: [cwd] });
    return data.flatMap((entry) => list(entry.skills))
      .filter((skill) => skill.enabled !== false)
      .map((skill) => ({ name: str(skill.name), description: str(skill.description) || undefined }));
  }

  async searchFiles(cwd: string, query: string): Promise<string[]> {
    const { files = [] } = await requestAppServer<{ files?: Json[] }>("fuzzyFileSearch", { query, roots: [cwd], cancellationToken: null });
    return files.map((file) => str(file.path));
  }

  async account(): Promise<AccountView> {
    const [account, limits, usage] = await Promise.all(
      ["account/read", "account/rateLimits/read", "account/usage/read"].map((method) => requestAppServer(method, {}).catch(() => null)),
    );
    return { account, limits, usage } as AccountView;
  }

  async resetLimits(creditId?: string): Promise<string> {
    const result = await requestAppServer<Json>("account/rateLimitResetCredit/consume", { idempotencyKey: crypto.randomUUID(), ...(creditId ? { creditId } : {}) });
    return str(result.outcome);
  }

  // Codex → events

  /** Every message from Codex comes through here. */
  handle(message: Json): void {
    const method = str(message.method);
    const params = isRecord(message.params) ? message.params : {};
    if (method === "zane/codex/disconnected") {
      // Turns go on in the daemon, but these requests' ids belonged to the old connection.
      for (const [requestId, { taskId }] of this.#pending) this.#emit({ type: "resolved", taskId, requestId });
      this.#pending.clear();
      return;
    }
    if (method === "zane/codex/reconnected") {
      this.#running.clear();
      this.#emit({ type: "reset" });
      return;
    }
    const taskId = str(params.threadId);
    if (message.id != null && method) return this.#request(method, message.id as string | number, params, taskId);
    if (!method) return;
    const turn = isRecord(params.turn) ? params.turn : {};
    const turnId = str(params.turnId) || str(turn.id) || this.#running.get(taskId) || "";
    const show = (message: Message) => this.#emit({ type: "message", taskId, turnId, message });
    const delta = (role: Role, kind?: MessageKind, text = str(params.delta)) => {
      const messageId = str(params.itemId);
      if (messageId && text) this.#emit({ type: "delta", taskId, turnId, messageId, role, kind, text });
    };
    const item = isRecord(params.item) ? params.item : null;

    switch (method) {
      case "account/updated":
      case "account/rateLimits/updated":
        this.#emit({ type: "account" });
        break;
      case "thread/started":
        if (isRecord(params.thread)) this.#emit({ type: "summary", task: this.#remember(params.thread) });
        break;
      case "thread/deleted":
        this.#forget(taskId);
        break;
      case "thread/status/changed":
      case "thread/name/updated": {
        const known = this.#summaries.get(taskId);
        if (!known) break;
        const task = method === "thread/name/updated"
          ? { ...known, title: str(params.name) || known.title }
          : { ...known, state: taskState(params.status), updatedAt: Math.floor(Date.now() / 1000) };
        this.#summaries.set(taskId, task);
        this.#emit({ type: "summary", task });
        break;
      }
      case "turn/started": {
        this.#running.set(taskId, turnId);
        const startedAt = typeof turn.startedAt === "number" ? turn.startedAt * 1000 : Date.now();
        this.#emit({ type: "turn", taskId, turnId, status: "running", startedAt });
        break;
      }
      case "turn/completed": {
        if (this.#running.get(taskId) === turnId) this.#running.delete(taskId);
        const status = turnStatus(turn.status) ?? "completed";
        this.#emit({ type: "turn", taskId, turnId, status });
        const outcome = turnOutcome(turnId, status, turn.error);
        if (outcome) show(outcome);
        break;
      }
      case "item/started":
      case "item/completed": {
        if (!item) break;
        const id = str(item.id);
        if (item.type === "commandExecution" && method === "item/started") this.#commands.set(id, { command: str(item.command), typed: "" });
        if (method === "item/completed") {
          this.#commands.delete(id);
          this.#emit({ type: "remove", taskId, messageId: `terminal-wait-${id}` });
        }
        const parsed = messageFromItem(item);
        if (parsed) show(method === "item/started" ? { ...parsed, streaming: true } : parsed);
        // Nothing to show (empty reasoning): drop whatever its deltas made.
        else if (method === "item/completed" && id) this.#emit({ type: "remove", taskId, messageId: id });
        break;
      }
      case "item/agentMessage/delta": delta("assistant"); break;
      case "item/commandExecution/outputDelta": delta("tool", "command"); break;
      case "item/fileChange/outputDelta": delta("tool", "file"); break;
      case "item/mcpToolCall/progress": delta("tool", "mcp", `${str(params.message)}\n`); break;
      case "item/plan/delta": delta("tool", "plan"); break;
      case "item/reasoning/summaryTextDelta": delta("assistant", "reasoning"); break;
      case "item/reasoning/summaryPartAdded":
        if (typeof params.summaryIndex === "number" && params.summaryIndex > 0) delta("assistant", "reasoning", "\n\n");
        break;
      case "item/commandExecution/terminalInteraction": {
        const itemId = str(params.itemId);
        const command = this.#commands.get(itemId) ?? { command: "", typed: "" };
        const stdin = str(params.stdin).replace(/\r?\n$/, "");
        if (!stdin) {
          const text = command.command ? `(waiting for ${command.command})` : "(waiting for command output)";
          show({ id: `terminal-wait-${itemId}`, role: "tool", kind: "wait", text });
          break;
        }
        command.typed += `${stdin}\n`;
        this.#commands.set(itemId, command);
        this.#emit({ type: "remove", taskId, messageId: `terminal-wait-${itemId}` });
        show({ id: `terminal-${itemId}`, role: "tool", kind: "terminal", text: command.typed });
        break;
      }
      case "turn/diff/updated":
        if (typeof params.diff === "string") show({ id: `diff-${turnId}`, role: "tool", kind: "diff", text: params.diff });
        break;
      case "error": {
        const error = isRecord(params.error) ? str(params.error.message) : str(params.error);
        show(errorNotice(turnId, str(params.message) || error || "Unknown error"));
        break;
      }
      case "deprecationNotice":
      case "configWarning":
      case "model/rerouted": {
        const text = method === "model/rerouted"
          ? `Model changed from ${str(params.fromModel)} to ${str(params.toModel)}${str(params.reason) ? `: ${str(params.reason)}` : ""}`
          : [str(params.message) || str(params.summary), str(params.details)].filter(Boolean).join("\n");
        show({ id: `${method}-${turnId}-${text}`, role: "tool", kind: "warning", text: text || "Unknown warning" });
        break;
      }
      case "serverRequest/resolved":
        for (const [requestId, pending] of this.#pending) {
          if (String(pending.rpcId) !== String(params.requestId)) continue;
          this.#pending.delete(requestId);
          this.#emit({ type: "resolved", taskId: pending.taskId, requestId });
        }
        break;
    }
  }

  /**
   * Codex asking its clients something. The daemon asks every client attached to the task and takes
   * the first answer, so Zane answers only what the user can: approvals and questions. The rest
   * (dynamic tools, sign-in, attestation) belongs to the client that set them up.
   */
  #request(method: string, rpcId: string | number, params: Json, taskId: string): void {
    if (method === "currentTime/read") {
      respondToAppServer(rpcId, { result: { currentTimeAt: Math.floor(Date.now() / 1000) } });
      return;
    }
    const request = requestFrom(method, rpcId, params);
    if (!request || !taskId) return;
    this.#pending.set(request.id, { taskId, rpcId, method, params });
    this.#emit({ type: "request", taskId, turnId: str(params.turnId) || null, request });
  }

  // Helpers

  #emit(event: TaskEvent): void {
    for (const listener of this.#listeners) listener(event);
  }

  /** Drops what's known of a deleted task, once, and says so. */
  #forget(taskId: string): void {
    const known = this.#summaries.delete(taskId);
    this.#running.delete(taskId);
    for (const [requestId, pending] of this.#pending) if (pending.taskId === taskId) this.#pending.delete(requestId);
    if (known) this.#emit({ type: "deleted", taskId });
  }

  #remember(thread: unknown): TaskSummary {
    const task = summaryOf(isRecord(thread) ? thread : {});
    this.#summaries.set(task.id, task);
    return task;
  }

  async #turns(taskId: string, cursor: string | null): Promise<TaskPage> {
    try {
      const page = await requestAppServer<{ data?: Json[]; nextCursor?: string | null }>("thread/turns/list", {
        threadId: taskId, cursor, limit: PAGE_SIZE, sortDirection: "desc", itemsView: "full",
      });
      return { turns: (page.data ?? []).flatMap((turn) => turnFromSnapshot(turn) ?? []).reverse(), olderCursor: page.nextCursor ?? null };
    } catch (err) {
      // A task has no stored history until its first message lands.
      if (err instanceof Error && err.message.includes("not materialized")) return { turns: [], olderCursor: null };
      throw err;
    }
  }

  async #turnOptions(options: TurnOptions): Promise<Json> {
    return {
      ...(options.model ? { model: options.model } : {}),
      effort: options.reasoningEffort,
      serviceTier: options.serviceTier === "default" ? null : options.serviceTier,
      ...(options.personality !== "default" ? { personality: options.personality } : {}),
      sandboxPolicy: { type: SANDBOX[options.sandbox], networkAccess: options.network },
      ...(options.model ? { collaborationMode: await this.#collaborationMode(options) } : {}),
    };
  }

  /** Plan or code mode, with the instructions Codex ships for it. */
  async #collaborationMode(options: TaskOptions): Promise<Json> {
    this.#presets ??= requestAppServer<{ data?: Json[] }>("collaborationMode/list").then((r) => r.data ?? [], () => []);
    const preset = (await this.#presets).find((p) => p.mode === options.mode);
    return {
      mode: options.mode,
      settings: {
        model: options.model,
        reasoning_effort: options.reasoningEffort,
        ...(str(preset?.developer_instructions) ? { developer_instructions: str(preset?.developer_instructions) } : {}),
      },
    };
  }
}

/**
 * Attaches to live events, retrying while Codex writes the rollout. Request turns for a live snapshot.
 * `config` only applies if this loads the thread: Codex doesn't store a thread's config with it.
 */
async function resume(taskId: string, turns = false, config?: Json): Promise<Json> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await requestAppServer<Json>("thread/resume", { threadId: taskId, excludeTurns: !turns, ...(config ? { config } : {}) });
    } catch (err) {
      const transient = err instanceof Error && /rollout/i.test(err.message) && /empty|failed to read|session metadata/i.test(err.message);
      if (!transient || attempt >= 4) throw err;
      await Bun.sleep(100 * 2 ** attempt);
    }
  }
}

/**
 * An agent's thread config: every installed app and Mac MCP server it wasn't given is off, and
 * Anchor's own MCP server is on. Other tasks get none.
 */
async function agentConfig({ tools, zane }: AgentAccess): Promise<Json | undefined> {
  if (!tools) return undefined;
  // Codex's web search runs on OpenAI's side, past the sandbox, so the Internet tool must gate it too.
  const off: Json = { ...toolsOff(tools, await listTools()), web_search: tools.includes(INTERNET) ? "cached" : "disabled" };
  if (!zane) return off;
  // Long enough for delegate_task's wait, which ends before this.
  const server = { url: zane.url, http_headers: { Authorization: `Bearer ${zane.token}` }, default_tools_approval_mode: "approve", tool_timeout_sec: 900 };
  return { ...off, mcp_servers: { ...(off.mcp_servers as Json), zane: server } };
}

/**
 * Thread config that switches off every installed app and Mac MCP server an agent wasn't given, and
 * on the Mac servers it was: they're off in Codex's config, so other tasks never get them.
 */
export function toolsOff(allowed: string[], { tools, appIds }: Awaited<ReturnType<typeof listTools>>): Json {
  const given = tools.filter((tool) => allowed.includes(tool.name));
  const keep = new Set(given.flatMap((tool) => tool.appIds));
  const off = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, { enabled: false }]));
  return {
    apps: off(appIds.filter((id) => !keep.has(id))),
    mcp_servers: {
      ...off(tools.flatMap((tool) => (tool.mcpServer && !given.includes(tool) ? [tool.mcpServer] : []))),
      ...Object.fromEntries(allowed.filter((name) => name.startsWith("mac:")).map((name) => [name.slice(4), { enabled: true }])),
    },
  };
}

function summaryOf(thread: Json): TaskSummary {
  const git = isRecord(thread.gitInfo) ? thread.gitInfo : {};
  const branch = str(git.branch);
  const repo = str(git.originUrl).replace(/\.git$/, "").split(/[/:]/).filter(Boolean).pop();
  return {
    id: str(thread.id),
    title: str(thread.name) || str(thread.preview),
    cwd: str(thread.cwd),
    updatedAt: Number(thread.updatedAt) || 0,
    state: taskState(thread.status),
    ...(branch ? { branch } : {}),
    ...(repo ? { repo } : {}),
  };
}

function taskState(status: unknown): TaskSummary["state"] {
  if (!isRecord(status) || status.type !== "active") return "idle";
  return Array.isArray(status.activeFlags) && status.activeFlags.length ? "waiting" : "working";
}

/** The options Codex reports for a task, over `fallback` for what it doesn't report. */
function optionsFrom(response: Json, fallback: TaskOptions = DEFAULT_OPTIONS): TaskOptions {
  const sandbox = isRecord(response.sandbox) ? str(response.sandbox.type) : str(response.sandbox);
  const mode = isRecord(response.collaborationMode) ? str(response.collaborationMode.mode) : "";
  return {
    model: str(response.model) || fallback.model,
    reasoningEffort: str(response.reasoningEffort) || fallback.reasoningEffort,
    serviceTier: str(response.serviceTier) || fallback.serviceTier,
    personality: fallback.personality,
    sandbox: sandbox ? (/read/i.test(sandbox) ? "read-only" : "workspace-write") : fallback.sandbox,
    mode: mode === "plan" ? "plan" : fallback.mode,
  };
}

function list(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}
