<script lang="ts">
  import { auth } from "../lib/auth.svelte";
  import { navigate } from "../router";
  import AuthPageLayout from "../lib/components/AuthPageLayout.svelte";

  let newUsername = $state("");
  const isSignedIn = $derived(auth.status === "signed_in");

  $effect(() => {
    if (isSignedIn) navigate("/app");
  });
</script>

<svelte:head>
  <title>Create account — Zane</title>
</svelte:head>

<AuthPageLayout>
  <h1>Create account</h1>
  <p class="subtitle">Register a new account with a passkey.</p>

  {#if auth.error}
    <div class="auth-error">{auth.error}</div>
  {/if}

  <input
    type="text"
    class="auth-input"
    placeholder="Username"
    bind:value={newUsername}
    onkeydown={(e) => {
      if (e.key === "Enter" && newUsername.trim()) auth.register(newUsername.trim());
    }}
  />
  <button
    class="primary-btn"
    type="button"
    onclick={() => auth.register(newUsername.trim())}
    disabled={auth.busy || !newUsername.trim()}
  >
    {auth.busy ? "Working..." : "Create passkey"}
  </button>
  <a class="link-btn" href="/login">Back to sign in</a>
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

  .auth-input {
    padding: var(--space-sm) var(--space-md);
    border-radius: var(--radius-sm);
    border: 1px solid var(--line);
    background: var(--bg);
    color: var(--text);
    font-family: var(--font-mono);
    font-size: var(--text-md);
    outline: none;
  }

  .auth-input:focus {
    border-color: var(--muted);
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
