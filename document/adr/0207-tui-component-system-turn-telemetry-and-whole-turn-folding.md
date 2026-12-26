# 0207. One TUI component system, OMP-native turn telemetry, and whole-turn folding

- **Status:** Proposed
- **Date:** 2026-12-26
- **Deciders:** Zeta owner (explicit 2026-12-26 direction: restore the deleted composer/turn telemetry and Copy/Retry/Rewind/Fork actions; adopt the OMP-native turn footer; make whole-turn collapse the preferred reading mode; unify TUI/TSP components and agent click targets; split the collapsed-sidebar bottom HUD).
- **Links:** [ADR-0108](0108-omp-19-3-product-fork.md), [ADR-0111](0111-tsp-surface-presentation.md), [ADR-0115](0115-upstream-reference-manual-implementation.md), [ADR-0194](0194-in-app-update-page-restore-and-progress.md), [TUI docs](../../docs/tui.md), [Settings docs](../../docs/settings.md), [design tokens](../agents/surface/design-tokens.md)

## Context

This ADR is presentation-only: it changes what the terminal and TSP render and which controls exist, not the agent loop, provider requests, or persisted conversation content.

Current facts in the tree at `3efcc28576d`:

1. **The turn footer is a bespoke painter that drops most of its own children.** The JSX turn row (`packages/coding-agent/src/ui/transcript/messages/assistant-message.tsx:605-650`) contains the metrics text plus Copy, Retry, Rewind and Fork children, but the terminal painter `turnUsageRows` (`packages/coding-agent/src/ui/styles/messages/assistant.ts:183-238`) looks up only `zeta.turn.copy` and `zeta.turn.fork`; `zeta.turn.retry`, `zeta.turn.rewind` and the metrics text never reach the screen. TSP renders all children through the generic row renderer, so the two surfaces disagree about the same tree.
2. **The telemetry model already carries the fields but the UI does not.** `TurnUsageSummary` (`packages/coding-agent/src/modes/view-model/overlays/usage-row.ts:24-42`) has `elapsedMs`, `input`, `output`, `cost`, `requests`, `tokensPerSecond`, `completedAt`, `contextTokens` and `requestMs`. The tally stamps `completedAt` from the turn-ending message (`:101-127`). The new fields are mid-migration: `AssistantMessageModel.turnUsage` (`assistant-message.tsx:121`), `modes/types.ts:283` and `modes/utils/ui-helpers.ts:638` are the current consumers, and `bun run check:ts` has fallout from them.
3. **Tool folds are per-card only.** `toolNodeProps` decides `collapsed` from a local fold, a presenter's `open`/`folded`, and the global Ctrl+O state (`packages/coding-agent/src/ui/transcript/tool-block.tsx:723-741`). The terminal tool role painter adds a header hit and a toggle widget (`packages/coding-agent/src/ui/styles/tools/block.ts:270-336`) but never reads `cx.hovered`, so a folded header looks identical under the pointer. The generic `tool` painter has no hits at all (`packages/tui/src/term/painters/tool.ts`).
4. **TSP already has its own tool grouping.** `TranscriptContent` folds consecutive `tool` nodes into `ToolWorkGroup` when `display.tspToolCards !== "full"` (`terminal/frontend/app/view/term/tsp/renderer.tsx:922-960`, setting read at `:8062`). The TUI has no equivalent, and the host has no notion of a whole turn.
5. **Control chrome is per page.** `ActionButton`, `IconButton`, `QuietButton` and `EscCloseButton` live in `packages/coding-agent/src/ui/overlays/panels/common.tsx:48-160`; `EscCloseButton` has exactly one caller (`packages/coding-agent/src/ui/overlays/panels/agent-transcript-viewer.tsx:292`). The terminal overlay painter draws a frame and head but no close control (`packages/tui/src/term/painters/overlay.ts`). The TSP host already injects its own `.tsp-dialog-close` when `closeAction` or a modal overlay is present (`terminal/frontend/app/view/term/tsp/renderer.tsx:858-866`, `:894`, `:1010`). Roles are ad hoc (`zeta.btn`, `zeta.app.ibtn`, `zeta.app.qbtn`) and only some are styled by the host.
6. **The collapsed-sidebar bottom region is broken and stacked.** `#mountDock` mounts `todo` unconditionally when the sidebar is hidden, but mounts `subagents` only when the rail is *not shown* (`packages/coding-agent/src/modes/interactive/frame.tsx:874-877`). With the rail configured but session-collapsed, `sidebarVisible()` is false while `#railShown()` is true, so TODO appears and the agent list disappears. The dock is a vertical list of full-width slots (`packages/coding-agent/src/ui/shell/dock.ts:8-40, 47-70`), so even when both render they stack.
7. **Agent click targets diverge by renderer and surface.** The TUI dock painter emits `subagents.focus=<id>` (`packages/coding-agent/src/ui/styles/dock/subagents.ts:107-134`) and `subagents.hub` (`:107`), while the JSX dock row emits `subagents.activity=<id>` (`packages/coding-agent/src/ui/dock/subagents.tsx:206-220`). The sidebar header emits a generic `open` (`packages/coding-agent/src/modes/components/sidebar.ts:305`) and rows emit `activity` (`:332`); the HUD pill emits `agents.open` (`packages/coding-agent/src/ui/dock/pills.tsx:184-199`); the composer viewing header emits `focus:<id>` (`packages/coding-agent/src/ui/composer/composer.tsx:114, 2510`). The handlers split between focusing a session (`#focusSubagentFromHud`, `packages/coding-agent/src/modes/interactive-mode.ts:2343-2352`) and opening the Hub (`:1930-1932, 2039-2040, 2203-2205`). The same visible row therefore does different things in TUI vs TSP and in dock vs sidebar.
8. **The new telemetry settings do not exist.** `statusLine.turnTelemetry` is a *transient status-line line* (`packages/coding-agent/src/config/settings-schema.ts:967-973`), not a per-turn footer. `display.chatStyle` and `display.toolActivity` are registered in `packages/coding-agent/src/modes/settings.ts:1573` and `:1596`; `display.tspToolCards` is documented at `docs/settings.md:1054`.
9. **Symbol and theme data already provide the OMP glyphs.** `icon.time` is `⏱`, `icon.input` is `⤵`, `icon.output` is `⤴`, `icon.throughput` is `⚡`, `icon.cache` is `💾` (`packages/tui/src/theme/data/symbols.json:87, 96-98, 99`). Built-in themes are `dark`, `light` and the large set in `packages/tui/src/theme/data/defaults.json` (`packages/tui/src/theme/loader.ts:14-20`); custom themes load from the user themes directory. `symbolPreset` is `unicode | nerd | ascii`.
10. **Scrollback can be rebuilt.** The transcript host exposes `replayHistory()` (`packages/coding-agent/src/ui/shell/transcript.tsx:89-91`), and presentation changes on retired blocks already trigger a rebuild (`packages/coding-agent/src/modes/interactive/transcript.tsx:227-247`). This is the only mechanism that can retroactively fold or unfold rows already written to a terminal.

