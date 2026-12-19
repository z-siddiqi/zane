<script lang="ts">
  import { auth } from "../lib/auth.svelte";
  import { config } from "../lib/config.svelte";
  import { pwa } from "../lib/pwa.svelte";
  import AgentGlyph from "../lib/components/AgentGlyph.svelte";
  import Logo from "../lib/components/Logo.svelte";

  const isSignedIn = $derived(auth.status === "signed_in");
  const hasConfiguredUrl = $derived(Boolean(config.url.trim()));

  const CREW = [
    { name: "Site", mood: "waiting" },
    { name: "Ops", mood: "working" },
    { name: "Writer", mood: "idle" },
    { name: "Analyst", mood: "idle" },
    { name: "Inbox", mood: "idle" },
  ] as const;
</script>

<svelte:head>
  <title>Zane</title>
</svelte:head>

<div class="landing">
  <header>
    <span class="brand"><Logo cell={5} />Zane</span>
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
  </header>

  <main>
    <section class="hero">
      <div class="crew" aria-hidden="true">
        {#each CREW as { name, mood } (name)}
          <span class={["face", mood]}><AgentGlyph {name} {mood} size={56} /></span>
        {/each}
      </div>
      <h1>Codex agents that work while you're away.</h1>
      <p>Give each project a few agents. They run through Codex on your Mac and ping your phone when they need you.</p>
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
        <AgentGlyph name="Inbox" size={40} ground="bg" />
        <div><strong>On a schedule</strong><span>Agents check in hourly, daily or weekly, and skip the run when there's nothing new.</span></div>
      </li>
      <li>
        <AgentGlyph name="Ops" mood="working" size={40} ground="bg" />
        <div><strong>On your Mac</strong><span>The work runs in Codex on your machine, not in the cloud.</span></div>
      </li>
      <li>
        <AgentGlyph name="Site" mood="waiting" size={40} ground="bg" />
        <div><strong>On your phone</strong><span>Get a push when an agent needs you, then approve or reply right there.</span></div>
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
    white-space: nowrap;
  }

  .brand {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 10px;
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

  .crew {
    display: flex;
    gap: 12px;
    margin-bottom: var(--space-sm);
  }

  /* The same ring and badge as the agent strip. */
  .face {
    position: relative;
    border-radius: 15px;
  }

  .working {
    box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px var(--green);
  }

  .waiting::after {
    content: "";
    position: absolute;
    top: -4px;
    right: -4px;
    width: 12px;
    height: 12px;
    border: 3px solid var(--bg);
    border-radius: var(--radius-full);
    background: var(--amber);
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
