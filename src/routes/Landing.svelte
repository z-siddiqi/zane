<script lang="ts">
  import { auth } from "../lib/auth.svelte";
  import ThemeButton from "../lib/components/ThemeButton.svelte";
  import { config } from "../lib/config.svelte";
  import { pwa } from "../lib/pwa.svelte";

  const isSignedIn = $derived(auth.status === "signed_in");
  const hasConfiguredUrl = $derived(Boolean(config.url?.trim()));
</script>

<svelte:head>
  <title>Zane</title>
</svelte:head>

<div class="landing">
  <header>
    <span class="brand">Zane</span>
    {#if pwa.canInstall && !pwa.isStandalone}
      <button class="button small secondary" type="button" onclick={() => pwa.install()}>Install app</button>
    {/if}
    {#if isSignedIn && auth.isLocalMode && !hasConfiguredUrl}
      <a class="button small secondary" href="/settings">Configure connection</a>
    {:else if isSignedIn}
      <a class="button small secondary" href="/app">Go to app</a>
    {:else}
      <a class="button small secondary" href="/login">Sign in</a>
    {/if}
    <ThemeButton />
  </header>

  <main>
    <section class="hero">
      <h1>Remote control for your local Codex.</h1>
      <p>Start and supervise Codex sessions running on your Mac from your phone.</p>
      {#if auth.isLocalMode}
        <div class="actions">
          {#if hasConfiguredUrl}
            <a class="button" href="/app">Go to app</a>
            <a class="button secondary" href="/settings">Settings</a>
          {:else}
            <a class="button" href="/settings">Configure Anchor URL</a>
          {/if}
        </div>
        <p class="hint">Local mode, no sign-in needed</p>
      {:else if !isSignedIn}
        <div class="actions">
          <a class="button" href="/login">Sign in</a>
          <a class="button secondary" href="/register">Create account</a>
        </div>
      {/if}
    </section>

    <ul class="features">
      <li>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="11" rx="2" /><path d="M2 19h20" /></svg>
        <div><strong>Anchor</strong><span>Runs on your Mac and drives Codex. Your code never leaves it.</span></div>
      </li>
      <li>
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8" /></svg>
        <div><strong>Orbit</strong><span>Relays between your phone and Mac. No port forwarding or VPN.</span></div>
      </li>
      <li>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="2" width="10" height="20" rx="2.5" /><path d="M11 18h2" /></svg>
        <div><strong>Your phone</strong><span>Approve changes, review diffs and steer tasks from anywhere.</span></div>
      </li>
    </ul>
  </main>

  <a class="github" href="https://github.com/z-siddiqi/zane" target="_blank" rel="noopener">GitHub</a>
</div>

<style>
  .landing {
    min-height: 100dvh;
    max-width: var(--page-max-width);
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--space-xl);
    padding: var(--space-md) var(--space-md) var(--space-lg);
  }

  header {
    display: flex;
    align-items: center;
    gap: var(--space-sm);
  }

  .brand {
    flex: 1;
    padding: 0 4px;
    font-size: 1.5rem;
    font-weight: 600;
    letter-spacing: -0.01em;
  }

  main {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: var(--space-xl);
  }

  .hero {
    max-width: 640px;
    display: flex;
    flex-direction: column;
    gap: var(--space-md);
    padding: 0 4px;
  }

  h1 {
    margin: 0;
    font-size: clamp(2.125rem, 5vw, 3.5rem);
    line-height: 1.1;
    font-weight: 600;
    letter-spacing: -0.02em;
  }

  .hero p {
    margin: 0;
    color: var(--muted);
    font-size: var(--text-lg);
    line-height: 1.45;
  }

  .actions {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: var(--space-sm);
  }

  .hero .hint {
    font-size: var(--text-sm);
  }

  .features {
    margin: 0;
    padding: var(--space-xs) 0;
    list-style: none;
    display: grid;
    border-radius: var(--radius-lg);
    background: var(--surface);
  }

  li {
    display: flex;
    gap: 12px;
    padding: 14px var(--space-md);
  }

  svg {
    width: 22px;
    height: 22px;
    flex-shrink: 0;
    fill: none;
    stroke: var(--muted);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  strong {
    display: block;
    font-size: var(--text-base);
    font-weight: 500;
  }

  li span {
    color: var(--muted);
    font-size: var(--text-sm);
    line-height: 1.4;
  }

  .github {
    align-self: center;
    padding: var(--space-sm);
    color: var(--muted);
    font-size: var(--text-sm);
    text-decoration: none;
  }

  @media (min-width: 768px) {
    .landing {
      padding: var(--space-lg) 40px;
    }

    .actions {
      flex-direction: row;
    }

    .features {
      grid-template-columns: repeat(3, 1fr);
      gap: var(--space-md);
      padding: 0;
      background: none;
    }

    li {
      flex-direction: column;
      padding: 20px;
      border-radius: var(--radius-lg);
      background: var(--surface);
    }
  }
</style>
