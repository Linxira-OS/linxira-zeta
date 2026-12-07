# 0105. TSP is Zeta Terminal's open implementation; OMP Studio is not an upstream

- **Status:** Accepted
- **Date:** 2026-11-28
- **Deciders:** Zeta owner
- **Links:** [0100](0100-terminal-product-line-work-studio-retirement.md), [0103](0103-freeze-19-2-and-fork-presentation.md), [0104](0104-upstream-matrix.md), [README Built on](../../README.md), [Wave fork](../../terminal/ZETA-FORK.md)

## Context

The README's “Built on” table previously named OMP Studio
(`the-snowpear/omp-studio`) as a direct upstream and listed its `v0.2.4`
renderer as the archived web UI source. The owner has now fixed the product
direction:

- Zeta Terminal is the presentation product. The TSP surface is being
  implemented as Zeta's **open-source host**, replacing the upstream
  closed-source Tern/Studio surface.
- `web-app/` and its OMP Studio renderer are archived (ADR-0100); there is no
  browser Work Studio roadmap.
- OMP Studio and OMP drift by construction: Studio pins its own runtime
  (`19.2.1-studio.4`) and typed Studio Bridge (`query`/`command`/`event`), and
  its `v0.2.8` is held on OMP 19. Syncing both was already the hardest part of
  the tree.

Keeping OMP Studio in the “direct upstream” table now misstates what ships and
invites another sync attempt.

## Decision

1. **Zeta Terminal is the open-source TSP implementation.** The host and
   renderer live in `terminal/frontend/app/view/term/tsp/`; the protocol
   reference is upstream's closed-source Tern/Studio surface, not a code source.
2. **OMP Studio is removed from the upstream table.** It remains only as:
   - the MIT lineage of the archived `web-app/` renderer, and
   - a `THIRD-PARTY-NOTICES.txt` attribution entry.
   No new Studio release is synced (`v0.2.5+`, including `v0.2.8`/`v0.2.9`).
3. **The direct upstreams are OMP (runtime), Wave Terminal (terminal), and
   TermIDE (`zetaide`).** OMP follows [0103](0103-freeze-19-2-and-fork-presentation.md);
   Wave follows `terminal/ZETA-FORK.md` named snapshots; TermIDE syncs on its
   own release tags (`termide/VENDOR.md`).
4. **Pi / Pi Web** remain semantic port sources; **OMP Web** remains a frozen
   snapshot. None of them is a merge source.
5. **README and the manual implementation ledger follow this matrix.** A future browser
   surface, if ever approved, is built on Zeta's TSP / `studio-host` contract,
   not on a new OMP Studio fork.

## Consequences

- The “Studio is hard to sync” loop ends: the product no longer depends on it.
- Zeta Terminal becomes the single presentation implementation to test, ship
  and document; TSP compatibility is its contract.
- OMP Studio attribution and the archived `web-app/` code stay reproducible at
  `v0.2.4` without pretending they are current inputs.
- Reviving a browser UI requires a new ADR; the default remains TSP.

## Alternatives

- **Keep OMP Studio as a direct upstream but stop syncing:** rejected as a
  documentation lie; the table names inputs, not history.
- **Delete OMP Studio attribution with the archive:** rejected; MIT and
  `THIRD-PARTY-NOTICES.txt` obligations remain.
- **Fork Studio again for a browser UI:** rejected; it reintroduces the two-API
  sync problem this decision removes.

## Links

- [README — Built on](../../README.md)
- [Wave fork policy](../../terminal/ZETA-FORK.md)
- [TermIDE vendor record](../../termide/VENDOR.md)
- [Upstream manual implementation ledger](../upstream-manual-implementations.md)
- [Third-party notices](../../THIRD-PARTY-NOTICES.txt)
