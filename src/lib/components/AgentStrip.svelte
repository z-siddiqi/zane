<script lang="ts">
  import type { AgentLine } from "../home";
  import AgentGlyph from "./AgentGlyph.svelte";

  interface Props {
    /** Waiting first, then running, then idle. */
    agents: AgentLine[];
    loading: boolean;
    onNew: () => void;
  }

  const { agents, loading, onNew }: Props = $props();

  const STATE_LABELS = { waiting: "waiting on you", working: "working", idle: "idle" } as const;
</script>

<!-- State shows as shape, not text: a badge for waiting, a ring for running. -->
<nav class="strip" aria-label="Agents" aria-busy={loading}>
  {#if loading}
    {#each [0, 1, 2] as i (i)}
      <span class="agent" aria-hidden="true"><span class="skeleton face"></span><span class="skeleton label"></span></span>
    {/each}
  {:else}
    {#each agents as { agent, state, waitingTask } (agent.path)}
      <a
        class="agent"
        href={waitingTask ? `/thread/${waitingTask.id}` : `/tasks/${encodeURIComponent(agent.path)}`}
        aria-label="{agent.name}, {STATE_LABELS[state]}"
      >
        <span class={["face", state]}>
          <AgentGlyph name={agent.name} size={56} mood={state} />
        </span>
        <span class="name" aria-hidden="true">{agent.name}</span>
      </a>
    {/each}
    <button class="agent" type="button" onclick={onNew}>
      <span class="face new" aria-hidden="true">
        <svg class="icon" viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
      </span>
      <span class="name">New</span>
    </button>
  {/if}
</nav>

<style>
  .strip {
    display: flex;
    gap: 12px;
    margin: 0 calc(-1 * var(--space-md));
    padding: 4px 20px 2px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .strip::-webkit-scrollbar {
    display: none;
  }

  .agent {
    width: 64px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--text);
    text-decoration: none;
  }

  .face {
    position: relative;
    border-radius: 15px;
  }

  .working {
    box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px var(--green);
  }

  .waiting::after {
    content: "";
    position: absolute;
    top: -4px;
    right: -4px;
    width: 12px;
    height: 12px;
    border: 3px solid var(--bg);
    border-radius: var(--radius-full);
    background: var(--amber);
  }

  .skeleton.face {
    width: 56px;
    height: 56px;
  }

  .skeleton.label {
    width: 40px;
    height: 12px;
    margin: 3px 0;
  }

  .new {
    width: 56px;
    height: 56px;
    display: grid;
    place-items: center;
    border: 1.5px dashed var(--faint);
    color: var(--muted);
  }

  .name {
    width: 100%;
    overflow: hidden;
    font-size: var(--text-sm);
    font-weight: 500;
    line-height: 18px;
    text-align: center;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  button .name {
    color: var(--muted);
  }
</style>
