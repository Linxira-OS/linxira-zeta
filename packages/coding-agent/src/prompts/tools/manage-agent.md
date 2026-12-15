# manage_agent

Draft a persistent agent preset or user group, show the draft to the user for explicit confirmation, and only then write it to project or user configuration.

Main-session only: never call or rely on this from worker/subagent sessions; persistent presets and groups belong to the main agent/owner.

## create_preset

- `name`: stable lowercase kebab-case slug (English; the internal identity).
- `displayName`: Chinese user-facing label.
- `description`: one-line summary (optional).
- `systemPrompt`: English task-contract prose (objective, inputs, allowed tools, deliverable, acceptance criteria, constraints, hand-off). Never write persona/identity prose; role labels are UI metadata.
- `tools`: array of allowed tool names.
- `groups`: optional stable group ids (`ordinary:default` by default); may include built-in groups or `user:<slug>`.
- `ownsTodo`: optional boolean; opt into a worker-owned TODO list only when intended.
- `scope`: `"project"` or `"user"`.

The host shows a confirmation form with the draft; cancel writes nothing. Without an interactive UI, refuse and write nothing.

## create_group

- `groupId`: `user:<lowercase-kebab-slug>` (or the slug without the `user:` prefix).
- `label`: Chinese display label.
- `parentId`: `ordinary`, `vibe`, or `team`.
- `scope`: `"project"` or `"user"`.

The group is saved through the persistent user-group catalog after confirmation.

## Boundaries

- Built-in groups are immutable; do not try to overwrite one.
- Workers and nested subagent sessions cannot create persistent presets or groups.
- Do not bypass confirmation or write files directly to simulate this tool.
