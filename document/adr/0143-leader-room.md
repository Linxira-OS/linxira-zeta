# 0143. A separate Leader room for 3–5 Team-mode main agents

- **Status:** Accepted
- **Date:** 2026-12-14
- **Deciders:** Zeta owner
- **Links:** [REQ-218](../requirements-ledger.md), [ADR-0142](0142-session-identity-canonical.md), [Team rooms](../../packages/coding-agent/src/vibe/team-rooms.ts), [Team Hub](../../docs/team-hub.md)

## Context

Team mode already has two reserved rooms per Team source: `team` holds one main
and its direct first-level workers; `mains` holds peer main agents. Neither is a
Leader room: `team` is the owner's own room with a fixed membership, and `mains`
admits every registered peer without a bounded membership or a mention-or-fan-out
policy. Neither implies rank; ADR-0112 removed every management tier.

`REQ-218` asks for a room that can hold 3–5 Team-mode main agents in one window,
routes an `@name` only to the named member, fans out an unmentioned post to all
members, never creates an IM binding, and does not imply hierarchy. The room
kind, membership rule, mention routing and external reachability are contract
changes, so they need this ADR before implementation.

## Decision

1. **`leader` is a third reserved Team room.** It is not a second `mains` mode
   and it is not a worker room. It reuses the existing durable RoomLog,
   RoomService and delivery coordinator; it does not add a task scheduler or a
   transcript store.
2. **Membership is explicit and bounded.** A Leader room has one owning main and
   3–5 live root main agents, including the owner. Every member must be a
   registered root (`isRootAgentRef`) with Team mode enabled. Workers, nested
   subagents and foreign non-main agents are rejected. The cap is checked when
   membership is reconciled; silently truncating a supplied list is not allowed.
3. **Routing is member-explicit.** An `@name`/`@id` that resolves to a current
   member targets only that member. A post with no resolved member mention
   targets every other current member (one durable event, one delivery round).
   External IM text never selects a Leader member.
4. **No IM exposure.** `room: leader` is not an `ImRoomMode`; binding validation
   rejects it and `postImIngress` cannot target a Leader room. Feishu/Discord
   can only reach a Leader through a main agent's own tool call, never through an
   inbound chat binding.
5. **No hierarchy or inheritance.** The room does not create parent/child
   ownership, does not share private memory, tools, credentials or approval
   state, and does not make one member's worker a member. Each main remains its
   own source scope.
6. **One projection.** TUI, Web and TSP read the same `team.graph.get`/Team Hub
   projection and the same room id. A Leader room is not a separate page-local
   store.
7. **Creation and reconciliation are host-owned.** The host reconciles the
   room from the live registry when Team Hub opens; a room with fewer than three
   eligible mains is not exposed, and a membership change retires departed
   mains without deleting the durable log.

## Consequences

- Leader messages remain ordered, durable room events and delivery is
  reference-only; a member still reads the body through the room tools.
- Adding the room kind touches room-id parsing, membership reconciliation,
  delivery eligibility, the graph projection and all three surfaces.
- Leader rooms are local-process/mesh rooms, not cross-machine peers. They do
  not become IM bindings or external contact endpoints.
- A departed main's historical events remain readable; only its future delivery
  is stopped.

## Alternatives

- **Reuse `mains`.** Rejected: `mains` has no bounded membership and its default
  room delivery is already all peers; adding Leader semantics would make one
  room’s policy depend on an invisible mode.
- **Make Leader a client-only view.** Rejected: routing, durability and
  membership would diverge across TUI/Web/TSP.
- **Add a separate scheduler/transport.** Rejected: RoomLog/RoomService and the
  existing delivery coordinator already own ordering and idempotence.

## Open points

- Member admission UI (create/join/leave) is part of the 1.5.31 implementation;
  the wire contract is the existing `team.graph.get` plus a host reconciliation
  operation.
- The room’s display name is derived from its owner and member labels; no
  separate user-editable name is introduced in this ADR.

## Links

- [REQ-218](../requirements-ledger.md)
- [Team rooms](../../packages/coding-agent/src/vibe/team-rooms.ts)
- [Team Hub](../../docs/team-hub.md)
- [Local rooms](../../docs/rooms.md)
