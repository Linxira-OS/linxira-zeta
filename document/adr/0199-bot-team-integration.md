# 0199. GitHub bot Team integration: one Team session per issue, entered by a new task type

- **Status:** Proposed
- **Date:** 2026-12-24
- **Deciders:** Zeta owner (decision to park pending investigation, 2026-12-24)
- **Links:** [0128](0128-team-projects-modules-and-role-catalog.md), [0127](0127-vibe-roles-are-durable.md), [0184](0184-team-complete-lifecycle-worker-controls-and-teacher.md), [robomp workflow](../agents/workflow/robomp.md), [Vibe and Team mode](../../docs/vibe-mode.md)

## Context

The GitHub bot (`python/robomp/`, being renamed to `python/robzeta/` on a
parallel branch) is an orchestrator that drives **one** `zetacode --mode rpc`
child process per task event. The facts below are what the code does today.

**Orchestrator and RPC child.** `worker.py` builds the child
(`python/robomp/src/worker.py:665-676`) through the hand-written client in
`sdk/python/zeta-rpc/`. It passes `--session-dir`, a model, a thinking level, an
append-system-prompt, and a set of custom host tools
(`host_tools.build`, `python/robomp/src/host_tools.py:2729`). The Python side then
drives one prompt per turn (`worker.py:311-400`). RPC mode is a thin front-end
over an ordinary top-level `AgentSession`
(`packages/coding-agent/src/main.ts:3472-3482`,
`modes/rpc/rpc-mode.ts:1601`).

**One issue = one agent = one session = one branch = one PR.** For an issue the
sandbox creates exactly one worktree and one transcript directory
(`python/robomp/src/sandbox.py:932-1013`: `workspace_key` at `:121-122`,
`session_dir = ws_root/".omp-session"` at `:956`, branch `farm/<8hex>/<slug>` at
`:962-969` via `make_branch` at `:141-142`). Resume is `--continue` keyed on any
`*.jsonl` in that directory (`worker.py:446-455`, `:612`). The branch is enforced
at push time (`host_tools.py:872-874` refuses a branch that is not
`workspace.branch`), one PR is opened and recorded per issue
(`host_tools.py:1326-1347`), and follow-up comments reuse the same branch and PR
(`document/agents/workflow/robomp.md:79`).

**One worktree, one install, eight slots.** `host_tools.ensure_workspace_dependencies`
(`host_tools.py:330-373`) runs `bun install --frozen-lockfile --ignore-scripts`
once per agent launch from `worker.py:610`. Concurrency is eight
(`python/robomp/src/config.py:84`), with one slot per event
(`python/robomp/src/queue.py:283-289`, released at `:334-338`) and per-issue
serialization over `issue_key` (`queue.py:224-232` plus the SQL guard in
`python/robomp/src/db.py:409-441` under `BEGIN IMMEDIATE`).

**Team is a different shape.** Team mode is one lead session that spawns N
workers: `enterTeamMode`
(`packages/coding-agent/src/session/agent-session.ts:3366`) installs the
ephemeral Team toolset (`session-tools.ts:1429`, factory supplied at
`sdk.ts:6187-6195` for depth-0 sessions only) and registers the lead as a root
agent (`sdk.ts:4398`). Workers are real subagent sessions with their own child
transcripts written beside the parent's (`vibe/runtime.ts:2608-2611`), optionally
in their own worktrees (`team/workspace.ts:116`).

So today's model is **1 issue = 1 agent = 1 session = 1 branch = 1 PR**, and Team
mode is **1 session = N workers**. Nothing in the bot's task path contemplates the
second shape.

The owner parked this decision pending the investigation recorded under Open
points below; no implementation has started.

## Decision

1. **Team integration is a separate project, not a change to the current task
   path.** It is gated behind its own task kind and its own prompt contract.
2. **When it happens, the shape is one Team session per issue.** One
   `session_dir`, one worktree, one branch, one PR. Workers are an internal
   division of labour inside that single session; a single integrator worker
   commits, pushes, and opens the PR.
3. **The bot's `run_task` path must not be bent to spawn multiple sessions.**
   `run_task` (`worker.py:794`) keeps mapping one task to one RPC child. A Team
   issue is a *new* task kind dispatched from `tasks.py`/`queue.py:_dispatch`
   (`queue.py:372-441`), with its own branch in `worker.py:_build_prompt`
   (`:473-559`), its own terminal-tool set alongside `_TERMINAL_TRIAGE_TOOLS`
   (`worker.py:107-109`), and its own timeout (`worker.py:129-131`).
4. **Forbidden, explicitly:** multiple PRs per issue; multiple branches per
   issue; any worker writing to GitHub directly. Only the integrator holds the
   `gh_*` host tools, and it holds them for one branch and one PR.
5. **The bot-level slot accounting does not change.** A Team issue consumes one
   of the eight slots (`config.py:84`, `queue.py:283-289`); worker fan-out is
   inside the child and is not counted by `_inflight` (`queue.py:224-232`).

### Open points

Unanswered; each must close before this moves from Proposed.

1. **Is a Team worker spawnable inside the bot's RPC child?** Investigation
   answer: yes, but only by sending `/team …` as prompt text, which
   `rpc-mode.ts:2196` dispatches through `executeAcpBuiltinSlashCommand` into
   `enterTeamMode`; there is no `team`/`vibe`/`enter_mode` RPC frame in
   `rpc-types.ts`, and the `mode_enter` route exists only on the web-gateway
   (`server/web-gateway/agents.ts:1357`). Unsettled: an end-to-end run in a real
   RPC child, and whether the consumed-builtin path (no assistant text) trips the
   completion reminder in `worker.py:311-400`. Difficulty: **medium**.
