<script lang="ts">
  import { auth } from "../lib/auth.svelte";
  import AuthShell from "../lib/components/AuthShell.svelte";
  import { navigate, route } from "../router";

  const registering = $derived(route.pathname === "/register");
  let username = $state("");

  $effect(() => {
    if (auth.status === "signed_in") navigate("/app");
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    // Browsers only show the passkey prompt to a focused page, so the tapped button keeps focus.
    event.submitter?.focus({ preventScroll: true });
    if (!registering) void auth.signIn();
    else if (username.trim()) void auth.register(username.trim());
  }
</script>

<svelte:head>
  <title>{registering ? "Create account" : "Sign in"} — Zane</title>
</svelte:head>

<AuthShell back={registering ? "/login" : "/"}>
  <hgroup>
    <h1>{registering ? "Create account" : "Sign in"}</h1>
    <p>{registering ? "Pick a username. Your passkey is the password." : "Use your passkey to open Zane."}</p>
  </hgroup>
  <form class="stack" onsubmit={submit}>
    {#if auth.error}
      <div class="alert" role="alert">{auth.error}</div>
    {/if}
    {#if registering}
      <input class="field" placeholder="Username" aria-label="Username" autocomplete="username" bind:value={username} />
    {/if}
    <button class="button" type="submit" disabled={registering && !username.trim()} aria-busy={auth.busy}>
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4" /><path d="M10.8 12.2 20 3m-4 4 3 3m-1-5 2 2" /></svg>
      {auth.busy ? "Working..." : registering ? "Create passkey" : "Sign in with passkey"}
    </button>
    <a class="switch" href={registering ? "/login" : "/register"}>
      {registering ? "Have an account?" : "New here?"}
      <span>{registering ? "Sign in" : "Create an account"}</span>
    </a>
  </form>
</AuthShell>

<style>
  svg {
    width: 18px;
    height: 18px;
  }

  .switch {
    align-self: center;
    padding: 12px;
    color: var(--muted);
    font-size: var(--text-base);
    text-decoration: none;
  }

  .switch span {
    color: var(--text);
    font-weight: 500;
  }
</style>
