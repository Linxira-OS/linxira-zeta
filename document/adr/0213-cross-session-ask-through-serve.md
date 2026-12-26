# 0213. Closed and past sessions are askable through `zetacode serve`, one approved message at a time

- **Status:** Accepted
- **Date:** 2026-12-26
- **Deciders:** Zeta owner (requires a closed ZETA↔ZETA ask loop: closed sessions askable via `zetacode serve`; same-repo latest/past sessions askable; explicit per-message Deny / Allow once / Always allow; host `agent://peers` must show the caller's project; no silent forward or partial offline claim); contract recorded by the implementing agent
- **Links:** [ADR-0112](0112-peer-main-sessions-no-pm-leader.md), [ADR-0139](0139-standalone-first-serve-optional.md), [ADR-0166](0166-default-workspace-outbound-only-mesh.md), [ADR-0174](0174-liveness-safe-attach-and-cross-host-resume.md), [ADR-0191](0191-agent-mesh-v4-multi-root-roots.md), [Agent hub](../../docs/agent-hub.md), [approval mode](../../docs/approval-mode.md), [ask_session](../../docs/tools/ask-session.md)

## Context

The cross-session audit (`agent://CrossSessionAudit`, 2026-12-26) found a
closed loop only between two live processes that advertise an agent root on the
machine-local daemon mesh. Every other cell of the user's matrix failed:

- A closed session has no live pid/root and no address. `zetacode serve` can
  already `POST /api/agent/:id` (resolve transcript → `startRpcSession` →
  `prompt` waits for the turn → `get_last_assistant_text`), but no agent-facing
  tool or route exposes activation, and no server-side repo→latest resolver
  exists.
- `session://` and `history://` are read-only, so a past session can be read but
  not asked.
- `agent://peers` from a serve host filtered by that host's advertised default
  workspace (`bindHostAgentMesh(defaultCoordinatorWorkspace())`), not by the
  calling session's repository. Hosted sessions therefore could not see their
  own peers without `?all`.
- Messaging is read-tier and auto-allowed; the default approval mode is `yolo`.
  No per-message Deny / Allow once / Always allow existed for cross-session
  contact, and nothing showed the recipient where a message came from.
- The wired daemon room holds no mailbox: a send to a down target fails at once.
  There was no durable queue and no typed "nothing was sent" failure.

The daemon `agents` room is the right transport for *live* roots; it cannot
activate a transcript because it owns no session lifecycle. The serve process
already owns transcript activation, leases, cleanup, and the shared session
store. The closed-loop fix therefore belongs at the serve, not in a second
scheduler or a second mesh.

## Decision

1. **One serve route: `POST /api/sessions/ask`.** It is loopback-only, like the
   other host-owned session actions. A request names either an exact
   `sessionId` (canonical id or historical segment alias) or a `cwd` plus
   `which` (`"latest"`, `"oldest"`, or a zero-based past index). Resolution is
   repository-scoped: listed sessions whose `projectRoot`/`cwd` is the requested
   directory, a subdirectory of it, or its parent workspace. The requester's own
   session is excluded, so "latest" means the newest *other* conversation. No
   new session index is maintained; the route reads the existing
   `listAllSessionsWeb` listing.
2. **Activation is temporary unless the session is already live.**
   `startRpcSession` returns `started`, and only the caller that started a
   wrapper destroys it after the answer. A wrapper that was already live is
   never destroyed by the ask. One route-level in-flight guard per session
   refuses a concurrent ask instead of steering it. A busy, foreign-owned
   (`session-owned-elsewhere`), deleted, or timed-out target produces a typed
   error, no partial answer, and shuts a temporary activation down (aborting its
   turn first).
3. **One turn, one answer.** The route sends a provenance-stamped prompt that
   says which session/workspace asked and that the final assistant reply is
   returned to it. It then reads the last assistant text and verifies that a new
   assistant message exists in this turn, so a previous answer is never reused.
   The target transcript keeps the prompt and answer; the asker keeps the
   answer in its tool result.
4. **The agent surface is `ask_session`.** It discovers the machine-local serve
   (the process's own serve when it has one; otherwise `serve.json`/per-pid
   records probed through `/api/server/identity`, preferring the target
   workspace), then posts the ask. It never opens a transcript itself, and it
   reuses the existing serve registry rather than adding a manager or a second
   scheduler.
5. **Permissions are per message and explicit.** The tool's own approval
   declaration is `allow` so a permissive `tools.approvalMode` cannot forward
   silently; `execute` always asks the local user with exactly **Deny / Allow
   once / Always allow** unless a remembered grant exists. The prompt shows the
   origin (agent/session/workspace), the destination (repository or session),
   and the shared text. **Always allow** is recorded in the existing
   `approval-cache.db` under an `exec` grant keyed by the target repository (or
   exact session), so a later ask from any session is silent only after that
   explicit decision. A headless session has no permission surface and is
   refused before any request. Permission is checked in the tool, not inferred
   from session depth or model identity.
6. **`agent://peers` filters by the caller.** The protocol handler canonicalizes
   the calling context's `cwd` and passes it to the mesh roster, so a serve host
   with roots in several repositories lists the caller's project. The host's
   advertised anchor remains only a fallback when no caller cwd exists.
7. **Offline means a clear failure, not a queue.** This change does not add a
   durable mailbox. If no serve is discoverable, the tool fails with
   `no-serve` and states that nothing was sent. If a discovered serve cannot be
   reached, the error says the transcript may or may not show the ask instead of
   claiming delivery. Route failures (`session-not-found`, `session-busy`,
   `session-owned-elsewhere`, `ask-timeout`, `ask-no-answer`) are typed and
   carry no answer.

## Consequences

- A closed or past transcript in any repository the local serve can open is now
  askable, and the answer returns to the asking agent in the same turn. Live
  roots keep using the daemon mesh; the serve path never becomes a second wake
  scheduler.
- Activating a past session runs its configured tools/approval mode in its own
  repository. The permission decision here authorizes *contacting that
  repository*; it does not upgrade or change the target's own tool policy. That
  is a deliberate boundary: the asker cannot grant the target capabilities.
- The target transcript is mutated by an ask (a user message with provenance and
  an assistant answer). There is no read-only "fork" variant in this slice.
- A live session owned by a **serve** is askable: discovery tries the other
  registered serves after an `session-owned-elsewhere` refusal, and the owning
  serve reuses its live wrapper. A live session owned by a standalone process
  still cannot be asked through this route; asking that peer stays the daemon
  mesh's job (`agent://<pid>/<root-id>`), whose reply is model-driven.
- Live-peer `agent://` messages keep their existing read-tier approval. This
  ADR gates the new cross-session *ask* path; it does not re-tier existing
  live-peer messaging.
- No durable offline queue exists. This closes the "no silent drop" contract but
  not "deliver while the target is down"; that remains a future mailbox decision
  (ADR-0112/ADR-0166 territory).
- Hosted sessions with no attached client cannot approve a new ask; they fail
  safely rather than waiting forever. Their owner can connect a client or use
  the target repository's `Always allow` grant from an interactive session.

## Alternatives

- **Put activation in the daemon `agents` room:** rejected. The room forwards to
  live instances and holds no mailbox or transcript lifecycle; activation needs
  the serve's lease/manager ownership.
- **Read-only ask via a new `session://` write verb:** rejected for this slice.
  It would still need serve discovery, activation, and permission, and would
  hide the lifecycle behind a URL write. `ask_session` names the operation.
- **Rely on the existing tool-approval system for Deny/Allow once/Always
  allow:** rejected alone. Its remembered grants are offered only for
  `always-ask-cached` mode prompts, are target-keyed for file writes, and would
  not exist under the default `yolo`. A dedicated per-ask gate is explicit in
  every mode and keys "Always allow" by repository.
- **Durable queue now:** rejected for this slice. A queue needs a mailbox owner,
  retry/expiry semantics, and a recipient-side delivery contract; claiming one
  without those would be worse than a typed failure.
- **Do nothing:** rejected; the user's closed-session and past-session asks stay
  impossible.

## Links

- Route/activation: `packages/coding-agent/src/server/web-gateway/session-ask.ts`,
  `packages/coding-agent/src/server/web-gateway.ts`
- Activation ownership: `packages/coding-agent/src/server/web-gateway/agents.ts`
  (`startRpcSession` → `started`)
- Agent surface: `packages/coding-agent/src/tools/ask-session.ts`,
  `packages/coding-agent/src/server/web-gateway/session-ask-client.ts`
- Peers filter: `packages/coding-agent/src/internal-urls/agent-protocol.ts`
- Tests: `packages/coding-agent/test/session-ask.test.ts`,
  `packages/coding-agent/test/ask-session-tool.test.ts`,
  `packages/coding-agent/test/irc-mesh-link.test.ts`
- User docs: [ask_session](../../docs/tools/ask-session.md),
  [Agent hub](../../docs/agent-hub.md), [approval mode](../../docs/approval-mode.md)
