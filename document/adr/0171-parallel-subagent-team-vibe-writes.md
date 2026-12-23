# 0171. Parallel subagent and Team/Vibe writes use optimistic shared-tree concurrency

- **Status:** Accepted
- **Date:** 2026-12-19
- **Deciders:** Zeta owner (decision recorded 2026-12-19; implementation delegated to the agent)
- **Links:** [ADR-0148](0148-omp-structural-intake.md) (supersedes decision 4), [ADR-0108](0108-omp-releases-are-manual-reference.md), [ADR-0115](0115-upstream-sync-eligibility.md), [task docs](../../docs/tools/task.md), [Vibe mode docs](../../docs/vibe-mode.md), [repo lock](../../packages/coding-agent/src/utils/repo-lock.ts), [structured subagent](../../packages/coding-agent/src/task/structured-subagent.ts), [Vibe runtime](../../packages/coding-agent/src/vibe/runtime.ts), [spawn policy](../../packages/coding-agent/src/task/spawn-policy.ts)

## Context

The read-only upstream audit of OMP v19.3.0 and v19.8.4 found no whole-run
checkout writer lease: upstream serializes only short git critical sections
through a process-local promise chain, and parallel subagents share the working
tree optimistically. Zeta added `acquireWriterLease` in commits `fa53d08886` and
`4c48e81` to serialize non-isolated task/eval writers and Vibe worker turns per
checkout, and ADR-0148 decision 4 expressly rejected weakening that lease.
Zeta also added a root-wide descendant budget (32 live descendants, 64 pending)
and a 32-item `tasks[]` batch cap that hard-reject fan-out even for read-only
scouts.

The owner decided on 2026-12-19 that Zeta should support parallel subagents
and simultaneous Team/Vibe write operations like upstream. The server also
runs multiple sessions in parallel; their session JSON ownership and publish
locks are per-session and unrelated to checkout writers.

## Decision

1. **Optimistic shared-tree writes are the default for non-isolated writers.**
   Non-isolated `task`/`eval` write subagents and Vibe worker turns no longer
   acquire a whole-run checkout writer lease. The Zeta-only `acquireWriterLease`
   path and its `WriterLease` types/exports are removed with no product
   callers. Workers in the same checkout may run concurrently. Concurrent
   writes to the same file can overwrite each other; that is the accepted
   upstream shared-tree tradeoff. Callers who need separate checkouts use
   `isolated: true` task workspaces or distinct worktrees (`cwd` for Vibe
   workers).
2. **Team safety remains Team-specific.** Write launches still refuse a
   canonical or linked Team base repository (non-isolated task/eval writers and
   Vibe spawn/turn cwd). Team worktrees keep the one-live-session-per-worktree
   lease, and durable project/module write leases still allow only one writer
   per project/module pair: workers in distinct modules or worktrees run in
   parallel, while a same-module conflict is reported instead of writing
   alongside the holder. The post-turn scope audit/revert is unchanged.
3. **Short git locks remain.** `withRepoLock` still serializes git metadata
   mutations, patch apply, branch/worktree operations, stash/cherry-pick and PR
   checkout mutations against every process touching the same primary
   repository. It is a short critical-section lock keyed by the primary repo
   root, not a run lease. Stale-lock stealing renames the lock to a unique
   claim path and verifies it still carries the stale holder's token, so a
   stale stealer cannot unconditionally remove a fresh lock acquired after the
   old holder released. A short lock needs no heartbeat; wait timeouts remain
   bounded and visible in the error.
4. **Session JSON locks stay per-session and independent.** Each session's
   ownership/publish locks remain scoped to that session file; there is no
   global session JSON lock. Different sessions continue writing their own
   transcripts in parallel.
5. **Concurrency admission is the session semaphore first.** `task.maxConcurrency`
   (default 32, `0` unlimited) remains the primary limit through the
   session-scoped `Semaphore`; excess spawns, including read-only batches
   larger than 32, queue for a permit instead of being hard-rejected by a
   batch-item or root-descendant cap. The Zeta-only root 32/64 descendant
   budget and 32-item batch cap are removed. Memory-pressure fan-out safety
   stays: each admission samples memory and lowers the effective ceiling to 8
   (tight) or 2 (critical) without changing the configured value. The
   multi-writer isolated apply barrier stays: when a batch has more than one
   writer and at least one isolated writer, isolated changes are captured and
   reported as artifacts instead of auto-applying while siblings may still
   write in the parent checkout.

## Consequences

- Non-isolated subagents and Vibe/Team workers sharing one checkout start
  immediately in parallel; queued work waits on `task.maxConcurrency` (or the
  memory-pressure ceiling) rather than on a checkout-wide lease.
- Concurrent writes to the same file can overwrite one another. Isolation is
  opt-in (`isolated: true`) and remains the way to get a separate checkout;
  separate worktrees also avoid shared-file collisions.
- Team base repositories, Team worktree ownership and Team module leases are
  unchanged, so Team's one-writer-per-module rule still protects shared
  modules while distinct modules/worktrees run concurrently.
- Short git mutations still wait for each other, but only for the duration of
  the git operation and with the documented timeout; patch apply and branch
  merge remain deterministic.
- The root-tree cap no longer bounds nested trees across sessions; each
  session's `task.maxConcurrency` plus the memory-pressure ceiling are the
  active fan-out safety rails.
- Tests that asserted writer-lease conflict/serialization, root-budget
  rejection or the 32-item batch refusal are replaced by parallel-writer,
  Vibe same-cwd concurrency, Team distinct-module concurrency and large
  read-only batch queueing regressions.

## Alternatives

- **Keep the whole-run writer lease:** rejected by the owner decision; it
  serializes subagents and Vibe workers sharing a checkout and diverges from
  upstream.
- **Drop the short git lock too:** rejected; concurrent `git apply`, cherry-pick
  or worktree mutations race `.git` lock files and can silently drop hunks.
- **Add a global session JSON lock:** rejected; sessions are independent
  transcripts and the server must keep different sessions parallel.
- **Remove the Team worktree/module leases:** rejected; those enforce Team's
  private worktree and one-writer-per-module safety, which is orthogonal to
  optimistic shared-tree writes.
- **Remove the multi-writer isolated apply barrier:** rejected; auto-applying
  one isolated child's checkout into the parent while another writer is active
  would reintroduce indeterminate shared-checkout races.

## Links

- [ADR-0148 decision 4](0148-omp-structural-intake.md) (superseded by this ADR)
- [ADR-0108](0108-omp-releases-are-manual-reference.md), [ADR-0115](0115-upstream-sync-eligibility.md)
- [Task tool docs](../../docs/tools/task.md), [Vibe mode docs](../../docs/vibe-mode.md), [Settings docs](../../docs/settings.md)
- [Repo lock](../../packages/coding-agent/src/utils/repo-lock.ts), [spawn policy](../../packages/coding-agent/src/task/spawn-policy.ts), [structured subagent](../../packages/coding-agent/src/task/structured-subagent.ts), [Vibe runtime](../../packages/coding-agent/src/vibe/runtime.ts)
- [Repo-lock tests](../../packages/coding-agent/test/utils/repo-lock.test.ts), [parallel-writer tests](../../packages/coding-agent/test/task/parallel-writers.test.ts), [Vibe worker concurrency tests](../../packages/coding-agent/test/vibe/worker-writer-lease.test.ts), [Team lease runtime tests](../../packages/coding-agent/test/vibe/team-lease-runtime.test.ts)
