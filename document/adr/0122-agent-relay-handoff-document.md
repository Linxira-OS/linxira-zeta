# 0122. `/relay` writes a handoff document instead of extending the session

- **Status:** Accepted
- **Date:** 2026-12-09
- **Deciders:** Zeta owner
- **Links:** [relay command](../../packages/coding-agent/src/extensibility/custom-commands/bundled/relay/index.ts), [template](../../packages/coding-agent/src/prompts/relay-request.md), [REQ-214](../requirements-ledger.md), [Zeta features](../../docs/zeta-features.md)

## Context

Compaction keeps one session alive by summarizing its history in place. When the
summary text itself starts to steer the work (repeated corrections that do not
land, conclusions already proven wrong), continuing in that context cannot
recover: the polluted prefix is replayed on every turn.

Upstream OMP's own handoff command is a compaction method: it produces a document
and immediately compresses the current session around it. That still keeps one
session and one context, so it does not cover the "start a clean conversation"
case, and it has no notion of Team mode, where the session id is the worker
scope.

## Decision

`/relay [focus]` is a command, not a skill and not a compaction method:

- It writes one document at a deterministic path, `<cwd>/.zeta/relay/<timestamp>.md`,
  with fixed sections: user requests verbatim, goal, work completed, current
  state, pending tasks, key files (≤10), decisions, constraints, continuation
  context, and **discarded** (what must not be carried over).
- It never creates, switches, or compacts a session. The user chooses the exit:
  `/new` in an ordinary session, `/clear` in Team mode.
- Team mode must use `/clear`: `resetSessionContext()` keeps the session id, so
  `ownerScope` (`vibe/runtime.ts`) still names the same workers and rooms. `/new`
  would change the id and orphan every worker.
- Subagents do not relay: a worker whose context is unusable is cancelled and
  replaced with a fresh worker carrying the document as text.

## Consequences

- The polluted context is dropped without touching Team state, tracking, or the
  board.
- The document outlives the session because it is a project file, not a
  session-scoped `local://` entry.
- A relay is advice, not a guarantee: the model still decides what to keep, so
  the template's "discarded" section is the only place that names pollution.
- Code-level gating (refusing while `goal`/`vibe` is on, naming `/goal off` and
  `/vibe off`) is enforced by the template today; a hard refusal is follow-up.

## Alternatives

- **Skill**: skills are static instructions read on demand; they cannot write a
  document at a computed path or carry session metadata.
- **Compaction method** (`/handoff`): keeps the session and the context shape,
  which is exactly what our case must leave.
- **Team-scoped adoption** (`team attach <id>`): would allow `/new` in Team mode,
  but requires a stable team identity independent of `parentSessionId`; deferred
  until that identity exists.

## Links

- [relay command](../../packages/coding-agent/src/extensibility/custom-commands/bundled/relay/index.ts)
- [relay template](../../packages/coding-agent/src/prompts/relay-request.md)
- [REQ-214](../requirements-ledger.md)
- [Zeta features](../../docs/zeta-features.md)