## Decision

### D1. One component contract, shared by name, not by import

Introduce a single semantic component contract in `packages/wire/src/tui-components.ts` (new) and a small agent-side registry in `packages/coding-agent/src/ui/components/registry.ts` (new). The contract names five components, their kinds, variants, states, actions and accessibility requirements:

| Component | Kind | Role | Variants | States | Keyboard | Pointer |
|---|---|---|---|---|---|---|
| Button | `button` | `zeta.ui.button` | `default`, `primary`, `quiet`, `danger` | idle, hover, focus, pressed, disabled, busy, on | The page's key map runs the same action; `keys` displays the real binding | Left press inside the painter's hit |
| IconButton | `button` (icon-only) | `zeta.ui.icon` (`.set` when on) | `quiet` | idle, hover, focus, pressed, disabled, on | Same as Button | Left press on the glyph rect |
| Close | `button` (icon `x`) | `zeta.ui.close` | `quiet` | idle, hover, pressed, disabled | `Escape` always; `q` only where the page already allows it | Left press on the top-right cell |
| ActionRow | `buttons` | `zeta.ui.actions` | `joined`, `split`, `toolbar` | per child | Arrow keys only where the page already defines a cursor; no invented tab order | Per-child hits |
| Card | `card` | `zeta.ui.card` | framed, `bare` | idle, header-hover, collapsed, expanded, selected | Fold key/`Ctrl+O`; no focus ring on the body | Header only; body never intercepts selection |

Rules:

- The generic kind painters in `packages/tui/src/term/painters/{button,buttons,card}.ts` remain the fallback. Exactly one role painter per component lives in `packages/coding-agent/src/ui/styles/components/{button,icon-button,close,action-row,card}.ts` (new). Pages may not define a second look for these roles.
- `ActionButton`, `IconButton`, `QuietButton` and `EscCloseButton` in `packages/coding-agent/src/ui/overlays/panels/common.tsx` are rewritten to emit the new roles and dele­gate to them; every call site keeps calling the component, not the role.
- `zeta.btn`, `zeta.app.ibtn`, `zeta.app.qbtn` are removed in the same batch (no aliases). The TSP renderer's `props.role === "zeta.btn"` special case (`terminal/frontend/app/view/term/tsp/renderer.tsx:1019`) moves to `zeta.ui.*`.
- No layout may read the theme for structure. Painters read colors and glyphs from `Theme`, never from `theme.name` or `theme.dark`. Symbol overrides may change a glyph's cells; every row is measured with `visibleWidth`.

### D2. Zones

| Zone | Owner | Compact | Folded | Expanded | Clickable | Not clickable |
|---|---|---|---|---|---|---|
| Composer | `ui/composer/*`, `ui/status/composer-facts.tsx` | one field row + chips; context meter on the field's top edge | composer folded by the host (`folded` prop on the dock composer) | full field, status bar, facts, info row | model chip, effort chip, context meter, extras with routes, dictation | info row, field text (except links), meter track |
| Turn footer | new `ui/transcript/turn-footer.tsx` | one row; lowest-priority segments drop first | never folded on its own; hidden when the master setting is off | one row with all enabled segments and actions | Copy, Retry, Rewind, Fork | timestamp, Δ, ↓, ↑, 💾, ⏱, ⚡, cost, steps (title/aria only) |
| Tool card | `styles/tools/*`, `term/painters/tool.ts` | head row only (`zeta.tool.compact`) | head + preview (`… n more lines`) | head + full body, indented under the head | header (fold), links, `… n more`, image placeholders, in-card buttons | body text, diffs, output (selection must work), borders |
| Turn group | new `ui/transcript/turn-group.tsx` | one summary row while done | summary row + hidden members | summary + members with their own normal card rendering | header (fold), summary badges | member rows while folded |
| Subpage | `ui/overlays/**` | title + one card | — | title + body + action row | close, action row, card header | static body copy |

The turn footer is a `status` bar (`role="zeta.turn.footer"`), not a bespoke row painter. It reuses `fitStatus`/`statusRow` (`packages/tui/src/term/painters/status.ts`) so low-priority segments drop without inventing a second fitting algorithm, and its children remain ordinary `seg` nodes that TSP can render.

### D3. States

| State | TUI rendering | TSP rendering |
|---|---|---|
| idle | theme foreground, no band | normal |
| hover | `theme.bgFill("selectedBg", …)` on the clickable rect only; a folded header additionally turns its disclosure glyph accent | `:hover` wash + `cursor: pointer` |
| focus | accent ring only for editable controls (editor/input/picker); buttons have no tab order, so "focus" is the hover band when the page routed a key | `:focus-visible` ring |
| pressed | inverse/strong accent for one frame | `:active` |
| disabled | `dim`, no hit, reason in `title` | `aria-disabled`, no click |
| busy | spinner in the icon slot, label kept, no hit | spinner + `aria-busy` |
| on | `selectedBg` + accent glyph | `aria-pressed` |

