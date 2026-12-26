# Zeta features that differ from the upstream CLI

This page collects the product surfaces Zeta adds or changes relative to the
upstream agent it is based on. Unless marked retired/archived, everything here
ships with `zetacode` (the docs are embedded in the binary and served over
`zeta://docs`) and with the npm package. Canonical status labels and missing
pieces are in [Product status](../rep-docs/product.md#product-status);
retired surfaces are history, not product.

## Terminal attach (backend-backed sessions)

`zetacode serve` hosts sessions for terminal clients that explicitly attach;
a bare launch still reuses or starts the machine Host, and `--standalone` is the complete local TUI that never touches a running
backend.

- **Two explicit modes.** Bare `zetacode` owns its session in-process.
  `--attach`, `--attach-session`, `--attach-new`, `--backend` and
  `--backend-url` select backend mode; a missing backend is a startup error,
  not a silent local fallback.
- **Workspace + branch binding.** A session records the git branch of its
  workspace when it is created. `--attach` reuses the newest session for the
  current `(cwd, branch)` and creates one when that pair has none;
  `--attach-session <id>` may cross branches and warns which checkout the
  prompts will edit. `zetacode attach --list` prints every session as
  `id  cwd @ branch  age  name`, including sessions from other repositories.
- **Multiple live backends.** Every instance publishes under `~/.zeta/serve/`;
  attach probes all of them. More than one compatible instance without
  `--backend-url`/`--attach-session` is an error that lists the candidates.
- **Bot/relay sessions are never auto-attached.** Sessions tagged `relay`,
  `bot` or `draft` belong to IM channels and the shared web chat; addressing
  one explicitly still works.
- **Command surface.** The attached TUI runs client-side commands locally
  (`/language`, `/settings`, `/2fa`, `/channels`, `/im`, `/ambient`,
  `/hotkeys`, `/tool`, `/time`, `/tracking`, `/changelog`, `/stats`, `/git`,
  `/copy`, `/export`, `/dump`, `/agents`, `/extensions`, `/hub`, `/pause`, `/ide`, `/markdown`,
  `/record`, `/open`, `/debug`, `/quit`, `/exit`) and mirrors replica switches to the
  backend (`/model`, `/modelpreset`, `/switch`, `/effort`, `/plan`,
  `/plan-ultra`, `/plan-review`, `/goal`, `/vibe`). `/fast` and `/slow` are
  forwarded to the backend's headless handlers instead of toggling the
  replica; `/guided-goal` starts its interview in the backend session (the
  attached TUI mirrors the interview flag), so it is no longer refused. Every other slash command is executed by the backend against
  its own session (`/skills`, `/tools`, `/context`, `/trajectory`, `/usage`, `/jobs`,
  `/compact`, `/handoff`, `/relay`, `/retry`, `/rename`, `/mcp`, `/todo`, `/plugins`, …),
  and its `command_output` is shown in the attached status line. `/relay [focus]`
  writes a ten-section handoff document under `.zeta/relay/` for a new
  conversation; it refuses while a turn is streaming or while `goal`/`vibe` mode
  is on, naming the command to exit first. `/skills` and
  `/share` are prompt-only entry points: explicit invocation injects the
  built-in guide, and `/skills` install/update forwards to the backend so the
  agent installs in the workspace it is actually running in. `/status` no
  longer exists: the extension panel is `/extensions` only. There is no
  top-level `/theme` or `/help` builtin in the full TUI: change themes in
  `/settings` and open the shortcut sheet with `/hotkeys` (the lightweight
  `zetacode attach` client does answer `/help` with its own command list). `/queue` and the
  `->`/`=>` shorthands fill the backend's follow-up queue; `/btw` uses the
  backend side context. Session lifecycle is backend-owned
  and re-attaches the client: `/new`, `/resume <id>`, `/fork`, `/branch` (`/rewind`),
  `/tree`, `/clear` and `/delete yes`; `/login` and `/logout` drive the
  backend's providers. `/restart` targets the backend by default
  (`/restart client` re-execs the TUI). `/omfg`, `/cleanse` and `/tan` run
  through backend headless handlers. `/setup` and `/providers` are retired in
  favor of `/login`. `/seance` and shared-session collaboration (`/collab`,
  `/join`, `/leave`) are retired. `/live` (and `Ctrl+L`) runs a hands-free voice
  conversation: `modelRoles.dictation` turns the microphone into transcript
  turns on the current agent session, and assistant replies are voiced through
  the `speech` role / `speech.*` settings (local Phonon by default, cloud only
  when `speech.cloud` is enabled). It does not require a Codex realtime
  endpoint. `/loop` is
  backend-executed: repetitions, its
  `--while`/`--until` shell condition, and `loop.mode` compact/reset actions
  run against the attached session, a second `/loop` stops it, Esc pauses it,
  and the status line mirrors that session's loop state. Plan approval renders the plan review overlay (plan
  content, approve/compact/refine/cancel) and executes the approved plan on the
  backend.
