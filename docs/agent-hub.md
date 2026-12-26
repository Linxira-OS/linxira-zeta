# Agent Hub

Agent Hub is the interactive TUI for watching and controlling subagents
associated with the current session. It is **OFFICIAL/IMPLEMENTED**; `zetaide`
can also open the live Agent Hub over ACP
([ADR-0117](../document/adr/0117-agent-and-ide-entry-points.md)). Canonical
status: [Product status](../rep-docs/product.md#product-status). It combines a live roster, per-agent activity and usage, transcript access, steering, revive, and kill controls. The main agent is not listed because its conversation is the ambient session view.

The Hub also discovers parked subagents from the current session's persisted artifacts when a session is resumed. Advisor transcript files appear as read-only rows.

## Open the Hub

| Input          | Behavior                                                                                       |
| -------------- | ---------------------------------------------------------------------------------------------- |
| `Alt+A`        | Open or close Agent Hub through `app.agents.hub`. This opens the roster even when it is empty. |
| `Ctrl+S`       | Open or close the same Hub through the legacy `app.session.observe` action.                    |
| Double-tap `←` | Open the Hub from an empty main-session editor when the current session has an agent to show.  |

Run `/hotkeys` to see the active chords. Remap either action in `~/.zeta/agent/keybindings.yml`:

```yaml
app.agents.hub: Alt+A
app.session.observe: Ctrl+S
```

The double-`←` gesture is not a keybinding action. While focused on a subagent, double-`←` returns to the main session instead of opening the Hub.

## Roster and inspector

Fullscreen pickers (including Agent Hub and `/resume`) inherit the shell's
pointer tracking while they are open, so a left click selects a row even when
`tui.mouse` is off (fullscreen then uses drag tracking); with `tui.mouse` on
the default, pointer motion also hovers rows and tabs elsewhere in the session.

The roster updates from the session's agent registry and progress events. Its responsive rows show:

- status (`running`, `idle`, `parked`, or `aborted`), agent identity, parent, and unread IRC count;
- model role, resolved model, and age since last activity;
- assigned task or current activity;
- cost, active time or elapsed span, request count, tool-call count, and tokens.

Registry changes (spawn, status, removal), lifecycle/message events and the live IRC mailbox generation refresh the picker immediately; only high-frequency streaming progress keeps the row-count-scaled coalescing window (up to 1 s on a 500+ roster). Unread counts come from the mailbox generation stamp plus its change wake-up, even when an undelivered message produced no roster event.

The header aggregates status and usage across measured agents. Press `t` to switch between the operationally ordered flat roster and a parent/child tree. Press `/` to filter agents by id or display name.

Selecting a row changes the right-hand pane only; it never replaces the Hub with
the coding-agent page. Use `o` when you explicitly want that page. On a wide
terminal, the selected agent's inspector appears beside the roster. On a narrow terminal, press `Tab` to replace the roster with it. The inspector adds:

- the current tool and arguments, last intent, and retry state;
- context-window use when available;
- parent and child lineage;
- output and patch paths, plus isolated-worktree branch metadata when present.

Metrics depend on the progress or persisted usage data available for that agent. Missing data appears as `usage —` rather than an estimate.

### Roster controls

| Key or input                | Action                                                                       |
| --------------------------- | ---------------------------------------------------------------------------- |
| `j` / `k`, `↑` / `↓`, wheel | Select an agent.                                                             |
| `Enter` or click            | Open the selected agent's DM pane; the Hub stays mounted.                    |
| `o`                         | Observe the selected agent's coding session (the explicit full-session view). |
| `t`                         | Toggle flat and parent/child views.                                          |
| `/`                         | Filter agents by id or display name.                                         |
| `1` / `2`                   | Switch between Agents and Activity sections.                                 |
| `Tab`                       | Toggle the inspector on narrow terminals.                                    |
| `PageUp` / `PageDown`       | Scroll an open inspector.                                                    |
| `r`                         | Revive the selected parked or killed agent.                                  |
| `x`                         | Abort a running turn if necessary, then kill and release the selected agent and its descendants. |
| `Esc`                       | Clear an active filter first, then close the narrow inspector or the Hub.    |

`parked` and killed (`aborted`) agents can be revived: the transcript is on disk, so a killed agent comes back as a fresh instance with its full history. `x` is immediate; it stops the agent until something revives or messages it.

## Activity log

Press `2` for the combined activity log; `1` returns to the roster. The log includes responses, tool calls, IRC messages, and lifecycle activity. `Enter` opens the selected entry's agent transcript at that entry when an anchor is available.

- `f` cycles All, Errors, Responses, and Tools filters.
- `s` cycles the scope between all agents, the selected agent, and its subtree.
- `/` searches the activity log.
- `Space` toggles following the newest entry; manual selection pauses following.
- `Esc` clears the search first, then closes the Hub.

## Read and steer a subagent

For a normal local subagent, `Enter` or click focuses the main TUI on that agent's session and closes the Hub. Focusing a parked or killed agent revives it. The transcript, status line, and editor then belong to that subagent:

1. Read its live transcript and tool activity.
2. Inspect its context with `/context` or its read-only trajectory with `/trajectory`; both tabs follow the focused agent, while Rewind and turn actions remain main-session-only.
3. Type a message and press `Enter` to steer a running turn or prompt an idle agent.
4. Change its model or thinking level with `Alt+P`, `/switch`, `Ctrl+P`, `Shift+Tab`, or `/effort`. These switches are session-only and leave the main session alone. `/model` and `Alt+M` open the same session-only picker, because role assignments configure the main session.
5. Press `Esc` with an empty editor, or double-tap `←`, to return to the main session.

Steering uses the normal prompt path, so the message and response are written to the subagent's persisted session history. While a subagent is focused, `Esc` returns to the main session; it does not interrupt the subagent. `Esc` never destroys a draft: with text or attachments in the editor it leaves them there (and the view in place), so returning to main needs an empty editor — `Ctrl+C` clears a draft into recall history. Every view keeps its own draft: a draft typed on the main session is still there after visiting a subagent, and each subagent's draft comes back when you view it again. Viewer-scoped commands `/btw`, `/context`, `/copy`, `/effort`, `/export`, `/jobs`, `/model`, `/retry`, `/switch`, `/trajectory` and read-only `/usage` run against the focused session; every other command (including mutating forms such as `/usage reset`, `/jobs kill`, and `/branch`/`/rewind`) requires the main session.

Contexts without a local focusable session use the Hub's full-screen transcript viewer instead. This includes advisor rows; advisor transcripts are read-only. The viewer incrementally tails the file-backed transcript and provides an input line only when the selected agent can be messaged. Sending there has the same semantics: revive if parked or killed, steer if running, and prompt if idle. Its footer hints are clickable (send, close, expand/collapse, top/bottom) and its stats row shows token usage, token speed and cost; clicking the stats row opens a per-subagent details view (outcome, token breakdown, speed, requests, tools, cost, context, times, artifacts) with a main-usage cross-link back to `/usage`.

## Pinned jump list and click to focus

While subagents run, a pinned `Subagents` block above the editor lists every live agent — sync task calls and detached background spawns alike.

The list stays short: it shows a few rows plus an expander (`display.pinnedAgents: collapsed`, the default), lists everything (`full`), or hides entirely (`off`). Clicking the expander toggles between the two while mouse capture (`tui.mouse`, on by default) is on.

Set `display.subagentLivePreview: true` to add a second line under each row showing what that agent is doing: its current tool call (or, between calls, the most recent one) with a one-line detail, plus the elapsed time once a call runs longer than five seconds. Off by default.

With mouse capture on (`tui.mouse`, the default), click live subagent cards and jump-list rows directly in the main session, without opening the Hub first. A click focuses that card's most recent agent (a jump-list row focuses its exact agent); focusing a parked agent revives it. Hovering a live target lights it up first, so you can see what a click will open.

Only rows currently in the live viewport are clickable — retired transcript rows live in terminal scrollback, where clicks cannot map back to content. Mouse capture changes terminal gestures while on: text selection becomes Shift+drag, and the terminal reports wheel ticks to zetacode instead of scrolling, so plain wheel scrolling stops; scroll with the terminal's keyboard scrollback keys or turn capture off with `tui.mouse: false`.

## Persisted agents and advisors

Opening the Hub for a persisted session scans that session's artifact tree. Historical subagent JSONL files become parked rows; a killed agent's tombstone keeps it aborted until it is revived, which removes the tombstone. Nested subagents retain their parent/child lineage. Output and patch artifacts are attached to the corresponding inspector row.

Advisor transcript files (`__advisor*.jsonl`) appear as `advisor`-kind rows under their owning session. They are observability records, not peers:

- their transcripts can be opened and followed;
- they cannot be messaged;
- they cannot be revived;
- they cannot be killed.

## Work tape and `@agent` addressing

On a terminal host that advertises the native tray, `/hub` opens the work tape instead of the roster: one lane per tray item in the tray's order, with recorded tool-call spans, the call a live agent is in, results, and background-job lifetimes. The tape follows the live edge; `Esc` (or the host's Back) closes it and returns the keys to the editor without changing the viewed session. On hosts without the tray, `/hub` keeps opening the Agent Hub.

