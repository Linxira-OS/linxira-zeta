# 0112. Team collaboration is peer main-session messaging, not PM/Leader hierarchy

- **Status:** Accepted
- **Date:** 2026-12-04
- **Deciders:** Zeta owner
- **Links:** [Rooms design](../super-agent-rooms.md), [Room transport](../../packages/coding-agent/src/rooms/), [Mesh transport](../../packages/coding-agent/src/mesh/), [ADR-0038](0038-two-lane-agent-hierarchy.md), [ADR-0091](0091-team-agent-roles-and-coordinator.md)

## Context

The owner rejects human management hierarchy as an agent architecture. In
particular, PM, Leader, Secretary, and reporting-line roles cause role drift: an
agent starts optimizing for its imagined rank, delegates work it should do
itself, or treats another conversation as an authority instead of evidence. A
four-person team does not need a simulated five-level bureaucracy.

PiBot, the reference team product, does have a **group coordinator**: a
user-chosen Bot that receives unmentioned group messages, writes a plan, and
hands steps to members after the user confirms the plan. That is a functional
dispatcher for one group/round, not a rank. The drift is Zeta's legacy PM/Leader
ownership layer, not the existence of a coordinator.

The hierarchy this ADR rejected has since been removed from the codebase too. It
originally existed in two places:

- The legacy **Super Team** tree (`team/`, `pms/<pm>/`, `team_pms`, PM-owned
  rooms, PM engineer bindings, and the old Team Hub) predated active Team mode.
  ADR-0038 explicitly preserved it under the Super Team name. It was deleted in
  `b458aa2dd82` ("refactor(team): delete legacy PM/Leader/Secretary foundation"),
  so the leak risk this ADR names is now documentation drift, not live code.
- ADR-0091 accepted a "confirming coordinator" and named group roles. That
  decision is compatible with PiBot's functional coordinator; it is not itself
  the PM/Leader hierarchy. The mistake was treating the legacy Team PM rows and
  Lead mode as the implementation of that coordinator.

The active Vibe-backed `/team` path is a peer worker tree: a main session owns
direct workers and a `team` room, and an optional `mains` room contains main
agents only. `/lead` and `/pm` are not registered slash commands. The retired
model can still leak back into design reviews and UI copy, so the vocabulary
rule below remains in force.

The important primitive is different: **one main conversation must be able to
message another main conversation**. Claude Code has demonstrated this shape;
Zeta already has the lower layers:

- `rooms/` has durable ordered events, room membership, direct/parallel/serial
  rounds, reply-to, cursors, and proposal/ack records.
- `mesh/` has live peer delivery, offline mailboxes, wake/revive, and
  acknowledgement.
- `vibe/team-rooms.ts` reserves `team_<key>` and `mains_<key>` rooms and
  delivers messages through `IrcBus`/`AgentSession.deliverIrcMessage`.
- `local_room_read`, `local_room_post`, and `local_room_reply` are the agent
  tool boundary.

What is missing is a **product-level peer address and membership contract**
across independent main sessions, not a management layer.

## Decision

1. **No PM/Leader hierarchy.** Active Team mode has no PM, Leader, Secretary,
   or reporting-line role. It has no durable rank, no manager of managers, and
   no simulated ministry. The user is the only authority. A per-group
   **functional coordinator** remains allowed: it receives unmentioned group
   messages, produces a plan, and dispatches steps after the user confirms it;
   it has no ownership of other main sessions and no authority outside that
   group/round.
2. **Main sessions are peers.** A main conversation is addressed as a session
   peer with a stable session/agent identity. It may explicitly join a `mains`
   or Super Room and exchange direct/mention messages with another main
   conversation. The transport is the existing room log plus mesh; do not add a
   second scheduler or a second transcript store.
3. **Peer messaging is explicit and durable.** A peer message has a host-assigned
   room/thread sequence, sender, target, reply-to, and delivery state. It may be
   delivered live or through the offline mailbox. A recipient reads it at a safe
   turn/tool boundary; it must not interrupt an in-flight tool call. The sender
   never chooses a destination's internal state.
4. **Messages carry no authority.** A peer message cannot grant tools, modes,
   spawn/kill rights, repository writes, or user approval. Another main's
   statement is evidence, not instruction. Home repository instructions and
   tracking remain authoritative for each session.
5. **No automatic forwarding or broadcast fan-out.** A message stays in its room
   or direct thread. Moving a conclusion to another room requires an explicit
   peer/user action. The room layer selects recipients; `task`/`workpool`
   remains the only task fan-out scheduler.
6. **Roles are optional task metadata, not hierarchy.** A module name, persona,
   or assignment may describe what an agent is doing. It never creates a
   reporting line, a permanent manager, or a rank that can override another
   main session.
7. **Legacy PM/Leader is retired.** Do not add PM/Leader commands, UI copy,
   prompts, room kinds, or new database rows. Existing Super Team rows remain
   readable for migration and recovery, but are read-only legacy data. The
   active product must not present them as the current Team model.
8. **Coordination is ephemeral.** A group coordinator may plan and dispatch
   only for its group and only after user confirmation. There is no durable
   manager whose role is to control other main sessions; a plan is a shared
   artifact, not a rank.

This ADR clarifies ADR-0091 (the functional coordinator remains valid) and
supersedes the PM/Leader/Secretary retention and visibility clauses of
ADR-0038. The active Team worker model, direct rooms, worker identity, and
tracking rules in ADR-0038 remain in force.

## Consequences

- Peer messaging becomes the primary collaboration contract; Team Hub is a
  view of peers, rooms, and worktrees, not a management console.
- `mains` room membership and a stable main-session address must be made
  first-class. The existing room log and mesh mailbox are reused; no new
  transport is introduced.
- `/lead`, `/pm`, Lead mode, the Lead system prompt, PM-owned room copy, and the
  active Team status labels must be removed or hard-disabled. Legacy Team CLI
  commands may remain only as explicitly legacy compatibility and must not be
  shown as the active path.
- Room delivery must preserve the existing turn-boundary behavior: direct
  messages may queue/wake; ambient messages are injected at a safe boundary;
  messages never interrupt a tool call.
- Tests must cover two independent main sessions addressing each other,
  offline/reconnect delivery, reply threading, no authority escalation, and no
  automatic cross-room forwarding.

## Alternatives

- **Keep PM/Leader as a compatibility layer.** Rejected: the model leaks into
  prompts and UI, recreates rank drift, and contradicts the owner's direction.
- **Reuse the legacy PM/Leader as the coordinator.** Rejected: that model
  carries durable PM ownership, PM rooms, engineer bindings, and review
  authority. Use a per-group functional coordinator instead.
- **Build a new peer-message transport.** Rejected: rooms and mesh already
  provide durable order, offline mailboxes, wake, and reply; a second transport
  would duplicate failure modes.
- **Broadcast every message to every main.** Rejected: noisy, expensive, and
  destroys explicit recipient intent. Use direct/mention/room membership.

## Links

- [Super Agent Rooms design](../super-agent-rooms.md)
- [Runtime Rooms documentation](../../docs/rooms.md)
- [Room service](../../packages/coding-agent/src/rooms/service.ts)
- [Mesh node](../../packages/coding-agent/src/mesh/mesh-node.ts)
- [Vibe Team rooms](../../packages/coding-agent/src/vibe/team-rooms.ts)
- [Peer main group chat design](../peer-main-group-chat.md)
- [ADR-0038](0038-two-lane-agent-hierarchy.md)
- [ADR-0091](0091-team-agent-roles-and-coordinator.md)