A folded tool header **must visibly react** on hover: the header rows get the `selectedBg` band (via `bgFill`, which survives nested resets) and the `nav.expand` glyph becomes accent. This is added in `paintLook` (`packages/coding-agent/src/ui/styles/tools/block.ts`) by consulting `cx.hovered(node)?.act === TOOL_TOGGLE_ACTION`, and mirrored in the generic `tool` painter for hosts without the role painter.

### D4. OMP-native per-turn footer

One row, drawn after the turn's final answer, in this order:

| Field | Glyph | Format | Source | Omit when | Setting (default `true`) |
|---|---|---|---|---|---|
| Turn end time | — | `YYYY-MM-DD HH:mm:ss`, local time, zero-padded, 24-hour | `TurnUsageSummary.completedAt` (stamped at `message_end`) | `completedAt` missing (history) | `display.turnFooter.time` |
| Elapsed | `Δ` | `formatDuration(elapsedMs)` (`1m 12s`) | `completedAt − startedAt` where `startedAt` is the opening standard prompt | either end missing | `display.turnFooter.elapsed` |
| Input tokens | `↓` | `formatNumber(input)` (`12.4K`) | `input` (input + cache writes + orchestration; cache reads excluded) | 0 | `display.turnFooter.input` |
| Output tokens | `↑` | `formatNumber(output)` | `output` | 0 | `display.turnFooter.output` |
| Context tokens | `💾` | `formatNumber(contextTokens)` | last request `input + cacheRead + cacheWrite` | 0 | `display.turnFooter.context` |
| Last request | `⏱` | one decimal seconds (`4.2s`) | `requestMs` (final assistant `duration`) | ≤ 0 | `display.turnFooter.requestTime` |
| Throughput | `⚡` | one decimal + `tok/s` (`43.1 tok/s`) | `requestOutput / requestMs` (generation rate of the final request) | no request output or duration | `display.turnFooter.throughput` |
| Cost | — | `$0.08` | `cost` | 0 | `display.turnFooter.cost` |
| Steps | — | `<n> steps` | `requests` | 0 | `display.turnFooter.steps` |

Actions (right group, highest priority, never dropped before metrics):

| Action | Role | Action id | Enabled when |
|---|---|---|---|
| Copy answer / error | `zeta.turn.copy` | `turn.copy.answer` / `turn.copy.error` | a final body or a failed turn exists |
| Retry | `zeta.turn.retry` | `turn.retry` | turn done, not rewound |
| Rewind | `zeta.turn.rewind` | `turn.rewind` | turn done, not rewound |
| Fork | `zeta.turn.fork` | `turn.fork` | a final assistant message exists |

Semantics:

- The timestamp is the **turn end**, never "now": repainting or replaying history must not change it. `hour12` and locale settings do not apply to this field; it is the OMP-native fixed format. A new `formatTurnTimestamp(ms)` in `packages/coding-agent/src/utils/time-format.ts` owns it and is tested with `TZ=UTC`.
- `Δ` is prompt→yield wall time, including tool time. `⏱` is only the final request's duration. They are deliberately different and both are labelled.
- `⚡` is generation throughput of the final request, not turn-average throughput. The turn-average value remains available as `turnTokensPerSecond` for the group summary.
- The footer is drawn only when the master setting and at least one field/action is on, and a completed turn has a summary. A running turn has no footer; its work is the group's live peek.
- The master switch is `display.turnFooter` (boolean, default `true`). Each field and action above is an individual boolean, default `true`. Turning the master off hides the row regardless of subkeys. These defaults are the new product defaults and deliberately replace the previous "no durable footer" behavior.
- The footer is a sibling block after the final answer, not a child of `AssistantMessageBlock`. This keeps it outside the turn group and alive when the group collapses. `AssistantMessageModel.turnUsage` and the `zeta.turn.usage` branch (`styles/messages/assistant.ts:326`) are removed; the turn controller owns the summary.

### D5. Whole-turn collapse

A **turn** is the span from a standard user prompt to the next standard user prompt (or session end/abort). Membership:

- Starts at a `user` message with `userInitiated !== false` (the same predicate that sets `turnStartedAt` in `modes/utils/ui-helpers.ts:745-758`).
- Ends at the next such prompt, an abort, or session end.
- Everything appended in between is a **member**: tool calls (including hidden/compact activity), thinking-only assistant messages, intermediate assistant prose, and mid-turn user insertions (`userInitiated === false`, steering/follow-up).
- The opening prompt stays outside. The **final visible assistant message** (last assistant content with visible text at turn close) stays outside. Turn-ending errors, aborts, recovered-retry notes and safety markers (`zeta.marker.*`, served-model/cache-invalidation markers) stay outside so warnings never hide.
- A mid-turn user insertion is both a member and a **checkpoint**: everything before it folds; the insertion gets a `↳ inserted` badge inside the group.

State machine (new `packages/coding-agent/src/modes/interactive/turn-group.ts`):

```
TurnState = running | done | error | aborted
TurnModel {
  id, startedAt?, completedAt?, state,
  segments: [{ startedAt, checkpointAt?, members: BlockRef[], finale?: AssistantRef }],
  collapsed: Signal<boolean>   // user override; undefined = display.turnCollapse
}
```

- While `running`, the group shows its summary header plus a **live peek**: the current (or last) member's head and at most three rows. Older members are hidden.
- At every checkpoint (assistant final body or mid-turn insertion) the previous round's members stay in the group; the checkpoint's visible assistant message is promoted outside the group as the current tail. When the next round starts, the previous tail is demoted into the group. At turn close the last tail remains outside as the final output.
- At turn close, `collapsed` becomes `display.turnCollapse` (default `true`) and the group settles. The summary row is:
  `▸ Worked <duration> · <n> tools · +<added> −<removed>` plus `· <n> inserted` when inserts exist, and an optional output-token count. Labels come from `M.*`, not literals.
