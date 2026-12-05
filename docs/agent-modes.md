# Agent modes, workspaces, and IM routing

Project and personal roles share one runtime. Their ownership and tool policy
differ:

| Product surface | Starting point | Owns |
| --- | --- | --- |
| **Coding Agent** | A project directory (the session cwd) | That project's code, tools, and project state |
| **Personal Harness** | The kept default workspace | The person's conversations; its 伴生 Agent / `companion` preset carries the persona; a project only when explicitly bound |
| **Team mode** (partial) | A project main-agent session (`/team`) | Vibe-backed workers with stable module roles and session-scoped tracking |

`SessionMode` is exactly `normal`, `vibe`, or `team`. **伴生模式（Companion）**
is the human-facing label for the persona profile/preset carried by the Personal
Harness; **人设模式** is its plain-language alias. It is not a `SessionMode`, not
a fourth engine, and not a peer mode next to Coding, Vibe, or Team. In technical
tables the thing itself is a **伴生 Agent / `companion` preset** under the
Personal Harness. The Personal Harness is the personal workspace/surface that
hosts these conversations; it is not another name for the persona label. A
session, a workspace, a chat binding, and a relay are distinct concepts within
these surfaces; this page defines them so they are not used interchangeably.

> Status labels on this page: **IMPLEMENTED** means the behavior ships in
> `zetacode` / Work Studio today. **PARTIAL** means some pieces ship and the
> missing ones are named. **PLANNED** means no shipped behavior yet — the text
> describes the target only, never current behavior.

## Naming glossary

- **伴生模式（Companion）** — the human-facing label for the persona profile/preset under the Personal Harness; **人设模式** is its plain-language alias. Every 伴生 Agent has a persona. It is not a `SessionMode` and not a fourth engine. In technical tables it is a **伴生 Agent / `companion` preset**. See [ADR-0115](../document/adr/0115-companion-persona-dreaming-vocabulary.md).
- **Personal Harness** — the personal workspace/surface concept: the kept default workspace, personal main agents, relay and bot sessions, and IM hosting. It hosts the 伴生 Agent / `companion` preset; it is not a `SessionMode` and not another name for the persona label.
- **Dreaming / 梦境** — optional memory maintenance for a persona profile, default off. It is not a visible chat, not an `AgentSession` or transcript, not a compaction-summary database, and emits no channel output. **PLANNED**; there is no dreaming module today.
- **凝练 (distillation)** — turning repeated procedures into skills, subagents, or commands. **PARTIAL**: the local memory backend can generate skill playbooks during consolidation, but there is no dedicated repeated-procedure detector, review surface, or packaging pass. It is separate from dreaming.
- **演化 (evolution)** — the umbrella term for memory maintenance and procedural learning. It is not a runtime mode, not an automatic capability mutation, and grants no tools by itself. **PLANNED** as vocabulary.
- **Taste** — a coding-preference layer learned from prompts; it is not persona memory and is outside dreaming.
- **Team mode** — Vibe-backed main/worker coordination entered with `/team`; currently partial. See [Vibe and Team mode](./vibe-mode.md).
- **Team Hub** — `/team hub` reads the active source-bound main, Vibe workers and durable mesh rooms.
- **Vibe mode** — director mode over persistent worker sessions (`/vibe`).
- **Super Agent** — Vibe mode's director metaphor; not a legacy PM role.
- **TIM** — also names the planned Tencent IM adapter. In spoken Team requirements, “TIM” means Team; no `/tim` command is registered.

## Status at a glance

