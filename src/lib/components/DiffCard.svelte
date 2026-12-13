<script lang="ts">
  import { diffStats } from "../labels";

  interface Props {
    diff: string;
  }

  const { diff }: Props = $props();
  const stats = $derived(diffStats(diff));
</script>

<details class="card">
  <summary class="head">
    <span>{stats.files} {stats.files === 1 ? "file" : "files"} changed</span>
    <span class="mono"><span class="added">+{stats.added}</span> <span class="removed">−{stats.removed}</span></span>
  </summary>
  <pre class="patch">{#each diff.trimEnd().split("\n") as line, i (i)}{i ? "\n" : ""}<span class={{ added: /^\+(?!\+\+)/.test(line), removed: /^-(?!--)/.test(line) }}>{line}</span>{/each}</pre>
</details>

<style>
  .card {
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

  .mono {
    font-family: var(--font-mono);
  }

  .head::-webkit-details-marker {
    display: none;
  }

  .patch {
    max-height: 60vh;
    margin: var(--space-sm) 0 0;
    overflow: auto;
    padding: var(--space-sm) 10px;
    border-radius: var(--radius-sm);
    background: var(--bg);
    font-family: var(--font-mono);
    font-size: var(--text-code);
    line-height: 18px;
  }

  .added {
    color: var(--green);
  }

  .removed {
    color: var(--red);
  }
</style>