A draft that starts with a local agent mention (`agent://<id>`, inserted by `@` completion) is addressed to that agent. The composer shows the addressee above the field; Enter sends the message to that agent — reviving it if parked, steering it if running — and leaves the viewed session where it is. The transcript records a `You → <id>: …` sent row. `Esc` first clears the address (keeping the message); the next `Esc` is the ordinary interrupt. A bare address sends nothing. An unknown name, more than one matching display name, or two leading addresses is reported and the draft is kept; an addressed draft never falls back to the viewed session.

## Related surfaces

Agent Hub is the human-facing live session view. Adjacent commands and internal URLs serve narrower purposes:

- [Team Hub](./team-hub.md) (`/team hub`) shows the active Team rooms and the main/worker roster. It is a TUI split view plus a headless text projection, not only TUI. It has no subagent control: pressing `a` closes it and opens Agent Hub. The Work Studio Team page is retired
([ADR-0100](../document/adr/0100-terminal-product-line-work-studio-retirement.md)).

`/agents` is a separate agent-definition/settings hub, not the live roster. It manages discovered agents, enable/disable state, model overrides, prewalk, and advisor selection.

### Presets, groups, and task contracts

Agent definitions have a stable English slug, a user-visible localized display name, and one or more group memberships. Built-in groups are:

