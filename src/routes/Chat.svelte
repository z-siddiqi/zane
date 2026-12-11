<script lang="ts">
  import { route } from "../router";
  import { threadOwner } from "../lib/home";
  import { projects } from "../lib/projects.svelte";
  import { chatBlocks, latestThought } from "../lib/labels";
  import { messages } from "../lib/messages.svelte";
  import { models } from "../lib/models.svelte";
  import { normalizeSettings, turnParams } from "../lib/runtime-controls";
  import { socket } from "../lib/socket.svelte";
  import { threads } from "../lib/threads.svelte";
  import type { FuzzyFileSearchResponse, Skill, SkillsListResponse } from "../lib/types";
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

  const threadId = $derived(route.params.id);
  const thread = $derived(threads.info(threadId ?? null));
  const owner = $derived(thread ? threadOwner(thread, projects.list) : null);
  const agent = $derived(owner?.name ?? "Task");
  const git = $derived(thread?.gitInfo);
  const turnActive = $derived(messages.turnStatus === "InProgress");
  const blocks = $derived(chatBlocks(messages.current));
  const lastPlanId = $derived(messages.current.findLast((m) => m.kind === "plan")?.id ?? null);
  const request = $derived(messages.currentRequests[0]);
  const model = $derived(models.options.find((m) => m.value === threads.getSettings(threadId ?? null).model) ?? null);
  const settings = $derived(normalizeSettings(threads.getSettings(threadId ?? null), model));
  const collaborationMode = $derived(
    settings.model ? threads.resolveCollaborationMode(settings.mode, settings.model, settings.reasoningEffort) : undefined,
  );

  $effect(() => {
    // Attach (or reattach after a reconnect) to the thread in the URL.
    if (threadId && socket.status === "connected" && threads.currentId !== threadId) threads.open(threadId);
  });

  $effect(() => {
    // Skills belong to the thread's folder; refetch when it or the connection changes.
    const cwd = thread?.cwd;
    if (socket.status !== "connected" || !cwd) return;
    socket.request<SkillsListResponse>("skills/list", { cwds: [cwd] })
      .then(({ data }) => (skills = data.flatMap((entry) => entry.skills.filter((s) => s.enabled !== false))))
      .catch(() => {});
  });

  // Keep the newest message in view as the transcript grows.
  function autoscroll(node: HTMLElement) {
    void blocks.length;
    void messages.current.at(-1)?.text;
    node.scrollTop = node.scrollHeight;
  }

  async function searchFiles(query: string) {
    if (!thread?.cwd) return [];
    const { files } = await socket.request<FuzzyFileSearchResponse>("fuzzyFileSearch", {
      query,
      roots: [thread.cwd],
      cancellationToken: null,
    });
    return files.map((file) => file.path);
  }

  function send(text: string, images: string[]) {
    if (!threadId) return;
    error = null;
    if (turnActive) {
      messages.steer(threadId, text, images).catch((err) => (error = err instanceof Error ? err.message : "Couldn't steer the task."));
    } else {
      messages.startTurn(threadId, text, turnParams(threadId, text, settings, collaborationMode, images));
    }
  }

  function stop() {
    if (!threadId) return;
    messages.interrupt(threadId).catch((err) => (error = err instanceof Error ? err.message : "Couldn't stop the task."));
  }

  function answerApproval(answer: "allow" | "deny" | "stop", always = false) {
    const id = request?.approval?.id;
    if (!id) return;
    if (answer === "allow") messages.approve(id, always, collaborationMode);
    else if (answer === "deny") messages.decline(id, collaborationMode);
    else messages.cancel(id);
  }

  function approvePlan(messageId: string) {
    if (!threadId) return;
    messages.approvePlan(messageId);
    threads.updateSettings(threadId, { mode: "code" });
    send("Approved. Proceed with implementation.");
  }
</script>

<svelte:head>
  <title>{agent} · Zane</title>
</svelte:head>

<div class="chat">
  <TopBar back="/app" title={agent} subtitle={owner?.agent ? owner.project?.name : git?.branch ? [git.branch, git.sha?.slice(0, 7)].filter(Boolean).join(" · ") : thread?.cwd} divider>
    {#snippet lead()}
      {#if owner?.agent}<AgentGlyph name={agent} size={40} />{:else}<FolderIcon size={40} />{/if}
    {/snippet}
    {#snippet trailing()}
      <a class="trace-link" href="/thread/{threadId}/trace">
        <span class={["dot", request ? "waiting" : turnActive && "running"]}></span>Trace
      </a>
    {/snippet}
  </TopBar>

  <div class="transcript" {@attach autoscroll}>
    {#if messages.canLoadOlder && threadId}
      <button class="quiet" type="button" disabled={messages.isLoadingOlder} onclick={() => messages.loadOlder(threadId)}>
        {messages.isLoadingOlder ? "Loading…" : "Load earlier"}
      </button>
    {/if}

    {#if !blocks.length}
      <p class="empty">
        {#if messages.loadError}
          Couldn't load this task: {messages.loadError}
          <button class="quiet" type="button" onclick={() => threadId && threads.open(threadId)}>Retry</button>
        {:else}
          {messages.isLoading ? "Loading…" : "No messages yet."}
        {/if}
      </p>
    {/if}

    {#each blocks as block (block.kind === "steps" ? block.id : block.message.id)}
      {#if block.kind === "steps"}
        <Steps steps={block.steps} />
      {:else if block.message.kind === "plan"}
        <PlanCard
          message={block.message}
          disabled={turnActive || !socket.isHealthy}
          latest={block.message.id === lastPlanId}
          onApprove={() => approvePlan(block.message.id)}
        />
      {:else if block.message.kind === "diff"}
        <DiffCard diff={block.message.text} href="/thread/{threadId}/trace" />
      {:else}
        <Message message={block.message} />
        {#if block.message.delivery && block.message.delivery.status !== "sending" && threadId}
          <p class="failed">
            {block.message.delivery.status === "unconfirmed" ? "Delivery unconfirmed" : "Not sent"}{block.message.delivery.error ? `: ${block.message.delivery.error}` : ""}
            {#if block.message.delivery.status === "unconfirmed"}
              <button class="quiet" type="button" onclick={() => threads.open(threadId)}>Check</button>
            {:else}
              <button class="quiet" type="button" onclick={() => messages.retrySend(threadId, block.message.id)}>Retry</button>
            {/if}
            <button class="quiet" type="button" onclick={() => messages.discardSend(threadId, block.message.id)}>Discard</button>
          </p>
        {/if}
      {/if}
    {/each}

    {#if request?.approval}
      <ApprovalCard
        approval={request.approval}
        onAllow={(always) => answerApproval("allow", always)}
        onDeny={() => answerApproval("deny")}
        onStop={() => answerApproval("stop")}
      />
    {:else if request?.userInputRequest}
      <QuestionCard
        request={request.userInputRequest}
        onAnswer={(answers) => messages.respondToUserInput(request.id, answers, collaborationMode)}
      />
    {:else if turnActive}
      <p class="working"><ShimmerDot /> {latestThought(messages.current) ?? "Working…"}</p>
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
      placeholder={turnActive ? "Steer this task" : "Reply or ask for more"}
      ready={socket.status === "connected"}
      running={turnActive}
      {skills}
      {searchFiles}
      onSend={send}
      onStop={stop}
      onOptions={() => (optionsOpen = true)}
    />
  </div>
</div>

<ComposerOptions
  open={optionsOpen}
  {settings}
  models={models.options}
  onChange={(update) => threadId && threads.updateSettings(threadId, update)}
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

  .trace-link {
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
    text-decoration: none;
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
