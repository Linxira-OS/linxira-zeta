# 0157. Terminal sidebar widgets open a new pane; panes still own tabs

- **Status:** Accepted
- **Date:** 2026-12-17
- **Deciders:** Zeta owner (reported layout regression and expected side-by-side panes, 2026-12-17)
- **Supersedes:** [0154](0154-terminal-panes-and-settings-ownership.md)
- **Links:** [Terminal fork](../../terminal/ZETA-FORK.md), [TSP host renderer](../../terminal/frontend/app/view/term/tsp/)

## Context

ADR-0154 introduced Pane blocks that own their tab blocks and made sidebar
widgets open or switch a tab in the focused pane. Reviewing the resulting UI,
the owner found that clicking the sidebar `terminal` widget added an inner tab
to the existing pane instead of opening a separate pane. With one pane open,
the workspace became one full-width pane with two tabs instead of one tab on
the left and one tab on the right, which is the original Wave behavior.

The Pane-block tab model is still useful for explicit tabs. The correction is
to keep Pane blocks and their tab strips while restoring new panes for block
creation.

## Decision

1. **Panes own tabs.** A layout leaf is a Pane block (`view: "pane"`). A Pane
   block owns its tab blocks through `SubBlockIds`; its active tab is stored in
   block meta (`pane:active`). New blocks and split actions create Pane blocks,
   not bare leaf content.
2. **Sidebar widgets open a new pane.** A generic `createBlock` call (the
   sidebar widget rail, clipboard URL opening, and other new-block actions)
   creates a new Pane block with a new content block and inserts it into the
   layout tree with the existing `InsertNode` action. It does not add a tab to
   the focused Pane or switch that Pane's active tab. A single-pane workspace
   therefore splits side by side, giving one tab on the left and one tab on the
   right; multi-pane layouts follow the existing insertion placement.
3. **Pane tabs are explicit.** The Pane's `+` button adds a tab to that Pane.
   Split actions create a new Pane block; closing the last tab closes the Pane.
   Existing layouts remain readable, and a bare leaf is still migrated to a
   Pane when needed.
4. **Global settings are a modal surface.** The settings gear opens a
   standalone `SettingsModal`, not an ephemeral `waveconfig` block. Per-block
   menus keep only block-local actions.
5. **Language is global and ACP is lazy.** `app:language` remains a base
   setting synced to live agent sessions at startup and on change; the AI panel
   mounts only while visible.
6. **No placeholder starter blocks.** The starter layout contains only real
   shell/terminal and sysinfo content; web/preview placeholders are not created
   by default.

## Consequences

- Clicking a sidebar widget again produces a side-by-side pane instead of
  accumulating inner tabs; the original pane's tabs and content stay untouched.
- Pane tabs remain available through explicit `+` actions and can still hold
  multiple views such as terminals or settings pages without leaking into the
  global settings surface.
- The focused pane is no longer mutated by a sidebar click, so layout placement
  depends on the layout tree's normal insertion rules rather than focus.
- The renderer and tests should cover both paths: `createBlock` inserts a pane
  leaf, while `addPaneTab`/`PaneView` own explicit tab creation and switching.

## Alternatives

- **Keep the ADR-0154 sidebar-tab behavior**: rejected by the owner; it replaces
  the expected left/right pane layout with an inner tab strip and makes a
  single pane span the full workspace.
- **Remove pane tabs entirely and return to one block per leaf**: regresses the
  explicit tab strip and the Pane-block model; only the sidebar block-creation
  path needs correction.

## Links

- [ADR-0154](0154-terminal-panes-and-settings-ownership.md)
- [Terminal layout entry point](../../terminal/frontend/app/store/global.ts)
- [Pane operations](../../terminal/frontend/app/view/pane/pane-ops.ts)
- [Pane component](../../terminal/frontend/app/view/pane/pane.tsx)
