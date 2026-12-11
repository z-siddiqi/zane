<script lang="ts">
  import { route } from "../router";
  import { taskOwner } from "../lib/home";
  import { projects } from "../lib/projects.svelte";
  import { chatBlocks, latestThought } from "../lib/labels";
  import { models } from "../lib/models.svelte";
  import { normalizeSettings } from "../lib/runtime-controls";
  import { socket } from "../lib/socket.svelte";
  import { tasks } from "../lib/tasks.svelte";
  import type { Answer, FuzzyFileSearchResponse, Skill, SkillsListResponse, TaskOptions } from "../lib/types";
  import AgentGlyph from "../lib/components/AgentGlyph.svelte";
  import FolderIcon from "../lib/components/FolderIcon.svelte";
  import ApprovalCard from "../lib/components/ApprovalCard.svelte";
  import Composer from "../lib/components/Composer.svelte";
  import ComposerOptions from "../lib/components/ComposerOptions.svelte";
  import DiffCard from "../lib/components/DiffCard.svelte";
  import Message from "../lib/components/Message.svelte";
  import PlanCard from "../lib/components/PlanCard.svelte";
  import QuestionCard from "../lib/components/QuestionCard.svelte";
  import ShimmerDot from "../lib/components/ShimmerDot.svelte";
  import Steps from "../lib/components/Steps.svelte";
  import TopBar from "../lib/components/TopBar.svelte";

  let optionsOpen = $state(false);
  let skills = $state<Skill[]>([]);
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
  const blocks = $derived(chatBlocks(messages, new Set(view?.requests.flatMap((r) => r.messageId ?? []))));
  const lastPlan = $derived(messages.findLastIndex((m) => m.kind === "plan"));
  /** A plan is answered once anything was said after it. */
  const planAnswered = $derived(messages.slice(lastPlan + 1).some((m) => m.role === "user"));
  const settings = $derived.by(() => {
    const options = { ...view?.options, ...picks } as TaskOptions;
    return normalizeSettings(options, models.options.find((m) => m.value === options.model) ?? null);
  });

  $effect(() => {
    // Opening resets what was picked for the last task.
    picks = {};
    if (taskId) void tasks.open(taskId);
  });

  $effect(() => {
    // Skills belong to the task's folder; refetch when it or the connection changes.
    const cwd = task?.cwd;
    if (socket.status !== "connected" || !cwd) return;
    socket.request<SkillsListResponse>("skills/list", { cwds: [cwd] })
      .then(({ data }) => (skills = data.flatMap((entry) => entry.skills.filter((s) => s.enabled !== false))))
      .catch(() => {});
  });

  // Keep the newest message in view as the transcript grows.
  function autoscroll(node: HTMLElement) {
    void blocks.length;
    void messages.at(-1)?.text;
    node.scrollTop = node.scrollHeight;
  }

  async function searchFiles(query: string) {
    if (!task?.cwd) return [];
    const { files } = await socket.request<FuzzyFileSearchResponse>("fuzzyFileSearch", {
      query,
      roots: [task.cwd],
      cancellationToken: null,
    });
    return files.map((file) => file.path);
  }

  /** Runs a task action, showing what went wrong if it fails. */
  function attempt(action: Promise<unknown>, failed: string) {
    error = null;
    action.catch((err) => (error = err instanceof Error ? err.message : failed));
  }

  function send(text: string, images: string[] = []) {
    attempt(tasks.send(text, images, picks), "Couldn't send that.");
  }

  function answer(answer: Answer) {
    if (request) attempt(tasks.answer(request.id, answer), "Couldn't answer.");
  }

  function approvePlan() {
    picks = { ...picks, mode: "code" };
    send("Approved. Proceed with implementation.");
  }

  async function older() {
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
      <span class="status">
        <span class={["dot", request ? "waiting" : working && "running"]}></span>{request ? "Waiting" : working ? "Working" : "Idle"}
      </span>
    {/snippet}
  </TopBar>

  <div class="transcript" {@attach autoscroll}>
    {#if view?.olderCursor}
      <button class="quiet" type="button" disabled={loadingOlder} onclick={older}>
        {loadingOlder ? "Loading…" : "Load earlier"}
      </button>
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

    {#each blocks as block (block.kind === "steps" ? block.id : block.message.id)}
      {#if block.kind === "steps"}
        <Steps steps={block.steps} />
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
    {/each}

    {#if request?.approval}
      <ApprovalCard
        approval={request.approval}
        onAllow={(always) => answer({ decision: always ? "allowAlways" : "allow" })}
        onDeny={() => answer({ decision: "deny" })}
        onStop={() => answer({ decision: "stop" })}
      />
    {:else if request?.questions}
      <QuestionCard request={{ questions: request.questions }} onAnswer={(answers) => answer({ answers })} />
    {:else if working}
      <p class="working"><ShimmerDot /> {latestThought(messages) ?? "Working…"}</p>
    {/if}

    {#if error || socket.status === "reconnecting" || socket.status === "error"}
      <p class="failed" role="alert">
        {error ?? (socket.status === "reconnecting" ? "Reconnecting…" : socket.error)}
        {#if socket.status === "error"}
          <button class="quiet" type="button" onclick={() => socket.reconnect()}>Retry</button>
        {/if}
      </p>
    {/if}
  </div>

  <div class="composer">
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

  .composer {
    padding: var(--space-sm) var(--space-md) var(--space-md);
  }

  .empty,
  .working,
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

  .status {
    height: 36px;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 12px;
    border-radius: var(--radius-full);
    background: var(--surface);
    color: var(--text);
    font-size: var(--text-sm);
    font-weight: 500;
  }

  .dot {
    width: 7px;
    height: 7px;
    border-radius: var(--radius-full);
    background: var(--faint);
  }

  .dot.running {
    background: var(--green);
  }

  .dot.waiting {
    background: var(--amber);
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
</style>
