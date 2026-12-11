<script lang="ts">
  import { agentName, type Target } from "../home";
  import { projects } from "../projects.svelte";
  import AgentRow from "./AgentRow.svelte";

  interface Props {
    open: boolean;
    onClose: () => void;
    onPick: (target: Target) => void;
    /** Opens the folder browser for anything outside the projects. */
    onOtherFolder: () => void;
  }

  const { open, onClose, onPick, onOtherFolder }: Props = $props();

  function sheet(dialog: HTMLDialogElement) {
    if (open && !dialog.open) {
      dialog.showModal();
      // Focus the sheet, not its first button, so Safari draws no focus ring on open.
      dialog.focus();
    }
    if (!open && dialog.open) dialog.close();
  }
</script>

<dialog tabindex="-1" {@attach sheet} onclose={onClose} onclick={(e) => e.target === e.currentTarget && onClose()} aria-label="Who should do it?">
  <div class="body">
    {#each projects.list as project (project.path)}
      <section aria-label={project.name}>
        <h2>{project.name}</h2>
        {#each project.agents as agent (agent.path)}
          <AgentRow agent={agent.name} compact onclick={() => onPick({ name: agent.name, path: agent.path, project, agent })}>
            {agent.job}
          </AgentRow>
        {/each}
        {#each project.repos as repo (repo)}
          {@const name = agentName({ cwd: repo })}
          <AgentRow agent={name} repo compact onclick={() => onPick({ name, path: repo, project, agent: null })}>Repo</AgentRow>
        {/each}
      </section>
    {/each}
    <button class="other" type="button" onclick={onOtherFolder}>Another folder…</button>
  </div>
</dialog>

<style>
  dialog {
    width: min(100%, var(--app-max-width));
    max-width: 100%;
    max-height: 80vh;
    margin: auto auto 0;
    padding: 0;
    border: 0;
    border-radius: var(--radius-xl) var(--radius-xl) 0 0;
    background: var(--surface);
    color: var(--text);
  }

  dialog:focus {
    outline: none;
  }

  dialog::backdrop {
    background: rgba(0, 0, 0, 0.5);
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: var(--space-md);
    padding: var(--space-lg) var(--space-md) calc(var(--space-md) + env(safe-area-inset-bottom));
  }

  section {
    display: flex;
    flex-direction: column;
  }

  h2 {
    margin: 0;
    padding: 0 var(--space-xs) var(--space-xs);
    color: var(--muted);
    font-size: var(--text-md);
    font-weight: 500;
  }

  .other {
    height: 44px;
    border: 0;
    border-radius: var(--radius-full);
    background: var(--bg);
    color: var(--text);
    font: inherit;
    font-size: var(--text-md);
    cursor: pointer;
  }
</style>
