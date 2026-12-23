# 0189. Built-in Sculta MCP preset and agent-toggleable modeling setup

- **Status:** Accepted
- **Date:** 2026-12-22
- **Deciders:** Zeta owner (requested built-in Sculta modeling preset with user-visible install/switch and agent-controlled enablement, 2026-12-22); implementation boundaries recorded by the implementing agent
- **Supersedes:** decision 4 and the no-built-in-MCP-preset/no-auto-install-from-preset clauses of [ADR-0176](0176-sculta-3d-modeling-integration.md) for Sculta only
- **Links:** [ADR-0176](0176-sculta-3d-modeling-integration.md), [ADR-0172](0172-builtin-mcp-presets-on-demand-exposure.md), [ADR-0173](0173-agent-design-bridge-and-designer-toggle.md), [MCP configuration](../../docs/mcp-config.md), [mcp_manage](../../docs/tools/mcp_manage.md), [Design bridge](../../docs/design.md), [Settings](../../docs/settings.md), [Zeta features](../../docs/zeta-features.md)

## Context

ADR-0176 added the bundled `modeler` task-contract preset and kept Sculta outside MCP presets because it is an external GPL-3.0-or-later tool. The owner has now asked to put Sculta in the modeling/modeler position with a closed loop: users see an install switch, and the top-level agent can decide to install/enable it when modeling is requested. Designer already has its own companion MCP preset (`stylekit`) and bridge (`design`); Sculta needs the same first-class opt-in door rather than manual `mcp.json` editing.

Upstream `sculta-3d` (verified 0.4.7) exposes a local stdio MCP server (`sculta-mcp`) with four tools (`eval`, `inspect`, `tx`, `export`; about 900 o200k tokens of schema) via `npx -y -p sculta-3d@0.4.7 sculta-mcp`. It requires Node/npm, has no API key or auth, and can write scene exports into the workspace. Enabling a built-in stdio preset therefore triggers an explicit runtime `npx` fetch; Zeta still does not vendor or distribute Sculta.

## Decision

1. **Built-in Sculta MCP preset.** Add `sculta` to `MCP_PRESETS` with server name `sculta`, `mcp.presets.sculta` boolean setting (default `false`, Tools → Discovery & MCP, zh/en copy, user/global only), fixed stdio config `npx -y -p sculta-3d@0.4.7 sculta-mcp`, 120s timeout, `instructions: false`, and `toolExposure: "all"`. The fixed version pin avoids silent upstream drift; updating the upstream version is an explicit preset edit. A same-named user/project server or equivalent connection shadows the preset. A same-named user override can pin a native `sculta-mcp` binary.
2. **Immediate four-tool exposure for modeling workers.** Sculta's four tools are exposed directly when the preset is enabled, unlike StyleKit's `on-demand` mode. The schema budget is small, and subagent MCP proxies filter out `on-demand` tools while top-level `mcp_manage` is not available to workers; `toolExposure: "all"` is required so `modeler` workers actually see `mcp__sculta_*` after the user or top-level agent enables the preset. `tools.disabled`, normal approval/YOLO rules, and `mcp_manage describe` (at most one schema) remain in force. The preset stays default-off and opt-in.
3. **One existing management surface.** Reuse the existing built-in preset lifecycle: settings checkbox, `/mcp preset list|install|uninstall|show`, `/mcp enable|disable|remove`, `/extensions`, CLI, and `mcp_manage` (`presets`/`status`/`describe`/`install`/`enable`/`disable`/`remove`). The top-level agent may enable `sculta` via `mcp_manage` when the user asks for 3D modeling (normal approval/YOLO, no extra confirmation layer); users can toggle the setting directly. Built-in presets never write `mcp.json`; project settings cannot auto-enable them. Preset toggles reconcile only `mcp-presets` servers, and the SDK listens for both `mcp.presets.stylekit` and `mcp.presets.sculta`.
4. **Generalize preset tool metadata.** `McpPresetTool.readOnly` becomes a boolean; `McpPresetView.readOnly` is true only when every advertised tool is read-only. Sculta marks `inspect` read-only and `eval`/`tx`/`export` non-read-only; descriptions expose the real metadata. Listing copy and install messages no longer hard-code "read-only tools" or "on-demand" for every preset.
5. **Explicit GPL/install boundary.** Zeta still does not vendor, copy, or redistribute Sculta code, assets, or prompt material and adds no npm dependency. The built-in preset is an explicit user/agent opt-in whose fixed `npx` command may fetch the upstream GPL-3.0-or-later package at runtime; enabling it is the license/installation decision. The `modeler` task contract may use available `mcp__sculta_*` tools or an installed `sculta` CLI, but workers never run their own installers or bootstrap commands and never copy Sculta material into Zeta. The OpenDesign bridge and StyleKit remain separate.
6. **Docs, ADR index, ledger, and tests.** Document the preset in MCP configuration, settings, tools, features, design, agent hub, and task-agent-discovery docs; record REQ-273; cover defaults, setting visibility, stdio config propagation, non-read-only metadata, no `mcp.json` writes, project-layer refusal, shadowing, CLI/ACP/TUI/mcp_manage toggles, and the modeler contract.

