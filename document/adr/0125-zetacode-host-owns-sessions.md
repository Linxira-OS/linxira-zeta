# 0125. One Zeta host owns sessions; clients attach

- **Status:** Accepted; host-only scope clarified by [0139](0139-standalone-first-serve-optional.md)
- **Date:** 2026-12-10
- **Deciders:** Zeta owner
- **Links:** [Backend attach](0122-agent-relay-handoff-document.md), [Terminal TSP host](0116-tsp-zeta-host-not-tern-parity.md), [requirements](../requirements-ledger.md)

## Context

`backend.enabled` is on by default, but a bare `zetacode` falls back to an
in-process session when no `serve` answers. That makes `SessionStatus` a
property of the transcript tail, not of a live process; the resume picker never
shows a session as running, `/new` aborts the old turn, `--resume` in backend
mode attaches to the newest cwd session, and resuming a file held by another
process silently moves this process to a sibling file. TSP, the TUI and the Web
UI can therefore each end up with a different owner of the same conversation.

## Decision

1. **Host ownership.** With `backend.enabled`, every interactive launch runs on
   the Zeta host. Startup calls `ensureHost`: reuse a healthy same-version
   instance, otherwise start the detached daemon; never silently downgrade to an
   in-process session. `--standalone` is the explicit local escape hatch.
2. **Lifecycle.** The host is detached from the launching TUI and keeps running
   after it exits. A different-version instance is an explicit conflict, never
   a port takeover.
3. **Switches.** `/cd` moves the attached backend session (`change_cwd`);
   `/new` creates a backend session and reattaches, leaving the previous session
   running; `/resume <id>` attaches by id, and refuses a session held by a
   non-host process with an actionable message instead of copying the file.
4. **Status.** The tail-derived `status` keeps its meaning. The picker adds a
   separate `running` value from `probeSessionLeases` (local) or the backend's
   `runningSessionIds`, so "live" never rewrites "interrupted".
5. **Surfaces.** TUI, TSP and the Web UI all attach to the same host and session
   id; no surface starts a second transcript for an attached conversation.

## Consequences

- A session keeps working after its TUI exits, and every surface sees one owner.
- `--resume <id>` no longer picks the newest cwd session in backend mode.
- A live session in a foreign non-host process is not resumable; the operator
  forks it or attaches through the host.
- The host's default ports and registry stay authoritative; stale entries are
  removed by discovery.

## Links

- [Backend ensure host](../../packages/coding-agent/src/backend/ensure-host.ts)
- [Backend attach intent](../../packages/coding-agent/src/backend/attach-intent.ts)
- [Session leases](../../packages/coding-agent/src/session/session-storage.ts)

## Alternatives

- **Keep in-process fallback** — rejected: sessions still die with the TUI and surfaces disagree on the owner.
- **Always start `serve` synchronously at launch** — rejected: a dead backend would block a local session; `--standalone` is the explicit local form.
- **Attach a foreign process by file** — rejected: a bare TUI has no IPC, and copying the file forks the conversation silently.
