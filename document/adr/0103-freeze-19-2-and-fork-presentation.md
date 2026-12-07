# 0103. Freeze on the upstream 19.2 line and fork the presentation layer

- **Status:** Superseded
- **Date:** 2026-11-28
- **Deciders:** Zeta owner
- **Links:** [0108](0108-omp-19-3-product-fork.md) (moves the freeze baseline to 19.3.0), [0005](0005-adr-and-release-traceability.md), [0100](0100-terminal-product-line-work-studio-retirement.md), [upstream sync ledger](../upstream-sync.md), [manual implementation ledger](../upstream-manual-implementations.md)

## Context

Upstream OMP still ships frequently, but its product surface has converged on
its own client (Tern and the hosted/web collaboration surfaces). The release
cadence and the shape of the changes matter more than the raw commit count:

- `v19.2.0 → v19.2.1` took two days, 117 commits, 254 files, +5340/−2759, and
  removed the public `oneLine` export from `@oh-my-pi/pi-tui`.
- After `v19.2.1`, `omp-upstream/main` (`49dc75e819`) is **1112 commits ahead
  with no tag**, touching 240 files under `packages/tui`, `packages/wire`,
  `packages/coding-agent/src/modes` and `tools` (+19,236/−6,630).
- Unreleased main already changes required TUI contracts: `MarkdownLook.linkUrls`
  becomes required, `TermBackendOptions.tickInterval`/`setReduceMotion()` are
  replaced by `spinnerInterval`/`reduceMotion`, and `SPINNER_INTERVAL_MS` is
  renamed. TSP adds optional picker/meter fields at the same time.
- The TSP vocabulary is no longer a neutral terminal contract: it carries
  checkout state, image annotation, composer chips and web-collab links. Zeta
  Terminal must implement those semantics itself, on its own schedule.
- Zeta's own features have repeatedly been deleted by large merge windows
  (`297c60e6e1` removed 8.5k lines including the runtime settings page and
  resume-picker tests; the TSP host/renderer/guest work needed three separate
  branches). Full-tree sync makes our presentation deltas a merge casualty.

## Decision

Freeze the upstream relationship at the **19.2 line** and fork the presentation
layer.

1. **Baseline.** The stable baseline is the newest upstream 19.2.x release tag.
   If `v19.2.2` is published in the waiting window, it is the final merge tag;
   otherwise the already-integrated `v19.2.0` line (with `v19.2.1` as the last
   available patch) is the baseline. `omp-upstream/main` is never a merge
   source, regardless of how many commits it carries.
2. **No more full sync.** Do not merge upstream `main`, and do not do periodic
   "catch up" merges. The baseline tag is merged once with a true merge; after
   that, the tree is Zeta-owned.
3. **PR-level backports only.** The only allowed upstream intake is a reviewed
   pull request:
   - Allowed lanes: model/catalog data, provider and auth fixes, security,
     session/format compatibility, and self-contained bug fixes.
   - Forbidden lanes: `packages/tui`, `packages/wire/src/tsp.ts`, and the
     `packages/coding-agent` presentation stack (`src/ui/**`, `src/modes/**`
     overlays/controllers). Those are Zeta-owned; upstream ideas are ported
     semantically, never applied as patches.
   - Commit-level cherry-picks, file-level checkouts, and partial-diff syncs are
     **not** a supported intake path. Every backport names its upstream PR, the
     files it touches, its prerequisite PRs, the tests run, and the conflict
     decisions.
4. **User state is out of scope.** Sync and backports touch repository source
   only. The user profile (`C:\Users\...`, `~/.zeta`, credentials, sessions and
   local settings) is never read, copied, rewritten or deleted by any sync or
   backport step.
5. **Enforcement.** A backport lands on a short-lived `backport/<topic>` branch
   from `main`, runs the targeted contract tests plus `bun check`, and updates
   `document/upstream-manual-implementations.md`. The Zeta feature ledger and behavior tests
   (`tracking`, Team gate, Runtime pages, `/cd`, resume hierarchy, TSP
   hello/open/frame/ack) are merge-gate inputs: deleting a feature or its test
   is a red build, not a silent regression.

## Consequences

- Upstream model, provider and security fixes remain reachable, with provenance
  and tests, without importing TUI churn.
- Zeta owns the terminal presentation contract: ANSI fallback, TSP host,
  renderer, slash-command routing and resume UI can evolve independently.
- Backports become a patch queue with a real dependency cost. A PR whose tests
  or prerequisite commits are missing is rejected rather than "made to compile".
- The tree diverges from upstream; future full merges are no longer expected and
  must be decided by a new ADR, not by habit.
- The exact freeze tag is an open point until the `v19.2.2` waiting window
  closes; the policy above does not depend on which 19.2.x tag wins.

## Alternatives

- **Continue full sync on every tag:** rejected. `v19.2.1` already broke a public
  export; the next tagged release would repeat the same cost.
- **Sever the whole upstream:** rejected. Model/catalog/security fixes are the
  bulk of upstream value; a full fork would strand them.
- **Commit-level/file-level cherry-picks:** rejected. They hide dependency
  chains and lose the PR's tests and review context.
- **Do nothing until a stable v19.3:** rejected as the primary plan; it leaves
  the tree exposed to another large merge window. Keeping the 19.2.2 window open
  is the only deferral.

## Links

- [Upstream sync ledger](../upstream-sync.md)
- [Manual implementation ledger](../upstream-manual-implementations.md)
- [TSP host](../../terminal/frontend/app/view/term/tsp/host.ts)
- [Feature audit evidence](../requirements-ledger.md)
