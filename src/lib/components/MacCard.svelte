<script lang="ts">
  interface Props {
    name: string | null;
    /** Usage levels 0–3, column by column. */
    levels: number[];
    weeks: number;
    weeklyPercent: number | null;
    loading: boolean;
  }

  const { name, levels, weeks, weeklyPercent, loading }: Props = $props();
</script>

<section class="card" aria-label="Your Mac">
  <div class="mac">
    <span class="icon" aria-hidden="true">
      <svg class="icon" viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="11" rx="2" /><path d="M2 19h20" /></svg>
    </span>
    <span class="text">
      {#if loading}
        <span class="skeleton name-line"></span>
        <span class="skeleton status-line"></span>
      {:else}
        <span class="name">{name ?? "Your Mac"}</span>
        <span class="status"><span class={["dot", { online: !!name }]}></span>{name ? "Online" : "Offline"}</span>
      {/if}
    </span>
  </div>
  <div class="heat" style:--weeks={weeks} aria-hidden="true">
    {#each levels as level, i (i)}
      <span style:background="var(--heat-{level})"></span>
    {/each}
  </div>
  <div class="foot">
    <span>Last {weeks} weeks</span>
    {#if weeklyPercent !== null}<span class="mono">{weeklyPercent}% of weekly limit</span>{/if}
  </div>
</section>

<style>
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--space-md);
    padding: 18px;
    border-radius: var(--radius-xl);
    background: var(--surface);
  }

  .mac {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .icon {
    width: var(--touch);
    height: var(--touch);
    display: grid;
    place-items: center;
    border-radius: 14px;
    background: var(--surface-2);
  }

  .icon svg {
    width: 22px;
    height: 22px;
    stroke: var(--text);
  }

  .text {
    display: flex;
    flex-direction: column;
  }

  .name-line {
    width: 96px;
    height: 16px;
    margin: 3px 0;
  }

  .status-line {
    width: 56px;
    height: 12px;
    margin: 4px 0;
  }

  .name {
    font-size: var(--text-xl);
    font-weight: 600;
    line-height: 22px;
  }

  .status {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--muted);
    font-size: var(--text-md);
    line-height: 20px;
  }

  .dot.online {
    background: var(--green);
  }

  .heat {
    display: grid;
    grid-template-columns: repeat(var(--weeks), 1fr);
    grid-template-rows: repeat(7, auto);
    grid-auto-flow: column;
    gap: 3px;
  }

  .heat span {
    aspect-ratio: 1;
    border-radius: 2px;
  }

  .foot {
    display: flex;
    justify-content: space-between;
    color: var(--muted);
    font-size: var(--text-sm);
  }

  .mono {
    font-family: var(--font-mono);
  }
</style>
