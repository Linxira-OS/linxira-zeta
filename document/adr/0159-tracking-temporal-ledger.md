# 0159. Tracking is a temporal ledger: now, next, past; todo stays long-term

- **Status:** Accepted
- **Date:** 2026-12-18
- **Deciders:** Zeta owner, implementation by main agent
- **Links:** [Project tracking](../../docs/zeta-tracking.md), [tracking_update](../../docs/tools/tracking_update.md), [tracking tool](../../packages/coding-agent/src/tools/tracking.ts), [agent session](../../packages/coding-agent/src/session/agent-session.ts)

## Context

`todo` and project tracking currently overlap. `todo` is the session's
long-term execution checklist, while tracking is meant to tell people and
agents what is happening now, what comes next, and what already happened.
Tracking v2 copied todo phases into `status.json` (`sync_todo`) and nudged
only at todo-phase completion, so tracking looked like a second todo list and
went stale during the exact moments users watch: mid-run work and mid-run
requirement changes.

When a user inserts a new requirement or clarification while a turn is
running, the newest message can dominate the agent's attention and earlier
unfinished work can be forgotten or its branch left behind. A durable
temporal record plus a cache-neutral re-read at that boundary closes that
gap without turning the long-term todo list into a transcript.

## Decision

1. **Tracking owns the temporal window.** `status.json` adds optional `now`
   (current focus and active requirements) and `next` (immediate upcoming
   steps). The past remains the append-only action log written by
   `log_action` (plus decisions, plans, and compaction summaries). Existing
   `phase`, `progress`, `blockers`, `decisions`, `stage`, and `phases`
   fields remain readable for compatibility.
2. **Todo remains the long-term checklist.** `todo` stays the durable
   multi-step execution list. `sync_todo` remains available as a legacy
   derived mirror of todo phases, but prompts and docs stop treating it as
   the temporal ledger; temporal updates use `update_status` (`now`/`next`)
   and `log_action` (past).
3. **Mid-run amendments re-read tracking.** When `tracking.enabled` is on
   and `tracking_update` is active, a user-authored steering or follow-up
   message queued during a run emits one hidden, cache-neutral
   `tracking-continuity` reminder. It carries the current Now / Next /
   Recent Past snapshot and requires preserving unfinished earlier items
   while reconciling the new instruction. Steering reconciles at the next
   boundary; follow-up waits for the stop boundary where the follow-up is
   delivered.
4. **Surfaces show the same temporal model.** `/tracking status`, the
   gateway payload, and the read-only stats Tracking page expose `now`,
   `next`, and past actions. Prompt and copy changes distinguish the three
   temporal buckets from the long-term todo list.

## Consequences

- Additive `status.json` and tool-schema fields; old tracking files and
  readers stay valid.
- Tracking becomes useful mid-run and after user amendments without
  requiring raw user messages to be persisted into project files (which
  would risk secrets and project-doc noise).
- The continuity reminder runs only when tracking is enabled and
  `tracking_update` is active; tracking-off sessions keep their existing
  behavior.
- `sync_todo` remains for compatibility, so downstream readers of
  `stage`/`phases` do not break; the new documentation and prompts make its
  legacy role explicit.

## Alternatives

- **Extend todo with temporal fields** — rejected: it blurs the long-term
  checklist with the live narrative and keeps the same confusion.
- **Auto-append raw user messages to tracking** — rejected: project files
  would accumulate secrets, noise, and cross-session content that the model
  did not curate. The runtime instead injects a snapshot and asks the model
  to update curated fields.
- **Add a separate live store** — rejected: tracking already carries the
  project-local durability, locking, and readers needed; a second store
  would diverge from `/tracking` and the dashboard.

## Links

- [Project tracking](../../docs/zeta-tracking.md)
- [tracking_update](../../docs/tools/tracking_update.md)
- [tracking.md prompt](../../packages/coding-agent/src/prompts/tools/tracking.md)
- [tracking continuity prompt](../../packages/coding-agent/src/prompts/system/tracking-continuity.md)
- [Tracking tests](../../packages/coding-agent/test/tracking-sync-todo.test.ts)
