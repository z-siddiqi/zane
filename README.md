# Zane

Zane lets you run your projects from your phone with a small crew of agents that work on your Mac through [Codex](https://github.com/openai/codex). Give an agent a task, watch it work, and approve or answer when it needs you. Tasks started in the Codex app, the CLI or an editor show up too.

<p>
  <img src="docs/assets/screenshots/home.png" alt="Home: your agents, usage and recent tasks" width="240" />
  <img src="docs/assets/screenshots/agent.png" alt="An agent: its job, tools and tasks" width="240" />
  <img src="docs/assets/screenshots/chat.png" alt="A task: steps, changes and a command waiting for approval" width="240" />
</p>

## Features

- **Agents by project**: each project has agents with a job and their own tools, plus its repos
- **Start tasks remotely**: from your phone, with photos if useful
- **Live progress**: see each step in plain language, with commands, diffs and output when you want them
- **Approve or answer**: handle permission prompts and questions from anywhere, with push notifications
- **One Codex**: Zane joins the Codex app-server your Mac already runs, so tasks started anywhere can be continued from the phone
- **Plan mode**: review and approve plans before the agent writes code
- **No port forwarding**: Anchor connects out to Cloudflare; no open ports on your Mac
- **Passkey auth**: no passwords
- **Self-host first**: run Orbit in your own Cloudflare account

## How it works

```
   Phone / Browser
         |
         | Zane API over WebSocket
         ↓
   Orbit (Cloudflare Worker)
         ↑
         | WebSocket (outbound from the Mac)
         ↓
   Anchor (on your Mac)
         |
         | app-server protocol over a Unix socket
         ↓
   Codex app-server daemon
```

**Anchor** runs on your Mac. It joins the Codex app-server daemon and gives phones a small API of their own: tasks, messages and requests waiting on you. Phones never talk to Codex directly. **Orbit** is a Cloudflare Worker and Durable Object that serves the web app, signs you in with passkeys, relays between your devices and Anchor, and sends push notifications. The **web app** is a Svelte PWA.

See [architecture](docs/architecture.md) for the details.

## Quick start

### Requirements

- macOS (Apple Silicon or Intel)
- [Bun](https://bun.sh) 1.2.21 or later (`bun upgrade` to update)
- A recent [Codex CLI](https://github.com/openai/codex), installed and signed in

### Install

```bash
curl -fsSL https://raw.githubusercontent.com/cospec-ai/zane/main/install.sh | bash
```

The installer asks whether to run self-host deployment now or later.

### Run

```bash
zane start
```

If you skipped deployment during install, run:

```bash
zane self-host
zane start
```

On first run:

1. A device code appears in your terminal.
2. A browser window opens for authentication.
3. You sign in, then approve the code with your passkey.
4. Anchor connects to Codex and Orbit, and is ready for your phone.

To see your projects and their agents on Home, set `ZANE_PROJECTS` in `~/.zane/.env` (see [installation](docs/installation.md#projects-and-agents)).

This path deploys and uses your own Cloudflare account, and is the current generally available setup. Managed Orbit access is currently waitlist-only.

## Local Mode (No Cloudflare)

If your devices are on a trusted private network (e.g., Tailscale, WireGuard, or LAN), you can skip Cloudflare entirely and connect directly to Anchor.

```
   Phone / Browser
         |
         | WebSocket (shared token)
         ↓
   Anchor (on your Mac)
         |
         ↓
   Codex app-server daemon
```

### Setup

**If you installed via the install script and skipped self-host deployment:**

1. Let phones on your network connect, with a secret only you know:

   ```bash
   printf 'ANCHOR_HOST=0.0.0.0\nANCHOR_TOKEN=%s\n' "$(openssl rand -hex 32)" >> ~/.zane/.env
   ```

2. In one terminal, start Anchor:

   ```bash
   zane start
   ```

3. In a second terminal, start the web UI:

   ```bash
   cd ~/.zane && bun dev -- --host 0.0.0.0
   ```

4. Find your Mac's IP address:

   ```bash
   ipconfig getifaddr en0
   # or your Tailscale IP: tailscale ip -4
   ```

5. On your phone or tablet, open `http://<your-mac-ip>:5173`.

6. In Settings, set the Anchor URL to `ws://<your-mac-ip>:8788/ws?token=<ANCHOR_TOKEN>`, using the
   token from `~/.zane/.env`.

**If you are working from the source repo:**

1. Start Anchor:

   ```bash
   cd services/anchor && bun install
   ANCHOR_ORBIT_URL="" ANCHOR_HOST=0.0.0.0 ANCHOR_TOKEN=<secret> bun run dev
   ```

2. In a second terminal, start the web UI from the repo root:

   ```bash
   bun install && bun dev -- --host 0.0.0.0
   ```

3. Find your IP, then open `http://<your-ip>:5173` on your phone and set the Anchor URL to `ws://<your-ip>:8788/ws?token=<secret>` in Settings.

Local mode activates automatically when no `AUTH_URL` is configured — no sign-in required.

### When to use local mode

- **Tailscale / WireGuard** — devices on encrypted mesh network
- **Local development** — testing without Cloudflare deployment
- **Air-gapped environments** — no external network access

> **Security note:** Local mode's only protection is the shared token, sent over plain `ws://`. Anyone who has it can start tasks and answer approvals. Only use it on networks you trust (see [security](docs/security.md)).

## CLI

| Command | Description |
|---------|-------------|
| `zane start` | Start the Anchor service |
| `zane login` | Refresh credentials, then restart Anchor to use them |
| `zane doctor` | Check prerequisites and configuration |
| `zane config` | Open `.env` in your editor |
| `zane update` | Pull latest and reinstall |
| `zane self-host` | Deploy to your own Cloudflare account |
| `zane uninstall` | Remove Zane |

## Documentation

| Doc | Description |
|-----|-------------|
| [Installation](docs/installation.md) | Detailed install and setup guide |
| [Self-Hosting](docs/self-hosting.md) | Deploy to your own Cloudflare account |
| [Architecture](docs/architecture.md) | How the phone, Orbit, Anchor and Codex fit together |
| [Zane API](docs/api.md) | Every method and event between phone and Anchor |
| [Auth](docs/auth.md) | Passkeys, sessions and device login |
| [Security](docs/security.md) | What's protected, and known limitations |
| [Repo Structure](docs/repo-structure.md) | Project directory layout |
| [Vision](docs/vision.md) | Product vision and design principles |

## Contributing

Contributions are welcome. Please open an issue first to discuss what you'd like to change.

## License

[MIT](LICENSE)
