# 0154. Terminal panes own their tabs; settings and language are global

- **Status:** Superseded
- **Date:** 2026-12-16
- **Deciders:** Zeta owner (approved Terminal structure plan)
- **Superseded by:** [0157](0157-terminal-sidebar-widgets-open-panes.md)
- **Links:** [Terminal fork](../../terminal/ZETA-FORK.md)

## Context

Zeta Terminal's layout tree gives each leaf one block, and every
`createBlock` call inserts another leaf or opens an ephemeral block. The result
is a workspace where the right sidebar cannot reuse an existing pane, settings
open as a block inside a tab, and language/agent renderer controls live in the
terminal block menu (`terminal/frontend/app/view/term/term-model.ts`).

The owner's requested structure is: workspace tabs at the top, each split
sub-window has its own browser-like tab strip, settings are a single global
surface, and language is one global application setting that syncs to live
agent sessions.

## Decision

1. **Panes own tabs.** A layout leaf is a Pane block (`view: "pane"`). A Pane
   block owns its tab blocks through `SubBlockIds`; its active tab is stored in
   block meta (`pane:active`). New blocks and split actions create Pane blocks,
   not bare leaf content. Sidebar widgets open or switch a tab in the focused
   Pane instead of creating another layout split.
2. **Global settings are a modal surface.** The settings gear opens a
   standalone `SettingsModal`, not an ephemeral `waveconfig` block. The modal
   reuses the existing `WaveConfigViewModel`/`WaveConfigView` file editors and
   visual components. Per-block menus keep only block-local actions.
3. **Language is global.** `app:language` is a base setting (`en` or `zh-CN`),
   read by the renderer at startup and on config updates. Onboarding and update
   surfaces expose the same locale switch. Changing it updates the UI, writes
   `settings.json`, and best-effort syncs the ACP panel and every running agent
   controller; future sessions read the persisted setting at session start.
4. **ACP is lazy.** The AI panel mounts only while its panel is visible, so
   opening a Terminal tab does not spawn an ACP process until the user opens
   the panel.
5. **No placeholder starter blocks.** The starter layout contains only real
   shell/terminal content; web/preview placeholders are not created by default.

## Consequences

- Existing layouts remain readable: a bare leaf block still renders as before
  and is treated as a single-tab pane. New layouts and splits use Pane blocks;
  older tabs migrate on first split/add action.
- Pane tab content renders through `SubBlock`; pane containers own layout
  focus, while tab content blocks own their view state and runtime resources.
- Settings can be opened from any workspace without adding a tab or block.
- A language change no longer depends on a terminal block being focused; raw
  `settings.json` edits also update the UI through the config event.
- Global language sync is best-effort for sessions in unusual states; a
  session that is not running picks up `app:language` when it starts.

## Alternatives

- **Keep settings as a block**: retains per-block settings gear and lets users
  inspect settings beside a terminal, but violates the single global settings
  surface and leaves language scoped to a terminal block.
- **Store pane tabs only in frontend memory**: avoids backend changes but loses
  tabs on reload and breaks multi-window consistency. Rejected.
- **Keep language in localStorage only**: easy, but cannot sync agents across
  windows or survive profile/config export. Rejected.

## Links

- [Terminal AGENTS.md](../../terminal/AGENTS.md)
- [Terminal fork](../../terminal/ZETA-FORK.md)
- [Settings config](../../terminal/pkg/wconfig/settingsconfig.go)
- [TSP host renderer](../../terminal/frontend/app/view/term/tsp/)
