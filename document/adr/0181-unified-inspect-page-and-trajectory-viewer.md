# 0181. Unified Inspect page: Context, read-only Trajectory, and Rewind tabs

- **Status:** Accepted (owner direction recorded 2026-12-21)
- **Date:** 2026-12-21
- **Deciders:** Zeta owner (recorded 2026-12-21)
- **Links:** [ADR-0105](0105-tsp-open-implementation.md), [ADR-0116](0116-tsp-zeta-host-not-tern-parity.md), [ADR-0162](0162-release-order-clean-main-mygo-team-tsp.md), [Slash command internals](../../docs/slash-command-internals.md), [Agent Hub](../../docs/agent-hub.md), [Tree and rewind](../../docs/tree.md), [Zeta features](../../docs/zeta-features.md)

## Context

Context (`/context`), trajectory inspection, and transcript rewind (`/branch`, `/rewind`, double-Escape) were separate surfaces with different layouts and lifecycle rules. Context was a report sheet, Replay was a rewind-specific overlay, and there was no durable read-only projection of a session's turns and steps for the TUI/TSP surface. The owner directed one unified Inspect page with Context, Trajectory, and Rewind as tabs, usable in both TUI and Tern/TSP, while keeping Rewind and turn mutations main-session-only.

## Decision

1. **One full-screen Inspect page with three tabs.** Context, Trajectory and Rewind share one overlay/page (`zeta.inspect`) with a top tab strip (`zeta.inspect.tabs`). Native Tern pages use a stable `main` wrapper containing the tab strip and hidden tab panels, and a stable `dock` wrapper containing the active tab's bar; plain terminals paint the same tab strip and active view. Tabs are selectable by click in Tern and by `Tab`/`Shift+Tab` (the terminal tabs widget's own click/select event also routes to the controller). Switching tabs preserves Rewind selection/filter state and closing the page restores the previous focus.
2. **Command routing.** `/context` opens the Context tab; `/trajectory` opens the Trajectory tab; `/branch` (alias `/rewind`) and double-Escape with `doubleEscapeAction: "rewind"` open the Rewind tab. `/tree` remains the tree navigator and `/fork` remains the fork/placement command. Headless/ACP `/context` and `/trajectory` keep their text report paths.
3. **Read-only Trajectory projection.** `session/trajectory.ts` derives turns, steps (assistant, tool, compaction), statuses, timing, token usage and totals from session entries without writing session state. The Trajectory tab renders that projection as a list and detail view; in the main session turn actions (Edit & resend, Retry turn, Rewind to here, Fork from here) route through the existing turn-action callbacks. No new persistence format or model tool is added.
4. **Focused-subagent scoping.** Context and Trajectory follow `viewSession` when a subagent is focused, using the focused session's model, prompt, messages, entries and session manager. Rewind and turn actions are main-session-only: the Rewind tab is muted and skipped by tab cycling in focused views, direct `/branch`/`/rewind`/double-Escape entry is refused by the existing selector guard, direct `openInspect("rewind")` warns and does not replace the open page, and the trajectory detail shows the actions note instead of mutating actions.
5. **Viewer and rewind contracts stay intact.** Context Viewer navigation and attribution rules are unchanged; RewindSelector keeps its existing branch/fork selection, filter, earlier-turns, sibling-strip and worker/session mutation paths. The Inspect page only hosts them, owns the dock bar for Context/Trajectory, and keeps the Rewind selector mounted in a detached reactive root so its signals survive tab switches.
6. **No new TSP wire kind.** The page uses existing `tabs`, `col`, `row`, `list`, `text`, `card`, `action`/button and page overlay/dock contracts. Tern CSS keeps the Inspect tab strip sticky at the top of the scrolling main region; unknown hosts and the plain terminal backend receive the existing node kinds and an ANSI/text fallback.

## Consequences

- `/context`, `/trajectory`, `/branch`, `/rewind` and double-Escape share one predictable full-screen surface in TUI and Tern, and `Tab`/`Shift+Tab` cycles tabs.
- Context and Trajectory are available for focused subagents, while Rewind and destructive/navigating turn actions cannot be triggered from a subagent view.
- Context stays snapshot-on-open and side-effect-free; Trajectory is derived and read-only. Rewind still changes a session only through the existing branch/fork reward path.
- Tests cover trajectory projection, native Tern tab switching and click selection, Rewind state persistence across tabs, ANSI tab cycling, focused-view scoping and main-only Rewind guards, slash-command routing and command-report focus restoration.
- The native Tern page wrapper adds stable `zeta.inspect.main`/`zeta.inspect.dock` roles; tests and CSS addressing inner tab content unwrap the active wrapper rather than assuming flat page children.

## Alternatives

- **Keep separate Context, Trajectory and Rewind overlays** — rejected: three inconsistent surfaces and duplicate navigation/close behavior; owner requested one Inspect page.
- **Replace `/tree` and `/fork` with tabs** — rejected: `/tree` navigates inside one session file and `/fork` creates/opens another session or multiplexer surface; both remain separate commands.
- **Expose Trajectory as a model tool or persisted store** — rejected: this is a read-only operator view derived from the existing session branch; a new tool or store would add persistence and security surface with no need.
- **Allow focused subagents to rewind** — rejected: rewind/fork rewrite a main session and would strand or mutate the focused subagent's session; focused views stay read-only and return to main first.
- **Add a new TSP tab/page wire kind** — rejected: existing TSP kinds cover the layout, preserving unknown-host and terminal fallback behavior under ADR-0116.

## Links

- [ADR-0105](0105-tsp-open-implementation.md) — TSP page surfaces and dock model.
- [ADR-0116](0116-tsp-zeta-host-not-tern-parity.md) — Zeta-owned TSP wire and fallback.
- [Slash command internals](../../docs/slash-command-internals.md) — `/context`, `/trajectory`, Inspect page and Trajectory projection.
- [Agent Hub](../../docs/agent-hub.md) — focused subagent behavior.
- [Tree and rewind](../../docs/tree.md) — `/tree`, `/branch`/`/rewind`, double-Escape and fork routing.
- [Trajectory projection](../../packages/coding-agent/src/session/trajectory.ts)
- [Inspect page](../../packages/coding-agent/src/ui/overlays/panels/inspect-screen.tsx)
- [Trajectory viewer](../../packages/coding-agent/src/ui/overlays/panels/trajectory-viewer.tsx)
