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

## Modification overview

See [`ZETA-MODIFICATIONS.md`](./ZETA-MODIFICATIONS.md) for the broad change
areas and the per-file one-line notice policy. This file remains the detailed
chronological log.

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
| 2026-12-18 | `mygo-trial/native/{theme,panels,shell,tsp,widgets}` | P6 native UI visual pass: VS Code Dark+/Light+ palette anchors and coherent semantic light/dark tokens, layered sidebar/toolbar/card/overlay/inset surfaces with adaptive shadows, classic VS Code terminal ANSI palettes, and contrast/luminance theme tests. |
| 2026-12-21 | `mygo-trial/guide/*`, `mygo-trial/native/shell/{guide.go,menu.go,view.go,interactions.go,app.go}`, `scripts/package-terminal-mygo.ts`, `build/installer-mygo.nsi` | Added the short English + Simplified Chinese user guide, embedded it in the native host and packaged it under `docs/`; native Help -> User Guide (`F1`) opens a Markdown dialog with an English/简体中文 toggle. |
| 2026-12-21 | `mygo-trial/native/{i18n,shell,panels}`, `mygo-trial/native/shell/{settings_integration.go,pane_actions.go,preview_integration.go}` | Native shell P0 foundation: en/zh-CN i18n synced to `app:language`, Settings menu/shortcut with typed sectioned controls, Help/About, native sysinfo/processviewer/tips/help views, sidebar and New Block actions for terminal/browser/preview/settings/help, and localized chrome/fallback copy. |
| 2026-12-21 | `mygo-trial/native/{shell/block.go,shell/tsp_integration.go,term,tsp}` | Runtime contract hardening: TSP hello feature negotiation and Windows ConPTY reply framing, visibility/reduced-motion propagation, terminal scrollback/inline-image config precedence, transient `/wave/file` retries and exit status, native TSP image viewer, closable surface controls, detached-surface filtering, and `zeta-input` key forwarding (unimplemented annotator/styles/font/scroll not advertised). |
| 2026-12-21 | `mygo-trial/{cdp.go,cdp_test.go,native/browser/*,README.md}`, `scripts/{package-terminal-mygo.ts,check-mygo-pin.ts}`, `build/installer-mygo.nsi` | Browser CDP hardening (delayed target polling, cross-block claims, duplicate/foreign target disambiguation, configurable loopback-checked port), packaged payload/CLI/version validation plus docs/prerequisite staging, installer prerequisite guidance, and REQ-245 MyGo upstream-pin preflight (Terminal release line remains dormant under ADR-0163). |
| 2026-12-21 | `mygo-trial/native/{shell/{app.go,view.go,block.go,tsp_integration.go,i18n},i18n/*}` | Native detached `view:"tsp"` page blocks with late host binding, Attach/Release page lifecycle, owner/unbound/closed states, key forwarding, close control and ever-live auto-close; stateful per-host/page `tsp.Renderer` preserving disclosure/menu/picker state across streamed frames; localized TSP tab/detach/page/image-viewer chrome. |
| 2026-12-21 | `mygo-trial/native/tsp/*`, `document/mygo-upstream-gaps.md` | TSP IME composition reducer and host-echo suppression: preedit suppresses edit/change frames, commit emits one minimal diff, pending host frames defer during composition, stale echoes ignored, selection/cursor and per-node editor state persist across document revisions; documented pinned MyGo composition API limits. |
| 2026-12-21 | `mygo-trial/native/{term/*,wavesrv/*,shell/*,i18n/*}`, `mygo-trial/guide/*` | Terminal UX parity: MyGo keybinding adapters for Ctrl+Shift+C/V, Ctrl/Cmd+K clear, Shift+Enter newline and `term:copyonselect`/`term:shiftenternewline` config; connection picker (`Cmd/Ctrl+G`) + durable/restart/job-status controls and RPC wrappers (`blockjobstatus`, `fileread`/`filewrite`, `wsh://` remote URI); `Cmd/Ctrl+I` refocus, `app:disablectrlshiftarrows` guard, and Ctrl+Shift+S split chord; bilingual tips/guide shortcuts updated. |
| 2026-12-21 | `scripts/{package-terminal-mygo.ts,check-mygo-pin.ts,packaging/zip.ts}`, `build/installer-mygo.nsi`, `mygo-trial/README.md` | Packaging hardening: reject Bun/wrapper CLI shims and probe the staged standalone CLI before zipping; verify payload/CLI/version/manifest consistency; bundle pinned-SHA-256 MyGo `libghostty-vt` beside the host (no runtime download); preserve Linux zip executable bits; optional `--skip-installer` zip-only acceptance; installer installs `ghostty-vt.dll`; Terminal CI builds MyGo and runs packaging/pin checks. |
| 2026-12-22 | `scripts/package-terminal-mygo.ts`, `scripts/package-terminal-mygo.test.ts`, `terminal/build/installer-mygo.nsi`, `.github/workflows/terminal-release.yml`, `terminal/README.md`, `terminal/mygo-trial/README.md` | 1.6.0 packing rules (ADR-0186): `--variant full` (default) bundles the MyGo host with matching `zetacode` CLI and `zetaide` binary (`zetacode[.exe]`/`zetaide[.exe]`), validated as target-platform standalone executables (CLI version-checked, `zetaide` not executed); `--variant pure` produces Terminal-only archives with `-pure` suffix and no CLI/IDE/NSIS dependency (Windows pure zip-only). `dist/bin` is filtered to the target platform only, and Electron-only `dist/main`/`dist/preload` are no longer packaged. NSIS full installer installs and uninstalls both `zetacode.exe` and `zetaide.exe`; Linux release produces full plus pure zip/tar.zst; docs describe full/pure and Arch system-package choices. |

