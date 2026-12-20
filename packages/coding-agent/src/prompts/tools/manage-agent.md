# manage_agent

Create, enable/disable, or regroup a persistent agent preset, or create a user group. Show the proposed change to the user for explicit confirmation, and only then persist it to settings or project/user configuration.

Main-session only: never call or rely on this from worker/subagent sessions; persistent presets and groups belong to the main agent/owner.

## create_preset

- `name`: stable lowercase kebab-case slug (English; the internal identity).
- `displayName`: Chinese user-facing label.
- `description`: one-line summary (optional).
- `systemPrompt`: English task-contract prose (objective, inputs, allowed tools, deliverable, acceptance criteria, constraints, hand-off). Never write persona/identity prose; role labels are UI metadata.
- `tools`: array of allowed tool names.
- `groups`: optional stable group ids (`ordinary:default` by default); may include built-in groups or `user:<slug>`.
- `model`: optional prioritized model selector or selector list (e.g. `"@task"` or `["@slow", "@task"]`).
- `thinkingLevel`: optional configured thinking selector (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, `auto`).
- `spawns`: optional `"*"` (any agent), a list of known agent names, or `[]` (no spawning).
- `output`: optional structured output schema (JSON object, boolean, or string).
- `ownsTodo`: optional boolean; opt into a worker-owned TODO list only when intended.
- `scope`: `"project"` or `"user"`.

The host shows a confirmation form with the draft; cancel writes nothing. Without an interactive UI, refuse and write nothing.

## create_group

- `groupId`: `user:<lowercase-kebab-slug>` (or the slug without the `user:` prefix).
- `label`: Chinese display label.
- `parentId`: `ordinary`, `vibe`, or `team`.
- `scope`: `"project"` or `"user"`.

The group is saved through the persistent user-group catalog after confirmation.

## set_enabled

Enable or disable an existing discovered agent preset (for example `designer`):

- `name`: existing preset name.
- `enabled`: `true` to enable, `false` to disable.

Only that preset's membership in `task.disabledAgents` changes; other disabled agents are preserved, including concurrent edits. The host shows the change for confirmation before writing.

## set_group

Change an existing discovered agent preset's group membership:

- `name`: existing preset name.
- `groups`: exact new group list (built-in groups or discovered `user:<slug>` groups).
- Alternatively, `group` plus optional `member` (`false` removes; omitted/`true` adds) updates one group while keeping the preset's other groups.

Group ids are validated against discovered built-in and user groups. Existing project/user preset files are patched in place; bundled/plugin presets get a project override. The host shows the change for confirmation before writing.

## Boundaries

- Built-in groups are immutable; do not try to overwrite one.
- Workers and nested subagent sessions cannot create or edit persistent presets or groups.
- Do not bypass confirmation or write files directly to simulate this tool.
