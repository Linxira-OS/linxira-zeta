# Plugins

Zeta loads three different things that are all called "plugins". They share the same install roots and several of the same providers, but they have different manifests, different install commands, and different things they can contribute to a session. This page is the overview; [`writing-a-plugin.md`](./writing-a-plugin.md) is the author's guide to a plugin's three layers (behaviour, declarative panels, web pages), [`plugins/pi-messenger.md`](./plugins/pi-messenger.md) is the per-plugin usage page for the official plugin, and [`marketplace.md`](./marketplace.md) covers marketplace catalogs and the source formats.

Everything on this page was verified by running the commands against a source checkout. The exact evidence (including verbatim output) is in the per-plugin page and in each section below.

## The three plugin shapes

| Shape                                                          | Identified by                                                                                        | Installed by                                                                                   | Managed by                                            |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| **Zeta plugin** (npm, git, local link, or marketplace install) | `package.json` with a `zeta`/`pi` manifest block, and an entry in the plugin lockfile                | `zetacode plugin install …`, `zetacode plugin link …`, `/marketplace install name@marketplace` | `zetacode plugin …`, `/plugins …`                     |
| **Agent Plugins package**                                      | a root `plugin.json` whose `$schema` is `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json` | dropped into any plugin root by a marketplace or by hand                                       | discovered only; contributes `skills/` and `mcp.json` |
| **Extension package**                                          | a directory named in the `extensions` setting (or `-e`/`--extension`, or the desktop "packages" UI)  | `zetacode config set extensions …`, the desktop UI, `-e`                                       | `settings.extensions` / `settings.disabledExtensions` |

Only the first shape has enable/disable state and a lockfile; the other two are pure discovery surfaces.

