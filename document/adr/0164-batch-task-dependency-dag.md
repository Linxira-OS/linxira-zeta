# 0164. Batch task items may declare `dependsOn` to form a validated DAG

- **Status:** Accepted
- **Date:** 2026-12-19
- **Deciders:** Zeta owner (master backlog item 6); implementation by the `zeta-core` worker
- **Links:** [task tool](../../docs/tools/task.md), [task entry](../../packages/coding-agent/src/task/index.ts), [dependency planner](../../packages/coding-agent/src/task/dependencies.ts), [ADR-0146](0146-agent-owned-todo.md), [ADR-0147](0147-agent-presets-and-groups.md)

## Context

A `task.batch` call can spawn many subagents in one turn, but it has no way to
order dependent work. A coordinator that needs a scout result before an
implementation or review item must either:

- spawn the prerequisite first and wait for its background result, then issue a
  second `task` call from the main agent (making main the message/result bus), or
- put everything in one batch and duplicate the prerequisite instructions into
  every dependent item.

Goal-driven workers and long-lived team agents need compact prerequisite
results routed directly into dependent prompts without waking main between
steps. The scheduler must also stay safe under the existing task semantics:
`task.batch` wire shape, `blocking` inline agents, async background jobs,
speculative launch, isolation barriers, retries, and cancellation.

## Decision

1. **Batch-only field.** A `tasks[]` item may carry `dependsOn?: string[]`,
   naming sibling tasks by their `name`. Flat (`task.batch` off) calls have no
   siblings and reject top-level `dependsOn`. The field is advertised only in
   the batch wire schema, never in the flat shape.
2. **Validated up front.** Before any preflight or spawn, the call rejects
   duplicate dependency entries, self-edges, unknown sibling names,
   non-string/blank entries, and cycles. Names match case-insensitively and
   must be unique (existing duplicate-name validation still applies). A
   dependency graph that fails validation starts nothing.
3. **DAG scheduling across sync and async items.** Independent items keep
   today's behavior: they launch immediately (sync batch, mixed blocking/async
   calls, or one background job per item). Dependent items wait until their
   prerequisites settle. The scheduler coordinates blocking and async items in
   the same batch: a synchronous dependent may wait on an async job, and an
   async job may wait on a blocking item.
4. **Automatic prerequisite result routing.** When prerequisites succeed, each
   prerequisite's settled task result is compacted (capped at 8,000
   characters) and appended to the dependent item's shared `context` under a
   `# Prerequisite results` section naming each prerequisite and its status.
   The dependent child therefore receives prerequisite conclusions without a
   main-agent relay or a second `task` call.
5. **Fail-fast dependents.** If any direct prerequisite fails, is aborted, or
   was cancelled, the dependent is not started: it fails with a message naming
   the failed prerequisite. Transitive dependents fail the same way. A failed
   prerequisite's own failure is still reported normally.
6. **Speculation stays safe.** Items with `dependsOn` are never speculatively
   launched; speculation stops before the first dependent item. Earlier
   independent items already launched may still be adopted by dispatch.
7. **No new scheduler or truth store.** Dependencies live only in the task tool
   call; `todo`, tracking documents, rooms, and the saved transcript are not
   repurposed as a blueprint store. A future durable blueprint/plan DAG needs
   its own ADR and persistence model.

## Consequences

- A coordinator can express research → implementation → review pipelines in
  one batch call, and prerequisite results reach dependent children compactly.
- Main is no longer required to relay intermediate results between batch
  items.
- Dependents wait on scheduler state in memory; cancellation while waiting is
  honored, and a prerequisite's settled outcome is resolved exactly once.
- Speculative launch loses some overlap for batches that contain dependencies;
  independent batches keep existing speculation behavior.
- Output text from a prerequisite is appended to a dependent's system prompt
  `CONTEXT`; this is equivalent to passing shared context in the same call, so
  no new trust boundary is introduced, but very large outputs are truncated.

## Alternatives

- **Main-orchestrated sequential calls.** Rejected as the only path: it wakes
  main between steps, costs extra turns, and loses dependency tracking.
- **Free-form ordering by array index.** Rejected: fragile under edits and
  cannot express parallelism or validate cycles.
- **Run dependents even after prerequisite failure.** Rejected: a dependent
  working from a failed prerequisite wastes a child run and hides the root
  failure; explicit retry is clearer.
- **Persist the DAG as a blueprint store now.** Rejected: that is a larger
  product contract requiring durable step state, confirmation, and restart
  replay; this ADR covers one `task` call's in-memory DAG only.

## Links

- [task tool](../../docs/tools/task.md)
- [task entry](../../packages/coding-agent/src/task/index.ts)
- [dependency planner](../../packages/coding-agent/src/task/dependencies.ts)
- [task tests](../../packages/coding-agent/test/task/task-dependencies.test.ts)
- [ADR-0061](0061-explicit-shared-im-conversation.md)
