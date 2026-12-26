<script lang="ts">
  import { mount, unmount } from "svelte";

  import { openImage } from "../images";
  import { renderMarkdown } from "../markdown";
  import ChatImage from "./ChatImage.svelte";
  import type { Message } from "../../../shared/api";

  interface Props {
    message: Message;
    taskId: string;
  }

  const { message, taskId }: Props = $props();

  function localImages(node: HTMLElement) {
    void message.text;
    for (const link of node.querySelectorAll<HTMLAnchorElement>("a[data-image]")) {
      link.onclick = (e) => {
        if (e.defaultPrevented) return;
        e.preventDefault();
        openImage(taskId, link.dataset.image!).catch((err) => (link.textContent = err instanceof Error ? err.message : "Couldn't load the image."));
      };
    }
    const images = [...node.querySelectorAll<HTMLElement>("span[data-image]")].map((target) => {
      const alt = target.textContent ?? "";
      target.textContent = "";
      return mount(ChatImage, { target, props: { taskId, src: target.dataset.image!, alt } });
    });
    return () => images.forEach((image) => void unmount(image));
  }
</script>

{#if message.images}
  <div class={["images", { mine: message.role === "user" }]}>
    {#each message.images as src (src)}<ChatImage {taskId} {src} />{/each}
  </div>
{/if}
{#if message.kind === "image"}
  <!-- the images above are the whole message -->
{:else if message.role === "user"}
  {#if message.text}<p class={["bubble", { sending: message.sending }]}>{message.text}</p>{/if}
{:else if message.kind === "error" || message.kind === "warning"}
  <p class={["notice", message.kind]}>{message.text}</p>
{:else if message.kind === "compaction"}
  <p class="notice">Context compacted</p>
{:else}
  <svelte:boundary>
    <div class="text" {@attach localImages}>{@html renderMarkdown(message.text)}</div>
    {#snippet failed()}<p class="text">{message.text}</p>{/snippet}
  </svelte:boundary>
{/if}

<style>
  .bubble {
    align-self: flex-end;
    max-width: 80%;
    margin: 0;
    padding: 11px 15px;
    border-radius: 20px 20px 6px 20px;
    background: var(--text);
    color: var(--bg);
    font-size: var(--text-base);
    line-height: 21px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .images {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-xs);
  }

  .mine {
    align-self: flex-end;
    justify-content: flex-end;
  }

  .sending {
    opacity: 0.6;
  }

  .notice {
    margin: 0;
    color: var(--muted);
    font-size: var(--text-md);
  }

  .notice.error {
    color: var(--red);
  }

  .notice.warning {
    color: var(--amber);
  }

  .text {
    margin: 0;
    font-size: var(--text-base);
    line-height: 22px;
    overflow-wrap: anywhere;
  }

  .text :global(:is(p, ul, ol, pre, blockquote, table)) {
    margin: 0 0 var(--space-sm);
  }

  .text :global(:last-child) {
    margin-bottom: 0;
  }

  .text :global(:is(h1, h2, h3, h4)) {
    margin: var(--space-md) 0 var(--space-sm);
    font-size: var(--text-lg);
    font-weight: 600;
  }

  .text :global(:is(ul, ol)) {
    padding-left: 1.25rem;
  }

  .text :global(code) {
    font-family: var(--font-mono);
    font-size: 0.9em;
  }

  .text :global(pre) {
    overflow-x: auto;
    padding: var(--space-sm) 10px;
    border-radius: var(--radius-sm);
    background: var(--surface);
    font-size: var(--text-sm);
    line-height: 18px;
  }

  /* Agents can embed full-size screenshots; never let one widen the thread. */
  .text :global(img) {
    max-width: 100%;
    height: auto;
  }

  .text :global(blockquote) {
    padding-left: var(--space-md);
    color: var(--muted);
  }

  .text :global(a) {
    color: var(--green);
  }

  .text :global(table) {
    display: block;
    overflow-x: auto;
    border-collapse: collapse;
    font-size: var(--text-md);
  }

  .text :global(:is(th, td)) {
    padding: var(--space-xs) var(--space-sm);
    border-bottom: 1px solid var(--line);
    text-align: left;
    vertical-align: top;
    overflow-wrap: normal;
    white-space: nowrap;
  }

  .text :global(:is(th, td):last-child) {
    overflow-wrap: anywhere;
    white-space: normal;
  }

  .text :global(:is(th, td):last-child:not(:first-child)) {
    min-width: 16em;
  }

  .text :global(hr) {
    border: 0;
    border-top: 1px solid var(--line);
  }
</style>
