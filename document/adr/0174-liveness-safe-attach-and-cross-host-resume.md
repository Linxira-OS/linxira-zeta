# 0174. Session liveness is a first-class read model; Resume offers a cross-host live roster and safe attach

- **Status:** Accepted
- **Date:** 2026-12-20
- **Deciders:** Zeta owner (decision recorded via Ask form, 2026-12-20; implementation choices delegated to the agent)
- **Links:** [ADR-0125](0125-zetacode-host-owns-sessions.md), [ADR-0135](0135-launch-time-host-recovery.md), [ADR-0136](0136-attach-mirrors-canonical-journal.md), [ADR-0139](0139-standalone-first-serve-optional.md), [ADR-0141](0141-backend-upgrades-drain-active-work.md), [remote-host design](../remote-host-design.md), [session switching and recent listing](../../docs/session-switching-and-recent-listing.md), [daemon](../../docs/daemon.md), [Resume picker](../../packages/coding-agent/src/ui/overlays/pickers/session-selector.tsx), [gateway agents](../../packages/coding-agent/src/server/web-gateway/agents.ts)

## Context

Resume currently exposes one `running` flag that mixes four different facts:
a busy turn (`runningSessionIds`), a held session-file lease, the gateway's
cached `ownedExternally` flag, and a loaded-but-idle host wrapper. An idle
resident hosted session can look dead in the attached picker while the same
transcript looks busy in the standalone picker; a session waiting on an approval
or queued input can look idle in both. There is no live-session roster, and the
declared `residents.list` host operation has no producer.

A host-owned session is joined by reattaching, never by opening a second writer.
The in-session picker refuses a session owned elsewhere, but startup `--resume`
and `--continue` do not run the lease preflight before opening a manager. A
foreign-owned transcript can therefore be opened and rotated to an
`open-elsewhere` sibling on first write, silently forking the conversation.
The service restart route is reachable by any authenticated client and aborts
live sessions without a drain check; `backend off` drains only busy turns and
misses approvals/queue/admitted work; reconnect recovery can force-restart a
busy host; and any connected client can stop another client's running turn
without ownership or confirmation.

The owner decided on 2026-12-20 that liveness must be explicit, the live roster
must aggregate reachable hosts/services, and connection/restart behavior must
be safe-attach rather than destructive.

## Decision

1. **Separate liveness from historical outcome and from activity.** Keep the
   persisted session `status` as historical outcome. Add a liveness tuple:
   `liveness: live | dead | unknown` and `activity: running | waiting | idle`.
   `live` comes from any authoritative source (host live wrapper, held session
   lease, live registry/agent fact, or a non-`gone` mesh peer). `dead` may be
   shown only when every applicable probe reports free/absent and no wrapper
   exists. `unknown` is mandatory when a lease probe or source is unreachable;
   unknown is never rendered as dead. `running` is busy work only; `waiting`
   covers pending approval/ask/queued/admitted work; otherwise `idle`.

2. **Cross-host live roster.** Resume exposes one read-only roster built by
   merging the current process, local lease probes, the host gateway's live
   wrappers, and reachable mesh/serve peers into deduplicated entries keyed by
   canonical session id (then agent id) and tagged with source, host, owner,
   session id, phase, and last activity. Unreachable or unconfigured sources
   appear as unavailable/unknown, never as dead. No message or prompt bodies are
   included. The existing lightweight session listing remains bounded; polling
   uses the cheap liveness query rather than rescanning every transcript.

3. **Resume presentation and actions.** Show `●` filled = live, `○` hollow =
   known dead, and a dim/no mark = unknown; activity keeps its own spinner/
   waiting/idle mark. Add a clickable `● N live` entry in the Resume picker
   (title/footer action, with a keyboard-accessible hit target) that opens the
   live roster. Selecting a row observes or resumes it and never revives a dead
   agent. Only a host-owned, active row can be stopped; the initiator may stop
   directly, while another connected client needs confirmation. Foreign, dead,
   and unknown rows never offer kill/delete/rename actions.

