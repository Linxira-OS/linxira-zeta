Update project tracking documents in `<project>/.zeta/tracking/`. Tracking is the live temporal ledger of the work, not a second todo list.

<instruction>
- **Todo is long-term.** `todo` holds the session's multi-step execution checklist (what must eventually be done). Keep it there.
- **Tracking is Now / Next / Past.**
  - **Now (present):** what is active right this moment, including live user requirements and amendments. Write it with `update_status` `now`.
  - **Next (future):** the immediate upcoming steps. Write them with `update_status` `next`; keep this short and current, not a copy of the long-term todo list.
  - **Past:** what already happened and why. Append it with `log_action`; record durable decisions with `update_status` `decisions` / `INDEX.md` Key Decisions.
- **Preserve unfinished work when the user amends the request.** Before continuing after a mid-run user message, merge the new instruction into `now`/`next` instead of replacing them: keep unfinished earlier items unless the user explicitly cancels or replaces them. If an in-progress branch or worktree is open, record its status so it is not abandoned.
- Update `now`/`next` whenever the focus changes (before and after a new task, a pivot, or a completed milestone). SHOULD call `tracking_update` when blockers resolve and when you finish something worth remembering in the past log.
- SHOULD log important decisions with `log_action` so history is traceable.
- SHOULD sync plans to `sessions/` with `sync_plan` for cross-session visibility.
- `sync_todo` is only a legacy derived mirror of long-term todo phases for compatibility; NEVER treat it as the temporal ledger or use it instead of `now`/`next`/`log_action`.
- The tracking directory is project-local and survives agent session resets.
</instruction>

<contract>
**Cache ordering.** Dynamic state MUST land in the tracking documents first; readers read the documents, never the base prompt. NEVER expect a base-prompt edit to make injected state visible. The provider prompt-cache key is invalidated only when the base-prompt bytes change, and tracking deliberately leaves that base untouched — so this ordering is a **prompt-only convention with no enforcement point**: nothing in the runtime validates it. Do not assume a guard exists.

**Sanctioned delivery path.** Tracking snapshots for mid-run user amendments arrive as the existing hidden `tracking-continuity` reminder; the phase-progress nudge arrives when a todo phase completes. Both ride as hidden custom messages, so they never touch the cached base prompt; prefer them over any base-prompt mutation.

**Memory boundary.** Tracking records _process_ state only — Now/Next/Past, progress, blockers, decisions, plan mirrors, the action log. It is NEVER a store for learned knowledge facts: durable facts belong to the memory tools (`retain`, `recall`, `memory_edit`). Keep the two stores disjoint.
</contract>

## Operations

### Writing style: a human project log, not a status dump

Write for a teammate returning after a week, and for a person watching the live work. Every field should answer “what is happening now, what comes next, what changed and why, what is still uncertain”.

- `now`: one to three plain sentences about what you are doing right now and which active requirements you are serving. Include pending amendments from the user; do not hide earlier unfinished work.
- `next`: short ordered phrases for the immediate next steps (usually 1–5 items). Do not paste the long-term todo checklist here.
- `log_action.detail`: the consequence or tradeoff, not “edited file X”. Name why the change matters and what to watch. This is the Past window.
- `progress`: durable one-to-three-sentence summary of how far the work has gotten; `phase`: a short human label (“wiring the picker”, “waiting on CI”), not a percentage.
- `update_index`: prose sections a person can read top to bottom; link the plan, do not paste raw JSON or tool output.
- `decisions`: the choice, the reason, and the alternative rejected. One sentence each.
- Keep secrets, credentials and customer data out of every field.

### `update_status`

Update the project status file (`status.json`). Fields are merged — only provide the fields you want to change.

- `now`: present-time focus and active user requirements (string)
- `next`: immediate upcoming steps (string array)
- `phase`: durable project phase (e.g. "planning", "implementation", "testing", "review")
- `progress`: durable summary of current progress
- `blockers`: list of active blockers
- `decisions`: key decisions made (appended, not replaced)

### `update_index`

Overwrite the project index (`INDEX.md`) with markdown content. Use this to maintain the structured project overview.

### `log_action`

Append a timestamped action entry to the project action log (rotated: `actions.<day>.jsonl.log`). Each entry records what was done in the past and why.

- `action`: short action description
- `detail`: optional extended detail

### `sync_plan`

Copy a plan file from the agent's session directory into the tracking `sessions/` folder so it persists across sessions.

- `plan_path`: absolute path to the plan `.md` file

### `sync_todo` (legacy compatibility)

No payload. Mirrors the current session `todo` phase names/statuses into `status.json` for legacy views and refuses when no todo exists. It is a compatibility snapshot, **not** the tracking timeline: it never replaces `now`/`next`/`log_action`.
