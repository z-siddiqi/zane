# Anchor

Runs on the Mac. Joins the Codex app-server daemon and serves the Zane API to phones, directly
(local mode) or through Orbit. See [architecture](../../docs/architecture.md) and the
[Zane API](../../docs/api.md).

## Run

```bash
cd services/anchor
bun install
bun run dev
```

Requirements:

- A recent Codex CLI, signed in (`codex login`). Anchor runs `codex app-server daemon start`, which
  does nothing if the daemon is already running, and connects to its socket.

## Configuration

`zane start` loads `~/.zane/.env`.

| Variable | Default | Description |
|----------|---------|-------------|
| `ANCHOR_PORT` | `8788` | Local HTTP and WebSocket port |
| `ANCHOR_HOST` | `127.0.0.1` | Where the local server listens; `0.0.0.0` for phones in local mode |
| `ANCHOR_TOKEN` | _(empty)_ | Local mode's secret, passed as `?token=`. Empty turns the local socket off |
| `ANCHOR_ORBIT_URL` | _(empty)_ | Orbit's Anchor WebSocket (`wss://…/ws/anchor`). Empty for local mode. |
| `AUTH_URL` | _(empty)_ | Orbit's URL, for device login |
| `ZANE_PROJECTS` | _(empty)_ | Project folders, comma separated |
| `ZANE_CREDENTIALS_FILE` | _(empty)_ | Where the session token is saved; `zane` sets it to `~/.zane/credentials.json` |
| `ZANE_FORCE_LOGIN` | _(empty)_ | `1` signs in again even with saved credentials at startup |

## Endpoints

- `ws://localhost:8788/ws?token=…`: the Zane API, for phones in local mode
- `POST /mcp`: Anchor's MCP server, for agents' tasks only (each with its own token)
- `GET /health`: `{ status, codex, orbit, uptime, port }`
