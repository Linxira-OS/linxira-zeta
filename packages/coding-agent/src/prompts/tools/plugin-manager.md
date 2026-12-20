Manage installed Zeta plugins and this session's agent-authored development plugins.

Use the development actions to extend the agent itself when the user's workflow needs a new tool, a slash command, or a hook. The scaffold is a live starter, not a frozen tutorial: edit it, validate, load it into this session, and iterate to fit the user's actual work.

`target`: for installed plugins, a package spec (`pkg`, `pkg@1.2.3`, `@scope/pkg`, `github:user/repo#ref`, a git URL) or a local plugin directory (`.`, `./path`, an absolute path). Local directories are linked so source edits apply on the next session; package/git specs install through the plugin manager. For dev actions, `target` is the dev plugin name (letters, digits, `.`, `_`, `-`).

- `list` — every installed plugin with version, source, and enabled state.
- `install` — install or link `target`. Existing validation/build behavior applies; no prompt beyond the normal approval gate.
- `uninstall` — remove `target`.
- `set_enabled` — set `enabled` for `target`.
- `list_dev` — this session's development plugins (under `<agentDir>/plugins-dev/<session>/`, or under `<teamRoot>/.zeta/personas/<id>/dev/` in a first-level Team persona session), loaded or only scaffolded, with their tools and commands.
- `scaffold` — create a minimal dev plugin package (`package.json`, `plugin.json`, `index.ts`) with a read-only example tool and a `/target` slash command. Optional `description`.
- `validate` — static check of manifest, realpath-contained entries/imports, and page declarations. The package must declare at least one `extensions` entry; tools/hooks-only manifests are rejected because `load_dev` does not bind them. Read-only.
- `load_dev` — import and bind the plugin into this live session. Its tools and slash commands join the session immediately and become callable by the agent or the user (TUI and ACP command pickers refresh); a broken plugin leaves the session untouched.
- `reload` — re-import `target` now and remove the previous runner registration. Edits also reload automatically at the end of the next turn; a broken edit keeps the previous version live.
- `discard` — unload `target` and delete its directory. Only inside this session's dev root.

Dev plugins load in an interactive main session (TUI or an ACP host such as Terminal) or in a first-level Team persona session whose persona-scoped runtime is bound to that session (ADR-0094). Ordinary subagents and nested workers are refused, and an unbound headless/print session still refuses. A persona session may only manage its own pack under `<teamRoot>/.zeta/personas/<id>/`; it cannot install/uninstall/toggle global plugins, and its loaded pack is snapshotted by SHA-256 under that persona's data root and appended to the persona audit journal. Packs may not write repository source, grant credentials, self-promote, open external sends, or affect another persona/Team; validation rejects escaping paths, symlinks, forbidden imports, and permission grants, and a failed load/reload keeps the previous live tool set. They never change global settings or the repository. The agent cannot promote or export: only the user can run `zetacode plugin promote <name>` / `export <name> <dir>`; promotion copies into `~/.zeta/agent/plugins/<name>` and needs a restart.

Installing, removing, or toggling an installed plugin does not hot-apply: the session's plugin surface is fixed at startup. Report the `restart-required` note; a new session loads the change (`/reload-plugins` only refreshes skills, task agents, and slash commands).

The bundled `example-panel` plugin (installed disabled as `example-panel@builtin` on first plugin command) is a working reference for tools, slash commands, panels, and pages.

Main agent only — subagents do not get this tool.
