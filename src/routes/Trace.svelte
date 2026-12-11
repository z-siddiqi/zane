<script lang="ts">
  import { route } from "../router";
  import { threadOwner } from "../lib/home";
  import { projects } from "../lib/projects.svelte";
  import { latestThought, traceOf } from "../lib/labels";
  import { messages } from "../lib/messages.svelte";
  import { socket } from "../lib/socket.svelte";
  import { threads } from "../lib/threads.svelte";
  import Timeline from "../lib/components/Timeline.svelte";
  import TopBar from "../lib/components/TopBar.svelte";

  const TAIL_LINES = 3;

  let now = $state(Date.now());
  let showDiff = $state(false);

  const threadId = $derived(route.params.id);
  const thread = $derived(threads.info(threadId ?? null));
  const owner = $derived(thread ? threadOwner(thread, projects.list) : null);
  const agent = $derived(owner?.name ?? "Task");
  const turnActive = $derived(messages.turnStatus === "InProgress");
  const trace = $derived(traceOf(messages.current));
  const request = $derived(messages.currentRequests[0]);
  const current = $derived(
    trace.running
      ?? (request
        ? { title: "Waiting on you", detail: request.approval?.command ?? "" }
        : { title: latestThought(messages.current) ?? "Thinking", detail: "" }),
  );
  const tail = $derived(trace.running?.body.trimEnd().split("\n").slice(-TAIL_LINES) ?? []);
  const stats = $derived(trace.changes?.stats);
  const elapsed = $derived.by(() => {
    const started = messages.activeTurnStartedAt;
    if (!turnActive || !started) return null;
    const seconds = Math.max(0, Math.floor((now - started) / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  });

  $effect(() => {
    // Attach (or reattach after a reconnect) to the thread in the URL.
    if (threadId && socket.status === "connected" && threads.currentId !== threadId) threads.open(threadId);
  });

  $effect(() => {
    // Tick the turn clock only while a turn runs.
    if (!turnActive) return;
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });

  function stop() {
    if (threadId) void messages.interrupt(threadId).catch(() => {});
  }
</script>

<svelte:head>
  <title>Trace · {agent} · Zane</title>
</svelte:head>

<div class="trace">
  <TopBar back="/thread/{threadId}" backLabel="Back to chat" title="Trace" subtitle={[agent, "this turn", elapsed].filter(Boolean).join(" · ")}>
    {#snippet trailing()}
      {#if threadId}<button class="chip" type="button" onclick={() => threads.fork(threadId)}>Fork</button>{/if}
    {/snippet}
  </TopBar>

  <main>
    {#if turnActive}
      <section class="card running" aria-label="Running now">
        <span class="label"><span class="dot"></span>Running now</span>
        <div class="now">
          <span class="what">
            <span class="title">{current.title}</span>
            {#if current.detail}<span class="mono">{current.detail}</span>{/if}
          </span>
          <button class="stop" type="button" aria-label="Stop" onclick={stop}><span></span></button>
        </div>
        {#if tail.length}
          <pre class="tail">{tail.join("\n")}</pre>
        {/if}
      </section>
    {/if}

    {#if trace.earlier.length}
      <section aria-label="Earlier in this turn">
        <h2>Earlier in this turn</h2>
        <Timeline steps={trace.earlier} />
      </section>
    {:else if !turnActive}
      <p class="empty">{messages.isLoading ? "Loading…" : "No steps in this turn yet."}</p>
    {/if}

    {#if trace.changes && stats}
      <section class="card diff" aria-label="Changes">
        <div class="summary">
          <span class="what">
            <span class="title">{stats.files} {stats.files === 1 ? "file" : "files"} changed</span>
            <span class="mono"><span class="added">+{stats.added}</span> <span class="removed">−{stats.removed}</span> · uncommitted</span>
          </span>
          <button class="review" type="button" aria-expanded={showDiff} onclick={() => (showDiff = !showDiff)}>
            {showDiff ? "Hide diff" : "Review diff"}
          </button>
        </div>
        {#if showDiff}
          <pre class="patch">{#each trace.changes.diff.split("\n") as line, i (i)}<span class={{ added: /^\+(?!\+\+)/.test(line), removed: /^-(?!--)/.test(line) }}>{line}</span>{"\n"}{/each}</pre>
        {/if}
      </section>
    {/if}
  </main>
</div>

<style>
  .trace {
    height: 100%;
    max-width: var(--app-max-width);
    margin: 0 auto;
    display: flex;
    flex-direction: column;
  }

  main {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 18px;
    padding: 6px var(--space-md) var(--space-md);
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: var(--space-md);
    border-radius: var(--radius-xl);
    background: var(--surface);
  }

  .diff {
    margin-top: auto;
    padding: 14px;
  }

  .label {
    display: flex;
    align-items: center;
    gap: var(--space-sm);
    color: var(--green);
    font-size: var(--text-sm);
    font-weight: 500;
  }

  .dot {
    width: 7px;
    height: 7px;
    border-radius: var(--radius-full);
    background: var(--green);
  }

  .now,
  .summary {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .what {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .title {
    font-size: var(--text-lg);
    font-weight: 500;
    line-height: 22px;
  }

  .mono {
    overflow: hidden;
    color: var(--muted);
    font-family: var(--font-mono);
    font-size: var(--text-code);
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .stop {
    width: var(--touch);
    height: var(--touch);
    flex-shrink: 0;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: var(--radius-full);
    background: var(--red-surface);
    cursor: pointer;
  }

  .stop span {
    width: 12px;
    height: 12px;
    border-radius: 3px;
    background: var(--red);
  }

  pre {
    margin: 0;
    overflow: auto;
    padding: var(--space-sm) 10px;
    border-radius: var(--radius-sm);
    background: var(--bg);
    color: var(--muted);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    line-height: 17px;
  }

  .tail {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .patch {
    max-height: 50vh;
  }

  .added {
    color: var(--green);
  }

  .removed {
    color: var(--red);
  }

  h2 {
    margin: 0;
    padding: 0 var(--space-xs) 10px;
    color: var(--muted);
    font-size: var(--text-md);
    font-weight: 500;
  }

  .empty {
    margin: 0;
    color: var(--muted);
    font-size: var(--text-md);
  }

  .chip,
  .review {
    height: 36px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--radius-full);
    background: var(--surface);
    color: var(--text);
    font-size: var(--text-sm);
    font-weight: 500;
    cursor: pointer;
  }

  .review {
    height: var(--touch);
    padding: 0 var(--space-md);
    background: var(--text);
    color: var(--bg);
    font-size: var(--text-base);
    font-weight: 600;
  }
</style>
