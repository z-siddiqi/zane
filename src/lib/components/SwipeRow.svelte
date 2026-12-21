<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    label: string;
    onDelete: () => void;
    children: Snippet;
  }

  const { label, onDelete, children }: Props = $props();

  const WIDTH = 92;
  const SLOP = 8;

  let row: HTMLElement;
  let offset = $state(0);
  let dragging = $state(false);
  let start: { x: number; y: number; from: number } | null = null;
  let swallowClick = false;

  const open = $derived(offset === -WIDTH);
  const slide = (x: number) => (offset = Math.min(0, Math.max(-WIDTH, x)));
  const snap = () => (offset = offset < -WIDTH / 2 ? -WIDTH : 0);

  // Pressing, scrolling or tabbing anywhere else closes an open row.
  $effect(() => {
    if (!open) return;
    const events = ["pointerdown", "wheel", "focusin"];
    const close = (event: Event) => {
      if (!row.contains(event.target as Node)) offset = 0;
    };
    for (const type of events) document.addEventListener(type, close);
    return () => {
      for (const type of events) document.removeEventListener(type, close);
    };
  });

  function down(event: PointerEvent) {
    if (event.button !== 0) return;
    start = { x: event.clientX, y: event.clientY, from: offset };
    swallowClick = false;
  }

  function move(event: PointerEvent) {
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!dragging) {
      if (Math.hypot(dx, dy) < SLOP) return;
      if (Math.abs(dy) >= Math.abs(dx)) {
        start = null;
        return;
      }
      dragging = true;
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    }
    slide(start.from + dx);
  }

  function up() {
    if (dragging) {
      swallowClick = true;
      snap();
    }
    start = null;
    dragging = false;
  }

  // A drag ends in a click, and a click on an open row only closes it.
  function click(event: MouseEvent) {
    if (!swallowClick && offset === 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (!swallowClick) offset = 0;
  }

  // Trackpad swipes. Not passive, so the browser doesn't also go back a page.
  function trackpad(node: HTMLElement) {
    let timer: ReturnType<typeof setTimeout>;
    const wheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      event.preventDefault();
      dragging = true;
      slide(offset - event.deltaX);
      clearTimeout(timer);
      timer = setTimeout(() => {
        dragging = false;
        snap();
      }, 120);
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => {
      clearTimeout(timer);
      node.removeEventListener("wheel", wheel);
    };
  }
</script>

<div class="swipe" bind:this={row}>
  <div
    class={["content", { dragging }]}
    style:transform="translateX({offset}px)"
    role="presentation"
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
    onclickcapture={click}
    ondragstart={(event) => event.preventDefault()}
    {@attach trackpad}
  >
    {@render children()}
  </div>
  <button
    class="delete"
    type="button"
    style:width="{WIDTH}px"
    aria-label="Delete {label}"
    onfocus={() => (offset = -WIDTH)}
    onclick={() => {
      offset = 0;
      onDelete();
    }}
  >
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><polyline points="4 7 20 7" /><path d="M10 11v6M14 11v6" /><path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" /><path d="M9 7V4h6v3" /></svg>
    Delete
  </button>
</div>

<style>
  .swipe {
    position: relative;
    overflow: hidden;
    /* Keeps rows from painting over the sticky composer. */
    isolation: isolate;
  }

  .delete {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    border: 0;
    background: var(--red);
    color: var(--bg);
    font-size: var(--text-sm);
    font-weight: 600;
  }

  .content {
    position: relative;
    z-index: 1;
    background: var(--bg);
    touch-action: pan-y;
    -webkit-user-select: none;
    user-select: none;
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
