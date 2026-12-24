# Vibe mode

Vibe mode turns the top-level interactive session into a **director** for persistent background worker sessions instead of letting it edit or execute commands itself. The director's active tools are reduced to `read`, optional parent-owned `todo`, and six worker-control tools. Workers do the searching, editing, running, and building; the director verifies their claims by reading touched files. The parent owns the main todo list; workers normally omit `todo`, except when their own prewalk handoff requires it.

## Status

| Mode | Status | Behavior |
| ---- | ------ | -------- |
| Coding `/vibe` | **OFFICIAL/IMPLEMENTED** | Hard Director. The active toolset is reduced to `read`, optional parent-owned `todo`, and `vibe_spawn/send/goal/wait/kill/list`; `task`, `edit`, `write`, `bash`, `grep`, and `glob` are removed while the mode is on. |
| Team mode | **OFFICIAL/PARTIAL** (ADR 0038) | `/team [on|off]` reuses Vibe worker tools, stable module roles and session-scoped tracking, with durable Team/mains rooms, a TUI Hub and a headless text projection. Entry-time tracking skeleton and canonical architecture summary/revision/hash enforcement remain incomplete. The Work Studio Team page is retired ([ADR-0100](../document/adr/0100-terminal-product-line-work-studio-retirement.md)). |

The canonical repository status table is
[Product status](../rep-docs/product.md#product-status).

Vibe is an execution/orchestration feature, not a Team role or an organization
layer. Model routing for the bundled `sonic`/`task` workers follows
`task.agentModelOverrides.*` and `modelRoles` (see
[Settings](./settings.md)); the worker tool surface is described in
[`task`](./tools/task.md).

## Team mode

`/team` (or `/team on`) enters Team mode; `/team off` exits it. `/team hub` opens the
Team Hub; its headless projection prints the durable attach key. `/team attach <key>`
re-adopts that Team from another session in the same process: the stored owner scope is
rebound to the current session, workers keep running, the room membership's owner binding
moves over, and unread Team-room events are replayed. It refuses while another live owner
holds the Team unless `--takeover` is passed. Team mode reuses the Vibe worker runtime
with a main + direct-worker structure rather than a flat director; there is no PM/Leader
reporting line or rank
([ADR-0112](../document/adr/0112-peer-main-sessions-no-pm-leader.md)):

- `vibe_spawn` requires a catalog `role` id from the Team's `.zeta/team.json` schema v2 (or a
  durable first-use role in plain Vibe outside a Team root), separate from the assignment text;
  ids default to `<role>-<generation>`. Call `vibe_list` first: an existing role is continued
  with `vibe_send`, never respawned. Unknown or retired catalog roles fail with the available
  role list; `newGeneration: true` only replaces an idle or dead role. A v1 Team remains readable
  but cannot spawn new workers until `/team upgrade` / `team_config team.upgrade`.
- `lifecycle: "resident" | "ephemeral"` controls retention. Residents use the task executor's
  idle TTL to park and revive when their owner sends another assignment. Ephemeral workers
  terminate after a successful final turn and any already queued directives, or at a persisted
  30-minute lifetime bound. Their transcript and final output remain; worker-local scratch is removed.
- Project tracking is forced on for the Team session scope with a runtime override
  (`tracking.enabled`), so `tracking_update` is in the toolset; exiting restores the prior
  override instead of writing the global setting.
- The Team directive is injected as a hidden `team-mode-context` custom message (never
  persisted), and the `adr` skill body is loaded once per Team scope when it is installed.
- The main-owns-canonical-summary / `INDEX.md` rule and "workers write module notes only" are
  **prompt-only**: worker `local://` writes are constrained to
  `local/agents/<worker-id>/`, but there is no canonical-summary entry kind, revision, or hash
  enforcement yet. The **PARTIAL** status above covers those missing pieces.

The source main and its Vibe workers are peers in durable rooms; no reporting
line or rank exists.

### Team Hub and headless projection

