<script lang="ts">
  import type { Snippet } from "svelte";

  import { durationLabel } from "../labels";

  interface Props {
    durationMs?: number;
    files: number;
    added: number;
    removed: number;
    /** The folded work, shown on tap. */
    children: Snippet;
  }

  const { durationMs, files, added, removed, children }: Props = $props();
  let open = $state(false);
</script>

<div class="worked">
  <button type="button" aria-expanded={open} onclick={() => (open = !open)}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5" /></svg>
    <span>
      <span class="title">{durationMs === undefined ? "Worked." : `Worked for ${durationLabel(durationMs)}.`}</span>
      {#if files}
        Changed {files === 1 ? "1 file" : `${files} files`}
        {#if added}<span class="added">+{added}</span>{/if}
        {#if removed}<span class="removed">−{removed}</span>{/if}
      {/if}
    </span>
  </button>
  {#if open}
    <div class="work">{@render children()}</div>
  {/if}
</div>

<style>
  .worked {
    display: flex;
    flex-direction: column;
  }

  button {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: var(--touch);
    padding: 6px 0;
    border: 0;
    background: none;
    color: var(--muted);
    font-size: var(--text-md);
    line-height: 21px;
    text-align: left;
    cursor: pointer;
  }

  svg {
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    fill: none;
    stroke: var(--faint);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .title {
    color: var(--text);
  }

  .added,
  .removed {
    font-family: var(--font-mono);
    font-size: var(--text-code);
  }

  .added {
    color: var(--green);
  }

  .removed {
    color: var(--red);
  }

  .work {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
</style>
