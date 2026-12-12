# 0132. Active TODO vs paused roadmap

- **Status:** Accepted
- **Date:** 2026-12-12
- **Deciders:** Owner (2026-12-12: paused work belongs in ADR/roadmap, not TODO)
- **Links:** [Roadmap](../roadmap.md), [Requirements ledger](../requirements-ledger.md), [ADR-0128](0128-team-projects-modules-and-role-catalog.md), [TSP acceptance](../tsp-acceptance.md)

## Context

The session TODO list had become both the active execution queue and a backlog
for paused, owner-held, externally blocked, and 1.6.0-scoped work. That mixed
state made release scope and actual pending work indistinguishable: completed
batch items sat beside items that cannot be started, and a release appeared to
carry a long tail of unrelated unfinished work.

Zeta already has durable homes for deferred scope: `document/roadmap.md` for
undated or future product direction, the requirements ledger for scoped
requirements, and ADRs for contract and release-scope decisions. TODO is an
execution surface for the current batch, not a second backlog.

## Decision

1. **TODO contains only active, executable work for the current batch.** Every
   item names an owner scope and a finish condition. TODO is cleared when the
   batch ends; it is not used to remember future features.
2. **Paused, owner-held, externally blocked, and future-version work lives in
   `document/roadmap.md`** (`1.6.0 candidate additions` or `Deferred Queue`).
   If the item changes a contract, release scope, data model, or security
   boundary, an ADR and/or a requirements-ledger row records the decision.
3. **Moving an item out of TODO is not cancellation.** The roadmap entry keeps
   the trigger that reopens it. TODO may reference the roadmap item only while
   that item is actually being executed.
4. **Release evidence cites roadmap/ADR/requirements rows**, not a stale TODO
   list. A release scope must be provable from durable documents and tests.
5. **Current deferred set** (moved 2026-12-12):
   - LEADER room, LEADER ring/topology, TSP topology/ring/attention (REQ-218/219);
   - subagent preset/catalog and ADR-0128 implementation;
   - Vibe/Team registry/lease/dead recovery;
   - remote BOT/Team resume and Remote Host implementation;
   - Orca CLI recognition, session provider, upstream PRs, and ACP contract tests;
   - TSP-sdk upstream sync (blocked by EPERM repo lock);
   - fish/zsh/WSL/SSH/npm launcher TSP matrix (no complete Linux host yet).

   Re-entry requires an owner-selected batch, an ADR revision, or the stated
   external blocker clearing. None of these items is a silent 1.5.27 promise.

## Consequences

- The TODO HUD reflects only work that can be completed now; paused items stop
  looking like release blockers.
- The roadmap becomes the backlog and must be maintained when scope changes.
- Release notes can point to a small, auditable batch instead of a mixed list.
- An owner can still reopen any deferred item by starting a new batch; the
  roadmap trigger and linked ADR/requirement remain the source of truth.

## Alternatives

- Keep TODO as the backlog: rejected because it conflated release scope with
  future direction and repeatedly produced misleading progress.
- Add a separate `BACKLOG.md`: rejected because roadmap, requirements ledger,
  and ADRs already own that information; a fourth list would drift.
- Delete deferred items: rejected because they carry design and blocker context
  that must survive.

## Links

- [Roadmap](../roadmap.md)
- [Requirements ledger](../requirements-ledger.md)
- [ADR-0128](0128-team-projects-modules-and-role-catalog.md)
- [TSP acceptance](../tsp-acceptance.md)
