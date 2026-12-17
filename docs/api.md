# Zane API

Everything a phone and Anchor say to each other. Phones speak only this API; Codex's own protocol
stays inside Anchor. The types live in [`shared/api.ts`](../shared/api.ts), and each method's params and
result in [`methods.ts`](../services/anchor/src/rpc/methods.ts) as Zod schemas, which the web app's
calls are typed from. Those files are the source of truth if this page and the code ever disagree.

## Wire format

JSON over WebSocket, JSON-RPC style:

```jsonc
// phone → Anchor
{ "id": 7, "method": "zane.task.send", "params": { "taskId": "…", "text": "Ship it", "images": [] } }
// Anchor → phone: the reply
{ "id": 7, "result": {} }
{ "id": 7, "error": { "code": -1, "message": "Nothing to send." } }
// Anchor → phone: an event (no id)
{ "method": "zane.task.updated", "params": { … } }
```

Any method that isn't listed here gets error `-32601` ("… isn't a Zane method"). Params that don't
match the method's schema get `-32602`, naming the field. A failing method returns code `-1` with
a message fit to show the user.

## Tasks

| Method | Params | Result |
|---|---|---|
| `zane.tasks.list` | `{ path?, cursor?, limit? }` | `{ tasks: TaskSummary[], nextCursor }`, newest first. `path` limits it to one folder. |
| `zane.task.open` | `{ taskId }` | `TaskView`: the task, its options, its newest messages and waiting requests. Opening a task subscribes Anchor to it. |
| `zane.task.older` | `{ taskId, cursor }` | `{ messages, olderCursor }`: earlier messages, from `TaskView.olderCursor`. |
| `zane.task.start` | `StartTask`: `{ cwd, text, images, options }` | `{ taskId }`. A task started in an agent's folder gets that agent's instructions and tools. |
| `zane.task.send` | `{ taskId, text, images, options? }` | `{}`. Starts a turn, or adds to the running one. `options` apply from this turn on. |
| `zane.task.stop` | `{ taskId }` | `{}` |
| `zane.task.answer` | `{ taskId, requestId, answer }` | `{}`. `answer` is `{ decision: "allow" \| "allowAlways" \| "deny" \| "stop" }`, `{ answers: { [questionId]: string[] } }` or `{ fields: { [name]: string[] } }`. |
| `zane.task.skills` | `{ taskId }` | `{ skills: Skill[] }` for the task's folder. |
| `zane.task.files` | `{ taskId, query }` | `{ files: string[] }`: paths in the task's folder matching `query`. |
| `zane.wakeups.list` | `{ taskId }` | `{ wakeups: Wakeup[] }`: `{ id, at, note }`, soonest first. When the task's agent will continue it. |
| `zane.wakeups.cancel` | `{ taskId, id }` | `{}` |
| `zane.delegations.get` | `{ taskId }` | `{ from, active }`: the task that delegated this one (`{ taskId, agent }` or null), and the tasks it delegated that are still working or waiting (`{ taskId, agent, state }`). |

`images` are paths returned by `zane.images.save`. Anchor accepts only paths in its uploads folder.

`options` (`TaskOptions`): `model`, `reasoningEffort`, `serviceTier`, `personality`,
`sandbox` (`"read-only"` or `"workspace-write"`; full access is never allowed) and `mode`
(`"code"` or `"plan"`). Anything not given keeps its current value.

## Models and account

| Method | Params | Result |
|---|---|---|
| `zane.models` | | `{ models: ModelOption[] }` with each model's efforts, speed tiers and whether it takes a personality. |
| `zane.account` | | `{ account, limits, usage }`, each in the engine's own shape, or `null` when it couldn't be read. |
| `zane.account.resetLimits` | `{ creditId? }` | `{ outcome }` |

## Projects, tools, photos and folders

| Method | Params | Result |
|---|---|---|
| `zane.projects.list` | | `{ projects }`: each with its brief, repos and agents. |
| `zane.agents.create` | `{ project, name, job, tools }` | `{ agent }` |
| `zane.tools.list` | | `{ tools, appIds }`: ChatGPT tools and the Mac's MCP servers. |
| `zane.tools.search` | `{ query }` | `{ tools }` that can be added. |
| `zane.tools.install` | `{ name }` | `{ signInUrl }`, or `null` if no sign-in is needed. |
| `zane.images.save` | `{ dataBase64 }` | `{ path }`. JPEG or PNG, up to 8 MB. |
| `zane.images.read` | `{ taskId, path }` | `{ mimeType, dataBase64 }`, shrunk to 1600 px. Only from the task's folder, Codex's generated images, uploads or temp folders. |
| `zane.folders.list` | `{ path? }` | `{ dirs, parent, current }`. Home by default. |

