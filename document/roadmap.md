# Zeta Development Roadmap

> **执行计划状态（2026-10-16 制定，2026-12-07 收口）**：原「UI 迁移 / 桌面交接」执行计划
> （`webui-desktop-overhaul-plan.md`，2026-10-02 起）**已被 2026-10-16 的裁决取代并关闭**，
> 其唯一未完项（跨端来源标记）已收编进下文的「Cross-client provenance」条目。
> 最近的交付顺序只维护在下方链接的 12 月主线。本文记录长期方向、已知现状和发布门槛。

Zeta is an OMP downstream distribution **frozen at OMP v19.3.0**. The runtime
tree, package layout, Bun workflow, and internal `@linxiraos/*` names follow
that tree for provenance, but upstream is now a **read-only reference**:
no OMP fetch, merge, cherry-pick, apply, or file copy enters Zeta
([ADR-0108](adr/0108-omp-19-3-product-fork.md),
[ADR-0115](adr/0115-upstream-reference-manual-implementation.md)). This roadmap
covers **Zeta-owned product surface only** — capabilities built on top of the
frozen runtime, never changes to the frozen tree.

## Upstream Position

Verified against OMP (`can1357/oh-my-pi`) and `pi-upstream`
(`earendil-works/pi`): **neither upstream has a product roadmap document** (pi
carries only a technical `tui-plan.md`). Upstream tags are read-only intake
locators, not sync targets; re-check them only when a specific self-contained
behavior is being evaluated under ADR-0115.

## Current execution plan — 2026-12-07 audit

The December workstream covers the desktop report, zetacode reliability and
localization, IDE integration, MyGo, and release preparation. The active
execution order (updated 2026-12-20) runs MyGo native P2–P6 in parallel with
the Zeta Code liveness/Resume/safe-attach and read-only hexagonal Team topology
batch (ADR-0174, ADR-0175) plus release operations; requirements and evidence
live in `document/requirements-ledger.md` (REQ-251, REQ-257). Read the phase
gates below when deciding what can ship.

### Terminal — MyGo native-frontend migration (P0–P6)

MyGo is the direction for the Terminal frontend. The first trial keeps the
existing React/TSP surface in a system WebView and keeps the Electron entry
available. The Go backend continues to own projects, blocks and PTYs.

| Phase | Scope | Estimated added or modified lines | Acceptance |
|---|---|---:|---|
| **P0** | Pin MyGo and Go in a decision record. Map preload calls and identify Linux WebKitGTK and Windows WebView2 requirements. Record the browser and packaging decisions when their phases need them. | 300–600 | Confirm every bridge call needed to open a workspace, use a terminal and display a TSP page. |
| **P1** | Go app, window and menu. Load the existing React/TSP build in `ui.WebView` and connect the `window.api` bridge to the current backend. | 4,000–6,000 | Opt-in launcher opens a workspace, uses an existing session, runs a local terminal and displays a healthy TSP pane. Users can switch back to the Electron entry. |
| **P2** | Move tabs, splits, sidebar and window controls to MyGo using the existing workspace model and persisted IDs. | 8,000–12,000 | Switch workspaces, open and move panes, then restart and recover the same layout. |
| **P3** | Attach a MyGo terminal view to the existing PTY via `Conn`. Parse raw TSP APC before VT rendering and route replies to the same PTY. | 5,000–8,000 | One local block passes input, IME, clipboard, resize and reconnect on Linux PTY and Windows ConPTY before expanding to remote sessions, images and scrollback parity. |
| **P4** | Migrate file tree, Markdown, diffs, tables and settings. Use the integrated IDE for editing. Replace the Electron browser block with native chrome around system WebView surfaces; keep browser automation RPCs in the native host. | 12,000–18,000 | Daily panel and browser tasks work in MyGo with persisted workspace data and supported shortcuts. |
| **P5** | Render TSP with a native Go host and renderer within the native shell. Promote from conditional to required (ADR-0160). | 15,000–25,000 | TSP transcript, tools, inputs, pickers and dialogs render natively in a real Linux/Windows run with input, IME, reconnect and fallback intact. |
| **P6** | Package the app and matching `zetacode`, with runtime prerequisites, signing and updates where supported. | 2,000–4,000 | Linux and Windows install, launch, update and reopen existing workspaces. |

The desktop report estimated 31,300–48,600 added or modified lines and
8,500–14,300 removed or replaced for P0–P4 plus packaging, a total of
39,800–62,900. It excluded a native TSP renderer. Adding the required native TSP
renderer raises the remaining P2–P6 scope to roughly 42,000–67,000 Go lines,
with browser automation platform work conditional. The 2026-12-18 owner
decision promotes P5 and makes the native MyGo UI rewrite the December
mainline (ADR-0160).

Current status: P0 is pinned in ADR-0119 (trial MyGo `v1.0.0-beta.4`, Go 1.27.3);
the current pin in `terminal/mygo-trial/go.mod` was raised to
`v1.0.0-beta.13` on 2026-12-17. P1 shipped as the default MyGo host since
1.5.25 (ADR-0124) and is included in `zeta-terminal-v1.5.27`. P2–P6 remain;
the native rewrite slices start from 2026-12-18. The first native slice batch
(ADR-0160) is in `terminal/mygo-trial/native/`: `wavesrv` client/RPC, native
terminal `Conn` + pre-VT TSP splitter, Go TSP v1 host + native renderer,
`browser` block/tab manager with Electron-era `webtab*`/`webselector` RPC
re-homing, `panels` (file tree/Markdown/diff/table/settings/preview), and the
native `shell` workspace UI. Native mode is the default in the MyGo host;
`-legacy-webview` keeps the P1 React-in-WebView rollback. On 2026-12-18 the
native host passed Windows and Linux/WSL `go test ./...` (including PTY and
native `Conn` tests) plus `go build ./...` and hidden `-smoke-test`; the Windows
host rendered live TSP and PTY output and loaded a WebView2 page whose CDP
target answered `Runtime.evaluate`. The UI foundation batch added shared
`native/theme` tokens and `native/widgets` SVG controls, removed per-block kind
headers in favor of full-bleed terminal/browser/TSP surfaces, and moved
browser, preview, settings, TSP icon chrome and panels onto one scale. The P2
interaction batch added persisted sidebar resize/collapse, draggable pane
splits with keyboard and double-click reset, debounced layout persistence,
tab drag reorder and middle-click close, active tab/pane distinction and
Cmd+T/W/B plus Cmd+Tab shortcuts. The P2 polish batch added a native window
menu bar and active-workspace window title, workspace create/rename/delete
context actions with inline and double-click rename, tab rename via
F2/double-click/context menu, sidebar header action and active-workspace
accent styling. The next native polish batch added custom ink/slate +
periwinkle-blue light/dark themes, directory preview with the native file
tree and parent navigation, browser tab drag reorder/context menus,
settings filtering, Cmd+1..9 tab shortcuts, TSP theme synchronization, and
TSP web nodes opening native browser blocks. The 2026-12-21 MyGo foundation batch added a short English/Simplified Chinese
user guide embedded in the native host and packaged under `docs/`, native
Help → User Guide (`F1`) and About dialogs, a native en/zh-CN catalog synced
with `app:language`, a Settings menu/shortcut and typed sectioned controls,
native `sysinfo`/`processviewer`/`tips`/`help` views, sidebar/New Block actions
for terminal/browser/preview/settings/help. The runtime batch added TSP hello
feature negotiation and Windows ConPTY reply framing, visibility/reduced-motion
propagation, terminal scrollback/inline-image settings, transient `/wave/file`
retry and exit status, native TSP image viewer/close/detach/key forwarding
(without advertising unimplemented annotator/styles/font/scroll). Browser CDP
delayed-target and target-claim hardening, packaged payload/prerequisite checks,
and the REQ-245 MyGo upstream-pin preflight also landed. The follow-up slice
added detached `view:"tsp"` page blocks with Attach/Release lifecycle and
stateful per-host/page renderers, TSP IME composition/echo-suppression with the
pinned MyGo composition API gaps documented, terminal keybindings/connection
picker/durable+job status, global refocus/split chord, standalone-CLI shim
rejection, pinned `libghostty-vt` bundling (no runtime download), Linux zip
executable bits, and Terminal CI packaging/pin checks. Local acceptance now
includes Windows packaged zip first-launch/reopen + bundled CLI/VT proof and
Linux WSL native/packaged smoke; remaining parity work is live windowed IME /
remote SSH-WSL-durable PTY checks, MyGo beta.13 selection/copy/trim API gaps,
Linux visible WebKitGTK and full NSIS installer build, ACP/launcher/preview-
editor/file-tree-mutation panels, and broader shortcut coverage. MyGo
upstream gaps are tracked in
[`mygo-upstream-gaps.md`](mygo-upstream-gaps.md).

### Agent and IDE entry points with access to each other's pages

`zetacode` starts on the primary Agent page. `zetaide` starts on the IDE
workspace and presents a Zeta Code sidebar over ACP. Initial cross-entry
routes cover Agent → IDE and document viewing, and IDE → zetacode Git and
live Agent Hub. Each route returns to the origin. See
[ADR-0117](adr/0117-agent-and-ide-entry-points.md).

From Agent, preview a Markdown document in the IDE viewer or open a file at
a line, edit and save it, then return to the same conversation and workspace.
Exercise an unsaved pane close and an external disk edit. From IDE, `zetacode
git` and `/git` already share the split diff and staging view. The live hub
uses the selected agent session and its observers. Closing either page
restores the IDE with its buffer intact.

TermIDE's `IdePage`, `panel-editor`, `buffer`, `highlight`, search and
`LspManager` provide the IDE capabilities. Its `Panel` trait renders to
ratatui and handles terminal events. The editor-only entry runs a blocking
TUI. TermIDE already opens Markdown in `MarkdownPanel` and connects its
AgentPanel to `zetacode acp` through `provider = "zeta"`. Use ACP for the
sidebar's conversation. Evaluate how to open Git and Agent Hub as pages
with the same workspace and session identity. Verify one owner per buffer
and LSP workspace, and focus return.

Completion covers the current `zetaide` file tree, tabs, search with jumps,
Git status/diff/history, editor commands, panel actions and language services.
Open the existing page with its workspace context and verify it through both
entry points. The host draws the surface. The owning IDE or Agent page keeps
its state. Reuse existing TSP nodes and exercise the same flow in plain TUI.

### Team Agent Git review with multiple repositories

The Team page opens `/git` for the selected repo through
`active-team-workspace.ts`. A resolved checkout takes the single-repo path.
The Team page lists selectable checkouts after discovery, while summaries
load branch, HEAD, latest subject and `git status --untracked-files=all`.
Opening `/git` from the Team root is a separate multi-repository picker.

TypeScript in `ui/apps/git/` owns page state, the file tree and diff assembly.
`ui/styles/apps/git/` paints ANSI. Rust provides VCS and diff computation through
`@linxiraos/pi-natives` and normally runs the Git CLI for porcelain status.
Zeta Terminal's React renderer turns TSP diff text into DOM rows.

The reported slowdown is in the Team Agent page with several child repos.
Separate the wait for the repo list, the selected repo's initial file list,
and diff rendering. Timer refreshes on an open Git page join a running status
read; an explicit refresh after a write still rereads the checkout. Accept the
fix on the reported workload by opening Team, switching repos, viewing a diff,
staging in a worktree, and returning with the selection intact. A Team base
repo remains read-only.

The pre-fix December spot check used real Team and Git views in memory ANSI
with one linked worktree and two small changed files. Growing from one base
repo to six moved the first usable repo list from 116 ms to 243 ms. Across
three trials per layout, opening the selected worktree took 72–95 ms and
switching to the second diff took 13–20 ms. The small fixture isolates the
catalog wait. Current-build TSP behavior on the reported workspace is pending.

### Links and TUI mouse — current status

| Surface | Status |
|---|---|
| `local://` | Session scratch has `uiLinkable = false`. `/local` selects it explicitly and currently opens an external editor. |
| `out://` | Implemented; write-only, 64 KiB cap, displayed as assistant reply |
| Ordinary local paths / `file://` / `#Lx` | `hyperlink-targets.ts` resolves links in agent text. The previous Windows check hit `EPERM` when creating a test symlink. |
| Terminal PTY paths → editor | `term-links.ts` currently opens an external app or a block. Target the active embedded IDE, with one-based line/column when available and an explicit external-open action. |
| zetaide terminal pane | OSC 8 local targets carry line/column. Ordinary text paths still need that parsing. |
| zetaide editor navigation | `open_path_in_editor_at` and `OpenFileAt` are available. Ctrl+D jumps to a source TODO. |
| zetacode native TUI mouse | `tui.mouse` defaults to true (2026-12-21 owner decision). Hover/click backgrounds align with Tern across tabs, buttons, lists, menus, pickers, status segments, and the start-screen path/version line; native text selection uses Shift+drag and native wheel scrolling requires turning mouse capture off. |
| TSP slash menu click | The TSP peer fixture covers single-click completion, Enter, close and focus return; current packaged host and real IME input still need a run. |

**2026-12-21 owner decision:** `tui.mouse` defaults to true so controls,
tabs, and the start-screen path/version line respond to clicks and hover
highlights. Keep the explicit `tui.mouse: false` escape hatch for native
selection and wheel behavior, and preserve Shift+drag / keyboard scrollback
while capture is on.

### Upstream OMP manual-intake verification (2026-12-07)

Eight items listed by the desktop report were re-checked. All have code and
targeted tests in the tree; 341 passed / 1 failed across 17 test files:

