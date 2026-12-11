<script lang="ts">
  import { imageUrl } from "../images";

  interface Props {
    threadId: string;
    src: string;
  }

  const { threadId, src }: Props = $props();
  const url = $derived(imageUrl(threadId, src));
</script>

{#await url}
  <span class="image loading"></span>
{:then href}
  <img class="image" src={href} alt="" />
{:catch err}
  <span class="image failed">{err instanceof Error ? err.message : "Couldn't load the image."}</span>
{/await}

<style>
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
