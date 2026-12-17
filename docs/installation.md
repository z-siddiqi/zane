# Installing Zane

Zane runs a local service, Anchor, on your Mac. Anchor connects to Orbit, which you deploy to your own Cloudflare account, so you can run your agents and Codex tasks from your phone.

## Requirements

- macOS (Apple Silicon or Intel)
- [Bun](https://bun.sh) 1.2.21 or later
- A recent [Codex CLI](https://github.com/openai/codex), installed and signed in (`codex login`). Anchor uses Codex's app-server daemon (`codex app-server daemon`), and starts it if needed.

## Install

Run the install script:

```bash
curl -fsSL https://raw.githubusercontent.com/cospec-ai/zane/main/install.sh | bash
```

This clones the repo to `~/.zane`, installs Anchor dependencies, adds `zane` to your PATH, and prompts whether to run `zane self-host` immediately.

### Build from source

```bash
git clone https://github.com/cospec-ai/zane.git ~/.zane
cd ~/.zane/services/anchor && bun install
```

Add `~/.zane/bin` to your PATH.

## Setup

1. If you skipped deployment during install, run `zane self-host`
2. Run `zane start`
3. A device code is displayed in your terminal
4. A browser window opens to approve the code, confirmed with your passkey
5. Once approved, this Mac's credential is saved in your Keychain

## Running

Start Anchor:
```bash
zane start
```

Anchor connects to Codex and to Orbit. Open the Zane web app on your phone to start tasks and see what's waiting on you.

### Projects and agents

To see your projects on Home, list their folders in `~/.zane/.env`:

```bash
ZANE_PROJECTS=/Users/you/Projects/acme,/Users/you/Projects/blog
```

Each project's agents live in `.zane/agents/` inside it, and can be created from the app. See
[architecture.md](architecture.md#projects-and-agents) for the layout. Restart `zane start` after
changing `.env`.

## CLI Commands

| Command | Description |
|---------|-------------|
| `zane start` | Start the anchor service |
| `zane login` | Refresh credentials, then restart Anchor to use them |
| `zane doctor` | Check prerequisites and configuration |
| `zane config` | Open `.env` in your editor |
| `zane update` | Pull latest code and reinstall dependencies |
| `zane self-host` | Run the self-host setup wizard |
| `zane uninstall` | Remove Zane from your system |
| `zane version` | Print version |
| `zane help` | Show help |

`doctor` and `version` accept `--json`.

## Verify

Check that everything is configured correctly:
```bash
zane doctor
```

This checks for Bun, the Codex CLI and its daemon, Anchor's source and dependencies, `.env`, credentials, and whether Anchor is running.

## Updating

```bash
zane update
```

This discards local changes in `~/.zane`, pulls the latest code, reinstalls dependencies, and redeploys Orbit when self-host settings are present. Restart `zane start` afterwards.

**From before Macs had their own credentials:** each Mac has to log in once more, at the Mac. See
[auth.md](auth.md#upgrading-from-shared-sessions).

**From before v1.1.0:** an agent's tools and schedules moved out of its folder, where its tasks could
change them. For each agent, move `tools.json` and `schedules.json` from
`<project>/.zane/agents/<agent>/` into one file beside the folder, `<project>/.zane/agents/<agent>.json`:

```json
{ "tools": ["internet"], "schedules": [] }
```

Until then the agent has no tools or schedules. Local mode also needs `ANCHOR_TOKEN` now, and listens
only on `127.0.0.1` unless `ANCHOR_HOST` is set; see [local mode](../README.md#local-mode-no-cloudflare).

## Self-hosting

To deploy the entire stack to your own Cloudflare account:

```bash
zane self-host
```

See the [self-hosting guide](self-hosting.md) for prerequisites and a full walkthrough.

## Troubleshooting

### "zane: command not found"
Make sure `~/.zane/bin` is in your PATH:
```bash
echo 'export PATH="$HOME/.zane/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
```

### Connection issues
Run `zane login` to refresh credentials, then restart Anchor to use them.

### Check configuration
```bash
zane doctor
```
