# Auth

Orbit signs users in with [Better Auth](https://www.better-auth.com) and passkeys. There are no
passwords. Local mode has no sign-in at all (see [security.md](security.md)).

## Accounts

An account is a name plus one or more passkeys. Better Auth needs an email, so each user gets a
placeholder (`<name>@users.zane.invalid`) that is never shown or mailed. Signing up is registering
a passkey under a new name: the account is created only once the passkey is verified.

Names are up to 32 letters, numbers, dots, dashes or underscores.

## Web app

1. The app asks Orbit for passkey options (`/auth/passkey/generate-authenticate-options`, or
   `generate-register-options` to sign up), and the browser signs with the passkey.
2. Orbit verifies it (`/auth/passkey/verify-authentication` or `verify-registration`) and sets an
   **HttpOnly session cookie**. The app never sees the token.
3. The app, API and WebSocket share Orbit's origin, so the cookie goes with every request,
   including the WebSocket to `/ws/client`.

Sessions last 90 days and are extended once a day while in use.

## Anchor: device login

`zane start` (or `zane login`) signs Anchor in with the OAuth device flow, which Better Auth's
device authorization plugin provides:

1. Anchor asks for a code: `POST /auth/device/code` with client id `zane-anchor`, the only client
   allowed.
2. It prints the code and opens the app's `/device` page, where a signed-in user approves it.
3. Anchor polls `POST /auth/device/token` until approved, then receives a session token.
4. It saves the token to `~/.zane/credentials.json` (mode `0600`) and sends it as a bearer token
   when connecting to `/ws/anchor`.

The device endpoints are rate limited to 10 requests a minute.

## WebSockets

Orbit checks every WebSocket upgrade with Better Auth's `getSession`: the cookie for phones, the
bearer token for Anchor. Browsers must also come from Orbit's own origin (or the Vite dev server),
which stops other sites from opening sockets with your cookie. The user's id picks their Durable
Object, so users never share a relay.

## Configuration

Orbit (set as Cloudflare secrets by `zane self-host`):
- `BETTER_AUTH_SECRET`: signs sessions.
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`: web push.

Anchor (`~/.zane/.env`):
- `AUTH_URL`: Orbit's URL, for device login.
- `ANCHOR_ORBIT_URL`: Orbit's Anchor WebSocket (`wss://…/ws/anchor`).
- `ZANE_CREDENTIALS_FILE`: where the token is saved; `zane` sets it to `~/.zane/credentials.json`.

## Common problems

- If Orbit rejects the saved session, run `zane login`, then restart Anchor. Login refreshes
  the credentials without starting a second server.
- If Orbit rejects the configuration, check `ANCHOR_ORBIT_URL` and `AUTH_URL`, then restart
  Anchor. Local access and schedules keep running while Orbit is disconnected.
- **`401` on the WebSocket:** the browser isn't signed in, or the page isn't on Orbit's origin.
- **Passkey prompt fails on a new domain:** passkeys belong to the origin that created them.
  Accounts made on one Orbit URL can't sign in on another.
