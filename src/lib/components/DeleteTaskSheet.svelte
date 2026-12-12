<script lang="ts">
  import { taskTitle } from "../home";
  import { tasks } from "../tasks.svelte";

  // One sheet for the whole app: list rows and the task header ask through `tasks.confirming`.

  let busy = $state(false);
  let error = $state<string | null>(null);
  const task = $derived(tasks.confirming);

  function sheet(dialog: HTMLDialogElement) {
    if (task && !dialog.open) {
      error = null;
      dialog.showModal();
      dialog.focus();
    }
    if (!task && dialog.open) dialog.close();
  }

  const close = () => (tasks.confirming = null);

  async function remove() {
    if (!task) return;
    busy = true;
    error = null;
    try {
      await tasks.delete(task.id);
      close();
    } catch (err) {
      error = err instanceof Error ? err.message : "Couldn't delete the task.";
    } finally {
      busy = false;
    }
  }
</script>

<dialog tabindex="-1" {@attach sheet} onclose={close} onclick={(e) => e.target === e.currentTarget && close()} aria-labelledby="delete-title">
  {#if task}
    <div class="body">
      <h2 id="delete-title">Delete this task?</h2>
      <p>“{taskTitle(task)}” and its history will be deleted. This can’t be undone.</p>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <button class="delete" type="button" disabled={busy} onclick={remove}>{busy ? "Deleting…" : "Delete task"}</button>
      <button class="cancel" type="button" onclick={close}>Cancel</button>
    </div>
  {/if}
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

  .body {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: var(--space-lg) var(--space-md) calc(var(--space-md) + env(safe-area-inset-bottom));
  }

  h2 {
    margin: 0;
    font-size: var(--text-xl);
    font-weight: 600;
  }

  p {
    margin: 0 0 10px;
    font-size: var(--text-base);
    line-height: 21px;
    overflow-wrap: anywhere;
  }

  .error {
    color: var(--red);
    font-size: var(--text-md);
  }

  button {
    height: 48px;
    border: 0;
    border-radius: var(--radius-full);
    font: inherit;
    font-size: 16px;
    cursor: pointer;
  }

  button:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .delete {
    background: var(--red);
    color: var(--bg);
    font-weight: 600;
  }

  .cancel {
    background: var(--surface-2);
    color: var(--text);
    font-weight: 500;
  }
</style>
