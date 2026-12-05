<script lang="ts">
  interface Props {
    name: string | null;
    running: number;
    /** Usage levels 0–3, column by column. */
    levels: number[];
    weeks: number;
    weeklyPercent: number | null;
  }

  const { name, running, levels, weeks, weeklyPercent }: Props = $props();
  const status = $derived(
    !name ? "Offline" : running ? `Online · ${running} ${running === 1 ? "agent" : "agents"} running` : "Online",
  );
</script>

<section class="card" aria-label="Your Mac">
  <div class="mac">
    <span class="icon" aria-hidden="true">
      <svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="11" rx="2" /><path d="M2 19h20" /></svg>
    </span>
    <span class="text">
      <span class="name">{name ?? "Your Mac"}</span>
      <span class="status"><span class={["dot", { online: !!name }]}></span>{status}</span>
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
    fill: none;
    stroke: var(--text);
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .text {
    display: flex;
    flex-direction: column;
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

  .dot {
    width: 7px;
    height: 7px;
    border-radius: var(--radius-full);
    background: var(--faint);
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