| Item | Zeta evidence | Remaining verification |
|---|---|---|
| Subagent empty turn / report retention | `task/executor.ts` (`resultDelivered`, `stepReport`, `lastReportTurnText`); `executor-result-acceptance`, `peer-message-after-report` | Real spawn/revive; peer message during the final report turn on Windows |
| Credential-store write lock | `sqlite-credential-store.ts` (`busy_timeout`, `BEGIN IMMEDIATE`); `auth-storage-sqlite-busy` (#7298), `auth-storage-block-persistence` | Windows two-process/WAL startup soak; simultaneous `serve` + CLI writes |
| Anthropic thinking replay protection | `anthropic.ts` (`replayUnsignedThinkingDisabled`, `thinkingReplayDisabled`); `anthropic-prior-turn-thinking`, `anthropic-abandoned-tooluse-replay` | Claude→GLM→Claude proxy matrix; live 400 invalid-signature rejection |
| Compaction retry / eval compaction | `compaction-v2-streaming.ts` retry; `oneshotRetry`; `agent-session-eval-compaction-fork` | 429/5xx during compaction; real long session |
| Gateway model cache | `model-registry-cache-headers`, `model-cache`, `model-registry.ts` pi-native roster | Live `/v1/pi/models` refresh; cold cache vs gateway roster |
| `models` command safety | `models-cli.ts` `extraBody` redaction; `models-cli-listing`, `models-cli-image-support` | Full `--json` secret redaction; live provider config |
| ACP empty session | `acp-agent.test.ts -t empty` (3 pass) covers empty prompts; `close-drop-empty`/`create-empty-session-file` (17 pass) cover empty session files | Missing a dedicated `session/new` empty-cwd/workspace test |
| OpenAI 5xx fallback | `error-body-rate-limit` in-band 429/5xx; `agent-session-retry-fallback` | **1 real regression** below; full 5xx fallback-chain matrix |

`agent-session-retry-fallback.test.ts` case `drops classifier refusal messages
before later prompts` expected `sessionStopCalls = [1, 2]` and got `[1]` in the
file run and the targeted repeat. Trace why the second call is absent at the
assertion before changing emission, ordering or replay.

### Post-19.3 upstream intake — synced vs not

Read-only audit recorded in
[`document/upstream-manual-implementations.md`](./upstream-manual-implementations.md)
(“Post-19.3 audit — 2026-12-07”). The local `temp/headfmt` tree is **not** a
post-19.3 snapshot (it is Zeta-branded v18.22/19.2); the audit used
`temp/omp-19.3/` plus `temp/omp-v19.4.*` extracts. v19.4.6–v19.4.8 release
notes were read on 2026-12-07; package-level changelog text remains partial.

- **Already implemented, not ledger-recorded:** 20 behaviors, including
  compaction reset boundaries, remote-compaction model switch, OAuth CAS,
  OSC7577 token scrub, RPC input/output caps, MCP HTTP fallback, subagent id
  collisions, SQLite salvage, and Windows 8.3 paths. They need provenance rows,
  not reimplementation.
- **B1 session recovery:** unresolved historical image refs now degrade to text
  for model replay (`#20906`), without changing the saved transcript. Settings
  writes still need to preserve hand-edited `config.yml` comments (`#21119`).
- **P1:** Responses replay still needs the `created_by` check (`#20617`),
  and `auth-gateway` drops `response_format` (`#20815`). The evicted-job filter
  treats undefined owner as unrestricted (`#21268`); verify cross-session
  reachability. Native early-stop output reporting (`#18250`) is unverified.
- **P2 candidates:** ACP empty-session list/close (`#22033`), transcript
  staging freshness (`#21102`), snapcompact missing-glyph tolerance
  (`#21004`/`#20999`), and several unverified subagent/restart cases.
- **Watch:** YAML comment preservation, Responses replay
  metadata, evicted-job ownership, ACP empty sessions, SQLite schema under
  contention, auth-broker startup recovery, and subsequent release notes.

#### 19.4.6–19.4.8 (2026-12-07)

Release refs: v19.4.6 `e8c0917`, v19.4.7 `b9b6b55`, v19.4.8 `72d16a4`.
Full matrix and file ownership:
[`document/upstream-manual-implementations.md`](./upstream-manual-implementations.md)
§“19.4.6–19.4.8 intake — 2026-12-07”.

- **Source-confirmed gaps:** credential `unlock` and `rekey` await the vault
  under the SQLite write lock (`#21953`). ACP empty-session list/close still
  needs the `#22033` behavior. The blob and YAML cases above predate this intake.
- **Reproduce before fixing:** missing WAL sidecars (`#21986`), mixed valid and
  invalid `models.yml` entries (`#21837`), same-message conflict resolutions
  (`#22018`), earlier writes before `yield` (`#21685`), and discarded speculative
  children that remain parked (`#22001`/`#22005`).
- **Existing paths need case-specific evidence:** session delete purge
  (`#21804`), large encrypted compaction state (`#21619`), RPC settlement
  (`#21770`/`#21801`) and inline tool descriptors (`#21939`).
- **P1/P2:** `#21933`/`#21936` signingEndpoint thinking, `#21930` pi-native
  gateway cache, `#21885` remote-compaction method advance, `#22023` Codex quota
  during background compaction, `#21811` session lease, `#21793` prompt cache,
  `#22062` JSON separators, `#21926` eval compaction rewrite, `#21323` edit
  >4 MB, `#22013`/`#22014`/`#22012` disposal, shell/native group.
- The ledger groups later implementation into candidate waves of four and
  three slices. Each wave starts after it is scheduled and assigns one owner
  per shared file, including `session-maintenance.ts`, `agent-session.ts` and
  `model-registry.ts`.

### Completed items that must not be re-scheduled

The following were still written as open/design items in older roadmap text,
but the tree and the ledger now prove them; they are not new work:

- **Super agent Rooms**: `packages/coding-agent/src/rooms/` and the
  `local_room_*` tools; REQ-070 `VERIFIED`.
- **Compaction service / fidelity**: `compaction-v2-streaming.ts`,
  `compaction-service.test.ts`; REQ-051/REQ-058 `VERIFIED`.
- **Context learning windows**: five `window-learning` suites; REQ-056
  `VERIFIED`.
- **Cross-client provenance**: `session-client.ts` uses one `client` field;
  REQ-050 `VERIFIED`.
- **Memory-pressure shed**: `task/memory-shed.ts`, `memoryPressureLevel`;
  REQ-063 `VERIFIED`. The remaining memory item is `bun.lock` v2, not the hook.
- **Tool profiles**: `tools.profile` in `config/settings-schema.ts` and
  `tools/settings.ts`.
- **Context-file hot reload**: `session/context-reload.ts` and
  `agent-session-context-file-reload.test.ts`.
- **Agent-authored plugins / pages**: `extensibility/plugins/dev/`,
  `plugin_manager`, `/api/agent-pages`, `docs/agent-pages.md`.
- **Terminal CI/release**: `terminal/ZETA-FORK.md`, `terminal-ci.yml`,
  `terminal-release.yml`, `zeta-terminal-v*`.

If a future roadmap edit reopens one of these, it must name the failed evidence
first; otherwise treat it as done.

### Pending product decisions

1. MyGo P0 selects a source revision and Go version after checking the required APIs and supported platforms.
2. MyGo P4 chooses a browser embedding route that covers ordinary browsing and the agent's required CDP connection. P6 records the Linux AppImage decision.
3. Decide the runtime boundary and cross-page routing after testing the shared workspace, buffer and session behavior.
4. TUI keeps keyboard navigation and targeted click/focus fixes. Broader mouse support needs an explicit product choice.

## Owner holds (2026-11-12)

This is the only authoritative hold list. The decision records are
[ADR 0034](adr/0034-owner-scope-holds-2026-11-12.md) (Android, desktop, audio,
multi-terminal) and [ADR 0035](adr/0035-pause-qq-wecom-channels.md) (QQ/WeCom
channels); the ledger carries the same holds in
REQ-018/REQ-030/REQ-066/REQ-089/REQ-090/REQ-091. A held item is not complete,
not release evidence, and not a promise; re-entry needs an explicit owner
instruction naming that item.

- **Android native development + formal release asset — held.** Exact owner
  wording: 「安卓这边可以先挂着，等我后面开，反正现在接口有就行了。我们安卓什么时候开发都没问题」.
  Existing Android source, CLI interface, Gradle/unit/debug-build evidence stay
  in the tree and remain available. No further native development, device or
  emulator install, release keystore, or formal release asset while held;
  re-entry is **owner reopens Android**.
- **Desktop new development — held.** The existing Electron 45 shell,
  packaging source, and SSH bridge source are preserved; implemented source is
  not reclassified as missing. SSH real-target acceptance may continue as its
  own lane. Re-entry is **owner reopens desktop development**.
- **Audio / TTS / STT / system microphone / desktop audio — held.** Exact owner
  wording: 「STT TTS、系统麦克风与桌面音频一直暂挂，暂不开发」. Existing
  capability gates, host bridge code, and their evidence are preserved; no new
  media features or provider installs. Re-entry is **owner reopens audio**.
- **Work Studio multi-terminal manager page + ELYTerminal reference — held, no
  architecture chosen.** The requested page is a dedicated Work Studio surface
  with a left list of multiple terminals (Orca-like). The owner also asked
  whether to extend `zetaide` or reuse the old `zetawork` TUI with proper
  front/back rendering, and referenced
  [`ELY-Open-Source/ELYTerminal`](https://github.com/ELY-Open-Source/ELYTerminal)
  (public reference only; MIT, Rust/GPUI, v0.2.4 released 2026-11-10 — not a
  chosen stack or dependency). The existing multi-tab terminal
  (`TerminalPane` / `terminalSessions`, up to four restored tabs) stays
  available, but no Orca-like manager page exists. No manager page, refactor,
  or architecture decision starts now. Re-entry is **owner chooses `zetaide`
  expansion vs the old `zetawork` TUI rendering architecture**; see REQ-090.
- **Old TY/TUI PR — held and unmerged.** No merge, review, comment, or branch
  cleanup. The only open PR matching the paused zetawork surface is #281
  (`chore/remove-paused-zetawork`); the hold does not authorize work on it.
- **QQ and WeCom channels — owner-paused 2026-11-12.** Third-party OneBot
  bridges are treated as unavailable/blocked; the official QQ Bot API requires
  a public callback and a fixed egress-IP allowlist that a personal machine on
  a dynamic IP cannot provide; and both WeCom interface families require
  IP/enterprise/developer/user-admission allowlists. The existing OneBot v11
  source is retained without behavior changes, but it is unsupported and not a
  release asset; no bridge is bundled/auto-installed, no official QQ adapter
  and no WeCom adapter are added, and there is no live validation. Feishu is
  the existing enterprise channel; TIM remains PLANNED. Re-entry needs a new
  explicit owner ruling and a new ADR superseding ADR-0035; see REQ-091.
- **Mobile remote / external-device push confirmation — owner-held 2026-11-16.**
  REQ-102 的本地 TOTP、恢复码和设备绑定实现及证据保留；不安装 push provider、不配置
  外部设备、不借此重开原生客户端。仅在 owner 明确重开该项后继续；ADR-0060 保留 Proposed。


## Legacy migration

- **Legacy `web-ui` / `web-app` / `zetawork-gui`:** the source is under
  `retired/web-ui/`, `retired/web-app/` and `retired/zetawork/`; the root has no
  `web-ui/` or `main/crates/` tree. `desktop/` remains at the root but is
  owner-held (no new development). The archive branch
  `archive/web-ui-zetawork-gui-2026-11-12` is an orphan at `e528e6c18dea`.
  These are historical references only: do not build, release, import, or
  schedule work against them. The live trackers are
  [`document/legacy-webui-migration.md`](./legacy-webui-migration.md) and
  [`document/archived-surfaces.md`](./archived-surfaces.md).

## Shipped (Zeta-originated capabilities)

These exist today (headline capabilities are marked in the root `README.md`).

> **2026-12-07 reconciliation:** rows whose `Where` names `web-ui/`,
> `main/crates/zetawork-gui/`, `web-app/` or `desktop/` describe historical
> surfaces retired by [ADR-0100](adr/0100-terminal-product-line-work-studio-retirement.md).
> They are kept as provenance, not as active product surfaces; new work must
> target `zetacode`, `zetaide`, Zeta Terminal, or the scoped `serve` pages.
> The active inventory is [`document/archived-surfaces.md`](./archived-surfaces.md).

| Capability                                     | Where                                                                       | Notes                                                                                                                                                    |
| ---------------------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Long-term tracking documents                   | `packages/coding-agent/src/tools/tracking.ts`                               | `tracking_update` tool writes `<project>/.zeta/tracking/`; Web UI TrackingPanel. **Default OFF** — gated by `tracking.enabled` (opt-in) since v1.0.6     |
| Experiment measurement (`autoresearch`)        | `packages/coding-agent/src/autoresearch/`                                   | Per-project SQLite experiments, metrics, baseline commits                                                                                                |
| TypeScript custom commands                     | `packages/coding-agent/src/extensibility/custom-commands/`                  | User commands from `~/.zeta/commands/` + project dirs, arktype/typebox/zod arg schemas, bundled `ci-green`/`review`                                      |
| Markdown command files                         | `src/discovery/builtin.ts` + `src/utils/command-args.ts`                    | `<config-dir>/commands/*.md` at user + project level, `$ARGUMENTS`/`$@`/`$1` substitution                                                                |
| Command marketplace (Bun-package distribution) | `slash-commands/builtin-marketplace.ts`                                     | Install/uninstall commands as Bun packages                                                                                                               |
| ACP collaboration builtins                     | `slash-commands/acp-builtins.ts`                                            | Agent Client Protocol session commands                                                                                                                   |
| Local stats dashboard                          | `zetacode stats` (`packages/stats`)                                         | Local observability                                                                                                                                      |
| IM channels (WeChat / Feishu / Telegram)       | `packages/channels` + `src/channels/`                                       | `ChatChannel`/`ChannelHost` interface, session router, `channel_send`/`workspace_run`/`im_control` tools, WeChat iLink QR login                          |
| GUI IM channels                                | `main/crates/zetawork-gui/src/settings_channels.rs`, `src/channels.rs`       | 设置 → IM 渠道 reaches web-desktop parity: enable/runtime words, local-QR WeChat login (2 s poll, reconnect/unbind), credentials, `workspaceRoot` + alias registry + session mappings, and the send route's failure kinds; `docs/gui-im-channels.md` |
| Remote token auth + LAN/WAN exposure           | `src/server/serve-access.ts`, `src/server/web-gateway.ts`                   | `--host` → `remote.host` → `ZETA_SERVE_HOSTNAME`; built-in TLS (`--tls-cert`/`--tls-key`, `remote.tls`); plaintext beyond loopback refused unless `--allow-plain-http`; `remote.token` (Bearer / `X-Zeta-Token` on every `/api/*`), CSRF guard, per-peer rate limit, rotation/revocation, pairing QR; `docs/remote-workspaces.md` |
| Mobile web UI (PWA + lazy media)               | `web-ui/public/`, `web-ui/lib/lazy-media.ts`                                | Manifest + offline-shell service worker (`/api/*` never cached); deferred `/api/blobs/:hash` images fetched on viewport proximity through the authenticated fetch path |
| Web-ui open-in-app buttons + update check      | `src/server/web-gateway/open.ts`, `web-ui/components/AppShell.tsx`          | `POST /api/open` (terminal / explorer / editors), `GET /api/open/options`, update check/download/install                                                 |
| Web-ui quick model import                      | `src/server/web-gateway/models.ts`                                          | `GET /api/models/import?base=<url>` OpenAI-compatible discovery into `models.yml`                                                                        |
| Web-ui stats iframe                            | `web-ui/components/StatsDashboard.tsx`                                      | AppShell Stats tab rendering `NEXT_PUBLIC_STATS_URL`                                                                                                     |
| Web-ui trajectory view                         | `web-ui/lib/trajectory.ts` + TrajectoryView/TrajectoryCell                  | Chat/Trajectory toggle, think/tool cells with duration + token counts, raw-entry inspector                                                               |
| Mermaid rendering (web + TUI)                  | `web-ui/components/MermaidBlock.tsx`, `packages/utils/src/mermaid-ascii.ts` | Web-ui strict-SVG render (`securityLevel: "strict"`); TUI ASCII render under `tui.renderMermaid` (default on)                                            |
| SVG fence rendering (web + TUI)                | `web-ui/components/SvgBlock.tsx`, `packages/tui/src/chat/svg-figure.ts`     | Web-ui draws closed ```svg fences as themed inline SVG (DOMPurify SVG-profile policy + `svg-figure` token aliases); TUI rasterizes them under `tui.renderSvg` (default on); serve/web-gateway sessions set `chatSvgRendering` so the prompt advertises them |
| Session sharing                                | `slash-commands/builtin-collaboration.ts`                                   | `/share` slash command + `zetacode share` encrypted link                                                                                                 |

| Linux packaging lane (1.1.19)                  | `document/release.md` (`### Linux downstream packaging contract`)           | Repo-side contract frozen as the release-asset PKGBUILD lane; asset name `zeta-desktop-<version>-linux-x64.tar.gz` (Linxira-OS `[linxira]` repo)         |
| Plan-mode detail ceiling (length-bound plans)  | `packages/coding-agent/src/plan-mode/plan-protection.ts`                    | `readTargetsPlan` wired into the read tool: plan files get the full default read window so long plans are never amended blind                            |
| Web-ui settings coverage + reload button       | `POST /api/settings/reload` + `web-ui/lib/settings-client.ts`               | SettingsPanel mirrors the full settings schema (all tabs/groups from `GET /api/settings`); "Reload config" button wired to the reload endpoint           |
| Full-surface CLI i18n                          | `packages/tui/src/i18n.ts` + `src/i18n/wire-tui.ts`                         | Host-injectable `tuiText` layer, `settings-zh.ts` overlay; ~700 keys across all TUI panels; `scripts/check-i18n-consistency.ts` guards en/zh parity      |
| Plan-surface completion A+B                    | 原 §14（该计划已于 2026-10-16 删除）                                        | Shell wrap-up, command palette (Ctrl+K), Shiki, windowed searchable settings, gateway plan endpoint + sidebar Plan card, Tracking v2, U2 (9e7c4e4251f)   |
| `ssh_exec` remote command tool (v1.1.17)       | `src/ssh/` + `ctx.registerTool`                                             | Wraps the retained connection manager (`zetacode ssh` CLI, `/ssh`); PR #34                                                                                |
| Desktop installers (1.3.2)                     | `scripts/packaging/windows/installer.nsi` + `scripts/packaging/*`           | NSIS `linxira-zeta-<ver>-setup-x64.exe` (GUI + companions, per-user), full-payload portable `-windows-x64.zip`, Arch `.pkg.tar.zst` and AppImage with companions            |
| In-app GUI updater (1.3.2)                     | `main/crates/zetawork-gui/src/updates.rs` + `zetacode update --desktop`     | Status-bar item; the download/verify/silent-install runs through the shipped `zetacode` because the GUI holds no TLS client                                         |
| Resource panel (1.3.2)                         | `main/crates/sysmon` + GUI `RightTab::Resources` + TUI `PaneKind::Resources` | CPU/memory/GPU gauges and a CPU-ranked process table sampled on a worker thread, shared by both surfaces                                                       |
| User board (双看板·用户层) (1.4.0)             | `termide/crates/panel-ide/src/board.rs` + GUI `RightTab::Board` + TUI `PaneKind::Board` + `src/server/web-gateway/board.ts` | Three-column Todo/Doing/Done board of markdown cards under `<project>/.zeta/board/`; GUI/TUI/IDE edit the same files; gateway CRUD + `handoff` brief; docs/board.md. Agent `todo` stays session-scoped and separate |
| Web-ui session tabs + rail drag (1.3.2)        | `web-ui/lib/session-tabs-persist.ts`, `SidebarProjectsList.tsx`             | Tab persistence/restore, close-family + draft confirm, running badge; project reorder by drag persisted as manual order                                        |
| Plugin i18n (1.3.2)                            | `src/extensibility/plugins/locales.ts` + `ExtensionContext.t`               | Manifest `locales` (or `locales/<tag>.json`), per-extension binding, current → en → fallback → key                                                            |
| Extension peer APIs (1.3.2)                    | `src/registry/agent-directory.ts`, `src/irc/facade.ts`                     | `ctx.agents` roster and `ctx.messaging` send/wait/inbox so a plugin no longer deep-imports the IRC bus                                                        |
| Gitea half of `tea` (1.3.2)                    | `src/tools/tea-issue-pr.ts`, `issue-pr-protocol.ts`                        | `issue://`/`pr://` resolve against a Gitea host; `run_watch` polls a Gitea Actions run                                                                        |
| Model-side frustration metrics (1.3.2)         | `packages/stats/src/model-side.ts`, `model-metrics.ts`                     | assistant prose stored per turn (`assistant_text`), en+zh lexicons + tool-spiral signals, second section of the frustration route                               |
| GUI PDF page (1.4.0)                           | `main/crates/zetawork-gui/src/pdf.rs` + `SessionKind::Pdf`                 | hayro (pure Rust) rasterizes pages to egui textures; opened from the file tree or an explicit path; scrolling, paging, zoom, error states. **GUI only** — the TUI refuses `.pdf` (`docs/gui-pdf-viewer.md`) |
| Agent mesh (1.4.0)                             | `packages/coding-agent/src/mesh/`                                           | Cross-process mesh: loopback socket / named pipe with a per-workspace token, `<workspaceId>/<agentId>` addressing, heartbeat + `gone`, offline mailbox + wake, mutual-wait probe that answers both sides; `@agent list`/`@agent use`/`@team`; `document/agent-mesh.md` |
| CLI-hosted IM channels (1.4.0)                 | `packages/coding-agent/src/channels/cli.ts`, `src/cli-commands/channels.ts` | `zetacode channels` `status`/`login`/`logout`/`enable`/`disable` (+`--json`), terminal QR (UTF-8 half blocks), WeChat login state machine, one instance lock shared with `serve`, `session-host.ts` for interactive and `--print` |
| Default workspace bootstrap (1.4.0)            | `packages/coding-agent/src/default-workspace/`                              | First use: `git init`, `.zeta/settings.json` (`memory.backend = mnemopi`), `AGENTS.md`, `PERSONA.md`, first commit; idempotent; persona injected after the personality block; `document/default-workspace-scenarios.md` |
| Declarative plugin panels (1.4.0)              | `src/extensibility/plugins/panels.ts` + GUI `plugin_panels.rs` + `web-ui/pages/plugins/view` | Manifest `ui.panels[]` (`list`/`form`/`chart`/`html`); GUI draws the first three natively, HTML panels run in a webview; `zetacode plugins panel`; example plugin + `zeta-plugin-example-<ver>.zip`; TUI carries no plugin surface, zetaide carries TermIDE's own 0.46 plugin layer (not Zeta's plugin surface) |
| Workbench terminal graphics (1.4.0)            | `termide/crates/panel-terminal/src/kitty.rs`, `reports.rs` + GUI `blit.rs`   | Kitty graphics subset (PNG/RGBA, chunks, c/r, C=1, z, q) painted 1:1 at device-pixel cell metrics; the five capability queries answered by both the local PTY and the `serve` backend; `TERM_PROGRAM=zetawork` |
| GUI settings schema + i18n (1.4.0)             | `main/crates/zetawork-gui/src/settings_schema.rs` + `i18n.rs`               | 「全部设置」 generated from `GET /api/settings` (tabs/groups/typed controls/search/masking), PUT then re-GET, language switch re-fetches; guard test requires an en row for every CJK `t!` key |
| Session-scoped settings + config durability (1.4.0) | `src/config/settings.ts` (`sessionForCwd`), `src/config/web-config.ts`  | A session keeps its own project settings layer and reloads after a write; `web.yml` writes are read-modify-write under one lock with a shared reader; channel instance lock published atomically; `channels.reportPolicy` honoured |
| Backend daemon + attach client (1.4.0)          | `src/commands/daemon.ts`, `src/backend/`                                       | `zetacode daemon` subcommands `status`/`start`/`stop`/`restart`/`logs`/`install-autostart`; bare `zetacode` attaches to the directory's newest session and falls back in-process; `attach --list`/`--new`, `--backend` for print mode; `serve` stays the foreground backend |
| Agent messaging gears (1.4.0)                  | `src/irc/bus.ts`, `src/mesh/gears.ts`                                          | Same-workspace peers may message; repositories default to open/open, while the default workspace is fixed to inbound closed/outbound open; cross-workspace calls pass both gears and are re-checked by the receiver; same-machine workspaces resolve locally|
| GUI hosts the backend (1.4.0)                  | `main/crates/zetawork-gui/src/backend.rs`                                      | Connect-or-start on launch, banner for starting/failed/stopped, 5 s health monitor off the UI thread, tabs re-dial after a restart, stop-on-quit unless `backend.keep_on_quit` |
| GUI default project + conversations (1.4.0)    | `main/crates/zetawork-gui/src/{left,sessions,seed}.rs`                          | Pinned system project with the default workspace and its conversations at the top; project → workspace → conversation below; per-workspace “new conversation” |
| GUI migrated surfaces (1.4.0)                  | `main/crates/zetawork-gui/src/{history,tracking,session_admin,worktrees,palette}.rs` | History from the session catalogue, tracking documents, cross-project session search/pin/archive, per-conversation worktrees with real branch state, ⌘K palette limited to jumps and desktop actions |
| IM credential login (1.4.0)                    | `src/channels/credential-login.ts`, GUI `settings_channels.rs`                | Feishu app credentials and Telegram bot token validated before saving; masked errors; same state words as the WeChat QR flow |
| Plugin panel activation gate (1.4.0)           | `src/extensibility/plugins/activation.ts`                                     | Declarative panels appear only when the agent runs inside the workbench terminal (or `PI_FORCE_PLUGIN_PANELS=1`); tools and commands stay available everywhere |
| Multi-repo task panel design (1.4.0)           | `document/task-panel-design.md`                                               | Decision-complete: single `task` tool with `op`, per-repo `.zeta/tasks/<id>.md`, workspace binding file, invalidation rules, layer separation from the user board, sticky disable, 23 acceptance scenarios |
| TUI right sidebar (`tui.sidebar`)              | `src/modes/components/sidebar.ts`, `src/modes/components/sidebar-git.ts`, `src/modes/settings.ts` | 36-column gutter, `/sidebar` + `app.sidebar.toggle`, `tui.sidebar` default off, `tui.sidebarWidgets` gates extension widgets; built-ins: context, todos, subagents, MCP, git (cached branch/ahead-behind/status/last 5 commits, hidden outside a repo); hidden below 100 columns or under an overlay; not scrollback. **Had only UPDATE-LOG/docs mention, no roadmap row** |

## Priorities

> **2026-12-07:** read the “Completed items that must not be re-scheduled” list
> above before scheduling anything in this section. Several older paragraphs
> describe retired surfaces or already-verified behavior; the requirements
> ledger is canonical when they disagree.

### P0 — Model control, layer by layer (2026-11-26, ADR-0102)

模型控制不一次做成大页面。先做可测试的 **provider/fallback kernel**，之后再叠 UI。

1. **Layer 1 — provider/fallback kernel**
   - 规范模型身份 `provider/id` 与 alias
   - fallback 链 trim、去重、保序、校验
   - 分离 `resume / retry / role / agent / mode` scope
   - provider capability/deployment 描述
   - 旧 `modelRoles` / `retry.fallbackChains` / `models.yml` 零迁移
2. **Layer 2 — 精简 `/pages/models`**
   - provider 可见性、角色、fallback、认证状态
3. **Layer 3 — agent/mode 覆盖**
   - 子代理身份、Vibe/Team 分角色、继承与约束
4. **Layer 4 — Blueprint**
   - typed nodes/edges，作为同一状态的视图
5. **Layer 5 — adapter 脚本与多模态**
   - 声明式 request/response 映射、沙箱轻脚本
   - image/decision 先做；TTS/STT/video 保持暂停，直到 owner 重开


### P0 — Zeta Terminal 产品线；Work Studio 退出发布（2026-11-26，ADR-0100）

**2026-12-07:** this section's 2026-11-05/06 detail is historical. The current
Terminal plan is the MyGo P0–P6 table above; `web-app`/Work Studio are retired,
not an alternative renderer.

**2026-11-26 裁决（Superseding）**：`web-app`/Work Studio 与 `desktop/` 不再构建、
不随 release 发布；`terminal/`（Wave fork）成为下一产品线，以 TSP 为呈现协议；
`zetacode serve` 仅保留 headless backend。下面 2026-11-05/06 的 Work Studio 渲染器
记录仅作历史，不再指导新代码或 release。

**2026-11-05 裁决（Superseding）：`zetawork` 暂挂，渲染器换成 `web-app`**

**2026-11-06 命名与形态规范**：产品面收敛为三个 —— **Work Studio**（浏览器面，`web-app/`
+ `zetacode serve`）、`zetacode`（CLI/TUI agent）、`zetaide`（终端 IDE，Rust termide）。
**不存在 Rust UI**；`zetawork-gui` 不恢复，`zeta-main` 的嵌套终端工作台语义由 Work Studio
接管。三者的入口、代码落点与发布线见 `document/agents/surface/surfaces.md`。

- 产品渲染层 = `web-app/`（我们自己的 Vite 7 构建），由 `zetacode serve` 直接托管
  （`server/studio-web-app.ts`，CSP / immutable 资产 / history fallback）。宿主契约
  `/api/v1/*` 由 `server/pages-host/` 回答，能力清单只广播已实现的操作。
- **`zetawork`（`main/crates/zeta-main` 的 TUI + `zetawork-gui` 的 GUI）与 `desktop/`
  Electron 壳一并暂挂**：不新增代码、不随 release 构建、不再发 npm。Rust 侧 i18n
  相关工作随之搁置（`zeta-main` 零 i18n 不是缺陷，是暂挂面的状态）。
- **`@linxiraos/main` 包名保留**：暂挂发布（`main-publish.yml` 仍可手动 dispatch，
  release 链改由 `publish_zetawork` 输入显式开启）。后续把「main 面」——super agent /
  Room / resident agent——装进这个包时再恢复自动发布，届时它的 `bin` 语义是**宿主**，
  不是拉起 ratatui 二进制。
- 已发布版本（`@linxiraos/main`、`main-{linux,windows}-x64`、`@linxiraos/zeta-web`）
  不删除，只 `npm deprecate`；`@linxiraos/ide`（zetaide / TermIDE）是独立发布线，不受影响。

**2026-11-05 审计记录**：本节原「`zetawork` 是唯一桌面应用」（2026-10-15 裁决 + 2026-10-16 修订）
整段已删除 —— 被上方 2026-11-05 裁决取代（zetawork 暂挂；产品渲染器是 `web-app/`，
`web-app/` 由 `zetacode serve` 托管，见 `packages/coding-agent/src/server/studio-web-app.ts`）。
历史原文见 git 历史（本文件 2026-11-05 之前的版本）。

### Retired/Paused GUI work (do not schedule)

- **GUI HTML rewrite (`main/crates/zetawork-gui`)**: retired on 2026-11-06. There
  is no Rust UI; `retired/zetawork/` is historical only. See ADR-0100 and
  `document/archived-surfaces.md`.
- **Workspace ↔ session binding / workbench layout**: paused with `zetawork`.
  The live product surfaces are `zetacode`, `zetaide` and Zeta Terminal; layout
  work belongs to the MyGo P2 phase if Terminal needs it. Do not schedule the
  old `~/.zeta/workbench.toml` design.

### Existing zetaide capabilities

The `termide/` snapshot provides the reference UI and editor behaviors for the
embedded IDE. Its `panel-ide` page combines tabs, file tree, Git changes and
history, inline diff and the editor. Include formatters, diagnostics and
navigation, TODO/bookmarks, board, terminal, JSON, notepad, ports, spelling and
color helpers in the capability inventory. Check the actual shipped entry and
shortcuts when mapping these features to an embedded surface. See
`termide/VENDOR.md` for the separately packaged `zetaide` and editor payload.

### P0 — Cross-client provenance (last open item of the deleted Web workbench plan)

The delivery-order items have landed: Web UI typecheck plus desktop/Web CI
restored (item 1), project grouping and concurrent-session status preserved
through the visual recomposition (item 2), the desktop file-manager/editor
bridge (item 3), AppImage packaging + Linux CI artifact validation (item 5),
and the workbench visual recomposition (item 6 — see Shipped). These landed on
the locked design/typography/port-boundary contracts; the full spec lived in the
now-deleted `document/webui-desktop-overhaul-plan.md` §14. Its desktop half is
moot since `desktop/` is paused (2026-11-05). One item remains open:

- **Cross-client provenance (item 4)**: **DONE 2026-12-07.** The durable field
  is `client` on the session header/run record (`session/session-client.ts`);
  there is intentionally no parallel `initiatedBy`/`clientKind` authority.
  REQ-050 is `VERIFIED`. Presentation badges are a separate, optional UI task
  and must not reopen the storage contract.

### P0 — Compaction as a service (not a command)

OpenCode evolved `/compact` from a markdown command (V1) into a first-class
service: `SessionCompaction` handles planning, execution, and progress events,
and a dedicated **compaction agent** produces the summary
(`packages/core/src/session/compaction.ts` in opencode-v2). Zeta currently has
streaming compaction in `packages/agent/src/compaction/` but the same
service/agent split is not complete.

- **Status 2026-12-07: DONE.** The shared manual/auto pipeline and the session
  `promptCacheKey` reuse are in `session-maintenance.ts` and
  `compaction-v2-streaming.ts`; the dedicated-compaction-agent and per-phase
  progress work is recorded as REQ-051 `VERIFIED` (`compaction-service.test.ts`,
  8/8). Do not reopen this as a new service design.

### P1 — Migrate OpenCode's official commands (all three categories)

OpenCode commands fall into three kinds; migrate them in that order:

1. **Mechanism-triggering** (run code): e.g. compaction triggers, session
   operations — implemented as code, not text.
2. **Prompt-substitution** (expand to a prompt): `/init` and `/update` have
   shipped (`cmdInitGenerateAgentsMd` bundled zh overlay; CLI `/update`);
   manage remaining prompt-substitution gaps together with the user-defined
   commands gaps below. (`/review` and `/share` already shipped as
   bundled/builtin commands.)
3. **Combined** (template + arguments), using V2's command schema
   (`template`/`description`/`agent`/`model`) as reference.

### P1 — User-defined commands, remaining gaps

Zeta already has the TypeScript command layer and markdown command files
(`<config-dir>/commands/*.md` at user + project level with `$ARGUMENTS`
substitution). Command hot reload has since shipped
(`packages/coding-agent/src/extensibility/custom-commands/watcher.ts`: directory
watch + debounce + last-good state), so the remaining gap vs OpenCode is:

- **`agent` field on commands** so a command can pin which agent/agent model
  runs it.

### P2 — Embedded MCP recognition

Recognize and configure project-analysis MCP servers automatically:

- **CodeGraph** (`@colbymchenry/codegraph`): local code-graph database
  (`.codegraph/`, SQLite + FTS5); one `codegraph_explore` call answers
  structural questions (call paths, blast radius, dynamic dispatch), file
  watcher auto-syncs. Same goal as `/init` (project cognition) but sustained —
  complementary, can stack.
- OpenCode's official MCP packages (fetch/playwright experiments) where they
  fit.
- **Name-collision/priority rules** for embedded MCP tools vs builtin tools.

### P3 — Tool-schema token budget

OpenCode's `autotools` lesson: a huge tool schema set costs large token
overhead (multi-ten-thousand-token tool definitions) and forced two-phase tool
decision. Right-size Zeta's tool schemas and consider two-phase selection.

### P1 — 外部来源同意与工具暴露档位（2026-11-02）

把「哪些是 Zeta 原生标准、哪些是外来 agent 配置」从能力层钉死，并把默认工具面
收成四档。设计见 [`document/external-sources-and-tool-exposure.md`](./external-sources-and-tool-exposure.md)。

- **S0/S1 只认原生**：`.claude/settings.json` 不再合并进项目层；`.claude/SYSTEM.md`
  不再替换基础提示。外来项目级来源默认不加载，必须有用户同意；可执行来源
  （hooks/tools/MCP）按仓库 + 哈希记录同意，不写仓库。
- **原生**：`.zeta/**`、`AGENTS.md`、内置 system prompt（OMP 自己的，不是 Claude/Codex）。
- **工具档位**：超级简 4 / 极简 5 / 标准 12（默认）/ 完整；未启用工具不注册、
  不列目录；统一关闭用 `tools.disabled`，不再逐工具加开关。
- **agent 请求**：复用 `read xd://<tool>` 对未启用工具发起审批，不新增顶层工具。
- **吸收**：本项吸收 P3「Tool-schema token budget」的默认面问题，并扩展
  P1「Surface-scoped tool exposure」的可用性门禁；MCP 去重与 P2「Embedded MCP
  recognition」的冲突规则共享实现。
- **验收**：默认无外来配置加载；标准档恰好 12 个工具；超级简 4 个；重复 MCP 能力
  只出现一套提示词。

### P1 — Agent-authored plugins / page-host protocol（2026-11-02）

**2026-12-07 status:** core is implemented and shipped in-tree:
`extensibility/plugins/dev/` (scaffold/validate/load/reload/promote/export),
`plugin_manager`, `/api/agent-pages`, `docs/agent-pages.md`. Remaining work is
acceptance evidence and any page-protocol gaps, not a new lifecycle design.

让 agent 在不改仓库源码的前提下创建、验证、加载、提升自己的插件，并给
HTML 页面定一个版本化宿主协议。设计见
[`document/agent-authored-plugins.md`](./agent-authored-plugins.md)。

- **mod 调查结论**：Claude Code 的 mods 是产品级 TypeScript 事件中间件，
  不是开放标准，且明确不沙箱；**Agent Plugins 1.0.0** 才是可移植标准
  （`plugin.json` + `skills/` + `mcp.json`），Zeta 已实现其 skills/MCP 发现。
  不实现 Claude mods 兼容层，只借鉴事件中间件与逐文件批准。
- **创作生命周期**：`<agentDir>/plugins-dev/<session>/<name>/` → scaffold →
  validate → load_dev（逐文件批准 + 哈希）→ reload（回合结束）→
  promote/export（仅用户）→ cleanup。
- **页面协议**：声明式面板优先（数据来自 tool call）；HTML 页面用版本化
  `window.zeta` postMessage 桥（`ready`/`callTool`/`getContext`/`subscribe`/
  `notify`/`resize`），HTTP `/api/*` 只读；不提供任意 HTTP 服务。
- **TUI/TSP**：不做任意布局；用 `ui.slots` / `ui.pages` / `ui.actions` 三组
  协议化扩展点（header/footer/sidebar/transcript/tool-card/overlay），节点树
  仍是纯 TSP JSON，动作 id 由宿主分发。自由布局放 Web UI 宿主。
- **Web UI 性能规则**：路由级懒加载、隐藏面板卸载、会话数据有界、按 panel
  分 store、流式 rAF、插件 iframe 隔离；核心不引 3D/终端依赖。
- **安全**：headless/untrusted 不加载；不能写仓库源码；agent 不能 promote；
  `plugin_manager` 走 `xd://` 请求启用。
- **验收**：会话内创建并加载一个只读工具插件，仓库无新文件；promote 后重启
  可用；HTML 页面能 `callTool` 并拿到结果。

### P1 — Super agent rooms / resident agents / contacts UI（2026-11-03）

**2026-12-07 status:** the Room primitive is implemented:
`packages/coding-agent/src/rooms/` (context/db/delivery/resident/service/
transport/types) and `local_room_*` tools. REQ-070 is `VERIFIED`; only the
contacts/UI and any delivery hardening remain. The old “all-tree zero
`SuperRoom`/`RepoRoom`” note is superseded.

把“用户 ↔ 多个仓库主代理 ↔ 各自团队/子代理”做成 Room 原语，实验性、默认关闭。
设计见 [`document/super-agent-rooms.md`](./super-agent-rooms.md)。

**2026-11-06 状态（修正 11-05 的宿主判断）**：Room 原语在代码里还没有实现（全树无
`SuperRoom`/`RepoRoom` 标识），但**宿主已经存在**：`zeta serve` 从 2026-11-06 起随
`@linxiraos/zeta` 出货（`server/pages-host/` 回答 `/api/v1/*`，渲染器是 `web-app/`，
PR #233/#234）。11-05 裁决暂停的是 `@linxiraos/main` 这条**包线**，不是宿主；把它写成
"重启条件 = 装进 @linxiraos/main" 等于给一条已被裁决停掉的路径当门槛，条件永远不会触发。
真正的门槛见 `document/super-agent-rooms.md` §12：有效基线 `v18.16.0` + 四项实现前置。

- **Room 是基建**：独立事件日志、宿主分配 `seq`、`sentAt`、parallel/serial/mention
  三种调度；成员回复按宿主顺序落盘，Agent 不自行排序。
- **层级**：Super Room（跨仓库主代理）→ Repo Room（同仓库多主代理）→ Main Room
  （主代理+子代理）；消息不自动跨 Room 传播。DSH Team 是单仓库 Lead+teammates，
  不是“仓库所有主代理”。
- **Tracking 是锚**：每个仓库 tracking 本地权威；Room 只读摘要/引用；跨仓库决定
  走 proposal/ack，不能直接写对方 tracking/taste/memory。
- **Resident Agent**：普通 task worker 默认 keep-alive、7 分钟 park；Room 只收
  显式提升的 resident/main，宿主中转消息，不放开子代理全局 peer 规则。
- **GUI**：独立联系人/会话/聊天窗口，隐藏 session id；安卓配对 + 设备密钥 + 2FA；
  端口映射外包，Zeta 只提供 TLS/WSS 接口与鉴权。
- **验收**：两个仓库成员在 Room 内有序发言且上下文不互相泄漏；resident 可 park/revive；
  GUI 可从联系人进入 Room，不暴露底层 session。
- **发布载体**：`@linxiraos/main` 这个包名留给 main 面（2026-11-05 裁决）——zetawork
  暂挂后它停止自动发布，恢复时以「宿主」为语义重新实现 `bin`，不要在新包名下重开第二条线。

### P1 — Context learning modes: sliding windows / window batch（2026-11-03）

**2026-12-07 status:** implemented and verified (REQ-056; five
`window-learning` test suites). The design below is the contract, not a new
implementation task.

明确滑动窗口压缩与 memory/taste/tracking 的频率、成本、作用域，并设计可选的
窗口批处理。设计见 [`document/context-learning-modes.md`](./context-learning-modes.md)。

- **压缩**：不是 memory 触发器；默认 `asyncEnabled` 投机摘要，`keepRecentTokens=20000`；
  方法顺序 `remote → snapcompact → handoff → shake → soft`。
- **频率**：mnemopi 默认每 4 个用户轮次；hindsight 每 3 轮；taste 每个提示抽取、5 分钟合并；
  tracking 没有周期提醒，只有 phase 完成 nudge。
- **两套逻辑**：Agent 自维护（工具调用，无额外模型）vs 宿主后台（额外 memory/taste 模型）。
- **窗口批处理**：压缩提交后对丢弃区域做一次批量抽取，产出多条 memory/taste 候选；
  关闭 per-prompt 抽取；host 仍独占 confidence；作为可选 `extractionMode=window`。
- **验收**：`window` 模式只触发一次窗口抽取；不压缩的短会话有会话结束兜底；
  `mnemopi.llmMode=none` 时无额外模型调用。

### P2 — robzeta 启用与上游对齐（2026-11-03 调研）

`python/robzeta/` 已在 v18.15.0 合并中携带并适配 `zetacode`/`.zeta`，但没有
“生产已启用”的证据；本项是启用顺序与契约补齐，不是从零建设。设计见
[`document/agents/workflow/robzeta.md`](./agents/workflow/robzeta.md)。

- **前置**：先修 roadmap 已登记的 XDG/CLI 契约缺口，并在容器内跑通
  `robzeta triage` / `replay`；release sentinel 保持默认关闭。
- **issue 侧**：webhook → 持久队列 → 单 issue worktree → OMP RPC；分类后只对
  `bug`/`documentation` 复现并开 PR，`enhancement`/`proposal` 只评论，维护者
  授权才实现。
- **PR 侧**：一个 issue 一个 PR；PR 前跑格式化 + 类型检查 + 完整测试；PR body
  固定 `## Repro` / `## Cause` / `## Fix` / `## Verification`。
- **review 侧**：只读、只 `COMMENT`，P0-P3 排序，不 approve/merge。
- **release 侧**：上游 robzeta 的 sentinel **只修已 cut release 的失败 CI**，
  原子移动 main+tag；不改版本号、不选 major/minor。版本选择仍是
  `/release` 命令 / `release.ts` 的显式 major/minor/patch，由维护者或 agent
  看 commit 后决定。
- **Zeta 边界**：PAT 只放 sidecar；repo allowlist；自动评论/开 PR 需单独授权；
  不直接套 `release_retag` 绕过现有发布门禁；先做分类/评论，再做修复 PR，
  最后才考虑 release sentinel。
- **验收**：分类评论可回放；修复 PR 在干净 worktree 中跑完前门禁；sentinel
  只处理带发布前缀的 release commit，且不会新建 tag 或改版本。

### P1 — Context-file and prompt hot updates (agent-doc awareness)

**2026-12-07 status:** implemented in `session/context-reload.ts` with
`agent-session-context-file-reload.test.ts`; prompt rebuild and prompt-cache
invalidation remain the contract. No new watcher design is needed.

Today the session system prompt is a signature-driven snapshot
(`session-tools.ts`): active tool names, tool labels/descriptions, MCP
projection, and MCP instruction text form a signature, and the prompt is only
rebuilt when that signature changes (or on explicit `refreshBaseSystemPrompt`
calls: model/agent switch, memory ops, commands). The provider request tools
list is dynamic per turn, but **AGENTS.md and other context files change is
not watched**: editing them mid-session does not reach the model until some
other trigger rebuilds the prompt.

- **Acceptance**: context-file changes (AGENTS.md/CLAUDE.md/…, custom prompts)
  are detected and diffed against the rendered base prompt; when the rendered
  bytes change, rebuild and clear the provider prompt-cache key per the P0
  tracking contract (a changing prefix means the old cache no longer applies —
  never ship a stale prefix).
- Distinct from full config hot-reload (V2-style debounced watchers for
  commands/agents) — that stays a later item.

### P3 — Compaction fidelity (QA detail retention)

**2026-12-07 status:** implemented and verified (REQ-058; `compaction-service`
suite 8/8). The regression corpus remains useful, but this is not an open
design task.

Compacted summaries lose specifics that later turns need. Design distillation
with the tracking document as the durable store, so compaction never
singlesources context that must survive long sessions.

* ~~P2 — Mermaid/SVG chat rendering: remaining gaps~~ 已解决（1.2.0 / PR #114）：web-ui 现在把**闭合的** ```svg 围栏渲染为主题化内联 SVG（`SvgBlock.tsx`、DOMPurify SVG-profile 消毒、`svg-figure` 令牌别名），TUI 早已在 `tui.renderSvg` 下栅格化；提示词侧新增不可变 `chatSvgRendering`（serve/web-gateway 会话置真，CLI 保持关闭），模板分支原本就在。`render_mermaid` 工具不需要；将来真要 `render_svg` 工具，走 surface-scoped sink 契约。

* ~~P0 — Channel tool sink wiring regression~~ 已解决（1.1.9）：`sdk.ts` sinks 接线 + 顶层会话门控随 v18.1.10 同步落地。

* ~~P1 — pi-vcs restage race: apply-to-index silently no-ops for new files~~ 已解决：restage race 已修复，`issue-966-repro.test.ts` 隔离解除（文件内已无 skip，恢复为守卫）。

### P1 — Memory stability track (Windows OOM / render retention)

**2026-12-07 status:** the `memoryPressure` shed hook is implemented
(`task/memory-shed.ts`, REQ-063 `VERIFIED`); the profiling harness exists
(REQ-062). The remaining concrete item in this repo is `bun.lock` v1 → v2;
desktop-side memory visibility stays owner-held with `desktop/`.

Background: v18-era Windows crashes — the process commits 64–72 GB until the
system commit limit breaks, then whichever native thread allocates first
panics with os error 1455 and the process dies with no traceback
(`document/v18-gix-status-oom-triage.md` has the full evidence chain). The
gix status spike is fixed upstream (c901f632fa, shipped in 18.1.1; arrived via
the v18.1.10 sync, PR #8). What remains is Zeta-owned validation and
self-protection on the Bun 1.4 base (Rust rewrite: mimalloc-backed JSC,
`process.on("memoryPressure")` on Windows, smaller binaries). Local dev
machines are already on Bun 1.4 (done out-of-band); the remaining work is
repo-side:

1. **Lockfile**: regenerate `bun.lock` under Bun 1.4 (lockfileVersion 1 →
   2). The CI bun-version pin concern is resolved — CI derives its bun
   floor from `packageManager` (`bun@>=1.4` already set); no
   `bun-version` pin remains to bump.
2. **Memory profiling harness**: a bounded soak script (scripted long session:
   large tool outputs + resize sequences) sampling rss/heap plus Windows
   commit; A/B matrix — Bun 1.3-built vs 1.4-built binaries, 18.0.x vs 18.1.x
   baseline, PowerShell vs third-party terminals. Evidence before tuning.
3. **memoryPressure shed hook**: subscribe on Windows; on system memory
   pressure, shed render caches (transcript render retention, markdown cache)
   — degrade to a smaller UI instead of dying at 1455. Contract test: the
   shed fires, caches shrink, re-render restores full state.
4. **Transcript render memory bound**: port the upstream farm fix f6a646d305
   (bounded retained transcript render memory: weighted markdown cache
   entries by retained bytes, release finalized blocks after native scrollback
   commits) if the v18.1.x sync does not carry it — that fix is still unmerged
   upstream.
5. **CI memory guardrails**: (a) unit-level retained-bytes caps for
   transcript/markdown caches; (b) a bounded headless soak integration test
   (2–3 min, commit/RSS threshold — conservative for shared runners);
   (c) desktop memory smoke in the existing desktop jobs asserting aggregate
   multi-process footprint (upstream #9908 measured 6.89 GiB across 9
   processes); (d) a Windows status-path panic-catch contract test.
6. **Desktop memory visibility**: periodic per-process + aggregate memory
   sampling in `desktop/src/main.ts` boot/heartbeat logging.

The v18.1.10 sync has merged (PR #8) and rides the 1.1.9 release; everything
lands as Zeta overlay commits on that baseline, except item 1, which is
build-infra and can land independently.

### P0 — LSP memory discipline & multi-language server strategy

The agent LSP path (`lsp/client.ts`, `lsp/config.ts`) has idle eviction and
idle-file closing. The TermIDE `LspManager` manages servers per language and
workspace and handles crash notifications and restarts. The IDE integration
must pick its LSP owner and cover duplicate-server prevention, idle teardown
and resource limits before wider rollout.

User ruling (2026-10-15): **this must be optimised — it is a high-level roadmap
goal, not a nice-to-have.** Once the IDE/workbench is real, LSP servers are
mandatory, and "repos multiply × sessions multiply" makes the memory grow
**super-linearly — it will flatten the machine** (their words; the local Linux
distro repos + many subagents in parallel make it worse).

Triggering incident (2026-10-15, measured on this workstation): a single
`tsc.exe --lsp --stdio` (pid 31516) reached **11,756 MB**, spawned by this
repo's LSP broker (`omp.lsp.mux`, `lsp.lazy = true`, `lsp.shared = true`,
resident ~52 min), running **at the repo root** — the root `tsconfig.json` is a
solution file whose reference (`packages/tsconfig.workspace.json`) globs every
package. Broker stopped → memory released (free 16.2 GB / 31.4 GB); no
`tsc`/`--lsp` process remained. **Not** a build; the merge-branch worktree was
not involved.

Problem surface
1. One server per (repo × language) held by a shared broker: resident,
   unbounded, no heap cap, no idle eviction, no RSS ceiling.
2. Language breadth (TS/JS, Python, Rust, R, Java, C/C++, …); the node- and
   JVM-based servers (`tsc --lsp` / `typescript-language-server`, `jdtls`) are
   the heavy ones.
3. Many repos × many sessions × many subagents → per-process peak × process
   count → system-level OOM.

Directions (to be refined; not commitments)
1. **Prefer Rust-native servers** where they exist — measured/claimed to be far
   cheaper than node-based: `rust-analyzer` (Rust); `ty` (Astral: *"extremely
   fast Python type checker and language server, **written in Rust**"*) and
   `pyrefly` (Meta, Rust) for Python. Evaluate per language as we add support.
2. **TypeScript: move to the native TypeScript 7 (Go) server** —
   `microsoft/typescript-go`, preview on npm as `@typescript/native-preview`
   (`tsgo`), which ships its own `internal/lsp`; third-party editor plugins
   already use it instead of the node `typescript-language-server`. This is the
   most direct fix for the TS side; fold in the existing
   `toolchain-ts7-bun14x` findings.
3. **Broker-side discipline**: exactly one instance per (repo, language) with
   **configurable RSS ceiling + idle LRU eviction + restart on breach**.
   `lsp.shared` gives sharing without limits — that is the current state and it
   is not enough.
4. **Server configuration must expose extra args / environment** — today
   `cfg://lsp` has only `enabled / lazy / shared / diagnostics* / formatOnWrite`,
   i.e. **no way to set a heap cap** (e.g. `NODE_OPTIONS=--max-old-space-size=…`).
5. **Rust-side LSP host/client for zetawork**: `tower-lsp` /
   `tower-lsp-server` (Tower ecosystem) or `rust-analyzer/lsp-server`
   (lightweight sync) — no node in the workbench's host path.
6. **Graceful degradation**: when LSP is unavailable/disabled, workbench
   navigation must still work (grep/index), never a blank surface.

Acceptance directions: per-(repo, language) resident memory is configurable and
enforced; idle servers are released after N minutes; M repos × K sessions grows
sub-linearly; TS-side peak has a measured before/after when switching to tsgo.

Interim discipline (in force since 2026-10-15): this repo runs with
`lsp.enabled = false` for agent sessions; agents use `grep`/`read` instead of
`xd://lsp`, never run repo-wide `tsc`/`bun check`/builds, and stop any LSP
broker they started. Agents never write into the root checkout.

### P1 — Surface-scoped tool exposure contract

The channel-trio pattern is the canonical mechanism for surface-targeted
tools: sink presence on `CreateAgentSessionOptions` → `ToolSession` field →
`BUILTIN_TOOLS` factory returning `null` without the sink → `isToolAllowed`
double gate → fail-closed `execute()`. Availability is construction-time
wiring, not a runtime gate — only the serve coordinator
(`zeta-server.ts #ensureMainSession`) and bot sessions receive sinks;
`SessionRouter.open()` workspace sessions, temp web-opened sessions, and
subagents never do. Preserve that invariant in merges. Hardening remaining:

- `channels.enabled` is an opt-out (default true); settings copy must not
  imply the toggle grants capability.
- Bot sessions hold the full sink set including absolute-path `workspace_run`
  delegation (by design; revisit if the surface widens).
- Future surface-conditional prompt options must be immutable per session
  (see Mermaid/SVG above) or paired with an explicit
  `refreshBaseSystemPrompt` on every surface that can flip them.

### P2 — `/tracking start` copy (memory boundary)

The hard constraint has shipped: `packages/coding-agent/src/prompts/tools/tracking.md`
now carries the **Memory boundary** clause (tracking = process state; learned
facts belong to `retain`/`recall`/`memory_edit`; the two stores stay disjoint).
What remains is the slash-command copy — `packages/coding-agent/src/slash-commands/builtin-zeta.ts:302`
still says only `用 /tracking start 开始维护项目追踪文档`, without naming the memory
boundary or the `tracking.enabled` gate.

### P2 — Stats read-only tracking snapshot (cross-package)

`packages/stats` gets a read-only `/api/tracking` snapshot (status.json /
INDEX.md / actions.jsonl / sessions/*.md under `<project>/.zeta/tracking/`),
with a self-contained `TrackingSnapshot` type — stats must not import
coding-agent types. `getProjectTrackingDir` is already exported from
`packages/utils`; the stats-side endpoint + type remain. (Web UI already has a
TrackingPanel wired to the gateway; this is the stats-dashboard-side panel.)

### P3 — Vim input mode extension

`pi-vimmode` (github.com/pekochan069/pi-vimmode, npm `pi-vimmode`, install via
`pi install npm:pi-vimmode`) provides vim keybindings for the prompt input box
only (not file editing). Peer deps pin upstream `@earendil-works/pi-*@^0.77.0`;
Zeta integration requires a coordinate migration to `@linxiraos/*` (or legacy
shim). Deferred until the P0/P1 queue clears; other removed upstream features
(ssh/Bing/calc/recipe) have no ready-made extension repos — build in-house if
wanted.

### P3 — Removed-feature backlog (build in-house if wanted)

Other upstream-removed capabilities with no ready-made extension repo. Track as
low-priority; build in-house on demand: calc / recipe tools, code_search, python
tool, `/background`, `/shake` summary, oracle/plan subagents, `notebook.enabled`,
git context, shimmer, `plan://`, `jobs://`. Each needs its own scoping pass
before work starts.

### P1 — Mobile remote control (phone-first web access)

**2026-11-05 状态校正**：下文 "shipped foundation / this wave" 的 Web 侧产物都在**冻结的
`web-ui/`** 里（`web-ui/public/` 的 manifest + service worker、`web-ui/lib/lazy-media.ts`）；
新的渲染器 `web-app/` 的 `web-app/public/` 目前只有 `brands/`、`favicon.ico`、`icon.png`，**没有 manifest/offline shell**。
所以"手机优先的 Web UI"这一半要随渲染器迁移重做，服务端那一半（token/TLS/远程绑定）继续有效。

Phone control of the desktop agent over the user's own network path. **No
embedded tunneling**: users bring their own port mapping, server, or frp; Zeta's
job is to make the served endpoint safe to expose and the UI phone-first.

Shipped foundation: non-loopback bind with the `remote.token` gate
(`authorizedForAccess` — Bearer / `X-Zeta-Token` on every `/api/*`, CSRF origin
guard), token rows in SettingsPanel, and `docs/remote-workspaces.md`; IM
channels (WeChat/Feishu/Telegram — see Shipped); full conversation
reconstruction over REST + SSE (`/api/sessions/:id/context`,
`/api/agent/:id/events`), including thinking blocks and inline media.

Shipped (this wave):

1. **Exposure hardening** — `--host` on `zetacode serve` (flag → `remote.host`
   → `ZETA_SERVE_HOSTNAME` → loopback); built-in TLS listener
   (`--tls-cert`/`--tls-key`, `remote.tls`, env) with a non-loopback plaintext
   bind refused unless `--allow-plain-http`; pairing QR in Settings → Web →
   Remote Access (`URL#zeta-token=…`, rendered by the dependency-free QR
   encoder); token rotation/revocation with persisted SHA-256 revocations and a
   per-peer failure limiter (10 failures / 60 s → 429) on the gate, which now
   answers 401 for a bad/revoked token. Reverse-proxy recipes (Caddy, nginx) in
   `docs/remote-workspaces.md`.
2. **Lazy media for mobile** — `GET /api/blobs/:hash` wired into the web UI:
   `MediaImage` fetches deferred images on viewport proximity through the
   authenticated fetch path and renders an object URL (an `<img src>` cannot
   carry `X-Zeta-Token` on a remote origin), with an LRU object-URL cache.
3. **Mobile web-ui** — manifest + icon set + service worker (offline shell,
   `/api/*` never cached), registered only in a production secure context;
   voice input rides the native IME (zero work).

Deferred:

4. **Android shell (later)**: a thin WebView wrapper of the same web-ui build
   pointing at a user-configured URL only — no business logic, no tunneling,
   and no new workflow file (checks live in the root `ci.yml`).
5. **Transport**: SSE stays the preserved contract; no WebSocket rewrite for
   mobile.

### P3 — IM channel wave 2 (post first-wave)

Discord, Slack, Matrix, Signal, SMS/Twilio, LINE, Teams, IRC, Mattermost —
each is an adapter over the same minimal channel interface; add on demand,
reference `temp/openclaw-ref` (checked out for this survey) for wire
protocols and auth flows.

Slack is scheduled into the 1.6.0 batch with two distinct bindings: the
traditional Socket Mode + Web API channel adapter (`slack` platform) and an
agent-assisted Slack hosted-MCP configuration (`https://mcp.slack.com/mcp`,
OAuth user token; tool surface, not an inbound listener). Public contract is
recorded in ADR-0182 / REQ-265; the remaining platforms stay post-first-wave.

### P1 — Agent relay: handoff into a new conversation (2026-12-09)

`/relay [focus]` 已作为 bundled 自定义命令落地（`src/extensibility/custom-commands/bundled/relay`）：
路径由命令计算为 `<cwd>/.zeta/relay/<timestamp>.md`，模板十段（用户原话 / 目标 /
已完成 / 当前状态 / 待办 / 关键文件 ≤10 / 决策 / 约束 / 续接上下文 / 丢弃项）。后续：

1. 普通会话 = 文档 + `/new`；团队模式 = 文档 + `/clear`（`resetSessionContext` 原地
   重置，保留 session id，team / worker / room / tracking / board 全部存活）。团队下
   禁止 `/new`：新 session id 会让 `ownerScope`（`vibe/runtime.ts:442-453`）失配，
   worker 全部孤立。
2. 主代理崩溃兜底：`team attach <teamId>` 收养 worker，需要把 team 身份从
   `parentSessionId` 改为 owner 稳定（仓库 + teamId）；未落地前只能冷重启（kill all +
   worker brief 重建）。
3. 子代理不 relay：`cancel_subagent` + 新 worker + 文本交接，同角色、同文件所有权。

### P1 — `/strategy` profiles for user model and taste (2026-12-09)

在现有 prompt-only 模式（`session/strategy-mode.ts`）上新增 `user` / `taste` / `learn`
三个 profile。文件落 `~/.zeta/profile/`：`persona.md`、`human.md`、`boundaries.md`、
`people/*.md`、`observations.md`、`taste.md`。规则：只记观察与用户原话并带来源
（`[YYYY-MM-DD] 内容 <!-- src: ... -->`），人物卡只允许身份/属性/关系/指示四类，禁止
行为模式推断；启用前检查 memory 后端与写入位置，缺项用 `ask` 请用户批准，只写会话
override。`learn` 走三段式：扫描旧宿主 → 候选画像 → 用户勾选 → 幂等写入。

### P1 — IM binding: three shapes over one router (2026-12-09)

现状已支持：workspace 绑定、Team room 绑定（recipient = main / 直接一级子代理 / room
本身）、Team 关闭时明确报错（`channels/session-router.ts:166-215`）。飞书与 Discord 先做
成完整参考适配面，其余渠道按同一接口质检。三种绑定：

1. Team room：外部消息进房间，只有目标 agent 处理；适合“所有人都知道、只有负责人接”。
2. 主代理：收到消息后回复并自行派发子任务。
3. 专职对外一级 worker：多群聊或消息过密时，由它汇总后再交给主代理，避免主代理频繁
   压缩导致对任务与 worker 的掌控下降。

每个入站都带 platform / instance / chatId / threadId / sender / chatName 与路由
sessionId；出站由 `im_control` 按渠道回发，因此 Vibe 与 Team 可由来源区分。

### P1 — 1.5.27/1.5.28: shipped correctness batches（2026-12-14）

前置：1.5.24 / 1.5.25 / 1.5.26 已发布（见「Version and release gate」）。
**1.5.27**（`v1.5.27`）包含本节 correctness batch；**1.5.28**（`v1.5.28`）是
bash 控制台/backend 平滑 handoff 的热修。下列条目记录已交付行为，不再表示
工作区未提交状态。完整登记见
`../.zeta/tracking/plans/december-2026-workstream.md` 的「主线变更日志」。

- **Snapcompact 5% glyph budget + source-preserving frame fit** — released。
  5% `?` 预算，archive source 保留原字符；174 focused tests 通过，两个包 type check clean。
  关联 REQ-211；按 OMP 19.4.0 #21004/#20999 手写实现。
- **Stats 端口冲突修复** — released。端口 `43147`；移除 OMP reclaim；
  测试 3+1+2+13 通过；type checks clean。
- **安全批次** — released。禁用后重启恢复 secret placeholder；auto-repair
  并发保存 guard；journal 不落文件正文；测试为部分验证。
- **Shell 焦点 / 可见控制台修复** — released。`bash.clientTerminal` 默认
  `false`；TUI 与 Windows 永不走 client-terminal；通知只报告、不抢焦点；跨平台隐藏
  console guard；因 no-shell 规则未跑全量测试。
- **Product legibility docs** — released（仅文档；路径在提交时补登）。
- **Terminal / TSP 验收（2026-12-11，investigation-complete）** — 本地 MyGo build 与
  hidden WebView smoke 通过；zetacode 1.5.23 的 TSP hello/surface 在 Git Bash 下工作。
  更正：Nushell 已安装（`nu 0.116.1`），验收 harness 的 pwsh 是 `term:localshellpath`
  显式传入，不是默认 shell；pwsh 显式路径确实丢失 native guest 输出。Nu 默认路径尚未
  复测；OMP 18.0.3 不是 TSP guest；闭源 Tern 不可用。
- **TSP shell 独立性（REQ-222 / ADR-0130）** — local direct-spawn released：
  Agent/TSP block 直接 spawn guest，不经过 `<shell> -c`；重建 wavesrv 后 Nu 与
  PowerShell 7 均通过 hello/surface/input（`tspFrames=true`）；Git Bash 已验证。
  fish/zsh、WSL/SSH、npm `.cmd` launcher 仍未覆盖。Nushell 只是 Linxira 发行版默认，
  不是 TSP 协议依赖。标准判例见 `document/tsp-acceptance.md` S1–S6。
- **Backend 独立端点 / 多版本 / 空闲交接** — released：`--backend-own`
  使用独立实例目录、动态 loopback 端口与 per-pid registry；IM/MCP/browser relay 关闭；
  旧版本 idle 时 handoff，busy 时 side-by-side；`backend status/handoff/restart --force`
  与审计。26 个聚焦测试通过，typecheck clean。
- **Update / npm 韧性** — planned，未实现：更新时已加载进程的 dist/sidecar 生命周期
  与安装原子性仍需收口。
- **1.5.28 热修** — `v1.5.28` 已发布：backend/attach 的 PTY 能力改为显式
  `supportsCustomView`；backend handoff 可 drain 当前 turn/dialog/queue/subagent，
  超时恢复接收并保留旧 host。TSP fish/zsh/WSL/SSH/npm launcher 覆盖与 TSP-sdk
  fetch 仍是后续验收，不阻塞本热修。

### P1 — 1.5.29 hosted-session correctness (released, 2026-12-14)

1.5.29 is a correctness patch, not a feature batch. Released content:

- Attached TUI exit prints `zetacode --attach-session <backend-session>`; standalone
  exit prints `zeta --resume <journal-id>`. The old replica id is never advertised.
- A new TUI probes older default hosts after startup; a host that is idle is
  migrated on its existing ports, while a busy host is left alone and retried.
- When an attach client sees a new serving identity (pid/version/startedAt), it
  resets the event cursor and rebuilds the replica with a full repaint.
- Backend children strip OMP `BUN_OPTIONS`/`NODE_OPTIONS` preloads; hosted shells
  share the backend's hidden console instead of creating a ConPTY per command.
- Incomplete TODOs keep reminding across text-only stops up to
  `todo.remindersMax`; explicit pause/real user questions still stop.

Release gates: Linux-first packaged TUI update -> idle handoff -> attach repaint;
busy handoff fallback without killing work; Windows visual smoke second; Rust
native CI green. The OMP post-19.4.5 manual-intake queue is separate and must not
be folded into this patch (`document/upstream-manual-implementations.md`).

### P1 — 1.5.30 identity and Team Git batch (candidate, 2026-12-14)

1.5.30 is the next patch. Content:

- Canonical conversation identity across compaction/contested-file segments;
  historical segment ids remain aliases for resume/attach (ADR-0142).
- Team Git rows show branch and compact staged/unstaged/untracked state; bases
  stay read-only and worktrees stay actionable.
- Windows hosted embedded-shell console guard carried from the post-1.5.29 fix.
- TSP-sdk upstream baseline synced to `62e3b48` while preserving the Zeta fork's
  `zeta-input`, ConPTY framing, chunk reassembly, package paths and window/range
  semantics; plugins remain removed.

### P2 — 2.0: cross-agent collaboration with Zeta as the orchestrator (moved from 1.6.0 by ADR-0162, 2026-12-18)

> **Scope resolved — 2026-12-18 (ADR-0162):** 1.6.0 ships the MyGo native-frontend
> line plus Zeta feature hardening from the rebuilt clean `main` (ADR-0161).
> Cross-agent collaboration below is a 2.0 candidate and must not enter 1.6.0;
> the clean-branch cutover is a pre-1.6.0 release gate.

调研结论（ORCA / Antumi / PiBot 三个宿主）：ACP 是事实上标准；完成权必须归程序；并发与幂等靠存储。

首批接入（一个 ACP client + 一张 descriptor 表 + 一个 CLI 包装）：

- `zetacode acp`（自有，参考实现）、Claude Code、Gemini CLI、OpenCode 走 ACP；
- Codex 走 `codex exec` CLI 包装；
- OMP、Pi、DeepSeek Harness 按同一 descriptor 接入（ACP 优先，CLI 兜底）。

分层不变：**Vibe 是运行时，Team 是治理层**，不新增第三个模式。

- 协作方抽象：`CollaboratorDescriptor`（身份/能力/权限/默认模型）+ transport（ACP client / stdio / CLI）。（2026-12-11 现状：`modes/acp/acp-client-bridge.ts` 是 host 会话的 `ClientBridge`，不是协作方 transport；descriptor 层尚未开始。）
- 派发状态机：`worker_done(outcome, task, dispatch)` 作为唯一完成凭据；`trigger_key` 幂等；每个协作者同时一个 running；重启把 running 标中断、重建 queued。
- 程序验收：步骤带 owner / dependsOn / deliverables / acceptance，落在 `.zeta/tracking`，board 只做展示。
- 权限：ACP `session/request_permission` 映射到现有审批与审计；外部 agent 只用自己的凭据，绝不传我们的 key；外部 agent 永远拿不到派发工具。
- 层级：默认一级平级（主代理直接派发）；需要时由 Zeta worker 当组长带二级，深度 ≤2，外部 agent 不能再往下带人。
- 群聊：复用 room 与现有 recipient 策略（main / 直接一级子代理 / room）；`im_control` 的来源标注继续区分入口。

同批次的既有缺口（2026-12-11 更新：前三项已随 1.5.25 落地）：`/relay` builtin 与硬拒绝、`team attach`（owner 稳定，ADR-0123）、`/strategy` 的 user/taste/learn 已完成；飞书 + Discord 三形态 IM 待质检。

明确不做：群聊圆桌、跨机器 peer、DAG 可视化编辑、第三方 agent 携带技能。

### 1.6.0 gates and 2.0 candidate additions（ADR-0162，2026-12-18）

> Scope conflict is closed by ADR-0162. 1.6.0 keeps the TUI connected-vs-standalone
> acceptance gate and the existing TSP acceptance matrix; the remaining Team/TSP
> additions below are 2.0 candidates unless separately scheduled for 1.6.0.

- **LEADER room** — planned，设计进行中：单窗口容纳 3–5 个 Team-mode 主代理；@mention
  只路由被点名者；无 @ 时 fan-out 给全部成员；不创建 IM 绑定；room 不是层级。
- **TODO HUD owner/archival** — planned：主 todo 带 owner 标签并可归档；subagent todo
  按 run 限定；完成时清理。Composer 的 TODO 已确认是 `viewSession` projection，
  不是 dual-store 回归。
- **Vibe/Team registry/lease/dead recovery** — investigation complete，implementation
  paused：dead recovery、role similarity、assignment lease、mode transition。
- **TSP topology / ring view** — planned：在 Terminal/TSP 面展示 agent/tool 拓扑或
  ring 视图；只用开放 SDK wire；TSP-quality 候选，1.6.0 scope 未定。
- **TUI connected vs standalone parity** — 1.6.0 主项：同一语义场景分别在
  standalone 与 backend-attached（`--backend` / `--backend-own` / `serve`）下录制
  semantic tree、状态转换与关键动画，覆盖启动、resume/delete、TODO owner/archive、
  sidebar/subagents、tool cards、pickers、queue/steering、status/animation、reconnect/
  handoff、empty/error、attachments。像素不要求相同，节点语义与流程必须相同。
  由 `document/capability-inventory.md` 的 C12 跟踪；未补齐前 release strict 不允许
  把 partial 当通过。
- **Subagent preset / catalog** — deferred：在 ADR-0128 的 role catalog 上提供项目/模块
  角色与 `agents init --preset`；先落地 schema v2、scope/lease 和迁移，不在当前批次内。
- **Remote BOT / Team resume** — deferred：Remote Host 拥有 session 后，resume 按 Host
  分组并显示 live/connecting/offline；设计见 `document/remote-host-design.md`，实现随
  Remote Host 一起做。
- **TSP shell / launcher matrix** — deferred：fish/zsh/WSL/SSH/npm `.cmd` 在完整
  Linux/Windows Zeta Terminal 主机上逐项记录；当前只有 Git Bash、Nu、pwsh 证据，
  不把缺主机当成通过。
- **Orca external integration** — deferred by owner：CLI 识别、右侧 session provider、
  upstream TUI/BOT/ACP PR 与合同测试都需要 owner 批准上游写操作；不在当前 release 内。
- **Remote Host / SSH-owned sessions** — planned（`document/remote-host-design.md`）：
  Host registry + `hostId` 进入 agent/session/room；远程 SSH 上运行 `zetacode serve`，
  session、工具、模型调用、内存和 IM/MCP 均归远程 Host；本地只保留有界 UI 缓存；
  resume 按 Host 分组并显示 live/connecting/offline；跨 Host room 只走 peer mail。
  Orca 研究结论：Host 是所有权边界，不增加 organization/team 树。

## Deferred Queue(未开发的后期规划;开发启动时移入执行计划)

- **Orca 外部集成（2026-12-12 暂停；owner 决定不阻塞当前 release）**：
  只记录为外部方向，不提交 issue/PR、不把 Orca 的识别或历史索引当作 Zeta 验收；
  恢复需要 owner 明确批准目标仓库、文本与上游 PR 范围。相关设计与研究见
  `document/remote-host-design.md` 和 ADR-0132。
- **活动 TODO 的边界（2026-12-12 owner 裁定）**：
  暂停、外部阻塞和 1.6.0 方向只放 roadmap/ADR/requirements，不留在 TODO；
  见 ADR-0132。TODO 只服务当前可执行批次。
- **TSP-sdk 上游同步（2026-12-11 暂停）**：
  上游 `7469fc9`，fork point `9a8766b`；must-sync 为 0，只有 optional inline。
  上游 feature sync 已暂停；fetch 被 EPERM repo lock 阻塞，故未完成。恢复条件：
  仓库锁解除且能读取上游；恢复前不计入 1.5.27/1.6.0。

- **团队智能的元数据与行级溯源（2026-12-10 调查完成；决定搁置，不在 12 月范围）**：
  这一层是明年“团队智能”的基础设施，不是 12 月可随手加的功能。已完成的调查结论：
  - **标准面**：任务协作看 **A2A（Agent2Agent，Linux Foundation）**；工具看 MCP；编辑器
    看 ACP（已接）；追踪以 **OpenTelemetry + GenAI semantic conventions** 为底座，跨进程用
    **W3C Trace Context/Baggage** 传 run/task/agent；溯源模型用 **W3C PROV**；证明用
    **in-toto/SLSA/DSSE + Sigstore**；身份用 **SPIFFE/SPIRE** 与 **OAuth Token Exchange
    (RFC 8693)**；事件用 **CloudEvents**；文件所有权用 **CODEOWNERS**。
  - **行业面**：Multica 证明“agent 作为团队成员 + issue/run/权限/成本归因”是产品形态；
    Anthropic 的 subagent/agent teams 与 OpenAI 的 trace/span/turn 证明运行级可观测是
    共识；Microsoft Entra Agent ID 把 agent 身份交给 IdP。**行级归属没有行业标准**，必须
    由我们自己的 provenance 服务补。
  - **建议架构（未实现）**：独立 `work.db` 的 Run Ledger（task/run/edit/check）＋编辑事件
    （file/line range/hunk hash）＋旁路载体（commit trailer、`refs/notes/zeta`、
    `zeta/provenance` 孤儿分支、CI Checks/PR 注解）＋外部 provenance 服务；Git 不扩展对象，
    author 只放 agent 身份，committer 放整合者/用户。
  - **为什么不在 12 月做**：横跨 Git/GitHub/Gitea/CI/身份/存储/隐私，且会改动 task/vibe/team
    的派发与 tracking 的职责边界；当前 tracking/todo 不应承担执行账本。需要与 1.6.0 跨 agent
    协作一起设计，避免两套真源。
  - **重启触发条件**：团队智能工作流正式立项；多 person × 多 agent 的权限/归属需求出现；
    1.6.0 外部 agent 协作落地；审计/合规要求逐行或逐 run 证明；评审需要在 PR 行上看到
    agent/run 归属。
  - **明确不做（搁置期内）**：不向 Git commit 对象加自定义字段；不把 agent/run 元数据塞进
    author；不做逐行 trailer；不选单一 observability 厂商；不把 provenance 写进 tracking/todo。


- **Terminal：Wave Apache-2.0 fork（2026-11-23 导入，ADR-0097 / REQ-149）**：
  `terminal/` 已导入 Wave `0.14.5` 快照（上游 `9f1c967`），保留 `LICENSE`/`NOTICE`。
  资源/名称/logo、zh-CN 文案和独立 lockfile/CI/构建/tag 已落地：
  `.github/workflows/terminal-ci.yml`、`terminal-release.yml`、`zeta-terminal-v*`。
  当前主线不再是“是否进入发布链”，而是 **MyGo 原生前端迁移 P0–P6**（见
  “Current execution plan”）；仍不向 Wave 上游提交 Zeta 专属 issue/PR。组件 tag
  拆分见 ADR-0098。

- **Attach 会话生命周期命令仍在 replica 上执行（2026-10-22 登记）**：附着 TUI 的控制面
  已走 RPC WebSocket（prompt/steer/follow-up/abort、对话框、plan_approve、模型/思考/
  plan-goal-vibe 镜像），但 `/new`、`/resume`、`/tree`、`/compact`、`/reload` 仍作用于
  本地 replica。协议侧命令已存在（`new_session`、`open_session`、`switch_session`、
  `get_entries`、`get_tree`、`compact`、`reload`），缺的是 TUI 选择器/确认流程与
  `compact` 模式（soft/remote/snapcompact）到协议参数的映射，以及切换后 replica 重建。
  未做前 `docs/cli-reference.md` 明确标注这些命令须在宿主进程执行。

- **本轮审计遗留（2026-10-20，均已定位、均未做）**：
  - **WeChat 登录状态机有四处实现**：`packages/coding-agent/src/channels/wechat-login.ts`（CLI）、
    `main/crates/zetawork-gui/src/channels.rs`（GUI 轮询）、`src/server/web-gateway/` 的渠道
    路由与 web-ui 面板各判一次 stage，词汇一致但迁移规则各写一遍。收口需要一处"归一化 +
    迁移"实现，前端只消费结果；属于重构，不改行为。
  - **`@status` 只做投影、不做校验**：`@status` 汇总的层信息来自 `Settings.sessionForCwd`，
    但用户层/项目层的**写入**仍只落一层（见下文「记忆设置的写入层级」），面板没有层级选择器；
    两侧要一起改才有意义。
  - **`@workspace use` 的 mode 校验**：`switchToWorkspace` 只校验 `resolveDir(alias)`，
    不区分 `sessionMappings.mode`；在 mixed 配置下，一个无会话映射的工作区别名会静默切到
    direct 模式而不是报错。需要一条明确的产品口径（报错 / 落到 relay）再动。
  - **IM 与 CLI 的会话命令词汇不一致**：IM 侧是 `!session use <id|n>`
    （`src/channels/workspace-router.ts:612`），CLI 侧 `/session` 只有
    `info`/`delete`/`pin` 等子命令，没有 `use`；两套命令面各记一套动词，是否统一属
    命令面复核，未定。
- **记忆设置的写入层级（2026-10-20 定现状，仅登记）**:设置面板与 `/settings` 写
  `memory.backend` 时只落用户层（`~/.zeta/agent/settings.json` 或 `config.yml`），
  面板没有"用户层 / 项目层"选择器。项目层目前的操作路径是直接编辑
  `<repo>/.zeta/settings.json`（`{"memory":{"backend":"mnemopi"}}`，见
  `docs/memory.md#project-scoped-memory`）。默认工作区不受此限：`zeta serve` 首次启动
  直接把 `memory.backend: mnemopi` 写进 `~/.zeta/workspace/.zeta/settings.json`，用户层
  仍保持 `off`。要在面板里补项目层写入，需要把 `config/settings.ts` 的项目保存路径从
  仅 `modelRoles` 泛化到任意键（含删除 tombstone 与 watcher 语义），不是界面层的小改。

- **桌宠（pet）——旁路产品，接口面只此一份（2026-10-21 裁定）**：桌宠不随
  Zeta 版本线发布，版本独立（`@linxiraos/pet`），我们**只对外暴露接口**、不内嵌实现。
  契约见 `document/pet-interface.md`：状态文件 + 命令通道，配置归属**默认工作区**，
  移动默认自主、工作区可按需下发目标点。素材生产走「文生图角色表 → 图生视频 →
  抠像/抽帧 → 图集」，可复用 `dsh-pet`（MIT）的提示词配方与 `simiao-dsh-pet`（MIT，
  仅脚本与文档）的批量驱动方案；两者生成的**素材不在 MIT 范围**，不可入库。
  Deferred：素材批量生成器与运行时本体要单独立项。

- **`document/agent-team-plugin.md` 悬空引用（2026-10-20 取证）**:`document/plugin-system.md:213`
  把「agent-team 完整开发规格（编排器 / `team_*` 工具 / 人设群聊 / Web pages）」指向
  `document/agent-team-plugin.md`，但该文件**不存在**（`ls document/agent-team-plugin.md`
  → No such file or directory）。补写规格或把链接改指到现有文档，二者择一，未定；
  在补齐前该链接保持悬空。

- **任务面板插件（2026-10-18/19 用户定方向；设计已成文，实现未开始）**：
  设计规格是 `document/task-panel-design.md`（决策完整：单 `task` 工具带 `op`、per-repo
  `<project>/.zeta/tasks/<id>.md`、工作区绑定文件、失效规则、与用户看板分层、sticky disable、
  23 条验收场景；见文首 Shipped 的 "Multi-repo task panel design" 行）。**代码尚未开始**：
  全树没有 `.zeta/tasks` 的读写实现。
  一个**对 agent 可见、以工具暴露**的任务面板，**多仓库**——一个面板可以绑定多个
  repo，同一份任务视图跨仓库聚合；面板本体作为可打包插件实现（当前无官方插件体系；
  内置插件目录只有 `plugins/examples/example-panel`），若随产品分发则按
  `"distribution": "bundled"` 走内置 catalog 并保持默认禁用/显式启用。
  - 与「用户看板」（见文首 Shipped 表）的关系：board 是**用户的**长期层，agent todo 是**会话**层；
    任务面板是**跨仓库的编排层**，三者不合并成一套数据结构。
  - 未定项（动手前必须定）：①「工具暴露」的确切形态——`task_*` 工具集合（list/create/
    update/assign）还是单一 `task` 工具带 action；②多仓库绑定存在哪（项目注册表
    `projects.json` 还是面板自己的 `tasks.yml`），以及 repo 移动/改名后的失效语义；
    ③面板数据的真源（文件在 `.zeta/tasks/`，可 diff 可手改，与 board 同口径）；
    ④`disable` 语义——用户显式关掉后，GUI 自动激活是否还成立（默认：**用户显式
    关闭即不复活**）。
- **OpenDesigner 官方兼容(2026-10-15 用户登记,2026-11-04 首版落地)**:
  用户考虑把
  [`nexu-io/open-design`](https://github.com/nexu-io/open-design)(中文说明见其
  `docs/i18n/README.zh-CN.md`)**接进 Zeta 的设计能力**,目标是**后期加入
  OpenDesigner 的官方兼容**,用来提升设计能力。
  - **已落地（TUI-first，非 zetawork）**:工作区级 `.zeta/design.yml` 开关 +
    `/design` 命令 + 单个 `design` 工具。工具内部走 OpenDesign MCP（项目/文件/
    artifact/brief/run）和 `od` CLI（media/export/brand/design-systems/figma 等），
    **不把 22 个 MCP 工具注册给会话**；默认关闭，不写全局，其他仓库零开销。
    `/design status` 分别检测 CLI、daemon、MCP。
  - **集成面已裁定（2026-11-06 用户裁决）：只做 MCP + CLI，不做 UI 集成**。已落地的形态
    就是终态：`/design` 命令 + 单个 `design` 工具，内部走 OpenDesign MCP 与 `od` CLI。
    **不做**：Web UI / Work Studio 面板、zetawork 原生设置页（Rust UI 已作废）、
    OpenDesign 自身 React UI 内嵌。理由：桥接的价值在模型能调设计能力，不在于再画一遍
    别人的界面；UI 集成会把我们的渲染器绑到第三方的面板模型上。
  - 旧记录（已作废，保留供对照）:zetawork 原生设置页、Web UI 集成、OpenDesign 自身 React UI 内嵌。
    该行的"重启条件 = zetawork 恢复或 `web-app/` 接设计面"随 2026-11-06 裁决一并作废：
    UI 集成不再是待办，也不再是重启条件。
  - **许可与分发边界**:它是独立上游 Apache-2.0，但捆绑的 design system/plugin/
    资产须单独核 provenance，**不得把 copyleft 链进我们的 MIT 发布面**；首版只调用
    外部 CLI/MCP，不分发其资产。
  - 文档:`docs/design.md`、`docs/tools/design.md`、`docs/settings.md`。

- **robzeta 容器 CLI 契约残留(2026-10-14)**:本轮已修「镜像只装了一个 CLI 垫片,
  而 robzeta 按名 spawn 另一个名字」这一断层——`Dockerfile`(pi-base 段)的垫片
  `/usr/local/bin/zeta` 更名 `zetacode`(`ENTRYPOINT` 同步),robzeta 三处取值
  (`src/config.py:101` 默认、`docker-compose.yml:81`、`.env.example:186`)对齐
  `zetacode`,`python/robzeta/AGENTS.md`/`README.md` 的幽灵 `/usr/local/bin/omp`
  垫片叙述与 `omp --mode rpc` 调用叙述一并改写;机器守卫
  `scripts/check-robzeta-cli-contract.ts`(CI `check` job + 本地 `local-ci.yml`
  `check` job)从 Dockerfile 垫片名与 robzeta 取值两侧推导,任一侧漂移即红。
  **仍排队(逐项已取证,勿与上条混谈)**:
  - ①**沙箱 XDG 目录名**:`python/robzeta/src/sandbox.py:541-549,584-588` 预建
    `$XDG_*_HOME/omp`,而产品只认 `$XDG_*_HOME/zeta`——`packages/utils/src/dirs.ts`
    (`APP_NAME="zeta"` @:24)以 `fs.existsSync($XDG_*_HOME/zeta)`(:383、:403)为
    XDG 生效条件,故今日容器内 XDG 重定向**从未生效**,产品状态根回落 `~/.zeta`
    (=`/srv/agent-home/.zeta`,root:root 0755,见 `entrypoint.sh:68-69`)。改名即把
    产品 data/state/cache 切到各工作区 XDG 树,并使 `entrypoint.sh:77-84` 与
    `worker.py:199-221` 那套 group `omp` 共享 `~/.zeta/run` 方案失效——**必须先有
    容器内验证**(本机无 docker daemon),故本轮只出结论不动手。
  - ②`PI_ROOT`/`OMP_*` 环境变量族改名:AGENTS.md 品牌表 2026-10-10 裁决暂缓,
    robzeta 的 `ROBZETA_OMP_COMMAND` 属同族,本轮只改取值不改名。
  - ③镜像 tag/stage 名:`package.json:138,139,147` 的 `PI_IMAGE` 默认
    `oh-my-pi/pi:dev` 与 `Dockerfile.robzeta:19`/`docker-compose.yml:23` 的
    `zeta/pi:dev` 不同名(compose 显式传参掩盖),`pi-base`/`pi-runtime` 段名同属
    镜像命名面——不在本轮范围。
  - ④容器内 unix 组 `omp`(`entrypoint.sh:25-38`、`worker.py:674` `extra_groups`):
    跨槽位权限模型的一部分,刻意保留。
  - ⑤Python SDK 默认命令名:`sdk/python/zeta-rpc/src/zeta_rpc/client.py:458`
    `executable: str = "omp"`(手写 transport 默认值,robzeta 恒显式传参故不影响
    容器);`scripts/rate-edit-tool.py:949-956` `shutil.which("omp")` 与报错文案
    「`zetacode`」自相矛盾。二者同一类「默认值指向不存在的命令」,待独立批次。
  - ⑥robzeta 工作区内部目录名 `.omp-xdg`/`.omp-tmp`/`.omp-session*`
    (`sandbox.py:17`、`test_sandbox.py` 多处):纯 robzeta 自用 scratch,非产品配置
    面,改名无契约收益、改动面大,不排期。
  - ⑦`python/robzeta/` 散文仍通篇以 "omp" 称呼产品(如 `README.md:50,58,226`):
    品牌扫描 `SKIP_PREFIXES` 有意跳过 `python/`,随 ②的 env 迁移一并处理。

- **tracking 面板读取上限（v18.8.8 专项的唯一残留，2026-10-20 复核）**：`sessions/`/`summaries/`/`plans/`
  的 markdown 仍无条数/字节上限且整篇读入（`readMarkdownDir`，
  `packages/coding-agent/src/server/web-gateway/tracking.ts:127-148`），面板一次拉全量。
  同批的「租约锁 / actions 轮转 / summaries 子页 / `updatedAt` 内容派生」四项已实现，
  版本线文档漂移已收尾。

- **pi v1.0.0 语义移植评估(2026-10-02 四子代理调查,结论入账)**:对比
  基线=上游树上 pi 重写点(5d826095780≈v0.30.x,2026-01-01)→pi v1.0.0,我方
  基线 977ec83(2026-07-31)距其 1389 提交。裁决:**durable 子系统暂缓**——
  OMP 作者有主动引入意愿,等上游带进来再随 release 合并吸收,不自建。（②
  cacheWarming 三档已落:`providers.cacheWarming`,默认 `idle`。）仍排队:
  ①codemode/tool_search 官方内置扩展激活(defaultTools 设置页组,默认关)
  ③TUI/UX 开关包(默认关清单逐项裁断)④provider stream events 语义移植（全树
  无 `provider_stream_event`，未落）。官方插件生态参照:
  llama.cpp/codemode/tool_search/mcp 四内置,replaceable:true 让位机制,
  tuiText(key,fallback) 宿主注入 i18n。
- **TUI 文案覆盖与硬编码门禁（2026-11-06 暂挂）**：TS 侧目录已完整（`packages/tui/src/i18n.ts`、
  `packages/coding-agent/src/i18n/{messages,en,zh}.ts` 3,098 key 且 `check-i18n-consistency` 全绿），
  缺的是覆盖面：`packages/tui/src` 仍有 73 个 `actionButton("…")` 字面量与若干原始模板串不走
  catalog，任何语言下都保持英文。**修正（2026-11-06）**：早先写的"确定要发布第二门语言"是错的 —— `zh` 已经出货：
  `packages/coding-agent/src/i18n/index.ts` 的 `CATALOGUES = {en, zh}`、`settings.language`
  可选、locale 还能从 `zh_CN.UTF-8` 自动识别。所以那 73 处并非"未发布语言的未来工作"，
  而是**已发布语言下真实的中英混排**。条件改为"下一个 TUI 文案批次"；顺序仍是先落
  "禁止新增硬编码文案"的扫描门禁（便宜且防增长），再按目录迁。与 `zetawork` 无关。Rust `zeta-main` 不在此列
  （zetawork 暂停，见 P0 裁决）。
- **TUI 套件命名定稿与 zeta 工作台(2026-09-30 用户裁定,取代上方的
  "TUI 三件套整合设计"旧条;命名口径 2026-10-15 收口)**:产品形态 =
  `zetawork` 打开**嵌套终端工作台**
  ——一个终端进程,顶层标签页(tab = 窗格布局快照),窗格为真实 PTY 嵌
  终端(zetacode / 内置编辑器面板 / shell 皆为子进程),快捷键+菜单快速打开自家工
  具,各命令独立启动、help 各自独立。命名:`zetacode` = coding CLI
  (@linxiraos/zeta 换 bin 不换包);编辑器 = 工作台内置面板(ttt vendored 已于
  2026-10-16 退场,2026-10-17 起 `@linxiraos/editor` 的载荷就是该内置编辑器的
  编辑器专用入口 `termide-editor`,按路径 spawn,无 bin);
  `zetaide` = termide(由未发布的 @linxiraos/work 更名);`zetawork` =
  @linxiraos/main(新,工作台本体,main/ 独立 Rust workspace,path 依
  termide crates;裸 `zeta` 只打印套件索引 help);files = 终端文件
  管理器(superfile 暂缓,候选调研中)。**终端 IDE 只剩 termide**(ttt 已随之
  退场,不再是"两个并存观察")。参照系:OpenCode 的多 tab 在其 app 层
  (SessionTab/DraftTab + 持久化,packages/app/src/context/tabs.tsx),
  终端 TUI 无分屏;OpenTUI = Zig 核心 + TS 应用层,不合纯 Rust——我们
  的形态(真 PTY 窗格)更强,壳坚定 Rust。**发包规矩(用户裁定)**:新包
  (@linxiraos/main、ide 系)先由用户手动以现行版本号(1.1.21)首发占
  位,之后用户在 npm 配好 trusted publishing,再接自动发布链
  (main-publish.yml 已备未接线);每次发包全包系统一版本号(无论有无
  changelog),但依赖不强制最新(main 可引用旧版叶子)。**工作台交互准则
  (2026-09-30 用户裁定):零快捷键基线** —— 一切界面元素都要能鼠标高
  效点击(标签切换/新建/关闭、窗格聚焦/关闭、布局切换、退出、菜单、
  设置),快捷键只做可选加速器;这从根上消解跨工具热键冲突(工作台
  Alt 平面 vs files/编辑器/zetacode 各自的键位,冲突最多损失加速、
  不损失功能),设置页/自定义键位按此准则设计。迭代队列:**真菜单栏
  系统**(顶部标签栏+可展开菜单栏,File/Pane/Tab/Tools/Settings 树)、
  **设置页**(键位/主题/默认 shell/套件路径等)+ 自定义键位、
  任意拖拽布局编辑器、files 选型集成、tab 会话/handoff 联动
  (handoff.json 机制扩展)、官网更新(用户提供仓库位置后跨文件改)。
  **拖拽交互现状(2026-10-02 更新)**:拖拽已是设置项且默认开启
  (settings.rs `drag` 默认 true,app.rs drag_enabled() 接线;窗格拖拽
  交换/移靠/拉伸、标签拖拽重排全接线,重启即回)。停用走 settings
  文件开关,并非早期设想的 `DRAG_ENABLED=false` 编译期停用。
  **参照系(用户指定,2026-10-01)**:交互逻辑持续对照 vendored 的
  GPL-2.0 项目 fresh(temp/fresh,sinelaw/fresh 终端编辑器)——其核心经
  验已吸收:命中区在绘制时登记、鼠标事件只查登记表(rendered geometry
  即 hit geometry,app.rs 的 HitRegistry 即由此来);后续菜单/拖拽/设置
  页迭代继续以它为标杆。**已落(2026-09-30)**:鼠标路由第一层(标签栏 ‹›步进/点击切换/
  活动标签×关闭/＋新建;状态栏 [layout]/[quit] 可点;点击窗格聚焦;
  聚焦窗格标题 ✕ 关闭;活动标签 ▸+粗体下划线高亮)、缺套件工具时
  窗格内一键 npm 快装(cmd /k 保窗可见)、帮助层非模态(曾吞掉
  Alt+T 等全部热键)、Windows 默认 shell 修正(pwsh/powershell,不再
  落 System32 bash.exe 的 WSL 陷阱)、无色 chrome(终端自身底色)。

  **2026-11-05 暂挂**：zetawork（含 `main/crates/zeta-main` 的 TUI）暂停，本项不新增代码；
  重启条件 = `publish_zetawork` 恢复自动发布。命名口径仍有效（`@linxiraos/main` 包名留给
  main 面），下面作为决策记录保留。另：迭代队列里的「tab 会话/handoff 联动（`handoff.json`
  机制扩展）」随 `~/.zeta/handoff.json` 契约于 2026-10-17 退场而作废。

- **插件宿主 i18n（已实现）**：`ExtensionContext.t(key, fallback?)`、`PluginManifest.locales`、
  `plugins/locales.ts` 的「当前语言 → en → fallback → key」查找均在树（`docs/plugins.md`
  为实现契约）。`pi-messenger` 已按 ADR-0158 完全退役；其文案抽取条目随之关闭。

- **上游 2.0 评估：被推迟的三项(2026-10-13 用户裁决)**:完整决策记录见
  `document/upstream-2.0-evaluation.md`。统一后端方向已定为「局部对齐 + 发现即复用」
  (不做完整统一后端,已开工:`zetacode serve` 注册文件 + 同版本复用 + 桌面优先复用);
  PI 内核**不换**。本队列登记三项:①**自建完整统一后端**(opencode 2.0 形态:全机
  daemon + 固定端口 + HTTP/SSE + 服务发现)——押后,启动时再评估;②**跟进 omp² /
  pi-durable**——两者均未发布(omp² `omp2` 分支仍 pre-release,pi-durable 为
  Experimental 且无网络外壳),等上游稳定后再评估对接;③**档 1 候选清单**留作历史参考。
  只有明确点名的独立行为可按 ADR-0115 重新审查。

- **历史审计：Pi 0.61.1 → v1.2.0 冲突面（2026-10-13）**：比较了
  `b21b42d0`（Pi 0.61.1）与 `v1.2.0`（`06a4669355`）。原「选择性拉取」方案已失效，
  数量只记录当时审计。原分桶共 110 项：已覆盖 23%、可直接取 26%、需适配 38%、不可取 13%
  ——按条目约 **60–65% 可落地**;按代码量约 **40–55% 落在不可取侧**(pi 7 个新系统层包 105,267 行 + 内核重写块)
  `[推断]`。**最大障碍 = 三处契约层分叉**:①会话数据模型(pi 的 lane-based `Session` v4 / `SessionRepo` /
  `TranscriptContext` / `finishTurn` / `ContextEditEntry` 在我方全库 0 命中,我们只有 `SessionStorage` 接缝);
  ②工具参数校验与暴露体系(pi `typebox` ↔ 我们自研 `omptype`(355 文件 import);pi
  `exposure`/`namespace`/`reachesTools` ↔ 我们 `hidden`/`loadMode`/`approval`);③pi 的系统层新包中
  `chord`(chord2 宿主运行时)/`durable`/`env` 形成自闭合依赖链,且 `durable`(63,985 行)与我们
  `session/`+`compaction` 正面重叠。
  当时的合并实验记录 201 个冲突文件与 1,263 个冲突块。同名文件 168 个，生产源码 62 个。
  本记录只用于理解分叉。现行受理规则见 [ADR-0115](adr/0115-upstream-reference-manual-implementation.md)。
  **取证产物(本地,`temp/` 不随仓库发布)**:`temp/.omp-tmp/pi-pull-surface-report.md`(完整报告,含分组
  热力表、同名文件榜、复现命令)与 `temp/.omp-tmp/pi-pull-surface-summary.md`。

  **候选清单(20 项,均未开工;量级 S ≤1 / M 1–3 agent-日,区间为含验证的估计 `[推断]`)**:合计约
  **18–26 agent-日**,可拆 20 个互不阻塞的独立 PR,**零 merge 冲突面**。

  | # | 能力(一句话) | 代表 SHA | 落点 | 风险 | 量级(agent-日) | 拖入依赖 |
  |---|---|---|---|---|---|---|
  | 1 | `--tools` 支持 `+name`/`-name` 增量,不再整表替换 | `ddaa0a0341a` | 改造 `packages/coding-agent/src/cli/flag-tables.ts` + 工具选择链 | 低 | S(0.3–0.8) | 无 |
  | 2 | `--exclude-tools`/`-xt`,并给 `--tools`/`--exclude-tools` 加 `*` 通配与 `--no-mcp` | `04b97ef0007` | 新增 flag,接入 `loadMode`/`hidden`/per-run 工具集判定链 | 中 | M(1–2) | 无 |
  | 3 | `ToolDefinition.prepareArguments`(schema 校验前规整参数) | `b5f425ad152` | `extensibility/extensions/types.ts` 新增槽位 | 低 | S(0.3–0.8) | 无 |
  | 4 | `defineTool()` 与生态导出批量(`CONFIG_DIR_NAME`/`generateUnifiedPatch`/`convertToPng`/`parseArgs` 等) | `0.65.0` 等 | `packages/coding-agent/src/index.ts` 从既有 shim 正式 re-export | 低 | S(0.5–1) | 无 |
  | 5 | 发布 4 套配置 JSON schema(settings/models/keybindings/themes),并修主题 `$schema` 漂移 | `96abe9a5ad3` | 新增生成脚本 + 4 个 schema 文件 | 低 | M(1–2) | 无 |
  | 6 | `AGENTS.override.md` 每目录上下文覆盖 + symlink AGENTS.md(嵌套 worktree)修复 + `--no-context-files` | `8ecf8a9883d` / `f1b2e77f5b1` | `discovery/` + 规则优先级(`--no-rules` 已等价) | 低 | S–M(0.5–1.5) | 无 |
  | 7 | `--session-id` / `--name,-n` / `settings.sessionDir` / `PI_CODING_AGENT=true` | `52dc08c1f78` / `ce554ad3dec` | `cli/args.ts` + `session/session-manager.ts`(贯穿 create/fork/恢复) | 低 | M(1–2) | 无 |
  | 8 | Windows `EPERM` 锁瞬时重试(防御性对齐) | `e6fb2581dff` | 落点在我们的 SQLite 凭证/锁工具,非 `auth.json` | 低 | S(0.3–0.8) | 无 |
  | 9 | 认证面补齐:`ANTHROPIC_AUTH_TOKEN` bearer + Anthropic workload identity federation + `auth check` 三态 + `print-api-key`/`print-bearer-token` | `0.82.1` / `0.99.2` / `0.83.0` / `0.84.1` | `packages/ai/src/auth/*` env 别名;扩 `commands/token.ts` | 低 | S–M(0.5–1.5) | 无 |
  | 10 | 全局 `httpProxy` 设置(只作用于自家管理的 fetch) | `0.79.5` | 新增 settings 键 + fetch 注入 | 低 | S(0.3–1) | 无 |
  | 11 | OpenRouter provider-preference 全字段(allow_fallbacks/require_parameters/data_collection/sort/max_price/ignore/quantizations) | `0.67.1` | `packages/catalog/src/types.ts` + KDL 轴 + 两处请求构建 | 低 | S–M(0.5–1.5) | 无 |
  | 12 | `samplingParams` + `samplingParamsByThinkingLevel`(每模型默认值 + 按思考档覆盖) | `0.84.0` / `1.0.2` | catalog schema + resolver + 合并顺序 | 中 | M(1.5–3) | 无 |
  | 13 | `inputLimits.images.resize` 每模型图像缩放档 | `f5c946480c5` | catalog 模型配置 + `packages/ai` 图像管线 | 中 | M(1–2) | 无 |
  | 14 | per-key OpenRouter 模型列表(`/models/user` + 离线保留) | `ee409a85f6a` | `catalog/src/provider-models/openai-compat.ts` | 中 | M(1–2) | 无 |
  | 15 | `retry.provider.{timeoutMs,maxRetries,maxRetryDelayMs}` 命名空间 | `0.70.1` / `0.76.0` | settings schema + 各 provider 传输层穿透 | 中 | M(1.5–3) | 无 |
  | 16 | 渲染上下文 `durationMs`(别名我们现有 `elapsedMs`)+ `outputPad` | `36a686ee8dd` / `18336987add` | `packages/tui/src/tools/renderer.ts` + 卡片/消息渲染管线 | 低 | S–M(0.5–1.5) | 无 |
  | 17 | 扩展事件补齐 6 个:`session_compact_failed` / `ui_prompt_start·end` / `provider_stream_event` / `thinking_level_select` / `session_info_changed` / 输入 `streamingBehavior` | `a6b1dbceb1a` / `ccfe79ed238` / `0.99.0` / `0.71.0` / `0.80.3` / `0.77.0` | `extensibility/shared-events.ts` + runner 各插入点 | 中 | M(2–4) | 无 |
  | 18 | 扩展 API 小补齐 8 项:`ctx.signal` / `pi.on()` 退订 / `clear_queue` / `prompt·steer·follow_up` disposition / bash RPC `excludeFromContext` / `registerToolRenderer` / `renderShell:"self"` / `terminate:true` | `0.63.2` / `0.86.0` / `a79b3733421` / `e473b5cd8b6` / `61babc24cf6` / `1.0.1` / `f7cd613ee46` / `0.69.0` | 扩展面 + `modes/rpc/*` + `tui/src/tools/*` | 中 | M(2–4) | 无 |
  | 19 | TUI/CLI 小项打包 9 项:OSC 7501 契约上移 `Terminal.setProgramStatus`、`PI_TUI_WRITE_LOG` 目录、HTML 导出 `display:false` 的 H 切换、`${1:-7}` 位置参数默认值、task-list checkbox、`quietStartup:"header"` 三态、`externalEditor` 设置、`/tree` `Shift+T`、设置命名别名 | `503c605528f` / `0.63.0` / `0.99.0` / `0.79.1` / `0.74.1` / `f29ea3deb29` / `0.80.3` / `0.65.0` | `packages/tui/*` + `modes/settings.ts` + export 模板(可拆 8 个 PR) | 低 | S(1.5–3 合计) | 无 |
  | 20 | 新 provider KDL 规则:ant-ling / qwen-token-plan(+CN) / openrouter-fusion | `0.78.1` / `0.84.1` / `0.79.8` | `packages/catalog/src/rules/providers/*.kdl` | 低 | S(0.5–1) | 无 |

  **大项立项登记(5 项;用户勾选,单列不入候选清单,因量级 L 或触及契约层)**:每项写「范围 / 量级 /
  为什么单列 / 开工前先定什么」。

  - **全屏 transcript 体系**:范围 = pi 0.84.0→1.0.0 的 `tuiMode` 全屏模式、transcript 搜索(Ctrl+Shift+F)、
    jump-to-latest、选区自动复制、可拖拽滚动条、`fullscreenWheelScrollLines`。量级 **L(8–20 agent-日)**。
    单列理由:我们当前是「主屏 native 流 + overlay 借 alt-screen」,并刻意保留终端原生选区
    (`tui.mouse` 默认 true 后需 Shift+拖拽或关闭 capture),这不是接线而是新状态机。**开工前先定**:①是否接受 in-app 选区(与终端原生
    选区/复制行为互斥);②alt-screen 生命周期与 native 图像预算/`scroll-view` 的接线边界;③`tuiMode`
    默认值(pi 1.0 起默认 fullscreen,我们是否跟随)。
  - **codemode 引擎**:范围 = pi `packages/codemode`(33 文件,QuickJS 沙箱,外部依赖仅 `quickjs-wasi`,
    不 import 任何 pi 包)+ `coding-agent/src/extensions/codemode` 的接线。量级 **L(5–12 agent-日)**。
    单列理由:包本身最干净,但价值依赖 pi 的工具暴露契约(`exposure`/`searchTools`/`describeNamespace`/
    `reachesTools`),与我们 `hidden`/`loadMode`/per-run 工具集重叠但不等价。**开工前先定**:①工具暴露度
    模型二选一还是并存;②`prepareLoadout()`/`ctx.executeTool()` 嵌套工具调用是否一起做;③`quickjs-wasi`
    的打包体积与 eval 沙箱的安全边界。
  - **虚拟模型 `registerVirtualModel`**:范围 = 扩展注册模型、逐请求选物理模型 + thinking level
    (`0.99.0`,SHA `540e174c72c`),含 selection/dispatch 分离、会话分支态、footer 与 `/session` 展示。量级
    **L(3–8 agent-日)**。单列理由:它贴模型解析/角色链与 catalog,是候选里最靠内核的一项(我方
    `virtualModel` 全库 0 命中)。**开工前先定**:①路由态是否进 session 条目(影响会话 JSONL 兼容);
    ②与 `registerProvider` 静态/动态注册的关系与优先级;③成本归属(按物理模型计费)。
  - **project trust gating**:范围 = 项目本地设置/资源/指令/包加载前的信任裁决 + `project_trust` 扩展事件 +
    `defaultProjectTrust` + `--approve`/`--no-approve`(`0.79.0`/`0.79.1`,SHA `718215bd95b`)。量级
    **L(4–8 agent-日)**。单列理由:全新子系统且要插在启动早期顺序里;我方 `isProjectTrusted()` 目前是
    恒真桩,与既有 `--trusted-extension`/`--auto-approve` 语义必须裁决,否则双语义并存。**开工前先定**:
    ①信任粒度(项目/目录/资源/插件)与存储位置;②「扩展可裁决」与「设置先行」的顺序;③对 Web/桌面宿主
    (`serve`/gateway)的等价面。
  - **`message_update` 增量契约**:范围 = 把 RPC/JSON 的 `message_update` 从「累积快照」改为「只发
    `assistantMessageEvent` 增量」(pi 0.84.0 破坏性)。量级 **M–L**。单列理由:我们默认全量、另留
    `set_event_filter("delta")` 可选投影;翻转默认会拖垮既有 wire 消费者与 `rpc-client.ts`,故建议做成
    SDK/host 层「pi 兼容模式」而不是改默认。**开工前先定**:①兼容开关的承载层(SDK 选项 vs wire 版本
    协商);②`message_start`/`message_end` 之间增量装配的责任归属;③对既有 Web UI/desktop 消费面的回归范围。

- **审批内核钩子(自建能力第三批;**唯一触及内核面的项**;2026-10-13 用户裁决 F5=B)**:范围 = 把审批从「文本 `select`」升格为
  结构化事件:**内核**在 `ExtensionUIContext` 新增**可选** `approvalRequest?({toolCallId,toolName,tier,approvalMode,reason?,prompt,expiresAt?})
  → ApprovalDecision("allow_once"|"allow_always"|"reject_once"|"reject_always")`,发射点 `wrapper.ts` 的 `approvalCheck.required`
  分支(**有钩子走钩子,没有退回 `select`**);**网关**发 SSE `approval_requested`/`approval_resolved` +
  `extension_ui_request(method:"ask")`/`method:"cancel"`,并扩 `POST /api/extension-ui/response` 为 `{id,value?,confirmed?,cancelled?,timedOut?,answers?,decision?}`;
  **前端**新增 AskCard(多问题走查/推荐徽章/自定义输入/备注)与 ApprovalModal(工具/tier/reason/prompt + 四决策按钮)。
  必带两个副项:共享 `parseAskDialogResponse` 校验器迁出为单一实现;`uiRequestOwners` 注册时机 bug(搬到 `dispatchUiRequest`,
  否则无 `/events` 订阅时答复恒 404 —— 全局审批面与多标签/多窗口的前置)。
  **边界(与第二/第三批)**:**第二批 = ask 通道**——网关实现 `askDialog` + `ExtensionUiRequest`/`ExtensionUiResponse` 联合扩型 +
  校验器共享,**不改内核行为**,且必须先合(PR-B 复用同一扩型/答复体形状);**第三批 = 本条**——唯一新增内核可选方法的一批,
  因为审批决策语义(tier 解析、`policy:"deny"`、provider safety 不可绕过、`xdevApproved`/`acpApprovedArgs` 旁路)全在内核
  (`wrapper.ts` + `tools/approval.ts`),网关无法从提示串反推;「总是允许」也必须由内核决定落盘位置,不能由 UI 私自持久化。
  `select` 兜底路径**完整保留**(纯加法兼容)。**量级**:3 后端 PR + 2–3 前端片 + 约 10 例契约测试,**约 10–20 agent-日 [推断]**。
  **为什么推迟**:1.2.1 只带已合内容;钩子落在**每个工具调用**的关键路径,需人在内核面 review;前端片须排在 P2 `S8` 之后、
  且与 P1 合入后共用一次 `panel-registry` 三列表改动。**开工前先定**:①fail-closed 与超时语义(超时只能**拒绝**、绝不自动放行)
  及 `abort` 语义;②`allow_always` 落盘范围(默认仅会话内存表;写 `tools.approval.<tool>` 需二次确认并与 `tools.approvalMode`
  的优先级说明);③结构化事件**替代** `select`(目标态)还是配对过渡(过渡态须写死配对规则,否则双弹窗);④`ask` 图片附件
  (`customInputImages`/`noteImages`)是否支持(不支持须**显式拒绝**而非静默丢弃)。
  **取证(本地)**:`temp/.omp-tmp/capability-contracts.md` §3(含现状 `文件:行号`、拟议契约、落点、代价、重叠评估);
  关联 `temp/.omp-tmp/reasonix-controls-plan.md` §F5(方案 B)。

- **记忆内容管理「写面」(2026-10-13 用户当前未选,登记为**待定**)**:范围 = 在**已合并的只读面**(PR #166:
  `GET …/memory`(status + 逐后端能力矩阵)/`…/memory/search`/`…/memory/items/:memId`)之上做写侧:`PATCH /api/agent/:id/memory/items/:memId`
  (`op: update|forget|invalidate`)、`POST /api/agent/:id/memory`(`clear|enqueue|stats|diagnose|queue`),可选 PR-3 做 `local`
  文件**只读**清单;前端为 MemoryPanel 的详情/修订/归档片。**量级**:1 后端写 PR(+1 可选文件面)+ 1–2 前端片,
  **约 5–10 agent-日 [推断]**。**为什么待定(推迟)**:写侧风险高且用户未选 —— 5 个后端能力**严重不对称**
  (`off` 全禁;`local` 只写 `learned.md` 且**无搜索**;`mnemopi` 全可写;`hindsight` 内容在服务端且不可寻址;
  `sharpshooter` 搜索仅子串、无归档);mnemopi 的 search/edit 依赖会话级 `MnemopiSessionState`,不能凭空开库编辑;
  HTTP 写入口**不得绕过** `redact.ts` 的凭据擦除;`recall` 返回的是**截断预览**,修订前必须先取全文,否则会把预览写回去;
  `local` 汇总文件是**整体重写**语义,提供「编辑」会与整合互相覆盖。**开工前先定**:①**写侧能力矩阵**
  (哪些后端可写/可搜索/可归档)与 UI 空态文案(`capabilities` 必须下发,否则 UI 会整片空白);②风险控制与边界
  (无活会话 → 明确报「不可写」而非 5xx;归档 = `invalidate` 软删与 `forget` 硬删的措辞分开;**写入路径强制走 redact**);
  ③`local` 文件面只做只读清单还是允许编辑(推荐只读);④可选 `memory_changed` 事件是否做(推荐不做,避免与 `state_changed`
  抢语义)。**取证(本地)**:`temp/.omp-tmp/capability-contracts.md` §2 与 §5.1/§9(逐后端现状 `文件:行号`、拟议契约、代价、未决项)。

- **Node 残留：npm 启动器 shebang/engines + 安装文档成对改（2026-10-13 登记；2026-11-05 收窄）**:
  原条目 ①「删 desktop 打包期的内置 Node staging」随 `desktop/` 暂停作废（
  `desktop/scripts/prepare-runtime.mjs:53` 仍在，但该壳不再构建）。剩下 ② 仍有效：
  `termide/npm/ide/bin/zetaide.js` 仍是 `#!/usr/bin/env node`、`termide/npm/ide/package.json`
  的 `engines` 仍是 `{"node": ">=18"}`（`main/npm/main/` 同形，但 `main/` 已暂停）；
  **必须与安装文档成对改**（`README.md:112` 仍写 "Node 18+ or Bun"），否则 `npm i -g` 生成的
  Windows `.cmd` shim 仍硬编码 `node`，等于假迁移。**量级**:低——2 个 PR,**约 1–3 agent-日 [推断]**。
  **开工前先定**:`bun install -g` 在 Windows/macOS/Linux 三端生成 shim 的行为确认。
  **取证(本地)**:`temp/.omp-tmp/node-residency-report.md` §1.3(b)、§2.1、§2.2、§3 第 2/4/5 条、
  §4.2、§5.1(两条 P1)。

- **Node 残留:「明确不改」清单(防后人误改;2026-10-13 登记)**:
  下列均为**刻意保留 Node**,不是漏改、不是待办;任何人**不得**以"全线 Bun"为名改动:①**Electron 主进程**
  (`desktop/package.json` `electron@37.10.3`)——Electron 官方把 Node 作为主进程运行时内建,"改掉它"等于换桌面外壳框架,
  不是运行时迁移;②**CI 发布 job 的 `setup-node` + npm trusted publishing**——`npm publish` 的 OIDC 依赖 npm CLI
  (`ci.yml` 注释已写死:npm 12 需要比 Bun 1.3 更新的 emulated Node),改动收益为零、风险是断发布;③**`electron-builder`**
  (`desktop/scripts/package-desktop.mjs`)——纯 Node 工具、无 Bun 等价物,只在构建期跑;④**构建期 Node**(web-ui
  `next build`、desktop `npm ci`、`node --test` 契约测试)——工具链而非产品运行时,目标机用户不接触;
  ⑤**用户自带的 LSP/MCP/DAP/npx 生态工具**——它们本身就是 Node 程序,我们只保证"优先 / 回退"策略正确;
  ⑥**Dockerfile 的 `node→bun` 符号链接**(`Dockerfile:141-147`)——方向是"去 Node 化"(用 bun 伪装 node,服务镜像内
  `#!/usr/bin/env node` 的包 bin),删掉反而让镜像工具链断。**取证(本地)**:
  `temp/.omp-tmp/node-residency-report.md` §5.2(逐条原因)、§3 第 3/8/9/11 条。

- **Node 残留清点后续:P2 已开工 + NAPI/Bun "best effort" 风险事实(2026-10-13 记录)**:
  **2026-11-05 复核**：CI 的 Bun natives 回归已是阻塞性（`.github/workflows/ci.yml` 的
  "Bun natives regression" job，注释写明 "A real Bun gap found here is a release blocker"），
  `Cargo.toml:358-359` 显示 addon 只用到 level 8 type-tag 校验；`findNpxCli()` 的 Bun 分支未逐条复核。
  下面是保留的风险事实：
  状态 = P2 三项(`napi10` 降到实际所需的最低 Node-API level、CI 为 Bun 的 natives 加**阻塞性**(而非
  `continue-on-error`)回归、`packages/coding-agent/src/server/web-gateway/npx.ts:29-45` 的 `findNpxCli()` 增加 Bun 分支)
  **已另派、开工中**,不属本队列(此处仅留状态与风险)。**关键风险事实**(须先记牢):我们的 addon 用 **Node-API level 10**
  (`Cargo.toml:338` `napi = { version = "3", features = ["napi10", ...] }`,并自行 vendored napi,见 `Cargo.toml:45`),
  而 napi-rs 官方支持矩阵把 **Bun 标为 "Best effort"**:Bun job `continue-on-error`(失败不阻塞 napi-rs 发布)、
  `napi new` 脚手架**只提供 Node-API level 1–9**、且明确把 "Bugs in an alternate runtime's Node-API implementation"
  排除在 ABI 保证之外;Bun 官方 Node-API 文档**未声明支持的版本号**。这是整份清点里**风险收益比最差**的一处——
  迁移收益为零(已经在 Bun 上),风险是"某次 Bun 升级把深水区 NAPI 语义改坏"。**取证(本地)**:
  `temp/.omp-tmp/node-residency-report.md` §4.3、§5.1(两条 P2)。

- **README 语义修正项(待定;2026-10-13 登记)**:`README.md:112`(登记时报告记作 :36)的 "Install the workspace
  (**Node 18+ or Bun** on the machine)" 与实测不符——`@linxiraos/zeta` 实际**需要 Bun**(发布产物是 Bun 目标 bundle,
  `packages/coding-agent/src/cli.ts:47` 模块顶层访问 `Bun.semver`);`@linxiraos/zeta-web` 需要 **Node ≥ 22.19.0**
  (`web-ui/bin/node-version.js:3` 硬门禁);真正只需系统 Node 的是 main/ide 两个 Rust 工具的**启动器**。
  范围 = 修正 README 与 `docs/user-guide*.md` 的安装前置描述。**量级**:极低(单文件级文档小修)。**为什么待定**:
  它从属 **P1**——P1 落地时安装文档本就要改成 `bun install -g`,可顺带一次改对;若 P1 长期不开工,可独立小修。
  **开工前先定**:归入 P1 批次,还是独立小修。**取证(本地)**:`temp/.omp-tmp/node-residency-report.md` §2.5、§4.2。

- **测试「墙钟绑定」同类清理(2026-10-14 登记,来自 native 桶 chunk 13/34 flake 定案 PR #187)**:
  **事实**:`Test coding-agent native/unit (TS)` 两个 flake 已定案并修复(chunk 13 `test/collab/chunked-welcome.test.ts`、
  chunk 34 `test/issue-3464-ollama-cloud-task-backoff.test.ts`),**两者非同机制、同类型**——都是「把断言结果绑到真实时间」,
  放大器是**本桶刻意 over-subscribe**(4 chunk 进程 / 2 core 的 runner),不是产品 bug:一个给纯微任务路径设了固定
  250ms 预算(负载下 join→reject p90 749ms/p99 1495ms,但**每次都正确 reject**),另一个的断言依赖产品
  `retry.fallbackRevertPolicy=cooldown-expiry` 的 200ms 回拨窗口(链解析与 failover 每次都正确)。
  **残余同类(本次未做,属非目标)**:①**107 个** coding-agent 测试文件使用正数时长的 `Bun.sleep`,其中 **27 个**与
  `Promise.race` 配对(= 假预算的主要形状);②同桶已注释掉的 `mcp/transports/stdio.test.ts` pid 轮询 flake;
  ③同 chunk 邻居 `test/collab/host-peer-left-queue.test.ts` 用 1–8s 预算(宽松,风险低)。
  **范围**:按类清理——纯微任务/内存路径的固定预算改为**直接 await 被测 promise**(hang 交 per-test timeout 兜底);
  断言依赖产品时钟窗口的**冻结时钟**(`vi.spyOn(Date,"now")`,兄弟套件 `test/agent-session-retry-fallback.test.ts` 已是此范式,
  且该文件 `afterEach` 已有 `vi.restoreAllMocks()`)。**不动** chunk 划分与池宽度(无共享状态/端口/临时目录/缓存参与,
  负载才是放大器)。**量级**:中——107 文件需逐个甄别,真需改的是子集,**约 3–8 agent-日 [推断]**。
  **为什么推迟**:非用户可见行为、当前桶全绿,一次性大扫会与在飞的 PR 冲突。
  **开工前先定**:①甄别标准——哪些 `Bun.sleep` 是「等真实异步 I/O(必须保留)」、哪些是「假预算(必须删)」,
  以免把真实等待也一并删掉;②是否顺手加一条 lint/守卫把「用固定时长 race 去断言一个微任务结果」这种形状拦死
  (仓库已有 `ts-no-test-timers` 的同精神规则可参照);③是否把该桶池宽度/分片作为独立议题评估(本次结论是**不需要**)。
  **取证**:`pr://187`(含前后失败率表 12/40→0/40、23/40→0/40 与逐字原始断言);本地未提交的
  `temp/bucket-flake-triage/.repro/`(`before_single.txt`/`after_single.txt`、`runs/*.log`、3 个机制探针
  `probes/`、`harness.py` 池化压测)。

- **产品回退策略的「回拨 churn」(2026-10-14 登记,待定;非 bug,是策略裁断)**:
  **事实**:`retry.fallbackRevertPolicy` 默认 `cooldown-expiry`,`TurnRecovery#maybeRestoreRetryFallbackPrimary`
  (`packages/coding-agent/src/session/turn-recovery.ts:2388`)在自动重试的 continue 头部
  (`src/session/agent-session.ts:5265`)把这次重试**拨回刚被限流的主模型**;当 provider 给的 `retry-after-ms` 很短时,
  重试会立刻打回主模型(时钟探针:活时钟 1/5/25ms → `[primary, primary]`,50/100/200/1000ms → `[primary, fallback]`)。
  **范围**:裁断是否给回拨设**下限阈值**(如窗口 < 1s 时跳过回拨、直接继续用 fallback),或维持现状并在文档写明。
  **量级**:低——1 PR(策略 + 1 条 `docs/` 说明 + 覆盖既有 `test/agent-session-retry-fallback.test.ts` 一个用例)。
  **为什么待定**:属**既定策略**,非本次 flake 的成因(#187 未触碰),且放宽/收紧回拨会影响额度耗尽时的失败面,需用户裁断。
  **开工前先定**:阈值取值与「窗口极短时优先用 fallback 而非主模型」是否符合产品意图(与我们默认 YOLO、不新增审批层的姿态一致)。
  **取证**:`pr://187` 根因 2(含逐档阈值与 `model_change`/`isSelectorSuppressed()` 时间线探针)。

- **双向 subagent relay / `zeta-relay`（2026-10-30 用户裁决；暂不开发）**:只登记方向，不排期。
  形态是**对端进程 + 主会话**，不是 DSH `ctx.subagents` 的 child，也不走 `dsh-subagent-acp`：
  一边在指定 cwd 拉起/接入另一边的 ACP 主会话，两边对称；对端自己的子代理仍留在对端，不承诺
  跨 harness 可见。计划两个 adapter（DSH 侧 relay 工具、Zeta 侧 DSH 工具），P0 本地 spawn，
  P1 attach/listen；`workspace` 一次一个 cwd，多仓库由多个 peer session 或 relay hub 串行/并行
  联系，不改造 DSH ACP 的 one-primary-workspace。**不做**新用户模式、不做 TUI 后端、不并入 IM；
  PTC 由 agent 自己选 `eval` 聚合，relay 只暴露普通工具。

- **超级代理（super agent）自建运行时（2026-11-01 用户裁决；短时暂挂，不排期）**:口径改为
  **跟随标准框架，不自建内核**。事实：OMP 官方路线图 #12413 写的是 "Not the goal: a separate
  'context operating system' … or a second scheduler beside `task` / `agent()` / `completion()` /
  `wait()` / `workpool()` / eval"（v6 条目 "no second scheduler"，v7 "production machinery maybe
  never"），swarm 扩展 2026-08-05 整包删除且 #7895 至今无维护者答复，编排投入全在 `src/task/`
  （近 30 天 100 commit）与 per-call 模型（v18.14.2 #12229）——**上游只拒绝「核心里的第二条调度器」，
  不拒绝这项能力本身**，所以挂起只是等标准，不是永封。
  DeepSeek Harness（DSH，`deepseek-ai/deepseek-harness`）是插件优先框架（Cordis，
  "everything is a plugin"），带 **ACP v1 stdio profile**（`dsh --profile acp`，无私有方法/能力/
  `_meta`）与实验性 **Agent Teams**（`ctx.agentTeams`：durable roster、共享 task DAG
  (`blockedBy`/`writeScopes`/`revision` CAS)、inbox 消息、`interrupt`、`waitForChange`）——若它成为
  标准，直接接，不另立方言。
  **恢复时唯一被接受的形态**：①**可分发插件**（未来置于 `plugins/examples/<id>/` 或社区/外部来源，
  层① 工具/命令 + 层② 声明式面板；当前没有官方插件体系），
  不新增核心运行时；②IDE 侧只加一条 ACP connection（`AcpConfig{command,args,env,flavor:Generic}` 已能
  驱动任意 ACP 代理；`is_cli_provider` 现只认 `claude_code`/`codex`/`gemini_cli`/`zeta`/`zetacode`，
  加 `dsh` 是枚举级改动）；③编排一律落在既有 `task`/`agent()`/`workpool()`/`wait()` 上——**不写第二条
  调度器、不加新会话字段、不加新协议**。破坏面预算：`packages/coding-agent` 运行时不改，只增插件目录 +
  清单 + 文档。
  **与 `zeta-relay`（2026-10-30）同一条线**：relay 解决「两个 harness 互为主会话」，本项解决「谁当
  超级代理」；两者都走对端进程 + ACP，不合并成第三个运行时。

- **内核可换（kernel ABI）· 上游原版 Pi 跑通 · 味觉并入记忆（2026-11-01 用户裁决；只登记方向，不排期）**:
  四件事一并登记，口径如下。
  ① **跑通上游原版 Pi**：我们的内核是 `pi-core`，但是**上游 OMP 改过的 pi**；要能让外层 harness
  跑在**最原始的上游 Pi**（未改）上，"跑一次 harness" 属要做的事。**形态不是 ACP**——是 in-process
  的 **kernel ABI**，形状对齐 `@linxiraos/pi-agent-core` 的 `Agent`/`agentLoop`
  （`(systemPrompt, tools[], messages[]) → AsyncIterable<AgentEvent>`）；ACP 是"进程 + 协议"对等，
  与本项不同层（见 `zeta-relay`、超级代理两条）。**现状**：`@linxiraos/pi-agent-core` 被
  `packages/coding-agent/src` 直接 import **264 处 / 235 文件**、无 facade（唯二转发在
  `extensibility/legacy-pi-coding-agent-shim.ts`、`tools/approval.ts`）——换内核＝先做依赖倒置，
  这是最大工程量；Rust IDE 侧已有 `trait Backend`/`BackendFactory` 接缝，TS 侧没有。
  ② **Codex / Claude Code**：会考虑，**慢慢整**（不排期）。可编程面：Claude =
  `@anthropic-ai/claude-agent-sdk`（`query()` + hooks + 进程内 MCP 工具，库级）；Codex =
  `codex app-server` JSON-RPC（进程级，工具归 Codex）。
  ③ **Command Code**：**研究中**（闭源，对外只有 `cmd acp`）。
  ④ **味觉算法并入记忆**：可能把 Command Code 的 **taste 算法**与我们的记忆叠加——我们本身已加
  **tracking**（见 `packages/coding-agent/src/prompts/tools/tracking.md` 与文首 Shipped 的
  Long-term tracking documents 行）。**关键事实**：我们
  现有记忆工程（`packages/coding-agent/src/sharpshooter/` → 项目决策
  `architecture.md`/`product.md`/`style.md`，存 `<agentDir>/memories/sharpshooter/<bank>/`；
  `@linxiraos/pi-mnemopi` SQLite recall）与 tracking **都靠模型自觉性**（LLM 抽取/写入），
  **没有独立决策模型**；Command Code 的 taste 是 **`taste-1` 神经符号分类器**（固定类别集 +
  0~1 校准置信 + meta RL 重打分 + 符号层矛盾检测，不生成文本）。**用户既有实践**走**余弦相似度**
  （embedding 检索/聚类）路线。研究明白后再加进来。
  **为什么暂不排期**：与「超级代理（2026-11-01）」条「跟随标准框架、不自建内核、不写第二条调度器」
  存在口径张力（本项要走 kernel ABI，需先改那条裁决）；235 文件倒置也会与在飞 PR 冲突。
  **开工前先定**：① 内核 ABI 边界是否等于 `agentLoop` 事件流；② 工具执行权归属（外来内核是否交出
  tool 执行）；③ 先跑通 vanilla Pi 还是先抽象接口；④ taste：自建 vs 借算法、与 sharpshooter/tracking
  的边界、是否引入"分类器 + 校准"而非仅 embedding 检索。
  **取证**：`https://commandcode.ai/docs/taste`、`https://commandcode.ai/docs/acp`；本地
  `packages/coding-agent/src/prompts/memories/sharpshooter-{extract,consolidate}-system.md`。

- **jcode 工程实践候选（2026-11-11 用户裁决：只发布调研，不实现；全部 `Deferred — not implementation`）**：
  对外部实现 [`1jehuang/jcode`](https://github.com/1jehuang/jcode)（Rust，MIT，基线 commit
  `e5bfa5b8307a14f0a44801bedba48ba9ed378e11`）做过一轮只读评估，结论与逐项候选见
  [`jcode-evaluation.md`](./jcode-evaluation.md)。**功能面不借鉴**（工具 / 插件 / LSP+DAP / team
  均弱于 OMP，且它是单车库单人主导、827 个 open issue）；只登记工程实践：
  ① 首帧先行 + 会话异步水合；② 启动/恢复预算门禁进 CI；③ 空闲释放派生缓存（保留权威状态）；
  ④ 大会话后台预热解析；⑤ 确定性危险命令闸门 + justification 反思（不引入第二个模型）；
  P1 = 并发文件触碰通知 / 质量棘轮预算（文件 LOC·panic·吞异常）/ provider 预连接先于压缩 /
  resume 选择器合并帧 / 每会话 compaction ceiling；P2 三项先测量再决定。
  **边界**：不重写、不替换运行时、不引入 Rust、不改同步树、不新增第二条调度器。
  **复审**：随 release sync 检查上游是否已补等价能力；连续两个 sync 周期上游无动作且 Zeta
  仍有可测痛点（`PI_TIMING` 的「可键入」阶段、多窗口 RSS、resume 关键路径解析耗时），
  才把对应条目移入执行计划。**取证**：`document/jcode-evaluation.md`；上游公共仓库
  <https://github.com/1jehuang/jcode>，固定 commit
  `e5bfa5b8307a14f0a44801bedba48ba9ed378e11`（评估用的稀疏克隆为一次性临时产物，已删除未保留）。

- **Agent 工具调用 token/成本效率研究（2026-11-13 用户裁决：长期挂账，只登记，不排期）**：
  FrontierHarness Eval v1.1 live 页按 **cost per pass** 排名，不是 raw pass rate。
  2026-11-13 快照（live 数值会漂移）：cost/pass 为 Pi #1 `$0.902`、OMP #2 `$0.935`、
  Codex #3 `$0.961`；time/pass 为 Codex #1 `41m45s`、Pi #2 `41m47s`、OMP #10 `56m54s`；
  pass rate 为 Codex `64.9%`、Pi `59.0%`、OMP `57.4%`。Pi/OMP 的优势观察在 cost/pass，
  不据此宣称速度获胜。framework familiarity / contamination 对速度与通过率的影响仅是
  **待验证假设**，不是事实。pass efficiency 与 token efficiency 分开测量；不逆向/克隆
  其它 harness，研究范围只限自身 Pi/OMP/Zeta tool-call 层：tools、prompts、context、
  snapcompact 与工具文档，包含 schema/result 预算、read/edit、并行、错误反馈、压缩和缓存。
  重启条件：基础功能及绝大多数非核心/表面功能完成，且时间充裕、资源有冗余；无 active
  owner、不承诺日期，不进入 1.5.x/1.6.0 执行范围。开工前确定 cost/pass、time/pass、
  pass rate 联合口径、单变量子集实验，以及 familiarity 假设的独立验证方法。
  来源快照：<https://frontierharness.org/live>；原始长条目已归档于
  `~/.zeta/parked-evidence/2026-11-17/main-consolidation/worktrees/toolcall-deferred-1400eb09/tracked.patch`。

### P1 — Terminal restart recovery: layout + session（2026-12-12 owner 提出）

> 目标不是照搬 Pi 的 OSC 7577 命令恢复，而是恢复 **Zeta Terminal 自己的工作区**：
> 布局和会话都要回来。该项不进入 1.5.27，登记为 1.6.0 Terminal/TSP 候选。

- **布局恢复**：持久化每个窗口/工作区的 tab、pane tree、split 比例、active pane、焦点、
  cwd、滚动位置和 pane 类型；重启后先恢复布局，再恢复内容。布局属于窗口，不写进
  agent session 文件。
- **会话恢复**：按 pane 记录 `zetacode` 本地会话、backend-owned session（host + id）、
  TSP block、编辑器/文档和终端 shell 的恢复身份。恢复顺序为：live backend → attach；
  已停止的本地 session → resume/fork 选择；不可恢复 → 明确占用该 pane 并给出
  `resume`/`fork`/`new`，绝不静默 fork backend-owned session。
- **所有权与并发**：同一 session 同时只能有一个 writer；恢复前校验 replica/lease，
  处理 stale lock、两个窗口争同一 session、backend 版本不匹配和 handoff 失败。
- **安全边界**：布局 manifest 只存路径、session id、host 和 UI 状态，不存凭据；
  恢复 backend 会话必须重新走现有认证/授权，不缓存提权。
- **验收**：布局 round-trip；进程崩溃后恢复；stale session；backend live/offline；
  双窗口争用；不可恢复 pane 的用户选择；Windows/Linux 各一条真实 Terminal smoke。
- **参考**：Pi 1.7 的 OSC 7577 只恢复启动命令/session，不恢复终端布局；本项是更高一层的
  workspace recovery，不能把 Pi 的 program-resume 当作完成。

### P2 — Pi 1.10 upstream review: 可移入 / 只观察（2026-12-12 只读调查）

> 最新上游是 `earendil-works/pi` **v1.10.0（2026-12-11）**。按 AGENTS §6，只读源码/发布说明，
> 在 Zeta 自有文件手工实现，不 fetch/merge/cherry-pick。

- **Decision models / `classify()`**：Pi 1.6–1.9 把 typed decisions（`choice`/`score`/`bool`，
  带概率/置信度）接到 codemode 与扩展 `ctx.modelRegistry.classify()`；Radius 也提供
  `POST /v1/decision`。Zeta 已有 auto-thinking、prewalk、eval 等分类需求，但缺统一的
  provider-neutral decision-model 接口。**建议 P2 先做接口和 provider 适配，不先做 UI**。
- **Codemode pending namespaces / lazy MCP**：Pi 1.10 让脚本启动不等待 MCP；未就绪的 namespace
  用 `registerPendingNamespace()`，只有真正调用它的脚本等待。Zeta 的 codemode 引擎仍在 roadmap
  大项中（L，5–12 agent-日），**该项应作为开工设计输入，不单独立项**。
- **llama.cpp thinking levels from chat template**：Pi 1.10 读取
  `chat_template_caps.reasoning_effort_levels`，只提供模型真实支持的 level，并在请求中同时发
  `enable_thinking`。Zeta 已有 llama.cpp discovery，但未接这套模板能力；**S 级兼容性修复，
  优先于 codemode**。
- **Pi 1.9 模型标签/排序**：picker 标记 `preset` / `hf cache` / `draft for <preset>` 并按 rank
  排序。Zeta Model Hub 可评估；在本地模型多、缓存/草稿易混淆时价值最高，**P3**。
- **Radius Inference（只观察，不绑定）**：Earendil 2026-12-10 把 Radius 转正，提供
  `$15–$195/月` membership、PAYG、API key/service account、虚拟模型、routing/rewrite rules、
  budgets、web search、artifacts、Radius MCP；底层由 OpenRouter 等承接，不是 Earendil 自研模型。
  Zeta 可把它当普通第三方 provider/MCP 评估，**不把商业服务写成核心依赖**，也不复制其品牌/端点。
- **不单独移入**：Pi 1.10 长 transcript 行复用（Zeta 已有自己的 reconciler，先 benchmark）；
  OSC 7577 program resume（Zeta 已有 `program-resume` 路径）；MCP 2026-07-28（Zeta 已支持）；
  codemode 图像生成/Radius 图像模型（等 codemode 立项后再评估）。
- **来源**：[Pi 1.10.0](https://pi.dev/changelog/releases/1.10.0)、
  [Pi 1.9.1](https://pi.dev/changelog/releases/1.9.1)、
  [Radius 发布文](https://earendil.com/posts/radius/)、
  [Radius 文档](https://radius.earendil.com/docs)、
  [Decision models](https://radius.earendil.com/docs/decision-models)。

## Version and release gate (2026-12-07)

- The current release line is **1.5.x**. **1.5.32** (2026-12-17) and Zeta
  Terminal **v1.5.27** (2026-12-17) are the latest published releases. IDE
  (`@linxiraos/ide` 1.5.20) and Terminal remain on their own lines and are not
  bumped by a Zetacode patch.
- **Clean default branch gate (ADR-0161, 2026-12-18):** Before 1.6.0 is tagged,
  rebuild `main` as owner-only history preserving Zeta's own commits, archive
  the predecessor history on `archive/upstream-pre-2.0`, keep old tags/releases
  immutable, and land the root `BRANCHES.md`. 1.6.0 releases from the rebuilt
  clean `main`.
- **1.6.0 (scope resolved by ADR-0162, 2026-12-18):** MyGo native-frontend
  completion (P2–P6) plus Zeta feature hardening on the MyGo/TSP line; owner
  must confirm `--owner-confirmed-1.6.0` and record the decision. Keep the
  Linux/Windows packaged Zeta Terminal host matrix and open SDK/wire evidence
  in [TSP acceptance](./tsp-acceptance.md). Team/cross-agent collaboration and
  the full prettier TSP upgrade are deferred to 2.0, which comes later.
- **1.6.0 batch note (2026-12-22):** owner scheduled the Terminal 1.6.0 UI/packaging batch (ADR-0186 / REQ-269): remove the permanent left sidebar in favor of a Wave-style right widget rail and compact custom chrome; split System Info and Resource Manager with calendar/clock, history, Ctrl-hold pause and permission-aware process termination; make the Files tree follow the current tab's first terminal cwd across Nu/Bash/Zsh/Fish/Pwsh and Zeta Code cwd changes; ship a thin Terminal host that manages its own binaries itself (GitHub Release or npm, both built in), with per-agent ACP npm components on demand; the full-family bundles are superseded by the 2026-12-26 owner decision. Publication still follows owner tag and clean-history gates.
- **1.6.0 batch note (2026-12-21):** adds the bilingual MyGo guide/Help/About
  and native shell/runtime/packaging completion, Slack dual-entry bindings
  (ADR-0182) plus browser OAuth login (REQ-265/266), complete Team mode
  lifecycle/controls/model-thinking/teacher support (ADR-0184 / REQ-268), and
  completed ADR-0180/ADR-0183 surface unification (single-Serve ownership,
  same-origin Stats `/stats/`, `/settings`, backend-owned tabs operations,
  event/invalidation reverse control, shared tokens/theme with default
  `system`, REQ-259/267). Cross-agent collaboration features beyond Team mode
  and the full stronger TSP upgrade remain 2.0 candidates per ADR-0162.
- **2.0 release-train replan (2026-12-26):** The 1.5.x line continues as the product line. The owner moved ADR-0128, ADR-0092, ADR-0094, ADR-0114 and ADR-0147 into the next 1.5 batches instead of holding them for 2.0; Team projects/modules/roles, identity layers, persona packs, private-DM memory scopes and the preset roles land behind 1.5 tests and docs. Rich agent output (safe rich Markdown, unified media attachments, the opt-in `present` HTML report) also lands on 1.5. 1.6.0 remains the MyGo/TSP completion plus the clean-history gate (ADR-0161/0162); 2.0 starts after 1.6.0 acceptance and ships the complete stronger TSP and cross-agent collaboration. Release cadence is evidence-driven: the 2026-11/12 sample averages roughly 36 lines per commit and 40 commits per release, so 1.5.x patch trains stay small (fixes + one coherent feature slice) and 2.0 is planned from the measured line rate, not from a fixed date.
- The root `check` job is **Lint & type check**. It runs the release guards and
  ordinary-run workspace checks without building the retired renderer. See
  [the workflow](../.github/workflows/ci.yml).

## Notes

- Implement product work and eligible upstream behavior in Zeta-owned files
  with Zeta tests. `document/upstream-sync.md` records historic integration
  baselines. `document/upstream-manual-implementations.md` records current intake.
- **2026-11-05 审计记录（删掉的条目及其理由；roadmap 只留未建计划）**：
  - **被新裁决取代**：2026-10-15/16「`zetawork` 是唯一桌面应用」两段裁决整段删除 —— 由 2026-11-05
    渲染器裁决取代（zetawork / desktop 暂挂，渲染器 `web-app/`，`packages/coding-agent/src/server/studio-web-app.ts`）。
  - **已交付/已解决（删除；已有 Shipped 行的标了 Shipped）**：跨工作区多主代理消息（Agent mesh，`packages/coding-agent/src/mesh/`，
    见 Shipped 行）、long-term tracking 缓存契约（`packages/coding-agent/src/prompts/tools/tracking.md`
    的 Cache ordering / Sanctioned delivery path 段；原文已明示"no enforcement point"，这是设计而非缺口）、
    模型侧崩溃度统计（`packages/stats/src/model-side.ts`）、`tea` 二期（`tools/tea-issue-pr.ts`）、
    已退役的 `pi-messenger` 插件（ADR-0158 已删除源码/发布链）、rail 拖拽
    （`@dnd-kit` 已接线 `web-ui/components/sidebar/SidebarProjectsList.tsx`）、
    Node 清理项 P3（`packages/omptype/package.json` 的 `engines` 只剩 `bun`；`run-ci.sh` 已无 `node -e`）、
    右栏 HTML 插件宿主（`packages/coding-agent/src/extensibility/plugins/panels.ts:178` 的 `html` 面板 +
    GUI `plugin_panels.rs`）、TTT About branding 与 TTT 小工具（vendored TTT 编辑器 2026-10-16 退场，
    包名 2026-10-17 由 termide 的编辑器入口接手，见 `editor/npm/`；PDF Viewer 已交付，见 Shipped）、
    许可分层（已定稿：`LICENSE` 分层声明、`README.md:386`、
    `scripts/check-license-map.ts`；整仓 AGPL 需先替换 `crates/pi-natives` 的 CDDL `inferno`）。
  - **裁定不做**：Reasonix 12 片（2026-10-30 用户裁决）；面板集里的 Notebook / Stencil Git 图 /
    Vim-Emacs 兼容层 / Docker Manager / Go Test Runner；Node 残留 P0（web-ui 的 Next Bun adapter）
    与 P1 的 desktop Node staging —— `web-ui/` 冻结、渲染器换成 `web-app/`、`desktop/` 暂停，前提消失。
  - **宿主消失**：会话多标签 C 片（`web-ui/` 冻结，`web-app/src/studio` 里没有标签实现）。
