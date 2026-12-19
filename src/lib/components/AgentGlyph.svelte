<script lang="ts">
  import { glyph, type Mood } from "../glyph";

  interface Props {
    name: string;
    /** Tile size in px. */
    size: number;
    /** Tile background: "bg" when it sits on a surface, as in the composer chip. */
    ground?: "surface" | "bg";
    mood?: Mood;
  }

  const { name, size, ground = "surface", mood = "idle" }: Props = $props();
  const face = $derived(glyph(name, mood));
  // Whole pixels, so the cells don't seam.
  const cell = $derived(Math.floor((size * 0.64) / 5));
</script>

<div
  class={["tile", ground]}
  style:--size="{size}px"
  style:--cell="{cell}px"
  style:--on="var(--glyph-{face.colour})"
  style:--blush="var(--glyph-blush-{face.colour})"
  style:--blink="-{face.blink}s"
  aria-hidden="true"
>
  {#each face.cells as kind, i (i)}
    <span class={kind}></span>
  {/each}
</div>

<style>
  .tile {
    width: var(--size);
    height: var(--size);
    flex-shrink: 0;
    display: grid;
    grid-template-columns: repeat(5, var(--cell));
    grid-auto-rows: var(--cell);
    align-content: center;
    justify-content: center;
    /* Scales with the tile, so small glyphs stay rounded squares: 12px at 44, 6px at 22. */
    border-radius: calc(var(--size) * 0.27);
    background: var(--ground);
  }

  .surface {
    --ground: var(--surface);
  }

  .bg {
    --ground: var(--bg);
  }

  .body {
    background: var(--on);
  }

  .blush {
    background: var(--blush);
  }

  .eye,
  .mouth {
    background: var(--ground);
  }

  .eye {
    animation: blink 5s var(--blink) infinite;
  }

  @keyframes blink {
    0%,
    94%,
    100% {
      background: var(--ground);
    }
    96% {
      background: var(--on);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .eye {
      animation: none;
    }
  }
</style>