- **普通子代理** (`ordinary`): the ordinary default presets and main-created ordinary or long-lived presets.
- **Vibe** (`vibe`): a **默认** subgroup with Vibe-specific copies of the ordinary defaults, and an opt-in **增强团队** subgroup.
- **Team** (`team`): a **默认** subgroup with Team-specific copies of the ordinary defaults, and an opt-in **增强团队** subgroup.
- **用户自定义** (`user`): user-created groups attached under ordinary, Vibe, or Team; membership is many-to-many.

The ordinary defaults are researcher (`scout`), code reviewer (`reviewer`), security reviewer (`security-reviewer`), fast worker (`sonic`), and generic worker (`task`). Enhanced teams add opt-in capability presets: product manager, designer, 3D modeler (`modeler`, 三维建模师), architect, engineer, QA/test engineer, technical writer, data analyst, release manager (`release-manager`), and external liaison (`external-liaison`). Enhanced groups are not all active at worker creation; select them only when needed.

`release-manager` performs release readiness checks (changelog/version consistency, runbook, local validation) and has no push, tag, or publish permission by default: those commands require explicit Host grants (`release.push`, `release.tag`, `release.publish`). `external-liaison` is listen-only by default, has no `channel_send`/`workspace_run`/`im_control` tools, and external listen/send requires explicit Host grants (`external.listen`, `external.send`); prompt text can never grant itself capabilities. A coordinator role is not shipped as a hidden manager; per-group functional coordination remains gated on ADR-0091/0112 TeamPlan confirmation.

