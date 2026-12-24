# 0146. Agent-owned TODO and first-level worker delegation

- **Status:** Accepted
- **Date:** 2026-12-15
- **Deciders:** Zeta owner
- **Links:** [REQ-220](../requirements-ledger.md), [ADR-0127](0127-vibe-roles-are-durable.md), [ADR-0128](0128-team-projects-modules-and-role-catalog.md), [Vibe mode](../../docs/vibe-mode.md)

## Context

The current TODO implementation is parent-owned: `TodoTracker` persists the
main session's plan, while `task/executor.ts` strips `todo` from every
subagent unless the subagent is in a prewalk handoff. A first-level Vibe/Team
worker therefore cannot maintain a plan even though the worker is the agent
doing the delegated implementation.

`AgentDefinition.ownsTodo` already documents the intended distinction
("the subagent owns a todo list instead of having the parent-owned tool
stripped"), but no parser, preset, executor, or UI reads it. The current
`REQ-220` mixes main-agent HUD ownership, subagent TODO scoping, and archival
without defining them. The local `/todo archive` draft only hides the main
HUD and does not address worker-owned TODOs.

The worker tree also needs an explicit delegation rule. Existing
`task.maxRecursionDepth` (default 2) and `task` agent `spawns: "*"` allow nested
`task` subagents in code paths, while `vibe_spawn` belongs to the director
toolset. Those facts need one product rule rather than accidental behavior.

## Decision

### 1. Main agent TODO

The main agent owns its own TODO list. It is stored in the main session and
shown in the main HUD. Subagents, including first-level workers, cannot write
or mutate the main plan.

### 2. First-level worker TODO

A first-level Vibe/Team worker may own a TODO list, but ownership is
**preset opt-in** through `ownsTodo`, not implicit. When enabled:

- the TODO is stored in the worker's own session JSONL
- it persists across that worker's assignments
- its owner is the worker session (not the parent session)
- the parent, Agent Hub, and Team Hub may observe it read-only
- the focused worker view shows the worker's TODO; the main HUD keeps the
  main agent's TODO
- a stale worker TODO is not silently archived; it asks the worker to replan
  against the new assignment and actual code before continuing

### 3. Nested and prewalk TODO

- Nested subagents do not own a TODO by default.
- Prewalk's plan/todo gate remains a separate internal mechanism. It is not
  reused as the first-level worker's TODO ownership switch.

### 4. Delegation

- A first-level worker may spawn `task` subagents through the existing task
  policy, subject to `task.maxRecursionDepth`.
- A first-level worker never receives `vibe_spawn` or Team worker-creation
  tools.
- Nested task children do not own a TODO unless a later explicit decision
  changes this rule.
- Existing model, budget, cancellation, and message-routing inheritance
  remains governed by the task/subagent path.

### 5. Presets and roles

- Agent presets come first: name, description, system prompt, tools, model
  inheritance, `ownsTodo`, and `spawns` belong to the preset.
- Team project/module scope, write permission, and lifecycle belong to the
  ADR-0128 role catalog, which remains a later migration.
- Common presets such as `product-manager` and `designer` must be reusable in
  most task scenarios; they are not one-off task names.
- `product-manager` and `designer` preset defaults inherit model/effort and
  receive scoped writes through the Team role layer. No implicit
  `product-manager` documentation write or designer media tool permission is
  granted by this ADR.

### 6. Archival meaning

For a first-level worker, "archive/outdated" is a **replan signal**, not a
delete or transcript rewrite: the worker is told its current TODO is stale
and must rebuild it from the new assignment and the actual code. The local
`/todo archive` draft (`b91f9674dd`) remains a local draft and is not the
worker TODO implementation; its command name and state need a later decision.

## Implementation status (2026-12-15)

- `ownsTodo` is parsed from `ownsTodo` / `owns-todo` frontmatter and preserved
  through warm and cold revival (`session_init.ownsTodo`); only first-level
  workers keep the tool.
- The stale-plan signal is a hidden `worker-todo-replan` custom message with
  `details.state = "stale"`; it leaves the old phases intact and asks the
  worker to replan. A dedicated stale HUD badge remains open.
- Default enhanced presets (`product-manager`, `designer`, `architect`,
  `engineer`, `qa-engineer`, `technical-writer`, `data-analyst`) are in
  ADR-0147 and frontmatter; model/effort inherit unless configured.
- `task.maxRecursionDepth` retains the global setting.

## Open points

1. The exact definition of "run" versus "worker session" for a resident
   worker's TODO reset/replan lifecycle.
2. Whether the local `/todo archive` command (`b91f9674dd`) remains as a main
   HUD convenience or is replaced after the worker replan signal ships.
3. Whether a first-level ordinary `task` subagent may opt into `ownsTodo`
   through a custom preset or remains limited to Vibe/Team worker presets.
4. OMP v19.6.0/v19.6.1 shared-working-tree subagents and other runtime changes
   require a separate ADR; they are not auto-merged.

## Consequences

- Main and worker plans cannot overwrite each other.
- Workers with `ownsTodo` get a real plan, while leaf/nested agents stay
  lightweight.
- The parent remains the integration owner and observes worker plans but does
  not control them.
- Implementing this requires changes in agent discovery/presets, task
  execution, TODO persistence/HUD ownership, and tests for worker tool lists,
  nested depth, and resume/park behavior.

## Alternatives

- Keep all TODO state parent-owned: rejected; it hides the worker's own plan
  and conflates orchestration with execution.
- Give every nested subagent a TODO: rejected; increases noise and does not
  match the planned two-level worker model.
- Let workers create Vibe/Team workers: rejected for this ADR; the director
  retains worker creation authority.
- Build `product-manager`/`designer` as free-form role strings: rejected; presets and the
  ADR-0128 catalog are the governed path.

## Links

- [Vibe mode](../../docs/vibe-mode.md)
- [Task worker agents](../../packages/coding-agent/src/task/agents.ts)
- [Task executor](../../packages/coding-agent/src/task/executor.ts)
- [Todo tracker](../../packages/coding-agent/src/session/todo-tracker.ts)
- [Team role catalog ADR](0128-team-projects-modules-and-role-catalog.md)