- Clicking the summary toggles the group. Expanding renders members with their **normal** card rendering (each member keeps its own fold state). `Ctrl+O` is the only "expand everything" gesture: it expands every group and every card; turning it off restores each item's own state. A folded group is openable without Ctrl+O.
- ANSI terminal projection: member blocks render zero rows while folded. The summary is a synthetic `TurnHeadBlock` appended at turn start; members remain flat transcript blocks but are projected hidden/visible by a `TurnController` predicate. Folding or unfolding a settled group calls `host.replayHistory({ preserveDock: true })` once, the same mechanism `refreshPresentation` already uses for retired blocks (`modes/interactive/transcript.tsx:227-247`). No replay happens on hover; only on explicit toggle or at turn close.
- TSP projection: `Transcript.nativeNodes` (`ui/shell/transcript.tsx:347-380`) wraps contiguous turn members into `col role="zeta.turn"` with optional props `collapsed`, `summary`, `state`, `startedAt`, `completedAt`, `toolCalls`, `inserts`. These are added as optional fields to `TspColProps` (`packages/wire/src/tsp.ts`), so older hosts render a plain expanded column and lose nothing.
- The host's existing tool grouping (`renderer.tsx:922-960`) is disabled **inside** a `zeta.turn` wrapper; outside a wrapper it keeps today's `display.tspToolCards` behavior. This prevents double folds. `display.tspToolCards: "full"` disables host grouping only, not the turn fold.
- The setting is `display.turnCollapse` (boolean, default `true`). Off restores the pre-1.5.43 flat transcript with per-card folds.

### D6. Tool fold defaults and Ctrl+O

One policy table, one file: new `packages/coding-agent/src/ui/tools/fold-policy.ts`.

| Tool family | Default | Rendering |
|---|---|---|
| `write` | **expanded** | `open: true` on call and result views; body capped at 40 rows with `… n more (ctrl+o)`; a user fold still wins; message/proc/cfg URL cards stay folded |
| `read`, `read_url`, `web_search`, `grep`, `glob`, `find`, `ast_grep` | **compact** | one head row (`zeta.tool.compact`); click expands to the normal card |
| `bash` | **folded** | head + `preview` rows (current 10-line shell preview) |
| `edit`, `apply_patch`, `ast_edit` | folded | head + diff preview |
| `task`, `wait`, `todo`, `goal`, `eval`, `mcp`, `github`, `gitlab`, `lsp`, `memory.*`, `autoresearch.*` | folded | head + preview |
| `propose`, `report_issue`, `ask`, `resolve`, `reject` | inline | no frame, head + disclosed body |
| unknown/extension presenter | folded | presenter's own `open`/`folded` wins |

Precedence, highest first: user's per-card toggle (`input.fold`) → presenter `open` → global Ctrl+O (`display.toolOutputExpanded`) → presenter `folded`/streaming default → family default. Errors always override compact: a failed call shows the head and up to eight error rows even when its family is compact.

`Ctrl+O` (`app.tools.expand`) remains the single full-expansion gesture. It expands every tool card and every turn group. `Ctrl+Shift+O` keeps cycling `display.toolActivity` (`modes/controllers/input-controller.ts:4157-4184`).

### D7. Closed-sidebar bottom HUD: TODO left, agents right

Replace the two stacked dock slots with one composite slot:

- New `packages/coding-agent/src/ui/dock/bottom-hud.tsx` → `row role="zeta.hud.bottom"` with two `col` children: `zeta.hud.bottom.todo` (left 50%) and `zeta.hud.bottom.agents` (right 50%).
- New terminal look `packages/coding-agent/src/ui/styles/dock/bottom-hud.ts` paints each half at `Math.floor((width − 1) / 2)` cells with a one-cell gap. Below 60 columns the halves stack vertically; below 40 only their headers draw.
- `DockSlot` gains `"bottomHud"` and `TERMINAL_DOCK` replaces `"todo"`/`"subagents"` with it (`packages/coding-agent/src/ui/shell/dock.ts:8-40, 47-70`). `NATIVE_DOCK` keeps its pills/tray for now; native hosts get the same action ids, not the same layout.
- `#mountDock` (`packages/coding-agent/src/modes/interactive/frame.tsx:874-877`) mounts the composite slot when `!sidebarVisible() && !startScreen.active()`. The subagent half therefore appears whenever TODO appears; the current `#railShown()` gate is the bug and is removed.
- The sidebar keeps the full plan (`packages/coding-agent/src/modes/components/sidebar.ts:240-275`). The bottom TODO is a summary: `TODO 2/5 · current task`, with each half's own fold state. Folded shows the active stage; the `… n more` row expands downward like the sidebar. Hover peeks the active stage's tasks (up to five rows) at the bottom; click pins the expansion. TSP uses `hovercard` for the peek; the TUI uses `cx.hovered(node)` on the half (no replay, dock-only layout change).
- Both halves are ordinary `col` children with standard `tree`/`agent` rows; the painter only sets widths and the hover band. No per-page styling.

### D8. One agent click/action contract

Canonical action ids (wire `TspAction` strings), with the current spellings retired in the same batch:

| Surface (file:line today) | Today | New |
|---|---|---|
| Dock subagent header hit (`ui/styles/dock/subagents.ts:107`) | `subagents.hub` | `agents.hub.open` |
| Dock header JSX (`ui/dock/subagents.tsx:206`) | `subagents.hub` | `agents.hub.open` |
| Dock row TUI (`ui/styles/dock/subagents.ts:117-147`) | `subagents.focus=<id>` | `agents.agent.open:<id>` |
| Dock row JSX (`ui/dock/subagents.tsx:220`) | `subagents.activity=<id>` | `agents.agent.open:<id>` |
| Sidebar header (`modes/components/sidebar.ts:305`) | `open` | `agents.hub.open` |
| Sidebar row (`modes/components/sidebar.ts:332`) | `activity` | `agents.agent.open:<id>` |
| HUD pill (`ui/dock/pills.tsx:184-199`) | `agents.open` | `agents.hub.open` |
| Composer viewing header (`ui/composer/composer.tsx:114, 2510`) | `focus:<id>` | `agents.agent.open:<id>` |

