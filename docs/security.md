# Security

## What Zane protects against

- Someone else controlling the agent on your Mac, or reading its work.
- A stolen or replayed session.
- A phone, or anything pretending to be one, doing more on the Mac than Zane allows.
- Secrets ending up in logs.

## Controls

### Sign-in (Orbit)

- Passkeys only, through Better Auth. See [auth.md](auth.md).
- The web session is an HttpOnly cookie, so page scripts can't read it. Sessions last 90 days.
- Anchor signs in with the OAuth device flow and keeps a session token in
  `~/.zane/credentials.json` (mode `0600`).
- Every WebSocket upgrade is checked with Better Auth. Browser sockets must come from Orbit's own
  origin, so other sites can't open one with your cookie.
- Better Auth's rate limiting is on, stored in D1, with tighter limits (10 a minute) on the device
  login endpoints.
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
- `~/.zane/credentials.json` holds a 90-day session token in plain text. Anyone who reads it can
  connect as your Anchor until the session expires or is revoked.
- Photos sent from the phone stay in `~/.local/share/zane/uploads`. Nothing deletes them.
- Cloudflare Workers observability is on, so Orbit's logs (such as WebSocket upgrades with user ids)
  are kept by Cloudflare. Message contents aren't logged.

## Planned

- A Settings screen listing signed-in devices, with a way to sign each out.
- Delete old uploads.
- Optional end-to-end encryption between phone and Mac.

## Operational guidance

- Signing out in Settings ends that device's session only. Zane has no screen yet for revoking
  another device's session, so a lost phone stays signed in until its session expires.
- If the Mac's credentials leak, delete `~/.zane/credentials.json` and run `zane login`. The old
  token stays valid until it expires.
- Don't share Anchor credentials between people; each person's Anchor should sign in as them.
- Review `approvals_reviewer` in `~/.codex/config.toml`: it decides how often you're asked at all.
