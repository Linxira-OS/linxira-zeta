# 0108. Fork the product line at OMP v19.3.0

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Zeta owner
- **Links:** [README](../../README.md), [upstream ledger](../upstream-sync.md), [manual implementation ledger](../upstream-manual-implementations.md), [TSP host](../../terminal/frontend/app/view/term/tsp/host.ts)

> **2026-12-07 amendment:** [ADR-0115](0115-upstream-reference-manual-implementation.md)
> replaces the “PR-level backport” intake wording. Upstream is read-only; Zeta
> implements behavior manually and never merges upstream code. The historical
> wording below is retained only as decision history and is not operative.

## Context

Zeta integrated OMP `v19.3.0` (`828ffec8b125`) as `a6548c0891`, with API
restoration through `164e78b593`. That tree is the last complete upstream merge
we accept as a source baseline.

OMP `v19.4.0` moves further into surfaces Zeta owns: its TSP/Tern UI, prompt
engine, task recursion policy and agent presentation. Zeta's product direction
is the opposite one: Terminal and TSP are the presentation layer, and the TSP
host, renderer, TUI and session UI are maintained here. A whole-tree merge would
either overwrite those surfaces or leave a permanent conflict layer around
them. The upstream product centre is also commercial and closed; there is no
shared roadmap to track.

This is a fork of the product line, not a claim that Zeta is API-compatible with
every later OMP release.

## Decision

1. The upstream baseline is frozen at OMP **v19.3.0**.
2. Zeta does not merge OMP `main`, v19.4, or later whole trees. There is no
   periodic or automatic upstream sync.
3. Zeta owns the presentation layers: `packages/tui`, the TUI presentation
   controllers, `packages/wire/src/tsp.ts`, and the Terminal TSP host and
   renderer. Those are not upstream merge targets.
4. Explicit, self-contained fixes may still be backported PR by PR when they
   address security, data loss, a provider/protocol break, or a session
   compatibility bug. Each backport must carry its upstream test change and is
   recorded in [`upstream-manual-implementations.md`](../upstream-manual-implementations.md). Backports
   do not change the baseline or reopen whole-tree sync.
5. Presentation, Tern/Studio UI, prompt-engine and task-recursion changes are
   not backported. They are product decisions for Zeta.

## Consequences

- The product can evolve its own TSP UI without carrying upstream presentation
  churn.
- Upstream fixes older than v19.3.0 need a semantic port; later fixes need an
  explicit, tested backport.
- Zeta does not promise compatibility with OMP releases after v19.3.0.
- The fork point and the no-whole-tree rule are public in the README and
  auditable in the upstream ledger.

## Alternatives

- **Track upstream main continuously**: rejected because it overwrites the
  Zeta-owned TSP/TUI surfaces and imports a roadmap aimed at a closed product.
- **Freeze only TSP while whole-tree syncing the rest**: rejected because the
  prompt, task and agent surfaces are coupled; the result is permanent conflict
  resolution without a shared product goal.
- **Stop all upstream code intake**: rejected because security and data-loss
  fixes remain worth an explicit, tested port even without feature parity.

## Links

- [README fork point](../../README.md)
- [Upstream sync ledger](../upstream-sync.md)
- [Manual implementation ledger](../upstream-manual-implementations.md)
- [Terminal fork policy](../../terminal/ZETA-FORK.md)
