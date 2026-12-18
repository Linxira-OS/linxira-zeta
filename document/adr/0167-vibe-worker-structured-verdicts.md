# 0167. Vibe worker turns can request structured verdicts

- **Status:** Accepted
- **Date:** 2026-12-19
- **Deciders:** Zeta owner (master backlog item 6 optional follow-up); implementation by the `zeta-core` worker
- **Links:** [Vibe mode](../../docs/vibe-mode.md), [Vibe runtime](../../packages/coding-agent/src/vibe/runtime.ts), [Vibe tools](../../packages/coding-agent/src/tools/vibe.ts), [task executor](../../packages/coding-agent/src/task/executor.ts), [task result summary](../../packages/coding-agent/src/task/result-summary.ts), [ADR-0165](0165-compact-worker-result-handoff.md)

## Context

ADR-0165 made task and Vibe worker deliveries compact: activity counts,
response preview, and `agent://` artifact handles instead of a full trace. Task
subagents can additionally request an `outputSchema` with a `schemaMode`
(`permissive` or `strict`); the executor validates the final payload through
the hidden `yield` tool, writes the `<id>.json` sidecar beside `<id>.md`, and
the `<task-result>` envelope carries a `<structured>` element. Vibe workers
are persistent task-executor sessions driven turn-by-turn, but their tool
surface previously had no way to request that contract. A director that
wanted a machine-checkable verdict had to parse free text or inspect the whole
response.

## Decision

1. **Optional per-turn schema.** `vibe_spawn` and `vibe_send` accept optional
   `outputSchema` (the same object/boolean/string/null input as `task`) and
   `schemaMode` (`permissive` default, or `strict`). `vibe_spawn` applies its
   schema to the first turn; `vibe_send` applies its schema to the new turn it
   starts. Omitting both keeps the existing prose result and adds no `yield`
   tool or `<structured>` element.
2. **Follow-up turns can change the contract.** A persistent worker can move
   between prose and structured turns, or use a different schema per turn.
   Before a follow-up turn drives, the executor installs/replaces the hidden
   `yield` tool with that turn's schema and refreshes the captured subagent
   prompt inputs; an unstructured turn removes the built-in yield tool. A
   schema cannot be attached to an already-running turn: `vibe_send` rejects
   `outputSchema`/`schemaMode` while a turn is in flight instead of silently
   changing or dropping the contract.
3. **Reuse the task contract.** Schema preflight uses the shared
   `buildOutputValidator`; an invalid caller schema fails before a worker or
   job starts. Validation, strict/permissive semantics, `schema_violation`
   failures, the `<id>.json` sidecar, and `agent://<id>/<field>` resolution are
   the existing task executor paths with source `"caller"`. Structured turns
   surface invalid strict verdicts as failed jobs (carrying the structured
   metadata) and permissive invalid verdicts as delivered turns with the
   warning and `status="invalid"`.
4. **Compact delivery names the verdict.** The rendered `<vibe-turn>` envelope
   includes `<structured status="…" source="…" mode="…" payload="agent://<id>"
   fields="agent://<id>/<field>" />` when the turn has structured metadata and
   an output artifact; without a published output artifact the payload/fields
   attributes are omitted, matching `<task-result>`. The settled async job
   also carries the parsed structured output in its `structured` field so
   wait/delivery surfaces and failure errors share the same data.

## Consequences

- Directors can require a validated verdict from a single Vibe turn or a
  sequence of turns without parsing prose, while ordinary Vibe workers remain
  unchanged.
- A structured turn requires the hidden yield tool and schema-aware prompt on
  that turn; follow-up turns therefore reconfigure the worker session before
  driving. The schema is per-turn, not sticky: the next prose turn returns to
  the default result contract.
- Mid-turn steering/queueing keeps its existing behavior for prose turns; a
  schema-bearing send waits for a fresh turn. This avoids an ambiguous partial
  structured result while satisfying the task contract's one-schema-per-run
  rule.
- The single structured payload per turn remains one schema result per turn;
  this ADR does not introduce multi-scope memory or persona contracts
  (ADR-0114 remains Proposed).

## Alternatives

- **Always give Vibe workers a yield tool.** Rejected: it changes the default
  tool surface and prose behavior for every worker even when no schema is
  requested.
- **Parse JSON from Vibe prose in the director.** Rejected: no shared
  validation, retry/override semantics, sidecar, or strict failure signal.
- **Make the spawn schema sticky for every later turn.** Rejected: a worker
  may need prose turns between verdict turns, and task's `outputSchema` is a
  per-run contract.
- **Accept a schema on a mid-turn `vibe_send`.** Rejected: steering or
  queueing cannot retroactively change the active turn's tool contract; a
  clear error tells the director to wait for the next turn.

## Links

- [Vibe mode](../../docs/vibe-mode.md)
- [Vibe runtime](../../packages/coding-agent/src/vibe/runtime.ts)
- [Vibe tools](../../packages/coding-agent/src/tools/vibe.ts)
- [task executor](../../packages/coding-agent/src/task/executor.ts)
- [task result summary](../../packages/coding-agent/src/task/result-summary.ts)
- [ADR-0165](0165-compact-worker-result-handoff.md)
