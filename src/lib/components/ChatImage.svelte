<script lang="ts">
  import { imageUrl, openImage } from "../images";

  interface Props {
    taskId: string;
    src: string;
    alt?: string;
  }

  const { taskId, src, alt = "" }: Props = $props();
  const url = $derived(imageUrl(taskId, src));

  function open(e: MouseEvent) {
    e.preventDefault(); // an image can sit inside a link
    void openImage(taskId, src);
  }
</script>

{#await url}
  <span class="image loading"></span>
{:then href}
  <button type="button" aria-label={alt || "Open image"} onclick={open}><img class="image" src={href} alt="" /></button>
{:catch err}
  <span class="image failed">{err instanceof Error ? err.message : "Couldn't load the image."}</span>
{/await}

<style>
  button {
    max-width: 100%;
    padding: 0;
    border: 0;
    background: none;
    cursor: zoom-in;
  }

  .image {
    display: block;
    max-width: min(100%, 320px);
    border-radius: var(--radius-lg);
    overflow: hidden;
    background: var(--surface);
  }

  img {
    max-height: 320px;
  }

  .loading {
    width: 200px;
    height: 150px;
  }

  .failed {
    padding: var(--space-sm) var(--space-md);
    color: var(--muted);
    font-size: var(--text-sm);
  }
</style>
