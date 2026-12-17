# Architecture

## Overview

```
 Phone / browser (web app)
        │  Zane API: zane.* requests and events, over WebSocket
        ▼
 Orbit (Cloudflare Worker + Durable Object)      only when you're away from the Mac
        │  relays messages, sends push notifications
        ▼
 Anchor (Bun, on your Mac)
        │  owns tasks; talks to an engine
        ▼
 Codex app-server daemon (shared with the Codex app, CLI and editors)
```

The phone speaks only the Zane API. Anchor translates it to whichever agent runs the work. Today
that is Codex, through its app-server, whose model (tasks made of turns made of items, plus
requests that wait on the user) shapes the API. Another engine, such as an ACP agent, could be
added behind the same interface without the phone changing.

`shared/api.ts` is the contract between all three: tasks, messages, requests, answers, options and
event names.

## Anchor

Anchor runs on the Mac and is the only part that does work. From the bottom up:

| Layer | Files | Job |
|---|---|---|
| Codex connection | `app-server.ts`, `codex-requests.ts` | Connects to the Codex app-server daemon over its Unix socket (WebSocket), starting it with `codex app-server daemon start` if needed. Reconnects with backoff if the daemon restarts. Anchor uses thread IDs to track Orbit subscriptions and sends Codex events to the engine. |
| Engine | `engine.ts`, `engines/codex/` | The `Engine` interface, and `CodexEngine`, which maps Codex's protocol to Zane's: tasks, messages, requests, answers, plus models, skills, file search and the account. `items.ts` holds the pure translators. |
| Tasks | `tasks.ts`, `task-state.ts` | The Zane API. Keeps each open task's turns, messages and waiting requests, applies the engine's events, and sends phones batched `zane.task.updated` changes. Enforces policy: no full disk access, photos only from Anchor's uploads folder, and an agent's tools and instructions read from disk. |
| Local features | `rpc/projects.ts`, `rpc/tools.ts`, `rpc/images.ts`, `rpc/fs.ts` | Projects and agents on disk, ChatGPT tools, photos, folder browsing. |
| Router | `rpc/router.ts`, `rpc/methods.ts` | The one entry point for phones. Each `zane.*` method has a Zod schema for its params and maps to a function that gets them checked; anything else is refused, so a phone can never reach Codex directly. |
| State | `db.ts` | `~/.local/share/zane/zane.db` (SQLite): wake-ups, when schedules last ran, and agent token hashes. |
| MCP | `mcp.ts`, `wakeups.ts`, `delegation.ts` | Anchor's MCP server for agents, on the official MCP SDK: `notify_user` sends a push, `schedule_wakeup`, `list_wakeups` and `cancel_wakeup` continue the calling task later, and `list_agents`, `delegate_task` and `task_status` hand work to other agents. |
| Connections | `http.ts`, `orbit.ts`, `config.ts`, `auth/` | `http.ts` is a Hono app: `/ws` for phones in local mode, `/mcp` for agents, `/health`. Phones also connect through Orbit (`orbit.ts`). `broadcast()` sends an event to both. `auth/` handles device login to Orbit. |

`index.ts` builds the task and schedule handlers and passes one router to both transports.
The Codex connection keeps unsent payloads with their pending requests. A timeout or disconnect
removes them before the next handshake. Each phone requests older history independently.

### Sharing the Codex daemon

Codex keeps one app-server daemon per Mac, used by the Codex app, the CLI and editors. Anchor joins
it as another client instead of running its own copy. As a result:

- Tasks started anywhere appear on Home live, because the daemon tells every client about every
  task's start and status.
- Opening a task joins it, even mid-turn. Anchor reads the running turn from the live task, since
  stored history lacks unfinished items.
- Tasks keep running while Anchor restarts. After a reconnect, Anchor reloads its open tasks.
- The daemon sends a request (an approval or a question) to every client attached to the task and
  takes the first answer. Anchor answers only what the user can answer; dynamic tools, sign-in and
  attestation belong to the client that set them up.
- Codex reads `~/.codex/config.toml` as usual. If it sets `approvals_reviewer = "auto_review"`,
  Codex's reviewer decides most approvals before they reach the phone.

### Projects and agents

`ZANE_PROJECTS` lists project folders, comma separated. Each project keeps Zane's files in
`.zane/`:

```
project/
├── .zane/
│   ├── PROJECT.md            # brief: its heading names the project; sent to every task in it
│   └── agents/
│       ├── writer/           # the agent's folder: its tasks work and keep notes here
│       │   └── AGENTS.md     # heading is the agent's name, first line its job
│       └── writer.json       # its grants: { "tools": ["gmail", "mac:stripe"], "zane": [...], "delegates": ["editor"], "schedules": [...], "model": "…", "effort": "…" }
└── repo-a/, repo-b/ …        # a project is a repo, or a folder of repos
```

