<script lang="ts">
  import { agentName, threadOwner, type Target } from "../home";
  import { projects } from "../projects.svelte";
  import { socket } from "../socket.svelte";
  import type { ListDirsResult } from "../types";
  import AgentRow from "./AgentRow.svelte";

  interface Props {
    open: boolean;
    onClose: () => void;
    onPick: (target: Target) => void;
  }

  const { open, onClose, onPick }: Props = $props();

  /** "Another folder…" turns the sheet into a folder browser for anything outside the projects. */
  let folder = $state<ListDirsResult | null>(null);
  let folderError = $state<string | null>(null);

  async function browse(path = "") {
    try {
      folder = await socket.request<ListDirsResult>("anchor.listDirs", { path });
      folderError = null;
    } catch (err) {
      folderError = err instanceof Error ? err.message : "Couldn't list folders.";
    }
  }

  function pickFolder(path: string) {
    onPick({ ...threadOwner({ id: "", cwd: path }, projects.list), path });
  }

  function close() {
    folder = null;
    folderError = null;
    onClose();
  }

  function sheet(dialog: HTMLDialogElement) {
    if (open && !dialog.open) {
      dialog.showModal();
      // Focus the sheet, not its first button, so Safari draws no focus ring on open.
      dialog.focus();
    }
    if (!open && dialog.open) dialog.close();
  }
</script>

<dialog tabindex="-1" {@attach sheet} onclose={close} onclick={(e) => e.target === e.currentTarget && close()} aria-label="Who should do it?">
  <div class="body">
    {#if folder}
      <section aria-label="Folders">
        <h2 class="path"><bdi>{folder.current}</bdi></h2>
        {#if folder.parent && folder.parent !== folder.current}
          <AgentRow title=".." folder compact onclick={() => browse(folder?.parent)} />
        {/if}
        {#each folder.dirs as dir (dir)}
          <AgentRow title={dir} folder compact onclick={() => browse(`${folder?.current.replace(/\/$/, "")}/${dir}`)} />
        {/each}
      </section>
      {#if folderError}<p class="error">{folderError}</p>{/if}
      <button class="other" type="button" onclick={() => folder && pickFolder(folder.current)}>Use this folder</button>
    {:else}
      {#each projects.list as project (project.path)}
        <section aria-label={project.name}>
          <h2>{project.name}</h2>
          {#each project.agents as agent (agent.path)}
            <AgentRow title={agent.name} compact onclick={() => onPick({ name: agent.name, path: agent.path, project, agent })}>
              {agent.job}
            </AgentRow>
          {/each}
          {#each project.repos as repo (repo)}
            {@const name = agentName({ cwd: repo })}
            <AgentRow title={name} folder compact onclick={() => onPick({ name, path: repo, project, agent: null })} />
          {/each}
        </section>
      {/each}
      {#if folderError}<p class="error">{folderError}</p>{/if}
      <button class="other" type="button" onclick={() => browse()}>Another folder…</button>
    {/if}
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

  .path {
    overflow: hidden;
    font-family: var(--font-mono);
    text-overflow: ellipsis;
    white-space: nowrap;
    direction: rtl;
    text-align: left;
  }

  .error {
    margin: 0;
    color: var(--red);
    font-size: var(--text-sm);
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
