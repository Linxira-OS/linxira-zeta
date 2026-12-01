# Upstream backport ledger (post-19.2)

Policy: [ADR-0103](adr/0103-freeze-19-2-and-fork-presentation.md) and
[ADR-0105](adr/0105-tsp-open-implementation.md). The runtime tree is frozen on
the newest upstream **19.2.x** release tag. `omp-upstream/main` is not a merge
source. The only intake is a reviewed **PR**, one lane per row below.

## Upstream matrix

| Upstream | Intake | Notes |
|---|---|---|
| OMP | PR-only backport (this ledger) | runtime frozen on 19.2.x; no main merge |
| Wave Terminal | named snapshot via `terminal/ZETA-FORK.md` | Zeta Terminal; never upstream Git history |
| TermIDE | its own release tag, separate vendor sync | `zetaide`; not tied to an OMP tag |
| Pi / Pi Web | semantic port (`port/pi*`) | never a merge source |
| OMP Web | frozen snapshot | `retired/web-ui/` only |
| OMP Studio | **retired** | no sync; archived `web-app/` lineage + MIT attribution only |

## Allowed lanes

- Model/catalog data (`models.json`, `rules.json`, provider catalogs).
- Provider/auth/security fixes with their tests.
- Session/format compatibility fixes.
- Self-contained bug fixes that do not touch the Zeta presentation stack.

## Forbidden lanes

- `packages/tui/**`
- `packages/wire/src/tsp.ts`
- `packages/coding-agent/src/ui/**` and presentation controllers under
  `packages/coding-agent/src/modes/**`
- The Zeta Terminal TSP host/renderer (`terminal/frontend/app/view/term/tsp/**`)

Port an idea from those files semantically. Never apply an upstream patch there.

## Upstream product convergence (2026-12-01 probe)

Stencil Labs is converging on the same agent-native stack from the other side:
`tern-sdk` (TSP SDKs, MIT), `abkit` (WPE WebKit + ABHost; no SPDX license
declared), `dquickts` (durable QuickJS; NOASSERTION), `ovnfs` (agent CoW
checkouts, MIT), `vibemon` (KVM/HVF sandboxes, MIT), and `slab` (agent design
language, MIT). can1357 also maintains `cmux`, `telectron`, `isobox`, `hazeldb`
and `merman`. This is product validation, not a merge source.

Rules unchanged: do not alias OMP runtime packages; do not import `abkit` or
`dquickts` without a resolved license; `tern-sdk` stays the TSP conformance
oracle. Our differentiator is the integrated OMP runtime + Zeta Terminal +
Linux suite, not the protocol alone.

## Intake rules

1. Name the upstream PR (not a bare SHA) and its base tag.
2. List every prerequisite PR; a PR that only compiles with an unlisted
   prerequisite is rejected.
3. Apply on a short-lived `backport/<topic>` branch from `main` with
   `git fetch omp-upstream refs/pull/<n>/head` and `git cherry-pick -x` / `git am -3`.
   No `-X theirs`, no squash, no file-level checkout.
4. Resolve conflicts semantically; record the decision here.
5. Run the targeted tests plus `bun check`; a missing or skipped test is red.
6. Never read, copy, rewrite or delete the user profile (`C:\Users\...`,
   `~/.zeta`, credentials, sessions, local settings). Backports touch repository
   source only.
7. Update this table in the same change. An unrecorded backport does not land.

## Ledger

| Date | Upstream PR | Base tag | Lane | Prerequisites | Files | Tests | Conflict decisions | Status |
|---|---|---|---|---|---|---|---|---|
| — | — | — | — | — | — | — | — | — |

## Freeze record

- Baseline line: upstream 19.2.x.
- Final merge tag: pending the `v19.2.2` window; `v19.2.0` is already an ancestor
  of `main`, `v19.2.1` is available but not merged.
- `omp-upstream/main` at freeze inspection: `49dc75e819` (1112 commits after
  `v19.2.1`, untagged); not merged by policy.
