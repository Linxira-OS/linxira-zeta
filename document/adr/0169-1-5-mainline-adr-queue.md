# 0169. Move the Team, persona, memory-scope, and role-catalog ADRs into the next 1.5 mainline

- **Status:** Accepted
- **Date:** 2026-12-19
- **Deciders:** Zeta owner (decision recorded 2026-12-19)
- **Links:** [ADR-0128](0128-team-projects-modules-and-role-catalog.md), [ADR-0092](0092-team-identity-layers.md), [ADR-0094](0094-team-persona-plugin-packs.md), [ADR-0114](0114-persona-memory-scopes.md), [ADR-0147](0147-agent-presets-and-groups.md), [ADR-0162](0162-release-order-clean-main-mygo-team-tsp.md), [ADR-0163](0163-terminal-release-deferred-until-zeta-code-2-0.md), [requirements ledger](../requirements-ledger.md)

## Context

ADR-0162 and ADR-0163 froze the release sequence after the 1.5.33 line:
clean `main` before 1.6.0, Terminal's release chain dormant until Zeta 2.0,
and Team/cross-agent expansion plus the full TSP redesign deferred to 2.0. That
left several already-accepted Zeta capabilities without a 1.5 iteration:
the Team projects/modules/role catalog (ADR-0128), scoped identity layers
(ADR-0092), Team persona plugin packs (ADR-0094), IM persona/conversation/DM
memory scopes (ADR-0114, still Proposed), and the remaining preset/group work
(ADR-0147).

On 2026-12-19 the owner moved those items into the next 1.5 mainline queue and
authorized accepting ADR-0114's scope. The decision does not reopen the
Terminal release chain or change the clean-history and release-source rules.

## Decision

1. **Next 1.5 mainline queue.** Implement ADR-0128 and ADR-0092 first
   (Team catalog, module write boundaries, five-layer scoped identity), then
   ADR-0094 (persona-scoped plugin packs), ADR-0114 (dual-scope memory and
   default-off dreaming), and ADR-0147 (preset/role completion). They are no
   longer deferred to 2.0.
2. **ADR-0114 is accepted with its reviewed boundaries.** The three scope keys
   (`im-persona`, `im-conversation`, `im-dm`), ordered persona-then-conversation
   read set, ordinary conversation write target, explicit reviewed persona
   promotion only, privacy isolation (group never reads DM; unclassified
   entrances stay non-private), single-namespace compatibility, backend
   dual-scope/write-target gate, and default-off persona-only dreaming with
   review-surface and retention-policy gates are binding. Dreaming may not send
   channel output, write conversation scopes, or run with `memory.backend=off`.
3. **Release rules stay unchanged.** ADR-0162's clean-main gate and ADR-0163's
   dormant Terminal release chain remain in force; Terminal publication waits
   for the owner's Zeta 2.0 decision. No upstream sync or history rewrite is
   authorized by this queue.
4. **Ordering and evidence.** Every slice lands with focused tests and docs;
   the rich-output/multimodal follow-up is recorded separately (ADR-0170) and
   starts only after the Team/ADR queue is implemented and verified.

## Consequences

- Team, identity, persona-pack, memory-scope, and preset work can ship on the
  1.5 line without waiting for the full 2.0 release.
- ADR-0114 changes from Proposed to Accepted; its implementation is constrained
  by explicit review/retention gates and cannot silently auto-promote private
  data.
- Terminal release work and the full TSP 2.0 redesign remain deferred; the 1.5
  queue may improve rendering within existing TSP contracts without claiming
  the 2.0 TSP release.
- The requirements ledger and pending-investigations index must track each
  slice's evidence rather than treating this ADR as proof of implementation.

## Alternatives

- **Keep the ADRs deferred to 2.0.** Rejected by the owner: these capabilities
  are ready to continue on 1.5 and do not depend on the Terminal release chain.
- **Activate the Terminal release chain also.** Rejected: ADR-0163 remains in
  force; only the Zeta features enter the 1.5 queue.
- **Accept ADR-0114 without the dreaming/review gates.** Rejected: unreviewed
  background promotion or channel output is an unacceptable privacy boundary.
- **Reopen 2.0 TSP scope.** Rejected: full TSP upgrade remains a 2.0 decision;
  the follow-up rich-output work stays inside current contracts.

## Links

- [ADR-0128](0128-team-projects-modules-and-role-catalog.md) — Team projects, modules, role catalog.
- [ADR-0092](0092-team-identity-layers.md) — explicit scoped identity layers.
- [ADR-0094](0094-team-persona-plugin-packs.md) — persona-scoped plugin packs.
- [ADR-0114](0114-persona-memory-scopes.md) — IM memory scopes and dreaming gates.
- [ADR-0147](0147-agent-presets-and-groups.md) — agent presets and groups.
- [ADR-0162](0162-release-order-clean-main-mygo-team-tsp.md), [ADR-0163](0163-terminal-release-deferred-until-zeta-code-2-0.md) — unchanged release rules.
- [Requirements ledger](../requirements-ledger.md) — REQ-252.
