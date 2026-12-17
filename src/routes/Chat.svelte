<script lang="ts">
  import { untrack } from "svelte";

  import { DEFAULT_OPTIONS, EVENTS } from "../../shared/api";
  import { config } from "../lib/config.svelte";
  import { navigate, route } from "../router";
  import { taskOwner } from "../lib/home";
  import { projects } from "../lib/projects.svelte";
  import { chatBlocks, latestThought, type ChatBlock } from "../lib/labels";
  import { models } from "../lib/models.svelte";
  import { replyOptions } from "../lib/runtime-controls";
  import { whenLabel } from "../../shared/schedules";
  import { socket } from "../lib/socket.svelte";
  import { tasks } from "../lib/tasks.svelte";
  import type { Answer, Delegations, Skill, TaskOptions, TaskSummary, Wakeup } from "../lib/types";
  import AgentGlyph from "../lib/components/AgentGlyph.svelte";
  import FolderIcon from "../lib/components/FolderIcon.svelte";
  import ApprovalCard from "../lib/components/ApprovalCard.svelte";
  import Composer from "../lib/components/Composer.svelte";
  import ComposerOptions from "../lib/components/ComposerOptions.svelte";
  import DiffCard from "../lib/components/DiffCard.svelte";
  import Message from "../lib/components/Message.svelte";
  import PlanCard from "../lib/components/PlanCard.svelte";
  import QuestionCard from "../lib/components/QuestionCard.svelte";
  import Steps from "../lib/components/Steps.svelte";
  import SubagentBubble from "../lib/components/SubagentBubble.svelte";
  import ToolInputCard from "../lib/components/ToolInputCard.svelte";
  import TopBar from "../lib/components/TopBar.svelte";
  import WorkedLine from "../lib/components/WorkedLine.svelte";

  let optionsOpen = $state(false);
  let skills = $state<Skill[]>([]);
  /** When the task's agent will continue it. */
  let wakeups = $state<Wakeup[]>([]);
  let delegations = $state<Delegations>({ from: null, active: [] });
  let error = $state<string | null>(null);
  let loadingOlder = $state(false);
  /** Options changed here, sent with the next message. */
  let picks = $state<Partial<TaskOptions>>({});

  const taskId = $derived(route.params.id ?? "");
  const view = $derived(tasks.current?.task.id === taskId ? tasks.current : null);
  const task = $derived(view?.task ?? tasks.list.find((t) => t.id === taskId) ?? null);
  const owner = $derived(task ? taskOwner(task, projects.list) : null);
  const agent = $derived(owner?.name ?? "Task");
  const messages = $derived(view?.messages ?? []);
  const request = $derived(view?.requests[0]);
  const working = $derived(view?.task.state !== "idle" && !!view);
  /** An opened task can come without its title; the list or its first message has it. */
  function confirmDelete() {
    if (!task) return;
    const title = task.title || tasks.list.find((t) => t.id === taskId)?.title || messages.find((m) => m.role === "user")?.text.slice(0, 80) || "";
    tasks.confirming = { ...task, title };
  }

  // Deleted here or anywhere else: go back where we came from.
  $effect(() => {
    if (!tasks.deleted.has(taskId)) return;
    if (history.length > 1) history.back();
    else navigate("/app");
  });

  const blocks = $derived(chatBlocks(messages, new Set(view?.requests.flatMap((r) => r.messageId ?? []))));
  const lastPlan = $derived(messages.findLastIndex((m) => m.kind === "plan"));
  /** A plan is answered once anything was said after it. */
  const planAnswered = $derived(messages.slice(lastPlan + 1).some((m) => m.role === "user"));
  const base = $derived(view?.options ?? DEFAULT_OPTIONS);
  const changes = $derived(replyOptions(base, picks, models.options));
  const settings = $derived({ ...base, ...changes });

  $effect(() => {
    // Opening resets what was picked for the last task.
    picks = {};
    error = null;
    skills = [];
    wakeups = [];
    delegations = { from: null, active: [] };
    const id = taskId;
    if (id) untrack(() => void tasks.open(id));
    return () => tasks.close();
  });

  $effect(() => {
    // Skills belong to the task's folder; refetch when the task or the connection changes.
    if (socket.status !== "connected" || !taskId) return;
    const id = taskId;
    socket.request("zane.task.skills", { taskId: id })
      .then((result) => { if (taskId === id) skills = result.skills; })
      .catch(() => {});
  });

  $effect(() => {
    if (socket.status !== "connected" || !taskId) return;
    const id = taskId;
    const load = () => socket.request("zane.wakeups.list", { taskId: id })
      .then((result) => { if (taskId === id) wakeups = result.wakeups; })
      .catch(() => {});
    void load();
    return socket.onMessage((message) => {
      if (message.method === EVENTS.wakeupsChanged && (message.params as { taskId?: string })?.taskId === id) void load();
    });
  });

  $effect(() => {
    if (socket.status !== "connected" || !taskId) return;
    const id = taskId;
    const load = () => socket.request("zane.delegations.get", { taskId: id })
      .then((result) => { if (taskId === id) delegations = result; })
      .catch(() => {});
    void load();
    return socket.onMessage(({ method, params }) => {
      if (method === EVENTS.delegationsChanged && (params as { taskId?: string })?.taskId === id) void load();
      // A delegated task finishing or needing the user changes what's shown.
      if (method === EVENTS.tasksChanged && delegations.active.some((d) => d.taskId === (params as { task: TaskSummary }).task.id)) void load();
    });
  });

  const openTask = (id: string) => navigate("/thread/:id", { params: { id } });
  const blockKey = (block: ChatBlock) => (block.kind === "message" ? block.message.id : block.id);

  // Keep the newest message in view as the transcript grows.
  function autoscroll(node: HTMLElement) {
    // A long tool form needs its first field in view while the user fills it out.
    if (request?.input) return;
    void blocks.length;
    void messages.at(-1)?.text;
    node.scrollTop = node.scrollHeight;
  }

  async function searchFiles(query: string) {
    const { files } = await socket.request("zane.task.files", { taskId, query });
    return files;
  }

  /** Runs a task action, showing what went wrong if it fails. */
  function attempt(action: Promise<unknown>, failed: string) {
    error = null;
    action.catch((err) => (error = err instanceof Error ? err.message : failed));
  }

  async function send(text: string, images: string[] = []) {
    error = null;
    const submitted = picks;
    await tasks.send(text, images, changes);
    if (picks === submitted) picks = {};
  }

  function answer(answer: Answer) {
    if (request) attempt(tasks.answer(request.id, answer), "Couldn't answer.");
  }

  function approvePlan() {
    picks = { ...picks, mode: "code" };
    attempt(send("Approved. Proceed with implementation."), "Couldn’t approve the plan.");
  }

  function older() {
    loadingOlder = true;
    attempt(tasks.older().finally(() => (loadingOlder = false)), "Couldn't load earlier messages.");
  }
