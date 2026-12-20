# manage_agent

> Create, enable/disable, or regroup a persistent agent preset, or create a user group, for explicit user confirmation.

## Registration / Visibility

- Built-in tool with `loadMode = "essential"`, `approval = "write"`, `strict = true`.
- Registered only for top-level main sessions with a UI (`taskDepth === 0`, `hasUI`); worker/subagent sessions never receive it, and plan mode hides it and refuses execution before confirmation.
- Every mutation writes nothing until the user confirms through the host UI (`formDialog`, falling back to `confirm`); without UI the call refuses safely. This host confirmation is the tool's existing contract; normal tool approval/YOLO rules still apply around it, and the normal top-level TUI flow can enable or disable `designer` with `set_enabled`.

## Inputs

|Field|Type|Required|Description|
|---|---|---|---|
|`action`|`"create_preset" \| "create_group" \| "set_enabled" \| "set_group"`|Yes|What to create or update.|
|`scope`|`"project" \| "user"`|No|Where to write new presets/groups; defaults to `project`.|
|`name`|`string`|Preset/toggle|Lowercase kebab-case preset slug for `create_preset`; existing preset name for `set_enabled`/`set_group`.|
|`displayName`|`string`|Preset|Chinese user-facing label.|
|`description`|`string`|No|One-line description.|
|`systemPrompt`|`string`|Preset|English task-contract prose; identity claims such as "You are ..." are rejected.|
|`tools`|`string[]`|Preset|Allowed tool names.|
|`groups`|`string[]`|No|Stable group ids; defaults to `ordinary:default` for `create_preset`; exact new membership list for `set_group`.|
|`model`|`string \| string[]`|No|Prioritized model selector(s); rendered as frontmatter `model`.|
|`thinkingLevel`|`string`|No|Configured thinking selector (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, `auto`).|
|`spawns`|`"*" \| string[]`|No|Allowed spawn targets: wildcard, known agent names, or `[]` for none.|
|`output`|`object \| boolean \| string \| null`|No|Structured output schema; rendered as frontmatter `output`.|
|`ownsTodo`|`boolean`|No|Preset TODO ownership opt-in.|
|`groupId`|`string`|Group|User group id (`user:<slug>` or `<slug>`).|
|`label`|`string`|Group|Chinese user-facing group label.|
|`parentId`|`"ordinary" \| "vibe" \| "team"`|Group|First-level parent.|
|`enabled`|`boolean`|`set_enabled`|`true` removes the preset from `task.disabledAgents`; `false` adds it.|
|`group`|`string`|No|With `set_group`: one group id to add/remove instead of replacing the whole list.|
|`member`|`boolean`|No|With `group`: `false` removes the group; omitted/`true` adds it while preserving the preset's other groups.|

## Outputs

- `content[0].text`: confirmation/cancellation/result summary.
- `details`: `{ action, created, changed?, cancelled?, path?, scope?, name?, groupId?, enabled?, groups? }`.

## Actions

- `create_preset` / `create_group`: existing drafting and confirmation flow. Validate the draft (slug, Chinese display label, task-contract prompt, tools/groups, model/thinking/spawns/output), show the host form/confirmation, then write the Markdown preset or JSON user group to project/user config and refresh agent discovery. Preset frontmatter is rendered through the canonical agent field helper so new fields round-trip on parse.
- `set_enabled`: toggle an existing discovered preset (for example `designer`) in `task.disabledAgents`. The persisted list is updated item-by-item (`setMember`) so other disabled agents and concurrent settings edits are preserved; no agent file is rewritten. The preview shows the new state and asks for host confirmation before applying.
- `set_group`: set exact `groups` or add/remove one `group` (`member`) for an existing discovered preset, validating every id against built-in and discovered project/user groups. Editable project/user preset files are patched in place preserving unknown keys and body; bundled/plugin presets get a project override; discovery refreshes after write. Host confirmation is required before writing.

## Flow

1. Reject `taskDepth > 0` (workers/nested sessions) and plan mode before validation or confirmation.
2. Validate the draft/action against discovery (`discoverAgents` plus built-in/user group catalogs) before any UI/write.
3. Show the host UI form/confirmation with the proposed creation or change; no file or setting is touched before explicit confirmation.
4. Apply the write (`task.disabledAgents` membership or preset/group files), refresh discovery where applicable, and return clear status.
