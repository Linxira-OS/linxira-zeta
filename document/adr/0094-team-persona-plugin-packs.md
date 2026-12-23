# 0094. Team personas may carry scoped plugin packs and new first-level roles

- **Status:** Accepted
- **Date:** 2026-11-22
- **Deciders:** Zeta owner (direction and 1.5.14 scope), implementation review
- **Links:** [Team Agent design](../team-agent-mode-design.md), [ADR-0026](0026-agent-authored-plugins.md), [ADR-0091](0091-team-agent-roles-and-coordinator.md), [plugin system](../plugin-system.md)

## Context

The owner requires that a Team main can create a new first-level role/identity,
and that an agent can carry its own plugin pack so it can add capabilities
without changing the Zeta tree. The current agent-authored plugin lifecycle
allows `plugin_manager` dev plugins only in an interactive main session:
print/RPC/headless/subagent sessions are refused, and promotion is a user
action. That is too narrow for Team personas, but removing the restriction
globally would let nested workers run arbitrary code.

The persona identity is data (ADR-0092); capability should be data too, not a
second hidden runtime.

## Decision

- A Team main may create a new first-level persona and its initial identity pack
  on the user's behalf. The role is registered in the Team database and stored
  as versioned data (`personas/<id>`), not injected as an anonymous prompt. The
  user can edit, disable or delete it; every change is audited.
- A persona may carry a scoped plugin pack (skills, tools, commands, pages)
  stored under its Team/persona data root. It is loaded only into that
  first-level persona session, content-addressed, and bounded by the same Host
  policy and approval path.
- The existing `plugin_manager` dev lifecycle is extended only for first-level
  Team personas. Nested workers stay refused. Dev packs may be scaffolded,
  validated and loaded; promotion/export remains a user CLI action.
- A pack cannot write repository source, grant itself credentials, promote itself,
  open external sends, or affect another persona/Team. A failed pack load leaves
  the previous tool set.
- A newly created role cannot silently acquire IM/external rights; those are
  separate explicit Host grants (ADR-0093).

## Consequences

This changes the agent-authored plugin boundary from "interactive main only" to
"interactive main and first-level Team persona", with the same approval/YOLO and
audit path. It needs a persona-scoped dev root, pack hash/revision, load/reload
isolation and clear UI for what capabilities a persona gained. Until accepted
and implemented, the current interactive-main-only rule remains in force.

## Implementation status (2026-12-24)

- Persona store, versioned identity packs, durable audit journal, and
  content-addressed snapshots (`<teamRoot>/.zeta/personas/`): `packages/coding-agent/src/team/personas.ts`.
- Lead-only `persona_manage` built-in tool and Team mode tool wiring:
  `packages/coding-agent/src/tools/persona-manage.ts`, `tools/registry.ts`, `tools/builtin-names.ts`.
- Role registration in the Team database: `create`/`update` register the
  persona's role in the v2 role catalog (`team/templates.ts`,
  `registerPersonaRole`), so `vibe_spawn`/`/team spawn` can address it. A new
  role is `ephemeral` + `write: false` (capability comes from the pack, never
  from write scope); a catalog-defined role keeps its own lifecycle/write/scopes;
  `delete` retires only the write-less ephemeral role the persona registered.
  A v1 Team has no catalog, so registration is a no-op there until `/team upgrade`.
- First-level persona binding (Team main → depth-1 Vibe/Team worker, frozen
  identity prompt, startup pack load) and nested-worker refusal:
  `sdk.ts`, `task/executor.ts`, `vibe/runtime.ts`, `session/agent-session.ts`;
  the persona-scoped dev root/policy/audit extends `extensibility/plugins/dev/` and `tools/plugin-manager.ts`.
- Focused coverage: `packages/coding-agent/test/team-persona-packs.test.ts`.

### Acceptance

| Decision item | Evidence |
| --- | --- |
| Team main creates a persona + identity pack; role registered in the Team database; versioned data, not anonymous prompt | "creates, edits, disables…" and "registers a spawnable… role" tests in `team-persona-packs.test.ts` |
| Pack stored under the persona data root, loaded only into that first-level persona session, content-addressed | "loads a content-addressed pack into that persona session only…"; `personaDevRoot`/`personaPacksRoot` |
| Dev lifecycle extended only for first-level personas; nested workers refused; promotion/export stays a user CLI action | "plugin_manager in a first-level persona session manages only its scoped pack…" (nested + unbound worker refused; `install`/`set_enabled` refused) |
| Pack cannot write repo source, grant credentials, self-promote, open external sends, or affect another persona/Team | "persona pack policy blocks repository writes, credentials, self-promotion, external sends, and cross-persona mutations" |
| A failed pack load leaves the previous tool set | "invalid or escaping packs are rejected without removing the previous live tool set" |
| New role cannot silently acquire IM/external rights | Host grants stay separate (ADR-0093): the registered role is `write: false` and carries no IM/external capability; personas get no `im_control` grant from creation |

## Alternatives

- **Let every subagent load plugins.** Rejected: nested workers would gain
  unbounded machine access and break isolation.
- **Require a Zeta source change for each new capability.** Rejected: it defeats
  the Team main's ability to create a role and let it evolve.
- **Install packs globally.** Rejected: one persona's experiment would alter
  every Team and every session.

## Links

- [Team Agent design](../team-agent-mode-design.md)
- [ADR-0026](0026-agent-authored-plugins.md)
- [plugin system](../plugin-system.md)
- [agent-authored plugins design](../agent-authored-plugins.md)
