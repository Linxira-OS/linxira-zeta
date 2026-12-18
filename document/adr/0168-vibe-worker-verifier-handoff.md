# 0168. Vibe worker turns can hand compact results directly to a named verifier worker

- **Status:** Accepted
- **Date:** 2026-12-19
- **Deciders:** Zeta owner (master backlog item 6 follow-up); implementation by the `zeta-core` worker
- **Links:** [Vibe mode](../../docs/vibe-mode.md), [Vibe runtime](../../packages/coding-agent/src/vibe/runtime.ts), [Vibe tools](../../packages/coding-agent/src/tools/vibe.ts), [compact worker handoff](0165-compact-worker-result-handoff.md), [structured Vibe verdicts](0167-vibe-worker-structured-verdicts.md)

## Context

ADR-0165 made worker deliveries compact (`<vibe-turn>` / `<task-result>` with activity counts, a response preview, and `agent://` / `history://` handles), and ADR-0167 let a Vibe worker turn request a structured verdict whose payload is published under `agent://<id>/<field>`. A task batch can already route prerequisite results to dependents through `dependsOn` (ADR-0164), and Team mode can route an explicit `@mention` between members through its durable room delivery. Vibe turns otherwise self-deliver only to the director: to send an implementer's result to a verifier worker, the director had to wait for the result and relay it with `vibe_send`, making the director a message/result bus for a handoff that both workers can address directly.

## Decision

1. **Explicit one-shot target on a Vibe turn.** `vibe_spawn` (first turn) and
   `vibe_send` (a new turn) accept an optional `handoffTo` naming one live
   direct worker session id in the same owner scope. The id is explicit — no
   role/name inference and no directory lookup. Unknown, self, dead, killed,
   suspended, or terminating targets are rejected before the source worker or
   turn starts. `vibe_send` rejects `handoffTo` while a source turn is already
   in flight, matching the per-turn schema rule in ADR-0167 instead of silently
   steering or queueing a handoff contract.
2. **Direct delivery through the existing Vibe send path.** When a source turn
   with `handoffTo` settles successfully, the runtime delivers its compact
   `<vibe-turn>` envelope (response preview, `<structured>` verdict when
   present, and `agent://` / `history://` handles) to the target through the
   same scoped internal send path used by `vibe_send`. The target receives it
   according to existing send semantics: steering a streaming turn, queueing a
   busy turn, or starting the next/new turn when idle or parked. The source turn
   result delivered to the director carries `<handoff to="…" mode="…" job="…" />`.
   The source job remains the director's normal result; the verifier turn's
   result returns to the director normally. No room event, tracking record,
   mailbox, or second result store is created.
3. **No automatic chains or wake loops.** The automatically started or steered
   verifier turn never receives `handoffTo` from this route, so a worker result
   cannot chain into another handoff without an explicit director call. Failed
   source turns self-deliver as failed job results for director recovery and
   are not handed off. If the target becomes unavailable between source dispatch
   and settlement, the source job fails with `<handoff ... mode="failed" error="…" />`
   appended to its compact envelope while preserving structured metadata,
   instead of silently dropping the handoff.
4. **Existing boundaries stay intact.** Team room `@mention` targeting and
   task batch `dependsOn` prerequisite routing are unchanged. The handoff uses
   existing worker ownership and parent-session scoping, `agent://` artifacts,
   and the structured-output sidecar. ADR-0114 (persona/conversation memory
   scopes) remains Proposed and untouched.

## Consequences

- A director can name the verifier on the implementer's turn and let the
  compact structured result/artifact handles go directly to that verifier,
  without waiting and re-sending the envelope itself.
- Handoff delivery adds no durable record and no chain; the verifier can still
  be resumed or inspected through the normal worker transcript and artifact
  handles, and the director still receives both turn results for oversight.
- Up-front target validation gives a clear error before work starts; a target
  lost mid-turn becomes an explicit failed handoff on the source job rather
  than an unobserved drop. The handoff is one target only; fan-out to several
  verifiers remains an explicit sequence of `vibe_send`/`handoffTo` calls.
- Vibe workers do not gain a new tool or the ability to choose their own
  handoff target; the director remains the only caller that names a verifier.

## Alternatives

- **Add a worker-side `vibe_handoff` tool.** Rejected: workers do not have
  Vibe control tools, and letting a worker choose a target would widen the
  public tool surface and move verifier routing into worker-controlled
  unsolicited wake behavior.
- **Route only through Team room `@mention`.** Rejected: that path exists for
  Team mode and requires an explicit room post; ordinary Vibe has no active
  Team room, and duplicating compact envelopes into the room log would make
  the room a result store. Existing room `@mention` behavior is left intact.
- **Automatically chain verifier turns or re-handoff failures.** Rejected:
  that creates auto-wake loops and unpredictable fan-out with no explicit
  director target.
- **Keep result only at the director and let the director relay.** Rejected:
  this is the main-as-message-bus path this follow-up removes for explicit
  worker-to-verifier handoffs.

## Links

- [Vibe mode](../../docs/vibe-mode.md)
- [Vibe runtime](../../packages/coding-agent/src/vibe/runtime.ts)
- [Vibe tools](../../packages/coding-agent/src/tools/vibe.ts)
- [Vibe handoff tests](../../packages/coding-agent/test/vibe/handoff.test.ts)
- [ADR-0165 compact worker result handoff](0165-compact-worker-result-handoff.md)
- [ADR-0167 Vibe structured verdicts](0167-vibe-worker-structured-verdicts.md)