Control and state names:

- Controls: `AgentsHubLink` (header, pill, sidebar header), `AgentRowLink` (dock/sidebar rows, composer chip), `BottomHud` (the split), `TurnFooter`, `TurnGroup`.
- States: `idle | hover | focus | pressed | disabled` for links; `folded | peek | expanded` for the bottom halves and turn groups.
- Routing: `agents.hub.open` → `showAgentHub({ initialSection: "agents" })`; `agents.agent.open:<id>` → `showAgentHub({ activityAgentId: id })`. `#focusSubagentFromHud` (`modes/interactive-mode.ts:2343`) is no longer a row action; "view transcript" becomes an explicit control inside the agent page. The hub's own definition row keeps `showAgent(id)`.
- One handler table (`modes/interactive-mode.ts`), one action constant file (`ui/components/actions.ts`, new). No renderer may invent an action string. A row with no wired handler emits no hit and no hover band.
- Accessibility: every icon-only control carries `aria` + `title`; `agents.hub.open` reads "Open Agent Hub"; `agents.agent.open:<id>` reads "Open <agent name>".

### D9. Subpages and Escape close

- Every page whose cancel key is Escape sets `closeAction: "overlay.close"` on its root overlay. `showSheet`/the overlay manager installs one close handler, so every page closes through the same path (`packages/coding-agent/src/ui/overlays/sheet.tsx`, `ui/shell/overlays.ts`).
- The terminal `overlay` painter reserves the top-right cells of the top border for a `zeta.ui.close` glyph when `closeAction` exists, emits its hit, and sends `overlay.close` (`packages/tui/src/term/painters/overlay.ts`).
- The TSP host keeps its single injected `.tsp-dialog-close` when `closeAction`/modal is present (`renderer.tsx:858-866, 894`). It must not inject a second control when the page already draws a `zeta.ui.close`; the rule is: overlay sheets are host-closed, full-screen pages draw their own `Close` in the header.
- Pages in scope: `/models`, `/agents`, `/cd` (workdir menu), version/update, settings, session picker/tree, resume, trajectory, usage dashboard, transcript viewer, and every extension sheet. Each gets the same top-right control and the same Escape route; no page keeps a bare `EscCloseButton` exception.
- `q` remains opt-in for full-screen apps that already document it. Destructive confirmations keep their own explicit confirm key.

### D10. TSP consumption path (same definitions, no cross-workspace import)

Per ADR-0180/design tokens, no cross-workspace imports are allowed. The contract is repeated at the bundle boundary and parity is enforced by tests:

1. `packages/wire/src/tui-components.ts` exports the manifest (`role`, `kind`, `variants`, `states`, `actions`, `keyboard`, `aria`).
2. The agent registry (`ui/components/registry.ts`) registers one role painter per manifest entry under `ui/styles/components/`. A test asserts every manifest entry has exactly one painter and every component-role painter is in the manifest.
3. `terminal/frontend/app/view/term/tsp/components.ts` mirrors the manifest with its DOM classes and ARIA roles (`.tsp-button`, `.tsp-iconbtn`, `.tsp-dialog-close`, `.tsp-actionrow`, `.tsp-card`, `.tsp-turn`, `.tsp-turn-footer`, `.tsp-hud-bottom`). `terminal/frontend/app/view/term/tsp/components.test.ts` compares the role set against the wire manifest (read as a file; no runtime import).
4. `scripts/check-tui-component-parity.ts` (new, wired into `bun check`) compares the wire manifest, the agent registry and the TSP mirror, and fails on a missing role or a page-level `defineRolePainter` outside `ui/styles/components/` for these five roles.
5. Page CSS may style layout containers (`.tsp-hub-body`, `.tsp-picker-*`), never controls. The renderer's existing role special cases (`zeta.btn`, `zeta.compact`, `zeta.activity`, `zeta.ask.card`) move to the new names or stay as layout exceptions documented in the manifest test.

### D11. Theme/settings matrix (no layout may depend on theme)

Layout inputs: width, `display.chatStyle`, `display.toolActivity`, `display.turnCollapse`, `display.turnFooter.*`, `statusLine.*`, `tui.sidebar`, `symbolPreset`. Theme (`theme.dark`, `theme.light`, `theme.name`) is color-only.

| Combination | Composer | Turn footer | Tool card | Subpage | Assertion |
|---|---|---|---|---|---|
| dark + unicode + reader + detailed + default status line | full | one row, all fields | framed, folded by family | framed + close | baseline |
| light + unicode + reader + detailed + default | identical rows, different SGR | identical rows | identical rows | identical rows | row count and visible widths equal to baseline |
| dark + nerd + main + concise + minimal | narrower column, fewer segments | identical | one concise row per call | identical | only width/segment count changes |
| light + ascii + console + hidden + full | 68-cell card | identical | no tool rows | identical | `toolActivity: hidden` removes cards, not the footer |
| custom theme (`titanium` etc.) + unicode | identical | identical | identical | identical | theme name never changes rows |
| any theme + `statusLine.showHookStatus: false` | one fewer composer row | identical | identical | identical | toggle removes exactly one row |
| sidebar on / collapsed | bottom HUD absent / present in two halves | identical | identical | identical | collapsed shows both halves, never one |

The pair-shape test paints the same fixture under dark/light and every symbol preset and asserts `rows.length` and `visibleWidth(row)` equality after glyph substitution; emoji-capable glyphs are measured with the same `EmojiSupport` the symbol set uses (`CONSERVATIVE_EMOJI` in tests).

### D12. Localization and documentation

- Every new user-visible string goes through `M.*` (`packages/coding-agent/src/i18n/messages.ts`, `en.ts`, `zh.ts`): turn-field titles, group summary, bottom HUD headers, agent-link aria, close label reuse.
- Settings labels/descriptions go to `packages/coding-agent/src/modes/settings.ts` + `config/settings-zh.ts`; docs rows go to `docs/settings.md`.
- TSP host strings (`common.close`, turn-group labels the host renders itself) go to `terminal/frontend/i18n/index.ts`; parity test already exists.
- `docs/tui.md` gains a "Turn footer, folding, and component chrome" section with the user-facing terms and the fixed timestamp format; `docs/settings.md` gains every new key in the appearance table.

