<script lang="ts">
  /** Stands where an agent's face would, for a task that runs in a plain folder. */
  const { size = 40 }: { size?: number } = $props();
</script>

<span class="folder" style:--size="{size}px" aria-hidden="true">
  <svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
</span>

<style>
  .folder {
    width: var(--size);
    height: var(--size);
    flex-shrink: 0;
    display: grid;
    place-items: center;
    color: var(--muted);
  }

  svg {
    width: calc(var(--size) * 0.55);
    height: calc(var(--size) * 0.55);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linejoin: round;
  }
</style>
