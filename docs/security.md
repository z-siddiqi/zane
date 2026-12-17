# Security

## What Zane protects against

- Someone else controlling the agent on your Mac, or reading its work.
- A stolen or replayed session.
- A phone, or anything pretending to be one, doing more on the Mac than Zane allows.
- Secrets ending up in logs.

## Trusting Orbit

Orbit authorises commands. Anchor runs whatever arrives over its Orbit socket, within the limits below,
and has no independent way to tell that you sent it. So these can command your agents:

- **Anyone with a live browser session.** If a session cookie is stolen, or a script runs in Zane's
  page, the attacker can start tasks, read their output and answer approvals, as you could. That lasts
  until you sign the browser out in Settings or the session goes 90 days without use. The attacker
  can't connect a Mac, or add or remove a passkey, without your passkey. They can sign out your
  browsers and disconnect your Macs.
- **Whoever controls Orbit**: its code, its Cloudflare account, or Cloudflare itself. Self-hosting
  makes that you.

A stolen Mac credential can't send commands or open your account. It can pose as that Mac: receive what
your phone sends, show it false results and send you notifications, until you disconnect it.

There is deliberately no second layer, such as commands signed by the browser, that would hold if Orbit
or a session were compromised. The limits under "What a phone can do" still apply to everyone.

## Controls

### Sign-in (Orbit)

- Passkeys only, through Better Auth. See [auth.md](auth.md).
- The web session is a secure HttpOnly cookie. No response gives page scripts a session token.
- Each Mac has its own credential, kept in the macOS Keychain. It opens only Anchor's socket, and Orbit
  stores only its hash.
- Connecting a Mac, adding a passkey and removing one each need a fresh passkey check, verified by
  Orbit. The last passkey can't be removed.
- Browsers and Macs can be revoked one at a time in Settings. That closes their open sockets and, for
  browsers, deletes their push subscription. Expiry does the same to sockets, and stops pushes.
- Every WebSocket upgrade is checked. Browser sockets must come from Orbit's own origin, so other
  sites can't open one with your cookie.
- Better Auth stores rate limits in D1. Orbit limits device code lookup, device approval and
  passkey confirmation to 10 requests per minute each. Code issuance and polling use the defaults.
- Each user has their own Durable Object, so one user's traffic never reaches another's devices.

### What a phone can do (Anchor)

- Phones speak only the Zane API. `rpc/router.ts` checks each `zane.*` call's params against its
  schema, maps it to a function and refuses everything else, so no phone can call Codex directly: not `thread/start` with its own
  settings, not `command/exec`, not config or file-system methods.
- Anchor decides every task's settings. Approval policy is always `on-request`, and the sandbox is
  at most `workspace-write`. Full disk access is refused whatever a phone asks for.
- An agent's instructions and tools are read from disk when a task starts. The phone only says
  where the task runs. Its tools and schedules sit beside its folder, where its tasks can't write.
- An agent without the Internet tool has no network in its sandbox and Codex's web search off,
  since that search runs on OpenAI's side rather than in the sandbox. Keep `web_search = "disabled"`
  and every Mac MCP server `enabled = false` in Codex's config: Anchor switches them on only for
  agents granted them, so plain tasks get neither.
- Anchor's local server listens on `127.0.0.1` only, unless `ANCHOR_HOST` says otherwise. Its
  WebSocket, for local mode, accepts only connections carrying `ANCHOR_TOKEN`, and no one when
  that isn't set, so neither web pages nor other devices can use it without the token.
- Agents reach Anchor's MCP server with a random token per agent, held in their threads' config,
  which Codex doesn't write to disk. Anchor keeps only hashes of each agent's last five tokens
  (in `~/.local/share/zane/zane.db`), so a turn running across a restart keeps working and an
  agent that reads the database can't act as another. A call must come from one of that agent's own
  tasks, and only the tools its grants list (`zane`) exist for it. Other tasks don't get the server.
- Photos sent to a task must be files Anchor saved itself (`~/.local/share/zane/uploads`).
- `zane.images.read` returns images only from the task's folder, Codex's generated images, the
  uploads folder or temporary folders, checked after resolving symlinks.

### Codex

- Anchor joins the Codex app-server daemon that the Codex app and CLI use. Codex reads its own
  `~/.codex/config.toml`, so settings such as `approvals_reviewer = "auto_review"` apply to Zane's
  tasks too: Codex's reviewer may approve a request before it reaches the phone.
- The daemon sends approvals to every client attached to a task and takes the first answer. A
  phone can therefore answer for a task started in the terminal while Zane has it open. Zane never
  answers anything else on another client's behalf.

### Transport and hosting

- Phones reach Orbit over HTTPS and WSS. Anchor only opens outbound connections, so the Mac needs
  no open ports.
- The web app is served with strict headers (`public/_headers`): a content security policy that
  allows only Zane's own scripts, `frame-ancestors 'none'`, HSTS, `nosniff`, and no camera,
  microphone or location access.

## Known limitations

- Local mode's token is one shared secret, sent in the WebSocket URL over plain `ws://`. Anyone
  who sees it, or the traffic, can use the whole Zane API. Use local mode only on networks you
  trust, such as Tailscale.
- Cloudflare terminates TLS, so Orbit could read the traffic it relays. There's no end-to-end
  encryption between phone and Mac.
- The Keychain limits Anchor's token to Bun, not to Zane: another script run by the same Bun, as you,
  may be able to read it.
- If Orbit can't reach the relay when you sign out, that session's other open sockets could last until
  the daily check. Revoking in Settings reports the failure instead, and can be repeated.
- A push already handed to the browser's push service can still arrive after a revocation.
- Photos sent from the phone stay in `~/.local/share/zane/uploads`. Nothing deletes them.
- Cloudflare Workers observability is on, so Orbit's logs (such as WebSocket upgrades with user ids)
  are kept by Cloudflare. Message contents aren't logged.

## Planned

- Delete old uploads.
- Optional end-to-end encryption between phone and Mac.

## Operational guidance

- Lost a phone? In Settings on another device, sign its browser out, then remove its passkey if it
  doesn't sync to your other devices. Keep a second passkey, so losing one doesn't lock you out.
- If a Mac is lost or its credential leaks, disconnect it in Settings. Run `zane login` to connect
  it again.
- Only approve a device code you can see in your own terminal. Approving someone else's connects
  their computer to your account.
- Don't share Anchor credentials between people; each person's Anchor should sign in as them.
- Review `approvals_reviewer` in `~/.codex/config.toml`: it decides how often you're asked at all.