| Area | Status | What exists now |
| --- | --- | --- |
| Coding Agent | **IMPLEMENTED** | Project cwd, normal coding prompt, existing tools and session behavior |
| Personal Harness | **PARTIAL** | Kept default workspace, `PERSONA.md`, project-scoped memory, relay + bot sessions, IM hosting; first-class multiple personal main agents and persisted chat → agent bindings are incomplete |
| — 伴生 Agent / `companion` preset | **PARTIAL** | Persona sources ship (`PERSONA.md`, IM Agent Profile persona inline/file/workspace) and IM profiles accept `preset: companion`; there is no `SessionMode` value or selector for it, no enforced non-empty persona at session start, no dreaming, and no dedicated distillation pass |
| Team mode | **PARTIAL** | `/team [on|off]`, module workers, private scratch, session tracking, Team/mains rooms, explicit IM forwarding, persistent TUI Hub and Studio graph exist; entry-time tracking skeleton and canonical summary/revision/hash remain incomplete |
| Dreaming (梦境) | **PLANNED** | No dreaming module, setting, scheduler, or prompt exists; memory consolidation may run through a memory backend without it |
| 凝练 (distillation) | **PARTIAL** | The local memory backend's consolidation can write generated skill playbooks; there is no dedicated repeated-procedure detector, review surface, or packaging pass, and it is not dreaming |
| 演化 (evolution) | **PLANNED** | Umbrella vocabulary for memory maintenance and procedural learning; no runtime mode, automatic capability mutation, or tool grant exists |
| Workspace, main agent, relay | **IMPLEMENTED** | Workspace container, top-level sessions, `agent://` messaging, relay fallback |
| External binding | **PARTIAL** | Runtime chat → agent (`!agent use`) and persisted chat → workspace/bot-session bindings ship; persisted chat → `agentId` is planned |
| Session origin | **IMPLEMENTED** | Optional `origin` header (`im` + channel/chat/bot session/agent/binding/workspace alias); absent means `local`; legacy `relay` / `bot` / `draft` tags remain the fallback |
| IM visibility in local lists | **IMPLEMENTED** (local surfaces) / **PLANNED** (binding-scoped mobile) | Work Studio, History, the resume picker, and `history.list` hide IM conversations by default behind an explicit IM / Bot filter; alias labels replace absolute cwds. A mobile client scoped to one binding is planned |
| Context rotation | **PARTIAL** | A committed compaction starts a new JSONL sibling linked by `continuationOf`; JSONL is still not size-capped; `/handoff` summarizes in place; `/rotate` plus archive-and-link is planned |
| Board and calendar tools | **IMPLEMENTED** | Both are built-in and project-scoped; subagents receive them only by explicit profile opt-in. No current calendar UI or gateway calendar route |

## 1. Runtime roles

### Coding Agent — IMPLEMENTED

The Coding Agent is the existing repository-bound behavior.

- It starts in a project directory: `zetacode` launched in a repository, an
  attached session whose workspace is that repository, or a gateway session
  created with that project as `cwd`.
- The session cwd is the project root. File tools resolve there, git actions
  apply to it, and the coding prompt is the normal one.
- It owns the project it runs in: code, tests, and the project-scoped `board`
  and `calendar` stores.
- Nothing has to be registered for it, and no mode switch is required. A
  project is selected by cwd, not by a chat binding.

### Personal Harness — PARTIAL

The Personal Harness is the personal workspace/surface for a person rather than
a repository. It is not a `SessionMode` and not a separate engine.

- The default workspace is kept. `~/.zeta/workspace` (or
  `ZETA_DEFAULT_WORKSPACE`) is the landing point for conversations with no
  project; it is a real Git-backed directory with `AGENTS.md`, `PERSONA.md`,
  and project-scoped memory. See [default-workspace.md](./default-workspace.md).
- It does not own a project. A session stays in the default workspace unless
  it is explicitly bound to a repository; a bound session then runs with that
  repository's cwd and lives under its session directory.
- It is the personal/chatbox surface: broad tools, notes, quick tasks, and
  optional computer control through the `computer` Eval prelude
  (`computer.enabled`, off by default; see [computer-use.md](./computer-use.md)).
- It is designed to host several main agents at once. Each main agent has its
  own session, transcript, and mailbox, and may be reached through a different
  external chat. The relay plus bot sessions already coexist this way in the
  default workspace; first-class names, aliases, and persisted chat → agent
  bindings for several personal main agents are not complete.
- Remote IM channels bind to an agent (through its workspace or bot session);
  channels are not a property of the default workspace.

#### 伴生 Agent / `companion` preset — PARTIAL

