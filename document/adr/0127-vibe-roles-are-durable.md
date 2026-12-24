# 0127. Vibe roles are durable; one worker owns one role

- **Status:** Accepted
- **Date:** 2026-12-10
- **Deciders:** Zeta owner
- **Links:** [Team/Vibe worker runtime](0037-team-runtime-governance.md), [Team worker tree (0038, superseded in part by 0112)](0038-two-lane-agent-hierarchy.md), [Vibe mode](../../docs/vibe-mode.md)

## Context

Vibe and Team workers already carry a stable `role`, a generation and a
lifecycle, but `vibe_spawn` treated `role` as a free-form label. A director
naturally named each assignment after the task (`registry-fix`,
`signing-docs-fix`, `docs-drift-fix`), so every task created another resident
worker. The old residents parked but stayed addressable, the role space
fragmented, and follow-up work could not find the previous owner.

The runtime already supports persistent sessions, idle parking/revival,
generation ids and lifecycle journals. The missing piece was an admission rule
at the tool boundary.

## Decision

`role` is a durable module/function identity (`docs`, `tests`, `registry`,
`signing`, `ui`, `ci`), never an assignment name. `prompt` carries the
assignment.

`vibe_spawn` enforces:

- **One worker per role** in the owner scope. If a live or parked worker owns
  the role, spawn is refused with that worker's id; the caller must use
  `vibe_send`.
- **Explicit role creation.** A role with no worker is accepted by plain Vibe.
  In Team mode the role must already exist in the catalog (ADR-0128 removed
  the free-form `newRole` flag): a durable role is a deliberate catalog
  decision instead of an accidental per-task name.
- **Explicit replacement.** `newGeneration: true` starts another generation
  only after the existing worker is idle or dead; a running/starting role
  cannot be overlapped.
- The newest generation owns the role lookup, so a replaced record cannot
  shadow its successor.

The prompt contract (`vibe-mode-active.md`, `vibe-spawn.md`) states the same
rules and tells the director to call `vibe_list` first.

## Consequences

- A task is an assignment, not a worker; repeated work returns to the same
  session and keeps its context.
- Resident worker count stops growing with the number of one-off fixes.
- The caller must make role creation visible; in Team mode the first spawn of
  a module role needs a `team_config role.put` catalog entry.
- Internal/programmatic spawns that do not go through the tool keep their
  current behavior; enforcement lives at the director tool boundary.
- Team mode inherits the rule because it uses the same worker-control tools.

## Alternatives

- **Implicitly reuse a same-role worker** — rejected: a silent redirect can
  send an assignment to the wrong module owner.
- **Auto-kill the old generation** — rejected: it destroys a parked worker's
  context without the director's intent.
- **Validate role names against a fixed catalog** — deferred: a project-level
  role catalog belongs to the Team/project model, not this admission rule.

## Links

- [Vibe spawn tool](../../packages/coding-agent/src/tools/vibe.ts)
- [Worker runtime](../../packages/coding-agent/src/vibe/runtime.ts)
- [Role governance test](../../packages/coding-agent/test/vibe/role-governance.test.ts)