A `.claude-plugin/plugin.json` (Claude Code layout) is also read as a manifest, but it is the fallback spelling — `docs`/code precedence is described in [`extension-loading.md`](./extension-loading.md#installed-plugin-extension-entries).

## Where plugins live

User scope (`<config-dir>` is `~/.zeta` by default; see [`config-usage.md`](./config-usage.md)):

```
~/.zeta/plugins/
  package.json                 # dependency manifest of the plugin root ("zeta-plugins")
  zeta-plugins.lock.json       # per-plugin runtime state: version, enabled, enabledFeatures, settings
  installed_plugins.json       # marketplace install registry (version 2), user scope
  .official-plugins-seeded.json # official plugin ids the built-in catalog already installed
  node_modules/<package>       # npm install, or a symlink for `plugin link` / marketplace runtime
  cache/                       # plugin + marketplace caches (and per-plugin cache tier)
  data/  state/                # host-managed per-plugin storage roots
```

Project scope (created by an explicit `--scope project` marketplace install, or by a project marketplace registry):

```
<project>/.zeta/plugins/
  installed_plugins.json       # marketplace install registry, project scope
  zeta-plugins.lock.json       # project runtime state
  node_modules/<package>       # symlink into the shared plugin cache
```

`zeta-plugins.lock.json` is the canonical name every writer targets and every
reader asks for. A pre-rename `zeta-plugins.lock.json` is **not** read.

`.zeta` here is the config-dir name, so `ZETA_CONFIG_DIR=<path>` moves the project tree to `<project>/<path>/plugins` as well. The value is a **relative** path joined to the user's home; absolute paths are rejected instead of being re-joined to home, and `..` climbs from home like any relative path.

Read [`marketplace.md`](./marketplace.md#on-disk-layout) for the cache layout and the version-keying rules.

### Two manifest spellings, one loader

A plugin declares its manifest in `package.json` under one of two keys, in
this precedence order: `zeta` (ours), then the upstream `pi` key that stays
readable so an upstream package still loads. Every surface — the CLI's
listing and health checks, the session loader, extension-directory resolution,
and the sub-discovery provider — reads the same list
(`PLUGIN_MANIFEST_KEYS` in `packages/coding-agent/src/extensibility/plugins/types.ts`,
through `readPluginManifest`), so a package that `zetacode plugin list` accepts
is exactly the set a session can load. A `zeta`-only manifest loads; so does a
`pi`-only one; a package declaring both is read as `zeta`.

The keys the loader consumes are `extensions` (module entry points) and `features`; the runtime also reads `settings` (schema for `zetacode plugin config`) and `locales` (message catalogues for `ctx.t()`, see below). `tools`, `hooks`, and `commands` manifest keys are resolved by `resolvePluginToolPaths`/`resolvePluginHookPaths`/`resolvePluginCommandPaths`, but nothing in the product calls them — a plugin contributes its tools/commands/hooks by registering them from an `extensions` module. `skills` is likewise **not** an implemented manifest key: a plugin's skills are found by directory convention (`<plugin>/skills/<name>/SKILL.md`), which is why the official plugin's `"skills": ["./skills"]` entry is inert but its skill still loads.

### Plugin i18n: `ctx.t()`

A plugin ships message catalogues as flat `Record<string, string>` JSON files and declares them in its manifest:

```json
{
	"name": "@linxiraos/example-plugin",
	"version": "1.0.0",
	"zeta": {
		"version": "1.0.0",
		"extensions": ["./index.ts"],
		"locales": { "zh": "locales/zh.json", "en": "locales/en.json" }
	}
}
```

```json
// locales/zh.json
{ "greeting": "你好", "farewell": "再见" }
```

- `locales` maps the host languages (`zh`, `en`) to paths relative to the plugin root. A path that is not a string is a manifest error: the loader reports `` `locales.zh` must be a string path to a JSON catalogue, got number `` and ignores the declaration. Unsupported language tags are rejected the same way.
- When `locales` is absent, the loader probes the conventional `locales/zh.json` and `locales/en.json` for each language, matching the official plugin template. A per-language declaration overrides that language's conventional path.
- The files are read once per plugin and cached with plugin discovery. Malformed JSON, a non-object root, or a non-string value is logged as a warning and that catalogue is skipped; the plugin still loads.
- Every extension loaded from the plugin gets `ctx.t(key, fallback?)` in event handlers, tool `execute`, commands, and shortcuts. The catalogue is the **owning plugin's**: a second plugin's catalogues never leak into the first extension's context. Loose extensions (`settings.extensions`, `-e`, inline factories) have no catalogue.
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

Flags: `--json`, `--dry-run` (install/uninstall/link), `--force` (install), `--scope user|project`, `-l`/`--local`.

`zetacode plugin` with no subcommand lists plugins. `zetacode plugin --help` prints the same summary. Bare words like `marketplace` or `uninstall` are not top-level commands and print a hint pointing at `zetacode plugin …` (see [`cli-reference.md`](./cli-reference.md#subcommands)).

### The built-in `official` catalog

Every install ships a built-in marketplace named `official`, derived from the
`plugin.json` manifests of the plugins bundled with the product (a plugin joins
it by declaring `"distribution": "bundled"`). The catalog can be empty; Zeta no
longer bundles a default official plugin. `pi-messenger` and `example-panel`
are optional/manual installs:

```
$ zetacode plugin marketplace
Marketplaces:

  official  builtin:official  (built-in)

$ zetacode plugin discover
Available Plugins:

  pi-messenger@1.4.7  installed, disabled  (@linxiraos/pi-messenger)
    Inter-agent messaging and file reservation system for pi coding agent
```

The official plugins arrive **installed but disabled**: the first `plugin list`,
`plugin discover`, or `plugin enable` copies each one into the plugin cache and
records it in `installed_plugins.json` with `enabled: false` — offline, from the
sources shipped in the package. Nothing turns them on:

```
$ zetacode plugin list
Marketplace Plugins:

⦸ pi-messenger@official (1.4.7) (user)

Enable one with: zetacode plugin enable pi-messenger@official
$ zetacode plugin enable pi-messenger
✔ Enabled pi-messenger@official
```

Enabling is per entry and explicit; there is no approval prompt and no automatic
enable. The pass is recorded once per plugin in `.official-plugins-seeded.json`
next to the registry, so an official plugin you uninstall stays uninstalled, and
a plugin added to the official set in a later release is seeded on the next run.
`official` is reserved: `plugin marketplace add` cannot create a marketplace by
that name, and `plugin marketplace remove official` is rejected. Community
marketplaces added with `plugin marketplace add <source>` behave exactly as
before, and a catalog you add yourself still lists after the built-in one.

### Local paths: `link` vs `install`

`plugin install` classifies its argument, and a relative path is only recognized as a local directory when it starts with `./` (or `../`, `/`, `~`). `plugin link` takes a plain relative path. So both of these work:

```bash
zetacode plugin link ./plugins/official/pi-messenger
zetacode plugin install ./plugins/official/pi-messenger
```

but a bare relative path is classified as an npm package name and fails:

```
$ zetacode plugin install plugins/official/pi-messenger
✘ Failed to install plugins/official/pi-messenger: Error: Invalid package name: plugins/official/pi-messenger
```

Both forms symlink the directory into `node_modules` (so source edits show up without reinstalling) and record `enabled: true` in `zeta-plugins.lock.json`. `--dry-run` prints `[dry-run] Would link ./plugins/official/pi-messenger`.

### Enable, disable, and the name you must use

`enable`/`disable` look the plugin up in the runtime config by its **recorded key**, which for npm/link installs is the package name (`@linxiraos/pi-messenger`) and for marketplace installs is `name@marketplace`. A bare name is resolved when exactly one installed marketplace supplies it — `plugin enable pi-messenger` reaches `pi-messenger@official` — and refused when several do (qualify it then). A name that matches nothing fails:

```
$ zetacode plugin enable unknown-plugin
✘ Failed to enable unknown-plugin: Error: Plugin unknown-plugin not found in runtime config
```

`zetacode plugin list` prints exactly the token to use (`@linxiraos/pi-messenger`, or `pi-messenger@local-test`). Disabling is persisted in `zeta-plugins.lock.json` and takes effect on the next discovery pass — the plugin's skills and extension modules stop being discovered:

```
$ zetacode plugin disable @linxiraos/pi-messenger
✔ Disabled @linxiraos/pi-messenger
$ zetacode skills list . | cut -f1
docx pdf pptx semantic-compression system-prompts tool-prompt-optimization xlsx
$ zetacode plugin enable @linxiraos/pi-messenger
✔ Enabled @linxiraos/pi-messenger
$ zetacode skills list . | cut -f1
docx pdf pi-messenger-crew pptx semantic-compression system-prompts tool-prompt-optimization xlsx
```

## Scopes

| Install route                              | User scope | Project scope     |
| ------------------------------------------ | ---------- | ----------------- |
| npm package, `github:`/git URL             | always     | —                 |
| local directory (`link`, `install ./path`) | always     | —                 |
| `name@marketplace`                         | default    | `--scope project` |

`--scope` is silently ignored (with a warning) for anything that is not a marketplace install:

```
$ zetacode plugin install --scope project plugins/official/pi-messenger
Warning: --scope is only supported for marketplace installs (name@marketplace). Ignoring for plugins/official/pi-messenger.
```

A project-scope marketplace install lands in `<project>/.zeta/plugins/` and **shadows** a user-scope install of the same plugin; `zetacode plugin list` marks the loser:

```
Marketplace Plugins:

  pi-messenger@local-test (1.2.1) (project)
  pi-messenger@local-test (1.2.1) (user) [shadowed]
```

When a plugin is installed in both scopes, `enable`/`disable`/`uninstall` require `--scope`:

```
$ zetacode plugin disable pi-messenger@local-test
✘ Failed to disable pi-messenger@local-test: Error: Plugin "pi-messenger@local-test" is installed in both user and project scope. Use --scope user or --scope project to specify which to modify.
```

### Project-level overrides for npm/link plugins

npm and linked plugins have no project-scope install, but a project can still disable one or pin its feature set in `<project>/.zeta/plugin-overrides.json`:

```json
{ "disabled": ["@linxiraos/pi-messenger"] }
```

Inside that project the plugin is skipped by discovery (and shown as `⦸` by `zetacode plugin list`); elsewhere it stays enabled. Removing the file restores it.

## `--plugin-dir`

`--plugin-dir <path>` (repeatable) adds a local plugin directory to discovery for **that one invocation** without installing it:

```bash
zetacode --plugin-dir ./plugins/official/pi-messenger skills list .
```

It builds a synthetic root (`<name>@__local__`, origin `plugin-dir`, name read from `.claude-plugin/plugin.json` or the root `plugin.json`) at the highest discovery precedence, so its `skills/` (and other sibling directories that the `claude-plugins` provider handles) are discovered for the session. Two limits, both observed:

- Only a **real session** honors it. The management subcommands do not read the flag: `zetacode --plugin-dir ./plugins/official/pi-messenger skills list .` prints the same skill list as without the flag, and `zetacode plugin list` never sees the directory. Verify it in a session (`zetacode --plugin-dir <path> -p "…"`, or the TUI's `/extensions`), not with `skills list`.
- A `--plugin-dir` root does **not** contribute `package.json#extensions` modules: installed-plugin extension entries come from `getAllPluginExtensionPaths`, which only walks installed plugins. To get a plugin's tools/commands/hooks, install it (`plugin link` / `plugin install`) instead.

## How enabled plugin content reaches a session

An enabled plugin contributes through two independent channels:

1. **Directory convention.** The plugin's package directory is an extension-package root, so the sibling directories are scanned: `skills/<name>/SKILL.md` (verified end-to-end), and — per `packages/coding-agent/src/discovery/zeta-plugins.ts` — `hooks/pre/`, `hooks/post/`, `commands/`, `rules/`, `prompts/`, `tools/`, `.mcp.json`. Skills only load from an immediate child directory; `pi-messenger`'s `skills/pi-messenger-crew/SKILL.md` is what shows up as the `pi-messenger-crew` skill.
2. **`extensions` entry points.** Each `extensions` path is imported as an extension module and its default factory registers tools, slash commands, hooks, renderers, and shortcuts. A failure to import one module does not stop other plugins from loading, but it does mean _none_ of that plugin's registered surface exists — the plugin stays listed as installed while contributing nothing, and only the extension-error list says why. `zetacode plugin doctor` checks that each declared entry exists on disk, not that it imports.

The provider that serves channel 1 for installed plugins is `zeta-plugins` (priority 90, formerly `zeta-plugins`); `--plugin-dir` and marketplace-registry roots are served by `claude-plugins` (70); a root `plugin.json` with the Agent Plugins `$schema` hands `skills/` and `mcp.json` to `agent-plugins` (75). See [`skills.md`](./skills.md#built-in-skill-providers-and-precedence) for the full skill precedence table.

Refresh behavior after a change: `/reload-plugins` re-runs discovery for skills, task agents, and slash commands in a live TUI session; a newly installed extension module's tools/hooks need a session restart. Same rule as marketplace installs — see [`marketplace.md`](./marketplace.md).

### Verifying what a session loaded

- `zetacode skills list .` — the skills a session started in `.` resolves, with warnings. This is the quickest end-to-end check that a plugin is actually active.
- `zetacode plugin list` / `zetacode plugin doctor` — install state and manifest/entry health (doctor checks that each `extensions` entry exists on disk).
- `zetacode plugin list --json` — the resolved plugin records including `storage.dataDir`/`cacheDir`/`stateDir`.
- In-session `/extensions` shows the contributing providers for each capability.

## Desktop and web UI

The Web UI's development is currently deferred (the package ships a placeholder
page); the desktop shell and the future Web UI reach plugins over the same
gateway route (`packages/coding-agent/src/server/web-gateway/plugins.ts`; the bundled Next.js UI in the installed app fetches `GET /api/plugins?cwd=…` and posts actions to the same path). Verified against a running instance:

```
$ curl -s "http://127.0.0.1:43143/api/plugins?cwd=$PWD"
{"packages":[],"totals":{"extensions":0,"skills":0,"prompts":0,"themes":0},"diagnostics":[]}
```

This surface is **the extension-package model, not the Zeta-plugin model**: `GET` lists the paths in `settings.extensions` plus runtime extension packages, and `POST` accepts `{ action: install | remove | update | disable | enable, source, scope, cwd }`, which writes `settings.extensions` / `settings.disabledExtensions`. There is no gateway surface for npm plugins, the plugin lockfile, marketplace installs, or `name@marketplace` — those are CLI-only. Consequences observed while exercising it:

- A configured package is reported with `status: "installed"`/`"loaded"` and resource counts. `DefaultPackageManager.resolve()` (`packages/coding-agent/src/extensibility/legacy-pi-coding-agent-shim.ts:857`) returns `skills: []`, `prompts: []`, `themes: []` unconditionally, so only **extension modules** can ever be counted.
- Configuring a plugin **directory** reports `counts` all zero and `resources: []`, because resource keys are matched against the configured path exactly. Configuring the module **file** (`…/pi-messenger/index.ts`) reports `extensions: 1`. Practical upshot: point the desktop at an extension module, not a package directory, if you want the count to be non-zero.

`settings.extensions` is read by discovery in a _separate_ process, so a package installed from the desktop UI shows up in the next `zetacode` session (a fresh process), not necessarily in the desktop's own process.

## Known issues

Verified against this tree; each is reported rather than worked around here.

1. **The plugin's `skills` manifest key is not implemented**, so `"skills": ["./skills"]` in `pi-messenger`'s `package.json` is decorative; the skill loads from the `skills/` directory convention instead.

2. **A lockfile entry without a `package.json` dependency and without a symlink is skipped** as stale (`loader.ts:229-231`), so an npm-installed plugin whose dependency entry was removed silently stays unloaded while `zeta-plugins.lock.json` still records it.

3. **The pre-rename lockfile is not read.** Only `zeta-plugins.lock.json` is read; an old `zeta-plugins.lock.json` is inert and ignored.

## The lockfile name

The plugin lockfile is `zeta-plugins.lock.json` in every scope. It carries
per-plugin runtime state (enabled flag, feature selection, versions).

- Only `zeta-plugins.lock.json` is read. The pre-rename `zeta-plugins.lock.json`
  is not consulted.
- Every writer targets the canonical name, so `zetacode plugin link/install/
enable/disable/config` and marketplace installs all record into
  `zeta-plugins.lock.json`.
- Nothing needs to be done by hand. A tree that still holds only the legacy file
  lists and loads its plugins normally; the next session migrates it.

This also means the file a user sees after `zetacode plugin link ./plugins/official/pi-messenger`
is `~/.zeta/plugins/zeta-plugins.lock.json`:

```json
{
	"plugins": {
		"@linxiraos/pi-messenger": {
			"version": "1.2.1",
			"enabledFeatures": null,
			"enabled": true
		}
	},
	"settings": {}
}
```

## Agent-facing tools

A main-agent session also gets two built-ins that wrap the manager described above; subagents never receive either one (the plan gate rejects them at `taskDepth > 0` and each tool re-checks at execution time):

- [`tools/plugin-manager.md`](./tools/plugin-manager.md) — `plugin_manager`: `list`, `install` (local path or package/git spec), `uninstall`, `set_enabled`.
- [`tools/plugin-inspect.md`](./tools/plugin-inspect.md) — `plugin_inspect`: manifest identity, features, capabilities, resolved entries, dependencies, settings schema, and static validation errors without importing plugin code.

Both report `restart-required` for mutations: the plugin surface is collected at session start, and only the discovery channels (skills, task agents, slash commands) refresh without a restart.

## Agent-authored development plugins

A main agent can create and load a plugin without touching the repository or
global settings. The lifecycle lives entirely in the user's agent directory:

```text
<agentDir>/plugins-dev/<session-id>/<plugin-name>/
  package.json   # zeta manifest: extensions: ["./index.ts"]
  plugin.json    # optional catalogue: id, pages, declarative panels
  index.ts       # extension factory
  pages/…        # optional .html pages declared by plugin.json
```

The `plugin_manager` tool exposes only the agent side: `scaffold`, `validate`,
`load_dev`, `reload`, `list_dev`, and `discard`. They work in an interactive
main session; print, RPC, headless, and subagent sessions refuse. Files are
created, replaced, and removed only under the session's dev root; names, manifest
entries, and relative imports are checked both lexically and after `realpath`,
so a junction or symlink that escapes the plugin root is rejected. `load_dev`
binds the module into the live extension runner, so its tools and commands join
the same session. The manifest must declare at least one `extensions` entry:
`tools`/`hooks` are installed-plugin providers, not dev entries, and `validate`
rejects a tools/hooks-only package instead of passing it to `load_dev`. After an
edit, `reload` (or the automatic end-of-turn check) re-imports the module and
removes the previous runner registration; if the new version fails to import or
validate, the previous registrations stay live.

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

`promote` validates the dev package, copies it to
`~/.zeta/agent/plugins/<name>` (staging directory then rename), and refuses to
replace an existing copy unless `--force` is given. `export` copies the same
validated tree to a directory you name. `dev cleanup` removes session
directories untouched for seven days; the current session is never removed.

The development root is scratch, not an install: it has no lockfile entry, does
not change `settings.extensions`, and does not survive cleanup unless promoted.
Plugin code runs with the session's own permissions (YOLO is still the default);
the lifecycle adds no new approval mode, sandbox, or install path.

## See also

- [`writing-a-plugin.md`](./writing-a-plugin.md) — authoring a plugin: manifest, tools, declarative panels, web pages, locales
- [`tools/plugin-manager.md`](./tools/plugin-manager.md) — `plugin_manager` lifecycle tool
- [`tools/plugin-inspect.md`](./tools/plugin-inspect.md) — `plugin_inspect` manifest inspector
- [`plugins/pi-messenger.md`](./plugins/pi-messenger.md) — activating the official plugin, with the commands and output of a working install
- [`marketplace.md`](./marketplace.md) — catalogs, `name@marketplace`, scopes, upgrade rules
- [`extension-loading.md`](./extension-loading.md) — extension-module discovery and resolution order
- [`extensions.md`](./extensions.md) — writing an extension module (`registerTool`/`registerCommand`)
- [`skills.md`](./skills.md) — skill providers and precedence
- [`hooks.md`](./hooks.md) — hook discovery layout
