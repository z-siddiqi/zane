<script lang="ts">
  import { auth } from "../lib/auth.svelte";
  import { config } from "../lib/config.svelte";
  import { pwa } from "../lib/pwa.svelte";
  import LandingPage from "../lib/components/LandingPage.svelte";

  const isSignedIn = $derived(auth.status === "signed_in");
  const hasConfiguredUrl = $derived(Boolean(config.url.trim()));
</script>

{#snippet localMode()}Local mode, no sign-in needed{/snippet}

<LandingPage note={auth.isLocalMode ? localMode : undefined}>
  {#snippet header()}
    {#if pwa.canInstall && !pwa.isStandalone}
      <button class="button small secondary" type="button" onclick={() => pwa.install()}>Install app</button>
    {/if}
    {#if isSignedIn && auth.isLocalMode && !hasConfiguredUrl}
      <a class="button small secondary" href="/settings">Connect</a>
    {:else if isSignedIn}
      <a class="button small secondary" href="/app">Go to app</a>
    {:else}
      <a class="button small secondary" href="/login">Sign in</a>
    {/if}
  {/snippet}

  {#snippet actions()}
    {#if auth.isLocalMode && hasConfiguredUrl}
      <a class="button" href="/app">Go to app</a>
      <a class="button secondary" href="/settings">Settings</a>
    {:else if auth.isLocalMode}
      <a class="button" href="/settings">Configure Anchor URL</a>
    {:else if !isSignedIn}
      <a class="button" href="/login">Sign in</a>
      <a class="button secondary" href="/register">Create account</a>
    {/if}
  {/snippet}
</LandingPage>
