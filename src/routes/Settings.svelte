<script lang="ts">
  import { auth } from "../lib/auth.svelte";
  import { theme, type Theme } from "../lib/theme.svelte";
  import { config } from "../lib/config.svelte";
  import { pwa } from "../lib/pwa.svelte";
  import { socket } from "../lib/socket.svelte";
  import { account } from "../lib/account.svelte";
  import { anchors } from "../lib/anchors.svelte";
  import { notifications } from "../lib/notifications.svelte";
  import { tools } from "../lib/tools.svelte";
  import type { RateLimitWindow } from "../lib/types";
  import TopBar from "../lib/components/TopBar.svelte";

  const DAY_MS = 24 * 60 * 60 * 1000;
  const themes: { value: Theme; label: string }[] = [
    { value: "system", label: "Auto" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
  ];
  const accountLabels: Record<string, string> = { chatgpt: "ChatGPT", apiKey: "API key", amazonBedrock: "Amazon Bedrock" };
  const platformLabels: Record<string, string> = { darwin: "macOS", linux: "Linux", win32: "Windows" };
  const resetOutcomes: Record<string, string> = {
    reset: "Limits reset.",
    nothingToReset: "Nothing to reset yet.",
    noCredit: "No resets left.",
    alreadyRedeemed: "That reset was already used.",
  };

  const isIos = typeof navigator !== "undefined" && /iPad|iPhone|iPod/.test(navigator.userAgent);
  const info = $derived(account.info);
  const plan = $derived.by(() => {
    if (!info) return "";
    if (info.type === "chatgpt" && info.planType) return `ChatGPT ${info.planType[0].toUpperCase()}${info.planType.slice(1)}`;
    const type = info.type || "account";
    return info.plan ?? info.planType ?? accountLabels[type] ?? type;
  });
  const limits = $derived.by(() => {
    const { rateLimits, rateLimitsByLimitId } = account.limits ?? {};
    const all = Object.values(rateLimitsByLimitId ?? {});
    return all.length || !rateLimits ? all : [rateLimits];
  });
  const credits = $derived(account.limits?.rateLimitResetCredits?.credits?.filter((c) => c.status === "available") ?? []);
  const firstExpiry = $derived(Math.min(...credits.map((c) => c.expiresAt ?? Infinity)));
  const connected = $derived(socket.status === "connected");
  const connecting = $derived(socket.status === "connecting" || socket.status === "reconnecting");

  let confirmingReset = $state(false);
  let resetting = $state(false);
  let resetMessage = $state<string | null>(null);

  $effect(() => {
    if (connected) void account.refresh();
    else account.clear();
  });

  function windowName(window: RateLimitWindow, fallback: string): string {
    const mins = window.windowDurationMins ?? 0;
    if (mins >= 7 * 24 * 60) return "Weekly limit";
    if (mins >= 24 * 60) return `${Math.round(mins / 1440)}-day limit`;
    if (mins >= 60) return `${Math.round(mins / 60)}-hour limit`;
    return mins ? `${mins}-minute limit` : fallback;
  }

  /** "16:47", "tomorrow 6:52" or "Dec 13". */
  function when(seconds: number): string {
    const date = new Date(seconds * 1000);
    const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    if (date.toDateString() === new Date().toDateString()) return time;
    if (date.toDateString() === new Date(Date.now() + DAY_MS).toDateString()) return `tomorrow ${time}`;
    return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  function since(iso: string): string {
    const date = new Date(iso);
    return date.toDateString() === new Date().toDateString()
      ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
      : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  async function useReset() {
    resetting = true;
    try {
      const { outcome } = await socket.request<{ outcome: string }>("zane.account.resetLimits");
      await account.refresh();
      resetMessage = resetOutcomes[outcome] ?? outcome;
    } catch (err) {
      resetMessage = err instanceof Error ? err.message : "Reset failed.";
    } finally {
      resetting = false;
      confirmingReset = false;
    }
  }

  function setMode(local: boolean) {
    if (local === auth.isLocalMode) return;
    if (local) auth.enableLocalMode();
    else auth.disableLocalMode();
  }

  function toggleConnection() {
    if (connected || connecting) socket.disconnect();
    else socket.connect(config.url);
  }

  function toggleNotifications() {
    if (notifications.pushSubscribed) void notifications.unsubscribePush();
    else void notifications.subscribePush();
  }
</script>

<svelte:head>
  <title>Settings · Zane</title>
</svelte:head>

{#snippet chevron()}
  <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><polyline points="9 6 15 12 9 18" /></svg>
{/snippet}

<div class="settings">
  <TopBar back="/app" title="Settings" />

  {#if info}
    <div class="account">
      <span class="avatar" aria-hidden="true">{(info.email ?? info.name ?? "?")[0].toUpperCase()}</span>
      <span class="text">
        <span class="name">{info.email ?? info.name ?? "Signed in"}</span>
        {#if plan}<span class="sub">{plan}</span>{/if}
      </span>
    </div>
  {:else if account.error}
    <p class="error">{account.error}</p>
  {/if}

  {#if limits.length || credits.length}
    <section>
      <h2>Usage</h2>
      <div class="card padded">
        {#each limits as limit (limit.limitId)}
          {#if limits.length > 1 && limit.limitName}<h3>{limit.limitName}</h3>{/if}
          {#each [limit.primary, limit.secondary] as window, i (i)}
            {#if window}
              <div class="limit">
                <div class="limit-top">
                  <span class="label">{windowName(window, i ? "Secondary limit" : "Limit")}</span>
                  {#if window.resetsAt}<span class="sub">Resets {when(window.resetsAt)}</span>{/if}
                </div>
                <div class="bar"><span class={{ full: window.usedPercent >= 90 }} style:width="{Math.min(100, window.usedPercent)}%"></span></div>
                <span class="sub">{Math.round(window.usedPercent)}% used</span>
              </div>
            {/if}
          {/each}
          {#if limit.individualLimit}
            <p class="sub">Spend control: {limit.individualLimit.used} of {limit.individualLimit.limit} used</p>
          {/if}
          {#if limit.spendControlReached}<p class="warning">Spend control reached</p>{/if}
          {#if limit.credits && (limit.credits.unlimited || Number(limit.credits.balance ?? 0) > 0)}
            <p class="sub">Credits: {limit.credits.unlimited ? "unlimited" : limit.credits.balance}</p>
          {/if}
        {/each}

        {#if credits.length}
          <div class="row tight">
            <span class="text">
              <span class="label">
                {confirmingReset ? "Reset your limits now?" : `${credits.length} free reset${credits.length === 1 ? "" : "s"}`}
              </span>
              {#if Number.isFinite(firstExpiry)}
                <span class="sub">{credits.length > 1 ? "First expires" : "Expires"} {when(firstExpiry)}</span>
              {/if}
            </span>
            {#if confirmingReset}
              <button class="quiet" type="button" disabled={resetting} onclick={() => (confirmingReset = false)}>Cancel</button>
              <button class="pill" type="button" disabled={resetting} onclick={useReset}>{resetting ? "Resetting…" : "Reset"}</button>
            {:else}
              <button class="pill" type="button" onclick={() => ((confirmingReset = true), (resetMessage = null))}>Use one</button>
            {/if}
          </div>
        {/if}
        {#if resetMessage}<p class="sub">{resetMessage}</p>{/if}
      </div>
    </section>
  {/if}

  <section>
    <h2>Setup</h2>
    <div class="card">
      <a class="row" href="/tools">
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z" /></svg>
        <span class="text">
          <span class="label">Tools</span>
          <span class="sub">{tools.added.length ? tools.added.map((t) => t.displayName).join(", ") : "Gmail, Stripe and more"}</span>
        </span>
        {@render chevron()}
      </a>
      {#if !auth.isLocalMode && connected}
        {#each anchors.list as anchor (anchor.id)}
          <div class="row">
            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="11" rx="2" /><line x1="2" y1="19" x2="22" y2="19" /></svg>
            <span class="text">
              <span class="label">{anchor.hostname}</span>
              <span class="sub">{platformLabels[anchor.platform] ?? anchor.platform} · online since {since(anchor.connectedAt)}</span>
            </span>
            <span class="dot" aria-label="Online"></span>
          </div>
        {:else}
          <p class="note">No Mac connected. Run <code>zane start</code> on your Mac, then enter the code it shows at <a href="/device">/device</a>.</p>
        {/each}
      {/if}
    </div>
  </section>

  <section>
    <h2>This phone</h2>
    <div class="card">
      {#if auth.isLocalMode}
        <p class="note">Notifications require an Orbit connection.</p>
      {:else if notifications.pushAvailable}
        <div class="row">
          <span class="text">
            <span class="label" id="push-label">Notifications</span>
            <span class="sub">When an agent needs your OK</span>
          </span>
          {#if notifications.pushSubscribed}
            <button class="quiet" type="button" onclick={() => notifications.sendTestPush()}>Test</button>
          {/if}
          <button
            class={["switch", { on: notifications.pushSubscribed }]}
            type="button"
            role="switch"
            aria-checked={notifications.pushSubscribed}
            aria-labelledby="push-label"
            onclick={toggleNotifications}
          ><span></span></button>
        </div>
      {:else}
        <p class="note">
          {isIos && !pwa.isStandalone
            ? "For notifications, add Zane to your Home Screen: tap Share, then Add to Home Screen."
            : "Notifications aren't available in this browser."}
        </p>
      {/if}
      <div class="row">
        <span class="text"><span class="label">Theme</span></span>
        <div class="segments" role="radiogroup" aria-label="Theme">
          {#each themes as option (option.value)}
            <button
              type="button"
              role="radio"
              aria-checked={theme.current === option.value}
              class={{ on: theme.current === option.value }}
              onclick={() => theme.set(option.value)}
            >{option.label}</button>
          {/each}
        </div>
      </div>
    </div>
  </section>

  <section>
    <h2>Connection</h2>
    <div class="card padded">
      {#if auth.canToggleLocalMode}
        <div class="segments wide" role="radiogroup" aria-label="Connection">
          <button type="button" role="radio" aria-checked={!auth.isLocalMode} class={{ on: !auth.isLocalMode }} onclick={() => setMode(false)}>Through Orbit</button>
          <button type="button" role="radio" aria-checked={auth.isLocalMode} class={{ on: auth.isLocalMode }} onclick={() => setMode(true)}>Direct to Mac</button>
        </div>
      {/if}
      <label class="url">
        <span class="visually-hidden">{auth.isLocalMode ? "Anchor URL" : "Orbit URL"}</span>
        <input
          type="text"
          bind:value={config.url}
          placeholder={auth.isLocalMode ? "ws://<mac-ip>:8788/ws?token=…" : "wss://orbit.example.com/ws/client"}
          disabled={connected || connecting}
          autocomplete="off"
          spellcheck="false"
        />
      </label>
      <div class="status">
        <span class={["dot", { off: !connected, busy: connecting }]} aria-hidden="true"></span>
        <span class="sub">{connected ? "Connected" : connecting ? "Connecting…" : "Not connected"}</span>
        <button class="pill dark" type="button" onclick={toggleConnection}>
          {connected ? "Disconnect" : connecting ? "Cancel" : "Connect"}
        </button>
      </div>
      {#if socket.error}<p class="error">{socket.error}</p>{/if}
    </div>
  </section>

  {#if !auth.isLocalMode}
    <button class="sign-out" type="button" disabled={auth.busy} onclick={() => auth.signOut()}>Sign out</button>
  {/if}
</div>

<style>
  .settings > :global(header) {
    margin: 0 calc(-1 * var(--space-md));
  }

  .settings {
    max-width: var(--app-max-width);
    min-height: 100vh;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 24px;
    padding: 0 var(--space-md) calc(32px + env(safe-area-inset-bottom));
    box-sizing: border-box;
  }

  section {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  h2 {
    margin: 0;
    padding: 0 var(--space-xs);
    font-size: var(--text-lg);
    font-weight: 600;
  }

  h3 {
    margin: 0;
    font-size: var(--text-md);
    font-weight: 600;
    color: var(--muted);
  }

  p {
    margin: 0;
  }

  .account {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 var(--space-xs);
  }

  .avatar {
    width: 48px;
    height: 48px;
    flex-shrink: 0;
    display: grid;
    place-items: center;
    border-radius: 14px;
    background: var(--surface);
    font-size: 20px;
    font-weight: 600;
  }

  .account .name {
    font-size: var(--text-lg);
    font-weight: 500;
  }

  .card {
    display: flex;
    flex-direction: column;
    padding: 4px 0;
    border-radius: var(--radius-lg);
    background: var(--surface);
  }

  .card.padded {
    gap: 16px;
    padding: var(--space-md);
  }

  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    padding: 6px var(--space-md);
    box-sizing: border-box;
    color: var(--text);
    text-decoration: none;
  }

  .row.tight {
    min-height: 0;
    padding: 0;
  }

  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .label,
  .name {
    overflow: hidden;
    font-size: var(--text-base);
    font-weight: 500;
    line-height: 20px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .sub {
    overflow: hidden;
    color: var(--muted);
    font-size: var(--text-sm);
    line-height: 18px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .note {
    padding: 10px var(--space-md);
    color: var(--muted);
    font-size: var(--text-sm);
    line-height: 1.45;
  }

  .note a {
    color: var(--text);
  }

  .icon,
  .chevron {
    flex-shrink: 0;
    fill: none;
    stroke: var(--muted);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .icon {
    width: 22px;
    height: 22px;
  }

  .chevron {
    width: 18px;
    height: 18px;
  }

  .limit {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .limit-top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-sm);
  }

  .bar {
    height: 8px;
    overflow: hidden;
    border-radius: 4px;
    background: var(--bg);
  }

  .bar span {
    display: block;
    height: 100%;
    border-radius: 4px;
    background: var(--green);
  }

  .bar span.full {
    background: var(--amber);
  }

  .warning {
    color: var(--amber);
    font-size: var(--text-sm);
  }

  .error {
    padding: var(--space-sm) var(--space-md);
    border-radius: var(--radius-md);
    background: var(--red-surface);
    color: var(--red);
    font-size: var(--text-md);
  }

  .dot {
    width: 8px;
    height: 8px;
    flex-shrink: 0;
    border-radius: 50%;
    background: var(--green);
  }

  .dot.off {
    background: var(--muted);
  }

  .dot.busy {
    background: var(--amber);
  }

  button {
    font: inherit;
    cursor: pointer;
  }

  button:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .pill {
    flex-shrink: 0;
    height: 36px;
    padding: 0 16px;
    border: 0;
    border-radius: var(--radius-full);
    background: var(--text);
    color: var(--bg);
    font-size: var(--text-md);
    font-weight: 600;
  }

  .pill.dark {
    background: var(--bg);
    color: var(--text);
    font-weight: 500;
  }

  .quiet {
    flex-shrink: 0;
    height: 36px;
    padding: 0 8px;
    border: 0;
    background: none;
    color: var(--muted);
    font-size: var(--text-md);
  }

  .switch {
    position: relative;
    width: 48px;
    height: 28px;
    flex-shrink: 0;
    padding: 0;
    border: 0;
    border-radius: 14px;
    background: var(--bg);
    transition: background var(--transition-fast);
  }

  .switch span {
    position: absolute;
    top: 3px;
    left: 3px;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--muted);
    transition: transform var(--transition-fast);
  }

  .switch.on {
    background: var(--green);
  }

  .switch.on span {
    background: var(--bg);
    transform: translateX(20px);
  }

  .segments {
    display: flex;
    flex-shrink: 0;
    padding: 3px;
    border-radius: var(--radius-full);
    background: var(--bg);
  }

  .segments button {
    height: 30px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--radius-full);
    background: none;
    color: var(--muted);
    font-size: var(--text-md);
    font-weight: 500;
  }

  .segments button.on {
    background: var(--text);
    color: var(--bg);
  }

  .segments.wide button {
    flex: 1;
    height: 32px;
  }

  .url input {
    width: 100%;
    height: var(--touch);
    box-sizing: border-box;
    padding: 0 12px;
    border: 0;
    border-radius: var(--radius-md);
    outline: none;
    background: var(--bg);
    color: var(--text);
    font-family: var(--font-mono);
    font-size: 16px;
  }

  .url input:disabled {
    color: var(--muted);
  }

  .status {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .status .sub {
    flex: 1;
  }

  .sign-out {
    height: 48px;
    border: 0;
    border-radius: var(--radius-lg);
    background: var(--surface);
    color: var(--red);
    font-size: var(--text-base);
    font-weight: 500;
  }
</style>
