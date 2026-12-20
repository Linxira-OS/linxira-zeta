# 0175. Team topology gets a read-only interactive hexagonal view over bounded graph facts

- **Status:** Accepted
- **Date:** 2026-12-20
- **Deciders:** Zeta owner (decision recorded via Ask form, 2026-12-20; implementation choices delegated to the agent)
- **Links:** [ADR-0132](0132-active-todo-versus-paused-roadmap.md), [ADR-0162](0162-release-order-clean-main-mygo-team-tsp.md), [ADR-0174](0174-liveness-safe-attach-and-cross-host-resume.md), [Team page](../../terminal/frontend/zeta-pages/TeamPage.tsx), [Team home](../../terminal/frontend/zeta-pages/TeamHomePage.tsx), [Team graph contract](../../packages/coding-agent/src/server/pages-host/contract/read-models.ts)

## Context

The Team graph read model already exposes agents, rooms, clusters, liveness
states, and `spawn`/`room` edges, and the web Team page renders it as lanes.
There is no hexagonal layout, no message-flow arc, and no clickable topology
view in the Team surface. Room events carry explicit targets in the active Team
hub, but the graph projection drops them and has no way to answer "who messaged
whom" without exposing room bodies.

The owner referenced DSH Go's Agent Hive (honeycomb map with doing/waiting/asks),
PiBot's role/group model, and Orca's host-scoped live roster as interaction
references. Those are behavioral references only; their code, assets, and brand
surfaces are not imported. ADR-0162 defers the TSP topology/ring view and the
full 2.0 TSP redesign; this decision covers only the read-only web Team page in
the current 1.5 batch and keeps TSP/2.0 topology deferred.

## Decision

1. **Surface and interaction.** The web Team surface (`terminal/frontend/zeta-pages`)
   gains a `Lanes | Hex` switch next to the existing lane view. The lane view
   remains the default and the accessible fallback. The Hex view is read-only
   and interactive: nodes can be selected/focused to inspect the existing agent
   or room details; selecting or focusing never revives, restarts, steers, or
   deletes a session. No second scheduler, DAG editor, or blueprint store is
   introduced.

2. **Deterministic layout.** A pure `teamHex.ts` computes stable axial
   positions from the graph's cluster/owner structure and stable node ordering
   (owner/main at center, direct workers on inner rings, nested descendants and
   room nodes outside). Polling the same version must not reshuffle nodes;
   pan/zoom and reduced-motion behavior stay in the view. The layout and edge
   derivation are unit-tested without React or a browser.

3. **Bounded message arcs.** Preserve explicit `targets` on room events in both
   graph contract copies and derive read-only message arcs from a bounded window
   of recent room events (sender → explicit target; `mentions` for local rooms;
   sender → room default when there are no targets). Never invent a direct
   recipient when no target exists, never include message bodies, and keep the
   existing node cap and room-event cap. Arc identity is keyed by node/generation
   so recycled agent ids do not merge histories. Spawn/room edges remain
   unchanged; live liveness comes from ADR-0174's read model.

4. **Privacy and failure bounds.** The topology view shows sender, recipient,
   room, time/seq, and liveness only; it does not render or log message bodies.
   Malformed, oversized, cyclic, or truncated graph input stays bounded and
   falls back to the lane/list view. Unknown status/source values render as
   unknown/offline without throwing.

5. **Adjacent work boundaries.** TSP topology/ring view, the full 2.0 TSP visual
   redesign, external collaborator/agent-suite adapters, and Orca/PiBot/DSH Go
   code imports remain out of scope. The stale external-reference notes may be
   corrected in docs, but no upstream implementation is copied.

## Consequences

- Users can move from Resume's live roster to a readable Honeycomb-style Team
  map and inspect relationships without risking session state.
- The graph contract gains one bounded, privacy-safe event field; host and
  client contract copies and tests must stay aligned.
- Lanes stay available for narrow screens, keyboard users, and truncated or
  malformed graphs; the Hex view can evolve visually without becoming a source
  of truth.
- This supersedes only the web Team topology deferral clauses of ADR-0132 and
  ADR-0162 for this batch; TSP topology/ring and the 2.0 TSP redesign remain
  deferred.

## Alternatives

- **Keep lanes only:** rejected by the owner; the Team page needs a readable
  relationship map now.
- **Build hex in TSP/Terminal first:** rejected for this batch; the web
  `zeta-pages` surface already has the graph poll and interactive controls, and
  TSP topology remains 2.0 scope.
- **Persist message edges in the graph store:** deferred; bounded derivation
  from existing room events avoids schema/version churn and keeps bodies out of
  the topology contract.
- **Reuse DSH Go/PiBot/Orca code or UI assets:** rejected; external projects are
  read-only behavioral references and licensing/brand boundaries stay intact.

## Links

- [ADR-0132](0132-active-todo-versus-paused-roadmap.md), [ADR-0162](0162-release-order-clean-main-mygo-team-tsp.md), [ADR-0174](0174-liveness-safe-attach-and-cross-host-resume.md)
- [Team page](../../terminal/frontend/zeta-pages/TeamPage.tsx), [Team Home](../../terminal/frontend/zeta-pages/TeamHomePage.tsx), [team graph helpers](../../terminal/frontend/zeta-pages/teamGraph.ts), [Team graph read models](../../packages/coding-agent/src/server/pages-host/contract/read-models.ts), [team projection](../../packages/coding-agent/src/server/pages-host/ops/team-projection.ts)
- [External references research](../mobile-client-evaluation.md), [PiBot comparison](../pibot-comparison.md), [remote-host design](../remote-host-design.md)
