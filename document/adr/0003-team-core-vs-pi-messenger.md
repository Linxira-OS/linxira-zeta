# 0003. Team core owns Team mode; `pi-messenger` owns only Crew and Mesh

- **Status:** Superseded
- **Date:** 2026-11-11
- **Deciders:** Zeta product owner
- **Superseded by:** [0158](0158-builtin-example-plugin-and-self-evolution.md) for the official-plugin/pi-messenger status
- **Links:** [Team surface today](../../docs/team-hub.md), [plugin system](../plugin-system.md), [ADR-0158](0158-builtin-example-plugin-and-self-evolution.md)

## Context

Zeta Team and the official `pi-messenger` plugin both deal with agents
collaborating in a workspace, and both use words such as "team" and "crew".
They are not the same product surface.

[docs/team-hub.md](../../docs/team-hub.md) records the core Team surface today:
the ownerless team root, base repositories and module-scoped worker worktrees,
`.zeta/team.json` schema v2 (projects, modules, role catalog, policy), the
`/team`, `/team hub`, and `/team spawn` commands, and the durable `team`/`mains`
rooms. The PM workspaces, engineer records, Team database, database-only rooms,
and `/lead` (alias `/pm`) commands that this ADR described were deleted with the
legacy PM/Leader/Secretary foundation (`b458aa2dd82`); ADR-0112 governs the
replacement model.

The plugin documentation page that recorded it has since been deleted along with
the plugin itself (ADR-0158). It recorded the plugin as: a shared chat room, task
claiming, file reservation, the `crew/` sub-agent set, `/editor`, `/messenger`,
and `/teamagent`. `/teamagent` registered the plugin's crew roles and read the
plugin's own store under `.zeta/messenger/team/`; it never read the Zeta Team
database. The plugin's README called its optional profiles/charter/memory layer
"Team", but that was a Crew context layer in the plugin store, not Zeta Team
mode.

The risk is a second Team model growing inside the optional plugin, or the core
depending on an optional plugin.

## Decision

- **Team core owns Team mode.** Its database schema, path model, rooms, PM and
  engineer records, and `/team` / `/team hub` / `/lead` (`/pm`) stay in
  `packages/coding-agent/`.
- **`pi-messenger` owns only Crew and Mesh.** Its crew roles, room/task/file
  reservation behavior, and private store under `.zeta/messenger/team/` stay in
  the plugin. It remains an official plugin that arrives installed and disabled.
- **The plugin never reads or writes the Zeta Team database.**
- **The core never imports or requires `pi-messenger`.** Disabling or removing
  the plugin leaves Team mode intact; `/teamagent` is explicitly not Team mode.
- Both sides may use public extension surfaces (`ctx.agents`, `ctx.messaging`)
  without that becoming a reverse dependency: the core does not reach into the
  plugin, and the plugin does not own core state.

## Consequences

- Two stores and two vocabularies remain; no migration merges them. Docs must say
  "crew" for the plugin and "Team" for the core.
- The plugin can ship on its own release leg without changing the Team schema.
- Team tests and plugin tests were kept split: `packages/coding-agent/test/team/`
  covered the core, `packages/coding-agent/test/plugin-pi-messenger.test.ts`
  covered the plugin. The plugin and its test were removed in ADR-0158; the Team
  tests remain.
- A future decision to share state requires a new ADR; it cannot be added as a
  convenience import.

## Alternatives

- **Move crew roles and the plugin store into core.** Rejected: it makes an
  optional capability part of the core and grows the Team schema without a Team
  product need.
- **Let `pi-messenger` read the Team database.** Rejected: it couples an optional
  plugin to a versioned core schema and creates a second writer.
- **Drop the plugin and keep only Team.** Rejected: the plugin is an optional
  Crew/Mesh surface and ships disabled for users who want it.

## Links

- [Team surface today](../../docs/team-hub.md)
- [Plugin system](../plugin-system.md)
- [Team tests](../../packages/coding-agent/test/team/)
- [ADR-0158](0158-builtin-example-plugin-and-self-evolution.md) — retires `pi-messenger`, including its doc page and test
- [0002](0002-four-data-store-boundaries.md) — separate stores, separate owners
