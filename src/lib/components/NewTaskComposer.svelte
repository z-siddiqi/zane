<script lang="ts">
  import type { Snippet } from "svelte";

  import { navigate } from "../../router";
  import { models } from "../models.svelte";
  import { newTaskOptions } from "../runtime-controls";
  import { socket } from "../socket.svelte";
  import type { TaskOptions } from "../../../shared/api";
  import Composer from "./Composer.svelte";
  import ComposerOptions from "./ComposerOptions.svelte";

  interface Props {
    cwd?: string;
    placeholder: string;
    chip?: Snippet;
  }

  const { cwd, placeholder, chip }: Props = $props();
  let picks = $state<Partial<TaskOptions>>({});
  let optionsOpen = $state(false);
  const settings = $derived(newTaskOptions(picks, models.options, models.defaultModel));

  async function start(text: string, images: string[]) {
    if (!cwd) throw new Error("Pick a folder or agent first.");
    const { taskId } = await socket.request("zane.task.start", { cwd, text, images, options: settings });
    navigate("/thread/:id", { params: { id: taskId } });
  }
</script>

<div class="composer">
  <Composer
    label="Start a task"
    {placeholder}
    {chip}
    ready={!!cwd && socket.isHealthy}
    onSend={start}
    onOptions={() => (optionsOpen = true)}
  />
</div>

<ComposerOptions
  open={optionsOpen}
  {settings}
  models={models.options}
  onChange={(update) => (picks = { ...picks, ...update })}
  onClose={() => (optionsOpen = false)}
/>

<style>
  .composer {
    position: sticky;
    bottom: 0;
    margin: auto calc(-1 * var(--space-md)) calc(-1 * var(--space-md));
    padding: var(--space-sm) 12px max(var(--space-sm), env(safe-area-inset-bottom));
    background: var(--bg);
  }
</style>
