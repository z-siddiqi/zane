<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    back: string;
    backLabel?: string;
    title: string;
    subtitle?: string;
    /** Shown before the title, such as the agent's glyph. */
    lead?: Snippet;
    trailing?: Snippet;
    divider?: boolean;
  }

  const { back, backLabel = "Back", title, subtitle, lead, trailing, divider = false }: Props = $props();
</script>

<header class={{ divider }}>
  <a class="back" href={back} aria-label={backLabel}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="15 6 9 12 15 18" /></svg>
  </a>
  {@render lead?.()}
  <div class="titles">
    <h1>{title}</h1>
    {#if subtitle}<span class="subtitle">{subtitle}</span>{/if}
  </div>
  {@render trailing?.()}
</header>

<style>
  header {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 20px var(--space-md) 14px;
  }

  .divider {
    border-bottom: 1px solid var(--line);
  }

  .back {
    width: var(--touch);
    height: var(--touch);
    flex-shrink: 0;
    display: grid;
    place-items: center;
    border-radius: var(--radius-full);
    background: var(--surface);
    color: var(--text);
  }

  svg {
    width: 20px;
    height: 20px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .titles {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  h1 {
    margin: 0;
    overflow: hidden;
    font-size: var(--text-lg);
    font-weight: 600;
    line-height: 22px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .subtitle {
    overflow: hidden;
    color: var(--muted);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    line-height: 16px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
</style>
