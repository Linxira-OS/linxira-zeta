# 0104. Upstream matrix: OMP frozen at 19.2, OMP Studio frozen, TermIDE on its own tags

- **Status:** Superseded by [0105](0105-tsp-open-implementation.md)
- **Date:** 2026-11-28
- **Deciders:** Zeta owner
- **Links:** [0103](0103-freeze-19-2-and-fork-presentation.md), [README Built on](../../README.md), [ownership](../../rep-docs/ownership.md), [THIRD-PARTY-NOTICES](../../THIRD-PARTY-NOTICES.txt)

## Context

The README's “Built on” table names four direct upstream relationships, not one:

| Direct upstream | Integrated source | What Zeta takes |
|---|---|---|
| OMP | `v19.2.0` | runtime tree: agent, tools, TUI, catalog, wire |
| [OMP Studio](https://github.com/the-snowpear/omp-studio) | `v0.2.4` tag (`v0.2.1` ancestry, 978 sync decisions) | the archived web UI renderer/client and host contract |
| [TermIDE](https://github.com/termide/termide) | `0.49.0` (`057eb55e…`) | `zetaide` and the editor payload |
| Pi / Pi Web / OMP Web | semantic ports / frozen snapshot | earlier semantic work and `retired/web-ui/` |

Two facts make a single “sync everything by OMP tag” rule wrong:

1. **OMP Studio is no longer a product input.** ADR-0100 archived `web-app/`
   and the Electron desktop shell; `zetacode serve` keeps only the headless
   backend and scoped Team/Rooms/IM pages. Studio `v0.2.4` remains a licence and
   lineage reference, not a build input.
2. **OMP Studio and OMP drift by construction.** Studio ships its own pinned
   runtime (`19.2.1-studio.4`) and a typed Studio Bridge
   (`query`/`command`/`event`); it does not track OMP main. The README records
   `v0.2.8` as held on OMP 19. Syncing both trees means merging two independent
   APIs, and every Studio renderer change re-opens the host-contract port.

TermIDE is independent of OMP: a Rust terminal workspace, versioned on its own
tags. `0.49.0` is vendored; upstream `0.50.0` (2026-11-16) exists with
substantial editor/git/agent changes. It can be synced without touching the OMP
baseline.

## Decision

Use one policy per upstream, not one policy for all:

1. **OMP**: frozen on the 19.2.x line per [0103](0103-freeze-19-2-and-fork-presentation.md).
   `omp-upstream/main` is never a merge source. Only PR-level backports for
   models/catalog, providers, security, session compatibility and self-contained
   fixes.
2. **OMP Studio**: frozen at `v0.2.4` for attribution and archived reference.
   **Do not sync `v0.2.5+`**, including `v0.2.8`/`v0.2.9`. The browser Work Studio
   is retired; if a browser surface is ever revived, build it on Zeta's TSP /
   `studio-host` contract, not on a fresh Studio fork.
3. **TermIDE**: sync independently by its own release tags, only for a concrete
   `zetaide` need. A TermIDE sync is its own branch and vendor diff
   (`termide/VENDOR.md`), with no OMP tag in the same change. `0.49.0 → 0.50.0`
   is a candidate, not an obligation.
4. **Pi / Pi Web**: semantic port sources (`port/pi/*`, `port/pi-web/*`); never a
   merge source.
5. **OMP Web**: frozen snapshot under `retired/web-ui/`; no sync.

Every intake still follows [0103](0103-freeze-19-2-and-fork-presentation.md):
PR-level provenance, tests, ledger, and no user-profile access. The upstream
matrix is recorded in `document/upstream-manual-implementations.md`; a backport names the
upstream it belongs to.

## Consequences

- “Studio is hard to sync” stops being a recurring decision: the product no
  longer depends on it.
- `zetaide` can take TermIDE fixes on its own cadence without dragging OMP or
  Studio along.
- The archived Studio renderer remains credited and reproducible at `v0.2.4`,
  but no new host-contract work is spent on it.
- If the owner later revives a browser UI, this ADR must be superseded first;
  the default is TSP, not another Studio fork.

## Alternatives

- **Keep syncing OMP Studio because it is in README:** rejected. It is a
  lineage reference for the retired web app, not a shipping product; syncing
  two independent runtimes is the exact cost the owner is trying to stop.
- **Stop crediting Studio once archived:** rejected. Licence and lineage
  obligations remain; `THIRD-PARTY-NOTICES.txt` and the README stay accurate.
- **Sync TermIDE with the OMP baseline:** rejected. TermIDE has no OMP
  dependency; coupling the two makes both merges larger.
- **Full fork of TermIDE:** deferred. Vendored tag sync is enough until a
  concrete upstream conflict forces a fork.

## Links

- [README — Built on](../../README.md)
- [Ownership and attribution](../../rep-docs/ownership.md)
- [Third-party notices](../../THIRD-PARTY-NOTICES.txt)
- [Upstream manual implementation ledger](../upstream-manual-implementations.md)
- [TermIDE vendor record](../../termide/VENDOR.md)
