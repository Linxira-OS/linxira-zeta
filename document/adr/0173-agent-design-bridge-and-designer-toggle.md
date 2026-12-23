# 0173. Agent-callable OpenDesign bridge switch, discoverable `design` tool, and designer preset toggle

- **Status:** Accepted
- **Date:** 2026-12-20
- **Deciders:** Zeta owner (direction; implementation choices delegated to the agent)
- **Links:** [ADR-0172](0172-builtin-mcp-presets-on-demand-exposure.md), [Design bridge](../../docs/design.md), [design tool](../../docs/tools/design.md), [mcp_manage](../../docs/tools/mcp_manage.md), [manage_agent](../../docs/tools/manage-agent.md), [Settings](../../docs/settings.md), [Zeta features](../../docs/zeta-features.md)

## Context

ADR-0172 made MCP presets (StyleKit), on-demand MCP exposure, and the small profile-exempt discoverable `mcp_manage` tool available so the agent can configure MCP/CLI integrations itself without dumping schemas or adding an approval layer beyond normal tool approval/YOLO. The OpenDesign workspace bridge and the `designer` agent preset were still only operator-driven:

- `.zeta/design.yml` could only be toggled with `/design enable|disable`; the agent had no discoverable way to inspect or switch the workspace bridge, and `design` was registered as `loadMode = "essential"`, shipping its schema top-level whenever enabled even though the rest of Zeta's progressive disclosure convention mounts rare tools behind tool commands or `xd://`.
- `manage_agent` could create presets/groups after host confirmation but could not enable/disable an existing preset (`designer` is shipped bundled, so it cannot be created again) or adjust group membership; toggling `designer` required manual settings edits to `task.disabledAgents`.
- Existing `design` custom-tool registration already honored `tools.disabled` at startup and live reconcile, but the agent switch needed to share the slash command's validated marker writer, live activation, and disable cleanup (closing the cached OpenDesign MCP child) rather than duplicating it.

## Decision

1. **One small management surface; no new top-level tool.** Extend the existing discoverable, profile-exempt, top-level-only `mcp_manage` tool with typed OpenDesign workspace actions: `design_status` (read), `design_enable` (write), and `design_disable` (write). The schema and prompt remain small; status returns config/status fields and counts only, never raw OpenDesign MCP tools/schemas. StyleKit MCP configuration remains separate from the OpenDesign bridge. Normal approval/YOLO rules apply — there is no extra host confirmation layer.
2. **Shared lifecycle, one workspace switch.** Extract the `/design` enable/disable path into `design/lifecycle.ts` and route both `/design` and `mcp_manage` through it. Enabling writes only `.zeta/design.yml` through the existing validated writer (canonical `od` defaults when absent, preserving existing custom `cli`/`mcp` command and args), reconciles the live tool registry, and probes status. Disabling writes `enabled: false`, closes the cached OpenDesign MCP child for the workspace, and reconciles the live tool registry. Invalid config fails closed with a clear error.
3. **Progressive `design` exposure and absolute `tools.disabled`.** Change the `design` custom tool from `loadMode = "essential"` to `"discoverable"` so it appears as a one-line catalog/command (`design --help`) or `xd://design` device (docs + schema loaded on demand) instead of a top-level schema; with both `tools.commands` and `tools.xdev` off it falls back top-level as intended. `tools.disabled: ["design"]` is enforced when building the settings-gated custom tool list and on live settings reconcile (removing and restoring the tool without restart); the agent enable action reports when `tools.disabled` blocks the tool. `xd://` resolution resolves command-mounted/enabled tools to their docs/schema on demand.
4. **Member-preserving `manage_agent` toggle actions.** Add `set_enabled` and `set_group` to `manage_agent` for existing presets discovered via agent discovery, keeping `create_preset`/`create_group` behavior unchanged. `set_enabled` writes only that preset's membership in `task.disabledAgents` (using the settings member-write path plus an overlay-safe live reflection) so unrelated disabled agents and concurrent persisted edits are preserved; no preset file is rewritten. `set_group` sets exact `groups` or add/removes one `group` (`member`), validates every id against built-in plus discovered project/user groups, patches editable files in place or writes a project override for bundled/plugin presets, and refreshes agent discovery. Both actions validate the target preset/group against discovery before any UI/write and keep `manage_agent`'s explicit host confirmation pattern; a normal top-level session with UI can therefore enable/disable `designer`.
5. **Bounded docs/tests/contract.** Document the actions in design/tool/settings/features docs and add ADR-0173; tests cover agent enable/disable/reconcile, discoverable presentation/`xd://design`, disabled registration/live restore, child closure, shared slash behavior, profile-exempt removal, and member/group preservation.

## Consequences

- The agent can configure OpenDesign and toggle the bundled `designer` preset from a normal top-level session without context dumps, raw OpenDesign schemas, or a new tool; `tools.profile`/`tools.disabled`, YOLO/approval, and host confirmation contracts stay consistent.
- `design` no longer consumes a top-level schema by default; users of `tools.commands`/`tools.xdev` discover it via the existing catalog/device conventions, and both-off sessions keep the top-level fallback.
- `.zeta/design.yml` remains the only workspace switch; StyleKit and OpenDesign remain separate. The `xd://` protocol handler is registered again for session fallback resolution, and custom configuration in the marker survives toggles.
- `manage_agent` mutations (including `set_enabled`/`set_group`) still require the host UI confirmation; headless sessions without UI do not register the tool, which is the existing `manage_agent` boundary.

## Alternatives

- **Add a separate `workspace_feature` tool:** rejected for now; extending the existing profile-exempt discoverable `mcp_manage` keeps one small management entry and avoids adding a built-in name or tier surface.
- **Put OpenDesign toggle into MCP config/StyleKit:** rejected; the bridge stays a workspace-local `.zeta/design.yml` switch with its own single `design` tool, never a global MCP registration.
- **Write `role`/agent override files for `designer` enable/disable:** rejected; `task.disabledAgents` is the existing member-preserving setting, and bundled presets should not be copied just to toggle availability.
- **Require a new confirmation form for agent design enable/disable or make `design` essential again:** rejected; the user asked for agent self-configuration under existing approval/YOLO rules and progressive disclosure consistency.

## Links

- [Design bridge](../../docs/design.md), [design tool](../../docs/tools/design.md), [mcp_manage](../../docs/tools/mcp_manage.md), [manage_agent](../../docs/tools/manage-agent.md), [Settings](../../docs/settings.md), [Zeta features](../../docs/zeta-features.md)
- [ADR-0172](0172-builtin-mcp-presets-on-demand-exposure.md)
- [Design lifecycle](../../packages/coding-agent/src/design/lifecycle.ts), [mcp_manage tool](../../packages/coding-agent/src/tools/mcp-manage.ts), [design tool](../../packages/coding-agent/src/design/tool.ts), [manage_agent tool](../../packages/coding-agent/src/tools/manage-agent.ts), [SDK wiring](../../packages/coding-agent/src/sdk.ts)
- [Design bridge tests](../../packages/coding-agent/test/design-bridge-agent.test.ts), [manage_agent tests](../../packages/coding-agent/test/tools/manage-agent.test.ts), [tools.disabled tests](../../packages/coding-agent/test/tools-disabled-all-families.test.ts)
