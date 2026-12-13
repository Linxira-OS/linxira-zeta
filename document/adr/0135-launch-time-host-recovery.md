# 0135. Launch-time host recovery replaces only idle or wedged backends

- **Status:** Accepted
- **Date:** 2026-12-12
- **Deciders:** Zeta owner
- **Links:** [0131](0131-owned-backend-and-version-handoff.md), [0125](0125-zetacode-host-owns-sessions.md), [ensure-host.ts](../../packages/coding-agent/src/backend/ensure-host.ts), [attach-link.ts](../../packages/coding-agent/src/backend/attach-link.ts), [control.ts](../../packages/coding-agent/src/backend/control.ts)

## Context

An update leaves an older `zetacode serve` holding the default ports. The
existing path asks for an idle handoff; when that fails it starts a same-version
backend on different ports, so the user ends up with two hosts and split
sessions. A host whose pid is alive but whose gateway never answers also keeps
the ports forever, because discovery deliberately never kills a wedged pid.

## Decision

1. `ensureHost({ recover: true })` is the launch-only recovery path. It reuses a
   healthy same-version host. For a different-version host it reads
   `/api/server/work-state`; only `idle: true` permits terminating that pid and
   starting this CLI on the ports the old registration advertised.
2. A registration whose pid is alive but whose identity probe is silent is
   reaped only after a 10-second boot grace. A fresh instance that is still
   compiling its first page is left alone.
3. A busy different-version host is never killed. The launch keeps the
   side-by-side owned backend and reports the version conflict; the next launch
   can replace it once it is idle.
4. Attach reconnect is independent of launch recovery: after three failed
   reconnect attempts, `BackendAttachLink` calls the host-provided recovery
   hook once per outage. The hook probes the original address, and if nothing
   answers it restarts this CLI's version on those ports. The restart is
   non-forced: it re-checks the work state, so a host that became busy between
   the probe and the restart keeps its turn. The normal reconnect loop resumes
   when the replacement answers.
5. Explicit control surfaces keep the never-kill contract. `backend restart`
   still refuses busy work without `--force`; `--force` remains the operator
   override and flushes first.

## Consequences

- An idle old backend is replaced in place instead of leaving two hosts.
- Active work is protected: a turn, dialog, subagent, queue entry or approval
  keeps the old host alive.
- A wedged backend that never answers can be recovered without manual PID
  cleanup, but a 10-second-old silent process is treated as dead.
- Recovery starts the CLI that is currently running, so a version update takes
  effect on the same URLs.
- A backend that dies mid-turn loses that in-flight turn; the next input goes
  to the replacement host.

## Alternatives

- **Always force-restart on mismatch:** rejected; it kills active turns and
  breaks older clients.
- **Never kill a wedged pid (previous contract):** rejected; the port stays
  occupied and every launch degrades to a second host.
- **Only rely on clients reconnecting:** rejected; a dead host has nothing to
  reconnect to.

## Links

- [Host ensure](../../packages/coding-agent/src/backend/ensure-host.ts)
- [Attach link](../../packages/coding-agent/src/backend/attach-link.ts)
- [Backend control](../../packages/coding-agent/src/backend/control.ts)
- [Work state endpoint](../../packages/coding-agent/src/server/web-gateway/handoff.ts)