## Contracts

### TurnUsageSummary (post-migration)

```ts
export interface TurnUsageSummary {
  readonly elapsedMs: number | undefined;   // completedAt - startedAt, > 0
  readonly input: number;                   // prompt tokens + cache writes + orchestration
  readonly output: number;                  // output tokens + orchestration
  readonly cost: number;
  readonly requests: number;
  readonly contextTokens: number;           // last request prompt tokens
  readonly requestMs: number;               // last request duration
  readonly requestOutput: number;           // NEW: last request output, for ⚡
  readonly completedAt?: number;            // turn-end message completion time
  readonly tokensPerSecond: number;         // requestOutput * 1000 / requestMs, else 0
  readonly turnTokensPerSecond: number;     // output * 1000 / elapsedMs, else 0
}
```

`TurnUsageTally.add` records `requestOutput = usage.output` before the stop check. `tokensPerSecond` changes meaning from turn-average to final-request rate; the turn-average value moves to `turnTokensPerSecond`. Fix every constructor and test in the same change: `modes/types.ts:283`, `modes/utils/ui-helpers.ts:638`, `ui/transcript/messages/assistant-message.tsx:121`, `test/ui/transcript/messages/assistant-message.test.tsx`, and the transcript replica.

### Turn group wire shape

```ts
// additions to TspColProps, all optional and ignored by older hosts
collapsed?: boolean;
summary?: TspText;
state?: "running" | "done" | "error" | "aborted";
startedAt?: number;
completedAt?: number;
toolCalls?: number;
inserts?: number;
```

Role `zeta.turn`; children in transcript order; the opening prompt and the final answer are siblings, not children.

## File map

### New

| Path | Purpose |
|---|---|
| `packages/wire/src/tui-components.ts` | Semantic component manifest |
| `packages/coding-agent/src/ui/components/registry.ts` | Agent-side component roles/actions |
| `packages/coding-agent/src/ui/components/actions.ts` | Canonical action ids |
| `packages/coding-agent/src/ui/styles/components/{button,icon-button,close,action-row,card}.ts` | The only role painters for the five components |
| `packages/coding-agent/src/ui/transcript/turn-group.tsx` | Turn group node + head |
| `packages/coding-agent/src/ui/styles/messages/turn-group.ts` | Turn group painter |
| `packages/coding-agent/src/ui/transcript/turn-footer.tsx` | Turn footer component |
| `packages/coding-agent/src/ui/styles/messages/turn-footer.ts` | Footer role painter over `statusRow` |
| `packages/coding-agent/src/modes/interactive/turn-group.ts` | Turn controller/projection |
| `packages/coding-agent/src/ui/tools/fold-policy.ts` | Per-tool default fold table |
| `packages/coding-agent/src/ui/dock/bottom-hud.tsx` | TODO/agents split |
| `packages/coding-agent/src/ui/styles/dock/bottom-hud.ts` | Split painter |
| `packages/coding-agent/src/utils/time-format.ts` | `formatTurnTimestamp` |
| `terminal/frontend/app/view/term/tsp/components.ts` | TSP mirror + class/ARIA map |
| `scripts/check-tui-component-parity.ts` | Cross-bundle parity gate |

### Changed

| Path | Change |
|---|---|
| `packages/tui/src/term/painters/button.ts` | states: hover band, `on`, disabled/busy, icon-only, role-aware |
| `packages/tui/src/term/painters/buttons.ts` | action-row gaps and per-child hits unchanged; role support |
| `packages/tui/src/term/painters/card.ts` | header hover, fold marker, `zeta.ui.card` |
| `packages/tui/src/term/painters/tool.ts` | header hit/hover parity with the role painter |
| `packages/tui/src/term/painters/overlay.ts` | top-right close from `closeAction` + hit |
| `packages/tui/src/term/widgets/button.ts` | key + press parity |
| `packages/wire/src/tsp.ts` | optional turn props on `col` |
| `packages/coding-agent/src/ui/overlays/panels/common.tsx` | components emit new roles; `Close` |
| `packages/coding-agent/src/ui/overlays/sheet.tsx`, `ui/shell/overlays.ts` | one `overlay.close` handler |
| `packages/coding-agent/src/ui/overlays/pickers/{model-hub,agents-hub,workdir-menu}.tsx` | ActionRow/Card/Close adoption |
| `packages/coding-agent/src/ui/overlays/panels/update-page.tsx` | same; version/update subpage close |
| `packages/coding-agent/src/ui/transcript/messages/assistant-message.tsx` | remove `zeta.turn.usage`; turn controller owns it |
| `packages/coding-agent/src/ui/styles/messages/assistant.ts` | delete `turnUsageRows` and the `zeta.turn.usage` branch |
| `packages/coding-agent/src/modes/view-model/overlays/usage-row.ts` | new fields/semantics |
| `packages/coding-agent/src/modes/utils/ui-helpers.ts` | feed the controller, not the assistant model |
| `packages/coding-agent/src/modes/interactive/transcript.tsx` | register turn membership; native wrapper |
| `packages/coding-agent/src/ui/shell/transcript.tsx` | `zeta.turn` wrapper in `nativeNodes` |
| `packages/coding-agent/src/modes/interactive/frame.tsx` | mount `bottomHud`; fix `#railShown` gate |
| `packages/coding-agent/src/ui/shell/dock.ts` | `bottomHud` slot |
| `packages/coding-agent/src/ui/dock/subagents.tsx`, `ui/styles/dock/subagents.ts` | one row action; header action |
| `packages/coding-agent/src/modes/components/sidebar.ts` | same actions |
| `packages/coding-agent/src/ui/dock/pills.tsx` | `agents.hub.open` |
| `packages/coding-agent/src/ui/composer/composer.tsx` | `agents.agent.open:<id>` |
| `packages/coding-agent/src/modes/interactive-mode.ts` | one action table; remove divergent handlers |
| `packages/coding-agent/src/modes/settings.ts`, `config/settings-zh.ts` | new settings + zh |
| `packages/coding-agent/src/i18n/{messages,en,zh}.ts` | new strings |
| `packages/tui/src/theme/data/symbols.json` | `turn.elapsed`, `turn.input`, `turn.output`, `turn.context` in unicode/nerd/ascii + fallbacks |
| `terminal/frontend/app/view/term/tsp/renderer.tsx` | `zeta.turn` fold; stop host grouping inside it; new close role |
| `terminal/frontend/i18n/index.ts` | host-rendered labels |
| `docs/tui.md`, `docs/settings.md` | user-facing contract |
| `document/adr/README.md` | index row for 0207 |