While Team mode is active, `/team hub` opens a persistent split view of its
Team/mains rooms and direct Vibe workers. Host-supplied worker rows carry module
role, generation, lifecycle, tier, real registry status/activity and creation
time. Room history stays visible while selecting a worker. Enter observes an
available worker and returning restores the same Hub selection and filter;
ordinary `/resume` running-agent picker state remains independent.

The retired Work Studio Team route (`#!team`) read that same active room/runtime
model; it is not built or shipped
([ADR-0100](../document/adr/0100-terminal-product-line-work-studio-retirement.md)). See
[Team Hub and Team surfaces](./team-hub.md) for the current TUI/headless
invocation and smoke steps.

Room notifications posted while a Team worker is still starting stay pending in
the durable room log. Once that exact source-owned child attaches, its lifecycle
start retries the same round without another post or navigation. Ordinary Vibe
does not initialize Team rooms.

Autonomous worker wake results retain the spawner transcript captured at startup
or cold revival, even after the main agent resumes a different conversation. A
declared source that cannot be resolved fails rather than delivering into the
currently viewed conversation. Plan, Goal and Vibe entry reject an active Team
session before changing mode.


## Enabling and disabling

Toggle it with the `/vibe` slash command:

```text
/vibe                 # enter vibe mode
/vibe fix the flaky test in packages/tui    # enter and submit a first directive
/vibe                 # run again to exit
```

- Entering activates a parent-session worker scope, installs the vibe tools, reduces the active toolset to `read`, optional parent-owned `todo`, and the vibe tools, and injects the director instructions.
- An inline prompt (`/vibe <prompt>`) enters the mode and submits that prompt as the first directive.
- Exiting records terminal intent for the scope and its recursive task descendants before cancelling turns and releasing sessions, then restores the prior toolset. Intent-write failures retain sessions for retry and report an error instead of claiming successful termination.
- Vibe mode is mutually exclusive with both active **and paused** plan/goal modes, and with Team mode; exit those modes first.
- Starting, deleting, forking, moving (including `/wt`), or handing off the session is rejected while vibe mode is active. Reset-style `/loop` actions are also blocked.
- The status line shows a `Vibe` indicator while the mode is on; its token-rate display aggregates generating workers even while the director is idle.

`/vibe` is an interactive-TUI command. The mode and worker lifecycle events are persisted with the parent session. Resuming a session whose current mode is `vibe` rehydrates completed workers as idle/parked sessions with their child transcripts; a turn interrupted by process restart is not resumed automatically. Explicitly killed or mode-exit workers stay terminal.

Switching to a saved session (`/resume`) navigates; it does not suspend the source scope. Running worker turns and queued directives keep going, and their lifecycle entries and turn results are written to the source transcript (ADR 0039). Team tools are detached without killing workers. Returning to that parent reattaches its live workers and shows completions that settled while it was away; a process restart still rehydrates only completed workers, because in-flight turns are process-local. Deliberately exiting `/vibe` or `/team` remains a terminal action and kills the scope.

## The two worker tiers

Every worker is a real, keep-alive task-executor subagent with the normal coding tool surface and its own persisted child transcript. Choose a tier when spawning:

| Tier   | Bundled agent | Default role | Use for                                             |
| ------ | ------------- | ------------ | --------------------------------------------------- |
| `fast` | `sonic`       | `@smol`      | Mechanical execution, drafts, high-volume work      |
| `good` | `task`        | `@task`      | Design, judgment calls, and reviewing `fast` output |

The tier always selects the bundled `sonic` or `task` definition, not a same-named discovered custom agent. Model resolution otherwise matches task-agent routing: `task.agentModelOverrides.sonic` / `.task` wins over the bundled agent model, and role aliases resolve through `modelRoles`, with the parent active/default model as fallback.

Thinking effort defaults: DeepSeek workers using the `task` agent's `auto`
selector resolve to that model's highest supported effort (`max` when the
model offers it) instead of the provisional `auto` medium tier. Explicit
per-spawn `effort`, per-call `:level`, or an agent-definition level still wins.
A Vibe worker cannot change its own effort through `agent://<id>/effort` (the
self-control path is unsupported from a Vibe worker); the director controls
worker effort via spawn/model configuration.

