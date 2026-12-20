<script lang="ts">
  import { untrack } from "svelte";
  import { Router } from "sv-router";

  import AuthGate from "./lib/components/AuthGate.svelte";
  import DeleteTaskSheet from "./lib/components/DeleteTaskSheet.svelte";
  import { access } from "./lib/access.svelte";
  import { account } from "./lib/account.svelte";
  import { anchors } from "./lib/anchors.svelte";
  import { auth } from "./lib/auth.svelte";
  import { config } from "./lib/config.svelte";
  import { clearImages } from "./lib/images";
  import { models } from "./lib/models.svelte";
  import { notifications } from "./lib/notifications.svelte";
  import { projects } from "./lib/projects.svelte";
  import { socket } from "./lib/socket.svelte";
  import { tasks } from "./lib/tasks.svelte";
  import { tools } from "./lib/tools.svelte";

  $effect(() => {
    if (auth.status !== "signed_in" || !auth.user?.id) return;
    // URL edits in Settings take effect on Connect, never while typing.
    untrack(() => socket.connect(config.url));
    return () => {
      if (auth.status === "signed_out") void notifications.unsubscribePush();
      socket.disconnect();
      tasks.clear();
      account.clear();
      access.clear();
      anchors.list = [];
      projects.list = [];
      projects.loaded = false;
      projects.scope = "all";
      models.options = [];
      tools.list = [];
      tools.error = null;
      clearImages();
    };
  });

  $effect(() => {
    if (socket.status === "reconnecting") untrack(() => void auth.recheck());
  });
</script>

<AuthGate>
  <div class="app">
    {#key auth.user?.id}
      <Router />
    {/key}
  </div>
  <DeleteTaskSheet />
</AuthGate>

<style>
  .app {
    height: 100%;
    max-width: var(--page-max-width);
    margin: 0 auto;
  }
</style>
