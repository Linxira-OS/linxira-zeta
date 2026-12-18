# PiBot comparison and Zeta Code core adoption candidates

Read-only reference: [`pibotspace/PiBot`](https://github.com/pibotspace/PiBot)
(Apache-2.0). No PiBot code, Electron/React stack, or `pi` dependency is imported;
the candidates below borrow semantics only and stay on Zeta's one-Host,
Vibe/Team worker substrate.

## Evidence reviewed

- [`README.md`](https://github.com/pibotspace/PiBot/blob/main/README.md) and
  [`AGENTS.md`](https://github.com/pibotspace/PiBot/blob/main/AGENTS.md):
  local-first brain with L1–L5 layers, one policy engine, audit log, both
  languages/themes, and one Host serving desktop/mobile/CLI/ACP clients.
- User guide: [`02-bots-and-roles.md`](https://github.com/pibotspace/PiBot/blob/main/docs/guide/en/02-bots-and-roles.md),
  [`05-approvals-and-permissions.md`](https://github.com/pibotspace/PiBot/blob/main/docs/guide/en/05-approvals-and-permissions.md),
  [`06-groups.md`](https://github.com/pibotspace/PiBot/blob/main/docs/guide/en/06-groups.md):
  named role packs, coordinator plan confirmation, durable step state,
  pause/resume, automatic rounds/budgets, per-bot permission narrowing, approval
  reasons, combined/up-front cards, four memory scopes, and language packs.
- [`packages/policy/README.md`](https://github.com/pibotspace/PiBot/blob/main/packages/policy/README.md):
  a pure decision package with command/path facts, stable reason codes, grants
  scopes, and a 383-fixture review matrix; execution/audit/persistence stay
  outside the evaluator.
- [`packages/brain/src/integrations/system/language-packs.ts`](https://github.com/pibotspace/PiBot/blob/main/packages/brain/src/integrations/system/language-packs.ts)
  and [`packages/i18n/src/sections/language-packs.ts`](https://github.com/pibotspace/PiBot/blob/main/packages/i18n/src/sections/language-packs.ts):
  JSON language packs exported/imported under a 4 MB cap, coverage reporting,
  and locked approval/permission/key strings removed on load.
- Built-in role/group data: [`packages/teams/builtin`](https://github.com/pibotspace/PiBot/tree/main/packages/teams/builtin).

## Zeta Code core today

- Two-language catalogues (`packages/coding-agent/src/i18n/{messages,en,zh}.ts`
  plus `terminal/frontend/i18n/index.ts`), with live `/language <tag>` switching.
- Team/TUI and HTML surfaces: `active-team-workspace-panel.tsx`, Team Hub/TSS
  projection in `vibe/team-hub-data.ts`, member-targeted rooms in
  `vibe/team-rooms.ts`, and Team Home at `terminal/frontend/zeta-pages/TeamHomePage.tsx`.
- Vibe/Team workers and task subagents with roles/generations/lifecycles
  (`vibe/runtime.ts`, `task/executor.ts`, `task/types.ts`), discoverable agent
  definitions (`.zeta/agents/*.md`, `task/discovery.ts`), plans/goals/todo/tracking,
  approvals (`tools/approval.ts`, `tools/approval-cache.ts`), and memory.

## Adoption candidates (ordered by leverage)

| # | PiBot semantic | Zeta gap / why it matters | Proposed Zeta touchpoints | Risks / boundary |
|---|---|---|---|---|
| 1 | **Data-only role packs with permission tightening** | Zeta has `.zeta/agents/*.md` and Vibe role slugs, but no importable role/group pack with model/skills/permissions/memory metadata. | `task/discovery.ts`, `task/types.ts`, `vibe/runtime.ts`, `vibe/lifecycle.ts`, `config/settings-schema.ts`, Team Home contact chips (`TeamHomePage.tsx`) | Role packs are data, not a second runtime; profile permissions may only narrow the Host policy, never widen it; validate prompt/skill text and cap pack size. |
| 2 | **Coordinator execution plan + confirmation gate + durable steps + reusable plans** | Zeta has plan mode, goal mode and `tracking_update` Now/Next, but no group-level step DAG (owner, dependencies, deliverables, acceptance, retries) confirmed before execution and replayed after restart. | `task/structured-subagent.ts`, `task/steps.ts`, `plan-mode/*`, `goals/*`, `vibe/team-rooms.ts`, Team TUI/Hub and `TeamHomePage.tsx` | Keep main as peer coordinator (ADR-0112), never a hidden agent; confirmation must precede dispatch; persist step state transactionally and idempotently; avoid duplicating `todo`/`tracking` as truth stores. |
| 3 | **Policy facts + explainable approvals + scoped grants / combined cards** | Zeta has approval tiers, cache and dialog, but lacks one fact/explanation model with stable reason codes, "why am I asked", combined one-step consent, and CLI/TUI/HTML parity for grants. | `tools/approval.ts`, `tools/approval-cache.ts`, `tools/bash-approval-policy.ts`, `tools/search-approval-targets.ts`, `ui/overlays/panels/approval-dialog.tsx`, `session/acp-permission-gate.ts` | Pure evaluator vs execution boundary; conservative on unknown/dynamic shell facts; redact commands/secrets; a subagent/worker can never acquire broader grants than its parent. |
| 4 | **Language packs export/import with locked security keys** | Zeta ships `en`/`zh` only and has no user-importable pack, coverage report, or security-string lock. | `i18n/{messages,en,zh}.ts`, `config/settings-schema.ts`, `config/settings-zh.ts`, `slash-commands/` language command, `terminal/frontend/i18n/index.ts` | Keep approval/permission/key wording immutable; reject stale key shapes like PiBot's confirm-invalid count; restrict pack size, validate locale tag, atomic write, no trust of translated HTML/protocol enums. |
| 5 | **Group auto-continuation, pause/resume, round & budget limits** | Team rooms deliver messages, but there is no bounded automatic round loop, pause-after-current-turn, cost/request budget, or per-step retry loop. | `vibe/team-rooms.ts` (`appendAndDeliver`, delivery coordinator), `vibe/runtime.ts`, `tools/details/vibe.ts`, `config/settings-schema.ts`, Team Home/TUI status | Must be program state (not model inference), default bounded rounds and budgets, idempotent delivery, and explicit resume naming changed files/cut-off commands; no silent wake loops or cost runaway. |
| 6 | **Scoped memory (user/bot/group/project) with explicit promotion** | Zeta has mnemonpi/tracking but lacks the clear four-scope model and plain-language "will remember / where" confirmation cards. | `memories/*`, `config/settings-schema.ts`, `session/` context injection, Team/TUI/HTML memory panels | Keep process state in tracking, learned facts in memory; no secrets/progress in project files; require confirmation for project/AGENTS.md writes; avoid duplicate memory stores. |
| 7 | **Approval/working receipt and activity log** | Zeta records tool approvals and stats, but a user-readable per-run receipt of approvals, commands, files and memories used is not a first-class surface. | `session/tool-approval-records.ts`, `tools/approval.ts`, `modes/rpc` usage frames, `TeamHomePage.tsx` right status, export/HTML surfaces | Keep logs local and redacted, bounded retention, and distinguish internal events from user-visible receipts; no telemetry. |

## Explicit non-adoption

- Do not copy PiBot's Electron/React desktop stack, relay, or `pi` kernel
  dependency; Zeta's Host plus TUI/TSP/Pages clients remain the client boundary.
- Do not import PiBot's TypeSafe/jev external judgment calls or phone/relay
  transport as defaults; any remote judge or outbound path needs an explicit
  Zeta policy/approval gate.
- Do not treat PiBot's `.pibot` roles/groups as executable auto-dispatchers
  until an accepted Zeta ADR defines the pack format and cutover.
