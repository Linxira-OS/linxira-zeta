# 0191. Agent mesh v4 advertises every live top-level root and binds only real owners

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Zeta owner (reported cross-instance `agent://peers` listing connected clients as live, messages not reaching/replies not waking real instances, and dead entries persisting; requested the fix in the next 1.5.37 release); contract recorded by the implementing agent
- **Links:** [ADR-0112](0112-peer-main-sessions-no-pm-leader.md), [ADR-0139](0139-standalone-first-serve-optional.md), [ADR-0166](0166-default-workspace-outbound-only-mesh.md), [agent hub](../../docs/agent-hub.md), [read tool](../../docs/tools/read.md), [write tool](../../docs/tools/write.md)

## Context

The daemon `agents` room (`packages/coding-agent/src/daemon/modules/agents.ts`)
is the machine-local transport for `agent://<pid>` peer reads, writes, and
wakes across standalone ZETA and connected `zeta code` processes. Its v3
advertisement carried one primary root per PID: `project`, `sessionFile`,
`title`, `status`, and that root's subagents.

That model does not match the two real process shapes:

- A `zetacode serve` host owns several live top-level sessions in one process
  (the coordinator plus every attached/root session). v3 could advertise only
  one of them, so peer messages addressed to another session collapsed onto the
  host's primary agent or failed target resolution.
- An attached TUI client (`BackendAttachLink`) creates a local display replica
  and registers it in the local `AgentRegistry`. v3 bound the mesh from the
  client at startup, so the mesh advertised the replica as a live peer. Other
  instances could list and send to that PID, but the replica is not an owner:
  delivery went to a display copy rather than the host session that can answer,
  and closing/reconnecting left misleading liveness. The host itself did not
  join the agents room at all.
- A standalone interactive session bound its mesh from the early session
  creation path, before any attach decision; `/standalone` demotion later had no
  owner-side mesh to advertise the newly local session.

The owner observed all four combinations (standalone/connected × standalone/
connected): peers appeared as live PIDs, messages produced no reply, and dead
entries persisted in `agent://peers`. The root causes are the single-root wire
model, replica advertising, and missing host owner mesh — not a daemon room
forwarding failure.

## Decision

1. **Wire protocol v4 carries a root list.** `MeshState.roots?: MeshRoot[]`
   advertises every live top-level root of a process (`id`, `project`,
   `sessionFile`, `status`, `agents`, and optional `title`, `sessionId`,
   `lastActivityAt`). The existing top-level fields mirror the primary root
   (`Main` when present, else the first root) for compatibility. Older peers
   without `roots` resolve as one synthetic root. `AGENT_MESH_VERSION = 4`;
   daemon modules whose version does not match stay unjoined and report a clear
   connection/target error rather than half-working.
2. **Only real session owners advertise.** A standalone local interactive
   session binds a session source (`createSessionAgentMeshSource`) only when no
   backend attach succeeded. An attached client never binds a mesh for its
   display replica. `zetacode serve` binds one process-global host source
   (`bindHostAgentMesh` / `createHostAgentMeshSource`) covering all top-level
   `AgentRegistry` roots and grouping their subagents by transcript root.
   `/standalone` demotion binds the now-local session after the backend link is
   cleared. Host shutdown and the `task.crossInstance` setting dispose and
   re-arm the mesh; unit-test hosts do not spawn a machine daemon.
3. **Every root is independently addressable.** `agent://<pid>` addresses the
   peer's primary root (`Main` alias normalized to `MAIN_AGENT_ID`);
   `agent://<pid>/<root-id>` addresses a non-primary root;
   `agent://<pid>/<subagent-id>` addresses a subagent under its root. Target
   validation rejects unknown root/subagent ids with the peer's available
   roots. A sender from a non-primary root carries `pid/<root-id>` so replies
   route back to that root, and metadata preserves root/project/session
   identity. `agent://peers` lists each root as its own addressable entry;
   `agent://peers?all` spans projects; default listings filter by a root's
   project.
4. **Liveness is owner-driven, not heartbeat-guessed.** The host source
   republishes on registry changes and on a bounded periodic refresh so title,
   project, and status changes appear without inflating activity timestamps.
   Removing a tunnel removes that peer from the daemon room roster; the peer
   list never synthesizes entries for attached replicas or stale roots.
5. **Compatibility and docs.** Legacy `agent://<pid>` behavior, local
   subagent addressing, `Main`/`main` alias handling, and workspace-mesh gears
   (ADR-0166) are unchanged. Runtime docs and focused tests cover multi-root
   listing/targeting, sender/reply root routing, project filtering, liveness,
   bind/unbind lifecycle, and the four standalone/connected combinations.

## Consequences

- `agent://peers` and all peer read/write paths now see the sessions that can
  actually answer; a connected host is no longer one collapsed root, and
  attaching clients no longer appear as zombie peers.
- The wire contract is version 4: mixed daemon/CLI builds do not interoperate
  in the agents room. There is no migration state to preserve because the room
  is ephemeral and the daemon client reconnects; users must restart daemon/host
  processes to pick up the new build (already the normal update path).
- Standalone and serve owners share one source abstraction and one host-wide
  shutdown/settings lifecycle, avoiding a second advertisement convention.
- Hosts republish a small bounded state snapshot periodically (5s default,
  disabled in deterministic tests); this is cheap relative to daemon room
  traffic and prevents stale titles/activity without treating metadata as
  activity.

## Alternatives

- **Keep v3 single-root fields and multiplex by pid only:** rejected; a serve
  host cannot represent its other roots, and replies cannot target them.
- **Keep binding the attached replica and filter it in `peers`:** rejected; the
  mesh would still advertise a non-owner PID, and local delivery would be
  mistaken for answerable work. The real owner must advertise.
- **Advertise only the `Main`/coordinator root of a serve host:** rejected;
  attached/session tabs are real owners and peer messages must reach them.
- **Require a new daemon module version but keep legacy aliases only:** rejected;
  legacy aliases remain supported, but the root list is necessary for correctness.
- **Use the separate workspace mesh (`MeshNode`) instead of the daemon agents
  room:** rejected; the daemon room already owns cross-instance delivery and
  wake semantics; a second transport would duplicate ownership and liveness.

## Links

- [Agent hub](../../docs/agent-hub.md), [read tool](../../docs/tools/read.md), [write tool](../../docs/tools/write.md)
- [Mesh protocol](../../packages/coding-agent/src/irc/mesh-protocol.ts), [mesh link](../../packages/coding-agent/src/irc/mesh-link.ts), [daemon agents module](../../packages/coding-agent/src/daemon/modules/agents.ts)
- [Lifecycle wiring](../../packages/coding-agent/src/main.ts), [serve host wiring](../../packages/coding-agent/src/server/zeta-server.ts), [standalone demotion](../../packages/coding-agent/src/modes/session-lifecycle.ts)
- Tests: `packages/coding-agent/test/irc-mesh-protocol.test.ts`, `irc-mesh-sources.test.ts`, `irc-mesh-link.test.ts`, `daemon/agents-module.test.ts`, `internal-urls/agent-protocol-peers.test.ts`, `modes/session-lifecycle.test.ts`