## Worker-control tools

| Tool         | Input and behavior                                                                                                                                                                                   |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vibe_spawn` | `{ cli: "fast" | "good", role, prompt, newGeneration?, lifecycle?, persona?, name?, cwd?, model?, thinking?, outputSchema?, schemaMode?, handoffTo? }`. `role` is a catalog role id (1-32 characters), never an assignment; call `vibe_list` and reuse an existing role with `vibe_send`. Unknown/retired catalog roles fail with the available role list; a v1 Team cannot spawn until upgraded. `newGeneration: true` only replaces an idle/dead role. `lifecycle` defaults to the catalog role lifecycle / `policy.defaultLifecycle`; `maxResidents` is a hard cap. `persona` selects `.zeta/personas/<id>.json` (defaults to the role id). `prompt` is this turn's assignment. `cwd` optionally runs the worker in its own worktree/checkout; workers in the same checkout may run and write concurrently (optimistic shared tree: concurrent same-file edits can overwrite), so give writers distinct worktrees when they need separate checkouts. Omitted names become `<role>-<generation>`; explicit names are sanitized and collision-suffixed. `outputSchema` requests a structured verdict for the first turn; `schemaMode` defaults to `permissive` (`strict` fails invalid outputs). Optional `handoffTo` names a live direct verifier worker session; the settled first-turn result is delivered there directly. `model`/`thinking` are lead-only overrides; precedence is explicit args > previous generation > persona > role > effective `modelAgents` target > bundled CLI default. Persona/role thinking is applied and model/thinking persist across rehydrate. |
| `vibe_configure` | `{ session, model?, thinking? }`. Lead-only: switch model and/or thinking on an existing direct first-level worker; updates the live child session when possible and persists for rehydrate/next turn. Other owners, nested agents and dead workers are refused. |
| `vibe_send`  | `{ session?, sessions?, message, outputSchema?, schemaMode?, handoffTo? }`. Target one worker with `session` or many with `sessions` (`string[]`, never both; at least one is required). Steers a streaming turn at its next step; if a turn exists but cannot be steered, queues an automatic next turn; if idle/parked, starts the next turn immediately. A `sessions` batch delivers the same `message` to every named worker concurrently over that same per-target path, settles each target independently, and returns `sendBatch: { delivered: [{ id, mode, jobId? }], failed: [{ id, error }] }` with a headline like `Sent to 2/3 workers: 1 steered, 1 queued, 1 failed` plus one row per target. `outputSchema`/`schemaMode`/`handoffTo` are single-target only: they bind one turn to one verdict/verifier, so a batch rejects them. They also apply only when starting a new turn; a mid-turn send cannot change the active turn's contract. |
| `vibe_broadcast` | `{ message, sessions? }`. Sends one message to every live direct worker (parity with `write agent://all`), or to the named `sessions` subset. A subset is a deliberate recipient list: only those workers receive it, an unknown id fails individually in the receipt, and the Team room-only fallback never applies. With `sessions` omitted, a Team scope where no live direct worker accepts the broadcast records one room-only fallback event in the Team room. |
| `vibe_goal`  | `{ session, op: "set" \| "get" \| "clear", objective?, token_budget? }`. Assigns, inspects, or clears a persistent goal on one direct worker. The worker enters goal mode in its own session; the goal is journaled in its child transcript and restored on idle park/revive. Nested and foreign workers reject. |
| `vibe_wait`  | `{ sessions?, timeout? }`. Waits for the first watched turn to settle (all in-flight workers when omitted), default 30 seconds. It acknowledges settled jobs so their result is not delivered twice. |
| `vibe_kill`  | `{ session?, sessions? }`. Target one worker with `session` or many with `sessions` (never both). Cancels an in-flight turn, clears queued messages, releases the worker, and retains any initialized transcript at `history://<id>`. A `sessions` batch runs that same per-target teardown for each id concurrently (each keeps its tombstone, turn cancellation and teardown), settles independently, and returns `killBatch: { killed: [{ id, cancelledTurn }], failed: [{ id, error }] }` with a headline like `Killed 2/3 sessions` plus one row per target; a target that fails keeps its state while the others still terminate. |
| `vibe_list`  | `{}`. Lists sessions in spawn order with tier, state, turn/queue counts, catalog role/lifecycle/generation, project/module/lease, last summary, violations, resolved model, and recent activity.                                                                                        |

