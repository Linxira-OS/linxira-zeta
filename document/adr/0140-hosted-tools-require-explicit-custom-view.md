# 0140. Hosted tools create a PTY only for an explicitly advertised custom view

- **Status:** Accepted
- **Date:** 2026-12-14
- **Deciders:** Zeta owner
- **Links:** [0137](0137-backend-tools-never-create-local-pty.md), [0139](0139-standalone-first-serve-optional.md)

## Context

`hasUI` answers whether dialogs can reach a person. It does not say that the
executing process can render a PTY/custom view. The web gateway and
backend-attached sessions declare `hasUI` for AskTool/select, but their
`custom()` path cannot draw a local terminal. A PTY created there has no
surface; on Windows the ConPTY console host can flash a window and take focus.

ADR-0137 added a `supportsCustomView` refusal to the gateway, but the bash
schema still inferred PTY support from `session.hasUI`, and the selection
helper treated an absent flag as capable. That left the attach/service path
able to choose a PTY that nobody can display.

## Decision

1. A tool may create a PTY/custom view only when the installed UI context
   explicitly sets `supportsCustomView: true`.
2. Absence of the flag means **unsupported**, not “assume capable”.
3. The local TUI sets it to true. The web gateway sets it to false. Attached
   and headless sessions leave it false.
4. The bash tool's `pty` schema and named-service default use the same
   session capability, so an unsupported host degrades to pipes and reports
   `[pty unavailable; ran without]` instead of creating a console host.
5. Native console-window behavior remains covered by ADR-0137; this ADR closes
   the JS capability path that could still select it.

## Consequences

- A backend-attached bash call never allocates a PTY with no viewer, on Windows
  or Linux.
- Standalone TUI retains interactive PTY support.
- A future client that can render a PTY must advertise `supportsCustomView`
  explicitly; there is no implicit fallback.
- `hasUI` remains the dialogs/AskTool capability and is not reused for PTYs.

## Alternatives

- **Keep `hasUI` as the PTY capability** — rejected: it is true for dialogs on
  hosts that cannot draw a terminal.
- **Set `supportsCustomView` on every UI object** — rejected: a forgotten flag
  would silently regain the bug; the safe default is false.
- **Only gate Windows** — rejected: Linux can create an unviewable PTY and
  steal input too; the capability is platform-independent.

## Links

- [PTY selection](../../packages/coding-agent/src/tools/bash-pty-selection.ts)
- [Bash schema](../../packages/coding-agent/src/tools/bash.ts)
- [TUI UI context](../../packages/coding-agent/src/modes/controllers/extension-ui-controller.ts)
- [Gateway UI context](../../packages/coding-agent/src/server/web-gateway/agents.ts)
