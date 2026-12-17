# Self-Hosting

Zane can be fully self-hosted on your own Cloudflare account. The `zane self-host` wizard automates the entire process, but this page explains what it does and what you need beforehand.

## Prerequisites

- **macOS** with [Bun](https://bun.sh) and a recent [Codex CLI](https://github.com/openai/codex) installed and signed in
- **A Cloudflare account** (the [free tier](https://www.cloudflare.com/plans/) is sufficient)
- **Zane installed** via the [install script](installation.md)

The wizard will install [Wrangler](https://developers.cloudflare.com/workers/wrangler/) (the Cloudflare CLI) and prompt you to log in if needed.

## What gets deployed

One Cloudflare Worker, **Orbit**, which:

- serves the web app (built into `dist/`) from its own origin,
- signs users in with passkeys (Better Auth) and Anchor with device login,
- relays WebSocket traffic between your devices and Anchor through a Durable Object, and
- sends push notifications.

It also creates a **D1 database** named `zane` for accounts, sessions, passkeys, Macs, device codes,
rate limits and push subscriptions.

The wizard generates `BETTER_AUTH_SECRET` and a VAPID key pair for push, and sets them as Orbit's
Cloudflare secrets.

## Running the wizard

```bash
zane self-host
```

You can run this either:

1. During `install.sh` when prompted, or
2. Later from your terminal with `zane self-host`.

The wizard's steps:

0. Checks for an interactive terminal, Bun and OpenSSL
1. Checks for Wrangler and your Cloudflare login
2. Creates (or reuses) the D1 database
3. Writes the database ID into `services/orbit/wrangler.jsonc`
4. Generates the auth secret and VAPID keys
5. Runs the database migration
6. Builds the web app
7. Deploys Orbit and sets its secrets
8. Writes Anchor's `~/.zane/.env` with Orbit's URLs

At the end, it prints your app's URL and next steps.

## Failure behavior

`zane self-host` fails fast on critical steps (migration, build, Orbit deploy, secrets) and exits non-zero on failure.

If it fails, fix the reported issue and rerun `zane self-host`. The flow is designed to be safely rerunnable.

## After deployment

1. Open the app URL printed by the wizard and create your account
2. Run `zane start` to sign Anchor in and connect it to Orbit
3. Optionally, set `ZANE_PROJECTS` in `~/.zane/.env` to your project folders (comma separated)
   so Home shows their agents and repos. See [architecture.md](architecture.md#projects-and-agents).

## Updating a self-hosted deployment

`zane update` rebuilds the web app, applies the database migration and redeploys Orbit when
self-host settings are present in `.env`.

To redeploy by hand (the migration is safe to run again, and has to come before the deploy):

```bash
cd ~/.zane
VAPID_PUBLIC_KEY=$(grep '^VAPID_PUBLIC_KEY=' .env | cut -d= -f2-) bun run build
bun run migrate
cd services/orbit && bunx wrangler deploy
```

## Architecture

See [architecture.md](architecture.md) for details on how the components communicate.
