<script lang="ts">
  import type { Snippet } from "svelte";

  import ThemeButton from "./ThemeButton.svelte";

  const { back, children }: { back?: string; children: Snippet } = $props();
</script>

<div class="shell">
  <div class="side">
    <div class="column">
      <header>
        {#if back}
          <a class="back" href={back} aria-label="Back">
            <svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="15 6 9 12 15 18" /></svg>
          </a>
        {/if}
        <ThemeButton />
      </header>
      <main>{@render children()}</main>
      <a class="github" href="https://github.com/z-siddiqi/zane" target="_blank" rel="noopener">GitHub</a>
    </div>
  </div>
  <aside>
    <strong>Remote control for your local Codex.</strong>
    <span>Start and supervise Codex sessions on your Mac from any device.</span>
  </aside>
</div>

<style>
  /* Fixed to the viewport so the panel reaches the edge past the app's max width. */
  .shell {
    position: fixed;
    inset: 0;
    overflow-y: auto;
    display: flex;
  }

  .side {
    flex: 1;
    display: flex;
    justify-content: center;
    padding: var(--space-md) var(--space-md) var(--space-lg);
  }

  .column {
    width: 100%;
    max-width: 380px;
    display: flex;
    flex-direction: column;
  }

  header {
    display: flex;
    justify-content: flex-end;
  }

  .back {
    width: var(--touch);
    height: var(--touch);
    margin-right: auto;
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

  main {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 28px;
    padding: 0 4px;
  }

  main :global(h1) {
    margin: 0 0 var(--space-sm);
    font-size: 1.875rem;
    font-weight: 600;
    letter-spacing: -0.02em;
  }

  main :global(hgroup p) {
    margin: 0;
    color: var(--muted);
    font-size: var(--text-lg);
    line-height: 1.45;
  }

  .github {
    align-self: center;
    padding: var(--space-sm);
    color: var(--muted);
    font-size: var(--text-sm);
    text-decoration: none;
  }

  aside {
    display: none;
  }

  @media (min-width: 768px) {
    aside {
      flex: 1;
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      gap: 10px;
      padding: 40px;
      border-left: 1px solid var(--line);
      --grid: color-mix(in srgb, var(--text) 5%, transparent);
      background:
        repeating-linear-gradient(0deg, transparent 0 63px, var(--grid) 63px 64px),
        repeating-linear-gradient(90deg, transparent 0 63px, var(--grid) 63px 64px),
        var(--surface);
    }

    strong {
      max-width: 460px;
      font-size: 2rem;
      line-height: 1.2;
      font-weight: 600;
      letter-spacing: -0.02em;
    }

    span {
      color: var(--muted);
      font-size: var(--text-lg);
    }
  }
</style>