**伴生模式（Companion）** is the human-facing label for the persona profile/preset
on this surface; **人设模式** is its plain-language alias. It is not a
`SessionMode` value and it does not add a fourth engine. `SessionMode` remains
`normal`, `vibe`, or `team`.

- Every 伴生 Agent has a persona (the product contract). The sources that ship
  today are `PERSONA.md` for sessions whose cwd is the default workspace, and an
  IM Agent Profile `persona` (`inline` text, `file`, or `workspace`). Persona text is
  prompt context: it grants no permissions, changes no routing, and is not
  transcript history.
- `companion` is currently the name of an IM tool preset
  (`ImAgentPreset = "companion" | "read-only-chat" | "roleplay"`). It is not a
  mode id. Keep the `companion` id and the existing config keys unchanged.
- Memory may consolidate automatically through the selected memory backend
  without any dreaming step. **Dreaming (梦境)** is optional, default off, and
  is not implemented: it adds no visible conversation, no new `AgentSession` or
  transcript, no compaction-summary database, and no channel output.

**Missing today:** a user-facing selector for the persona profile/preset (not a
new `SessionMode`), enforced non-empty persona validation at session start, the
persona-memory scope from
[ADR-0114](../document/adr/0114-persona-memory-scopes.md), and every
dreaming/distillation runtime. Do not describe the `companion` preset as a
session mode or as a fourth engine.

**Personal Harness missing pieces:** a persisted channel+chat → individual
main-agent binding, and one uniform personal-surface presentation for several
personal agents. Do not describe a Personal Harness as owning a repository
unless it was explicitly bound.

## 2. Concepts

### Workspace — the container

A **workspace** is a directory registered with Zeta. It is the container that
sessions and agents belong to, and it is the addressable unit on the mesh.

- Identity: `sha1(realpath(workspaceRoot))[:12]`. A workspace alias (from
  `web.yml` `workspaces`, or advertised by a live process) and its directory
  basename are display/addressing aids, not identity.
- A workspace owns the sessions whose cwd is inside its root; the deepest
  matching root wins when workspaces nest.
- A workspace is not a session, not a chat, and not a project record. One
  workspace can host many sessions and several main agents.

### Main agent — the top-level owner

A **main agent** is the top-level agent of a session. It is the agent the user
talks to, and it owns:

- its session and transcript;
- its mailbox (the same per-agent inbox used by `agent://<id>` and the mesh);
- its active tools and mode.

Several top-level sessions may exist in one process or workspace; each
additional one owns a distinct agent id (its session id) instead of displacing
the first. `agent://main` (any case) addresses the caller's workspace main; a
caller that is itself that main receives a self-send error.

A main agent is not a subagent and not a channel bot account. The relay and
each bot session are main agents in this sense.

### Subagent

A **subagent** is a child agent spawned by `task`, Vibe, or an eval
`agent()`/`workpool()` call. It has its own session and tools, but:

- it may message only the main agent that spawned it (nested children walk up
  to that root main);
- it cannot message another main, another subagent, or another workspace, and
  it cannot broadcast;
- it never receives IM/channel tools (`channel_send`, `workspace_run`,
  `im_control`) or plugin management.

### External binding — channel + chat → target

An **external binding** is a route from one external conversation to one
target. It is not a workspace registration and it grants no permissions.

- The persisted form is a row in `web.yml`
  `remote.sessionMappings: [{ platform, chatId, workspaceAlias?, sessionId?,
  mode? }]` (plus WeChat peer tokens). It survives restarts.
- Runtime overrides sit above it: `!workspace use <alias>` / `*<alias>` for
  the current chat, and `!agent use <id>` for the current chat. Runtime
  overrides do not persist.
- A channel can also have a default workspace (`channels.<id>.workspaceRoot`),
  which is consulted after the per-chat bindings.
- The session origin records `{ channel, chatId, agentId, bindingId,
  workspaceAlias }` when known. Persisting a chat binding to one `agentId`
  is **PLANNED**; today the persisted route targets a workspace alias or a bot
  session, and `!agent use` is a runtime-only override.

### Session origin — local vs `im`

