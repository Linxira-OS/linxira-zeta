# Zeta Terminal fork (Wave snapshot)

This directory is Zeta's fork of Wave Terminal. It is an independent product
unit, not a member of the root Bun workspace and not part of the current Zeta
release, packaging, npm, or CI publication chain.

## Provenance

- Upstream: `wavetermdev/waveterm`
- Snapshot: `waveterm-main.zip`, upstream commit `9f1c9670d407be3b93cf090319a63ef30bf54d0e`
- Imported: 2026-11-23
- Upstream package version at import: `0.14.5`
- License: Apache-2.0 (`LICENSE`); upstream `NOTICE` is preserved verbatim
- No upstream Git history is present in this snapshot; upstream sync is by a
  named snapshot/tag and a reviewed import, never by rewriting this tree's
  history.

## License and issue-reporting policy

Because this is an Apache-2.0 fork:

1. All Zeta changes remain under Apache-2.0 and must retain `LICENSE` and
   `NOTICE`; modified files carry a short Zeta modification notice where the
   change is material.
2. **Report every problem found while adapting this fork to Zeta maintainers
   first. Do not open upstream issues, pull requests, discussions, or security
   reports for Zeta-specific changes.** If an issue is confirmed to be a
   genuine upstream defect, a Zeta maintainer decides whether and how to
   contact upstream.
3. Do not remove copyright, attribution, or third-party notices from vendored
   dependencies.

## Scope of the fork

Planned Zeta-owned changes, in order:

1. Resources and product identity: Zeta Terminal logo (Zeta mark in a terminal
   frame), icons, About/help/onboarding links to the Zeta repository and site.
2. Simplified Chinese localization: typed `en`/`zh-CN` catalogue under
   `frontend/i18n`, starting with About, Help, and settings entry labels.
3. ACP-first agent surface: launch `zetacode acp`, keep a TSP page as an optional
   right-side surface instead of porting Wave AI.
4. Linux + Windows builds only in this phase; macOS is deferred. Separate CI,
   lockfile, artifacts, and `zeta-terminal-v*` tag namespace.
5. Shell policy: Nushell recommended; Bash/Fish on Linux; PowerShell 7+ on
   Windows; Windows PowerShell 5.1, `cmd.exe`, and per-window shell UI work
   tracked separately.

Until release/publish work starts, this directory is excluded from brand
scanning as a vendored upstream snapshot. It now has a root-owned CI entry
(`.github/workflows/terminal-ci.yml`) for its frontend and Go tests, and an
independent release train (`.github/workflows/terminal-release.yml`) on the
`zeta-terminal-v*` tag namespace. See
`document/adr/0097-wave-terminal-fork.md`, `document/adr/0100-terminal-product-line-work-studio-retirement.md`
and REQ-149.

## Modification log

