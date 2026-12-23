# Plugins

Zeta loads three different things that are all called "plugins". They share the same install roots and several of the same providers, but they have different manifests, different install commands, and different things they can contribute to a session. This page is the overview; [`writing-a-plugin.md`](./writing-a-plugin.md) is the author's guide to a plugin's three layers (behaviour, declarative panels, web pages), and [`marketplace.md`](./marketplace.md) covers marketplace catalogs and the source formats.

## The three plugin shapes

| Shape | Identified by | Installed by | Managed by |
| --- | --- | --- | --- |
| **Zeta plugin** (npm, git, local link, or marketplace install) | `package.json` with a `zeta`/`pi` manifest block, and an entry in the plugin lockfile | `zetacode plugin install …`, `zetacode plugin link …`, `/marketplace install name@marketplace` | `zetacode plugin …`, `/plugins …` |
| **Agent Plugins package** | a root `plugin.json` whose `$schema` is `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json` | dropped into any plugin root by a marketplace or by hand | discovered only; contributes `skills/` and `mcp.json` |
| **Extension package** | a directory named in the `extensions` setting (or `-e`/`--extension`, or the desktop "packages" UI) | `zetacode config set extensions …`, the desktop UI, `-e` | `settings.extensions` / `settings.disabledExtensions` |