</script>

<svelte:head>
  <title>{agent} · Zane</title>
</svelte:head>

<div class="chat">
  <TopBar back="/app" title={agent} subtitle={owner?.agent ? owner.project?.name : task?.branch ?? task?.cwd} divider>
    {#snippet lead()}
      {#if owner?.agent}<AgentGlyph name={agent} size={40} />{:else}<FolderIcon size={40} />{/if}
    {/snippet}
    {#snippet trailing()}
      <button class="bin" type="button" aria-label="Delete task" disabled={!task} onclick={confirmDelete}>
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><polyline points="4 7 20 7" /><path d="M10 11v6M14 11v6" /><path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" /><path d="M9 7V4h6v3" /></svg>
      </button>
    {/snippet}
  </TopBar>

  <div class="transcript" {@attach autoscroll}>
    {#if view?.olderCursor}
      <button class="quiet" type="button" disabled={loadingOlder} onclick={older}>
        {loadingOlder ? "Loading…" : "Load earlier"}
      </button>
    {/if}

    {#if delegations.from}
      <p class="wakeup">
        From {delegations.from.agent} ·
        <button class="quiet" type="button" onclick={() => openTask(delegations.from!.taskId)}>Open</button>
      </p>
    {/if}

    {#if !blocks.length}
      <p class="empty">
        {#if tasks.error}
          Couldn't load this task: {tasks.error}
          <button class="quiet" type="button" onclick={() => tasks.open(taskId)}>Retry</button>
        {:else}
          {view ? "No messages yet." : "Loading…"}
        {/if}
      </p>
    {/if}

    {#snippet chatBlock(block: ChatBlock)}
      {#if block.kind === "steps"}
        <Steps steps={block.steps} />
      {:else if block.kind === "agent"}
        <SubagentBubble agent={block.agent} onOpen={openTask} />
      {:else if block.kind === "worked"}
        <WorkedLine durationMs={block.durationMs} files={block.files} added={block.added} removed={block.removed}>
          {#each block.blocks as inner (blockKey(inner))}{@render chatBlock(inner)}{/each}
        </WorkedLine>
      {:else if block.message.kind === "plan"}
        <PlanCard
          message={block.message}
          disabled={working || !socket.isHealthy}
          latest={block.message.id === messages[lastPlan]?.id}
          answered={planAnswered}
          onApprove={approvePlan}
        />
      {:else if block.message.kind === "diff"}
        <DiffCard diff={block.message.text} />
      {:else}
        <Message message={block.message} {taskId} />
      {/if}
    {/snippet}

    {#each blocks as block (blockKey(block))}
      {@render chatBlock(block)}
    {/each}

    <!-- Why an agent will come back matters as much as when, so the note is always shown. -->
    {#each wakeups as wakeup (wakeup.id)}
      <div class="wakeup">
        <p>
          Continues {whenLabel(wakeup.at)} ·
          <button class="quiet" type="button" onclick={() => attempt(socket.request("zane.wakeups.cancel", { taskId, id: wakeup.id }), "Couldn't cancel.")}>Cancel</button>
        </p>
        <p class="note">{wakeup.note}</p>
      </div>
    {/each}

    {#each delegations.active as delegated (delegated.taskId)}
      <p class="working">
        <span class="shimmer" aria-hidden="true">●</span>
        <span>
          {delegated.agent} {delegated.state === "waiting" ? "needs you" : "is working"} ·
          <button class="quiet" type="button" onclick={() => openTask(delegated.taskId)}>Open</button>
        </span>
      </p>
    {/each}

    {#if request?.input}
      {#key request.id}
        {@const requestId = request.id}
        <ToolInputCard input={request.input} onAnswer={(response) => tasks.answer(requestId, response)} />
      {/key}
    {:else if request?.approval}
      <ApprovalCard
        approval={request.approval}
        onAllow={(always) => answer({ decision: always ? "allowAlways" : "allow" })}
        onDeny={() => answer({ decision: "deny" })}
        onStop={() => answer({ decision: "stop" })}
      />
    {:else if request?.questions}
      {#key request.id}
        <QuestionCard request={{ questions: request.questions }} onAnswer={(answers) => answer({ answers })} />
      {/key}
    {:else if working}
      <p class="working"><span class="shimmer" aria-hidden="true">●</span> {latestThought(messages) ?? "Working…"}</p>
    {/if}

    {#if error || socket.status === "reconnecting" || socket.status === "error"}
      <p class="failed" role="alert">
        {error ?? (socket.status === "reconnecting" ? "Reconnecting…" : socket.error)}
        {#if socket.status === "error"}
          <button class="quiet" type="button" onclick={() => socket.connect(config.url)}>Retry</button>
        {/if}
      </p>
    {/if}
  </div>

  <div class="composer">
    {#key taskId}
      <Composer
        label="Message this task"
        placeholder={working ? "Steer this task" : "Reply or ask for more"}
        ready={socket.status === "connected" && !!view}
        running={working}
        {skills}
        {searchFiles}
        onSend={send}
        onStop={() => attempt(tasks.stop(), "Couldn't stop the task.")}
        onOptions={() => (optionsOpen = true)}
      />
    {/key}
  </div>
</div>

<ComposerOptions
  open={optionsOpen}
  {settings}
  models={models.options}
  onChange={(update) => (picks = { ...picks, ...update })}
  onClose={() => (optionsOpen = false)}
/>

<style>
  .chat {
    height: 100%;
    max-width: var(--app-max-width);
    margin: 0 auto;
    display: flex;
    flex-direction: column;
  }

  .transcript {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 18px var(--space-md) 12px;
  }

  /* Sits just above the home indicator, like Home's. */
  .composer {
    padding: var(--space-sm) var(--space-md) max(var(--space-md), env(safe-area-inset-bottom));
  }

  .empty,
  .working,
  .wakeup,
  .failed {
    margin: 0;
    color: var(--muted);
    font-size: var(--text-md);
  }

  .failed {
    color: var(--red);
  }

  .working {
    display: flex;
    gap: var(--space-sm);
  }

  .wakeup p {
    margin: 0;
  }

  .note {
    font-size: var(--text-sm);
    overflow-wrap: anywhere;
  }

  .bin {
    width: 40px;
    height: 40px;
    flex-shrink: 0;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: var(--radius-full);
    background: var(--surface);
    color: var(--muted);
    cursor: pointer;
  }

  .bin svg {
    width: 18px;
    height: 18px;
  }

  .quiet {
    padding: 0 var(--space-xs);
    border: 0;
    background: none;
    color: inherit;
    font-size: inherit;
    font-weight: 600;
    text-decoration: underline;
    cursor: pointer;
  }

  .shimmer {
    color: var(--green);
    animation: shimmer 2s ease-in-out infinite;
  }

  @keyframes shimmer {
    50% {
      opacity: 0.6;
      filter: brightness(1.5);
    }
  }
</style>
