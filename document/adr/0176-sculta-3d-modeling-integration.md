# 0176. External Sculta 3D modeling and the bundled `modeler` preset

- **Status:** Accepted
- **Date:** 2026-12-20
- **Deciders:** Zeta owner (direction; implementation choices delegated to the agent)
- **Superseded by:** [0189](0189-sculta-mcp-preset.md) for decision 4 (built-in MCP preset) and the no-auto-install-from-preset clause of decision 3
- **Links:** [ADR-0147](0147-agent-presets-and-groups.md), [ADR-0173](0173-agent-design-bridge-and-designer-toggle.md), [Design bridge](../../docs/design.md), [Agent Hub](../../docs/agent-hub.md), [Zeta features](../../docs/zeta-features.md)

## Context

Sculta/design research identified 3D modeling as an opt-in design-adjacent capability alongside the bundled `designer` preset. Sculta is an external tool distributed under GPL-3.0/GPL-3.0-or-later with a local CLI (`sculta`) and MCP server (`sculta-mcp`). Zeta must not absorb Sculta code, assets, or prompt material into its tree, imply that Zeta distributes or installs Sculta, or silently turn an external GPL tool into an integrated dependency.

The enhanced Vibe/Team groups already carry capability presets, but they had no 3D modeling contract. This slice needs a bundled preset and its task contract only; no built-in MCP preset, design-bridge provider change, or npm dependency is required or approved.

## Decision

1. **Add the bundled `modeler` preset in the design capability area.** `ENHANCED_PRESETS` and `BUILTIN_PRESET_LABELS` register `modeler` with Chinese display label `三维建模师` next to `designer`, and `EMBEDDED_AGENT_DEFS` embeds `packages/coding-agent/src/prompts/agents/modeler.md`. The slug is `modeler`, not `3d-modeler`, because preset slugs require a leading letter. Frontmatter uses `groups: vibe:enhanced, team:enhanced`, `tools: read, write, edit, glob, grep, bash, todo`, `spawns: []`, and `owns-todo: true`.
2. **Ship an English task contract, not a persona.** The prompt uses the standard Objective, Inputs, Allowed tools, Deliverable, Acceptance criteria, Constraints, and Hand-off sections. It covers external 3D modeling through an already installed `sculta` CLI or `sculta-mcp` server, strict watertight verification (`WT=ok NM=0`), lint/inspect checks, `boolean_approximate: false` for booleans, explicit units, a reproducible source script plus requested scene exports (`.glb`/`.step`/`.3mf`/`.stl`/`.obj`/`.svg`/`.png`), workspace containment, and honest failure when the engine is missing.
3. **Keep the GPL and installation boundary explicit.** Sculta remains an external GPL-3.0/GPL-3.0-or-later tool; Zeta does not distribute, vendor, install, or update it. The `modeler` contract forbids auto-running installers or bootstrap commands (`curl`, `irm | iex`, `npx -y`) and forbids copying Sculta code, assets, AGENTS/SKILL text, or other materials into the workspace or Zeta. Missing engines or failed commands are reported, never simulated or fabricated.
4. **No built-in MCP preset, design-bridge, or dependency change in this slice.** Sculta is not added to `MCP_PRESETS`, is not a provider for the OpenDesign `design` tool/bridge, and adds no npm dependency. Users who want MCP access configure their own `sculta-mcp` server outside this slice.
5. **Document and test the contract.** Update the agent hub, task agent discovery, Zeta features, and design docs plus the bundled-agent tests for labels, enhanced membership, TODO ownership, allowed tools, and the no-auto-install/GPL constraints.

## Consequences

- `modeler` is available only inside the opt-in enhanced Vibe/Team groups and stays inactive by default like the other enhanced presets; no session pays for it unless selected.
- Zeta ships no Sculta code, assets, installer, or built-in MCP preset, so the repository carries no new GPL redistribution obligation and no npm dependency change. Users remain responsible for installing and licensing Sculta separately.
- The agent can drive only an already installed `sculta` CLI or configured `sculta-mcp` server, under the preset's `bash` tool and normal approval/YOLO rules; a missing engine produces a clear report instead of fabricated geometry or verification results.
- The preset's contract makes watertight verification, units, exports, workspace containment, and the installer/copying bans testable user-visible behavior.
- The OpenDesign design bridge and StyleKit MCP preset remain separate; any future built-in Sculta MCP integration would require a new decision.

## Alternatives

- **Add Sculta as a built-in MCP preset or OpenDesign bridge provider:** rejected; that would imply a Zeta integration/distribution commitment and change MCP preset or design-bridge contracts outside this slice.
- **Vendor or copy Sculta code, AGENTS/SKILL text, or assets into Zeta:** rejected; Sculta is external GPL-3.0/GPL-3.0-or-later material and must stay outside the Zeta tree.
- **Name the preset `3d-modeler`:** rejected; the preset slug pattern requires a leading letter, and `modeler` is a stable valid slug.
- **Auto-install or bootstrap Sculta from the preset:** rejected; network installs and implicit license acceptance violate the external-tool boundary and the no-auto-install command ban.
- **Add a generic 3D backend abstraction:** rejected; one external tool does not justify a provider layer, and the bridge guidance is to add abstractions only for a second concrete engine.

## Links

- [Design bridge](../../docs/design.md), [Agent Hub](../../docs/agent-hub.md), [Task Agent Discovery](../../docs/task-agent-discovery.md), [Zeta features](../../docs/zeta-features.md)
- [ADR-0147](0147-agent-presets-and-groups.md), [ADR-0173](0173-agent-design-bridge-and-designer-toggle.md)
- [Modeler task contract](../../packages/coding-agent/src/prompts/agents/modeler.md), [agent groups](../../packages/coding-agent/src/task/agent-groups.ts), [bundled agents](../../packages/coding-agent/src/task/agents.ts), [agent group tests](../../packages/coding-agent/test/task/agent-groups.test.ts)