**Session origin** records where a conversation came from. It is a stamp on an
ordinary session, not a second store and not a new session type: an IM
conversation is still a normal transcript with the normal agent.

- `local` (absent stamp) — a personal conversation: coding, default
  workspace, or any session the user opened directly.
- `im` — a conversation that arrived through an external channel.
- The stamp is optional and additive. Older transcripts carry none; readers
  fall back to the `relay` / `bot` / `draft` tag in `web.yml`.
- Its shape is
  `{ kind: "im", channel?, chatId?, agentId?, bindingId?, botSessionId?,
  workspaceAlias? }`. `agentId` and `bindingId` are reserved for a default
  workspace that hosts several main agents; a mobile client scoped to one
  binding filters by them.
- A malformed origin reads as absent, so it can never hide a personal session.
- For an IM row, display the workspace alias, else `IM · <channel>`, else a
  generic IM/default-workspace label. Do not print the absolute host path.

Status: **IMPLEMENTED** for the header, the fallback tag path, and the local
list filters. Persisting a chat binding to one `agentId` and serving a
binding-scoped mobile view are **PLANNED**.

### Relay — the fallback, only when unbound

The **relay** is the default workspace's coordinator main agent (session name
"Zeta Bot (Relay)", tag `relay`). It is the shared fallback for a chat that has
no binding.

- It has a persistent transcript and is registered in `web.yml`; it cannot be
  deleted or rebound to a project.
- It is the fallback **only** when no binding matched. It is not a fallback
  for a binding that failed to open: an explicit project or agent binding that
  cannot be resolved answers with an error and candidates, rather than letting
  the default workspace answer for a repository it does not own.
- It may delegate across registered workspaces with `workspace_run`; a
  project-bound bot session may delegate only within its own project.

## 3. Visibility in personal lists

The rule:

- Local personal surfaces — the Work Studio sidebar, Work Studio History, and
  the TUI resume picker — show personal (`local`) conversations by default.
  IM/relay/bot conversations appear only through an explicit **IM / Bot**
  group or filter.
- A mobile/external client scoped to one binding shows only that binding's
  chat; it does not browse the machine's other conversations.
- An IM row is labelled by workspace alias or `IM · <channel>`, never an
  absolute filesystem path.

Status: **IMPLEMENTED** for the local surfaces. The origin stamp drives the
default filter, with the `relay` / `bot` / `draft` tag as the fallback for
IM transcripts written before it existed; `history.list`, the resume listing
and `buildResumeDirectory` take the same `includeIm` opt-in. **PLANNED:** a
mobile client scoped to one binding, which filters on the origin's `agentId` /
`bindingId`.

## 4. Board and calendar

Both are built-in tools, not plugins, and both are project-scoped. Neither one
turns a session into a manager; they are project state any top-level session in
the project may use.

| Tool | Store | Scope | Subagents |
| --- | --- | --- | --- |
| `board` | `<project>/.zeta/board/*.md` | Project root = session root; no `cwd`/path parameter | Only when the agent profile's `tools:` names `board` |
| `calendar` | `<project>/.zeta/calendar/events/*.json` | Project root = session root; no `cwd`/path parameter | Only when the agent profile's `tools:` names `calendar` |

- Top-level sessions receive both by default. A subagent never inherits them
  implicitly; the profile must opt in.
- The board is the user's long-lived task layer, separate from the agent's
  per-session `todo`. See [board.md](./board.md) and
  [tools/board.md](./tools/board.md).
- The calendar is file-backed event storage with list/get/create/update/delete;
  see [tools/calendar.md](./tools/calendar.md).
- The current product has **no calendar UI and no gateway calendar route**;
  calendar access is the built-in tool only. The retired web app's read-only
  Calendar tab is not built or shipped. Having the board and calendar tools
  does not make either one Team mode.

## 5. IM routing rules

- **One agent, many channels.** Several `(channel, chat)` rows may target the
  same relay or bot session. A chat is the unit that is bound, not a channel.
- **Several agents in the default workspace.** The relay and bot sessions
  coexist there as independent top-level sessions, each with its own
  transcript and mailbox.