- **Dialogs** (`select`/`confirm`/`input`/`editor`/`ask`) fan out to every
  attached surface; the first answer wins.

## Session history page

`/history` opens one full-screen **Session history** page with five tabs over
the existing bodies: **Sessions** (the `/resume` picker), **Tree** (the `/tree`
selector, same-file navigation), **Context** and **Trajectory** (read-only
views of the viewed session), and **Rewind** (transcript rewind, which says it
**creates a new session**). `Tab`/`Shift+Tab` or the Tern tab strip switch
tabs and keep each picker's state. `/context`, `/trajectory`,
`/branch`/`/rewind` and double-`Esc` open the same page on their tab; `/resume`
stays the standalone picker for attach, `zetacode --resume` and the tab strip
`+`, and `/tree` keeps its editor-area picker. See
[session-history](./session-history.md).

## Remote SSH hosts

`zetacode remote add <name> --host <address> [--remote-port 43143]` promotes or
creates an SSH account entry as a Remote SSH host; `remote list` shows configured
hosts and `remote attach <name>` opens the full TUI through a managed loopback-only
`ssh -L` tunnel (optional `--session <id>` or `--new`). The remote `zetacode serve`
owns sessions, tools, models, memory, and execution; the local side keeps no
session copy and fails closed when the tunnel/identity probe fails. SSH is the
default authentication boundary (no extra Zeta TOTP on SSH endpoints); direct
LAN/public serve access rules are unchanged. QR device-key pairing and
per-endpoint/device 2FA policy are follow-ups. See
[Remote workspaces](./remote-workspaces.md#remote-ssh-hosts).

## IDE and Markdown handoff

In the full Agent TUI, run `/ide` to open the current workspace in Zeta IDE,
or `/ide src/file.ts:12:4` to focus a file at a 1-based line and column. Run
`/markdown docs/My Notes.md` to open a file in the IDE's rendered, read-only
Markdown viewer. For both commands the remainder of the line is one path,
including spaces, relative to the Agent workspace unless it is absolute.

Quit Zeta IDE to return to the same Agent session. The IDE owns file saves;
the Markdown launch does not overwrite the workspace layout. The commands
need a local workspace and a matching `zetaide` on `PATH` or in `ZETA_BIN_DIR`.
The direct IDE equivalents are `zetaide --ide --no-restore` and
`zetaide --view-markdown <file>`. The existing `/editor` command is unchanged.

In Zeta Terminal, the ACP panel shortcut opens `zetaide` in its own terminal
command block (`cmd: "zetaide"`, `cmd:shell: false`), and file previews open
`zetaide <file>` in a new terminal block rooted at that file's directory. The
TSP guest's `/ide` and `/markdown` commands use the same suspend handoff: the
native backend closes the TSP surface (`keep: false`), runs `zetaide` in the
block PTY so xterm displays it, then reopens TSP when `zetaide` exits. Packaged
Terminal acceptance of that suspend path is still pending.

## Rich Markdown and media replies

Assistant replies support a safe Rich Markdown superset natively in TSP
(callouts/alerts, details, tabs, columns, cards, timeline, stats, tree,
inference badge, clickable `file:line`, diff highlight, sanitized inline SVG,
images/media/attachments) with ordinary Markdown/plain-text degradation in
TUI, terminal, IM, ACP and export. Multimodal attachments use artifact/blob
references and TSP's image/media/attachment nodes; the annotator returns an
annotated image as content. The `present` tool is default-off
(`present.enabled=false`) and writes one offline self-contained HTML report
artifact with a strict CSP/sandbox preview; reports pick one of six shapes
(`audit`, `status`, `roadmap`, `comparison`, `review`, `handoff`) that fixes
their mandatory sections, with `present.mode` as the fallback. When off, the
`html-report` skill writes `local://<name>.html`. See
[rich-markdown.md](./rich-markdown.md) and [`present`](./tools/present.md).

## ACP server

`zetacode acp` runs Zeta as an Agent Client Protocol server over stdio. An ACP
host launches the process, negotiates `initialize`, creates a session, sends
prompts, streams tool updates, and answers `session/request_permission` cards;
no TUI or Zeta-specific transport is required. See [acp.md](./acp.md) for the
quick start, supported surface, approval rules, and the difference between ACP,
the SDK, RPC and print mode.

ACP is a protocol boundary, not an agent catalog: a host still needs its own
descriptor to launch `zetacode acp`, and a host-owned conversation journal is not
the same thing as Zeta's `~/.zeta/agent/sessions` history.

## RPC control plane

`zetacode serve` exposes the same RPC protocol over WebSocket per session at
`ws://127.0.0.1:43143/api/rpc/ws?sessionId=<id>`, so a client can drive a
session the backend owns. `component_list` / `component_open` let companion
surfaces read the live TUI component tree. The full command list and framing
are in [rpc.md](./rpc.md#websocket-transport); generated TypeScript, Python,
Rust and Go clients consume the same schema.

## Stats dashboard

`zetacode stats` (and `zetacode serve`) runs the local observability dashboard
on `127.0.0.1:43147`: usage, costs, requests, errors, traces, tools, projects,
gain, and frustration. The Frustration page combines user-side annoyance with
judge-scored prompt quality (five 0–3 dimensions and a radar), a self-check
emotional-stability readout, and a lexicon-only model-side AI breakdown; slash
command and prompt-template expansions are excluded from user-message
statistics. The interface is fully translated (English / Simplified Chinese)
and has an **EN ⇄ 中文** switch in the top-right corner; the choice is
remembered in the browser. Numbers and dates follow the selected locale. See
[stats.md](./stats.md) for the full dashboard, data, and judge contract.

## Safe mode

`zetacode --safe-mode` launches a core-only session to isolate plugin,
extension, or startup conflicts. It defaults to `read`, `write`, `edit`, and
`bash` (`--tools` can replace them with other built-ins), skips
extensions/plugins/hooks/MCP/LSP/custom tools and commands/memory/auto-learn/
Auto-QA/IRC, and also skips skills, rules, and context files. Goal and plan
mode are unavailable, and conflicting plugin flags are rejected. Unlike
`tools.profile`, safe mode skips those startup subsystems entirely; see the
[CLI reference](./cli-reference.md#safe-mode) and
[ADR-0156](../document/adr/0156-safe-mode-core-tools.md).

## Daemon and backend lifecycle

`zetacode daemon status|start|stop|restart|logs|install-autostart|uninstall-autostart`
manages the background backend. Starting twice is an idempotent no-op; stale
pids are cleaned up instead of blocking. Autostart is explicit (a user-level
service on Linux, a login item on Windows) and the command prints the written
path and how to undo it. See [daemon.md](./daemon.md).

## Work Studio (retired)

Work Studio is retired from release
([ADR-0100](../document/adr/0100-terminal-product-line-work-studio-retirement.md)).
`retired/web-app/` and the Electron
`desktop/` shell are archived: they are not built, packaged, or served by
`@linxiraos/zeta`, and `zetacode serve` is now a headless backend/API for
sessions and remote clients. There is no browser workbench to enable.

The next product line is **Zeta Terminal** under `terminal/`, built on the TSP
surface. A slim external page shell keeps Team, Rooms and IM available for
high-interaction and accessibility fallback; it is not Work Studio and does not
bring back the full browser workbench. See [`terminal/README.md`](../terminal/README.md) and
[`document/adr/0100-terminal-product-line-work-studio-retirement.md`](../document/adr/0100-terminal-product-line-work-studio-retirement.md).

Zeta Terminal inherits Wave's code but not its telemetry: diagnostic pings,
telemetry uploads, local telemetry writes and the Wave AI telemetry opt-in are
disabled at the package boundary. The setting and upstream code stay for merge
compatibility but never send or record usage.
The native host follows platform window conventions: macOS traffic lights sit at the left, Windows/Linux controls at the right, and the action group opens files, splits, terminal search, the command palette, settings and notification settings. The `+` control follows the last tab and opens a hover add panel. Agent completion, ask and error notifications travel as OSC 9/99 and become native system notifications.

Terminal layouts follow `window:layout` (ADR-0205): **Tiled** (default) keeps terminal tabs in the top strip and opens the left rail only for workspaces and conversations; **Sidebar** hides the top strip and moves terminal tabs into the left rail; **Studio** adds a wider rail and a labelled terminal stage (its right agent dock is deferred). One terminal tab has exactly one chrome, and closing the rail in Sidebar or Studio returns to Tiled. `floating` and `dock` are reserved values that render as Tiled. The left rail's **Conversations** section embeds the read-only Resume `?embed=rail` page from a loopback-registered `zetacode serve`; the right Agents dock is retired while the right widget rail and Git dock remain.

Hovering a top tab or pane tab opens a native resource panel for that tab's terminal process trees: CPU, RSS, process count and top processes. Local Linux/Windows terminals can set hard CPU-core and memory caps from the same panel (0 = unlimited). Linux uses a user systemd scope, Windows a Job Object; macOS, SSH and WSL are explicitly read-only, and a Linux terminal started without a scope requires one restart. Limits are block metadata (`term:cpuquota`, `term:memlimitmb`) and are reported as enforced only by the controller status (ADR-0187).

The add panel also opens built-in local Notes, Notebook, Kanban, Canvas and read-only SQLite Database views. Notes, Notebook, Kanban and Canvas store bounded block-local documents; Database runs single read-only `SELECT`/`PRAGMA`/`EXPLAIN` statements through a fixed-argument `sqlite3` process with time/output bounds and reports a missing engine instead of faking data (ADR-0188). These views do not add a document server, sync or repository writes.

Zeta Terminal's web block is a tab container: `+` opens a tab, the tab strip
switches/closes tabs, and drag reorders them. Tabs are scoped to the block and
restored from local storage after a restart; the block's `url` meta still tracks
the active tab for compatibility with older clients.

The packaged native host carries the short bilingual Zeta Terminal guide
([English](../terminal/mygo-trial/guide/user-guide.md) /
[简体中文](../terminal/mygo-trial/guide/user-guide.zh-CN.md)) under
`docs/`. Open **Help → User Guide** (`F1`) for the embedded Markdown dialog
with an English / 简体中文 switch. The guide covers supported platforms,
first launch, workspaces, terminals, the coding agent, browser/preview panels,
settings, shortcuts, and troubleshooting; Zeta-specific issues belong in the
Zeta issue tracker, not the upstream Wave Terminal project.


## Built-in MCP presets and on-demand MCP tools

Zeta ships static one-click MCP presets, starting with the hosted **StyleKit** design-reference server (`https://www.stylekit.top/mcp`, six read-only tools) and the opt-in **Sculta** 3D modeling server (`sculta`, four tools). Enable them from Tools → Discovery & MCP in `/settings` (or the Web/desktop settings tools tab), `/mcp preset list|install|uninstall|show <preset>`, the `/extensions` dashboard, `zetacode mcp preset ...`, or the agent-facing `mcp_manage` tool. Each is a normal user/global boolean setting (`mcp.presets.stylekit`, `mcp.presets.sculta`, default off), never a shadow-written `mcp.json` entry: a same-named user/project server or same-URL/connection alias wins, and project settings cannot auto-enable it. Preset toggles reconcile only the `mcp-presets` provider's servers, so unrelated MCP connections keep running. Sculta's preset runs the upstream `npx -y -p sculta-3d@0.4.7 sculta-mcp` GPL-3.0-or-later package at runtime (Zeta does not bundle or distribute it) and exposes its four tools directly; StyleKit keeps its six tools on-demand.

To keep context small, MCP servers (and StyleKit by default) support `toolExposure: "on-demand"`: the server connects and caches definitions, but its `mcp__<server>_*` tools stay absent from the session registry, active set, prompt catalog, tool commands, and `xd://` listing until individually admitted with `mcp_manage request_tool` (or the existing `xd://`/runtime enable path). `mcp_manage` is a small, discoverable, profile-exempt agent tool (available top-level only, never to restricted subagents; `tools.disabled` can still remove it). Its read actions list servers/presets/counts and describe at most one tool schema; its write actions install/enable/disable/remove/reload both built-in presets and custom stdio/http MCP servers, validating config, reconciling live state, surfacing errors, and rolling back failed connections without any extra approval layer beyond normal tool approval/YOLO. CLI or package installation continues through `bash`/`plugin_manager`. `tools.disabled` remains absolute across MCP refresh/admission, SDK custom tools, late extension registration, and the design bridge, and live settings changes re-run admission. ACP-hosted sessions cannot activate a preset in their client-managed MCP session; `/mcp preset install` persists the setting for future Zeta-hosted sessions and says so. See [MCP configuration](./mcp-config.md#built-in-mcp-presets), [MCP runtime lifecycle](./mcp-runtime-lifecycle.md), and [mcp_manage](./tools/mcp_manage.md).

StyleKit and Sculta are unrelated to the OpenDesign workspace bridge below: neither writes `.zeta/design.yml` or enables the `design` tool.

## Design bridge (OpenDesign)

Design is an **opt-in workspace bridge**, not a global setting: enabling
`.zeta/design.yml` registers the single `design` tool and `/design` lifecycle
commands for that workspace only. A workspace without the marker pays no
OpenDesign startup cost and never sees the tool. The bridge adapts OpenDesign's
MCP server and `od` CLI; it does not register the 22 raw MCP tools, install the
daemon, or add a Work Studio panel.

The agent can discover and switch the bridge itself through the existing
discoverable, profile-exempt `mcp_manage` tool: `design_status` reports
config/CLI/daemon/MCP status (counts only), while `design_enable` and
`design_disable` share `/design`'s validated `.zeta/design.yml` writer and live
reconciler (canonical `od` defaults, existing custom command/args preserved,
cached MCP child closed on disable, normal approval/YOLO rules). When enabled,
`design` is discoverable (tool command/catalog or `xd://design`, schema on
demand) and honors `tools.disabled`. The `designer` agent preset can likewise be
enabled/disabled by the agent with `manage_agent set_enabled` (member-preserving
update to `task.disabledAgents` under the tool's host confirmation) and regrouped
with `set_group`. See [design.md](./design.md), [manage_agent](./tools/manage-agent.md).

## 3D modeling preset (Sculta)

The bundled enhanced-group `modeler` preset (`三维建模师`) covers external 3D modeling through Sculta (`sculta`/`sculta-mcp`, including the opt-in built-in `sculta` MCP preset). Sculta is a separate GPL-3.0/GPL-3.0-or-later tool: it is not part of the OpenDesign bridge, and Zeta does not distribute or vendor it. Enable the default-off `mcp.presets.sculta` preset from Tools → Discovery & MCP, `/mcp preset install sculta`, the `/extensions` dashboard, CLI, or `mcp_manage` (`install`/`enable` target `sculta`); it runs the upstream `npx -y -p sculta-3d@0.4.7 sculta-mcp` package at runtime and exposes `eval`, `inspect`, `tx`, and `export`. The task contract requires strict watertight verification (`WT=ok NM=0`), lint/inspect checks, `boolean_approximate: false` for booleans, explicit units, and a reproducible source script plus scene exports (`.glb`/`.step`/`.3mf`/`.stl`/`.obj`/`.svg`/`.png`), all contained in the workspace. Modeler workers never install or bootstrap tools themselves; the contract bans copying Sculta code or assets into Zeta and fabricating outputs when the engine is missing. See [design.md](./design.md#3d-modeling-external-sculta), [ADR-0176](../document/adr/0176-sculta-3d-modeling-integration.md), and [ADR-0189](../document/adr/0189-sculta-mcp-preset.md).

## Ultra plan mode

Plan mode has three workflows: `/plan` (parallel, the default), `/plan-ultra`
(fan-out scouting, incremental plan writes, and the deepest decision floor), and
the `mode` tool / session API (`workflow: "iterative"`, which has no slash
entry — `/plan --iterative` is not parsed as a flag). The plan overlay supports
approve, compact, refine, and cancel; approval hands the plan to the goal loop.
Details and the approval matrix are in [plan-approval.md](./plan-approval.md).

## Project tracking

An opt-in, cross-session project timeline kept in `<project>/.zeta/tracking/`
(`tracking.enabled`). It keeps Now (active work and user requirements), Next
(immediate steps), and Past (actions, decisions), plus plans, compaction
summaries and a legacy todo-phase mirror; written for people, agents, and
collaborators. Todo itself remains the long-term checklist. The Terminal
tracking surface reads the same documents. See
[zeta-tracking.md](./zeta-tracking.md).

## Learning layers (memory, taste, tracking)

Three opt-in layers learn from a session without a hosted service:

- **memory** — durable project facts; backends and the `super_memory`/`retain`
  tools are in [memory.md](./memory.md);
- **taste** — durable preferences learned from each user prompt (main session
  only, short prompts skipped), judged with calibrated pseudo-counts and
  injected into the system prompt under a token cap;
- **tracking** — the cross-session project record described above.

Compaction and window summaries feed them; none of the layers require a
background model (the `memory`/`taste`/`judge` model roles are optional). See
[memory.md](./memory.md#taste-layer) and [zeta-tracking.md](./zeta-tracking.md).

## Agent hub and mesh

Subagents are first-class: **Agent Hub** is the TUI roster with live activity,
transcripts, steering, revive and kill (`Alt+A`, `Ctrl+S`); the live roster can
also open from `zetaide` over ACP ([ADR-0117](../document/adr/0117-agent-and-ide-entry-points.md));
the **mesh**
extends `agent://` messaging across standalone ZETA and `zetacode serve`
processes on one machine, using the same hub/`agent://`/`ctx.messaging` model;
every live top-level session root is independently addressable and attached
display replicas are never advertised as peers. See
[agent-hub.md](./agent-hub.md) and [agent-mesh.md](./agent-mesh.md).

## Agent modes, workspaces, and IM routing

Three product modes share one runtime: the **Coding Agent** (project cwd and
the existing coding prompt; OFFICIAL/IMPLEMENTED), the **Personal Harness**
(the kept default workspace, several main agents, computer control, and a
project only when explicitly bound; OFFICIAL/PARTIAL), and **Team mode** (a main
session with Vibe-backed workers and durable Team/mains rooms;
OFFICIAL/PARTIAL). [agent-modes.md](./agent-modes.md) defines them
together with workspace, main agent, external binding, session origin (`local`
vs `im`), and relay, states which parts are OFFICIAL/IMPLEMENTED,
OFFICIAL/PARTIAL or PLANNED, and
keeps Vibe, Advisor, `/review`, and the prompt-only `/strategy` mode distinct.
See [strategy-mode.md](./strategy-mode.md).

## Team mode

Team mode is **OFFICIAL/PARTIAL**. `/team on` enters a peer collaboration
scope: the source main and its Vibe workers exchange durable `team` room
messages, while registered main agents may join a `mains` room explicitly.
There is no report rank and no simulated management layer
([ADR-0112](../document/adr/0112-peer-main-sessions-no-pm-leader.md)).
`/team hub` shows the live rooms and workers as a TUI split view **plus a
headless text projection**; it is not only TUI. The retired Work Studio Team
route is not a current surface ([ADR-0100](../document/adr/0100-terminal-product-line-work-studio-retirement.md)).
For the hosted browser page, start `zetacode serve` and run `/pages team` (or
`zetacode pages open team`): the Team page defaults to Lanes and offers a
read-only Hex view. `/team home` and `/team hub` remain TUI views, not the HTML
page.
`/team attach <key>` rebinds an existing Team to a new session, keeping its
workers and rooms; pass `--takeover` to displace a live owner. Teammate messages
are evidence, never authority: they cannot grant tools, modes, spawn/kill rights, or user
approval, and nothing is forwarded across rooms automatically.

The ownerless `<team>/.zeta/team.json` container (schema v2: projects, modules, role catalog, policy; v1 readable but upgrade required before spawn) and the
`repos/<repo>` / `worktrees/<repo>/<worker>/<home|task>` layout remain for
launch safety and `/git`: a base repository is never an agent cwd, and one live
session owns a worker/task worktree. Users can create first-level workers from
TUI (`/team spawn`) and HTML Team Home (`team.worker.spawn`), configure each
worker's model/thinking (`vibe_configure`/`team.worker.configure`), and install
the resident read-only `teacher` role/persona template (`/team teacher`) for
knowledge queries through the Team room; persistent workers and their
model/thinking/persona facts refresh automatically in TUI/HTML
(ADR-0184). The TSP IM tab consumes the IM backend
selector candidates and the canonical gateway transcript; it keeps no second
transcript or local numbering. See [vibe-mode.md](./vibe-mode.md) and
[team-hub.md](./team-hub.md). Board rows, channel bindings, and Vibe
auto-start are not included.

## Plugin registry

Plugins come from the marketplace plus npm, git and local-link sources; the
installed set is the CLI's plugin lockfile, not a second store.
`GET /api/plugins` returns installed plugins with their declared `ui.panels`,
and the Terminal plugin surface toggles the same store. The built-in catalog
(`builtin`) ships only the `example-panel` self-evolution example — bundled in
the npm package and Terminal's compiled `zetacode` binary — and the main agent
can extend itself live through `plugin_manager` development plugins (tools and
slash commands) in TUI and Terminal/ACP sessions. Team mains can also create
first-level personas and scoped persona plugin packs under the Team data root
(lead-only `persona_manage`; audit journal + content-addressed snapshots; see
[plugins.md](./plugins.md#team-personas-and-scoped-plugin-packs-adr-0094)).
See [plugins.md](./plugins.md) and [marketplace.md](./marketplace.md).

## Usage dashboard

The native `/usage` overlay shows provider quota cards and a local daily-activity
calendar and headline figures, read from the local stats database; its header
includes the current conversation title/model and repository context. Its
session breakdown separates the main agent's own spend, tokens and requests from
subagents: it lists the subagent count, total and average cost/tokens, success
rate over finished subagents (completed versus failed/aborted), and one clickable
row per subagent with its outcome, cost, tokens, token speed and requests. Clicking
a row opens that subagent's transcript viewer/details; the details view links
back to this usage page. When
attached to `zetacode serve`, the daily activity series is read from the
backend's `/api/usage/activity` endpoint (stored rows first, then the coalesced
transcript sync) instead of spawning a local stats worker. The scoped
Pages Team Home **Usage** panel reads `usage.get` from the pages host for daily
totals, model breakdown and today-hourly activity, refreshes on Serve host
invalidations/visibility changes, and opens the stats dashboard via
`stats.dashboard`/`usage.openDashboard`. These remain distinct from the
`zetacode stats` dashboard at `127.0.0.1:43147`; see [stats.md](./stats.md).

## zetaide

`zetaide` is the terminal IDE (TermIDE): one fixed page with a file-tab strip, a
file tree over the git pane, an editor, and a status line. The left column
switches between Changes, History, Board and Ports; the editor area can host a
read-only preview instead of the file.

- `Ctrl+I` — History. Pages stream in as you move toward the end and `L` reads
  the next batch on demand (`L older` in the title while history remains); already-loaded
  commits stay, and a refresh keeps the selected commit. The view follows the
  active file, so each tab answers "what changed in *this* file". `d` opens the
  selected commit's diff inline in the editor area, narrowed to that file; `Esc`
  returns to the file. Binary files say `binary file — no textual diff`, a rename
  shows its new path, and an empty result says `no changes to show`.
- Changes keeps the commit box and stages/unstages only the selected paths.
- **Open Zeta Code Git** in the command palette opens the Agent's staging and
  split-diff view for the checkout selected in the Git pane. A branch with no
  checkout cannot open the view. Quit the view to return to the same editor tab
  and buffer. Install Zeta Code alongside the IDE or on `PATH`.
- With a live Zeta Code ACP conversation focused, **Open Zeta Code Agent Hub**
  opens its live roster and transcripts. Close the Hub to return to the same
  conversation. Older ACP agents that do not advertise Hub support cannot open it.
- `Ctrl+D` — TODO/FIXME/HACK/XXX list for the workspace. It honours
  `.gitignore`, skips binary and large files, can be cancelled, and `Enter`
  opens the hit in the editor at its line and column.
- `Ctrl+J` — read-only JSON tree for the active file. Nodes fold, numbers keep
  their exact source text (no float rounding), syntax errors name the line and
  column, `c` copies the value and `p` the JSON Pointer; the file is never
  written.
- `Ctrl+O` ports, `Ctrl+T` board, `Ctrl+M` format the active file, `Ctrl+B`
  spell-check it.

## Companions and config

- Product commands are `zeta` (complete single-process agent), `zetacode`
  (agent CLI/TUI; local, attach, or optional host), and `zetaide` (TermIDE).
  `zetawork`, and the legacy `zeta` bin retained by the paused
  `@linxiraos/main` package, are not product commands.
- Configuration lives under `.zeta` / `~/.zeta` only. The `OMP_*` and `PI_*`
  environment-variable prefixes are kept for compatibility with existing
  user configuration.
- IM channels (WeChat, Feishu, Telegram, Discord) are hosted by `zetacode
  serve`, not by the GUI: `zetacode channels` inspects, pairs and toggles them.
  Only `serve` loads the adapters; each external account has one machine-wide
  owner, and standalone `zeta`/`zetacode` never opens an IM listener.
  WeCom and QQ are owner-paused and not shipped; TIM is planned and has no code.
  See [channels.md](./channels.md) and
  [ADR-0035](../document/adr/0035-pause-qq-wecom-channels.md).
- Agents can publish local pages and workflow DAGs with deny-by-default
  permissions; see [agent-pages.md](./agent-pages.md).
