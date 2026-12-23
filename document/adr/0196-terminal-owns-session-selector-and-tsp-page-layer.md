# 0196. Terminal owns its session selector and TSP page layer; Zeta Resume stays separate

- **Status:** Accepted (owner direction recorded 2026-12-24)
- **Date:** 2026-12-24
- **Deciders:** Zeta owner
- **Links:** [ADR-0186](0186-terminal-1-6-shell-ia-cwd-and-packaging.md), [ADR-0160](0160-terminal-native-go-ui.md), [ADR-0105](0105-tsp-open-implementation.md), [ADR-0116](0116-tsp-zeta-host-not-tern-parity.md), [Terminal AGENTS](../../terminal/AGENTS.md), [MyGo host](../../terminal/mygo-trial/README.md), [requirements ledger](../requirements-ledger.md)

## Context

The owner drew a boundary that the current Terminal UI does not state clearly:
the Terminal's own session records are managed by the Terminal, not borrowed
from Zeta's agent conversation store. Today the native host keeps durable shell
jobs and block metadata (`terminal/pkg/waveobj/wtype.go`, `term:durable`,
`AttachedBlockId`) while Zeta's Resume page reads the agent session store
through `zeta.resume` (`packages/coding-agent/src/cli/session-picker.tsx`,
`modes/controllers/selector-controller.ts`). The two have no single place that
names which one a user is looking at.

The native TSP page layer is also incomplete: a guest page surface can be
detached into a page block (`openTSPPageInPane`, `renderTSPPageBlock`), but there
is no discoverable entry to open a page role such as `zeta.resume`, and page
close/reopen and focus-return semantics are not proven. TUI pages normally close
with Esc; a TSP page inside the Terminal must always show a visible close
control, because the Terminal cannot assume the guest keeps Esc as the only exit.

## Decision

1. **Terminal sessions are Terminal-owned.** A native session selector lists
   durable shell jobs and their attached blocks from the Terminal backend
   (`GetAllJobManagerStatus` / `jobcontrollerconnectedjobs` / `waveobj.Job`),
   with connection, command or cwd, attached block, and running/attached/stopped
   state. It must never read or write the Zeta agent session store (`~/.zeta`)
   and must never create, resume, or steer a Zeta agent.
2. **Zeta Resume stays Zeta-owned.** The existing `zeta.resume` guest page
   (agent conversation picker) remains a TSP page surface. It is not merged into
   the Terminal session selector and does not replace it. The two selectors have
   distinct titles and copy.
3. **Every guest page is reachable and closable.** A live non-inline TSP page
   surface can be opened from the native shell, focused without creating a
   duplicate block, and closed from a visible close control. Closing releases the
   pane without terminating the terminal block; reopening attaches the same
   surface again.
4. **Layer order is fixed.** Page content renders above the right rail and status
   bar; a page's own popover/dialog renders above the page; its close control is
   never covered by the popover backdrop. Esc only closes TUI layers, one at a
   time, and never closes the terminal block or a TSP page.
5. **No release or version change is implied.** These are 1.5/1.6-line UI and
   contract changes; publication stays behind the existing owner gates.

## Consequences

- Windows, desktop, and Android can present session selection with one honest
  rule: the Terminal app selects Terminal sessions; a browser/Android session
  picker that reaches `zetacode serve` selects Zeta conversations. Neither
  silently impersonates the other.
- The Terminal must add a read-only backend listing and a native page; the Zeta
  side must keep `zeta.resume` stable for the TSP host.
- Every new TSP page role must ship with a title, a close path, an empty state,
  and focus-return behavior, or it is incomplete.
- The left permanent sidebar stays removed (ADR-0186); the selector is a page
  opened from the rail/menu, not a resurrected sidebar.

## Alternatives

- **Point the Terminal selector at `~/.zeta` sessions.** Rejected: it mixes two
  owners, violates the node-local Terminal session model, and makes the Terminal
  depend on Zeta's storage.
- **Reuse `zeta.resume` as the Terminal selector.** Rejected: the guest page
  cannot enumerate Terminal jobs and would require an agent/session round-trip
  just to show Terminal state.
- **Keep Esc as the only page exit.** Rejected: a TSP surface is a guest-owned
  page; the Terminal must offer its own close control and hint.
- **Restore the permanent left sidebar.** Rejected by ADR-0186; a page opened on
  demand is the compatible shape.

## Links

- [Terminal session selector tests](../../terminal/mygo-trial/native/shell)
- [TSP page lifecycle](../../terminal/mygo-trial/native/shell/tsp_integration.go)
- [Zeta resume picker](../../packages/coding-agent/src/cli/session-picker.tsx)
- [TSP page roles](../../packages/coding-agent/src/modes/controllers/selector-controller.ts)
