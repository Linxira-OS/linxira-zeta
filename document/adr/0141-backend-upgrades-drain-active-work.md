# 0141. Backend upgrades drain active work before handoff

- **Status:** Accepted
- **Date:** 2026-12-14
- **Deciders:** Zeta owner
- **Links:** [0131](0131-owned-backend-and-version-handoff.md), [0135](0135-launch-time-host-recovery.md), [0138](0138-backend-migrate.md), [0139](0139-standalone-first-serve-optional.md)

## Context

A version handoff replaced an old `serve` only when it was idle. A busy host
was left running side-by-side, so an automatic update could not replace it
until every turn, dialog, queued input, and subagent had stopped. That is safe
but not a smooth upgrade: the user keeps the old version, and must later find
and migrate the host manually.

The backend already has a process-wide drain gate that refuses new prompts and
sessions while leaving reads and aborts available. Existing work can finish in
place; its transcript is durable and the replacement can read it after the
swap.

## Decision

1. A handoff request may set `waitForIdle`. The old host then stops admitting
   new prompts/sessions, waits for its active work to settle, and performs the
   normal handoff swap.
2. The wait is bounded (`waitTimeoutMs`, default 30 minutes, maximum 24 hours).
   On timeout the host reopens admissions, returns `busy` with the latest
   blockers, and keeps serving; it never kills a running turn.
3. Explicit `backend handoff` / `migrate` requests use this drain path. The
   automatic launch handoff uses a five-minute drain window, then falls back to
   the existing side-by-side behavior for a longer job.
4. A failed swap resets the drain gate so the old host remains usable.
5. No work is migrated between processes: the old host finishes the active
   turn, flushes its transcript, and only then gives up its listeners.

## Consequences

- A normal in-flight turn no longer blocks a version update; the swap happens
  at the turn boundary.
- A very long job still gets an old-version host; the user can retry after it
  finishes. This is deliberate, not a silent kill.
- The handoff HTTP request may stay open for the drain window; local clients
  budget for it and the endpoint remains loopback-only.
- The interaction is tested through `waitForBackendIdle` and the handoff body;
  the packaged Windows/Linux smoke remains a release gate.

## Alternatives

- **Kill the old host immediately** — rejected: it loses an active turn and its
  tool subprocesses.
- **Always side-by-side** — rejected: the old host stays current indefinitely
  and the user must migrate manually.
- **Live-migrate the running turn** — rejected for this patch: it requires
  process/session transfer that the runtime does not have; draining at the
  turn boundary gives the same user-visible continuity without a second owner.

## Links

- [Handoff client](../../packages/coding-agent/src/backend/handoff.ts)
- [Handoff endpoint](../../packages/coding-agent/src/server/serve-control.ts)
- [Serve drain handler](../../packages/coding-agent/src/commands/serve.ts)
- [Work-state/drain](../../packages/coding-agent/src/server/idle-state.ts)
