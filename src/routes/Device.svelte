<script lang="ts">
  import { auth } from "../lib/auth.svelte";
  import AuthShell from "../lib/components/AuthShell.svelte";

  /** XXXX-XXXX, as `zane start` prints it. */
  const format = (value: string) => value.replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, 8).replace(/^(.{4})(?=.)/, "$1-");

  let userCode = $state(format(new URLSearchParams(location.search).get("user_code") ?? ""));
  let success = $state(false);

  async function connect(event: SubmitEvent) {
    event.preventDefault();
    // Browsers only show the passkey prompt to a focused page, so the tapped button keeps focus.
    event.submitter?.focus({ preventScroll: true });
    if (await auth.approveDevice(userCode)) {
      success = true;
      setTimeout(() => (window.location.href = "/app"), 1500);
    }
  }
</script>

<svelte:head>
  <title>Connect your Mac — Zane</title>
</svelte:head>

<AuthShell back="/app">
  {#if success}
    <hgroup>
      <h1>Mac connected</h1>
      <p>Opening Zane…</p>
    </hgroup>
  {:else}
    <hgroup>
      <h1>Connect your Mac</h1>
      <p>Enter the code <code>zane start</code> shows in your terminal, then confirm with your passkey. Only enter a code from your own Mac.</p>
    </hgroup>
    <form class="stack" onsubmit={connect}>
      {#if auth.error}
        <div class="alert" role="alert">{auth.error}</div>
      {/if}
      <input
        class="field"
        placeholder="XXXX-XXXX"
        aria-label="Code"
        bind:value={() => userCode, (value) => (userCode = format(value))}
        autocomplete="off"
        spellcheck="false"
      />
      <button class="button" type="submit" disabled={userCode.length !== 9} aria-busy={auth.busy}>
        {auth.busy ? "Connecting..." : "Connect"}
      </button>
    </form>
  {/if}
</AuthShell>

<style>
  code {
    color: var(--text);
    font-family: var(--font-mono);
    font-size: 0.9em;
  }

  .field {
    min-height: 64px;
    font-family: var(--font-mono);
    font-size: 1.75rem;
    font-weight: 500;
    letter-spacing: 0.12em;
    text-align: center;
  }
</style>