Role governance is enforced by `vibe_spawn`: a role maps to at most one live worker in the
owner scope, unknown or retired catalog roles list the available roles, and a role without a
project/module scope cannot spawn. Assignments belong in `prompt`; naming a role after a task
(`docs-fix`, `registry-audit`) defeats reuse and is rejected by the prompt contract.

## Team catalog, projects, modules, and write leases

The Team marker `.zeta/team.json` schema v2 declares projects (`kind: "git" | "dir" | "docs"`
with module path globs), the role catalog (`purpose`, `lifecycle`, `scopes`, `write`) and policy
(`defaultLifecycle`, `maxResidents`, `allowCrossProjectRead`, `requireModuleScope`). The lead
manages it with the lead-only `team_config` tool or the equivalent commands:

```text
/team project list
/team project put {"id":"zeta","name":"zeta","kind":"git","root":"repos/zeta","modules":[{"id":"cli","paths":["packages/coding-agent/**"]}]}
/team role list
/team role put {"id":"registry","purpose":"registry metadata","lifecycle":"resident","scopes":[{"projectId":"zeta","modules":["cli"]}],"write":true}
/team upgrade
/team status
```

`team_config` operations are `project.put`, `project.list`, `role.put`, `role.list`, and
`team.upgrade`; every write validates the whole v2 marker and replaces `team.json` atomically
(temp file + rename). `team.upgrade` is idempotent: it creates one `git` project per
`repos/<repo>` and seeds roles from live/parked workers; unresolvable workers become the
`legacy` role with no scope. Role retirement (`role.put` with `retired: true`) is a tombstone,
never a delete, so history and transcripts stay addressable.

Projects: `git` keeps the `<team>/worktrees/<project>/<role>/<home|task>` layout; `dir`/`docs`
copy-on-write a workspace copy there without requiring Git (unless `inPlace: true`).

Write leases are durable (`<team>/.zeta/team/leases/`) per project/module pair with owner,
pid, host, heartbeat, and stale reclaim. File tools hard-deny writes outside the role's module
globs; shell writes cannot be perfectly blocked, so the runtime snapshots the worker workspace
each turn, reports out-of-scope changed paths, and reverts them when isolated (`inPlace`
workspaces only report). Read access follows `policy.allowCrossProjectRead`.

Vibe workers share a checkout with optimistic concurrency (no whole-run checkout writer
lease, ADR-0171): two workers in the same checkout run turns concurrently, and concurrent
same-file edits can overwrite. Team safety stays separate: a Team base repository is refused
for write launches and turns, one live session owns each Team worktree, and the project/module
lease allows one writer per module—workers in distinct modules or worktrees run in parallel,
while a second writer for a held module fails its turn with the lease conflict instead of
waiting or writing alongside the holder. Short git mutations still wait on `withRepoLock`
(PI_REPO_LOCK_TIMEOUT_MS, default 120s).

## Team identity layers (ADR-0092)

Team prompt identity is composed from five explicit layers, in order: global user instructions
(`<agentDir>/AGENTS.md`), repository `AGENTS.md` in the worker checkout, the Team profile
(`.zeta/team-profile.md`, optional `appliesTo`/`roles`/`persona` frontmatter), the persona role
pack (`.zeta/personas/<id>.json`), and the assignment/session scope. Main and workers only
receive the layers scoped to them: a worker never gets the main persona or the Team root's
`AGENTS.md`, and the main never gets a worker's persona. The Team root deliberately keeps no
`AGENTS.md`. Prompt assembly records applied layer ids/content revisions in session metadata
and in `<team>/.zeta/team/identity/history.jsonl` with content-addressed snapshots so an audit
can replay the exact prompt an old session saw; sessions without identity metadata remain
readable.

