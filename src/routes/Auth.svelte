<script lang="ts">
  import { auth } from "../lib/auth.svelte";
  import ThemeButton from "../lib/components/ThemeButton.svelte";
  import { navigate, route } from "../router";

  const registering = $derived(route.pathname === "/register");
  const title = $derived(registering ? "Create account" : "Sign in");
  const action = $derived(registering ? "Create passkey" : "Sign in with passkey");
  let username = $state("");

  $effect(() => {
    if (auth.status === "signed_in") navigate("/app");
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!registering) void auth.signIn();
    else if (username.trim()) void auth.register(username.trim());
  }
</script>

<svelte:head>
  <title>{title} — Zane</title>
</svelte:head>

<div class="login-page">
  <div class="login-left">
    <div class="login-form-wrapper">
      <header class="login-header">
        <a class="brand" href="/">zane</a>
        <ThemeButton />
      </header>

      <form class="stack" onsubmit={submit}>
        <h1>{title}</h1>
        <p class="subtitle">{registering ? "Register a new account with a passkey." : "Use your passkey to access Zane."}</p>
        {#if auth.error}
          <div class="auth-error" role="alert">{auth.error}</div>
        {/if}
        {#if registering}
          <input class="auth-input" placeholder="Username" aria-label="Username" autocomplete="username" bind:value={username} />
        {/if}
        <button class="primary-btn" type="submit" disabled={auth.busy || (registering && !username.trim())}>
          {auth.busy ? "Working..." : action}
        </button>
        {#if registering}
          <a class="link-btn" href="/login">Back to sign in</a>
        {:else}
          <a class="link-btn" href="/register">Create new account</a>
        {/if}
      </form>

      <footer class="login-footer">
        <a class="footer-link" href="https://github.com/z-siddiqi/zane" target="_blank" rel="noopener">GitHub</a>
      </footer>
    </div>
  </div>

  <div class="login-right">
    <div class="login-visual">
      <div class="visual-text">
        <span class="visual-label">Remote control for your local Codex.</span>
        <span class="visual-desc">Start and supervise Codex CLI sessions from any device.</span>
      </div>
    </div>
  </div>
</div>

<style>
  .login-page {
    display: flex;
    min-height: 100vh;
    width: 100vw;
    position: fixed;
    inset: 0;
    background: var(--bg);
    color: var(--text);
    font-family: var(--font-mono);
  }

  .login-left {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--space-lg) var(--space-md);
  }

  .login-form-wrapper {
    display: flex;
    flex-direction: column;
    width: 100%;
    max-width: 380px;
    min-height: calc(100vh - var(--space-lg) * 2);
  }

  .login-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: auto;
  }

  .brand {
    font-weight: 600;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--green);
    text-decoration: none;
  }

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
    background: var(--text);
    color: var(--bg);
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

  .login-footer {
    margin-top: auto;
    padding-top: var(--space-lg);
    text-align: center;
  }

  .footer-link {
    font-size: var(--text-xs);
    color: var(--muted);
    text-decoration: none;
    letter-spacing: 0.04em;
  }

  /* Right panel */
  .login-right {
    flex: 1;
    display: none;
  }

  @media (min-width: 768px) {
    .login-right {
      display: flex;
    }
  }

  .login-visual {
    flex: 1;
    display: flex;
    align-items: flex-end;
    justify-content: flex-start;
    padding: var(--space-xl);
    background:
      linear-gradient(135deg, rgba(255, 255, 255, 0.03) 0%, transparent 50%),
      var(--surface);
    border-left: 1px solid var(--line);
    position: relative;
    overflow: hidden;
  }

  .login-visual::before {
    content: "";
    position: absolute;
    inset: 0;
    background:
      repeating-linear-gradient(
        0deg,
        transparent,
        transparent 60px,
        var(--line) 60px,
        var(--line) 61px
      ),
      repeating-linear-gradient(
        90deg,
        transparent,
        transparent 60px,
        var(--line) 60px,
        var(--line) 61px
      );
    opacity: 0.5;
  }

  .visual-text {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--space-sm);
  }

  .visual-label {
    font-size: clamp(1.25rem, 2vw, 1.75rem);
    font-weight: 600;
    line-height: 1.3;
  }

  .visual-desc {
    font-size: var(--text-md);
    color: var(--muted);
    line-height: 1.5;
  }
</style>