- **No silent default-workspace fallback.** An unbound chat falls to the relay
  (the default workspace). An explicit binding that cannot open is an error
  with candidates; it never silently answers as the default workspace.
- **Project-bound bots stay in their project.** A bot session bound to a
  project runs in that repository, and its `workspace_run` delegation is
  limited to that project. Cross-project access is refused. The relay keeps
  its documented cross-repo role.
- **Precedence** (detailed command surface in
  [remote-workspaces.md](./remote-workspaces.md)): runtime `!agent use` →
  runtime `!workspace use` / `*<alias>` → active bot session → persisted
  per-chat binding → channel default workspace → relay.

## 6. Context rotation

The session JSONL is the durable conversation record, and it is deliberately
not size-capped.

- Normal turns append. Some maintenance (indexed storage) rewrites the file
  atomically, but no rewrite exists to enforce a size cap. Individual oversized
  strings are truncated at persistence with an explicit marker
  (signed/encrypted provider blocks stay byte-exact), and images/artifacts are
  externalized to the blob store. The transcript itself is never silently
  shortened to fit a size limit.
- **Compaction** (`/compact`, automatic context management) and **`/handoff`**
  summarize older context *in place* and continue the same session. `/handoff`
  is **IMPLEMENTED**; it is not rotation and it does not start a new file.
- **`/rotate` is PLANNED.** Target: an explicit operation that writes a
  summary plus a continuation into a new transcript, archives the old one, and
  links the two. It must be operator-triggered; no background task may delete
  or rewrite a transcript to make it smaller.
- `zetacode gc` is separate storage maintenance (blobs, cold-session archive,
  compression, stale state). It requires `--apply` for destructive phases and
  is not a context-rotation mechanism.

Status: **PARTIAL**. A committed compaction segments the transcript into a
new sibling file (the old file stays; `continuationOf` links them). There is
still no size-based `/rotate` command; the no-silent-deletion guarantee and
in-place `/handoff` remain.

## 7. Execution policies, Advisor, and `/review`

These execution policies and helpers have separate responsibilities:

- **Vibe** is a worker execution policy. It turns the top-level session into a
  director whose toolset is reduced to `read`, optional `todo`, and the
  worker-control tools; the work happens in persistent `fast`/`good` worker
  sessions. It is not a workspace mode and does not own a project. See
  [vibe-mode.md](./vibe-mode.md).
- **Advisor** is a passive second model. It reviews transcript deltas with its
  own read-oriented tools and injects advice; it cannot approve actions, be
  messaged, revived, or killed. See [advisor-watchdog.md](./advisor-watchdog.md).
- **`/review`** is a separate code-review command. It builds a review prompt
  and returns it to the main session, which spawns the `reviewer` task agent.
  It is neither Vibe nor Advisor. See
  [slash-command-internals.md](./slash-command-internals.md).
- **`/strategy`** is a prompt-only discipline layer (`review`, `qa`, `speed`,
  `delete-half`, `gremlin`). It does not add tools or replace `/review`/`/green`.
  See [strategy-mode.md](./strategy-mode.md).

Vibe, Team, and an Advisor run inside a base session; they do not change whether
that session is a Coding Agent or a Personal Harness conversation, and they do
not turn the `companion` preset or a 伴生 Agent into a mode. Team mode and Vibe
mode remain mutually exclusive.

## Related

- [agent-mesh.md](./agent-mesh.md) — cross-process workspace/agent addressing
  and the IM `!agent` commands.
- [agent-hub.md](./agent-hub.md) — live subagent roster, transcripts, and
  steering.
- [channels.md](./channels.md) — CLI hosting, login, and channel configuration.
- [remote-workspaces.md](./remote-workspaces.md) — `!workspace` / `!session`
  grammar, relay delegation, and remote access.
- [default-workspace.md](./default-workspace.md) — default workspace
  initialization, persona, and memory.
- [ADR-0115](../document/adr/0115-companion-persona-dreaming-vocabulary.md) — the
  Companion / 伴生模式 label, Personal Harness surface, and the dreaming,
  凝练, and 演化 boundaries.
- [session.md](./session.md) — transcript storage and persistence guarantees.