## Consequences

- Sculta is now discoverable and reversible from the same settings/preset surfaces as StyleKit; the default-off switch and project-layer refusal prevent accidental auto-enable or workspace shadow writes.
- Enabling it requires Node/npm and may download `sculta-3d@0.4.7` on first connect; disabling disconnects the server without touching workspace files. The preset carries no credentials and adds no npm dependency or vendored GPL files to Zeta.
- Once connected, four modeling tools appear directly (including in modeler worker sessions), so the modeling loop works without per-tool admission; the tradeoff is a small (~900 token) schema budget when the preset is enabled, mitigated by being default-off.
- The preset metadata now honestly distinguishes read-only from mutating tools; future presets are not forced to claim read-only.
- ADR-0176 remains in force for the modeler preset, verification requirements, workspace containment, and GPL copying ban; only its no-built-in-preset/no-auto-install-from-preset clauses are superseded for this opt-in Sculta preset.

## Alternatives

- **Use the remote `https://wrong.systems/mcp` server as the preset:** rejected; it is a broader wrong.systems stack that exposes edge evaluation helpers rather than Sculta's four local `sculta-mcp` tools (`inspect`/`tx`/`export` and workspace exports).
- **Keep `toolExposure: "on-demand"` like StyleKit:** rejected; worker sessions cannot admit on-demand tools and do not receive `mcp_manage`, so modeler workers would never see the modeling tools. Four tools are small enough for opt-in immediate exposure.
- **Auto-enable Sculta at startup or bake it into the modeler preset:** rejected; it would install/fetch GPL software without an explicit user/agent decision and add cost to every modeling session.
- **Write `sculta` into `mcp.json` on install:** rejected; the setting-based preset stays reversible, shadowable by user config, and consistent with StyleKit.
- **Vendor or copy Sculta code/assets into Zeta:** rejected; GPL-3.0-or-later external material stays outside the tree.
- **Unpinned `sculta-3d` latest:** rejected for a built-in preset; pinning `0.4.7` avoids silent upstream changes, and users can still override with a same-named server.

## Links

- [ADR-0176](0176-sculta-3d-modeling-integration.md), [ADR-0172](0172-builtin-mcp-presets-on-demand-exposure.md), [ADR-0173](0173-agent-design-bridge-and-designer-toggle.md)
- [MCP configuration](../../docs/mcp-config.md#built-in-mcp-presets), [mcp_manage](../../docs/tools/mcp_manage.md), [Settings](../../docs/settings.md), [Zeta features](../../docs/zeta-features.md), [Design bridge](../../docs/design.md#3d-modeling-external-sculta), [Agent Hub](../../docs/agent-hub.md), [Task agent discovery](../../docs/task-agent-discovery.md)
- [Preset catalog](../../packages/coding-agent/src/mcp/presets.ts), [preset discovery provider](../../packages/coding-agent/src/discovery/mcp-presets.ts), [shared management](../../packages/coding-agent/src/mcp/management.ts), [SDK wiring](../../packages/coding-agent/src/sdk.ts), [modeler task contract](../../packages/coding-agent/src/prompts/agents/modeler.md)
- [Preset tests](../../packages/coding-agent/test/mcp-presets.test.ts), [mcp_manage tests](../../packages/coding-agent/test/mcp-manage.test.ts), [preset command tests](../../packages/coding-agent/test/mcp-command-preset.test.ts), [modeler contract tests](../../packages/coding-agent/test/task/agent-groups.test.ts)
