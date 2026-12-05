<script lang="ts">
  import { diffStats } from "../labels";

  interface Props {
    diff: string;
    href: string;
  }

  const { diff, href }: Props = $props();
  const PREVIEW_LINES = 3;

  const stats = $derived(diffStats(diff));
  const preview = $derived(
    diff.split("\n").filter((line) => /^[+-](?![+-]{2})/.test(line)).slice(0, PREVIEW_LINES),
  );
</script>

<a class="card" {href}>
  <span class="head">
    <span>{stats.files} {stats.files === 1 ? "file" : "files"} changed</span>
    <span class="mono"><span class="added">+{stats.added}</span> <span class="removed">−{stats.removed}</span></span>
  </span>
  {#if preview.length}
    <span class="preview">
      {#each preview as line, i (i)}
        <span class={line.startsWith("+") ? "added" : "removed"}>{line}</span>
      {/each}
    </span>
  {/if}
</a>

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

  .preview span {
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
