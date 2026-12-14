# 0145. Cross-repository room relay keeps explicit provenance

- **Status:** Accepted
- **Date:** 2026-12-14
- **Deciders:** Zeta owner
- **Links:** [0015](0015-local-super-repo-main-rooms.md), [rooms service](../../packages/coding-agent/src/rooms/service.ts), [tool](../../packages/coding-agent/src/tools/local-rooms.ts)

## Context

The local room database is shared across repositories, but a room event is
scoped to its originating room. Agents that need an explicit handoff should be
able to relay one event into another repository's room without subscribing,
replaying execution, or losing which room/sequence/actor produced the text.
Copy-pasting the body loses that provenance.

## Decision

1. `RoomService.forwardMessage` reads one existing source event and appends one
   new destination event. The target event body quotes the source text and
   carries `metadata.forwardedFrom` with the source room id/name, optional
   repository root, sequence, event id, actor id/name, and timestamp.
2. The forwarding agent must be a member of the destination room. The source
   event is evidence; it never grants execution authority or starts a round.
3. A forward is a one-shot explicit relay. It never subscribes, retries, fans
   out, or creates a cross-repository scheduler.
4. Team rooms remain owner-scoped. They may be a readable source, but not a
   forwarding destination through this path; use the Team API for those rooms.
5. The agent tool is `local_room_forward`; source and target repositories only
   need to share the local room database, not a checkout.

## Consequences

- A receiving room can tell exactly which room and event a handoff came from,
  including when the repositories differ.
- The source room is not mutated, and room delivery rounds are not invented by
  a relay. The destination append follows normal room membership rules.
- No repository files or session transcripts are read by the relay.

## Alternatives

- Copy the body without metadata: rejected; provenance is the feature.
- Automatic subscribe/fan-out: rejected; it would make room content an
  execution channel and remove the explicit one-shot boundary.
- Relay into Team rooms directly: rejected; Team room membership and rounds are
  governed by the owner scope.

## Links

- [ADR-0015](0015-local-super-repo-main-rooms.md)
- [Rooms documentation](../../docs/rooms.md)
- [Tool documentation](../../docs/tools/local_room_forward.md)