Only the first shape has enable/disable state and a lockfile; the other two are pure discovery surfaces. A `.claude-plugin/plugin.json` (Claude Code layout) is also read as a manifest, but it is the fallback spelling — precedence is described in [`extension-loading.md`](./extension-loading.md#installed-plugin-extension-entries).

## Where plugins live

User scope (`<config-dir>` is `~/.zeta` by default; see [`config-usage.md`](./config-usage.md)):

```
~/.zeta/plugins/
  package.json                    # dependency manifest of the plugin root ("zeta-plugins")
  zeta-plugins.lock.json          # per-plugin runtime state: version, enabled, enabledFeatures, settings
  installed_plugins.json          # marketplace install registry (version 2), user scope
  .builtin-plugins-seeded.json    # built-in plugin ids the catalog already offered
  node_modules/<package>          # npm install, or a symlink for `plugin link` / marketplace runtime
  cache/                          # plugin + marketplace caches (and per-plugin cache tier)
  data/  state/                   # host-managed per-plugin storage roots
```

Project scope (created by an explicit `--scope project` marketplace install, or by a project marketplace registry):

```
<project>/.zeta/plugins/
  installed_plugins.json          # marketplace install registry, project scope
  zeta-plugins.lock.json          # project runtime state
  node_modules/<package>          # symlink into the shared plugin cache
```

`.zeta` here is the config-dir name, so `ZETA_CONFIG_DIR=<path>` moves the project tree to `<project>/<path>/plugins` as well. The value is a **relative** path joined to the user's home; absolute paths are rejected instead of being re-joined to home, and `..` climbs from home like any relative path.

### Manifest keys, one loader

A plugin declares its manifest in `package.json` under one of two keys, in this precedence order: `zeta` (ours), then the upstream `pi` key that stays readable so an upstream package still loads. The `zetacode` spelling is **not** a manifest key — `zetacode` is the CLI binary name, not a plugin format. Every surface — the CLI's listing and health checks, the session loader, extension-directory resolution, and the sub-discovery provider — reads the same list (`PLUGIN_MANIFEST_KEYS` in `packages/coding-agent/src/extensibility/plugins/types.ts`, through `readPluginManifest`), so a package that `zetacode plugin list` accepts is exactly the set a session can load. A `zeta`-only manifest loads; so does a `pi`-only one; a package declaring both is read through `zeta` first.

The keys the loader consumes are `extensions` (module entry points) and `features`; the runtime also reads `settings` (schema for `zetacode plugin config`) and `locales` (message catalogues for `ctx.t()`, see below). `tools`, `hooks`, and `commands` manifest keys are resolved by `resolvePluginToolPaths`/`resolvePluginHookPaths`/`resolvePluginCommandPaths`, but nothing in the product calls them — a plugin contributes its tools/commands/hooks by registering them from an `extensions` module. `skills` is likewise **not** an implemented manifest key: a plugin's skills are found by directory convention (`<plugin>/skills/<name>/SKILL.md`).

### Plugin i18n: `ctx.t()`

A plugin ships message catalogues as flat `Record<string, string>` JSON files and declares them in its manifest:

```json
{
  "name": "@linxiraos/example-panel",
  "version": "1.0.0",
  "zeta": {
    "version": "1.0.0",
    "extensions": ["./index.ts"],
    "locales": { "zh": "locales/zh.json", "en": "locales/en.json" }
  }
}
```

- `locales` maps the host languages (`zh`, `en`) to paths relative to the plugin root. A malformed declaration is reported and ignored.
- When `locales` is absent, the loader probes the conventional `locales/zh.json` and `locales/en.json` for each language.
- The files are read once per plugin and cached with plugin discovery. Malformed JSON, a non-object root, or a non-string value is logged as a warning and that catalogue is skipped; the plugin still loads.
- Every extension loaded from the plugin gets `ctx.t(key, fallback?)` in event handlers, tool `execute`, commands, and shortcuts. The catalogue is the **owning plugin's**.
- Lookup order is current host language → `en` → `fallback` → `key`. The host language is read on every call, so `/language` takes effect immediately without reloading plugins or re-reading the JSON files.
- Plugins that ship no `locales/` (and no `locales` manifest key) are unchanged: `ctx.t("k", "text")` returns `"text"`, and `ctx.t("k")` returns `"k"`.

## Managing plugins

```bash
zetacode plugin install <source>          # npm, github:user/repo, https://…git, ./path (linked), name@marketplace
zetacode plugin link <path>               # symlink a local directory into the plugin root
zetacode plugin list [--json]
zetacode plugin enable  <plugin>          # <plugin> is the package name, or name@marketplace
zetacode plugin disable <plugin>          # same forms as enable
zetacode plugin features <plugin> [--enable f1,f2] [--disable f] [--set f1,f2]
zetacode plugin config <list|get|set|delete> <plugin> [key] [value]
zetacode plugin config validate
zetacode plugin doctor [--fix]
zetacode plugin uninstall <plugin>
zetacode plugin upgrade [name@marketplace]
zetacode plugin marketplace <add|remove|update|list> [source]
zetacode plugin discover [marketplace]
```

Flags: `--json`, `--dry-run` (install/uninstall/link), `--force` (install), `--scope user|project`, `-l`/`--local`. `zetacode plugin` with no subcommand lists plugins.

### The built-in `builtin` catalog

Every install ships a built-in marketplace named `builtin`, derived from the `plugin.json` manifests of the plugins bundled with the product (a plugin joins it by declaring `"distribution": "bundled"`). It is not a first-party "official" plugin program: the only bundled plugin is the `example-panel` self-evolution example, and no plugin is seeded enabled.

```
$ zetacode plugin marketplace
Marketplaces:

  builtin  builtin:builtin  (built-in)

$ zetacode plugin discover
Available Plugins:

  example-panel@1.0.0  installed, disabled  (./example-panel)
    Built-in self-evolution example: a working plugin with a tool, slash command, ...
```

The built-in plugins arrive **installed but disabled**: the first `plugin list`, `plugin discover`, or `plugin enable` copies each one from its shipped source tree into the plugin cache and records it in `installed_plugins.json` with `enabled: false`. Nothing turns them on automatically:

```
$ zetacode plugin list
Marketplace Plugins:

⦸ example-panel@builtin (1.0.0) (user)

Enable one with: zetacode plugin enable example-panel@builtin
$ zetacode plugin enable example-panel
✔ Enabled example-panel@builtin
```

The source trees ship inside the npm package (`dist/builtin-plugins/`) and are embedded in the compiled `zetacode` binary used by Terminal releases, so seeding works offline. The pass is recorded once per plugin in `.builtin-plugins-seeded.json` next to the registry, so a built-in plugin you uninstall stays uninstalled, and a plugin added in a later release is seeded on the next run. `builtin` is reserved: `plugin marketplace add` cannot create a marketplace by that name, and `plugin marketplace remove builtin` is rejected. Community marketplaces added with `plugin marketplace add <source>` behave as before and list after the built-in one.

### Local paths: `link` vs `install`

`plugin install` classifies its argument, and a relative path is only recognized as a local directory when it starts with `./` (or `../`, `/`, `~`). `plugin link` takes a plain relative path:

```bash
zetacode plugin link ./plugins/examples/example-panel
zetacode plugin install ./plugins/examples/example-panel
```

A bare relative path is classified as an npm package name and fails. Both forms symlink the directory into `node_modules` (so source edits show up without reinstalling) and record `enabled: true` in `zeta-plugins.lock.json`. `--dry-run` prints the planned action.

### Enable, disable, and the name you must use

`enable`/`disable` look the plugin up in the runtime config by its **recorded key**, which for npm/link installs is the package name (`@linxiraos/example-panel`, `@linxiraos/example-plugin`) and for marketplace installs is `name@marketplace`. A bare name is resolved when exactly one installed marketplace supplies it — `plugin enable example-panel` reaches `example-panel@builtin` — and refused when several do (qualify it then). A name that matches nothing fails:

```
$ zetacode plugin enable unknown-plugin
✘ Failed to enable unknown-plugin: Error: Plugin unknown-plugin not found in runtime config
```

`zetacode plugin list` prints exactly the token to use. Disabling is persisted in `zeta-plugins.lock.json` and takes effect on the next discovery pass — the plugin's skills and extension modules stop being discovered.

## Scopes

| Install route | User scope | Project scope |
| --- | --- | --- |
| npm package, `github:`/git URL | always | — |
| local directory (`link`, `install ./path`) | always | — |
| `name@marketplace` | default | `--scope project` |

`--scope` is silently ignored (with a warning) for anything that is not a marketplace install. A project-scope marketplace install lands in `<project>/.zeta/plugins/` and **shadows** a user-scope install of the same plugin; `zetacode plugin list` marks the loser. When a plugin is installed in both scopes, `enable`/`disable`/`uninstall` require `--scope`:

```
$ zetacode plugin disable example-panel@local-test
✘ Failed to disable example-panel@local-test: Error: Plugin "example-panel@local-test" is installed in both user and project scope. Use --scope user or --scope project to specify which to modify.
```

### Project-level overrides for npm/link plugins

npm and linked plugins have no project-scope install, but a project can still disable one or pin its feature set in `<project>/.zeta/plugin-overrides.json`:

```json
{ "disabled": ["@linxiraos/example-panel"] }
```

Inside that project the plugin is skipped by discovery (and shown as `⦸` by `zetacode plugin list`); elsewhere it stays enabled. Removing the file restores it.

## `--plugin-dir`

`--plugin-dir <path>` (repeatable) adds a local plugin directory to discovery for **that one invocation** without installing it:

```bash
zetacode --plugin-dir ./plugins/examples/example-panel skills list .
```

It builds a synthetic root at the highest discovery precedence, so its `skills/` and sibling directories are discovered for the session. Only a **real session** honors it; management subcommands do not read the flag. A `--plugin-dir` root does **not** contribute `package.json#extensions` modules: to get a plugin's tools/commands/hooks, install it (`plugin link` / `plugin install`) instead.

## How enabled plugin content reaches a session

An enabled plugin contributes through two independent channels:

1. **Directory convention.** The plugin's package directory is an extension-package root, so the sibling directories are scanned: `skills/<name>/SKILL.md`, and — per `packages/coding-agent/src/discovery/zeta-plugins.ts` — `hooks/pre/`, `hooks/post/`, `commands/`, `rules/`, `prompts/`, `tools/`, `.mcp.json`. Skills only load from an immediate child directory.
2. **`extensions` entry points.** Each `extensions` path is imported as an extension module and its default factory registers tools, slash commands, hooks, renderers, and shortcuts. A failure to import one module does not stop other plugins from loading, but it does mean _none_ of that plugin's registered surface exists — the plugin stays listed as installed while contributing nothing, and only the extension-error list says why. `zetacode plugin doctor` checks that each declared entry exists on disk, not that it imports.

Refresh behavior after a change: `/reload-plugins` re-runs discovery for skills, task agents, and slash commands in a live TUI session; a newly installed extension module's tools/hooks need a session restart.

### Verifying what a session loaded

- `zetacode skills list .` — the skills a session started in `.` resolves, with warnings.
- `zetacode plugin list` / `zetacode plugin doctor` — install state and manifest/entry health.
- `zetacode plugin list --json` — resolved plugin records including `storage.dataDir`/`cacheDir`/`stateDir`.
- In-session `/extensions` shows the contributing providers for each capability.

## Agent-facing tools

A main-agent session gets two built-ins that wrap the manager described above; ordinary subagents and nested workers never receive either one (the plan gate rejects them above depth 0, except that `plugin_manager` is allowed for a first-level Team persona session with its persona-scoped runtime; each tool re-checks at execution time):

- [`tools/plugin-manager.md`](./tools/plugin-manager.md) — `plugin_manager`: `list`, `install`, `uninstall`, `set_enabled`, plus the session-local dev lifecycle (`list_dev`, `scaffold`, `validate`, `load_dev`, `reload`, `discard`). First-level Team persona sessions may use the dev actions only for their own persona-scoped pack (see below).
- [`tools/persona-manage.md`](./tools/persona-manage.md) — `persona_manage`: Team-main-only creation, editing, enable/disable, deletion, and audit listing for first-level Team personas and their versioned identity packs.
- [`tools/plugin-inspect.md`](./tools/plugin-inspect.md) — `plugin_inspect`: manifest identity, features, capabilities, resolved entries, dependencies, settings schema, and static validation errors without importing plugin code.

Installed-plugin mutations report `restart-required`: the installed plugin surface is collected at session start. Development plugins loaded with `load_dev` hot-apply tools and slash commands in the live session.

### Session scope, TSP toggles and the full manager page

Plugins can be enabled or disabled per **live session** as well as for all sessions, independently:

- `plugin_manager` defaults to `scope: "session"` for `install`, `uninstall`, and `set_enabled`; `scope: "all"` preserves the global persisted behavior. Session installs/links record `sessionId` ownership so other live sessions do not load or list them; a session toggle writes an in-memory override on that `AgentSession` and leaves the global/project registry untouched.
- The terminal **Plugin settings** page shows two independent switches on each plugin detail: **All sessions** (persisted user/project state) and **This session** (live session override, with a reset action). Its footer action opens the full manager page in the browser.
- `zetacode serve` hosts the full management page at `/pages/plugins/` (short `/plugins`), also reachable via `/pages plugins`. It lists installed npm/git/link/marketplace plugins by user/project scope, toggles persisted enablement, installs (npm/git/local/marketplace), updates, and uninstalls. Session-only toggles remain in the terminal Plugin settings page.
- Session-owned runtime state is persisted in the plugin lockfile/registry entry with its owning `sessionId`; a missing/other session treats it as hidden. If a package name is installed session-only in two sessions concurrently, the runtime lockfile has one key per package, so the last writer wins for that shared runtime slot.

## Agent-authored development plugins (self-evolution)

The main agent can create and load a plugin without touching the repository or
global settings, so it can extend itself and adapt the harness to the user's
actual workflow (new tools, slash commands, hooks, or skills). The lifecycle
lives entirely in the user's agent directory:

```text
<agentDir>/plugins-dev/<session-id>/<plugin-name>/
  package.json   # zeta manifest: extensions: ["./index.ts"]
  plugin.json    # optional catalogue: id, pages, declarative panels
  index.ts       # extension factory (tools + slash commands)
  pages/…        # optional .html pages declared by plugin.json
```

The `plugin_manager` tool exposes the agent side: `scaffold`, `validate`,
`load_dev`, `reload`, `list_dev`, and `discard`. They work in an interactive
main session: TUI (`hasUI`) or an ACP host such as Terminal (with a live
extension runner), and — per ADR-0094 — in a first-level Team persona session
bound to that persona's scoped runtime. Ordinary print, headless, and subagent
sessions refuse, as do nested workers. Files are created, replaced, and
removed only under the session's (or persona's) dev root; names, manifest
entries, and relative imports are checked both lexically and after `realpath`,
and symlink/junction components are rejected, so content cannot escape the
root or redirect into another persona/Team.

