# 0166. Default workspace is outbound-only on the agent mesh

- **Status:** Accepted
- **Date:** 2026-12-19
- **Deciders:** Zeta owner (master backlog item 7); implementation by the `zeta-core` worker
- **Links:** [agent mesh](../../docs/agent-mesh.md), [default workspace](../../docs/default-workspace.md), [workspace_run](../../docs/tools/workspace_run.md), [mesh gears](../../packages/coding-agent/src/mesh/gears.ts), [mesh node](../../packages/coding-agent/src/mesh/mesh-node.ts), [ADR-0114](0114-persona-memory-scopes.md)

## Context

The default workspace (`~/.zeta/workspace`) is the coordinator's home and the
landing point for unbound IM and GUI conversations. It delegates work to other
workspaces through `workspace_run`, which is router-local sequential delegation.
The cross-process mesh previously gave the default workspace
`inboundGear: open` and `outboundGear: open`, so any other workspace could
message, queue offline mail for, or wake the coordinator's main agent through
the mesh. That let repository agents interrupt the personal/coordinator
surface and contradicted the intended one-way boundary: outbound delegation is
allowed, inbound wakes are not.

ADR-0114 remains **Proposed** and governs persona/conversation memory scopes;
it does not decide the mesh wake boundary. This ADR covers only the mesh
messaging boundary and leaves the persona-memory backend gate open.

## Decision

1. **Fixed outbound-only default workspace gears.** The default workspace's
   mesh gears are `outboundGear: open`, `inboundGear: closed`. Its project
   layer cannot reopen inbound; every other repository keeps the existing
   default `open` gears and may tighten itself.
2. **Outbound delegation stays available.** The default workspace can call
   another workspace's main agent when the target's inbound gear allows it, and
   `workspace_run` continues to delegate to registered workspaces without
   crossing the mesh. No target workspace's reply/wake can enter the default
   workspace through the mesh.
3. **Enforce on every inbound path.** Direct deliveries, offline mailbox
   drains, and `wake` envelopes all apply the default workspace's inbound
   refusal; a refusal covers local subagents as well as the main agent. A
   sender that knows the target is the default workspace fails fast before
   queueing mail, including when the default workspace is offline.
4. **Keep images and existing behavior elsewhere intact.** Other repositories
   keep `open` defaults and the existing gear matrix. Same-workspace local
   main→main messaging remains allowed inside the default workspace. This ADR
   only changes cross-workspace entry into the default workspace.

## Consequences

- Repository workspaces cannot wake or inject messages into the default
  coordinator, whether it is live or offline.
- The coordinator can still delegate outward and read targets' replies through
  `workspace_run`'s own router path.
- The mesh directory record advertises the default workspace's closed inbound
  gear, so peers fail fast with a clear gear error instead of queueing mail that
  would later be dropped.
- Persona/roleplay memory remains on the existing single-namespace backend;
  ADR-0114's multi-scope read/write policy and dreaming boundary stay Proposed
  until a backend read-set/write-target contract exists.

## Alternatives

- **Keep the default workspace open in both directions.** Rejected: any
  repository could wake the coordinator, violating the one-way wake boundary.
- **Only rely on receiver-side checks.** Rejected: peers would still queue
  offline mail into the default mailbox and receive a misleading `queued`
  success; sender-side denial plus receiver-side re-check matches the existing
  gear contract.
- **Allow unsolicited inbound but rate-limit it.** Rejected: the requirement is
  a boundary, not a throttle; rate limits remain an agent-mesh safeguard, not
  permission.
- **Decide persona memory scopes in this ADR.** Rejected: ADR-0114 stays
  Proposed and needs an owner decision plus a backend gate; this slice does not
  invent a persona store or dream loop.

## Links

- [agent mesh](../../docs/agent-mesh.md)
- [default workspace](../../docs/default-workspace.md)
- [workspace_run](../../docs/tools/workspace_run.md)
- [mesh gears](../../packages/coding-agent/src/mesh/gears.ts)
- [mesh node](../../packages/coding-agent/src/mesh/mesh-node.ts)
- [ADR-0114](0114-persona-memory-scopes.md)
