# Vision

## Goal
Run your projects from your phone with a small crew of agents that work on your Mac. Each project
has agents with a role, such as a writer, an analyst or an ops agent, plus the repos they work in.
You give them tasks, watch them work and answer when they need you. The work itself runs locally
through Codex.

## Primary user
One person running a few projects, who already uses Codex on their Mac and wants to keep work moving
while away from the desk.

## Core use cases
1. Ask an agent, or start a task in a repo, from the phone, with photos if useful.
2. See what every agent is doing, and what's waiting on you, at a glance.
3. Approve, deny or answer when an agent asks.
4. Pick up tasks started anywhere (the Codex app, the terminal, an editor) and continue them.

## Non-goals
- Running agents in the cloud. Execution stays on the Mac.
- A native mobile app. The web app installs as a PWA.
- Windows or Linux, for now.

## Principles
- **Local-first.** Anchor, on the Mac, is the only part that does work.
- **Outbound only.** The Mac opens no ports; Anchor connects out to Orbit.
- **One API for the phone.** The phone speaks the Zane API, never an agent's own protocol, so the
  engine behind it can change without the phone changing.
- **Codex as the gold standard.** Codex's app-server model shapes the API. Other agents (through
  ACP, for example) can be added as engines later.
- **The Mac decides.** Task settings, agent instructions and tools come from Anchor and the
  project's files, never from the phone.
- **Small and plain.** Prefer less code, plain-language labels, and features that are actually
  used.

## Product shape
- **Anchor** (Mac): the Zane API over an engine, today Codex's shared app-server daemon. Reads
  projects and agents from disk.
- **Orbit** (Cloudflare): sign-in, relay and push. Serves the web app.
- **Web app**: Home (what's waiting, projects and their agents), an agent's or folder's tasks, and
  the conversation for one task.

## Success criteria
- A message from the phone shows up on the Mac, and the agent's output on the phone, within a
  second or two.
- Approvals can be answered from anywhere without restarting the task.
- Tasks keep running when the phone, Orbit or Anchor drops out.
- The Mac never needs inbound network access.

## Open source
Zane is open source under the [MIT license](../LICENSE). A hosted Orbit relay is planned so you
can start without deploying anything; join the [waitlist](https://getzane.pages.dev) for early
access. Today you can [self-host](self-hosting.md) everything on your own Cloudflare account.