`scaffold` writes a starter with a read-only example tool and a slash command
`/<name>`. `load_dev` binds the module into the live extension runner, so its
tools and commands join the same session and become callable immediately; TUI,
ACP, and RPC command pickers receive a command-metadata refresh. The manifest
must declare at least one `extensions` entry: `tools`/`hooks` are
installed-plugin providers, not dev entries, and `validate` rejects a
tools/hooks-only package instead of passing it to `load_dev`. After an edit,
`reload` (or the automatic end-of-turn check) re-imports the module and removes
the previous runner registration; if the new version fails to import or
validate, the previous registrations stay live.

The bundled `example-panel` plugin is a complete built-in reference (seeded
disabled as `example-panel@builtin` on first plugin command) showing a
tool, slash command, locales, declarative panels, and a web page.

### Team personas and scoped plugin packs (ADR-0094)

A Team main may create first-level personas with the lead-only `persona_manage`
tool (nested workers never receive or may call it). Persona identity is
versioned data with an audit journal under the Team data root:

```text
<teamRoot>/.zeta/personas/<id>.json                     # persona + identity pack (revision, sha256)
<teamRoot>/.zeta/personas/<id>/dev/<name>/              # editable persona plugin pack
<teamRoot>/.zeta/personas/<id>/packs/<sha256>/<name>/   # immutable content-addressed snapshot
<teamRoot>/.zeta/personas/audit.jsonl                   # create/update/enable/disable/delete/pack audit records
```

