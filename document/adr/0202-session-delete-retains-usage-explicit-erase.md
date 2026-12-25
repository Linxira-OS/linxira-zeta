# 0202. Session delete keeps usage; full usage erase is explicit and step-up gated

- **Status:** Accepted (owner direction recorded 2026-12-25)
- **Date:** 2026-12-25
- **Deciders:** Zeta owner
- **Links:** [ADR-0196](0196-terminal-owns-session-selector-and-tsp-page-layer.md), [ADR-0200](0200-terminal-rail-agent-section.md), [ADR-0201](0201-remote-endpoint-device-auth.md), [session docs](../../docs/session.md), [serve web pages](../../docs/zeta-serve-web.md), [requirements ledger](../requirements-ledger.md)

## Context

Deleting a conversation used to erase both its transcript and its recorded
usage. The 2026-12-25 batch changed the storage default
(`packages/coding-agent/src/session/session-db-purge.ts`): a delete keeps the
`stats.db` `messages` rows and the per-session `session_rollup`, so historical
token totals do not shrink when old transcripts are removed. The explicit
`purgeUsage` option exists on `deleteSessionFiles` /
`deleteSessionWithArtifacts`, but no user-facing surface reached it: the hosted
Resume page was read-only and the TUI `/delete` had only the `yes` form.

The owner then required three things together:

- old-session suggestions (age, size, message count; large/old first) in the
  hosted Resume page, using the existing history/session APIs rather than a
  second store;
- a clear safe delete whose confirmation says “删除内容，保留历史用量”;
- a separate, explicit advanced full erase with confirmation, where a remote
  caller needs step-up, and no silent default;
- the feature must not use 压缩 / compact terminology (that is context
  compaction, not storage cleanup).

The remaining constraints are the existing ones: the embeddable Agents rail is
read-only ([ADR-0200](0200-terminal-rail-agent-section.md)), the Pages command
boundary already requires a verified write window for remote writes
(`packages/coding-agent/src/server/auth/two-factor-auth.ts`), and the Resume
read model is `history.list` over the gateway's existing session listing.

## Decision

1. **Delete content by default, keep usage.** The default delete — TUI
   `/delete yes`, hosted Resume “Delete content”, `session.delete` without
   `purgeUsage`, and `DELETE /api/sessions/:id` — removes the transcript, its
   artifacts, the pin/visibility metadata and the `history.db` prompt rows. The
   `stats.db` `messages` rows and the session rollup stay. Historical token
   totals must not change because a transcript was removed.
2. **Full erase is a separate explicit action.** `/delete --purge yes` (TUI),
   the Resume “Erase usage…” action, `session.delete` with `purgeUsage: true`,
   and `DELETE /api/sessions/:id?purgeUsage=1` erase those retained rows. Every
   surface confirms first; a bare `/delete --purge` deletes nothing and only
   prints the confirmation hint. The option is never implied by a default.
3. **Remote Pages callers need a fresh step-up.** The Pages host gates the
   `session.delete` + `purgeUsage` command with the ten-minute step-up check
   (`twoFactorStepUpDenial`), while ordinary remote writes keep the twelve-hour
   write window. A genuinely local caller is never challenged. The browser
   client already replays once after a `totp_required` challenge.
4. **Suggestions reuse the existing read model.** The Resume page derives its
   cleanup review from the `history.list` rows and the gateway's existing
   `SessionInfo.size` (surfaced as optional `sizeBytes`); it adds no store and
   no second listing. Only active personal rows at least seven days old that
   are 30+ days old, 8 MiB+, or 200+ messages are suggested; pinned, IM and
   archived rows are excluded and the list is ordered largest first, then
   oldest, then longest. The embeddable rail never renders the review.
5. **Terminology is delete/erase.** No cleanup copy, control, or command uses
   “压缩” / “compact”; that vocabulary stays with context compaction.

## Consequences

- A user can free disk space without rewriting their usage history, and can
  still choose a deliberate full erase when the conversation's usage facts
  should disappear too.
- Stats totals and per-project cost views remain stable across ordinary
  deletes; a purged session's usage drops out of every rollup as intended.
- The hosted Resume page is no longer strictly read-only, but deletion remains
  behind a confirmation and the rail stays read-only.
- A remote device that can write still cannot erase usage without presenting a
  fresh TOTP/recovery code; local operation is unchanged.
- The `history.list` contract gains an optional `sizeBytes`; older Hosts omit it
  and suggestions simply ignore size for ranking and thresholds.
- No migration is needed: existing `stats.db` rows stay valid, and a delete
  without `purgeUsage` behaves exactly like the batch that introduced
  retention.

## Alternatives

- **Erase usage with every delete (previous behavior).** Rejected: it silently
  rewrites historical totals and was the reason for the retention change.
- **Always keep usage, no full erase.** Rejected: the owner explicitly asked for
  an advanced full-erase path so a user can remove a conversation's usage
  facts.
- **A second cleanup store or background vacuum.** Rejected: the existing
  `history.list` rows plus the gateway's session listing are enough; a second
  store would drift from the session index.
- **Treat the ordinary twelve-hour write window as the “step-up”.** Rejected for
  the usage erase: a full erase is destructive and irreversible, so it uses the
  same fresh ten-minute window as device/token mutations.
- **Put the erase action on the read-only rail.** Rejected by ADR-0200; the rail
  only hands row identities to the embedding shell.

## Links

- [Session delete helper](../../packages/coding-agent/src/session/session-delete.ts)
- [Stats purge](../../packages/coding-agent/src/session/session-db-purge.ts)
- [Pages-host session ops](../../packages/coding-agent/src/server/pages-host/ops/session.ts)
- [Resume page](../../terminal/frontend/zeta-pages/ResumePage.tsx)
- [Resume gateway](../../terminal/frontend/zeta-pages/resumeGateway.ts)
- [Delete safety tests](../../packages/coding-agent/test/slash-commands/delete-safety.test.ts)
- [Purge order tests](../../packages/coding-agent/test/session/session-delete-purge-order.test.ts)
- [Step-up policy test](../../packages/coding-agent/test/server/pages-step-up-policy.test.ts)
- [Resume page tests](../../terminal/frontend/zeta-pages/tests/resumePage.test.tsx)