| 2026-12-22 | `mygo-trial/native/{sysmon/*,shell/{view.go,block.go,browser_integration.go,preview_integration.go,system_info_view.go,resource_manager_view.go,pane_actions.go},widgets/*,i18n/*}`, `mygo-trial/guide/*` | 1.6.0 polish: standardized tile/page close controls (System Info, Resource Manager, Help/Tips/Settings, terminal, preview, browser; Git already had one), themed menu icons and platform-aware shortcuts (`ui.Cmd`/`ui.ShortcutText`; terminal paste uses Cmd+V on macOS and Ctrl+Shift+V elsewhere); Windows CPU sampling falls back to PDH per logical processor, WMI reports physical/logical topology and SMT, Linux topology comes from sysfs; System Info switches Cores/Threads views; GPU selection prefers hardware adapters over virtual displays and uses driver-registry VRAM when available; `Updated` follows the seconds preference; the first-run welcome has an extensible language dropdown that switches the shell and persists `app:language`. |

| 2026-12-22 | `mygo-trial/native/{browser/*,shell/{browser_integration.go,pane_actions.go,system_info_view.go,guide.go,pane_actions_test.go,system_info_view_test.go},i18n/*}`, `mygo-trial/guide/*` | Browser blocks now open `web:defaulturl` (Zeta repository by default), seed persisted blank tabs, and use the homepage for new tabs; address-bar searches use Bing for Chinese and Google for English unless `web:defaultsearch` is custom. System Info hides unavailable GPU fan/temperature cards by default with a context-menu override persisted in `sysinfo.json`; welcome gained a locale dropdown. Tests cover homepage metadata, locale search templates, and sensor visibility. |

| 2026-12-22 | `mygo-trial/native/shell/{preview_integration.go,preview_integration_test.go}`, `pkg/util/shellutil/{shellutil_nu_test.go,shellintegration/shell_runtime_test.go}` | Files/Preview header no longer collapses the shell root to `.`: it shows the root basename and real parent path, with the full path as tooltip. Added shell-runtime OSC 7 checks for Git Bash and PowerShell 7, plus the common shell-path detection matrix (bash/zsh/fish/pwsh) so per-shell cwd support stays explicit. |

