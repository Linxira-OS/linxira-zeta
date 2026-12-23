# 0177. OpenCode-style TUI start screen, project resume metrics, and backend-owned session tabs

- **Status:** Accepted
- **Date:** 2026-12-20
- **Deciders:** Zeta owner (requirements confirmed interactively 2026-12-20; implementation choices delegated to the agent)
- **Links:** [ADR-0101](0101-scoped-external-pages-fallback.md), [ADR-0105](0105-tsp-open-implementation.md), [ADR-0139](0139-standalone-first-serve-optional.md), [ADR-0174](0174-liveness-safe-attach-and-cross-host-resume.md), [user guide](../../docs/user-guide.md), [session switching and recent listing](../../docs/session-switching-and-recent-listing.md), [settings](../../docs/settings.md), [start screen](../../packages/coding-agent/src/ui/start-screen/start-screen.tsx), [resume usage](../../packages/coding-agent/src/resume/project-usage.ts), [web-gateway tabs](../../packages/coding-agent/src/server/web-gateway/tabs.ts), [attach tabs](../../packages/coding-agent/src/backend/attach-tabs.ts)

## Context

The terminal surface used a text-oriented splash and a single-session attach
client; opening several background sessions required one terminal window per
session. Users asked for an OpenCode-style first screen and single-window
connected mode: a centered composer/logo layout with a clickable workspace path,
centered directory picker, clickable version/update action, project-level usage
metrics on the current-project resume page, and one backend-owned tab bar that
can switch sessions without opening extra terminal windows. The owner also
confirmed that launching from the user home directory (`C:\Users\<user>` on
Windows, `$HOME` on Linux) keeps the OS Temp directory as the initial
workspace, and that closing a tab must not stop the conversation or its
background run.

## Decision

1. **OpenCode-style start screen.** Both standalone ZETA and connected zeta code
   render the same centered first-screen skeleton: centered logo, centered
   composer card with model/mode metadata, clearly listed common shortcut hints,
   bottom-left clickable working-directory path (repository name + path when
   available), and a centered clickable version/update line below the logo
   (revised 2026-12-21 from the former bottom-right placement). Clicking the
   version installs an offered update directly, or otherwise checks for an
   update and runs the existing update installer in the current session with
   visible status.
2. **Workspace path UX and Temp default.** Home-directory launches keep the OS
   Temp directory as the initial workspace and show it on the first screen
   without redirecting to a project root. Clicking the path opens a centered
   Working directory menu with copy/reveal/switch actions, recent workspaces,
   and cross-platform quick locations (Windows drive letters/home/AppData/
   Desktop; Linux `/`, `/home`, `/mnt`, `/media`, mounts/removable media and
   Desktop). Selecting a location runs the existing `/cd` rescope flow. The `/cd`
   directory picker is a centered overlay, not a bottom-anchored prompt. Disk
   capacity bars are intentionally omitted because permission-dependent capacity
   numbers can be wrong.
3. **Project-scope resume usage strip.** In current-project scope, `/resume`
   shows a bottom strip computed from real stats-database rows: total tokens,
   cache hit rate (`cacheRead / (input + cacheRead)`), estimated cost with
   explicit unpriced/unknown states, and the top three models by `total_tokens`
   with each model's cache hit rate. All-projects scope never aggregates usage.
   Stats indexing/unavailability is shown as a state, not zeroes, and never
   blocks the picker.
4. **Configurable all-projects recent window.** The all-projects resume picker
   shows `resume.recentCount` sessions per project (default 3, quick picks
   1/2/3/5/10) with Show more expansion; the tab strip `+` action opens this
   all-projects resume picker directly.
5. **Backend-owned session tabs.** Connected `zetacode serve` owns one global
   session tab registry across projects (not split by project); each tab records
   session/cwd/project metadata and the shared active session, and the strip
   labels tabs with repository name + path. Tabs restore across reconnect,
   including non-running sessions resumed from their session file when
   available, and closing a tab removes only the view/registry entry without
   stopping the conversation or backend session. The foreground client switches
   tabs through the existing reattach path; the previous backend session keeps
   running. (Revised 2026-12-22 by owner request: both connected-mode and
   standalone launches default to `tui.screen=fullscreen` when the setting was
   not explicitly configured, so transcript scrolling stays inside the TUI with
   the composer pinned at the bottom; `inline` remains available as an explicit
   opt-out.)
6. **No Rust TUI / OpenTUI import.** OpenCode's Rust surface comes from its
   desktop/Rust-CLI/AI ports while its shipped TUI is TS + OpenTUI (Zig native
   core with Rust bindings). Zeta keeps its TypeScript/TSP TUI and existing
   Rust native primitives; it does not introduce a Rust renderer.

## Consequences

- The start screen, working directory menu, centered `/cd` picker, version
  action, and setting-backed recent window become shared TUI/Tern contracts;
  existing layout tests and locale strings must stay in sync.
- `zetacode serve` gains `/api/tabs` plus persisted tab state; attach clients
  restore and switch tabs without spawning duplicate writers, and closing a tab
  never has session-termination side effects.
- Resume usage reads the stats database lazily; the exact project-to-folder
  mapping (including worktrees/subagents/continuations) and unpriced/unknown
  cost handling are part of the UI contract.
- The fullscreen default changes terminal scrollback behavior for both
  standalone and attach launches unless the user explicitly sets
  `tui.screen: inline`.

## Alternatives

- **Open one terminal window per background session (status quo).** Rejected:
  extra OS windows/tabs and repeated attach setup.
- **Per-project tab registries.** Rejected: the owner wants one global bar with
  project labels, matching OpenCode's single window.
- **Implement the TUI in Rust/OpenTUI.** Rejected: the existing TS/TSP surface
  already supports the needed primitives and a Rust renderer would duplicate
  the UI stack.
- **Disk-capacity bars in the directory picker.** Rejected: permission-limited
  or root-owned paths can report misleading free/used space; quick locations
  and directory navigation provide the useful affordance without that risk.

## Links

- [ADR-0174](0174-liveness-safe-attach-and-cross-host-resume.md)
- [Session switching and recent listing](../../docs/session-switching-and-recent-listing.md)
- [User guide](../../docs/user-guide.md)
- [Start screen](../../packages/coding-agent/src/ui/start-screen/start-screen.tsx)
- [Resume usage](../../packages/coding-agent/src/resume/project-usage.ts)
- [Backend session tabs](../../packages/coding-agent/src/server/web-gateway/tabs.ts)
