# Zeta User Guide

Zeta is a local coding agent with a web interface, IM channel integration,
and a desktop tray. This guide covers installation, startup, configuration,
and daily use.

## Installation

Zeta ships as an npm package and as a desktop application.

**npm (Bun / Node):**

```bash
npm install -g @linxiraos/zeta
# or
bun add -g @linxiraos/zeta
```

After install, verify with `zetacode --version`. The `zetacode` binary is the single
entry point for the CLI, the web server, and the desktop shell.

**Desktop:** install the packaged desktop build for your platform. The
desktop app runs the same `zetacode` runtime and adds a system tray icon
(minimize to tray on close).

## Starting the services

Run `zetacode serve` to start the Stats Dashboard and the Web Gateway:

```bash
zetacode serve
```

The three defaults live in `packages/utils/src/ports.ts` and deliberately avoid
OMP's `30141/30142/3847` and common developer ports, so OMP and Zeta can run
side by side on one machine. Override any of them with `--web-port`,
`--gateway-port`, `--stats-port` (or the matching `ZETA_*_PORT` variables).

- Web Gateway: `127.0.0.1:43143` — the HTTP API and the per-session RPC
  WebSocket that terminal clients attach to.
- Stats Dashboard: `127.0.0.1:43147` — usage, cost, request and tool panels,
  with an EN ⇄ 中文 switch in the top-right corner.
- Scoped Zeta pages: `/pages/{home,team,rooms,im,models,board,plugins}` on the serve origin
  (the identity advertises them only when the fallback bundle is built).
  Open them with `/pages <name>` in the TUI or `zetacode pages open <name>`
  (`/pages team` or `zetacode pages open team`; bare `/pages` opens `home`).
  `/team home` and `/team hub` are TUI views, not the HTML Team page; the Team
  page defaults to Lanes and offers a read-only Hex view.
  `zetacode serve` is the headless backend; there is no separate `zetacode
  web` product command. The archived Work Studio renderer is not a shipping
  surface.

The terminal is the primary surface. `zeta` is always a standalone local
process and never starts, discovers, or attaches to a Host; `zetacode
--standalone` is the equivalent explicit local switch (ADR-0139). With
`backend.enabled` on (the default), a bare `zetacode` interactive TUI reuses a
live default Host or starts it before opening the session; backend mode also
attaches to the exact workspace and branch it belongs to:

```bash
zetacode                  # TUI; reuses or starts the default Host (backend.enabled)
zetacode --standalone     # pure local TUI (never touches a running backend)
zetacode --attach         # attach to this directory's newest backend session
zetacode attach --list    # sessions across repositories: id, cwd @ branch, age, name
zetacode attach <id>      # plain terminal client for one session
zetacode --attach-session <id>   # full TUI on that session
zetacode --backend-url http://127.0.0.1:43143   # pin one backend
zetacode --backend-own    # isolated backend owned by this launch (see below)
```

`--attach`/`--backend` never fall back to a local session: if no backend is
reachable, the client exits with a diagnostic. With multiple live backends,
pass `--backend-url` or `--attach-session`; the client refuses to pick one
silently. `--standalone` cannot be combined with any explicit backend/attach
flag; the launch fails with a usage error instead of quietly going local.

Print/json launches (`-p`, `--mode json`, or piped stdin) use the backend when
an explicit `--backend`/`--attach*`/`--backend-url`/`--backend-own` flag asks
for it — failing closed with a non-zero exit when that backend is missing —
and, with `backend.enabled` on, when a running backend is reachable; otherwise
they stay local. RPC (`--mode rpc`/`rpc-ui`) always runs locally and rejects
explicit backend/attach flags; use `zetacode acp` for host-owned protocol
sessions or `zetacode -p --backend` for headless backend runs.

`zeta` (the standalone product bin) rejects `--attach*`/`--backend*` flags with
a usage error that names the `zetacode` equivalent; `zeta serve` and `zeta
backend ...` still route to their management subcommands, so a standalone
install can still run or administer the optional service.