| Date | File | Change |
|---|---|---|
| 2026-11-23 | `terminal/README.md` | Added the Zeta fork notice (`ZETA-FORK.md`, no-upstream-report policy). |
| 2026-11-23 | `terminal/ZETA-FORK.md`, `terminal/AGENTS.md` | New Zeta fork metadata; upstream source unchanged. |
| 2026-11-24 | `frontend/app/view/term/term.tsx`, `termwrap.ts` | Removed the hidden overview-ruler reservation and force a full refresh/atlas clear after resize or renderer changes; targets the right-edge stale-cell artifacts. |
| 2026-11-24 | `frontend/app/view/term/termwrap.ts` | Do not scroll-to-bottom or serialize scrollback for alternate-screen TUIs; avoids viewport jumps and idle memory churn on large full-screen frames. |
| 2026-11-24 | `assets/zeta/*`, `build/icons/*`, `build/icon.ico`, `assets/appicon-windows.*`, `frontend/app/asset/logo.svg` | New Zeta Terminal mark: Zeta LZ logo inside a terminal window frame; generated PNG/ICO sizes. |
| 2026-11-24 | `frontend/i18n/*`, `frontend/app/modals/about.tsx`, `frontend/app/view/helpview/*`, `frontend/app/view/waveconfig/waveconfig-model.ts` | Typed `en`/`zh-CN` catalogue; About, Help, and settings labels/links moved to it. |
| 2026-11-24 | `frontend/app/{modals,element,onboarding,aipanel}/*`, `README.md` | User-visible About/help/onboarding/docs links now point at the Zeta repo, Zeta docs, or Zeta website instead of Wave upstream. |
| 2026-11-27 | `frontend/app/view/waveconfig/shellsettings.tsx` | Windows shell picker now offers Nushell, the detected Git Bash, and PowerShell 7; POSIX keeps Nu/Bash/Zsh/Fish, so the full matrix is reachable without typing a path. |
| 2026-11-27 | `package.json`, `package-lock.json`, `electron-builder.config.cjs`, `Taskfile.yml` | Product identity set to `zeta-terminal` / `Zeta Terminal` / `so.linxira.ZetaTerminal`; Linux deb/rpm/snap/AppImage/pacman package name is now stable as `zeta-terminal`. |
| 2026-11-24 | `pkg/wconfig/defaultconfig/settings.json` | Default browser page points at the Zeta terminal path; telemetry defaults off; Wave AI button/cloud modes hidden. |
| 2026-11-24 | `pkg/util/shellutil/shellutil.go`, `pkg/shellexec/shellexec.go` | Nushell detection/version; Windows prefers `nu` then `pwsh` 7+, never falls back to PowerShell 5.1; empty/legacy shell gives an actionable error. |
| 2026-11-24 | `frontend/app/view/waveconfig/{shellsettings.tsx,waveconfig-model.ts,waveconfigenv.ts,waveconfig.tsx}` | General settings gets a visual shell picker; labels/visual/raw tabs localized. |
| 2026-11-24 | `.github/workflows/terminal-ci.yml` (root) | Migrated Terminal's active checks out of the ignored nested `.github` tree: Linux/Windows frontend typecheck/tests, Linux Go tests/build, Windows shell-package test. Upstream release workflows remain intentionally unmigrated. |

