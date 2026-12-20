<script lang="ts">
  import LandingPage from "../src/lib/components/LandingPage.svelte";

  let email = $state("");
  let busy = $state(false);
  let joined = $state<string | null>(null);
  let error = $state<string | null>(null);

  async function join(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    error = null;
    try {
      const response = await fetch("/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = (await response.json()) as { ok?: boolean; message?: string; error?: string };
      if (data.ok) joined = data.message ?? "You're on the list.";
      else error = data.error ?? "Something went wrong.";
    } catch {
      error = "Unable to reach the server.";
    } finally {
      busy = false;
    }
  }
</script>

<LandingPage>
  {#snippet actions()}
    <a class="button" href="https://github.com/z-siddiqi/zane" target="_blank" rel="noopener">Self host</a>
    {#if joined}
      <span class="joined" role="status">{joined}</span>
    {:else}
      <form class="waitlist" onsubmit={join}>
        <input type="email" placeholder="you@example.com" aria-label="Email" autocomplete="email" bind:value={email} />
        <button type="submit" disabled={busy || !email.trim()}>{busy ? "Joining…" : "Join the waitlist"}</button>
      </form>
    {/if}
  {/snippet}

  {#snippet note()}
    {#if error}<span class="error" role="alert">{error}</span>{:else}The waitlist is for the hosted version.{/if}
  {/snippet}
</LandingPage>

<style>
  .waitlist {
    min-height: 52px;
    display: flex;
    align-items: center;
    gap: var(--space-xs);
    padding: var(--space-xs) var(--space-xs) var(--space-xs) 20px;
    border-radius: var(--radius-full);
    background: var(--surface);
  }

  input {
    flex: 1;
    min-width: 0;
    border: 0;
    outline: none;
    background: none;
    color: var(--text);
    font: inherit;
  }

  button {
    min-height: var(--touch);
    padding: 0 18px;
    border: 0;
    border-radius: var(--radius-full);
    background: var(--surface-2);
    color: var(--text);
    font: inherit;
    font-size: var(--text-base);
    font-weight: 500;
    white-space: nowrap;
  }

  button:disabled {
    opacity: 0.5;
  }

  .joined {
    align-self: center;
    color: var(--green);
  }

  .error {
    color: var(--red);
  }

  @media (min-width: 768px) {
    .waitlist {
      flex: 0 1 380px;
    }
  }
</style>
