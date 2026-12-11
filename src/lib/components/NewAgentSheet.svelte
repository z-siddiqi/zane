<script lang="ts">
  import { projects } from "../projects.svelte";
  import { tools } from "../tools.svelte";
  import type { Agent, Project } from "../types";
  import AgentGlyph from "./AgentGlyph.svelte";

  interface Props {
    open: boolean;
    /** The project picked when the sheet opens. */
    project?: Project | null;
    onClose: () => void;
    onCreated: (agent: Agent, project: Project) => void;
  }

  const { open, project: initial = null, onClose, onCreated }: Props = $props();

  let name = $state("");
  let projectPath = $state("");
  let job = $state("");
  let picked = $state<string[]>([]);
  let saving = $state(false);
  let error = $state<string | null>(null);

  const project = $derived(projects.list.find((p) => p.path === projectPath) ?? null);

  function sheet(dialog: HTMLDialogElement) {
    if (open && !dialog.open) {
      name = "";
      job = "";
      picked = [];
      projectPath = initial?.path ?? projects.list[0]?.path ?? "";
      error = null;
      dialog.showModal();
      dialog.focus();
    }
    if (!open && dialog.open) dialog.close();
  }

  async function create(event: SubmitEvent) {
    event.preventDefault();
    if (!project) return;
    saving = true;
    error = null;
    try {
      const agent = await projects.createAgent(project, name.trim(), job.trim(), picked);
      onCreated(agent, project);
    } catch (err) {
      error = err instanceof Error ? err.message : "Couldn't create the agent.";
    } finally {
      saving = false;
    }
  }
</script>

<dialog tabindex="-1" {@attach sheet} onclose={onClose} onclick={(e) => e.target === e.currentTarget && onClose()} aria-labelledby="new-agent-title">
  <form onsubmit={create}>
    <div class="top">
      <h1 id="new-agent-title">New agent</h1>
      <button class="cancel" type="button" onclick={onClose}>Cancel</button>
    </div>

    <div class="name">
      <AgentGlyph name={name.trim() || "agent"} size={56} ground="bg" />
      <label>
        <span>Name</span>
        <input bind:value={name} required autocomplete="off" />
      </label>
    </div>

    <fieldset>
      <legend>Project</legend>
      <div class="pills">
        {#each projects.list as option (option.path)}
          <button type="button" class={{ on: option.path === projectPath }} aria-pressed={option.path === projectPath} onclick={() => (projectPath = option.path)}>
            {option.name}
          </button>
        {/each}
      </div>
    </fieldset>

    {#if tools.added.length}
      <fieldset>
        <legend>Tools it can use</legend>
        <div class="pills">
          {#each tools.added as tool (tool.name)}
            {@const on = picked.includes(tool.name)}
            <button
              type="button"
              class={["tool", { on }]}
              aria-pressed={on}
              onclick={() => (picked = on ? picked.filter((name) => name !== tool.name) : [...picked, tool.name])}
            >
              <span class="check" aria-hidden="true">{on ? "✓" : ""}</span>{tool.displayName}
              {#if tool.mcpServer}
                <svg class="mac" viewBox="0 0 24 24" aria-label="On this Mac"><rect x="4" y="5" width="16" height="11" rx="2" /><line x1="2" y1="19" x2="22" y2="19" /></svg>
              {/if}
            </button>
          {/each}
        </div>
      </fieldset>
    {/if}

    <label>
      <span>What's its job?</span>
      <textarea bind:value={job} rows="4" required></textarea>
      <small>Saved as AGENTS.md in the agent's folder. The project's brief and repos come with it.</small>
    </label>

    {#if error}<p class="error" role="alert">{error}</p>{/if}

    <button class="create" type="submit" disabled={saving || !project || !name.trim() || !job.trim()}>
      {saving ? "Creating…" : "Create agent"}
    </button>
  </form>
</dialog>

<style>
  dialog {
    width: min(100%, var(--app-max-width));
    max-width: 100%;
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

  form {
    display: flex;
    flex-direction: column;
    gap: 18px;
    padding: var(--space-lg) var(--space-md) calc(var(--space-md) + env(safe-area-inset-bottom));
  }

  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  h1 {
    margin: 0;
    font-size: var(--text-xl);
    font-weight: 600;
  }

  .cancel {
    height: 36px;
    padding: 0 12px;
    border: 0;
    background: none;
    color: var(--muted);
    font-size: var(--text-md);
    cursor: pointer;
  }

  .name {
    display: flex;
    align-items: flex-end;
    gap: 14px;
  }

  .name label {
    flex: 1;
  }

  label {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  fieldset {
    margin: 0;
    padding: 0;
    border: 0;
  }

  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-sm);
  }

  .pills button {
    min-height: 40px;
    padding: 0 14px;
    border: 0;
    border-radius: var(--radius-full);
    background: var(--bg);
    color: var(--muted);
    font: inherit;
    font-size: var(--text-md);
    font-weight: 500;
    cursor: pointer;
  }

  .tool {
    display: flex;
    align-items: center;
    gap: 6px;
    padding-left: 10px;
  }

  .mac {
    width: 15px;
    height: 15px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: 0.7;
  }

  .check {
    width: 18px;
    height: 18px;
    box-sizing: border-box;
    display: grid;
    place-items: center;
    border: 1.5px solid currentColor;
    border-radius: var(--radius-full);
    font-size: 11px;
  }

  .pills .on {
    background: var(--text);
    color: var(--bg);
  }

  legend,
  label > span {
    color: var(--muted);
    font-size: var(--text-sm);
    font-weight: 500;
  }

  legend {
    padding: 0 0 6px;
  }

  input,
  textarea {
    box-sizing: border-box;
    border: 0;
    border-radius: var(--radius-md);
    background: var(--bg);
    color: var(--text);
    font: inherit;
    font-size: 16px;
    outline: none;
  }

  input {
    height: 44px;
    padding: 0 14px;
  }

  textarea {
    padding: 12px 14px;
    line-height: 22px;
    resize: none;
  }

  small {
    color: var(--muted);
    font-size: var(--text-sm);
    line-height: 18px;
  }

  .error {
    margin: 0;
    color: var(--red);
    font-size: var(--text-md);
  }

  .create {
    height: 48px;
    border: 0;
    border-radius: var(--radius-full);
    background: var(--green);
    color: var(--on-green);
    font: inherit;
    font-size: 16px;
    font-weight: 600;
    cursor: pointer;
  }

  .create:disabled {
    opacity: 0.5;
    cursor: default;
  }
</style>
