# Repo Structure

```
.
├── shared/
│   └── api.ts                    # the Zane API: types and event names shared by all three parts
├── services/
│   ├── anchor/src/               # runs on the Mac
│   │   ├── index.ts              # picks the engine, starts everything
│   │   ├── app-server.ts         # connection to the Codex app-server daemon
│   │   ├── engine.ts             # the Engine interface
│   │   ├── engines/codex/        # CodexEngine, and pure Codex → Zane translators (items.ts)
│   │   ├── tasks.ts              # the Zane API over an engine: task state, updates, policy
│   │   ├── rpc/                  # router, projects and agents, tools, photos, folders
│   │   ├── http.ts               # local HTTP and WebSocket server (local mode)
│   │   ├── orbit.ts              # outbound connection to Orbit
│   │   └── auth/                 # device login and saved credentials
│   └── orbit/src/                # Cloudflare Worker
│       ├── index.ts              # routes requests to auth, the relay or the web app
│       ├── auth.ts               # Better Auth: passkeys, device login, sessions
│       ├── ws/                   # WebSocket auth and upgrade
│       ├── relay/                # the per-user Durable Object and request-id routing
│       └── push.ts               # web push
├── src/                          # web app (Svelte 5)
│   ├── lib/                      # stores, helpers and components
│   ├── routes/                   # screens: Home, Tasks, Chat, Settings, Tools, sign-in
│   └── router.ts
├── public/                       # service worker, manifest, icons, security headers
├── tests/                        # bun test
├── migrations/                   # D1 schema
├── bin/
│   ├── zane                      # the CLI
│   ├── self-host.sh              # `zane self-host`
│   └── codex-app-server-smoke.ts # `zane doctor`'s Codex check
├── docs/
└── install.sh
```

## Notes

- Orbit serves the built web app (`dist/`) from its own origin, so the app, auth and WebSocket
  share one origin. There's no separate Pages project.
- Anchor is Bun only and runs on macOS. It has no build step.
- `bun run check` runs type checks for all three parts, `svelte-check`, lint and a build.
  `bun test` runs the tests.
- `plans/` is gitignored and holds working design notes.