Spawn and send return immediately. Each worker-turn result self-delivers into the director conversation through the async job manager as a compact envelope: activity counts, a preview-capped response, and output/transcript artifact references (`agent://<id>` / `history://<id>`). The per-tool trace stays on the live worker screen and in `history://<id>` instead of being replayed into context every turn. Running `fast` and `good` workers on independent workstreams concurrently is the normal shape, including multiple workers sharing one checkout unless a Team module lease covers the same module.

A turn with `outputSchema` uses the task structured-output contract: the hidden `yield` tool validates the payload, strict mode fails an invalid verdict (`schema_violation`) while permissive mode delivers it with the warning, and the settled result includes `<structured status="…" source="caller" mode="…" payload="agent://<id>" fields="agent://<id>/<field>" />` when the output artifact is published. The sidecar is the existing `<id>.json` under the parent artifacts directory; `agent://<id>/<field>` reads it. Invalid caller schemas are rejected before the worker or turn starts. Without `outputSchema`, the turn keeps the plain prose contract and emits no `<structured>` element.

A turn started with `handoffTo` delivers its compact `<vibe-turn>` result directly to that explicitly named direct verifier worker in the same owner scope: the verifier receives the envelope as steering, a queued next message, or a new turn through the existing `vibe_send` path, and its result returns to the director normally. This is a one-shot route with no automatic chain; the runtime does not add a `handoffTo` to the verifier turn, and unknown, self, dead, or terminating targets are rejected before dispatch. A source turn result records `<handoff to="…" mode="turn|steered|queued" job="…" />`; if delivery fails at settlement the source job fails with `<handoff ... mode="failed" error="…" />` while preserving its structured metadata. Failed source turns still self-deliver to the director for recovery. Team room `@mention` targeting and task `dependsOn` prerequisite routing remain unchanged; this path uses Vibe session addressing and writes no room or tracking store.

Several messages queued while one worker turn cannot be steered are joined into one automatic next-turn directive. `vibe_list` omits explicitly killed workers from its live wall and reports their ids separately; `vibe_wait` can still watch an explicitly named settled worker.

## Scope and failure behavior

Worker ids are scoped to the owning agent and parent session; a worker from another scope is reported as unknown and cannot be controlled. A goal can only be assigned to a direct worker of the calling parent; nested and foreign workers reject. Goal control also requires the worker session to be homed on the local agent thread. A worker homed on a subagent worker thread (when concurrency crosses `task.workerThreads`) returns an explicit error; use `vibe_send` to ask it to enter Goal mode itself, or keep that worker local-homed. Spawning requires the session async job manager. Spawn failures terminate the partial worker; failed lifecycle persistence can retain a dead record for mode-exit recovery. Turn failures self-deliver as failed job results, while a recoverable keep-alive worker returns to `idle` for another `vibe_send`. At turn settlement, a worker whose child session is no longer idle/parked in the same owner scope becomes `dead`. Sends reject stale or mismatched child-session identities rather than controlling another session.

## Workflow

1. Split the request into independent workstreams — one persistent worker per workstream so each accumulates useful conversation context.
2. Call `vibe_spawn` with a self-contained brief: files, constraints, and observable acceptance criteria. Workers start blank and never see the director's conversation.
3. Keep directing other workers while turns are in flight. Use `vibe_wait` only when blocked; a timed-out wait can be reissued.
4. Use `vibe_send` naturally for corrections and next steps. A mid-turn send steers when possible; otherwise it becomes the worker's next turn automatically. To deliver one message to several workers at once, pass `sessions` instead of `session`: the same body goes to each target concurrently and the receipt reports one outcome per target.
5. When a result arrives, `read` touched files and inspect full output when the preview is insufficient. Reconcile verified work through the optional parent `todo`.
6. Route by difficulty: draft with `fast`, escalate to `good` when mechanical execution stalls or judgment is required.
7. Use `vibe_kill` for a finished/stuck worker, or `sessions` to terminate several at once. Exiting the mode kills the entire remaining scope.

The director remains responsible for the final outcome: worker completion means the turn settled, not that its claims are correct.
