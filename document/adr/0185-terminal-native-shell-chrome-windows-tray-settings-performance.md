# 0185. Zeta Terminal native shell: Tern-inspired chrome, tear-out windows, tray lifecycle, settings catalog, and live performance

- **Status:** Accepted (owner direction recorded 2026-12-21)
- **Date:** 2026-12-22
- **Deciders:** Zeta owner
- **Links:** [ADR-0160](0160-terminal-native-go-ui.md), [ADR-0124](0124-terminal-1-5-25-mygo-host.md), [ADR-0105](0105-tsp-open-implementation.md), [ADR-0116](0116-tsp-zeta-host-not-tern-parity.md), [user guide](../../terminal/mygo-trial/guide/user-guide.md), [MyGo host README](../../terminal/mygo-trial/README.md)

## Context

The native MyGo shell (`terminal/mygo-trial/native/shell`) already renders
workspaces, tabs, panes, terminals, TSP and previews, but the product surface
was still far from a finished terminal application: the native menu bar and
title bar owned the window chrome, every window had one backend window, tabs
and pane tabs could not be torn out into new windows, there was no tray or
close-to-tray lifecycle, Settings showed raw `settings.json` keys, the starter
system block was a static summary rather than live metrics, and some dialogs
were capped by MyGo's default 560 DIP dialog width.

On 2026-12-21 the owner directed a complete Tern-inspired native UI pass:
reverse-engineer Tern where layout details were unclear, match its modern
design language and feature surface, keep TSP as-is, avoid visible AI-slop
styling, and run build/UI/functional verification primarily on Linux (built
with WSL, tested in the HY Hyper-V VM) so Windows-side automation cannot
disturb the host process.

## Decision

1. **Native chrome, Tern-inspired layout.** The native host keeps
   `mygo.App.SetMenu(nil)` and renders its own title/tab bar, sidebar, window
   controls, dialogs and overlays with MyGo widgets and shared `theme` tokens.
   Glass/acrylic surfaces are used only when MyGo reports vibrancy available
   and the user has not requested reduced transparency; otherwise solid theme
   surfaces apply. **2026-12-23 update:** MyGo frosted/acrylic materials are
   disabled for now; native chrome, rails and overlays use opaque theme
   surfaces until MyGo can render readable blur. Native menu definitions remain in `menu.go` as shortcut
   descriptors only and are not installed as an OS menu bar.
2. **Two-level tabs and multi-window tear-out.** Big tabs are workspace tabs;
   small tabs are pane children. Dragging a big tab outside the window or using
   **Move tab to new window** calls backend
   `workspace.MoveTabToNewWindow`; dragging a pane tab out calls
   `workspace.MoveSubBlockToNewWindow`. Both preserve tab/block OIDs and running
   controllers, create an unsaved destination workspace/window, update parent
   references, and clean an empty source workspace/window and `Client.WindowIds`
   when the last tab leaves. The native host owns one native window per backend
   window, opens moved windows at the drop position (clamped to the work area),
   and keeps the single-instance lock plus a second-instance focus/show path.
3. **Tray and lifecycle.** The host creates a tray icon from the bundled Zeta
   mark with Open, New Window, Settings, Start at login, Close to tray and Quit
   actions. Close to tray defaults on and persists in
   `<profile>/state/native-host.json`; Start at login defaults off and delegates
   to `mygo.App.SetOpenAtLogin` / `OpenAtLogin`; login launches start hidden in
   the tray when available. Closing the last window quits only when tray
   handling is unavailable or disabled. Sidebar layout preferences persist in
   `<profile>/state/shell-ui.json`.
4. **Human-readable Settings with live model catalog.** The gear button or
   `Ctrl+,` opens a width-bounded native settings dialog grouped into
   **Terminal** (General, Terminal, Browser) and **Zeta Code** (Agent, Models)
   with labels and descriptions; unknown raw keys are never rendered as
   settings rows. General exposes Start at login, Close to tray and language.
   Models calls backend `agent.ListModels` (`zetacode models --json --kind
   chat`) with a bounded command/request timeout, search, metadata chips and
   selector copy; failures render an actionable retry card, not a raw service
   error. When a matching `zetacode`/`zetacode.exe` sits beside the host
   executable, the host sets `ZETACODE_PATH` to prefer the bundled CLI over a
   system installation (explicit existing `ZETACODE_PATH` still wins). Help
   and About remain reachable without a menu bar via `F1`, the sidebar help
   block and the About button in the Help dialog.