## Events

| Event | Params | Sent to |
|---|---|---|
| `zane.task.updated` | `TaskUpdate`: `{ taskId, state, startedAt, messages, removed, requests }` | Phones with the task open |
| `zane.tasks.changed` | `{ task: TaskSummary }` | Every phone |
| `zane.task.waiting` | `{ taskId, title, text }` | Every phone; Orbit sends a push for it |
| `zane.account.changed` | | Every phone; read `zane.account` again |
| `zane.notify` | `{ taskId, title, text }`, from an agent's `notify_user` | Every phone; Orbit sends a push for it |
| `zane.wakeups.changed` | `{ taskId }` | Every phone; read `zane.wakeups.list` again |
| `zane.delegations.changed` | `{ taskId }` | Every phone; the task delegated something, read `zane.delegations.get` again |

How a phone applies `zane.task.updated`: replace each message with a matching `id`, append new
ones at the end, drop the ids in `removed`, and take `state`, `startedAt` and `requests` as given.
Anchor batches changes every 100 ms.

A message sent from the phone appears at once with `sending: true`. When the engine records it,
the recorded copy keeps the same `id` and replaces it. If sending fails, the message is removed and
the request returns an error.

## Messages

`Message`: `{ id, role, kind?, text, images?, status?, exitCode?, streaming?, sending? }`.

| `role` | `kind` | What it is |
|---|---|---|
| `user` | | What the user sent, with any photos |
| `assistant` | | The agent's reply |
| `assistant` | `reasoning` | Its reasoning summary (Chat shows the newest line while it works) |
| `tool` | `plan` | A plan to approve, in plan mode |
| `tool` | `command`, `file`, `mcp`, `web`, `collab`, `wait`, `terminal`, `review` | Steps: commands, file edits, tool calls, searches, sub-agents |
| `tool` | `agentActivity`, `result`, `hook`, `sleep` | Agent activity, tool output, hook instructions and timed waits |
| `assistant` | `image` | An image the agent viewed or generated |
| `tool` | `diff` | The turn's combined diff |
| `tool` | `compaction`, `error`, `warning` | Notices |

`status` is `running`, `done`, `failed` or `declined` for steps.

## Requests

`Request`: `{ id, messageId?, approval?, questions?, input? }`. An approval has a `type`
(`command`, `file`, `permissions`, `mcp` or `other`), a `description`, and where it
applies a `command`, `cwd`, `grantRoot` or `toolName`. Questions have an `id`, `header`, `question`,
and optional `options`, `isOther` and `isSecret`.

Tool input has a `tool`, a `message` and one of three kinds.

- A `form` carries [fields](../shared/api.ts) with names, labels, types, required flags and optional
  choices, initial values and bounds. Submit `fields` keyed by name. Each value is a list of strings,
  with one entry for a scalar. Omit unanswered optional fields. Anchor validates these against the
  pending request and converts numbers and booleans before replying.
- A `link` carries an HTTPS URL. The phone opens it separately and sends `allow` on confirmation.
- An `unsupported` request can be answered in Codex.

For all three, `deny` declines and `stop` cancels the request. Invalid answers leave it pending.

A request disappears from `requests` once it's answered, by this phone or anywhere else.

## Orbit control messages

Plain frames handled by Orbit, not part of the API:

| Type | Notes |
|---|---|
| `orbit.subscribe` / `orbit.unsubscribe` `{ threadId }` | Receive a task's `zane.task.updated` events |
| `orbit.list-anchors` → `orbit.anchors` | Connected Macs |
| `orbit.anchor-connected` / `orbit.anchor-disconnected` | A Mac came or went |
| `orbit.push-subscribe` / `orbit.push-unsubscribe` | Web push |
| `anchor.hello` | Sent by Anchor with its hostname and platform |
| `ping` / `pong` | Keepalive |
