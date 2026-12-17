# 0158. Built-in example plugin enables agent self-extension; retire pi-messenger

- **Status:** Accepted
- **Date:** 2026-12-17
- **Deciders:** Zeta owner (directed removal of pi-messenger and the built-in self-evolution example plugin, 2026-12-17)
- **Supersedes:** [0003](0003-team-core-vs-pi-messenger.md) for the official-plugin/pi-messenger status; keeps Team core ownership intact
- **Links:** [Plugin system](../plugin-system.md), [plugins docs](../../docs/plugins.md), [built-in catalog](../../packages/coding-agent/src/extensibility/plugins/marketplace/builtin-catalog.ts), [plugin dev runtime](../../packages/coding-agent/src/extensibility/plugins/dev/runtime.ts), [creator skill](../../skills/official/creator/SKILL.md)

## Context

The owner ruled that Zeta has no "official plugin" program: `pi-messenger` was
the only plugin historically called official, it is abandoned, and every trace
of it must leave the repository, build, npm publish leg, and release chain.
The `example-panel` plugin is not an official plugin and must stay: it is the
built-in self-evolution example, shipped with the `@linxiraos/zeta` npm package
and with the matching compiled `zetacode` binary that Terminal releases carry.
Its purpose is not just teaching: an agent can inspect/adapt it and use the
plugin development tools to add its own tools and slash commands so the harness
fits the user's actual workflow.

At the time of the decision the plugin tools (`plugin_manager`,
`plugin_inspect`) existed as source files but were not registered in the builtin
tool registry; the development runtime was not wired into `ToolSession`; ACP
sessions (used by Terminal) could not run the dev lifecycle; generated dev
scaffolds registered a tool but no slash command; and `compile-binary.ts` (the
release/Terminal binary build) embedded neither the official skills prompt pack
nor plugin sources. The built-in catalog itself was named `official` and had no
source embedding for standalone binaries.

## Decision

1. **No official plugins.** Remove the `official` marketplace/category and
   publish leg. The bundled catalog is named `builtin`; a plugin joins it only
   by declaring `"distribution": "bundled"` in `plugin.json`. The only bundled
   plugin is `example-panel`, moved to `plugins/examples/example-panel` with
   `category: "example"` and no standalone npm package.
2. **Completely retire `pi-messenger`.** Delete its source and docs, remove its
   publish script/job/CI surface, remove it from the runtime version group,
   build/test/release scripts, brand sentinels, and active documentation. Old
   ADRs and changelog entries remain historical records only.
3. **Ship the built-in example in npm and in compiled binaries.** Bump
   `scripts/builtin-plugins.ts` to emit manifest snapshots and full base64
   source payloads; `bundle-dist.ts` ships `dist/builtin-plugins/` and embeds
   both payloads; `compile-binary.ts` and `build-zeta-binary.ts` embed the
   plugin manifests/sources and the official skills payload (including the
   `creator` skill prompt). The Terminal release builds `dist/builtin-plugins/`
   and passes it to `package-terminal-mygo.ts`, which carries it beside
   `zetacode` under `dist/builtin-plugins/`. Runtime seeding is offline,
   content-addressed, and installs `example-panel@builtin` disabled.
4. **Make self-extension live in main sessions.** Register `plugin_manager` and
   `plugin_inspect` as builtin tools (main-agent only; default `full` profile).
   Wire `DevPluginRuntime` into `ToolSession` for interactive TUI and ACP
   sessions; enable ACP via `enableDevPlugins: true`. `scaffold` writes a
   read-only example tool and a `/<name>` slash command; `load_dev`/`reload`/
   `discard` notify TUI/ACP/RPC command pickers through the existing
   command-metadata channel so newly registered slash commands become visible
   immediately. The `creator` skill and `plugin_manager` tool prompt document the
   self-evolution workflow and point at the bundled `example-panel` reference.

## Consequences

- `plugin list`/`discover`/seed IDs use `example-panel@builtin` and the marker
  is `.builtin-plugins-seeded.json`; no `official` catalog or `@official` IDs.
- An npm or Terminal install works offline: sources come from
  `dist/builtin-plugins/` or the embedded payload seeded under the agent dir.
- A main agent in TUI or Terminal/ACP can scaffold, edit, validate, load,
  reload, and discard session-local plugins; tools and slash commands are live
  without a restart, while installed-plugin mutations still report
  `restart-required`.
- Terminal releases carry the matching `zetacode` binary plus the built-in
  plugin sidecar; binary-only copies still seed from the embedded payload.
- `pi-messenger` no longer has build, publish, test, or docs paths.

## Alternatives

- **Keep the official plugin infrastructure for future first-party plugins:**
  rejected by the owner; only a built-in self-evolution example remains, and the
  catalog is renamed to avoid claiming an official plugin program.
- **Ship `example-panel` only as a release zip/teaching asset:** rejected; the
  agent must have it built into npm and the Terminal binary as a live reference
  and self-extension entry point.
- **Leave `plugin_manager` unwired or TUI-only:** rejected; Terminal chats run
  through ACP and the agent must be able to extend itself there too.

## Links

- [ADR-0003](0003-team-core-vs-pi-messenger.md) — historical Team-vs-messenger split
- [Plugin system](../plugin-system.md)
- [plugins runtime docs](../../docs/plugins.md)
- [Built-in catalog source](../../packages/coding-agent/src/extensibility/plugins/marketplace/builtin-catalog.ts)
- [Built-in packaging script](../../packages/coding-agent/scripts/builtin-plugins.ts)
- [Plugin dev scaffold](../../packages/coding-agent/src/extensibility/plugins/dev/manifest.ts)
- [creator skill](../../skills/official/creator/SKILL.md)
- [Terminal packager](../../scripts/package-terminal-mygo.ts)