### Isolated backends (`--backend-own`)

`--backend-own` starts a backend that this invocation owns and never reuses an
existing host — including one of another version:

```bash
zetacode --backend-own            # TUI on a fresh, isolated backend
```

Each instance gets:

- three freshly allocated loopback ports (`--web-port`, `--gateway-port`,
  `--stats-port`), so an older backend keeps its ports and pid untouched;
- its own runtime root `~/.zeta/instances/<id>/` holding `agent/` (sessions,
  auth/state/cache), `meta.json`, and `serve.log`; the shared `serve.json`
  pointer is never rewritten — only the per-pid `serve/<pid>.json` record is
  published, marked `own: true` with its `instanceRoot`, and visible only to
  the owning pid so unrelated launches cannot discover, reuse, or hand it off;
- IM channel adapters hard off (`--no-channels`), the daemon-shared MCP pool
  off (`ZETA_MCP_SHARED=0`), and the browser relay/CDP disabled — no second
  bot, no shared MCP process, no relay port;
- a loopback-only web bind (`--host 127.0.0.1`).

The child is stopped when the CLI exits and its own registry record removed.
Session files stay under the instance root; dead roots are garbage-collected
after seven days. Because the root is isolated, credentials stored in the
machine-wide `agent.db` are not visible to it — export provider keys in the
environment, or log in through that instance's web UI.

## Start screen and working directory

Both standalone ZETA and connected zeta code open on a centered start screen:
the logo sits above a centered version/update line and composer with the
active model/mode row, common shortcut hints appear next to it, and the current
project/path is clickable at the bottom-left. Mouse tracking is on by default
so the path, version line and controls respond to clicks and hover highlights.

- Launching from the user profile directory (`C:\Users\<user>` on Windows,
  `$HOME` on Linux) keeps the default working directory at the OS Temp directory
  and shows that path on the start screen; it does not silently redirect to a
  project root.
- Clicking the path opens a centered **Working directory** menu with the
  current path (repository name + path when inside a project), **Copy path**,
  **Reveal folder**, directory switching, recent workspaces, and quick
  locations: Windows drive letters / home / AppData / Desktop; Linux `/`,
  `/home`, `/mnt`, `/media`, mounted removable media and Desktop. Selecting a
  path runs the same `/cd` rescope flow.
- `/cd` without an argument opens the directory picker as a centered overlay
  (not anchored at the bottom), with the same quick locations and keyboard or
  pointer navigation. Click the path field (or press Tab) to type a target path
  directly and press Enter to move there; the working-directory menu exposes the
  same path field. Disk-capacity bars are intentionally omitted because
  permission-dependent capacity numbers can be wrong.
- Clicking the version button checks for an update; when a newer release is
  available it runs the existing update installer in the current session and
  reports the result visibly.
- When the launch has new release notes, a **What's New** card sits between the
  version line and the composer with the released version, the change counts
  and a `/changelog` hint. `startup.changelogMode: expanded` also keeps the full
  notes in the transcript header; `hidden` suppresses both surfaces.
- The context-window gauge (`◫ ▰▱… 2%`, with the window size on the right) sits
  directly above the composer; the sidebar no longer repeats it. The regular
  composer's status band keeps the same reading once a session starts.
- While the start screen is up the transcript's fullscreen scrollbar and the
  sidebar stay hidden, so the screen owns the whole terminal; the first real
  turn brings them back as the settings configure them.

## Model configuration

Model credentials and definitions are stored in `~/.zeta/agent/models.yml`
(the same file the CLI reads — a change in the web UI applies to the CLI and
serve immediately). Open **Models** in the sidebar:

1. **Providers defined in `models.yml`** show a full editor: name, base URL,
   API key (an env-var name, `!shell-command`, or a literal key), headers,
   and `compat`. Under each provider you can add models and configure their
   detail — **thinking intensity** (mode + supported effort levels +
   default level), input types, cost, context/max tokens, and more.