| 2026-11-28 | `cmd/server/main-server.go`, `pkg/wshrpc/wshserver/wshserver.go`, `pkg/telemetry/telemetry.go`, `frontend/app/onboarding/onboarding.tsx`, `frontend/app/aipanel/telemetryrequired.tsx`, `docs/docs/telemetry.mdx` | Disabled, not deleted, the upstream telemetry paths: a package boundary constant makes `IsTelemetryEnabled()` false and `RecordTEvent`/`UpdateActivity` no-ops, loops and send RPCs guard on it, onboarding shows a disabled checkbox, and the Wave AI telemetry button is inert. |
| 2026-11-28 | `pkg/aiusechat/**`, `pkg/wconfig`, `frontend/app/aipanel/**`, `frontend/app/view/waveai`, `frontend/app/view/aifilediff`, `schema/waveai.json`, `README.md` | Removed Wave cloud AI end to end: provider backends, commands, config schema/modes, block view, file-diff view, BYOK/telemetry/feedback UI. The ACP panel (`useacpchat`, `AgentService`, `pkg/acp`) remains and is the Zeta agent surface. |
| 2026-11-29 | `pkg/acp/command.go`, `pkg/blockcontroller/agentcontroller.go`, `pkg/service/agentservice/panel.go` | npm-generated `zetacode.cmd` launchers resolve to bun/node + the bundled `dist/cli.js` ACP payload instead of being rejected as script wrappers; foreign launchers still fail closed. |
| 2026-12-02 | `frontend/app/view/webview/{webview.tsx,webview.scss,browser-tabs.ts}` | Added a real browser tab strip per web block: add, switch, close, drag-reorder, persisted per block in local storage, with the active URL kept in block meta for older clients. |
| 2026-12-02 | `emain/emain-platform.ts`, `emain/emain-window.ts`, `electron-builder.config.cjs`, `pkg/wavebase/wavebase.go` | Local and packaged data now live under `zeta-terminal` (`zeta-terminal-dev` for dev): Electron runtime, config, data, caches, and cleanup tasks no longer read or write `waveterm`/`waveterm-dev`; the window/taskbar icon uses `assets/zeta/zeta-terminal-*` and the Windows AppUserModelID is `so.linxira.ZetaTerminal`. |
| 2026-12-02 | `frontend/app/onboarding/*`, `frontend/app/aipanel/aipanel.tsx`, `frontend/i18n/index.ts` | Onboarding links the Zeta repository and GitHub Discussions instead of the upstream Wave repo/Discord; the fake log example names the Zeta dev log path. |
| 2026-12-02 | `frontend/app/theme.scss`, `frontend/tailwindsetup.css`, `frontend/app/onboarding/onboarding-common.tsx` | Product palette switched from Wave green to the Zeta mark's cyan/coral: accent, hover, error, background, and onboarding gradient. |
| 2026-12-02 | `frontend/app/element/zeta-ai-icon.tsx`, `frontend/app/tab/*`, `frontend/app/aipanel/*` | AI toggle and panel use the Zeta Z mark instead of the upstream sparkle. |
| 2026-12-02 | `pkg/wconfig/defaultconfig/settings.json`, `pkg/util/shellutil/shellutil.go`, `pkg/blockcontroller/blockcontroller.go` | Fresh profiles open the Zeta repository, WebGL is off by default for stable text shaping, and PTYs advertise `PI_TUI_NATIVE=1` so upstream OMP takes its TSP path. |
| 2026-12-02 | `frontend/app/tab/`, `pkg/wcore/` | The workspace picker uses the tintable Zeta mark as its default, including workspaces saved with the former Wave default. |
| 2026-12-02 | `frontend/app/view/term/` | Empty TSP conversations center the welcome and multiline composer over the character aquarium. Conversations with history keep the composer below the scrollable messages. |
| 2026-12-02 | `frontend/app/view/term/` | Clipboard images load previews asynchronously. Opening annotation reuses the image source, and selection and drawing update at most once per frame. |
| 2026-12-03 | `frontend/app/view/term/tsp/` | Nearby fish steer toward food. The tank adds swaying kelp, rock beds, rising bubbles and surface ripples. |
| 2026-12-03 | `frontend/app/view/term/`, `frontend/app/view/tspview/`, `emain/emain-tabview.ts` | TSP surfaces own keyboard focus. Explicit clipboard events deliver paste contents, model controls stay interactive, and live subagent rows link to their activity pages. [ADR 0110](../document/adr/0110-tsp-surface-input.md). |
| 2026-12-03 | `frontend/app/view/term/tsp/` | Resume project groups show the working path and conversation count, with keyboard and pointer access to older conversations. |
| 2026-12-03 | `frontend/app/view/term/` | Local Windows panes carry TSP reply escape bytes in Unicode input records so ConPTY preserves the handshake and addressed input. |
| 2026-12-03 | `electron.vite.config.ts`, `tsconfig.json`, `electron-builder.config.cjs` | Resolve main, preload and renderer imports using the Terminal TypeScript paths. Keep the Apache license and attribution notice in packaged builds. |
| 2026-12-03 | `frontend/app/view/term/tsp/`, `frontend/app/view/tspview/`, `frontend/app/app.tsx`, `emain/`, `frontend/types/`, `pkg/waveobj/` | Fold consecutive tool calls into one expandable group with live target and line counts, publish theme tokens and transparency, and return committed transcripts to the tail while preserving manual scroll. Dialogs own foreground input and covered content is inert. A retained page gains one split owner, closable pages report `gone`, and the Windows reload chord defers to a focused TSP field. [ADR 0111](../document/adr/0111-tsp-surface-presentation.md). |
| 2026-12-03 | `frontend/i18n/index.ts`, `frontend/app/view/term/tsp/renderer.css` | Added close, page, tool-group and line-count copy in both catalogues, and container-query layouts for narrow pickers, Git toolbars and slash descriptions. |
| 2026-12-03 | `frontend/app/view/term/tsp/{host.ts,host-registry.ts,mount.tsx,renderer.tsx,renderer.css}`, `frontend/app/view/tspview/tsp-view.tsx`, `frontend/app/app.tsx` | Split pages have one owner: the source cannot activate a covered inline tab or a detached page, a late host and a released page retry their claim, and a split only closes an empty pane after the page was live. A closed page is not resurrected from a queued frame. Detached views implement `giveFocus`, and the Windows reload chord recalibrates its focus guard from the active element. Provider avatars use initials, unknown decorative icons no longer become a dot, and action buttons paint in ANSI as well as TSP. |
| 2026-12-03 | `frontend/app/view/term/tsp/{renderer.tsx,renderer.css}`, `frontend/i18n/index.ts` | Pickers, settings, dialogs, app-screen overlays and closable pages carry a move grip next to their close control. Dragging translates the panel with pointer capture inside the Terminal window, clamped to the viewport; a double-click on the grip resets it and the grip does not trigger the panel's click action. |
| 2026-12-03 | `frontend/app/view/term/tsp/renderer.css`, `frontend/i18n/index.test.ts` | Picker/Git list rows and expanded tool groups get table separators, and pickers/prefs get a header rule. Added a locale-switch/subscriber test so an upstream merge cannot silently freeze Terminal copy. |

