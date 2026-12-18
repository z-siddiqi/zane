<script lang="ts">
  import { glyph } from "../glyph";

  interface Props {
    name: string;
    /** Tile size in px. */
    size: number;
    /** Tile background: "bg" when it sits on a surface, as in the composer chip. */
    ground?: "surface" | "bg";
  }

  const { name, size, ground = "surface" }: Props = $props();
  const face = $derived(glyph(name));
</script>

<div
  class={["tile", ground]}
  style:--size="{size}px"
  style:--on="var(--glyph-{face.colour})"
  aria-hidden="true"
>
  {#each face.cells as filled, i (i)}
    <span class={{ filled }}></span>
  {/each}
</div>

<style>
  .tile {
    width: var(--size);
    height: var(--size);
    flex-shrink: 0;
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    /* Rows stay a fifth of the face, so a face with fewer rows sits in the middle. */
    grid-auto-rows: calc((100% - 4px) / 5);
    align-content: center;
    gap: 1px;
    padding: calc(var(--size) * 0.18);
    /* Scales with the tile, so small glyphs stay rounded squares: 12px at 44, 6px at 22. */
    border-radius: calc(var(--size) * 0.27);
  }

  .surface {
    background: var(--surface);
  }

  .bg {
    background: var(--bg);
  }

  span {
    border-radius: 1px;
  }

  .filled {
    background: var(--on);
  }
</style>
