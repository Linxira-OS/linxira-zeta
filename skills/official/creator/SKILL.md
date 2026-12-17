---
name: creator
description: "Create and manage Zeta plugins from the main agent: extend the agent itself with a session-local development plugin (tools, slash commands, hooks) to adapt the harness to the user's workflow, or list, inspect, install, enable, disable, and debug installed plugins. Use when asked to add or change a tool or slash command, self-improve the agent, or manage an agent plugin."
---

# Zeta plugin creator workflow

Two main-agent tools drive this: `plugin_manager` (lifecycle and self-extension) and `plugin_inspect` (one plugin's manifest). Subagents never receive either tool — do not delegate plugin installs, dev-plugin loading, or enable/disable decisions.

## Extend the agent in this session (self-evolution)

When the user's actual workflow needs a capability the harness lacks, give the agent itself a safe, session-local extension instead of editing the repository:

1. **Scaffold.** Call `plugin_manager` with `action: "scaffold"`, `target: "<name>"`, and a one-line `description`. This creates `<agentDir>/plugins-dev/<session>/<name>/` with `package.json`, `plugin.json`, and `index.ts`; the starter registers a read-only tool and a slash command `/<name>`.
2. **Edit `index.ts`.** Replace the probe with the real capability: `pi.registerTool({...})` for model-callable actions and `pi.registerCommand("<name>", { description, handler })` for slash commands. Add hooks/skills or manifest panels when needed. Keep file access inside the plugin dev root; the session's normal permissions still apply.
3. **Validate and load.** Call `action: "validate"` with `target: "<name>"`, then `action: "load_dev"` with `target: "<name>"`. Tools and slash commands join the live session immediately; the Slash command picker in TUI and ACP/Terminal refreshes. Check `list_dev` to see loaded tools and `commandNames`.
4. **Iterate.** Edit the files again and call `action: "reload"` (or wait for the automatic end-of-turn reload). If the edit is broken, the previous version stays live. Use `action: "discard"` to unload and delete the session plugin.

Development plugins exist only in the session's scratch root: they do not change global settings or the repository. Promotion/export is a user action (`zetacode plugin promote <name>` / `export <name> <dir>`), followed by a restart. A live dev plugin can also be a complete reference: the bundled `example-panel` (seeded disabled as `example-panel@builtin` on first plugin command) shows a tool, slash command, locales, panels, and a page.

## 1. Discover installed plugins

`plugin_manager` `action: "list"` prints every installed plugin as `name@version [enabled|disabled] source=…`. Start here instead of guessing a package name; `plugin_inspect` needs the installed name.

Plugins live in the user plugin root (`~/.zeta/plugins` by default). Project-scoped installs resolve through `<project>/.zeta/plugins`.

## 2. Inspect before changing anything

`plugin_inspect` `name: "<package>"` returns identity, enabled state, source, declared entry paths with the file each resolves to, features (and which are on), capabilities, dependencies, a settings-schema summary, and static validation errors.

- Missing entry: fix the plugin's `package.json` manifest or the file path before installing/enabling.
- Malformed `ui`/`locales` or unknown setting types: the plugin will load partially or not at all.
- `plugin_inspect` never imports plugin code. If it reports no errors but the plugin still misbehaves, the failure is in the extension module at load time — check the session's extension errors after a restart.

## 3. Install or link

`plugin_manager` `action: "install"` with `target`:

- Local directory (`.`, `./plugins/foo`, absolute path) → linked; source edits appear on the next session.
- npm spec (`pkg`, `pkg@1.2.3`, `@scope/pkg`) or git spec (`github:user/repo#ref`, full git URL) → installed through the plugin manager. Validation, build, and rollback are the manager's existing behavior; do not reimplement or skip them.

Use `action: "uninstall"` with `target` to remove one. Use `action: "set_enabled"` with `target` and `enabled` to toggle it without removing files.

## 4. Restart-required for installed plugins

Installing, removing, or toggling an installed plugin does not hot-apply. The plugin surface (tools, hooks, extensions) is collected at session startup, so report that a restart is required. `/reload-plugins` only refreshes skills, task agents, and slash commands in a live TUI session. Development plugins loaded with `load_dev` are the hot path and do not need a restart.

Verify after the restart with `plugin_manager` `action: "list"` and `plugin_inspect`; the enabled flag changes immediately, while the contributed tools/hooks appear only in the new session.
