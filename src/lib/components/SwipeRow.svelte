<script lang="ts" module>
  /** Closes whichever row is open, so only one shows its Delete at a time. */
  let closeOpen: (() => void) | null = null;
</script>

<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    /** Names the row for the Delete button, e.g. the task's title. */
    label: string;
    onDelete: () => void;
    children: Snippet;
  }

  const { label, onDelete, children }: Props = $props();

  const WIDTH = 92;
  /** How far a finger moves before the row decides it's a swipe or a scroll. */
  const SLOP = 8;

  let offset = $state(0);
  let dragging = $state(false);
  let start: { x: number; y: number; from: number } | null = null;
  let swiping = false;
  /** Swallows the click a drag ends with, so it doesn't open the task. */
  let justSwiped = false;

  function settle(open: boolean) {
    offset = open ? -WIDTH : 0;
    if (open) {
      if (closeOpen !== close) closeOpen?.();
      closeOpen = close;
    } else if (closeOpen === close) {
      closeOpen = null;
    }
  }

  function close() {
    settle(false);
  }

  function down(event: PointerEvent) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    start = { x: event.clientX, y: event.clientY, from: offset };
    swiping = false;
  }

  function move(event: PointerEvent) {
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!swiping) {
      if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
      // Mostly vertical: it's a scroll, leave it to the browser.
      if (Math.abs(dy) >= Math.abs(dx)) {
        start = null;
        return;
      }
      swiping = true;
      dragging = true;
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    }
    offset = Math.min(0, Math.max(-WIDTH, start.from + dx));
  }

  function up() {
    if (swiping) {
      justSwiped = true;
      settle(offset < -WIDTH / 2);
    }
    start = null;
    swiping = false;
    dragging = false;
  }

  function click(event: MouseEvent) {
    if (justSwiped || offset !== 0) {
      event.preventDefault();
      event.stopPropagation();
      if (!justSwiped) close();
    }
    justSwiped = false;
  }
</script>

<div class="swipe">
  <div
    class={["content", { dragging }]}
    style:transform="translateX({offset}px)"
    role="presentation"
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
    onclickcapture={click}
  >
    {@render children()}
  </div>
  <button class="delete" type="button" aria-label="Delete {label}" onfocus={() => settle(true)} onclick={() => { close(); onDelete(); }}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="4 7 20 7" /><path d="M10 11v6M14 11v6" /><path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" /><path d="M9 7V4h6v3" /></svg>
    Delete
  </button>
</div>

<style>
  .swipe {
    position: relative;
    overflow: hidden;
    /* Keeps the content's z-index inside the row, so rows never paint over the sticky composer. */
    isolation: isolate;
  }

  .delete {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: 92px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    border: 0;
    background: var(--red);
    color: var(--bg);
    font: inherit;
    font-size: var(--text-sm);
    font-weight: 600;
    cursor: pointer;
  }

  .delete svg {
    width: 20px;
    height: 20px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .content {
    position: relative;
    z-index: 1;
    background: var(--bg);
    /* Vertical drags scroll the page; sideways ones are ours. */
    touch-action: pan-y;
    transition: transform 180ms ease;
  }

  .dragging {
    transition: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .content {
      transition: none;
    }
  }
</style>