Only an enabled persona whose id or role slug matches a **first-level** Team
worker binds to that worker's session. The pack is loaded only into that
session; nested workers are refused by both tool-plan gating and execution
checks. Disabled or deleted personas are not loaded for new sessions, while
existing transcripts and the audit journal remain readable.

In a first-level persona session, `plugin_manager` dev actions (`list_dev`,
`scaffold`, `validate`, `load_dev`, `reload`, `discard`) operate on that
persona's dev root. `load_dev`/`reload` validate the pack, copy it to the
content-addressed `packs/<sha256>/` snapshot, and load only from that snapshot;
a broken or escaping pack fails before the previous live tools are removed.
Installed-plugin mutations (`install`, `uninstall`, `set_enabled`), promotion,
and export are Team-main/user CLI actions and are refused in persona sessions.

Persona packs are statically checked before load: they cannot contain symlinks
or path escapes, import filesystem/process/network modules, call
credential/provider or process-wide write-fallback APIs, promote themselves,
or declare permission/credential/external-send/self-promote manifest grants.
They inherit the Host's normal tool approval policy; this is path/capability
containment, not a separate sandbox. A persona pack's `skills/` load into that
persona session from the immutable snapshot; tools/commands load through the
extension module; HTML/panel pages are stored and statically validated in the
snapshot but, like dev-plugin pages, are not served live before user
promotion. Load/reload/discard events append the persona id, pack name, hash,
revision, actor, and timestamp to the audit journal.

