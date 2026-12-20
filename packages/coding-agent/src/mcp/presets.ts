/**
 * Built-in MCP preset catalog.
 *
 * A preset is a static MCP server definition that a user enables with one
 * setting (`mcp.presets.<id>`) instead of hand-writing `mcp.json`. Presets are
 * exposed through the lowest-priority discovery provider (`mcp-presets`), so a
 * same-named user/project/plugin server or a same-URL entry always wins.
 *
 * Built-in presets never write `mcp.json` or `.zeta/design.yml`: StyleKit is a
 * normal MCP server, not the OpenDesign workspace bridge.
 */
import type { MCPToolExposure } from "./types";
import type { MCPServerConfig } from "./types";
import { cfgMcpPresetStylekit } from "./settings";

/** Read-only tool metadata advertised by a preset before the server connects. */
export interface McpPresetTool {
	/** MCP tool name as served by the endpoint. */
	name: string;
	title: string;
	description: string;
	/** All built-in presets advertise read-only tools. */
	readOnly: true;
}

/** Static built-in MCP preset definition. */
export interface McpPreset {
	/** Preset id (also the setting suffix: `mcp.presets.<id>`). */
	id: string;
	/** Server name claimed in MCP config discovery. */
	serverName: string;
	displayName: string;
	description: string;
	/** Registered settings id that enables this preset. */
	settingId: string;
	/** Server config passed to the MCP manager. */
	config: MCPServerConfig;
	/** Tool metadata for discovery/description before or without a connection. */
	tools: readonly McpPresetTool[];
	/** Short local-override documentation shown by `preset show`/docs. */
	localOverride?: {
		description: string;
		config: MCPServerConfig;
	};
}

const STYLEKIT_TOOLS: readonly McpPresetTool[] = [
	{
		name: "stylekit_search_styles",
		title: "Search StyleKit styles",
		description: "Search StyleKit design styles by keyword and/or category, with pagination.",
		readOnly: true,
	},
	{
		name: "stylekit_list_assets",
		title: "List public StyleKit assets",
		description: "Browse public StyleKit templates, recipes, animations, references and other assets.",
		readOnly: true,
	},
	{
		name: "stylekit_get_asset",
		title: "Get a public StyleKit asset",
		description: "Retrieve one public StyleKit asset by its exact kind and id.",
		readOnly: true,
	},
	{
		name: "stylekit_design_prompt",
		title: "Compose a UI design prompt",
		description: "Get responsive layout, animation and interaction instructions for one UI task.",
		readOnly: true,
	},
	{
		name: "stylekit_get_style",
		title: "Get StyleKit style detail",
		description: "Get a style's profile, plus optional tokens, component recipe and implementation brief.",
		readOnly: true,
	},
	{
		name: "stylekit_lint_code",
		title: "Lint code against a StyleKit style",
		description: "Check generated UI code against a StyleKit style's rules and report violations and fixes.",
		readOnly: true,
	},
];

export const MCP_PRESETS: readonly McpPreset[] = [
	{
		id: "stylekit",
		serverName: "stylekit",
		displayName: "StyleKit",
		description:
			"StyleKit design styles, design tokens, component recipes, assets and lint checks (hosted MCP, no API key).",
		settingId: "mcp.presets.stylekit",
		config: {
			type: "http",
			url: "https://www.stylekit.top/mcp",
			timeout: 60_000,
			instructions: false,
			toolExposure: "on-demand",
		},
		tools: STYLEKIT_TOOLS,
		localOverride: {
			description:
				'To pin the stdio package instead of the hosted endpoint, add a user-level MCP server named "stylekit" in ~/.zeta/agent/mcp.json; a same-named user config shadows this preset.',
			config: {
				type: "stdio",
				command: "npx",
				args: ["-y", "stylekit-mcp@latest"],
				instructions: false,
				toolExposure: "on-demand",
			},
		},
	},
];

const PRESETS_BY_ID = new Map<string, McpPreset>();
for (const preset of MCP_PRESETS) {
	PRESETS_BY_ID.set(preset.id.toLowerCase(), preset);
	PRESETS_BY_ID.set(preset.serverName.toLowerCase(), preset);
}

/** Find a preset by id or server name (case-insensitive). */
export function getMcpPreset(idOrServerName: string): McpPreset | undefined {
	return PRESETS_BY_ID.get(idOrServerName.trim().toLowerCase());
}

/** Find a preset by its registered settings id. */
export function getMcpPresetBySettingId(settingId: string): McpPreset | undefined {
	return MCP_PRESETS.find(preset => preset.settingId === settingId);
}

/** Settings handle enabling `preset`, when registered. */
export function getMcpPresetSetting(preset: McpPreset) {
	if (preset.id === "stylekit") return cfgMcpPresetStylekit;
	return undefined;
}

/** Fresh config copy for a preset server entry. */
export function mcpPresetConfig(preset: McpPreset): MCPServerConfig {
	return structuredClone(preset.config);
}

/** Exposure of a preset's tools (all built-ins are on-demand). */
export function mcpPresetToolExposure(preset: McpPreset): MCPToolExposure {
	return preset.config.toolExposure ?? "all";
}
