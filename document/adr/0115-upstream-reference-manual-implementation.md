# 0115. Upstream is a read-only reference; Zeta implements behavior manually

- **Status:** Accepted
- **Date:** 2026-12-07
- **Deciders:** Zeta owner
- **Links:** [0108](0108-omp-19-3-product-fork.md), [0103](0103-freeze-19-2-and-fork-presentation.md), [0104](0104-upstream-matrix.md), [0106](0106-omp-19-3-final-merge.md), [manual implementation ledger](../upstream-manual-implementations.md)

## Context

Earlier intake wording described upstream changes as “PR-level backports”. That
wording implied that an upstream PR, commit, patch, diff, or test could become a
Zeta input and be integrated. The owner has clarified that Zeta never merges,
fetches, applies, or migrates upstream code. Upstream is read only so we can
understand a behavior; the implementation and its tests must be authored in
Zeta.

The v19.3.0 tree is already the final full upstream integration. Nothing after
it becomes an upstream merge source.

## Decision

1. Upstream OMP source, PRs, commits, tags, diffs, and tests are **read-only
   references**. Their PR/issue identifiers are documentation locators only.
2. Zeta never runs `git fetch`, `clone`, or `checkout` for upstream into this
   repository; never fetches `refs/pull/*`; and never cherry-picks, rebases,
   applies, `git am`s, or merges upstream code.
3. Allowed work is limited to self-contained security, data-loss,
   provider/protocol, and session-compatibility behavior. Zeta authors the
   implementation in its own files and writes its own tests.
4. Integration is a normal merge of a Zeta-owned branch into local `main`.
   Upstream code never becomes an ancestor of a Zeta commit.
5. The manual implementation ledger records the upstream locator, the Zeta
   behavior, Zeta tests, and decisions. It is not a patch queue.

This ADR replaces the “PR-level backport” intake wording of ADR-0103, ADR-0104,
ADR-0106, and ADR-0108. Their historical merge record for v19.3.0 is unchanged.

## Consequences

- Upstream cannot be used as a shortcut: every intake item costs Zeta
  implementation and tests.
- Zeta history contains no upstream ancestry after v19.3.0, so provenance is
  explicit in the ledger rather than in Git parents.
- Presentation, prompt-engine, catalog-only, and product-feature changes are not
  brought in through this route.
- Review must check that an implementation is behaviorally equivalent, not that
  a patch was applied.

## Alternatives

- Apply upstream patches or cherry-pick commits: rejected; it imports code and
  hidden dependencies that Zeta cannot own.
- Merge another upstream release tag: rejected by ADR-0108; the runtime tree is
  fixed.
- Copy upstream files wholesale and adapt later: rejected; it is still code
  migration and defeats Zeta ownership.

## Links

- [ADR-0108: fork at OMP v19.3.0](0108-omp-19-3-product-fork.md)
- [Manual implementation ledger](../upstream-manual-implementations.md)
- [AGENTS.md §6](../../AGENTS.md)
