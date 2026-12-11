<script lang="ts">
  import { socket } from "../lib/socket.svelte";
  import { tools } from "../lib/tools.svelte";
  import type { Tool } from "../lib/types";
  import TopBar from "../lib/components/TopBar.svelte";

  const SEARCH_DELAY_MS = 250;

  let query = $state("");
  let results = $state<Tool[] | null>(null);
  let searching = $state(false);
  let adding = $state<string | null>(null);
  let error = $state<string | null>(null);

  const chatgpt = $derived(tools.added.filter((tool) => !tool.mcpServer));
  const mac = $derived(tools.list.filter((tool) => tool.mcpServer));
  const suggested = $derived(tools.list.filter((tool) => !tool.installed));

  $effect(() => {
    const q = query.trim();
    if (!q) {
      results = null;
      return;
    }
    // The first search loads the catalogue on the Mac, which takes a few seconds.
    const timer = setTimeout(async () => {
      searching = true;
      try {
        const found = await tools.search(q);
        if (query.trim() === q) results = found;
      } catch (err) {
        error = err instanceof Error ? err.message : "Couldn't search.";
      } finally {
        searching = false;
      }
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  });

  async function add(tool: Tool) {
    adding = tool.name;
    error = null;
    try {
      await tools.install(tool.name);
      query = "";
    } catch (err) {
      error = err instanceof Error ? err.message : `Couldn't add ${tool.displayName}.`;
    } finally {
      adding = null;
    }
  }
</script>

<svelte:head>
  <title>Tools · Zane</title>
</svelte:head>

{#snippet row(tool: Tool)}
  <div class="row">
    {#if tool.mcpServer}
      <span class="logo mac" aria-hidden="true">
        <svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="11" rx="2" /><line x1="2" y1="19" x2="22" y2="19" /></svg>
      </span>
    {:else if tool.logoUrl}
      <img class="logo" src={tool.logoUrl} alt="" />
    {:else}
      <span class="logo letter" aria-hidden="true">{tool.displayName[0]}</span>
    {/if}
    <span class="text">
      <span class="name">{tool.displayName}</span>
      <span class="about">{tool.description}</span>
    </span>
    {#if !tool.installed}
      <button class="add" type="button" disabled={!!adding || socket.status !== "connected"} onclick={() => add(tool)}>
        {adding === tool.name ? "Adding…" : "Add"}
      </button>
    {:else if tool.signInUrl}
      <a class="sign-in" href={tool.signInUrl} target="_blank" rel="noopener">Sign in</a>
    {:else if tool.ready}
      <span class="ready">Ready</span>
    {:else if tool.signInCommand}
      <span class="waiting">Sign in on Mac</span>
    {:else if tool.mcpServer}
      <span class="off">Off</span>
    {/if}
  </div>
{/snippet}

<div class="tools">
  <TopBar back="/settings" title="Tools" />

  <label class="search">
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><line x1="16.5" y1="16.5" x2="21" y2="21" /></svg>
    <span class="visually-hidden">Search tools</span>
    <input type="search" bind:value={query} placeholder="Search tools" autocomplete="off" />
  </label>

  {#if error || tools.error}
    <p class="error" role="alert">{error ?? tools.error}</p>
  {/if}

  {#if results}
    <section>
      <h2>Results</h2>
      {#each results as tool (tool.name)}
        {@render row(tool)}
      {:else}
        <p class="muted">No tools match “{query.trim()}”.</p>
      {/each}
    </section>
  {:else if searching}
    <p class="muted">Searching…</p>
  {:else}
    {#if chatgpt.length}
      <section>
        <h2>Through ChatGPT</h2>
        {#each chatgpt as tool (tool.name)}
          {@render row(tool)}
        {/each}
      </section>
    {/if}
    {#if mac.length}
      <section>
        <h2>On this Mac</h2>
        {#each mac as tool (tool.name)}
          {@render row(tool)}
        {/each}
        <p class="muted hint">Add more on your Mac with <code>codex mcp add</code>.</p>
      </section>
    {/if}
    {#if suggested.length}
      <section>
        <h2>Suggested</h2>
        {#each suggested as tool (tool.name)}
          {@render row(tool)}
        {/each}
      </section>
    {/if}
  {/if}
</div>

<style>
  .tools > :global(header) {
    margin: 0 calc(-1 * var(--space-md));
  }

  .tools {
    max-width: var(--app-max-width);
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 20px;
    padding: 0 var(--space-md) var(--space-md);
  }

  .search {
    display: flex;
    align-items: center;
    gap: 10px;
    height: var(--touch);
    padding: 0 14px;
    border-radius: var(--radius-full);
    background: var(--surface);
    color: var(--muted);
  }

  .search svg {
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
  }

  .search input {
    flex: 1;
    min-width: 0;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: 16px;
  }

  section {
    display: flex;
    flex-direction: column;
  }

  h2 {
    margin: 0;
    padding: 0 var(--space-xs) 6px;
    font-size: var(--text-lg);
    font-weight: 600;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 52px;
    padding: 8px var(--space-xs);
  }

  .logo {
    width: 36px;
    height: 36px;
    flex-shrink: 0;
    border-radius: 10px;
    background: var(--surface);
    object-fit: contain;
  }

  .mac {
    display: grid;
    place-items: center;
  }

  .mac svg {
    width: 20px;
    height: 20px;
    fill: none;
    stroke: var(--muted);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .hint {
    padding-top: 4px;
  }

  .hint code {
    font-family: var(--font-mono);
  }

  .waiting,
  .off {
    flex-shrink: 0;
    font-size: var(--text-sm);
  }

  .waiting {
    color: var(--amber);
  }

  .off {
    color: var(--muted);
  }

  .letter {
    display: grid;
    place-items: center;
    font-weight: 700;
  }

  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .name {
    font-size: var(--text-md);
    font-weight: 500;
    line-height: 20px;
  }

  .about,
  .muted {
    overflow: hidden;
    color: var(--muted);
    font-size: var(--text-sm);
    line-height: 18px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .muted {
    margin: 0;
    padding: 0 var(--space-xs);
    white-space: normal;
  }

  .ready {
    flex-shrink: 0;
    color: var(--green);
    font-size: var(--text-sm);
  }

  .add,
  .sign-in {
    flex-shrink: 0;
    height: 36px;
    display: flex;
    align-items: center;
    padding: 0 16px;
    border: 0;
    border-radius: var(--radius-full);
    font: inherit;
    font-size: var(--text-md);
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
  }

  .add {
    background: var(--text);
    color: var(--bg);
  }

  .add:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .sign-in {
    background: var(--amber-surface);
    color: var(--amber);
    font-weight: 500;
  }

  .error {
    margin: 0;
    padding: var(--space-sm) var(--space-md);
    border-radius: var(--radius-lg);
    background: var(--red-surface);
    color: var(--red);
    font-size: var(--text-md);
  }
</style>
