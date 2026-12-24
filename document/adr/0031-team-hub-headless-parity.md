# 0031. Team Hub headless/ACP/IM parity uses the existing Team read model

- **Status:** Accepted
- **Date:** 2026-11-12
- **Deciders:** A core/product owner (REQ-045/046 implementation)
- **Links:** [Team Hub surface](../../docs/team-hub.md), [team hub data](../../packages/coding-agent/src/vibe/team-hub-data.ts), [slash commands](../../packages/coding-agent/src/slash-commands/builtin-zeta.ts), ADR-0003, ADR-0009, REQ-045, REQ-046

## Context

`/team hub` originally registered only `handleTui`. ACP and IM dispatchers
require `handle` and therefore skipped it, even though `/initzetateam` and
`/teamworker` already shared headless handlers. Team Hub data was projected by
`createTeamHubDataSource` from the real global Team database; the TUI and the
standalone `zetacode` Team-root entry both consumed that same source. There was
no second Team backend and no synthetic agent/room status. That database and its
projection helpers were deleted in `b458aa2dd82`; the decision below is kept for
its parity rule, which the current Vibe-backed Hub still follows.

## Decision

Add a `handle` to the existing `/team hub` slash command. It resolves the Team
entry for the session cwd, loads the existing Team Hub snapshot through the live
Vibe Team source, and renders a pure plain-text projection of the same rooms,
workers, tasks, default selected room, and honest warning/empty state.
`handleTui` stays the TUI entry; both paths share the read model and the
same room/task services. `/team hub` keeps the existing command surface: it
opens the default Hub snapshot and adds no room-name argument parser.

An empty Team renders no invented rooms. It states the real next CLI steps
(`team pm add`, `team room create`, `team room list`, and the new member verbs)
and a missing database row keeps the existing warning. Add `team room member
add/remove` CLI verbs that call the existing `addRoomMember`/`removeRoomMember`
services, so room and member guidance points at real commands.

**Superseded in scope (2026-12-24).** The PM/engineer/task rows, the
`team pm add` step and the `zetacode team` CLI family this decision projected
were part of the legacy Team database, deleted in `b458aa2dd82`. What survives is
the actual decision: `/team hub` has a headless plain-text projection that shares
one read model with the TUI, and an empty or inactive Team is reported honestly
rather than fabricated. The current surface is documented in
[Team Hub and Team surfaces](../../docs/team-hub.md).

## Consequences

- Headless, ACP, IM and TUI reach one Team read model; no daemon, agent status
  or cross-machine Team is introduced. The store behind that read model is now
  the live session/room projection, not the deleted Team database.
- The slash command gains a plain-text contract suitable for ACP/IM output;
  TUI-only behavior is unchanged.
- Empty or inactive-Team states remain honest and actionable instead of showing a
  blank screen or fabricated rows.

## Alternatives

- Add a separate headless Team backend. Rejected: it would duplicate the Team
  read model and create a second source of truth.
- Make IM/ACP launch the TUI overlay. Rejected: those dispatchers require
  `handle` and have no terminal UI.

## Links

- [Team Hub surface](../../docs/team-hub.md)
- [Team Hub data](../../packages/coding-agent/src/vibe/team-hub-data.ts), [text projection](../../packages/coding-agent/src/server/pages-host/ops/team-projection.ts), [slash commands](../../packages/coding-agent/src/slash-commands/builtin-zeta.ts)
- ADR-0003, ADR-0009, REQ-045, REQ-046