## Migration steps

1. **Manifest and parity gate.** Add `packages/wire/src/tui-components.ts`, the agent registry, the TSP mirror and `scripts/check-tui-component-parity.ts`. Land it with the old roles still mapped, so the gate is green before the UI changes.
2. **Primitives.** Add hover/focus/pressed/disabled/busy states to `button.ts`; add `Close` and the overlay close control; add the shared Card/ActionRow role painters. Add `turn.*` symbol keys and the timestamp formatter with TZ tests.
3. **Telemetry model.** Add `requestOutput` and `turnTokensPerSecond`; redefine `tokensPerSecond`; fix `bun run check:ts` fallout in `modes/types.ts`, `ui-helpers.ts`, `assistant-message.tsx`, the transcript replica and every test constructor.
4. **Turn footer.** Build `TurnFooter` as a `status` bar with the field/action settings (all defaults `true`), mount it as a sibling block after the final answer, delete `turnUsageRows`, and remove `AssistantMessageModel.turnUsage`.
5. **Fold policy and Ctrl+O.** Add `fold-policy.ts`; set `open: true` for `write`; compact for read/search; folded for bash; errors always open. Add the header hover band in `paintLook` and the generic tool painter. Add precedence tests.
6. **Turn grouping.** Add the `TurnController`, membership registration, the summary head block, ANSI projection through `replayHistory`, and the `zeta.turn` native wrapper. Disable host tool grouping inside a turn wrapper. Default `display.turnCollapse: true`.
7. **Bottom HUD and actions.** Add `bottomHud`, remove the two slots, fix the `#railShown` gate, implement the 50/50 split + hover peek + narrow stacking. Replace every agent/click action with the canonical ids and delete the old handlers.
8. **Page adoption.** Rewrite `ActionButton`/`IconButton`/`QuietButton`/`EscCloseButton` to the new roles; migrate Models, Agent Hub, `/cd`, version/update, settings and the rest to ActionRow/Card/Close; remove page-local control chrome. Set `closeAction` on every overlay sheet.
9. **TSP parity.** Map the new roles, render `zeta.turn` folds, keep the single close injection, and run the parity + grouping tests.
10. **Docs and localization.** Add all M keys (en/zh), settings labels/descriptions, `docs/tui.md` and `docs/settings.md`; add the ADR index row. Run the narrow checks, then `bun run check:ts`.

## Tests

- `packages/tui/test/term/button-states.test.ts` — hover/focus/pressed/disabled/busy/on, icon-only, `on` selected band, narrow width.
- `packages/tui/test/term/overlay-close.test.ts` — top-right close hit, `Escape` equivalence, head truncation, modal/non-modal.
- `packages/coding-agent/test/ui/components/manifest.test.ts` — one painter per manifest role; no page-level painter for the five roles.
- `packages/coding-agent/test/ui/turn-footer.test.tsx` — field formats (TZ=UTC), per-field toggles, master off, action gating, narrow-width drop order, error turn.
- `packages/coding-agent/test/ui/turn-footer-settings.test.ts` — all defaults `true`, zh parity, docs table row.
- `packages/coding-agent/test/ui/turn-collapse.test.tsx` — membership, mid-turn insertion, checkpoint demotion, final answer outside, warnings outside, expand/collapse, `replayHistory` once, setting off.
- `packages/coding-agent/test/ui/tool-fold-policy.test.tsx` — write expanded, read/search compact, bash folded, user fold precedence, Ctrl+O precedence, error override.
- `packages/coding-agent/test/ui/tool-header-hover.test.tsx` — band only on the header, not the body, under dark and light.
- `packages/coding-agent/test/ui/bottom-hud.test.tsx` — 50/50 split, 60/40-column fallback, hover peek, sidebar-collapsed shows both halves (regression), sidebar-visible shows neither.
- `packages/coding-agent/test/modes/agent-actions.test.ts` — every surface emits `agents.hub.open` or `agents.agent.open:<id>`; no `subagents.*`, `agents.open`, `focus:` remains; handler routes to the right Hub option.
- `packages/coding-agent/test/ui/theme-layout-matrix.test.tsx` — the D11 matrix: equal rows/widths across themes; expected deltas across chatStyle/toolActivity/statusLine/turnFooter/sidebar.
- `packages/coding-agent/test/modes/interactive/status-line.test.ts` — `TurnUsageSummary` new fields and fallbacks.
- `terminal/frontend/app/view/term/tsp/components.test.ts` — role mirror parity, ARIA/class map, single close, no bespoke control selectors.
- `terminal/frontend/app/view/term/tsp/renderer.test.tsx` — `zeta.turn` folded/expanded, no double grouping, old-host fallback (unknown props ignored).
- `bun scripts/check-tui-component-parity.ts`, `bun run check:ts`, `bun scripts/check-i18n-consistency.ts`, `bun scripts/check-adr-index.ts`.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| `replayHistory` on every fold toggles flicker and loses scroll position | High in long sessions | Replay only on explicit toggle/turn close, never hover; preserve the viewport anchor; coalesce to one replay per frame (existing `#oweReplay` pattern) |
| Whole-turn collapse hides a user's steering message | Users think their input vanished | The insertion stays inside the group with a `↳ inserted` badge and a count in the summary; expansion always shows it; standard prompts never hide |
| A long turn holds too many live rows before settlement | Memory/perf on ANSI | Live peek shows only the current member; members are checkpoint-settled per round; a hard cap on live rows |
| Emoji (`💾`, `⏱`, `⚡`) are double-width and vary by terminal | Misaligned footer | Render through `theme.symbols`, measure with `visibleWidth`, use the existing `EmojiSupport` fallbacks; ascii preset uses text labels |
| 13 new settings + a master switch | Settings bloat, docs drift | One group in Appearance, zh parity test, docs row per key, master-off test |
| Defaults ON change every existing turn's look | Users who preferred the flat transcript | `display.turnFooter` and `display.turnCollapse` are explicit off switches; release notes call out the default change |
| Double grouping in TSP (host tool group inside turn group) | Nested folds, confusing counts | Host grouping is disabled inside `zeta.turn`; test both `grouped` and `full` |
| Role rename breaks the TSP host and custom CSS | Blank or unstyled controls | One release, parity gate, host map updated in the same batch; no aliases |
| `TurnUsageSummary` semantics change (`tokensPerSecond`) | Silent metric drift | Rename/add `turnTokensPerSecond`, update every constructor, add a unit test with a known request |
| Hover peek in the bottom HUD shifts the composer | Pointer jitter | Peek only in the dock (never scrollback), no replay, short leave grace; disable on terminals without mouse reporting |
| Fixed timestamp ignores locale/12-hour settings | Surprise for some users | Documented as the OMP-native field; tooltip explains it; it is a toggle |