2. **Other providers** appear as managed cards: OAuth subscription login
   (ChatGPT/Anthropic) or a simple API-key card. Their credentials are kept
   in the auth store, separate from `models.yml`.
3. Choose a model and set it as the default.

To import models from a custom endpoint, use the **import** action with the
provider's base URL. You can also edit `~/.zeta/agent/models.yml` directly.

## Connecting IM channels

With IM channels enabled in `zetacode serve` (in its Settings → Web / Bot, or
in `web.yml` with `serve --channels`), Zeta answers your messages through
Telegram, Feishu, or WeChat, and forwards the agent's replies back to your
phone. Standalone `zeta`/`zetacode` sessions never host IM adapters.

**Telegram:**

1. Create a bot with @BotFather and copy the **token**.
2. In Settings → Web / Bot, enable Telegram and paste the token.
3. Save; the channel connects and the bot is ready.

**Feishu (Lark):**

1. Create a custom app in the Feishu developer console.
2. In Settings → Web / Bot, enable Feishu and enter the **App ID** and
   **App Secret**.
3. Save; the channel connects.

**WeChat:**

1. In Settings → Web / Bot, enable WeChat.
2. Click the QR code; scan it with WeChat to log in.
3. The channel stays connected while the app runs. If the login expires,
   use **Reconnect** in the settings to get a fresh QR code.

Once a channel is online, message the bot directly. The agent replies in the
same chat. You can also drive the coordinator with commands (full-width
punctuation from Chinese IMEs is auto-normalized):

- `!hello` — verify the bot is connected; `!help` — full reference;
  `!status` — channels / routing / workspaces / language / model at a glance.
- `!lang <zh|en>` — set this chat's reply language.
- `!session list` / `new <name>` / `use <selector>` / `rename` / `delete` —
  manage extra default-space sessions (per instance/chat/thread/sender
  context; the relay session can never be deleted).
- `!model` / `!model <p>-<m>` — list and switch models by number.
- `!workspace list` / `open <path> [alias]` / `create <path> [alias]` /
  `close <alias>` — manage registered workspaces (multi-repo delegation).
  `*<alias>` jumps a chat into direct mode with that workspace, `*relay`
  (or `!workspace relay`) switches back to the relay coordinator.
- `!workspace bind <alias>` — persist this chat → workspace binding (direct
  mode), `!workspace unbind` removes it. `!workspace use <alias>` is the
  runtime-only variant.
- `!work workspace:<alias> <task>` — run a task directly in that workspace;
  `!work <task>` — run it in the current bound workspace or the relay.
- `!plan <task>` — ask the coordinator to produce a plan for a task; the
  plan arrives as an image (or text fallback), then reply **1** to execute,
  **2** to compact and execute, **3** to execute in a fresh conversation, or
  **4** to cancel. The same plan is also available for approval in the web UI.
  Approving a plan executes it as a **goal** (the execution round carries the
  goal context and the host keeps the work moving between turns) — see
  [`docs/plan-approval.md`](/docs/plan-approval.md).

