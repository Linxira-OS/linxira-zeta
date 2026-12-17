# plugin_manager

> Manage installed Zeta plugins and create or load session-local development plugins from the main agent.

## Source

- Entry: `packages/coding-agent/src/tools/plugin-manager.ts`
- Model-facing prompt: `packages/coding-agent/src/prompts/tools/plugin-manager.md`
- Lifecycle backend: `packages/coding-agent/src/extensibility/plugins/manager.ts` (`PluginManager`)
- Dev runtime: `packages/coding-agent/src/extensibility/plugins/dev/`
- Shared helpers: `packages/coding-agent/src/tools/plugin-tool-shared.ts`

## Registration / Visibility

- Built-in name `plugin_manager`; registered in `BUILTIN_TOOLS` and exposed by the default `full` tool profile. `strict = true`, `loadMode` defaults to `discoverable` (mounted as a tool command when `tools.commands` is active).
- **Main agent only.** `resolveBuiltinToolPlan` excludes it when `session.taskDepth > 0`, and `execute` re-checks `taskDepth`.
- Development actions (`list_dev`, `scaffold`, `validate`, `load_dev`, `reload`, `discard`) require a live interactive main session: TUI (`hasUI`) or an ACP host such as Terminal (`enableDevPlugins`). They are refused in print, headless, and subagent sessions when no dev runtime is attached.
- Approval tier is dynamic: `list`, `list_dev`, and `validate` are `read`; all mutations (`install`, `uninstall`, `set_enabled`, `scaffold`, `load_dev`, `reload`, `discard`) are `write`. The host's normal approval gate applies; `PluginManager` keeps its validation/build/rollback behavior.

## Inputs

| Field | Type | Required | Description |
| --- | --- | ---: | --- |
| `action` | `"list" \| "install" \| "uninstall" \| "set_enabled" \| "list_dev" \| "scaffold" \| "validate" \| "load_dev" \| "reload" \| "discard"` | Yes | Lifecycle or development operation. |
| `target` | `string` | Mutations | Installed target: package spec (`pkg@1.2.3`, `@scope/pkg`, `github:user/repo#ref`, git URL) or local plugin directory (`.`, `./path`, absolute, `~/…`). Dev actions: plugin name (`[A-Za-z0-9._-]`). |
| `enabled` | `boolean` | `set_enabled` | Desired installed state. |
| `description` | `string` | No | One-line description used by `scaffold`. |

## Outputs

Compact text plus `details` JSON:

- `list`: plugins with `{ name, version, source, enabled, path }`.
- mutations against installed plugins: `{ action, plugin, restartRequired: true, note }`.
- `scaffold`: `{ action: "scaffold", devPlugin, validation }`; `index.ts` registers a read-only example tool and slash command `/<name>`.
- `validate`: `{ action: "validate", validation: { ok, errors, warnings, entry, pages } }`.
- `load_dev` / `reload`: `{ action, devPlugin: { name, root, loaded, toolNames, commandNames } }`.
- `list_dev`: each session dev plugin with `loaded`, `toolNames`, and `commandNames`.
- `discard`: `{ action: "discard" }` after unloading and deleting only the session dev directory.

## Restart semantics

Installed-plugin mutations (`install`, `uninstall`, `set_enabled`) do not hot-apply: the installed plugin surface is collected at session start, so every result carries `restart-required`. `/reload-plugins` refreshes only discovery channels (skills, task agents, slash commands).

Dev plugins are the live path: `load_dev` adds tools/commands to the running session, `reload` (or the automatic end-of-turn check) replaces the previous registration atomically, and `discard` removes it. Extension command metadata changes notify TUI, ACP, and RPC command pickers immediately.

## Errors

Thrown as `ToolError`; the agent loop renders the message. `PluginManager` errors (invalid spec, install/build failure, plugin not in runtime config) and dev validation/load errors propagate unchanged.
