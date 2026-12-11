<script lang="ts">
  import { diffStats } from "../labels";

  interface Props {
    diff: string;
  }

  const { diff }: Props = $props();
  const PREVIEW_LINES = 3;

  const stats = $derived(diffStats(diff));
  const preview = $derived(
    diff.split("\n").filter((line) => /^[+-](?![+-]{2})/.test(line)).slice(0, PREVIEW_LINES),
  );
</script>

<details class="card">
  <summary class="head">
    <span>{stats.files} {stats.files === 1 ? "file" : "files"} changed</span>
    <span class="mono"><span class="added">+{stats.added}</span> <span class="removed">−{stats.removed}</span></span>
  </summary>
  {#if preview.length}
    <span class="preview">
      {#each preview as line, i (i)}
        <span class={line.startsWith("+") ? "added" : "removed"}>{line}</span>
      {/each}
    </span>
  {/if}
  <pre class="preview patch">{#each diff.split("\n") as line, i (i)}<span class={{ added: /^\+(?!\+\+)/.test(line), removed: /^-(?!--)/.test(line) }}>{line}</span>{"\n"}{/each}</pre>
</details>

<style>
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--space-sm);
    padding: 12px 14px;
    border-radius: var(--radius-lg);
    background: var(--surface);
    color: var(--muted);
    text-decoration: none;
  }

  .head {
    display: flex;
    list-style: none;
    cursor: pointer;
    justify-content: space-between;
    font-size: var(--text-sm);
  }

  .mono,
  .preview {
    font-family: var(--font-mono);
  }

  .preview {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    padding: var(--space-sm) 10px;
    border-radius: var(--radius-sm);
    background: var(--bg);
    font-size: var(--text-code);
    line-height: 18px;
  }

  .head::-webkit-details-marker {
    display: none;
  }

  /* Closed: a few changed lines. Open: the whole diff. */
  [open] .preview:not(.patch),
  .card:not([open]) .patch {
    display: none;
  }

  .patch {
    display: block;
    max-height: 60vh;
    margin: 0;
    overflow: auto;
  }

  .preview:not(.patch) span {
    overflow: hidden;
    white-space: pre;
    text-overflow: ellipsis;
  }

  .added {
    color: var(--green);
  }

  .removed {
    color: var(--red);
  }
</style>