| 2026-12-03 | `frontend/app/view/term/term-model.ts`, `frontend/i18n/index.ts`, `pkg/acp/bundled.go`, `pkg/util/shellutil/shellutil.go`, `pkg/blockcontroller/blockcontroller.go`, `pkg/service/agentservice/panel.go`, `pkg/wconfig/`, `electron-builder.config.cjs` | Terminal settings now switch agent rendering (TSP/TUI via `PI_TUI_NATIVE`) and language (English/中文, system-detected on first run). The app prefers a bundled `zetacode` in `resources/` or beside the executable before PATH, and the packager ships it. |
| 2026-12-06 | `electron-builder.config.cjs`, `build/linxira-zeta-terminal.desktop`, `.github/workflows/terminal-release.yml`, `pkg/wconfig/settingsconfig_test.go` | Linux packaging pins the Zeta icon set, ships a stable `.desktop` entry and PNG icon beside the archives, and adds Linux AppImage and Windows NSIS assets; NSIS creates the desktop shortcut. The default `agent:renderer: "tui"` is now guarded by a config test. |
| 2026-12-06 | `pkg/util/shellutil/shellutil.go`, `pkg/blockcontroller/blockcontroller.go` | Local PTYs and swap tokens share one terminal environment helper. TUI mode now exports `TSP_ENABLE=0` (plus `PI_TUI_NATIVE=0`, `ZETA_AGENT_RENDERER=tui`) so generic TSP SDK guests never probe TSP; explicit TSP mode exports `1`/`tsp`/`1`. The token no longer duplicates the renderer contract. |
| 2026-12-08 | `mygo-trial/` | Added a separately built system WebView trial using the current React/TSP renderer, a private loopback bridge, and an isolated `wavesrv` profile. Electron remains the default. |
| 2026-12-10 | `mygo-trial/`, `scripts/package-terminal-mygo.ts`, `terminal/build/installer-mygo.nsi`, `.github/workflows/terminal-release.yml` | MyGo is the default 1.5.25 host: 18 MB Go binary + `dist`, Windows zip/NSIS, Linux zip/tar.zst, no MSI. The release workflow builds and packages it instead of electron-builder. |
| 2026-12-10 | `frontend/app/view/webview/webview.tsx`, `frontend/app/view/preview/preview-model.tsx`, `frontend/types/custom.d.ts`, `emain/preload.ts`, `frontend/i18n/index.ts` | Host-aware fallbacks: web blocks open managed MyGo windows (no in-page Chromium), text previews hand off to zetaide, other formats open in a managed window; Electron keeps the original paths. |
| 2026-12-08 | `pkg/acp/bundled.go` | Installed Terminal opens the Agent shipped in its Electron resources directory, including when `wavesrv` runs from the unpacked app archive. |
| 2026-12-16 | `frontend/app/view/pane/*`, `frontend/app/{tab/tabcontent.tsx,store/global.ts,store/keymodel.ts,block/blockregistry.ts}`, `pkg/wcore/{block.go,layout.go,layout_test.go,pane_test.go}`, `pkg/wshrpc/*` | Layout leaves are Pane blocks owning browser-like tabs in `SubBlockIds`; legacy leaves migrate once, splits create new panes, and new blocks open as tabs in the focused pane. Starter/new-tab layouts wrap initial blocks in Pane containers. [ADR 0154](../document/adr/0154-terminal-panes-and-settings-ownership.md). |
| 2026-12-16 | `frontend/app/{modals/settingsmodal.tsx,workspace/widgets.tsx,view/waveconfig/*,store/app-language.ts,store/global.ts,store/keymodel.ts,onboarding/*}`, `pkg/{wconfig,acp,blockcontroller,service/agentservice}/*`, `frontend/app/workspace/workspace.tsx` | Settings open as a standalone modal, language is a global `app:language` setting with onboarding switches and agent sync, agent rendering moved to General settings, ACP mounts lazily, and the starter layout drops web/preview placeholders. |
| 2026-12-17 | `pkg/util/shellutil/shellutil.go`, `pkg/blockcontroller/blockcontroller_test.go`, `pkg/util/shellutil/terminalenv_test.go`, `frontend/app/view/term/tsp/{protocol,el}.ts`, `cmd/test-conn/testutil.go`, `mygo-trial/{go.mod,go.sum}` | TSP identity cleanup: PTYs export `TERM_PROGRAM=zetaterm` and `TSP_ENABLE` (replacing `TERN_TSP`), protocol docs name Terminal Surface Protocol, and MyGo is pinned to beta.13. |
| 2026-12-16 | `mygo-trial/{main.go,browser.go,preload.js}`, `frontend/app/view/webview/{webview.tsx,webview.scss}`, `frontend/app/view/pane/pane.tsx`, `frontend/app/store/surface-visibility.tsx`, `frontend/types/custom.d.ts`, `frontend/i18n/index.ts`, `frontend/app/view/waveconfig/shellsettings.tsx` | MyGo hosts web-block tabs as native system WebViews (WebView2/WebKitGTK) layered at the pane's DOM rect, with tab strip/address bar, tab-switch visibility, renderer-reload cleanup, error/retry state, and browser-engine status in settings. A Pane visibility context hides native views when their tab is inactive. |
| 2026-12-17 | `frontend/app/store/global.ts`, `frontend/app/view/pane/pane-ops.ts` | Sidebar widgets and other `createBlock` calls open a new Pane block inserted into the layout tree (side-by-side panes) instead of adding an inner tab to the focused Pane; explicit `+` tabs remain. Supersedes the focused-tab behavior of ADR-0154 per ADR-0157. |
| 2026-12-18 | `mygo-trial/{main.go,native_mode.go,native/**}` | Native Go/MyGo Terminal shell (ADR-0160): workspace/tab/pane shell, native terminal `Conn` + pre-VT TSP splitter, native TSP v1 host + renderer, browser surface/tab manager with `webtab*`/`webselector` RPCs on the `electron` WSH route, native panels/settings/preview, and `-legacy-webview` P1 rollback. MyGo gaps are recorded in `document/mygo-upstream-gaps.md`. |
| 2026-12-18 | `mygo-trial/native/{shell,widgets,wavesrv}`, `mygo-trial/{tab_order,workspace_actions}_test.go` | P2 window/pane/tab interaction and polish batch: persisted sidebar resize/collapse, draggable pane splits with keyboard/double-click reset and layout persistence, tab drag reorder/middle-click close, native window menu bar and active-workspace title sync, workspace create/rename/delete with context menus and inline/double-click rename, tab rename via F2/double-click/context menu, active workspace/tab/pane distinction, and real-wavesrv RPC coverage. |
| 2026-12-18 | `mygo-trial/native/{theme,panels,browser,shell,wavesrv}`, `mygo-trial/native/wavesrv/client_test.go`, `mygo-trial/native/browser/manager_test.go`, `mygo-trial/native/panels/panels_test.go`, `mygo-trial/native/shell/shell_test.go` | P4/P5 native polish batch: custom ink/slate + periwinkle-blue light/dark themes applied through MyGo `SetThemes` (no logo cyan/coral gradient), directory preview backed by the native file tree with parent navigation and file opening, browser tab drag-reorder/context menu/close-others, settings filter input, Cmd+1..9 tab shortcuts and top-level close-others, TSP surface theme synchronization, and TSP `web` nodes opening native web blocks via WSH `createblock`. |

When further JavaScript, Go, build, or asset files are modified, add one row per
material change and keep the upstream `LICENSE`/`NOTICE` intact.

## Upstream sync

- Import a fresh upstream snapshot and record its commit/version here.
- Re-apply Zeta changes on top; do not run an unreviewed textual brand sweep.
- Run the fork's own tests and the Zeta license/brand policy checks.
- Never push Zeta changes to the upstream repository without the owner's
  explicit instruction.
