# 0198. Mode-aware cwd switching and single-owner tab layers

- **Status:** Accepted
- **Date:** 2026-12-24
- **Deciders:** Zeta owner (direction recorded 2026-12-24)
- **Links:** [0139](0139-standalone-first-serve-optional.md), [0177](0177-opencode-start-screen-resume-metrics-and-session-tabs.md), [0180](0180-next-version-surface-and-serve-unification.md), [0196](0196-terminal-owns-session-selector-and-tsp-page-layer.md), [Tab layers](../agents/surface/tab-layers.md)

## Context

`/cd` and every clickable working-path surface currently share one implementation:
`handleCdCommand` branches only on whether the TUI is attached, and the attached
branch sends `change_cwd` to the host, where the gateway runs
`session.moveSession(cwd)` and broadcasts `cwd_changed`. That relocates the
host-owned transcript even though the running turn lives in the background, and
the same code path is reached from the status-bar path, the start screen, the
workdir menu and the directory picker. Standalone and attached therefore have
the wrong split: standalone should change the real working path; attached should
change the frontend's connected session.

Separately, three tab layers exist and are rendered without a single owner:
Terminal big tabs (`TabEntry`/`TabBig`), the backend session tab strip
(`SessionTabsRegistry`; `SessionTabs` in the TUI and `SessionTabStrip` in
zeta-pages), and page navigation. In Zeta Code inside a TSP host both the host
chrome and the agent session strip can appear.

## Decision

1. **Three cwd operations, never conflated.**
   - *Workspace switch (attached)*: changes the frontend's connected session.
     If a host session whose workspace is the target already exists, reattach to
     it; otherwise create a new session bound to that workspace and attach it.
     The previously active session keeps running in the background. This path
     performs no `change_cwd` and has no `isStreaming` gate.
   - *Working-path change (standalone)*: changes the process/session working
     directory. It must wait for the current turn (`isStreaming`) and is never
     queued.
   - *Host session relocation (explicit)*: moving a host-owned session's file and
     workspace (`/move` or an explicit move action) keeps its own confirmation
     and streaming gate. `/cd` and path clicks never imply it.
2. **Clickable path surfaces follow the same split.** Status-bar cwd, start-screen
   path, workdir-menu rows, directory-picker selection and typed paths all use
   operation 1 when attached. Host paths are labeled remote; `Copy path` copies
   the host path with a remote marker, and `Reveal in File Explorer` is disabled
   or routed to a host-side action when the path is not local.
3. **Tab layers have one owner each** (see `document/agents/surface/tab-layers.md`):
   L1 Terminal tabs belong to Zeta Terminal and never show agent sessions; L2 is
   the backend session strip and renders exactly once per host view; L3 is page
   navigation, not a tab layer.
4. **Zeta Code inside a TSP host does not mount the agent L2 strip.** The Terminal
   chrome owns tab switching. Mapping sessions into the Terminal's pane tabs is an
   optional Terminal enhancement; mapping into L1 is forbidden.

## Consequences

- `attach-link.changeCwd` remains only for explicit host-session relocation; the
  gateway `change_cwd` route is no longer reachable from `/cd` or path clicks.
- Attached session switching reuses the existing `tabs.activate`/`reattach` and
  session-creation routes; no second session store.
- The client no longer `chdir`s into the host path for a `/cd` workspace switch;
  local file actions use the client's connected workspace, host file actions go
  through host ops.
- Tests must cover: attached target-session reattach, new-session creation when
  absent, background continuation of the previous session, standalone streaming
  refusal, and exactly one L2 strip per host view.

## Alternatives

- **Keep `change_cwd` for attached `/cd`** — rejected: it relocates a
  background-running host session and blocks on `isStreaming`.
- **Make `/cd` a pure view label while staying attached to the same session** —
  rejected: the status bar and file actions would claim a cwd the agent does not
  use.
- **Bridge agent sessions into Terminal L1 tabs** — rejected: L1 is the
  terminal's workspace model; mixing agent sessions there breaks window/tab
  ownership.

## Links

- [ADR-0139](0139-standalone-first-serve-optional.md) — standalone-first baseline.
- [ADR-0177](0177-opencode-start-screen-resume-metrics-and-session-tabs.md) — backend-owned session tabs.
- [ADR-0180](0180-next-version-surface-and-serve-unification.md) — one Serve ingress.
- [ADR-0196](0196-terminal-owns-session-selector-and-tsp-page-layer.md) — Terminal owns its page layer.
- [Tab layers](../agents/surface/tab-layers.md) — L1/L2/L3 names and owners.
