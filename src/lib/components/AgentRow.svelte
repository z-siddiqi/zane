<script lang="ts">
  import type { Snippet } from "svelte";
  import AgentGlyph from "./AgentGlyph.svelte";
  import FolderIcon from "./FolderIcon.svelte";

  interface Props {
    onclick: () => void;
    /** The agent's name, or the folder's. */
    title: string;
    /** A plain folder, not an agent: a folder icon instead of a face. */
    folder?: boolean;
    /** The line under the title. */
    children?: Snippet;
  }

  const { onclick, title, folder = false, children }: Props = $props();
</script>

<button type="button" class="row" {onclick}>
  {#if folder}<FolderIcon size={36} />{:else}<AgentGlyph name={title} size={36} />{/if}
  <span class="text">
    <span class="title">{title}</span>
    {#if children}<span class="detail">{@render children()}</span>{/if}
  </span>
</button>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px var(--space-xs);
    border: 0;
    border-radius: var(--radius-lg);
    background: transparent;
    color: var(--text);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .title,
  .detail {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .title {
    font-size: var(--text-md);
    font-weight: 500;
    line-height: 20px;
  }

  .detail {
    color: var(--muted);
    font-size: var(--text-sm);
    line-height: 18px;
  }
</style>
