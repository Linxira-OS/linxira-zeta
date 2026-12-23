# persona_manage

`persona_manage create` accepts optional `model` and `thinking` identity fields
(validated; applied to first-level workers that bind the persona and persisted
for rehydrate), plus `template: "teacher"` to create the bundled read-only
resident knowledge-specialist persona (`role: "teacher"`). Summary/list output
includes model/thinking so callers can verify what was stored. See
[Team Hub](../../docs/team-hub.md#creating-workers-modelthinking-controls-and-teacher-adr-0184)
for the full spawn/configure/teacher flow.

> Create, edit, enable/disable, or delete first-level Team personas and their versioned identity packs (ADR-0094).

## Source

- Entry: `packages/coding-agent/src/tools/persona-manage.ts`
- Model-facing prompt: `packages/coding-agent/src/prompts/tools/persona-manage.md`
- Store / audit / pack runtime: `packages/coding-agent/src/team/personas.ts`

## Registration / Visibility

- Built-in name `persona_manage`; registered in `BUILTIN_TOOLS` and the default `full` tool profile.
- **Team main only.** `resolveBuiltinToolPlan` excludes it at `taskDepth > 0` or when the session carries a `teamPersona` binding, and the tool itself re-checks. Nested workers and persona sessions never create/edit personas.
- Requires a Team root (`.zeta/team.json`) above the session cwd, resolved through `resolveTeamLocation`. Without a Team marker the tool returns a clear error.
- Approval tier is dynamic: `list`, `get`, and `audit` are `read`; `create`, `update`, `enable`, `disable`, and `delete` are `write` and use the Host's normal approval gate.

## Inputs

| Field | Type | Required | Description |
| --- | --- | ---: | --- |
| `action` | `"list" \| "get" \| "create" \| "update" \| "enable" \| "disable" \| "delete" \| "audit"` | Yes | Persona or audit operation. |
| `id` | `string` | Mutations / get | Persona id slug (`[a-z][a-z0-9-]{0,31}`); `create` also uses it as the default role. |
| `role` | `string` | No | Role-catalog slug the persona links to (defaults to `id`). `create`/`update` register that role in the Team catalog (see below). |
| `name` | `string` | No | Display name (one line). |
| `description` | `string` | No | One-line responsibility summary. |
| `instructions` | `string` | `create` | Initial identity-pack text, stored as versioned data (not anonymous prompt injection). |
| `skills` | `string[]` | No | Skill names available to the persona. |
| `model` | `string \| null` | No | Optional model selector; `null` clears on update. |
| `thinking` | `string \| null` | No | Optional thinking level; `null` clears on update. |
| `memoryScope` | `"team" \| "global-taste"` | No | Memory scope; defaults to `team`. |
| `workingFolder` | `string \| null` | No | Team-relative working folder (no absolute paths or `..`); `null` clears. |
| `responsibility` | `string \| null` | No | Long-lived responsibility note; `null` clears. |
| `limit` | `number` | No | `audit`: recent record count (default 50, capped at 500). |

## Outputs

- `content[0].text`: human-readable summary.
- `details`: `{ action, persona?, personas?, audit? }`; each persona summary includes `id`, `role`, `name`, `enabled`, `revision`, `identityRevision`, `identityHash`, and active `pack` metadata (`name`, `hash`, `revision`, `loadedAt`).

## Catalog role registration

Creating a persona registers its role in the Team catalog (`.zeta/team.json`
schema v2) so `vibe_spawn` and `/team spawn <role>` can address it — an
unregistered role id fails `assertTeamCatalogRoleSpawnable` with the available
role list, which would make the persona unspawnable.

- A newly registered role is `lifecycle: "ephemeral"` and `write: false`, with
  the same read scopes the catalog's `requireModuleScope` policy allows. A
  persona carries capability through its scoped plugin pack; creating one never
  grants repository write scope.
- A role the catalog already defines keeps its own `lifecycle`, `write` and
  `scopes`; `create`/`update` only refresh its `purpose` text. Deleting the
  persona does not revoke a Team-defined role.
- Deleting a persona retires the write-less ephemeral role it registered, as a
  tombstone with a reason, so historical workers stay addressable and the id
  cannot be spawned by name again.
- On a schema v1 Team there is no role catalog: the persona is still stored and
  audited, but nothing spawns it until `/team upgrade`.

## Data layout and audit

```text
<teamRoot>/.zeta/personas/<id>.json
<teamRoot>/.zeta/personas/audit.jsonl
```

The persona JSON is versioned data: `revision` increments on every mutation,
`identity.revision`/`identity.hash` track the identity pack (sha256), and
`pack` records the active content-addressed plugin snapshot. Every create,
update, enable, disable, and delete appends a durable record with persona id,
revision, identity hash, actor, timestamp, and (when present) pack name/hash/revision.

Deleting or disabling a persona removes its pack from new sessions; existing
session transcripts and the audit journal remain readable. A deleted persona's
`<teamRoot>/.zeta/personas/<id>/` data directory is removed without following links.
