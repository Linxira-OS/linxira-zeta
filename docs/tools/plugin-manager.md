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
- **Main agent / first-level Team persona.** `resolveBuiltinToolPlan` excludes it for ordinary subagents and nested workers; a depth-1 Team persona session with a `teamPersona` binding is the explicit ADR-0094 exception, and `execute` re-checks depth/binding (including refusing installed-plugin mutations in persona sessions).
- Development actions (`list_dev`, `scaffold`, `validate`, `load_dev`, `reload`, `discard`) require a session that carries the explicit dev-plugins capability: an interactive TUI, a TUI attached to a backend session, or an ACP host (local or host-owned, including Terminal), **or** a first-level Team persona session (`taskDepth === 1` with a `teamPersona` binding, ADR-0094). Dialog-only `hasUI` (web-chat gateway and `rpc-ui` sessions without that capability), ordinary subagents, nested workers (`taskDepth > 1`), and unbound print/headless sessions refuse. A persona session's runtime is bound to `<teamRoot>/.zeta/personas/<id>/dev/` and cannot touch another persona or install global plugins.
- Approval tier is dynamic: `list`, `list_dev`, and `validate` are `read`; all mutations (`install`, `uninstall`, `set_enabled`, `scaffold`, `load_dev`, `reload`, `discard`) are `write`. The host's normal approval gate applies; `PluginManager` keeps its validation/build/rollback behavior. In a persona session, `install`/`uninstall`/`set_enabled` are refused; `load_dev`/`reload` validate and snapshot the pack by SHA-256 under `<teamRoot>/.zeta/personas/<id>/packs/<hash>/` and load from that snapshot, appending an audit record. Invalid/escaping packs keep the previous live tool set.

## Inputs

| Field | Type | Required | Description |
| --- | --- | ---: | --- |
| `action` | `"list" \| "install" \| "uninstall" \| "set_enabled" \| "list_dev" \| "scaffold" \| "validate" \| "load_dev" \| "reload" \| "discard"` | Yes | Lifecycle or development operation. |
| `target` | `string` | Mutations | Installed target: package spec (`pkg@1.2.3`, `@scope/pkg`, `github:user/repo#ref`, git URL), marketplace plugin ID (`name@marketplace`), or local plugin directory (`.`, `./path`, absolute, `~/…`). Dev actions: plugin name (`[A-Za-z0-9._-]`). |
| `enabled` | `boolean` | `set_enabled` | Desired installed state. |
| `scope` | `"session" \| "all"` | No | Mutation scope. Default `"session"`: install/link records a session-owned plugin visible only to this live session, and `set_enabled`/`uninstall` write a session override or remove a session-owned plugin without touching persisted global state. `"all"` persists the change for every session. |
| `description` | `string` | No | One-line description used by `scaffold`. |

## Outputs

Compact text plus `details` JSON:

- `list`: merged npm/link and marketplace plugins with effective session state and ownership (`{ name, version, source, enabled, path }` plus ownership where applicable).
- mutations against installed plugins: `{ action, plugin, restartRequired: true, note }`. Session-owned installs report `restart-required` for extension/hook loading on the next session start; live session overrides apply to discovery in the current session.
- `scaffold`: `{ action: "scaffold", devPlugin, validation }`; `index.ts` registers a read-only example tool and slash command `/<name>`.
- `validate`: `{ action: "validate", validation: { ok, errors, warnings, entry, pages } }`.
- `load_dev` / `reload`: `{ action, devPlugin: { name, root, loaded, toolNames, commandNames } }`.
- `list_dev`: each session dev plugin (or persona-scoped dev plugin) with `loaded`, `toolNames`, and `commandNames`; loaded content-addressed persona snapshots appear even when the dev source directory is absent.
- `discard`: `{ action: "discard" }` after unloading and deleting only the session dev directory.

## Restart semantics

Installed-plugin mutations (`install`, `uninstall`, `set_enabled`) do not hot-apply: the installed plugin surface is collected at session start, so every result carries `restart-required`. `/reload-plugins` refreshes only discovery channels (skills, task agents, slash commands).

Dev plugins are the live path: `load_dev` adds tools/commands to the running session, `reload` (or the automatic end-of-turn check) replaces the previous registration atomically, and `discard` removes it. Extension command metadata changes notify TUI, ACP, and RPC command pickers immediately.

## Errors

Thrown as `ToolError`; the agent loop renders the message. `PluginManager` errors (invalid spec, install/build failure, plugin not in runtime config) and dev validation/load errors propagate unchanged.
