# manage_agent

> Draft a persistent agent preset or user group for explicit user confirmation.

## Registration / Visibility

- Built-in tool with `loadMode = "essential"`, `approval = "write"`, `strict = true`.
- Registered only for top-level main sessions with a UI (`taskDepth === 0`, `hasUI`); worker/subagent sessions never receive it.
- Writes nothing until the user confirms through the host UI (`formDialog`, falling back to `confirm`); without UI the call refuses safely.

## Inputs

|Field|Type|Required|Description|
|---|---|---|---|
|`action`|`"create_preset" \| "create_group"`|Yes|What to draft.|
|`scope`|`"project" \| "user"`|No|Where to write; defaults to `project`.|
|`name`|`string`|Preset|Lowercase kebab-case stable preset slug.|
|`displayName`|`string`|Preset|Chinese user-facing label.|
|`description`|`string`|No|One-line description.|
|`systemPrompt`|`string`|Preset|English task-contract prose; identity claims such as "You are ..." are rejected.|
|`tools`|`string[]`|Preset|Allowed tool names.|
|`groups`|`string[]`|No|Stable group ids; defaults to `ordinary:default`.|
|`ownsTodo`|`boolean`|No|Preset TODO ownership opt-in.|
|`groupId`|`string`|Group|User group id (`user:<slug>` or `<slug>`).|
|`label`|`string`|Group|Chinese user-facing group label.|
|`parentId`|`"ordinary" \| "vibe" \| "team"`|Group|First-level parent.|

## Outputs

- `content[0].text`: confirmation/cancellation summary.
- `details`: `{ action, created, cancelled?, path?, scope?, name?, groupId? }`.

## Flow

1. Reject `taskDepth > 0` (workers/nested sessions) before confirmation.
2. Validate the draft (slug, Chinese display label, task-contract prompt, tools/groups).
3. Show the host UI form/confirmation with the draft; no file is touched before explicit confirmation.
4. Write the Markdown preset or JSON user group to project/user config, then refresh agent discovery for presets.
