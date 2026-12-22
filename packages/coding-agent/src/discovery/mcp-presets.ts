/**
 * Built-in MCP Preset Provider
 *
 * Exposes static built-in MCP presets (see `mcp/presets.ts`). Registered at
 * the lowest priority so a same-named native/user/project/plugin server or a
 * same-URL entry always wins.
 *
 * Items are returned with `enabled` reflecting the preset setting so the
 * `/extensions` control center can show and toggle them; `loadAllMCPConfigs`
 * drops disabled preset items before deduplication, and the runtime honors
 * `disabledServers`/`disabledProviders` through the usual capability filter.
 *
 * Presets are user/global settings: a project layer configuring
 * `mcp.presets.<id>` cannot auto-enable a preset — the provider warns and
 * skips it.
 */
import { boundSettings, registerProvider } from "../capability";
import { type MCPServer, mcpCapability } from "../capability/mcp";
import type { LoadContext, LoadResult } from "../capability/types";
import { mcpPresetConfig, getMcpPresetSetting, MCP_PRESETS } from "../mcp/presets";

const PROVIDER_ID = "mcp-presets";
const DISPLAY_NAME = "Built-in MCP Presets";
const DESCRIPTION = "Built-in one-click MCP presets enabled from user/global settings (StyleKit, Sculta)";
/** Lowest priority: native/user/project/plugin/standalone configs always win. */
const PRIORITY = 0;

async function loadMCPServers(_ctx: LoadContext): Promise<LoadResult<MCPServer>> {
	const settings = boundSettings();
	const items: MCPServer[] = [];
	const warnings: string[] = [];
	if (!settings) return { items, warnings };

	for (const preset of MCP_PRESETS) {
		const handle = getMcpPresetSetting(preset);
		if (!handle) continue;
		const rawEnabled = handle.get(settings);
		const provenance = handle.provenance(settings);
		const projectBlocked = rawEnabled && provenance === "project";
		if (projectBlocked) {
			warnings.push(
				`Preset "${preset.id}" is enabled in the project settings layer; built-in MCP presets only auto-enable from user/global settings, skipping`,
			);
		}
		const enabled = rawEnabled && !projectBlocked;
		const config = mcpPresetConfig(preset);
		items.push({
			name: preset.serverName,
			enabled,
			timeout: config.timeout,
			instructions: config.instructions,
			toolExposure: config.toolExposure,
			url: config.type === "http" || config.type === "sse" ? config.url : undefined,
			transport: config.type,
			...(config.type === "stdio"
				? {
						command: config.command,
						...(config.args ? { args: config.args } : {}),
						...(config.env ? { env: config.env } : {}),
						...(config.cwd ? { cwd: config.cwd } : {}),
					}
				: {}),
			_source: {
				provider: PROVIDER_ID,
				providerName: "",
				path: `${PROVIDER_ID}:${preset.id}`,
				level: "user",
			},
		});
	}
	return { items, warnings };
}

registerProvider<MCPServer>(mcpCapability.id, {
	id: PROVIDER_ID,
	displayName: DISPLAY_NAME,
	description: DESCRIPTION,
	priority: PRIORITY,
	load: loadMCPServers,
});