5. **Live Performance block.** The starter system block is backed by the native
   `sysmon` package: real CPU usage/core/load, memory, GPU usage, VRAM, fan,
   temperature and a filterable process list on Windows and Linux when the
   platform exposes them. Unavailable metrics display as unavailable rather
   than fabricated values. Ending a process requires confirmation, protects the
   current Zeta Terminal process, and reports errors visibly. Windows PDH /
   CIM / `nvidia-smi` and Linux sysfs / hwmon / `nvidia-smi` probes are cached
   so the 1.5 s sampling loop does not spawn a probe process on every tick.
6. **Human default labels.** Default backend tab placeholders (`T1`, `T2`, …)
   render as the focused block kind (for example Terminal/终端, Performance/性能)
   or `Terminal N` for inactive tabs, while user-renamed tabs are unchanged.
   The default `Starter workspace` label is displayed localized in the sidebar,
   workspace badge and window title without rewriting the stored workspace.
7. **Verification and boundaries.** Builds and Go tests run in WSL against the
   Linux toolchain (`-buildvcs=false`, domestic Go proxy) and Linux UI/runtime
   checks run in the HY VM (Wayland for visual checks plus X11/XWayland for
   scripted clicks/typing and process/tray/window checks). TSP rendering and its
   contracts are not changed here. No upstream Tern or OMP code is imported;
   Tern is only a behavioral/reference layout source. Release/packaging rules
   (ADR-0163) are unchanged.

## Consequences

- `terminal/pkg/wcore/move.go` and `workspace.MoveTabToNewWindow` /
  `MoveSubBlockToNewWindow` become supported backend service methods used by
  the native host; tests cover the move/cleanup and parent update paths.
- Multi-window state is shared through `wavesrv` rather than a second
  client-side session store; terminal/controller continuity follows OID
  preservation.
- Settings and tray preferences now have explicit host-owned state files; no
  secrets or credentials are stored there.
- The native host requires a bundled `zetacode` CLI beside the executable (or
  `ZETACODE_PATH`/PATH) for the Models page; failure stays recoverable.
- Performance sampling adds background probes with bounded caching; platforms
  without metrics still degrade honestly.

## Alternatives

- **Keep the OS menu bar/title bar and only restyle content** — rejected: it
  cannot match the requested Tern-like chrome and leaves window controls
  inconsistent across Linux desktops.
- **Implement tear-out entirely in the native host** — rejected: backend
  workspace/window records would diverge across restarts and windows; moving
  objects through `wcore` preserves OIDs, layout and controllers.
- **Read raw `settings.json` as the settings UI** — rejected: exposes internal
  keys and breaks the human-readable product requirement.
- **Use fake or platform-zero values in the Performance block** — rejected:
  misleading; missing metrics must stay visibly unavailable.
- **Add a new TSP node or modify TSP renderer for performance/settings** —
  rejected: TSP is already stable and these are native shell surfaces.

## Links

- [ADR-0160: native MyGo UI](0160-terminal-native-go-ui.md)
- [ADR-0124: MyGo host](0124-terminal-1-5-25-mygo-host.md)
- [User guide (English)](../../terminal/mygo-trial/guide/user-guide.md)
- [User guide (简体中文)](../../terminal/mygo-trial/guide/user-guide.zh-CN.md)
- [Native host](../../terminal/mygo-trial/native_host.go)
- [Settings integration](../../terminal/mygo-trial/native/shell/settings_integration.go)
- [Performance view](../../terminal/mygo-trial/native/shell/performance_view.go)
- [Workspace move APIs](../../terminal/pkg/wcore/move.go)
- [System monitor package](../../terminal/mygo-trial/native/sysmon/types.go)
