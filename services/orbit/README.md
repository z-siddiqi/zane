# Orbit

Cloudflare Worker that serves the web app, signs users in, relays between phones and Anchor, and
sends push notifications. See [architecture](../../docs/architecture.md#orbit) and
[auth](../../docs/auth.md).

## Run (local)

```bash
cd services/orbit
bun install
bun run dev
```

## Endpoints

- `/auth/*`: passkeys, device login, sessions and Macs; only the routes in `AUTH_PATHS` (`src/auth.ts`)
- `GET /ws/client`: phones, with the session cookie
- `GET /ws/anchor`: Anchor, with its Mac's bearer token
- Everything else: the web app from `../../dist`

## Secrets

`BETTER_AUTH_SECRET`, and `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` for push.
`zane self-host` sets them.

## D1

`zane self-host` creates the database and applies the schema. By hand:

1. Create a D1 database named `zane`.
2. Put its id in `wrangler.jsonc`.
3. Apply the schema:

```bash
bunx wrangler d1 execute zane --remote --file ../../migrations/0001_create_tables.sql
```
