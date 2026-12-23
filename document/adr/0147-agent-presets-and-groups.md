# 0147. Agent presets, capability groups, and task-contract prompts

- **Status:** Accepted
- **Date:** 2026-12-15
- **Deciders:** Zeta owner
- **Links:** [0127](0127-vibe-roles-are-durable.md), [0128](0128-team-projects-modules-and-role-catalog.md), [0146](0146-agent-owned-todo.md), [Agents Hub](../../docs/agent-hub.md)

## Context

`/agents` currently manages individual agent definitions and overrides
(model, prewalk, advisor, enable/disable). Its sidebar groups agents only by
definition source (project/user/bundled); it has no user-created groups and no
mode-scoped defaults for Vibe or Team. In addition, role prompts must not use
"you are a designer/engineer" persona/identity claims: role labels are UI
metadata; the model should receive a capability contract.

The built-in task agents are researcher (scout), reviewer, security reviewer,
fast worker (sonic), and generic worker (task). They cover some coding work but
not the recurring non-coding work (requirements, design, architecture, QA,
documentation, data analysis) and do not give Vibe/Team separate default
groups.

## Decision

### 1. Preset identity and prompt contract

- Every preset has a stable internal slug and a user-visible localized display
  name. Built-in user-visible names are Chinese; internal prompts remain
  English.
- The system prompt is a **task contract**, not an identity performance:
  objective, inputs, allowed tools, deliverable, acceptance criteria,
  constraints, hand-off. It must not contain "you are a …" persona claims.
- Existing bundled agents keep their behavior but gain Chinese display names
  where exposed to users.
- Default reusable capability presets cover: researcher, code reviewer,
  security reviewer, fast worker, generic worker, product manager, designer,
  architect, engineer, QA/test engineer, technical writer, and data analyst.

### 2. Group model

Groups are many-to-many: one preset may belong to multiple groups. Group names
shown to users are Chinese; storage uses stable ids.

First-level groups:

1. **普通子代理** — ordinary default agents and main-created ordinary or
   long-lived presets.
2. **Vibe** — Vibe mode groups.
3. **Team** — Team mode groups.
4. **用户自定义** — user-created groups, attachable under ordinary, Vibe, or
   Team.

Vibe and Team each have second-level built-in groups:

- **默认** — mode-specific copies of the ordinary default presets, so each
  mode can tune tools/models/permissions independently.
- **增强团队** — opt-in capability presets (product manager, designer,
  architect, engineer, QA, writer, analyst). Enhanced groups are not all
  active at worker creation; the main agent enables/uses them only as needed.
- User-created second-level groups may be added under either mode.

The ordinary default group contains the five existing capability presets. The
main agent may create an ordinary or long-lived preset; these are not required
to have fixed identity prompts and are chosen only when the main agent needs
them. Main-created presets live in project/user definition scope.

### 3. Prompt and tool boundaries

- All presets declare their tools, model/effort inheritance, TODO ownership
  (see ADR-0146), and spawn policy explicitly.
- Default profiles inherit model/effort configuration; no hard-coded model
  selection unless a preset deliberately overrides it.
- Enhanced roles do not automatically receive documentation-write or
  media-tool permissions. Team role scope/write permissions remain governed by
  ADR-0128's catalog once implemented.
- A worker may not create persistent presets or groups.

### 4. User-facing UI

- `/agents` shows first-level and second-level groups, allows user group
  create/rename/delete and membership edits, and displays Chinese role labels.
- Vibe and Team selectors show only their enabled groups. The default group is
  active first; enhanced groups are opt-in.
- Team chat/contacts surfaces show Chinese role labels, statuses, and room
  names; internal stable ids are not shown as the primary label. The existing
  topology view is secondary to the chat/contacts surface.

### 5. Main-agent-assisted creation

A main agent (ordinary, Vibe, or Team) may draft a new preset or group from a
user request: Chinese display name, English task-contract prompt, tool/model/
TODO/spawn boundaries, and target groups. The host shows the draft for explicit
user confirmation before writing project/user configuration. Workers cannot
create persistent presets or groups. Team-created presets must respect the
current Team role/scope constraints.

## Consequences

- Reusable roles stop being free-form identities and become explicit
  capability contracts with predictable tool and permission boundaries.
- Vibe and Team can start with a small default set and opt into enhanced roles
  later, avoiding excessive worker creation.
- User-created groups are first-class while built-in groups remain immutable.
- Team role-catalog enforcement is still a later dependency for module-level
  write scopes.

## Implementation status (2026-12-24)

- **Role → ADR-0128 catalog ids.** A Team catalog role id is also a bundled preset
  slug, so `src/team/role-presets.ts` maps them by exact slug (`presetForTeamRole`).
  A Team worker spawned for a role that names a bundled preset runs that preset's
  task contract, tool allowlist, spawn list, TODO ownership, and
  `requires-host-grants` declarations instead of the generic `sonic`/`task` CLI
  tier. Plain-Vibe roles (no Team catalog) keep the CLI tier unchanged. Roles
  without a bundled preset (`registry`, `editor`, …) keep the CLI tier.
