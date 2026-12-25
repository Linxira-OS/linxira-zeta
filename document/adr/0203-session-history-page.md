# 0203. Session history page: sessions, tree, context, trajectory and rewind in one place

- **Status:** Accepted (owner direction recorded 2026-12-25)
- **Date:** 2026-12-25
- **Deciders:** Zeta owner (recorded 2026-12-25)
- **Links:** [ADR-0181](0181-unified-inspect-page-and-trajectory-viewer.md), [Slash command internals](../../docs/slash-command-internals.md), [Session history](../../docs/session-history.md), [Tree and rewind](../../docs/tree.md), [Zeta features](../../docs/zeta-features.md)

## Context

ADR-0181 unified Context, Trajectory and Rewind into the Inspect page, but the
session picker (`/resume`), the tree picker (`/tree`) and rewind remained three
entry points with different looks and lifecycles. The owner directed one
`Session history` page with Sessions, Tree, Trajectory and Rewind tabs, reusing
the existing bodies; double-Escape keeps its configured action and opens this
page on Rewind by default. `/resume` must remain a standalone picker for
attach/CLI/`+` entry and Ctrl+R prompt-history search must stay inline.

## Decision

1. **One page, five tabs.** The existing `zeta.inspect` full-screen page becomes
   the Session history page. Its strip is Sessions, Tree, Context, Trajectory,
   Rewind; Context stays a tab because `/context` remains a supported entry
   point. Bodies are the existing session picker (`SessionSelector`), tree
   picker (`TreeSelector`), context viewer, trajectory viewer and
   `RewindSelector`; no store, listing or selection model is duplicated.
2. **Embedded picker look.** Tern hoists a `picker` node to the overlay layer;
   the Sessions and Tree tabs pass `embedded: true`, which draws the same
   pickers with `size: "screen"` inline in the page's `main`. The standalone
   `/resume` picker keeps its sheet/page look.
3. **Key ownership.** The page owns the tab strip's keys. The pickers gained an
   optional controller (`onKey`) so the page delegates while the strip is
   focused; the picker's own nodes keep handling keys when clicked.
4. **Entry points.** `/history` opens Sessions; `/context` and `/trajectory`
   open their tabs; `/branch`/`/rewind` and double-Escape with
   `doubleEscapeAction: "rewind"` open Rewind; `tree` still opens the tree
   selector and `none` disables double-Escape. `/resume` stays standalone.
5. **Scope semantics are explicit.** Rewind's bar says it creates a new
   session; Tree is the same-file `navigateTree` navigator. Sessions, Tree and
   Rewind are main-session-only and muted in a focused subagent view, matching
   the Rewind rule from ADR-0181. `/fork` stays separate.

## Consequences

- Operators find all session-history surfaces in one page, and switching tabs
  preserves each picker's selection/filter state.
- `/resume`, attach, `zetacode --resume` and Ctrl+R are unchanged.
- The page reuses the existing bodies; `docs/tree.md` now states that Rewind
  creates a new session while Tree stays in the current file.
- Tests cover the command routing, tab controller, embedded Tern page and
  same-file tree navigation.

## Alternatives

- **Drop Context from the page** — rejected: `/context` is an existing,
  documented entry point with tests; keeping the tab avoids a regression.
- **Route `/resume` and `/tree` through the page only** — rejected: attach/CLI
  and the editor-area tree picker are used directly, and the ticket requires
  keeping `/resume` standalone.
- **Give the pickers their own page wrappers** — rejected: that duplicates the
  session listing and global state keyed by the picker.

## Links

- [ADR-0181](0181-unified-inspect-page-and-trajectory-viewer.md) — earlier
  Context/Trajectory/Rewind unification.
- [Session history](../../docs/session-history.md)
- [Tree and rewind](../../docs/tree.md)
- [Page shell](../../packages/coding-agent/src/ui/overlays/panels/inspect-screen.tsx)
- [Selector controller](../../packages/coding-agent/src/modes/controllers/selector-controller.ts)
