<script lang="ts">
  import { theme } from "../theme.svelte";

  const icons = { system: "◐", light: "○", dark: "●" };
</script>

<button type="button" onclick={() => theme.cycle()} title="Theme: {theme.current}" aria-label="Theme: {theme.current}">
  {icons[theme.current]}
</button>

<style>
  button {
    background: transparent;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    padding: var(--space-xs) var(--space-sm);
    color: var(--text);
    font: var(--text-md)/1 var(--font-mono);
    cursor: pointer;
  }
</style>
