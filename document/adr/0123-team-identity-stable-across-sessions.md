# 0123. Team identity is stable across the lead's sessions

- **Status:** Proposed
- **Date:** 2026-12-09
- **Deciders:** Zeta owner
- **Links:** [Agent relay](0122-agent-relay-handoff-document.md), [Vibe runtime](../../packages/coding-agent/src/vibe/runtime.ts), [requirements](../requirements-ledger.md)

## Context

A Team's scope is derived from the *lead session*:

`ownerScope = { ownerId, parentSessionId, parentSessionFile }`
(`vibe/runtime.ts:442-453`).

Every worker record, the room log binding, and `syncTeamMembers` are keyed by
that scope. A new session (`/new`) therefore starts with an empty scope: the
previous workers keep running under the old scope but the new lead cannot see or
steer them, and `killAll` targets the new scope only.

`/relay` deliberately sidesteps this by advising `/clear` in Team mode, because
`resetSessionContext()` keeps the session id. That covers a polluted context, not
a crashed or restarted lead session.

## Decision

Give a Team an identity independent of the lead session: a `teamId` persisted
per repository (under the Team store, next to the room log). The owner scope
keeps `ownerId` and the repository root; `parentSessionId` becomes the *current
lead binding* rather than the identity. `team attach <teamId>` re-adopts a Team
from another session in the same repository:

- activate the existing scope and ensure the Team exists;
- rebind the lead to the current session id/file and rewrite the worker records'
  parent binding;
- replay the room log tail so the new lead sees pending deliveries;
- keep workers running; never kill them on attach.

Session identity stays the default: `enterTeamMode` continues to create a team
scoped to the current session unless `attach` names one. Detach (session ends
without `/team off`) marks the Team `orphaned` with the last known lead, so a
later `attach` can report what it inherits.

## Consequences

- A crashed lead no longer strands workers, tracking, or the board.
- Team state becomes repository-scoped, so two leads can target one team; the
  attach path must refuse while another live lead holds it (single-lead rule)
  unless the owner explicitly takes over.
- Worker records need a migration step for the rebinding; a team created before
  this change can only be attached by its original session.
- Cross-repository attach stays impossible: the scope check keeps the root.

## Alternatives

- **`team relay` only** (write a document, `/clear`): solves context pollution,
  not a dead session.
- **Cold restart** (kill all, respawn from briefs): safe but loses in-flight
  worker output and room continuity.
- **Global Team store keyed by nothing**: two repositories would collide, and any
  session in the repository could steer any team.

## Links

- [Agent relay](0122-agent-relay-handoff-document.md)
- [Vibe runtime](../../packages/coding-agent/src/vibe/runtime.ts)
- [Requirements](../requirements-ledger.md)
