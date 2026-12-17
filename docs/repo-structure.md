# Repo Structure

```
.
├── shared/
│   ├── api.ts                    # shared types, defaults and events
│   ├── schedules.ts              # schedule types and repeat rules
│   ├── json.ts                   # message parsing and object checks
│   └── base64url.ts              # push key encoding
├── services/
│   ├── anchor/src/               # runs on the Mac
│   │   ├── index.ts              # picks the engine, starts everything
│   │   ├── cli/                  # the CLI, run by bin/zane
│   │   ├── app-server.ts         # connection to the Codex app-server daemon
│   │   ├── codex-requests.ts     # pending calls and the startup queue
│   │   ├── engine.ts             # the Engine interface
│   │   ├── engines/codex/        # CodexEngine, and pure Codex → Zane translators (items.ts)
│   │   ├── tasks.ts              # task API, policy and batched updates
│   │   ├── task-state.ts         # applying events and building task views
│   │   ├── schedules.ts          # recurring tasks and run history
│   │   ├── db.ts                 # Anchor's SQLite database
│   │   ├── rpc/                  # router, method schemas, projects and agents, tools, photos, folders
│   │   ├── mcp.ts                # MCP server for agents
│   │   ├── wakeups.ts            # tasks continuing themselves later
│   │   ├── delegation.ts         # agents handing work to other agents
│   │   ├── http.ts               # local server (Hono): phone WebSocket, MCP, health
│   │   ├── orbit.ts              # outbound connection to Orbit
│   │   └── auth/                 # device login
│   └── orbit/src/                # Cloudflare Worker
│       ├── index.ts              # routes requests to auth, the relay or the web app
│       ├── auth.ts               # Better Auth: passkeys, device login, sessions
│       ├── access.ts             # passkey confirmation; managing passkeys, browsers and Macs
│       ├── credentials.ts        # Mac tokens, expiry and revocation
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
│   ├── zane                      # CLI launcher and Bun prerequisite check
│   └── self-host.sh              # `zane self-host`
├── docs/
└── install.sh
```

## Notes

- Orbit serves the built web app (`dist/`) from its own origin, so the app, auth and WebSocket
  share one origin. There's no separate Pages project.
- Anchor is Bun only and runs on macOS. It has no build step.
- `bun run check` runs type checks for all three parts and the tests, `svelte-check`, lint and a build.
  `bun test` runs the tests. Orbit's are in `services/orbit/tests`, beside its dependencies, and aren't
  type checked: Cloudflare's types and Bun's clash.
- `plans/` is gitignored and holds working design notes.
