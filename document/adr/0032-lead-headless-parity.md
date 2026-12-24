# 0032. Lead mode is reachable from headless/ACP/IM slash dispatch

- **Status:** Accepted
- **Date:** 2026-11-12
- **Deciders:** A core/product owner (REQ-045 `/lead` parity)
- **Links:** [Agent modes](../../docs/agent-modes.md), [mode service](../../packages/coding-agent/src/session/agent-session.ts), [slash modes](../../packages/coding-agent/src/slash-commands/builtin-modes.ts), ADR-0003, ADR-0031, REQ-045

## Context

`/lead` and its `/pm` alias register only `handleTui`. ACP and IM dispatchers
require `handle` and skip TUI-only entries. The session already owns the shared
mode service: `enterLeadMode`/`exitLeadMode` validate PM workspace identity,
reject plan/goal/vibe conflicts, preserve the previous toolset, and install the
coordination tools. There is no second Lead-mode backend.

## Decision

Add a `handle` to the existing `/lead` (`/pm`) command. It toggles the same
`AgentSession` lead-mode methods used by the TUI, reports the entered PM/team or
disabled state as plain text, and returns a failed result on mode errors. It
does not create an agent, enable Vibe, or bypass the existing PM workspace and
toolset boundary.

**Superseded in practice (2026-12-24).** This decision has no live surface left.
The PM workspace, Lead mode, PM toolset and Secretary availability it routes were
part of the legacy PM/Leader/Secretary foundation deleted in `b458aa2dd82`, and
`/lead`/`/pm` are not registered slash commands. [ADR-0112](0112-peer-main-sessions-no-pm-leader.md)
replaces the model: main sessions are peers, roles are task contracts and
capability scopes, and there is no PM/Leader reporting line to enter or leave.

## Consequences

- Headless, ACP and IM callers can enter/exit Lead mode through the same session
  state and tool activation as the TUI.
- `/pm` remains an alias with identical behavior; the TUI handler is unchanged.
- The PM toolset, Secretary availability and mode-conflict rules stayed owned by
  the existing session service; all three were deleted with the legacy
  foundation (`b458aa2dd82`).

## Alternatives

- Add a separate headless Lead coordinator. Rejected: duplicates mode state and
  the PM tool boundary.
- Keep the TUI-only command and tell clients to attach a terminal. Rejected:
  ACP/IM have no terminal and the session service is already headless-capable.

## Links

- [Agent modes](../../docs/agent-modes.md)
- [AgentSession mode service](../../packages/coding-agent/src/session/agent-session.ts), [slash modes](../../packages/coding-agent/src/slash-commands/builtin-modes.ts)
- ADR-0003, ADR-0031, REQ-045