| 2026-12-22 | `mygo-trial/native/{term/osc_notify.go,term/conn.go,shell/{block.go,chrome_actions.go,view.go,app.go,interactions.go},i18n/*,widgets/icons.go}`, `packages/coding-agent/src/tools/{ask.ts,bash-interactive.ts}`, `pkg/wconfig/settingsconfig.go` | Native desktop notifications: OSC 9/OSC 99 are parsed before VT/TSP, turned into MyGo system notifications with bounded/base64/chunk-safe handling, controlled by `term:desktopnotifications`, and branded as zetacode; top chrome gained platform window controls, search, command palette, settings/notification actions, and a hover add panel after the tabs. |
| 2026-12-22 | `pkg/{resourcecontrol/*,blockcontroller/{blockcontroller.go,shellcontroller.go,durableshellcontroller.go},shellexec/*,service/blockservice/blockservice.go}`, `mygo-trial/native/{shell/{resource_panel.go,app.go,view.go,resource_panel_test.go},i18n/resource_18.go}`, `mygo-trial/native/widgets/{tab_animation.go,tab_animation_test.go,tab_indicator_test.go,widgets.go}` | ADR-0187 resource scopes and hover limits: controller status carries shell pid and enforced caps; local Linux uses user systemd scopes and Windows uses Job Objects; native tabs show aggregated process-tree CPU/RSS and a per-terminal limit editor with restart-required handling. ADR-0186 tab motion: MyGo springs/colors slide the active indicator and animate big/pane tab hover, icons and close controls under reduced motion. |
| 2026-12-22 | `mygo-trial/native/{shell/{notes_view.go,notebook_view.go,notes_notebook_meta.go,kanban_view.go,canvas_view.go,database_*.go},i18n/{i18n_docs.go,database_16.go}}`, `mygo-trial/guide/*` | ADR-0188 local document views: Markdown Notes, versioned Notebook cells, Kanban columns/cards, bounded Canvas scenes, and a read-only fixed-argument SQLite explorer. All persist bounded block metadata only, recover malformed data safely, and are registered in the add panel and command palette. |
| 2026-12-23 | `mygo-trial/native/{tsp/{render,render_text}.go,shell/app.go}`, `mygo-trial/{native_host.go,native_mode.go,native_host_test.go,native/i18n/i18n.go}` | MyGo TSP right-click selection: non-clickable plain/RichText nodes are Selectable, Markdown keeps native Copy/Copy as Markdown, and clickable tree/picker rows retain their action routing. Tray now exposes Refresh/Restart/Stop backend control; closing a window with running terminals shows a Hide-to-tray / Keep-open confirmation. `HasRunningTerminals` reads cached controller/job status. |
| 2026-12-23 | `mygo-trial/native/shell/{remote_ssh.go,remote_ssh_test.go,app.go,view.go,menu.go,chrome_actions.go}`, `mygo-trial/native/i18n/i18n.go`, `mygo-trial/guide/*` | ADR-0195 Remote SSH MyGo entry: command palette/menu/add-panel dialog lists `zetacode remote list --json` via the bundled CLI and opens a terminal block running `zetacode remote attach <host>` through the managed loopback SSH tunnel; remote serve owns the session. Added English/Chinese UI copy and guide sections. |
| 2026-12-23 | `mygo-trial/native/{gitops/gitops.go,gitops/gitops_test.go,shell/remote_ssh.go,shell/remote_ssh_test.go}`, `pkg/blockcontroller/{shellcontroller.go,blockcontroller_test.go}`, `packages/coding-agent/src/{remote/registry.ts,commands/remote.ts}`, `packages/coding-agent/test/remote/remote-ssh.test.ts` | Remote SSH/Git follow-up: `gitops.Status` trims the `rev-parse --show-toplevel` newline before every later git call (Windows `ERROR_DIRECTORY` fix); MyGo's Remote SSH attach block now uses the `cmd` controller with an argv, the workspace cwd for project-scope hosts, and a clear CLI compatibility error; the managed tunnel carries `ssh.json`'s `keyPath` as `ssh -i` (list JSON still omits it); `cmd:shell=false` accepts spaced executable paths as direct argv. MyGo Remote SSH list/attach pin project-scope lookup to the workspace root instead of the process cwd. |
When further JavaScript, Go, build, or asset files are modified, add one row per
material change and keep the upstream `LICENSE`/`NOTICE` intact.

## Upstream sync

- Import a fresh upstream snapshot and record its commit/version here.
- Re-apply Zeta changes on top; do not run an unreviewed textual brand sweep.
- Run the fork's own tests and the Zeta license/brand policy checks.
- Never push Zeta changes to the upstream repository without the owner's
  explicit instruction.