A task started in an agent's folder is that agent's task. Anchor reads the brief and tools from
disk when the task starts, so a phone can't give a task other instructions or tools. Grants sit
beside the folder rather than in it: an agent's tasks can only write inside its folder, so an
agent can't give itself more tools, the internet or new schedules.

Schedules belong to an agent and start fresh tasks. Scheduled and delegated runs use the agent's
`model` and `effort` if its grants set them, and Codex's defaults otherwise. Wake-ups belong to one task: the note arrives
in that task as a new message, once the task isn't busy or waiting on the user. Anchor checks both
once a minute. A scheduled run is recorded only once its task has started, so one that fails to
start stays due. A wake-up stays in the database until Codex accepts its message, so a crash
mid-send means it's sent again rather than lost, and cancelling it while it's sending is refused. If
Codex is unreachable or refuses the message, it's retried each minute and given up after 30
failures; only Codex saying the thread is gone drops it unsent. Wake-ups go when their task is
deleted.

An agent whose grants list `delegates` (other agents' folder names in the same project) gets
`list_agents`, `delegate_task` and `wait_for_task`. A delegated task is an ordinary task in the other
agent's folder, with that agent's own tools, and the user sees it like any other; listing an agent
there is the user's approval, since agents can't edit grants. `delegate_task` waits for the task's
turn-ended event and returns its reply, so the caller carries on in the same turn. A wait lasts up to
ten minutes before the caller is told to wait again, and Codex's time limit for Zane's tools is set
above that. A delegated task can't delegate further.

An agent's grants list which of Anchor's tools it has (`"zane": ["notify_user", "wakeups"]`, both
for new agents); a valid grants file without the list gets `notify_user` only, and one Anchor can't
read gets none.

Agents' tasks also get Anchor's MCP server (`http://127.0.0.1:8788/mcp`) in their thread config,
with a token for that agent and its tools approved. Anchor checks each call's token against the
calling thread (`_meta.threadId`), so an agent can act only for its own tasks. Codex keeps thread
config in memory and drops it when a thread unloads, so Anchor sends it again on every resume.

## Orbit

A Cloudflare Worker that serves the web app, handles sign-in, and relays between phones and
Anchors. One Durable Object (`OrbitRelay`) per user holds that user's sockets.

- **Phone to Anchor:** requests are forwarded to the Anchor that has the task (or the most recent
  one), with the request id rewritten (`relay/rpc-route.ts`) so the reply returns to that phone.
- **Anchor to phones:** `zane.task.updated` goes to phones that have the task open (subscribed
  with `orbit.subscribe`); every other event goes to all the user's phones.
- **Push:** when `zane.task.waiting` passes through, Orbit sends a web push to the user's devices.
- **Sign-in:** Better Auth with passkeys (`auth.ts`). The web app uses an HttpOnly session cookie;
  each Mac has its own token from device login (`credentials.ts`). Managing them is in `access.ts`.
  The relay closes a session's or Mac's sockets when it's revoked or expires. See [auth.md](auth.md).

Storage is D1: Better Auth's tables, Macs, and push subscriptions.

## Web app

A static Svelte 5 app in `src/`, served by Orbit (or by Vite in local mode).

- `lib/socket.svelte.ts`: the WebSocket, pending requests and reconnects. `App.svelte` closes it and clears user data when the session ends.
- `lib/tasks.svelte.ts`: Home's task list and the open task. It manages the open task subscription and merges older pages with live updates.
- Smaller stores: models, account, projects, tools, auth, access (passkeys, browsers and Macs),
  online Macs, notifications.
- Pure helpers, tested without a browser: `home.ts` (who owns a task, Home's sections, usage),
  `labels.ts` (plain-language step titles), `runtime-controls.ts` (task options).
- Screens in `routes/`: Home, Tasks (one agent's or folder's history), Chat (one task), Settings,
  Tools, sign-in pages.

## A message's journey

1. The phone sends `zane.task.send { taskId, text, images }`, through Orbit or directly.
2. `rpc/router.ts` hands it to `tasks.ts`, which shows it at once as a "sending" message and asks
   the engine to send it.
3. `CodexEngine` starts a turn (or steers the running one) with Codex, passing the message's id
   so Codex's recorded copy replaces the "sending" one.
4. Codex's notifications come back through the engine as events. `tasks.ts` applies them and sends
   `zane.task.updated` every 100 ms while there are changes.
5. If Codex asks for approval, the engine holds the request and `tasks.ts` sends
   `zane.task.waiting`, which Orbit turns into a push. The phone answers with `zane.task.answer`.

See [api.md](api.md) for every method and event.

## Local mode

Without Orbit, the web app connects straight to Anchor's WebSocket on port 8788, with
`ANCHOR_TOKEN` in the URL. Use it only on a network you trust (see [security.md](security.md)).