## Consequences

- TUI and TSP finally render one definition of buttons, cards, close controls, the turn footer and the turn group; a page can no longer ship a private look for a shared control.
- The terminal gains a real turn-level reading mode: one summary per completed turn, expandable without Ctrl+O, while Ctrl+O stays the "expand everything" gesture.
- The footer becomes data-honest: end time from `completedAt`, request duration from the final request, throughput from the final request, context from the last prompt. Missing data omits fields instead of printing zeros.
- ANSI folding is projection + replay, not re-parenting; this keeps block identity, copy/selection and existing settle semantics, at the cost of one scrollback rebuild per explicit toggle.
- The bottom HUD becomes two halves with independent folds; the sidebar remains the full plan. Agent navigation has one vocabulary across dock, sidebar, pills, composer and TSP.
- The settings surface grows by 15 keys; the release notes and `docs/settings.md` must state the new defaults.

## Alternatives

- **Keep the bespoke turn painter and add the missing children to it.** Rejected: it recreates the same drift for every future field and keeps TSP and TUI divergent. A shared `status` bar with priority fitting is smaller and testable.
- **Implement whole-turn collapse only in TSP.** Rejected: the standalone terminal is the acceptance baseline (ADR-0139); a TSP-only reading mode would make the two products disagree about the same transcript.
- **Re-parent blocks into a container on fold.** Rejected: removing/inserting transcript blocks forces a rebuild per round, breaks block identity, and complicates settle/copy.
- **Hide rows by not settling them until the turn ends.** Rejected: long turns would hold the entire turn in the live region.
- **Keep per-page button styling and add a lint rule only.** Rejected: the owner explicitly asked for one component set; parity needs one painter per role.
- **Put the bottom TODO and agents in the sidebar only.** Rejected: the collapsed-sidebar state is the case that must still show both.
- **Rename only the agent actions, keep `subagents.*` as aliases.** Rejected: aliases preserve the bespoke split and hide dead call sites.

## Open points

- Whether the turn footer is a sibling block (recommended) or a child of the final assistant block. The sibling keeps it outside the group; the child keeps copy/selection adjacent.
- Exact cap for the expanded `write` body (proposed 40 rows) and the live peek (proposed 3 rows).
- Whether the bottom split also lands in the native TSP dock, or stays terminal-only while native keeps its pills/tray. The action contract is shared either way.
- Whether the group summary shows cost/steps in addition to time/tools/changes. Proposed: no cost/steps in the summary; they stay in the footer to avoid duplicate telemetry.
- Whether mid-turn insertions need a distinct tone in the summary badge or only a count.

## Links

- [ADR-0108](0108-omp-19-3-product-fork.md), [ADR-0111](0111-tsp-surface-presentation.md), [ADR-0115](0115-upstream-reference-manual-implementation.md), [ADR-0194](0194-in-app-update-page-restore-and-progress.md)
- [TUI docs](../../docs/tui.md), [Settings docs](../../docs/settings.md), [design tokens](../agents/surface/design-tokens.md)
- [Button painter](../../packages/tui/src/term/painters/button.ts), [Overlay painter](../../packages/tui/src/term/painters/overlay.ts), [Status painter](../../packages/tui/src/term/painters/status.ts)
- [Overlay components](../../packages/coding-agent/src/ui/overlays/panels/common.tsx), [Sheet](../../packages/coding-agent/src/ui/overlays/sheet.tsx)
- [Assistant message](../../packages/coding-agent/src/ui/transcript/messages/assistant-message.tsx), [Assistant look](../../packages/coding-agent/src/ui/styles/messages/assistant.ts)
- [Tool block](../../packages/coding-agent/src/ui/transcript/tool-block.tsx), [Tool look](../../packages/coding-agent/src/ui/styles/tools/block.ts), [Tool contract](../../packages/coding-agent/src/ui/tools/contract.ts)
- [Usage row](../../packages/coding-agent/src/modes/view-model/overlays/usage-row.ts), [UI helper tally](../../packages/coding-agent/src/modes/utils/ui-helpers.ts)
- [Dock slots](../../packages/coding-agent/src/ui/shell/dock.ts), [Dock mount](../../packages/coding-agent/src/modes/interactive/frame.tsx), [Sidebar](../../packages/coding-agent/src/modes/components/sidebar.ts)
- [TSP renderer](../../terminal/frontend/app/view/term/tsp/renderer.tsx), [TSP host](../../terminal/frontend/app/view/term/tsp/host.ts)