2. **Session isolation under N workers.** Investigation answer: no collision.
   Workers write `<parent-stem>/<worker-id>.jsonl` (`vibe/runtime.ts:2608-2611`,
   resolver at `:1723-1733`), while `--continue` globs the session-dir root
   non-recursively (`session-listing.ts:973-982`, `session-storage.ts:1240-1249`)
   and worktree sibling dirs are empty for a custom `--session-dir`
   (`session-paths.ts:300-311`). Unsettled: nothing technical; confirm with one
   resumed Team run. Difficulty: **small**.
3. **Branch/PR invariant under a multi-worker Team.** A multi-worker Team with
   per-worker worktrees violates N branches, N PRs, and concurrent same-branch
   pushes (`host_tools.py:872-874`, `:1326-1347`), and it breaks single-valued
   per-issue state (`db.set_event_model`, `issue.pr_number`). What must change in
   `tasks.py` is the dispatch: a new task kind entering before `ensure_workspace`,
   plus the five `worker.py`/`persona.py` touch points in Decision 3. Unsettled:
   how the integrator's commit identity and the `bun run fix`/`bun check`/
   `bun run test` pre-publish gates (`host_tools.py:1258-1259`, `:1320-1324`)
   behave when several workers share one checkout. Difficulty: **large**.
4. **Worktree and install cost.** One install per agent launch today
   (`host_tools.py:330-373`, `worker.py:610`) — not one per issue. The one-Team-
   session shape keeps that at one; per-worker worktrees make it 1 + N and each
   extra install can silently fail (`host_tools.py:362-373`). Unsettled: whether
   any role needs a private worktree, which would force a cost decision.
   Difficulty: **small** (medium if per-worker worktrees are required).
5. **Per-worker model and thinking.** `vibe_spawn` accepts `model`/`thinking`
   with documented precedence (`tools/vibe.ts:58-63`, `vibe/runtime.ts:2540-2570`)
   and `vibe_configure`/`team.worker.configure` can change a live worker
   (`team/worker-service.ts:92`), but there is no RPC command for either — only a
   model-facing tool. Bot-side selection is still one random pick per launch
   (`config.py:364-384`, `worker.py:623-627`). Unsettled: whether the lead chooses
   per-worker models from a roster, or the bot must assign deterministically.
   Difficulty: **medium**.
6. **Concurrency accounting.** A Team issue takes one of eight slots and still
   serializes per issue; N workers are invisible to the pool. Unsettled: the
   capacity implication of N in-child workers per slot. Difficulty: **small**.

## Consequences

- **Forecloses reuse.** The current per-issue serialization
  (`queue.py:196-232`, `db.py:409-441`) cannot be reused unchanged as a
  multi-worker scheduler: it serializes *events per issue*, not *workers per
  issue*. A Team kind must add its own in-child concurrency story on top.
- **Cost stays where it is.** One install per issue-launch stays one install,
  and the pre-PR gates stay in `host_tools.py` — the Team shape does not move
  quality gates into workers.
- **The merit gate and the one-PR rule must not regress.** Any implementation
  that lets a worker call `gh_open_pr`, or lets two branches exist for one issue,
  is out of contract regardless of how it is implemented.
- **New surface is small and additive.** One task kind, one prompt builder
  branch, one terminal-tool set, one timeout. Nothing in the existing triage,
  comment, review, or release kinds changes.
- **Unbounded risk is in the child.** A lead that spawns more workers than the
  slot budget anticipates degrades provider rate limits and host memory without
  the bot noticing; that needs an operator-visible cap, not a queue change.

## Alternatives

- **(a) Do nothing; keep single-agent.** Cheapest and currently correct: one
  issue already maps cleanly onto one branch and one PR. It loses the parallelism
  a Team buys for large issues. Deferred, not rejected.
- **(b) N independent bot tasks per issue.** Rejected: N worktrees, N branches,
  N PRs (breaking `document/agents/workflow/robomp.md:79`), N installs, and N×
  the `bun run fix`/`bun check`/`bun run test` gates. It also breaks the
  single-valued `issue.pr_number` bookkeeping the comment and review flows read.
- **(c) Bend `run_task` to spawn sessions inline.** Rejected: `_inflight` and the
  `BEGIN IMMEDIATE` claim are keyed on `issue_key`, so a task that fans out would
  either deadlock against its own siblings or silently lose the serialization
  that keeps two events off one worktree.
- **(d) Team as a separate service.** Deferred: it removes the whole per-issue
  model from the bot, at the cost of a second deployment, a second credential
  path, and duplicating the host-tool gate stack. Note the cost if it is ever
  chosen: the bot's GitHub authority would have to move with it.

## Links

- [ADR-0128](0128-team-projects-modules-and-role-catalog.md) — Team projects, modules, and the role catalog.
- [ADR-0127](0127-vibe-roles-are-durable.md) — one worker owns one durable role.
- [ADR-0184](0184-team-complete-lifecycle-worker-controls-and-teacher.md) — Team lifecycle and worker controls.
- [robomp workflow](../agents/workflow/robomp.md) — one issue, one branch, one PR.
- [Vibe and Team mode](../../docs/vibe-mode.md) — worker tiers, leases, and mode entry.
- [worker driver](../../python/robomp/src/worker.py), [sandbox](../../python/robomp/src/sandbox.py), [queue](../../python/robomp/src/queue.py), [host tools](../../python/robomp/src/host_tools.py).
