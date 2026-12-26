# 0186. Zeta Terminal 1.6.0 shell IA, cwd/file-tree sync, and full/pure packaging

- **Status:** Accepted (owner direction recorded 2026-12-22)
- **Date:** 2026-12-22
- **Deciders:** Zeta owner
- **Links:** [ADR-0185](0185-terminal-native-shell-chrome-windows-tray-settings-performance.md), [ADR-0160](0160-terminal-native-go-ui.md), [ADR-0163](0163-terminal-release-deferred-until-zeta-code-2-0.md), [ADR-0124](0124-terminal-1-5-25-mygo-host.md), [Terminal README](../../terminal/README.md), [MyGo host README](../../terminal/mygo-trial/README.md)

## Context

The owner reviewed the native MyGo Terminal against the Wave reference and
the desired Tern-style chrome. The native shell had drifted into a permanent
left workspace sidebar with a "Starter workspace" list and merged System
Info/Process views; the reference uses the main pane plus a narrow right
widget rail and a compact custom top chrome. The bundled Windows package was
also ~224 MB compressed because it carried the standalone `zetacode` CLI and
both Windows and Linux `wavesrv`/`wsh` binaries.

The owner directed the Terminal 1.6.0 batch on 2026-12-22:

- no permanent left sidebar; use a Wave-style right widget rail and custom
  top/tab bar/window controls, while preserving TSP pages that have their own
  sidebars;
- split System Info and Resource Manager, with real history/calendar/clock,
  Ctrl-hold pause, process elevation, clean context menus and a first-run
  welcome guide;
- make the Files tree follow the first terminal in the current tab across
  supported shells and Zeta Code cwd changes;
- ship Windows/Linux standalone full-family bundles (Terminal + `zetacode` +
  `zetaide`) and pure Terminal-only packages for Arch/system-package consumers,
  with platform-specific runtime payloads and no duplicated cross-platform
  binaries.

## Decision

1. **Shell information architecture.** Remove the permanent left sidebar and
   its workspace-list/new-block chrome. The shell renders a compact custom top
   bar (workspace menu, top tabs, window controls) and a Wave-style right
   widget rail with terminal, files, web, System Info, Resource Manager, Git,
   and bottom Settings. Workspace names support a right-click context menu for
   opening, saving/switching, creating, renaming and deleting workspaces;
   existing workspace data and multiple saved workspaces remain compatible.
   The default `Starter workspace` name is not a prominent title/badge.
   MyGo's `TitleBarHidden`/`HideWindowButtons` and `SetMenu(nil)` continue to
   provide custom-drawn title/tab chrome and window controls; no native OS menu
   bar is installed.
2. **Two-level tabs stay.** Top tabs are pages that can be torn out into
   independent windows; each tile/pane owns its own small tab strip
   (`SubBlockIds`/`pane:active`) and all tiles compose the current top tab's
   layout. The existing backend `MoveTabToNewWindow` and
   `MoveSubBlockToNewWindow` paths remain the source of truth.
3. **Files, Git and browser surfaces.** Files opens a directory preview block
   rooted at the active tab's first-terminal cwd (`files:followcwd`); Git opens
   a right-side Git/worktree/branches/history surface; Web opens the existing
   native browser block backed by the system WebView (WebView2/WebKitGTK), not
   Chromium. SSH/local connection indicators remain on terminal blocks.
   Settings remains reachable from the bottom of the right rail.
4. **Shell cwd and Zeta Code cwd sync.** Native terminal output captures OSC 7
   cwd reports from Nushell and the Bash/Zsh/Fish/Pwsh integrations and updates
   the block's `cmd:cwd` metadata; the Files tree follows the active tab's
   first terminal cwd. Zeta Code emits OSC 7 when its session cwd changes, so
   the hosting terminal's cwd metadata and Files tree track the workspace. A
   live parent shell process cannot be chdir'd from another process; cwd
   metadata updates drive the Files tree, new blocks, and durable/restart
   shells without fabricating a shell `cd`.
