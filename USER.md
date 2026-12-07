# Upstream policy

This note is intentionally short. The authoritative policy is the README
section **Upstream fork point**, [ADR-0108](document/adr/0108-omp-19-3-product-fork.md),
and [`AGENTS.md`](AGENTS.md) §6.

- **Cut point:** OMP `v19.3.0` (`828ffec8b125`), integrated as `a6548c0891`,
  with API restoration through `164e78b593`.
- **No whole-tree sync:** OMP `main` and v19.4+ are not merge sources.
- **Zeta owns presentation:** TSP host/renderer, TUI, wire TSP types and the
  Terminal presentation layer are maintained here.
- **Backports only by decision:** explicit, self-contained security,
  data-loss, provider/protocol or session-compatibility fixes, each with its
  upstream test, recorded in [`document/upstream-manual-implementations.md`](document/upstream-manual-implementations.md).

The older v18.9.1 cut point and its Stencil build-service notes are historical;
`git log USER.md` retains them. They no longer describe this product line.