`modeler` is a task contract for external 3D modeling through Sculta (`sculta`/`sculta-mcp`, including the opt-in built-in `sculta` MCP preset). Sculta is an external GPL-3.0/GPL-3.0-or-later tool, not part of the OpenDesign bridge, and is not distributed or vendored by Zeta; the user or top-level agent can explicitly enable the built-in `mcp.presets.sculta` preset via `mcp_manage`/`/mcp preset`/settings, which runs the upstream `npx -y -p sculta-3d@0.4.7 sculta-mcp` package at runtime. The contract requires strict watertight verification (`WT=ok NM=0`, lint/inspect, `boolean_approximate: false`), explicit units, and a reproducible source script plus requested scene exports (`.glb`/`.step`/`.3mf`/`.stl`/`.obj`/`.svg`/`.png`); it keeps all files inside the workspace, forbids fabricating outputs when the engine is missing, forbids modeler workers from running their own installers/bootstrap commands, and prohibits copying Sculta code or assets into Zeta.

Role prompts are English **task contracts** (objective, inputs, allowed tools, deliverable, acceptance criteria, constraints, hand-off); they must not claim an identity such as "you are a senior designer". Chinese labels are UI metadata.

User-created groups are stored in `agent-groups.json` under the user/project Zeta config directories. Built-in groups are immutable. A preset may belong to several groups; the `/agents` sidebar filters by group and shows Chinese labels while retaining the stable slug as secondary metadata.

The `+ New agent` architect flow writes the chosen group into the new definition's frontmatter. A first-level worker owns its own TODO only when its preset sets `owns-todo: true`; nested children do not.

In the `/agents` hub, user groups can be created, renamed, and deleted through the group catalog (built-in groups stay immutable). A group's stable id does not change when its display label is renamed. The agent detail actions include **Groups**, which edits a preset's comma-separated group memberships directly: project/user preset files are rewritten in place, and editing a bundled preset writes a project override under `.zeta/agents/<name>.md` rather than modifying the bundled source.

Main agents with an interactive form surface receive the `manage_agent` tool. It drafts a preset (`name`, Chinese `displayName`, English task-contract prompt, tools, optional groups/TODO ownership) or a user group and shows the draft in a confirmation form before writing to project or user configuration. Cancelling writes nothing; headless or worker sessions cannot create persistent presets/groups. See [`manage_agent`](tools/manage-agent.md).

- `/jobs` prints a snapshot of running and recently settled asynchronous tool jobs. It does not replace the per-agent transcript or control view. `/jobs kill <id>|all` cancels running jobs from the command line.
- `history://<id>` gives the coding agent a concise transcript for a live/parked subagent or a retained on-disk transcript.
- `agent://<id>` resolves a subagent's saved final output artifact; it is not the live transcript. Before that artifact exists, a registered agent resolves to its status, the `yield` payloads it has submitted so far, and its latest assistant text.
- `write agent://<id>` steers or follows up with a normal subagent; `agent://all` broadcasts to visible live peers (main agent only; a subagent's broadcast is refused). Messaging a parked or killed subagent revives it. `read history://` lists registered agents and retained on-disk transcripts, refreshing the caller root's persisted roster first, the same as `history://<id>` lookups.
- Cross-instance peers use the same addressing: `read agent://peers` lists live roots in the calling session's project (`?all` spans projects; a serve host no longer filters by its default workspace), `agent://<pid>` addresses a peer's primary root, `agent://<pid>/<root-id>` another top-level root of a `zetacode serve` host, and `agent://<pid>/<id>` a subagent. Standalone sessions and serve-hosted roots advertise themselves; attached TUI display replicas never advertise, so stale replicas cannot swallow messages. A disconnected process leaves the roster, and replies from a non-primary root preserve its `pid/<root-id>` sender address.
- `ask_session` asks another conversation through a running `zetacode serve`: the latest, oldest, or a past session in a repository, or an exact session id. A closed/past target is activated for one turn and shut down afterwards; a live one is left running. Every ask needs an explicit Deny / Allow once / Always allow decision (Always allow is remembered per repository or session), and a headless session is refused. Without a serve the call fails with `no-serve` and sends nothing. See [`ask_session`](tools/ask-session.md).
- `read proc://` lists background jobs and project services; `read proc://<id>` inspects status/output without consuming delivery.

Advisor rows are intentionally excluded from the agent-facing peer roster, `history://` index, and `agent://` messaging workflows.

See also [Task Agent Discovery and Selection](./task-agent-discovery.md) and [Advisor, WATCHDOG.md, and WATCHDOG.yml](./advisor-watchdog.md).