Full command reference and the routing model live in
[`docs/remote-workspaces.md`](/docs/remote-workspaces.md). Remote SSH hosts
(`zetacode remote add/list/attach`) open a managed loopback SSH tunnel to a
remote `zetacode serve`, which owns the attached session and execution; see
[Remote SSH hosts](/docs/remote-workspaces.md#remote-ssh-hosts).

## Desktop tray

The desktop build adds a system tray icon. Closing the window keeps Zeta
running in the tray (Settings → Web / Bot → "Minimize to tray on close");
use the tray menu to reopen the window or quit.


## Desktop entry: `zeta-d` vs `zetacode`

The desktop install registers exactly one command on your PATH: `zeta-d`.

- `zeta-d` — runs the bundled CLI/TUI (same experience as `zetacode`).
- `zeta-d -d` — opens the desktop GUI in the current directory; pass a path
  (`zeta-d -d ~/projects/foo`) to open that workspace instead.

Bare `zetacode` always belongs to your npm/source install and is never provided by
the desktop bundle, so both installs coexist without conflicts. From an npm
install you can still open the desktop GUI with `zetacode --desktop [cwd]`; it
exits with an error listing the locations it probed when no desktop install is
found. The desktop app updates itself; running `zetacode update` from the bundled
binary is refused on purpose.

## CLI sidebar and turn telemetry

Interactive TUI displays:

- **Sidebar** (`/sidebar`, or the `tui.sidebar` setting, on by default): a
  36-column right-hand gutter on its own panel background, showing the context
  gauge, todo progress, detached subagents, MCP server health, unread side
  questions (click the entry to open `/btw queue`), and a cached Git panel with
  the current branch, ahead/behind, staged/unstaged/untracked counts, and the
  last five commits. The todo panel is the same tree the dock HUD draws — each
  phase keeps its children, a completed phase stays visible, and the fold is a
  real toggle. The header always folds and unfolds the plan; the rail scrolls as
  one column (mouse wheel, or PgUp/PgDn with the pointer over it) and shows a
  scrollbar when its panels exceed the screen; hovering a truncated todo row
  reveals its full text. Closing the rail hides its todo panel and returns the
  always-mounted todo HUD to the dock. A recent commit row opens the git overlay
  pinned to that commit.
  Drag the divider on the gutter's inner edge to resize it
  between 24 and 60 columns (the width lasts for the session; the transcript
  always keeps at least 64 columns). The `×` at the top right hides it and the
  panel glyphs at the top-left and top-right corners bring it back; that hide
  is session-local, unlike the setting. The Git panel hides itself outside a
  repository (or with Git integration disabled), and the sidebar needs at least
  100 terminal columns; narrower terminals hide it automatically and
  scrolled-back history never contains sidebar text.
- **Composer info row**: a dim telemetry line under the input shows the current
  turn's elapsed time, session tokens, prompt-cache hit rate, and (when enabled)
  live generation tok/s.
- **Transcript actions**: click a tool card header to expand or collapse it; a
  finished assistant answer ends in one footer row with a **Copy** icon at its
  left, the turn's tokens/cost/time in the middle, and a **Fork** icon at its
  right edge; right-click a text selection in the transcript to copy it (a
  short "copied" toast confirms).
- **Turn telemetry** (`statusLine.turnTelemetry`, on by default): a dim line
  above the editor after each turn showing throughput (tokens/s), time to
  first token, duration, tokens, and cost. Add the `turn_stats` status-line
  segment to see the same numbers persistently.

## Updating

Check for a newer version:

```bash
zetacode update --check
```

Apply the update:

```bash
zetacode update
```

The desktop app can also update from the Web UI (Settings → check for
updates). Updates keep your configuration under `~/.zeta/`; sessions and
settings survive.

### When an update installs an incomplete bundle

The npm release is a split bundle: `dist/cli.js` and `dist/cli-standalone.js`
import shared files from `dist/chunks/<name>-<hash>.js`. If a bun/npm global
install or update is interrupted (or cannot replace a locked file on Windows),
an entry can land without one of its chunks. The next launch then fails with
`Cannot find module './<name>-<hash>.js'` — Bun prints the chunk name without
its `chunks/` directory — and a second update used to be the only repair.

`zetacode update` now checks the package manager's installed manifest and every
split-chunk reference before it runs the new launcher. On failure it reports
the referencing entry and missing path, attempts to roll the package back to
the version that was running, and never executes the incomplete bundle.
Standalone binary installs are single files, so their update path is unchanged.
If a best-effort rollback also fails, reinstall with `zetacode update --force`
or the installer command the failure message prints.