- **Catalog authority is unchanged.** The preset never widens a role's `write`
  flag or its project/module scopes; the lease guard still enforces the catalog,
  so a `write: false` role stays read-only even when its preset lists `edit`/
  `write`. `team_config role.list` shows `preset=<slug>` and the preset's
  declared `grants=…` so the lead can see the binding.
- **Host grants reach the worker only from the host.** Vibe/Team worker spawns
  now forward the parent session's explicit `hostGrants`; a preset's
  `requires-host-grants` is a declaration, never a grant. With no parent grant a
  `release-manager` worker gets no `release.*` capability and an
  `external-liaison` worker gets no `external.send`, so listen-only remains the
  default and prompt text cannot grant itself powers.
- `release-manager` and `external-liaison` keep the 2026-12-19 read-only /
  listen-only defaults; no publish, tag, push, or external-send tool is exposed
  by default.
- `coordinator` remains **not implemented, and not created as a ranked role**:
  per-group functional coordination is blocked on the ADR-0091/0112 TeamPlan
  user-confirmation flow, which does not exist in this tree. Recorded as a
  dependency, not as a shipped preset.

## Implementation status (2026-12-19)

- `/agents` detail actions now include **Groups**, editing comma-separated group memberships directly. Project/user preset files are rewritten in place; editing a bundled preset writes a project override under `.zeta/agents/<name>.md` (the bundled source stays immutable). Validation rejects empty/unknown group ids.
- Added enhanced presets `release-manager` (发布管理员) and `external-liaison` (对外联络员) with task-contract prompts, explicit tool/spawn/TODO defaults, and host-grant declarations. `release-manager` defaults to read-only checks and blocks `git push`/`git tag`/package publish/`gh release` unless the matching `release.push`/`release.tag`/`release.publish` Host grant is supplied. `external-liaison` is listen-only by default with no `channel_send`/`workspace_run`/`im_control` tools; external listen/send requires `external.listen`/`external.send` Host grants, and prompt text never grants capabilities.
- `coordinator` is deliberately not added as a preset/rank: per-group functional coordination remains dependent on the ADR-0091/0112 TeamPlan user-confirmation flow; until that flow is available there is no hidden manager role.
- Existing enhanced presets keep explicit task-contract prompts, tools, spawn lists, and `owns-todo: true`; default model/effort inheritance is unchanged unless a preset deliberately overrides it.

## Implementation status (2026-12-15)

- User groups persist in `agent-groups.json` under the user/project config
  directories; built-ins are immutable, and `/agents` supports create, rename,
  and delete for user groups.
- Presets/group drafts and confirmation are exposed through the main-only
  `manage_agent` tool (`docs/tools/manage-agent.md`); it writes nothing without
  interactive confirmation and workers cannot call it.
- Built-in groups, Chinese labels, mode-specific default copies, enhanced
  opt-in groups, task-contract prompts, and kebab/camel frontmatter parsing are
  implemented and covered by focused tests.
- `/agents` group membership display/filtering is implemented; membership
  editing multiple groups still uses the preset's `groups` frontmatter.

## Open points

1. Exact default tool/model/spawn values for product manager, designer, and
   other enhanced presets remain tunable in their prompt files; new presets ship
   explicit tool/spawn/TODO defaults and host-grant declarations. **All currently
   shipped presets declare explicit tools, spawns, and TODO ownership**, and
   model/effort inherits unless a preset pins a model, so this is a tuning
   surface rather than an open gap.
2. Copy/link semantics for Vibe/Team default presets after a built-in preset
   later changes (current mode-specific entries carry `copyOf` metadata).
3. Group membership editing directly in `/agents` — implemented 2026-12-19 via
   the **Groups** detail action and project-override rule for bundled presets.
4. Whether a stricter per-mode role catalog (ADR-0128) further restricts
   enhanced presets at Team entry points — **resolved 2026-12-24**: a catalog
   role id maps to the bundled preset of the same slug, and the catalog keeps
   write/scope authority; the preset cannot widen either.
5. Per-group functional `coordinator` remains **blocked on ADR-0091/0112**: it
   requires the TeamPlan plan-then-user-confirmation surface, which is not
   implemented in this tree. No hidden manager role and no ranked coordinator
   preset is created while that dependency is open.

## Alternatives

- Use one shared default group for ordinary/Vibe/Team: rejected; mode-specific
  copies allow independent tools, model, and permission tuning without
  surprising changes in another mode.
- Use persona prompts ("you are a senior ..."): rejected; role labels are UI
  metadata and prompts should state task contracts and capability boundaries.
- Enable every enhanced role at Vibe/Team start: rejected; it creates excessive
  workers and hides the default small-team baseline.
- Let workers create persistent groups/presets: rejected; persistent
  configuration belongs to the main agent/owner with explicit confirmation.
- Keep user groups as free-form labels only: rejected; groups need stable
  identity, Chinese display labels, and many-to-many membership.

## Links

- [Vibe mode](../../docs/vibe-mode.md)
- [Agents Hub](../../docs/agent-hub.md)
- [Task agents](../../packages/coding-agent/src/task/agents.ts)
- [Team role catalog ADR](0128-team-projects-modules-and-role-catalog.md)
