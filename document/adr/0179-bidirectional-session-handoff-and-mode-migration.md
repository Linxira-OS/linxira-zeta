# 0179. Bidirectional session handoff and standalone/connected mode migration

- **Status:** Accepted
- **Date:** 2026-12-20
- **Deciders:** Zeta owner (semantics confirmed interactively 2026-12-20; implementation choices delegated to the agent)
- **Links:** [ADR-0125](0125-zetacode-host-owns-sessions.md), [ADR-0135](0135-launch-time-host-recovery.md), [ADR-0139](0139-standalone-first-serve-optional.md), [ADR-0141](0141-backend-upgrades-drain-active-work.md), [ADR-0174](0174-liveness-safe-attach-and-cross-host-resume.md), [ADR-0177](0177-opencode-start-screen-resume-metrics-and-session-tabs.md), [session operations](../../docs/session-operations-export-share-fork-resume.md), [extensions shutdown](../../docs/extensions.md), [serve web](../../docs/zeta-serve-web.md)

## Context

`/exit` and `/quit` both called the same local `shutdown()` path, so neither
matched the owner's intended distinction: terminate the session vs keep it
running in the background. Standalone ZETA also had no safe way to move an
existing session to a background host, and a backend-owned session had no
session-level path back to local standalone ownership. Session files are
readable by any process; exclusivity comes from the OS lease keyed by session
segment id, and a non-owner first write rotates the transcript to an
`open-elsewhere` sibling. Startup auto-resume could therefore silently fork a
foreign-owned session if it did not probe the live backend first.

## Decision

1. **Distinct lifecycle commands.** `/exit` terminates the current session
   (attached: loopback `/terminate` destroys the backend wrapper while keeping
   transcript files, then exits; standalone: local dispose, keeping files).
   `/quit` (`/q`) leaves the TUI while keeping the session running: attached
   detaches; standalone promotes the session to a background host (reuses a
   unique same-version host or explicitly starts one) before sealing/disposing
   local state. `/standalone` (`/zeta-local`) reverse-migrates an attached
   local-backend session back to standalone; the existing `/local` slash command
   for `local://` editing remains untouched.
2. **Exclusive handoff protocol.** Handoff uses session-handoff stamps and a
   write freeze on `SessionManager` (`suspendForHandoff` /
   `resumeAfterFailedHandoff`) plus `AgentSession.beginHandoff` boundaries that
   block new prompts/steers/follow-ups and reject active streaming, compaction,
   shell/eval, admitted/queued input, approvals/dialogs, async jobs, and active
   subagents. Promote prepares adoption on the host, suspends/releases the local
   lease, commits host adoption with fail-closed lease claim, confirms the
   session is live, then seals local state. Demote reserves the session, waits
   for idle, flushes, destroys the backend wrapper, detaches, switches to the
   canonical file, and claims ownership fail-closed. Failures roll back or keep
   the original owner with a visible error; no silent duplicate writers.
3. **Backend handoff API.** `GET /api/sessions/live` exposes cheap live
   metadata; loopback-only `POST /api/sessions/adopt` + `/commit` handle
   promotion; `POST /api/sessions/:id/handoff/local` + `/commit` + `/cancel`
   handle demotion; `POST /api/sessions/:id/terminate` terminates without
   waiting for idle. Nonces are idempotent with a TTL, and reservations reject
   new prompts while pending. Demote refuses remote backends and multiple
   attached clients.
4. **Startup auto-attach to an already-running owner.** Standalone `zeta`
   startup checks the selected session's segment lease before constructing an
   agent session; if held, it probes already-running same-version hosts via the
   serve registry and `GET /api/sessions/live`, matching by conversation id,
   segment id, or normalized session file path (never cwd alone). A unique live
   owner switches the window to an attached view using a placeholder in-memory
   manager and an explicit backend target. Ambiguous owners or a held lease with
   no live owner fail closed with an owner-aware error instead of writing or
   forking. Startup never auto-starts a missing host; `zetacode --standalone`
   remains strictly local.
5. **Reconnect termination safety.** An attach stream receiving a terminal 409
   conflict stops reconnecting and reports the session moved/terminated instead
   of looping or force-restarting a host.

## Consequences

- Users can keep work running in background from either mode and move it back
  to standalone without changing session id/file/cwd/transcript.
- Failed migrations leave the original owner intact and surface errors; busy
  sessions list blockers and refuse handoff rather than dropping queued or
  background work.
- `/exit` on an attached session intentionally bypasses local
  `session_before_shutdown`; standalone shutdown keeps the cancellable hook.
- New gateway routes are part of the host contract and must stay loopback-safe
  and in sync with the backend client and Pages/attach consumers.

## Alternatives

- **Keep `/exit` and `/quit` as identical shutdown aliases.** Rejected: users
  cannot distinguish terminating from backgrounding.
- **Let startup always start a host when a lease is held.** Rejected: violates
  standalone-first/no implicit host start and hides stale-lock failures.
- **Allow handoff while a turn is active by aborting it.** Rejected: destroys
  work the user asked to continue in the background; busy states return visible
  reasons instead.

## Links

- [ADR-0174](0174-liveness-safe-attach-and-cross-host-resume.md)
- [Session operations](../../docs/session-operations-export-share-fork-resume.md)
- [Serve web docs](../../docs/zeta-serve-web.md)
- [Session lifecycle](../../packages/coding-agent/src/modes/session-lifecycle.ts)
- [Session handoff gateway](../../packages/coding-agent/src/server/web-gateway/session-handoff.ts)
- [Promote](../../packages/coding-agent/src/backend/promote.ts)
- [Demote](../../packages/coding-agent/src/backend/demote.ts)
- [Live session owner](../../packages/coding-agent/src/backend/live-session-owner.ts)