Declared dev pages are validated for containment but are **not** listed by the
page host before promotion; the page host serves installed/promoted packages.

**Promotion is a user action.** The agent cannot promote or export. A promoted
plugin is copied to the dropped-in root and needs a restart:

```bash
zetacode plugin promote <name> [--session <id>] [--force]
zetacode plugin export <name> <destination-dir> [--session <id>] [--force]
zetacode plugin dev list
zetacode plugin dev discard <name> [--session <id>]
zetacode plugin dev cleanup
```

`promote` validates the dev package, copies it to `~/.zeta/agent/plugins/<name>`
(staging directory then rename), and refuses to replace an existing copy unless
`--force` is given. `export` copies the same validated tree to a directory you
name. When `--session <id>` is omitted, `promote`/`export`/`dev discard` find the
unique session containing the named plugin and fail if zero or several sessions
have it. `dev cleanup` removes session directories untouched for seven days
(`--session <id>` keeps that session); a running session's automatic cleanup
always keeps its own session.

The development root is scratch, not an install: it has no lockfile entry, does
not change `settings.extensions`, and does not survive cleanup unless promoted.
Plugin code runs with the session's own permissions (YOLO is still the default);
the lifecycle adds no new approval mode, sandbox, or install path.

## See also

- [`writing-a-plugin.md`](./writing-a-plugin.md) — authoring a plugin: manifest, tools, declarative panels, web pages, locales
- [`tools/plugin-manager.md`](./tools/plugin-manager.md) — `plugin_manager` lifecycle and dev tool
- [`tools/plugin-inspect.md`](./tools/plugin-inspect.md) — `plugin_inspect` manifest inspector
- [`marketplace.md`](./marketplace.md) — catalogs, `name@marketplace`, scopes, upgrade rules
- [`extension-loading.md`](./extension-loading.md) — extension-module discovery and resolution order
- [`extensions.md`](./extensions.md) — writing an extension module (`registerTool`/`registerCommand`)
- [`skills.md`](./skills.md) — skill providers and precedence
- [`hooks.md`](./hooks.md) — hook discovery layout