4. **One live writer and startup resume preflight.** Startup `--resume` and
   `--continue` run the same ownership/lease preflight as `/resume` before
   opening a session manager. If the conversation is live on another reachable
   host/process, attach to that owner; if attaching is not possible, refuse with
   an owner-aware message. A user resume must not open a foreign-owned
   transcript and rotate it to an `open-elsewhere` sibling. The existing
   mid-run conflict recovery remains a fallback only after a writer already
   owns a session.

5. **Safe-attach restart and teardown.** `/api/server/restart` is loopback-only
   and returns `409 BUSY` while work is active (turn, approved/admitted
   submission, queued input, pending dialog/approval, or active subagent)
   unless an explicit force request is made. `backend off` drains using the
   full backend work state, not only `runningSessionIds`. Attach reconnect
   recovery is non-forced (idle or wedged-and-idle per ADR-0135); a busy host is
   never killed by automatic recovery. Detach/exit remains stream-only and
   leaves the host-owned turn running.

6. **Read-model surface.** The gateway session list exposes live session ids
   and phases in addition to busy `runningSessionIds`; the pages history/projection
   carries liveness/source/owner fields; the host contract and the `zeta-pages`
   client contract stay in sync. The declared `residents.list` operation is
   implemented only when its producer and event/refresh path are real; no UI
   calls an unimplemented operation.

## Consequences

- Idle live sessions, waiting sessions, foreign-owned sessions, and dead files
  become distinguishable in Resume and in the live roster; cross-host views are
  honest about unreachable sources.
- Startup resume and picker attach behave consistently: one live writer, no
  silent forks, and clear refusal/attach feedback.
- Restart and reconnect can no longer silently destroy another client's active
  work; multi-client stop needs an explicit confirmation boundary.
- Host and client read-model copies plus picker/painter tests must move
  together. Liveness probes add a cheap gateway path rather than reusing the
  full transcript scan on every tick.
- Existing attach, handoff, drain, and standalone-first contracts remain in
  force; TSP topology and remote SSH host implementation are outside this ADR.

## Alternatives

- **Treat any held lease or loaded wrapper as `running` (status quo):**
  rejected; idle live sessions animate as busy and waiting sessions look idle.
- **Make the live roster local/host-only:** rejected by the owner; the read
  model must aggregate reachable hosts/services and mark unreachable sources
  unknown.
- **Open foreign-owned transcripts and rely on `open-elsewhere` notices:**
  rejected; it silently forks and violates one live writer per conversation.
- **Kill live sessions on service restart:** rejected; restart must refuse busy
  work unless explicitly forced, and normal shutdown drains full work state.
- **Show a dead status when a probe is unreachable:** rejected; unknown must
  remain distinct until a probe or owner confirms death.

## Links

- [ADR-0125](0125-zetacode-host-owns-sessions.md), [ADR-0135](0135-launch-time-host-recovery.md), [ADR-0136](0136-attach-mirrors-canonical-journal.md), [ADR-0139](0139-standalone-first-serve-optional.md), [ADR-0141](0141-backend-upgrades-drain-active-work.md)
- [Resume picker](../../packages/coding-agent/src/ui/overlays/pickers/session-selector.tsx), [selector controller](../../packages/coding-agent/src/modes/controllers/selector-controller.ts), [gateway agents](../../packages/coding-agent/src/server/web-gateway/agents.ts), [session storage leases](../../packages/coding-agent/src/session/session-storage.ts), [mesh node](../../packages/coding-agent/src/mesh/mesh-node.ts)
- [Session switching and recent listing](../../docs/session-switching-and-recent-listing.md), [daemon](../../docs/daemon.md), [remote-host design](../remote-host-design.md)
- Tests: [resume preflight](../../packages/coding-agent/test/modes/controllers/resume-preflight.test.ts), [session picker running](../../packages/coding-agent/test/modes/components/session-selector-running.test.ts), [attach session merge](../../packages/coding-agent/test/attach-session-merge.test.ts), [web gateway ownership](../../packages/coding-agent/test/web-gateway-session-ownership.test.ts), [backend handoff](../../packages/coding-agent/test/backend-handoff.test.ts)
