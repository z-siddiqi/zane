<script lang="ts">
  import { auth } from "../lib/auth.svelte";
  import { navigate } from "../router";
  import AuthPageLayout from "../lib/components/AuthPageLayout.svelte";

  const isSignedIn = $derived(auth.status === "signed_in");

  $effect(() => {
    if (isSignedIn) navigate("/app");
  });
</script>

<svelte:head>
  <title>Sign in — Zane</title>
</svelte:head>

<AuthPageLayout>
  <h1>Sign in</h1>
  <p class="subtitle">Use your passkey to access Zane.</p>

  {#if auth.error}
    <div class="auth-error">{auth.error}</div>
  {/if}

  <button
    class="primary-btn"
    type="button"
    onclick={() => auth.signIn()}
    disabled={auth.busy}
  >
    {auth.busy ? "Working..." : "Sign in with passkey"}
  </button>
  <a class="link-btn" href="/register">Create new account</a>
</AuthPageLayout>

<style>
  h1 {
    margin: 0;
    font-size: clamp(1.5rem, 3vw, 2rem);
  }

  .subtitle {
    margin: 0;
    color: var(--muted);
    font-size: var(--text-md);
    line-height: 1.5;
  }


  .auth-error {
    padding: var(--space-sm);
    border-radius: var(--radius-sm);
    background: var(--red-surface);
    color: var(--red);
    font-size: var(--text-md);
  }

  .primary-btn {
    padding: var(--space-sm) var(--space-md);
    border-radius: var(--radius-sm);
    font-family: var(--font-mono);
    font-size: var(--text-md);
    line-height: 1;
    cursor: pointer;
    border: 1px solid var(--line);
    background: var(--text, var(--green));
    color: var(--bg, var(--bg));
  }

  .primary-btn:hover {
    opacity: 0.9;
  }

  .primary-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .link-btn {
    align-self: flex-start;
    color: var(--muted);
    font-family: var(--font-mono);
    font-size: var(--text-md);
    text-decoration: underline;
  }

  .link-btn:hover {
    color: var(--text);
  }
</style>
