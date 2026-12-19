<script lang="ts">
  import AgentGlyph from "../lib/components/AgentGlyph.svelte";
  import Logo from "../lib/components/Logo.svelte";

  const CREW = [
    { name: "Site", mood: "waiting" },
    { name: "Ops", mood: "working" },
    { name: "Writer", mood: "idle" },
    { name: "Analyst", mood: "idle" },
    { name: "Inbox", mood: "idle" },
  ] as const;
  let email = $state("");
  let busy = $state(false);
  let message = $state<string | null>(null);
  let error = $state<string | null>(null);

  async function join(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !email.trim()) return;
    busy = true;
    error = null;
    try {
      const res = await fetch("/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (data.ok) message = data.message ?? "You're on the list.";
      else error = data.error ?? "Something went wrong.";
    } catch {
      error = "Unable to reach the server.";
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>Zane</title>
</svelte:head>

<div class="landing">
  <header>
    <span class="brand"><Logo cell={5} />Zane</span>
    <a class="button secondary" href="https://github.com/z-siddiqi/zane" target="_blank" rel="noopener">GitHub</a>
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

      <div class="actions">
        <a class="button" href="https://github.com/z-siddiqi/zane" target="_blank" rel="noopener">Self host</a>
        {#if message}
          <p class="note" role="status">{message}</p>
        {:else}
          <form class="waitlist" onsubmit={join}>
            <label class="hidden" for="email">Email</label>
            <input id="email" type="email" placeholder="you@example.com" autocomplete="email" bind:value={email} />
            <button type="submit" disabled={busy || !email.trim()}>{busy ? "Joining…" : "Join the waitlist"}</button>
          </form>
        {/if}
      </div>
      {#if error}
        <p class="error" role="alert">{error}</p>
      {:else if !message}
        <p class="note">The waitlist is for the hosted version.</p>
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

  <footer>Open source under MIT</footer>
</div>

<style>
  .landing {
    min-height: 100dvh;
    max-width: 1100px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 2rem;
    padding: 1rem 1rem 1.5rem;
  }

  header {
    display: flex;
    align-items: center;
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
    gap: 2rem;
  }

  .hero {
    max-width: 680px;
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding: 0 4px;
  }

  .crew {
    display: flex;
    gap: 12px;
    margin-bottom: 0.5rem;
  }

  /* The same ring and badge as the app's agent strip. */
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
    border-radius: 50%;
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
    font-size: 1rem;
    line-height: 1.45;
  }

  .hero .note,
  .hero .error {
    font-size: 0.8125rem;
  }

  .hero .error {
    color: var(--red);
  }

  .actions {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 0.5rem;
  }

  .button {
    height: 52px;
    padding: 0 26px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 999px;
    background: var(--text);
    color: var(--bg);
    font-weight: 600;
    text-decoration: none;
  }

  .button.secondary {
    height: 44px;
    padding: 0 18px;
    background: var(--surface);
    color: var(--text);
    font-size: 0.9375rem;
    font-weight: 500;
  }

  .waitlist {
    height: 52px;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 4px 4px 20px;
    border-radius: 999px;
    background: var(--surface);
  }

  .waitlist input {
    flex: 1;
    min-width: 0;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--text);
  }

  .waitlist button {
    height: 44px;
    padding: 0 18px;
    border: 0;
    border-radius: 999px;
    background: var(--surface-2);
    color: var(--text);
    font-size: 0.9375rem;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
  }

  .waitlist button:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .actions .note {
    align-self: center;
    margin: 0;
    color: var(--green);
  }

  .hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .features {
    margin: 0;
    padding: 4px 0;
    list-style: none;
    display: grid;
    border-radius: 20px;
    background: var(--surface);
  }

  li {
    display: flex;
    gap: 12px;
    padding: 14px 1rem;
  }

  strong {
    display: block;
    font-size: 0.9375rem;
    font-weight: 500;
  }

  li span {
    color: var(--muted);
    font-size: 0.8125rem;
    line-height: 1.4;
  }

  footer {
    align-self: center;
    padding: 0.5rem;
    color: var(--muted);
    font-size: 0.8125rem;
  }

  @media (min-width: 768px) {
    .landing {
      padding: 1.5rem 40px;
    }

    .actions {
      flex-direction: row;
    }

    .waitlist {
      flex: 0 1 380px;
    }

    .features {
      grid-template-columns: repeat(3, 1fr);
      gap: 1rem;
      padding: 0;
      background: none;
    }

    li {
      flex-direction: column;
      padding: 20px;
      border-radius: 20px;
      background: var(--surface);
    }
  }
</style>