5. **System Info and Resource Manager are separate pages.** `sysinfo` renders
   host/hardware metrics, bounded CPU/memory history, a collapsible calendar
   and local date/time with optional seconds (default off, persisted per
   profile). `processviewer` renders a task-manager table (PID/PPID/name/CPU/
   memory/threads/state) with sortable columns, filtering, scrollable rows,
   Ctrl-hold snapshot/sort freeze, and permission-aware process termination:
   try non-elevated first; on access denial show an explicit confirmation and
   request Windows UAC or Linux pkexec/sudo elevation for the exact command,
   without persisting elevation or credentials.
6. **Onboarding and custom menus.** A first-run bilingual welcome/tutorial
   guide is shown once per profile and can be reopened from Help (`F1`).
   Right-click menus on chrome, System Info and Resource Manager use a
   consistent custom-styled surface instead of raw/empty native menus.
7. **Packaging variants.** Windows and Linux standalone packages default to a
   **full** family bundle containing the MyGo Terminal host, matching
   `zetacode` CLI and matching `zetaide` binary beside the host (with NSIS
   installing both on Windows). A **pure** Terminal-only artifact is also
   produced (Linux/Arch system-package consumers may choose full duplicate
   payload or pure plus system dependencies). Packaging filters `dist/bin` to
   the target platform only; Windows packages never carry Linux binaries and
   vice versa. Terminal remains an independent component release line;
   publication still requires the explicit owner release/tag and clean-history
   gates (ADR-0161/0163 are not bypassed by this ADR).

## Consequences

- The native shell matches the reference compact right-rail layout; TSP pages
  with internal sidebars no longer collide with a global left sidebar.
- Files visibility depends on terminal shell integration; unsupported shells
  degrade to workspace/cwd metadata without inventing paths.
- Process elevation is explicit and non-persistent; tests cover permission
  classification and command construction, while real UAC/polkit prompts are
  environment acceptance.
- Full packages are intentionally larger; pure packages keep the previous lean
  distribution path, and platform filtering removes avoidable binary bloat.
- The release workflow can build both full and pure artifacts when the
  independent Terminal release is approved.

## Alternatives

- **Keep the left workspace sidebar** — rejected: it conflicts with Wave's
  right widget rail and nests inside TSP pages that already own sidebars.
- **Keep one merged Performance page** — rejected: System Info and Resource
  Manager are different tasks and need distinct surfaces and controls.
- **Require a shell `cd` command to sync live shells** — rejected: writing
  input into a live PTY can corrupt foreground programs; OSC 7 metadata sync
  plus durable/restart cwd is safe and deterministic.
- **Bundle all platforms and both CLIs unconditionally** — rejected: it made
  the Windows package carry Linux binaries and forced every consumer to ship
  extra CLIs; full/pure variants plus platform filtering satisfy both
  standalone and distro packaging.
- **Keep Terminal release dormant forever** — rejected by the owner's 1.6.0
  direction; release publication still follows the normal owner/tag gates.

## Links

- [Terminal native shell](../../terminal/mygo-trial/native/shell)
- [Terminal packager](../../scripts/package-terminal-mygo.ts)
- [Terminal README](../../terminal/README.md)
- [MyGo host README](../../terminal/mygo-trial/README.md)
- [ADR-0185](0185-terminal-native-shell-chrome-windows-tray-settings-performance.md)
- [ADR-0163](0163-terminal-release-deferred-until-zeta-code-2-0.md)

## Amendment (2026-12-26, owner decision): thin Terminal, on-demand binaries

The full-family bundle plan above is superseded for the Terminal package line:
- No Windows/Linux full-family bundles (Terminal + `zetacode` + `zetaide`) and no pure Terminal-only package split.
- The Terminal ships one small host binary and **manages its own components**: it can fetch the matching `zetacode`/`zetaide` binaries from GitHub Releases or install them from npm. Both release-version management and npm management are built in.
- ACP agent components are also fetched per agent from npm (e.g. `claude-agent-acp`, `codex-acp`, `pi-acp`), never pre-bundled.
- The linked package repo only carries Terminal-side metadata/logic; the Terminal binary is smaller and the download/install is explicit, version-checked, and leaves no half-installed state on failure.
- Everything else in this ADR (rail, System Info/Resource Manager, Files cwd-follow, publication gates) stands.
