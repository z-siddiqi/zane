# Auth

Orbit signs users in with [Better Auth](https://www.better-auth.com) and passkeys. There are no
passwords. Local mode has no sign-in at all (see [security.md](security.md)).

Orbit decides who may command a Mac, and Anchor trusts it: anything that arrives over Orbit's socket
is treated as coming from you. [security.md](security.md#trusting-orbit) covers what that means if a
session is stolen.

There are two kinds of credential, and neither works in place of the other:

| | Browser session | Mac credential |
|---|---|---|
| Made by | signing in with a passkey | approving a device code with a passkey |
| Kept in | a secure HttpOnly cookie | the macOS Keychain |
| Opens | `/ws/client` and account settings | `/ws/anchor` and its own logout |
| Stored by Orbit in | `session` (Better Auth) | `mac`, as a SHA-256 hash |
| Expires | after 90 days without use | after 90 days without connecting |

## Accounts

An account is a name plus one or more passkeys. Better Auth needs an email, so each user gets a
placeholder (`<name>@users.zane.invalid`) that is never shown or mailed. Signing up is registering
a passkey under a new name: the account is created only once the passkey is verified.

Names are up to 32 letters, numbers, dots, dashes or underscores.

## Web app

1. The app asks Orbit for passkey options (`/auth/passkey/generate-authenticate-options`, or
   `generate-register-options` to sign up), and the browser signs with the passkey.
2. Orbit verifies it (`/auth/passkey/verify-authentication` or `verify-registration`) and sets an
   **HttpOnly session cookie**.
3. The app, API and WebSocket share Orbit's origin, so the cookie goes with every request,
   including the WebSocket to `/ws/client`.

Page scripts never see a session token. Orbit serves only the routes in `AUTH_PATHS` (`auth.ts`),
which leaves out Better Auth's token-listing ones, and removes the token from every JSON response
(`access.ts`). Sessions are listed and revoked by id.

## Confirming with a passkey

Connecting a Mac, adding a passkey and removing one need more than a session. The app first asks for
an existing passkey and sends the result to `/auth/passkey/confirm`. Orbit verifies it and records a
confirmation that belongs to that session, works once and lasts five minutes.

- `/auth/device/approve` and `/auth/passkey/remove` use one up, or answer `403`.
- For a new passkey, `generate-register-options` uses it up. The challenge it returns is bound to the
  session, so `verify-registration` can't be reached any other way. Signing up has no session and
  needs no confirmation.
- An account's only passkey can't be removed.

Signing out a browser or disconnecting a Mac needs no confirmation, so it's quick when it matters.

## Anchor: device login

`zane start` (or `zane login`) connects a Mac with the OAuth device flow (RFC 8628):

1. Anchor asks for a code: `POST /auth/device/code` with client id `zane-anchor`, the only client
   allowed.
2. It prints the code and opens the app's `/device` page, where a signed-in user approves it and
   confirms with a passkey.
3. Anchor polls `POST /auth/mac/token` until approved, then receives this Mac's own token.
4. It saves the token in the macOS Keychain (service `zane-anchor`, account `AUTH_URL`) and sends it
   as a bearer token when connecting to `/ws/anchor`.

After saving the new credential, Anchor sends the previous one to `/auth/mac/logout` to revoke it,
even when switching accounts. If saving fails, Anchor revokes the unused new credential instead.

Orbit limits `/auth/device`, `/auth/device/approve` and `/auth/passkey/confirm` to 10 requests
per minute each. Code issuance (`/auth/device/code`) and polling (`/auth/mac/token`) use Better
Auth's default limits. Anchor normally polls every five seconds.

## WebSockets, expiry and revocation

`ws/gateway.ts` checks every upgrade: the cookie on `/ws/client`, the Mac's token on `/ws/anchor`.
Browsers must also come from Orbit's own origin (or the Vite dev server), which stops other sites from
opening sockets with your cookie. The user's id picks their Durable Object, so users never share a relay.

The relay remembers which session or Mac each socket belongs to:

- **Revoking** one, or signing out, deletes its row and then closes its sockets. Anything they had
  already sent is ignored. The relay also checks the row as a socket connects, so one opened during the
  revocation is refused.
- **Expiry** is enforced by an alarm set for the next credential to expire. It runs at least daily while
  anything is connected, which also renews connected Macs. If D1 can't verify a credential,
  the relay closes the affected socket. The client must authenticate again when reconnecting.
- **Push subscriptions** can move between sessions of the same account. Deleting the owning
  session deletes its subscriptions. Expired sessions get no pushes.

A browser whose socket closes asks Orbit whether it's still signed in, and goes to the sign-in page if
not. An Anchor stops retrying and asks for `zane login`.

Settings lists passkeys, browsers and Macs, each with its own button to remove it. Removing a passkey
doesn't sign out browsers that used it: for a lost phone, do both.

## Upgrading from shared sessions

Macs used to hold an ordinary web session in `~/.zane/credentials.json`. After `zane update`:

- **Each Mac logs in once more.** `zane start` shows a code as on first run, and deletes the old
  file. If Anchor runs in the background, run `zane login`, then restart it. Until then the Mac is
  unreachable from your phone, so do this while you're at it.
- **Browsers stay signed in**, and accounts and passkeys are untouched. Reload any open tab.
- **Notifications** carry on once each browser next opens Zane, which sends its subscription again.

The migration creates `mac` and `push_subscription`, deletes the old Macs' sessions (recognised by
Bun's user agent) and drops `push_subscriptions`. It runs before the new Orbit is deployed, so Macs and
pushes are briefly unavailable in between. Old Mac tokens stop working even if one is left behind,
because Orbit no longer accepts session tokens as bearer tokens.

## Configuration

Orbit (set as Cloudflare secrets by `zane self-host`):
- `BETTER_AUTH_SECRET`: signs sessions.
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`: web push.

Anchor (`~/.zane/.env`):
- `AUTH_URL`: Orbit's URL, for device login.
- `ANCHOR_ORBIT_URL`: Orbit's Anchor WebSocket (`wss://…/ws/anchor`).

## Common problems

- If Orbit rejects the Mac's credential, run `zane login`, then restart Anchor. Login doesn't start a
  second server.
- If Orbit rejects the configuration, check `ANCHOR_ORBIT_URL` and `AUTH_URL`, then restart
  Anchor. Local access and schedules keep running while Orbit is disconnected.
- **Couldn't read the Keychain:** the login keychain is locked, or access was refused. Unlock it and
  restart Anchor. It needs Bun 1.2.21 or later.
- **`401` on the WebSocket:** the browser isn't signed in, or the Mac was disconnected in Settings.
- **`403` on the WebSocket:** the page isn't on Orbit's origin.
- **Passkey prompt fails on a new domain:** passkeys belong to the origin that created them.
  Accounts made on one Orbit URL can't sign in on another.
