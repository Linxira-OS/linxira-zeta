# 0148. OMP v19.6.1 structural intake boundaries

- **Status:** Accepted
- **Date:** 2026-12-15
- **Deciders:** Zeta owner
- **Superseded by:** [0171](0171-parallel-subagent-team-vibe-writes.md) for decision 4 (shared-working-tree writer-lease boundary)
- **Links:** [ADR-0108](0108-omp-releases-are-manual-reference.md), [ADR-0115](0115-upstream-sync-eligibility.md), [ADR-0146](0146-agent-owned-todo.md), [ADR-0147](0147-agent-presets-and-groups.md), [ADR-0171](0171-parallel-subagent-team-vibe-writes.md)

## Context

The OMP v19.6.1 release adds several non-cosmetic runtime/config behaviors:
shared-working-tree wave validation, `wait.watchdog`, `ctx.ui.searchSelect`,
model-preset session semantics, and long-session fork/resume performance.
Zeta's upstream policy (ADR-0108/0115) allows manual implementation only for
self-contained security, data-loss, provider/protocol, session/format, or
native fixes. Product and presentation features need an explicit decision.

## Decision

1. **Wire the already-parsed `--preset` launch flag** to the existing
   `applyModelPresetOverrides` helper before session model resolution. This is
   a bug fix, not a change to saved-preset semantics. The full per-session
   `modelPreset` redesign remains a separate breaking-change decision.
2. **Add `wait.watchdog` as an opt-in boolean setting (default off).** While a
   `wait` call is blocking, it may wake with a still-running snapshot when the
   caller's watched work goes quiet or completed results are pending; it must
   not consume/hide a completing job and must scope jobs by caller owner id.
   Precedence: abort/steering, completion, watchdog, idle timeout. No wait-card
   presentation change.
3. **Improve long-session fork/resume internals without changing the session
   format:** check target freshness before staging an oversized rewrite and
   avoid the duplicate full load in the revive/open path. Measure and test
   with long-session fixtures; lazy segment/prefix loading is not part of this
   decision.
4. **Shared working tree/wave validation remains lease-preserving.** Zeta's
   default shared checkout, writer leases, and one-build-at-join prompt already
   cover the safe part. Adding wave metadata or removing writer leases requires
   a separate ADR with Vibe/Team lease review; do not weaken
   `acquireWriterLease`.
5. **`ctx.ui.searchSelect` and full `/modelpreset` semantics are not part of
   this batch.** They are public extension/presentation and breaking session
   data-model changes respectively; they need separate ADRs and host plumbing.

## Alternatives

- Port all five upstream features at once: rejected; shared-tree concurrency
  races Vibe/Team leases, searchSelect touches every host UI, and modelpreset
  changes persisted session meaning.
- Leave `--preset` unwired: rejected; it is documented, parsed, and a clear
  runtime no-op.
- Make `wait.watchdog` unconditional: rejected; long waits with no update are
  sometimes intentional, so the setting is opt-in and owner-scoped.
- Change session format for lazy fork prefixes immediately: rejected; it
  affects `history://`, `agent://`, compaction segments, export, and Team
  worktree ownership before measurements justify it.
- Remove writer leases to mimic concurrent shared-tree edits: rejected; it
  invalidates Vibe per-turn leases and Team one-session-per-worktree leases.

## Consequences

- `--preset`, `wait.watchdog`, and internal fork/resume speedups can be
  verified independently with focused tests.
- The safer shared-checkout behavior remains serialized; a future wave feature
  must preserve that boundary.
- Searchable extension pickers and full modelpreset redesign stay explicitly
  tracked as separate work rather than silently claimed.

## Links

- [Upstream manual implementations](../upstream-manual-implementations.md)
- [Session manager](../../packages/coding-agent/src/session/session-manager.ts)
- [Wait tool](../../packages/coding-agent/src/tools/wait.ts)
- [Model presets](../../packages/coding-agent/src/config/model-presets.ts)
- [Model preset tests](../../packages/coding-agent/test/model-presets.test.ts)
