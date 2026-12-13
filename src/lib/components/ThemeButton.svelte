<script lang="ts">
  import { theme } from "../theme.svelte";

  const icons = { system: "◐", light: "○", dark: "●" };
</script>

<button type="button" onclick={() => theme.cycle()} title="Theme: {theme.current}" aria-label="Theme: {theme.current}">
  {icons[theme.current]}
</button>

<style>
  button {
    width: var(--touch);
    height: var(--touch);
    flex-shrink: 0;
    border: 0;
    border-radius: var(--radius-full);
    background: var(--surface);
    color: var(--text);
    font-size: var(--text-xl);
    line-height: 1;
    cursor: pointer;
  }
</style>
