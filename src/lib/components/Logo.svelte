<script lang="ts">
  interface Props {
    /** Pixel size in px; the mark is five of them across. */
    cell: number;
  }

  const { cell }: Props = $props();
  // The first face of the crew: ears, two eyes, a round chin.
  const MARK = "X...XXXXXXX.X.XXXXXX.XXX.";
</script>

<div class="logo" style:--cell="{cell}px" aria-hidden="true">
  {#each MARK as c, i (i)}
    <span class:on={c === "X"}></span>
  {/each}
</div>

<style>
  .logo {
    display: grid;
    grid-template-columns: repeat(5, var(--cell));
    grid-auto-rows: var(--cell);
    flex-shrink: 0;
  }

  .on {
    background: var(--green);
  }
</style>
