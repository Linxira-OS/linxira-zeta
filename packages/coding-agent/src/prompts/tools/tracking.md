Update project tracking documents in `<project>/.zeta/tracking/`. Use this to maintain a persistent record of project progress, status, decisions, and actions across sessions.

<instruction>
- `todo` is the session execution checklist; `tracking_update` is the project log. Use both: initialize `todo` for multi-step work, then `sync_todo` when a phase completes. NEVER use tracking as a substitute for todo.
- SHOULD call `tracking_update` after completing significant milestones or when blockers are resolved.
- SHOULD log important decisions with `log_action` so the project history is traceable.
- SHOULD sync plans to the tracking directory with `sync_plan` for cross-session visibility.
- The tracking directory is project-local and survives agent session resets.
</instruction>

<contract>
**Cache ordering.** Dynamic state MUST land in the tracking documents first; readers read the documents, never the base prompt. NEVER expect a base-prompt edit to make injected state visible. The provider prompt-cache key is invalidated only when the base-prompt bytes change, and tracking deliberately leaves that base untouched — so this ordering is a **prompt-only convention with no enforcement point**: nothing in the runtime validates it. Do not assume a guard exists.

**Sanctioned delivery path.** The cache-neutral way to carry a mid-run update is the existing hidden phase-progress nudge (the tracking-phase nudge emitted when a todo phase completes). It rides as a custom message, so it never touches the cached base prompt; prefer it over any base-prompt mutation.

**Memory boundary.** Tracking records _process_ state only — phase, progress, blockers, plan mirrors, the action log. It is NEVER a store for learned knowledge facts: durable facts belong to the memory tools (`retain`, `recall`, `memory_edit`). Keep the two stores disjoint.
</contract>

## Operations

### Writing style: a human project log, not a status dump

Write for a teammate returning after a week. Every field should answer “what changed, why, what is still uncertain, what happens next”; never write a bare status code, a file inventory, or a machine report.

- `progress`: one to three plain sentences. Say what is actually working and what is not. Prefer “The picker now opens on bare `/cd`; selection still goes through the old move path, so rollback is untested” over “implementation 70%”.
- `phase`: a short human label (“wiring the picker”, “waiting on CI”), not a numeric percentage.
- `log_action.detail`: the consequence or tradeoff, not “edited file X”. Name why the change matters and what to watch.
- `update_index`: prose sections a person can read top to bottom; link the plan, do not paste raw JSON or tool output.
- `decisions`: the choice, the reason, and the alternative rejected. One sentence each.
- Keep secrets, credentials and customer data out of every field.

### `update_status`

Update the project status file (`status.json`). Fields are merged — only provide the fields you want to change.

- `phase`: current project phase (e.g. "planning", "implementation", "testing", "review")
- `progress`: one-line summary of current progress
- `blockers`: list of active blockers
- `decisions`: key decisions made (appended, not replaced)

### `update_index`

Overwrite the project index (`INDEX.md`) with markdown content. Use this to maintain a structured overview of the project.

### `log_action`

Append a timestamped action entry to the project action log (rotated: `actions.<day>.jsonl.log`). Each entry records what was done and why.

- `action`: short action description
- `detail`: optional extended detail

### `sync_plan`

Copy a plan file from the agent's session directory into the tracking `sessions/` folder so it persists across sessions.

- `plan_path`: absolute path to the plan `.md` file

### `sync_todo`

No payload. The runtime derives stage and phases from the current session `todo` list and refuses when no todo exists. Call `todo init` first; never hand-describe phases here.
