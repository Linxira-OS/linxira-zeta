# 0123. Team identity is stable across the lead's sessions

- **Status:** Accepted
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

A Team's durable identity is its room-store `teamKey` (the hash persisted in the
`team_<key>` room id and every worker record), not the current lead session.
`team attach <teamKey>` re-adopts that stored owner scope from another session in
the same workspace process:

- `VibeSessionRegistry.bindOwnerScope(session, scope)` makes every lookup for the
  new session (`ownerScope`, spawns, kill, sync) resolve the stored scope;
- `attachTeamMode` verifies the owner id, refuses while the process still admits
  that scope (`isTeamScopeActive`) unless `--takeover` deactivates the previous
  holder, enters Team mode through the normal path (`ensureTeam` re-puts the room
  member with the new `homeSessionId`) and replays unread Team-room events;
- workers keep their records and processes; attach never kills them.

Session identity stays the default: `enterTeamMode` continues to create a team
scoped to the current session unless `attach` names one. `/team off` unbinds the
session and leaves the Team; the room log stays durable, so a later attach by key
still works. `/team hub` prints the key.

## Consequences

- A crashed lead no longer strands rooms, tracking, or the board; the attach key
  survives in the durable room ids.
- Single-lead enforcement is process-local: a lead in another process cannot be
  detected yet, so attach from a second process is the operator's explicit call.
- The key replaces a repository check; the Team store is local, and possession of
  the key is what authorizes attach.
- Worker records need no rewrite: their parent binding is the stored scope the
  new session now resolves to. Teams created before this change attach with the
  same key.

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
