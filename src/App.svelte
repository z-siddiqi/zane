<script lang="ts">
  import { Router } from "sv-router";
  import AuthGate from "./lib/components/AuthGate.svelte";
  import { connectionManager } from "./lib/connection-manager.svelte";
  import { auth } from "./lib/auth.svelte";

  $effect(() => {
    if (auth.status === "signed_in") {
      connectionManager.ensureConnectedOnLoad();
    }
  });
</script>

<AuthGate>
  <div class="app">
    <Router />
  </div>
</AuthGate>

<style>
  .app {
    height: 100%;
    max-width: var(--page-max-width);
    margin: 0 auto;
  }
</style>
