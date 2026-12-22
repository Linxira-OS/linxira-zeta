/**
 * Shared MCP management logic.
 *
 * `/mcp` (TUI and ACP/CLI helpers), `mcp_manage`, the extension dashboard and
 * `zetacode mcp` all route here so config validation, preset settings,
 * idempotent writes, live reconciliation and rollback stay in one place.
 */
import { getMCPConfigPath, logger } from "@linxiraos/pi-utils";
import type { SourceMeta } from "../capability/types";
import type { Settings } from "../config/settings";
import type { CustomTool } from "../extensibility/custom-tools/types";
import { isMcpServerEnabled, loadAllMCPConfigs, validateServerConfig } from "./config";
import {
	readDisabledServers,
	readEnabledServers,
	readMCPConfigFile,
	removeMCPServer,
	setMcpServerEnabled,
	setServerDisabled,
	setServerForceEnabled,
	updateMCPServer,
	validateServerName,
} from "./config-writer";
import type { MCPLoadResult, MCPManager } from "./manager";
import { validateOAuthEndpointUrl } from "./oauth-discovery";
import {
	getMcpPreset,
	getMcpPresetSetting,
	MCP_PRESETS,
	mcpPresetConfig,
	mcpPresetReadOnly,
	mcpPresetToolExposure,
	type McpPreset,
} from "./presets";
import { cfgMcpEnableProjectConfig } from "./settings";
import { createMCPToolName } from "./tool-bridge";
import type { MCPConfigFile, MCPServerConfig, MCPToolExposure } from "./types";
import type { LoadMCPConfigsOptions } from "./config";

export class McpManagementError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "McpManagementError";
	}
}

export type McpManageAction =
	| "list"
	| "presets"
	| "servers"
	| "status"
	| "describe"
	| "install"
	| "enable"
	| "disable"
	| "remove"
	| "reload"
	| "request_tool";

export type McpServerStatus = "connected" | "connecting" | "disconnected" | "inactive";
export type McpTransportKind = "stdio" | "sse" | "http";

export interface McpPresetView {
	id: string;
	serverName: string;
	displayName: string;
	description: string;
	settingId: string;
	installed: boolean;
	enabled: boolean;
	projectBlocked: boolean;
	shadowed: boolean;
	shadowedBy?: string;
	toolExposure: MCPToolExposure;
	toolCount: number;
	readOnly: boolean;
	url?: string;
}

export interface McpPresetDetail extends McpPresetView {
	config: MCPServerConfig;
	tools: Array<{ name: string; mintedName: string; title: string; description: string; readOnly: boolean }>;
	localOverride?: { description: string; config: MCPServerConfig };
}

export interface McpServerView {
	name: string;
	enabled: boolean;
	status: McpServerStatus;
	transport: McpTransportKind;
	exposure: MCPToolExposure;
	sourceProvider: string;
	sourceLevel: "user" | "project" | "native" | "builtin";
	sourcePath?: string;
	toolCount: number;
	admittedCount: number;
	preset?: string;
}

export interface McpToolView {
	name: string;
	rawName: string;
	serverName: string;
	title?: string;
	description: string;
	readOnly?: boolean;
	exposure: MCPToolExposure;
	admitted: boolean;
}

export interface McpServerDetail extends McpServerView {
	command?: string;
	args?: string[];
	url?: string;
	envKeys: string[];
	headerKeys: string[];
	instructions?: string;
	preset?: string;
	shadowed?: boolean;
	shadowedBy?: string;
	tools: McpToolView[];
}

export interface McpToolDetail extends McpToolView {
	/** Parameter schema of exactly this one tool (never a catalog dump). */
	schema?: unknown;
	/** Present when the server is known from preset metadata but has not connected yet. */
	metadataOnly?: boolean;
	note?: string;
}

export interface McpMutationResult {
	ok: boolean;
	action: string;
	server: string;
	preset?: string;
	changed: boolean;
	message: string;
	connected?: boolean;
	status?: McpServerStatus;
	errors?: string[];
	rolledBack?: boolean;
}

export interface McpStatusView {
	presets: {
		available: string[];
		installed: string[];
		projectBlocked: string[];
	};
	servers: {
		total: number;
		connected: number;
		connecting: number;
		disconnected: number;
		inactive: number;
		onDemand: number;
		onDemandAdmitted: number;
	};
}

export interface McpCustomServerInput {
	name: string;
	url?: string;
	command?: string;
	args?: string[];
	env?: Record<string, string>;
	cwd?: string;
	headers?: Record<string, string>;
	transport?: "http" | "sse" | "stdio";
	timeout?: number;
	toolExposure?: MCPToolExposure;
	scope?: "user" | "project";
	/** Explicit OAuth client/endpoint settings (e.g. Slack hosted MCP). */
	oauth?: MCPServerConfig["oauth"];
}

export interface McpManageHost {
	settings: Settings;
	cwd: string | (() => string);
	/** Owning-session manager (sdk owner only; never a subagent borrowed API). */
	manager?: MCPManager;
	/** Session tool refresh after a live change. */
	refresh?: (tools: CustomTool[]) => Promise<void> | void;
	/** Session admission callback for `request_tool`. */
	requestTool?: (name: string) => Promise<{ enabled: boolean; reason?: string }>;
	/** Full owned-manager reload callback (`session.reloadMCPServers`). */
	reload?: () => Promise<MCPLoadResult | undefined>;
	/** Whether a tool name is currently enabled in the session (for counts only). */
	isToolEnabled?: (name: string) => boolean;
	discovery?: LoadMCPConfigsOptions;
}

export interface McpAdmin {
	listServers(): Promise<McpServerView[]>;
	listPresets(): Promise<McpPresetView[]>;
	status(): Promise<McpStatusView>;
	describe(target: string, toolName?: string): Promise<McpServerDetail | McpToolDetail>;
	installPreset(target: string): Promise<McpMutationResult>;
	uninstallPreset(target: string): Promise<McpMutationResult>;
	setPresetEnabled(target: string, enabled: boolean): Promise<McpMutationResult>;
	installServer(input: McpCustomServerInput): Promise<McpMutationResult>;
	enable(target: string): Promise<McpMutationResult>;
	disable(target: string): Promise<McpMutationResult>;
	remove(target: string, options?: { scope?: "user" | "project" }): Promise<McpMutationResult>;
	reload(): Promise<McpMutationResult>;
	requestTool(name: string): Promise<McpMutationResult>;
}

function cwdOf(host: Pick<McpManageHost, "cwd">): string {
	return typeof host.cwd === "function" ? host.cwd() : host.cwd;
}

function discoveryOptions(host: Pick<McpManageHost, "settings" | "discovery">): LoadMCPConfigsOptions {
	return {
		enableProjectConfig: cfgMcpEnableProjectConfig.get(host.settings),
		...host.discovery,
	};
}

function sourceForWrittenConfig(cwd: string, scope: "user" | "project"): SourceMeta {
	return {
		provider: "native",
		providerName: "Zeta",
		path: getMCPConfigPath(scope, cwd),
		level: scope,
	};
}

async function rawScopeConfigs(
	cwd: string,
	settings: Settings,
): Promise<{
	userPath: string;
	projectPath: string;
	userConfig: MCPConfigFile;
	projectConfig: MCPConfigFile | null;
}> {
	const userPath = getMCPConfigPath("user", cwd);
	const projectPath = getMCPConfigPath("project", cwd);
	const enableProject = cfgMcpEnableProjectConfig.get(settings);
	const [userConfig, projectConfig] = await Promise.all([
		readMCPConfigFile(userPath),
		enableProject ? readMCPConfigFile(projectPath) : Promise.resolve(null),
	]);
	return { userPath, projectPath, userConfig, projectConfig };
}

function configUrl(config: MCPServerConfig | undefined): string | undefined {
	if (!config || (config.type !== "http" && config.type !== "sse")) return undefined;
	return config.url;
}

function configTransport(config: MCPServerConfig | undefined): McpTransportKind {
	if (!config) return "stdio";
	if (config.type === "http" || config.type === "sse") return config.type;
	return "stdio";
}

/** Safe display URL: strip credentials and query (API keys ride in some query strings). */
export function redactMcpUrl(raw: string | undefined): string | undefined {
	if (!raw) return undefined;
	try {
		const url = new URL(raw);
		const pathOnly = url.pathname && url.pathname !== "/" ? url.pathname : "";
		return `${url.protocol}//${url.host}${pathOnly}`;
	} catch {
		return "(invalid url)";
	}
}

async function loadEffective(host: McpManageHost): Promise<Awaited<ReturnType<typeof loadAllMCPConfigs>>> {
	return await loadAllMCPConfigs(cwdOf(host), discoveryOptions(host));
}

async function refreshHost(host: McpManageHost): Promise<void> {
	if (!host.manager || !host.refresh) return;
	await host.refresh(host.manager.getTools());
}

async function connectServerLive(
	host: McpManageHost,
	name: string,
): Promise<{ connected: boolean; status?: McpServerStatus; errors: string[] }> {
	const manager = host.manager;
	if (!manager) return { connected: false, errors: [] };
	const cwd = cwdOf(host);
	const loaded = await loadAllMCPConfigs(cwd, discoveryOptions(host));
	const config = loaded.configs[name];
	if (!config) return { connected: false, errors: [] };
	const source = loaded.sources[name];
	const errors: string[] = [];
	if (manager.getConnectionStatus(name) === "disconnected") {
		// Explicit install/enable mutations must report the real connect outcome
		// (including rollbackable failures) instead of a mid-handshake "connecting".
		const result = await manager.connectServers(
			{ [name]: config },
			source ? { [name]: source } : {},
			undefined,
			0,
		);
		const error = result.errors.get(name);
		if (error) errors.push(error);
	}
	await refreshHost(host);
	const status = manager.getConnectionStatus(name);
	return { connected: status === "connected", status, errors };
}

async function rollbackCustomWrite(
	host: McpManageHost,
	filePath: string,
	name: string,
	previous: MCPServerConfig | undefined,
): Promise<void> {
	try {
		if (previous) await updateMCPServer(filePath, name, previous);
		else await removeMCPServer(filePath, name);
	} catch (error) {
		logger.warn("Failed to roll back MCP server config write", { name, path: filePath, error: String(error) });
	}
	if (host.manager?.getConnectionStatus(name) !== "disconnected") {
		await host.manager?.disconnectServer(name);
	}
	await refreshHost(host).catch(() => {});
}

function parseCustomOAuth(value: unknown): MCPServerConfig["oauth"] | undefined {
	if (value === undefined) return undefined;
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw new McpManagementError("oauth must be an object.");
	}
	const rec = value as Record<string, unknown>;
	const textField = (key: string, options: { allowEmpty?: boolean } = {}): string | undefined => {
		const raw = rec[key];
		if (raw === undefined) return undefined;
		if (typeof raw !== "string") throw new McpManagementError(`oauth.${key} must be a string.`);
		const trimmed = raw.trim();
		if (trimmed === "") return options.allowEmpty ? raw : undefined;
		return trimmed;
	};
	const urlField = (key: string): string | undefined => {
		const raw = textField(key);
		if (raw === undefined) return undefined;
		try {
			return validateOAuthEndpointUrl(raw, `oauth.${key}`);
		} catch (error) {
			throw new McpManagementError(error instanceof Error ? error.message : String(error));
		}
	};
	const clientId = textField("clientId");
	const clientSecret = textField("clientSecret");
	const authorizationUrl = urlField("authorizationUrl");
	const tokenUrl = urlField("tokenUrl");
	if ((authorizationUrl && !tokenUrl) || (!authorizationUrl && tokenUrl)) {
		throw new McpManagementError("oauth.authorizationUrl and oauth.tokenUrl must be set together.");
	}
	const scope = textField("scope");
	const resource = urlField("resource");
	const redirectUri = urlField("redirectUri");
	const callbackPath = textField("callbackPath");
	const prompt = textField("prompt", { allowEmpty: true });
	let callbackPort: number | undefined;
	if (rec.callbackPort !== undefined) {
		if (
			typeof rec.callbackPort !== "number" ||
			!Number.isInteger(rec.callbackPort) ||
			rec.callbackPort <= 0 ||
			rec.callbackPort > 65535
		) {
			throw new McpManagementError("oauth.callbackPort must be an integer between 1 and 65535.");
		}
		callbackPort = rec.callbackPort;
	}
	const oauth: NonNullable<MCPServerConfig["oauth"]> = {
		...(clientId ? { clientId } : {}),
		...(clientSecret ? { clientSecret } : {}),
		...(authorizationUrl ? { authorizationUrl } : {}),
		...(tokenUrl ? { tokenUrl } : {}),
		...(scope ? { scope } : {}),
		...(resource ? { resource } : {}),
		...(redirectUri ? { redirectUri } : {}),
		...(callbackPort !== undefined ? { callbackPort } : {}),
		...(callbackPath ? { callbackPath } : {}),
		...(prompt !== undefined ? { prompt } : {}),
	};
	return Object.keys(oauth).length > 0 ? oauth : undefined;
}

function buildCustomConfig(input: McpCustomServerInput): MCPServerConfig {
	const nameError = validateServerName(input.name);
	if (nameError) throw new McpManagementError(nameError);
	const hasUrl = typeof input.url === "string" && input.url.trim().length > 0;
	const hasCommand = typeof input.command === "string" && input.command.trim().length > 0;
	if (hasUrl && hasCommand) throw new McpManagementError('Use either "url" or "command", not both.');
	if (!hasUrl && !hasCommand) throw new McpManagementError('Provide "url" (HTTP/SSE) or "command" (stdio).');
	const oauth = parseCustomOAuth(input.oauth);
	if (oauth && !hasUrl) throw new McpManagementError('oauth is only supported with an HTTP/SSE "url" server.');
	if (input.transport === "stdio" && !hasCommand) {
		throw new McpManagementError('transport "stdio" requires "command".');
	}
	if ((input.transport === "http" || input.transport === "sse") && !hasUrl) {
		throw new McpManagementError(`transport "${input.transport}" requires "url".`);
	}
	if (
		input.timeout !== undefined &&
		(typeof input.timeout !== "number" || !Number.isFinite(input.timeout) || input.timeout < 0)
	) {
		throw new McpManagementError("timeout must be a finite number of milliseconds >= 0.");
	}
	if (input.toolExposure !== undefined && input.toolExposure !== "all" && input.toolExposure !== "on-demand") {
		throw new McpManagementError('toolExposure must be "all" or "on-demand".');
	}
	if (hasUrl) {
		const rawUrl = input.url!.trim();
		if (/^[a-z][a-z0-9+.-]*:\/\//i.test(rawUrl) && !/^https?:\/\//i.test(rawUrl)) {
			throw new McpManagementError("MCP server URL must use http or https.");
		}
		let url: URL;
		try {
			const normalized = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
			url = new URL(normalized);
		} catch {
			throw new McpManagementError(`Invalid MCP server URL: ${input.url}`);
		}
		if (url.protocol !== "http:" && url.protocol !== "https:") {
			throw new McpManagementError("MCP server URL must use http or https.");
		}
		if (input.headers !== undefined && (typeof input.headers !== "object" || Array.isArray(input.headers))) {
			throw new McpManagementError("headers must be an object of string values.");
		}
		const config: MCPServerConfig = {
			type: input.transport === "sse" ? "sse" : "http",
			url: url.toString(),
			...(input.headers ? { headers: input.headers } : {}),
			...(oauth ? { oauth } : {}),
			...(input.timeout !== undefined ? { timeout: input.timeout } : {}),
			...(input.toolExposure !== undefined ? { toolExposure: input.toolExposure } : {}),
		};
		const errors = validateServerConfig(input.name, config);
		if (errors.length > 0) throw new McpManagementError(errors.join("; "));
		return config;
	}
	if (input.args !== undefined && (!Array.isArray(input.args) || input.args.some(arg => typeof arg !== "string"))) {
		throw new McpManagementError("args must be an array of strings.");
	}
	if (input.env !== undefined && (typeof input.env !== "object" || Array.isArray(input.env))) {
		throw new McpManagementError("env must be an object of string values.");
	}
	const config: MCPServerConfig = {
		type: "stdio",
		command: input.command!.trim(),
		...(input.args?.length ? { args: input.args } : {}),
		...(input.env ? { env: input.env } : {}),
		...(input.cwd ? { cwd: input.cwd } : {}),
		...(input.timeout !== undefined ? { timeout: input.timeout } : {}),
		...(input.toolExposure !== undefined ? { toolExposure: input.toolExposure } : {}),
	};
	const errors = validateServerConfig(input.name, config);
	if (errors.length > 0) throw new McpManagementError(errors.join("; "));
	return config;
}

function normalizeConfigForEquality(config: MCPServerConfig): Record<string, unknown> {
	const { enabled: _enabled, ...rest } = config as MCPServerConfig & { enabled?: boolean };
	return rest as unknown as Record<string, unknown>;
}

async function effectivePresetViews(host: McpManageHost): Promise<McpPresetView[]> {
	const cwd = cwdOf(host);
	const loaded = await loadEffective(host);
	const { userConfig } = await rawScopeConfigs(cwd, host.settings);
	const disabled = new Set(Array.isArray(userConfig.disabledServers) ? userConfig.disabledServers : []);
	const views: McpPresetView[] = [];
	for (const preset of MCP_PRESETS) {
		const handle = getMcpPresetSetting(preset);
		const rawEnabled = handle ? handle.get(host.settings) : false;
		const provenance = handle ? handle.provenance(host.settings) : "default";
		const projectBlocked = rawEnabled && provenance === "project";
		const installed = rawEnabled && !projectBlocked;
		const effectiveSource = loaded.sources[preset.serverName];
		const effectiveConfig = loaded.configs[preset.serverName];
		const presetWins = effectiveSource?.provider === "mcp-presets";
		let shadowed = false;
		let shadowedBy: string | undefined;
		if (installed && !presetWins && !disabled.has(preset.serverName)) {
			const sameUrlConfig = Object.entries(loaded.configs).find(
				([name, config]) =>
					name !== preset.serverName &&
					preset.config.type !== "stdio" &&
					configUrl(config) ===
						(preset.config.type === "http" || preset.config.type === "sse" ? preset.config.url : undefined),
			);
			if (sameUrlConfig) {
				shadowed = true;
				shadowedBy = sameUrlConfig[0];
			} else if (effectiveConfig || effectiveSource) {
				shadowed = true;
				shadowedBy = effectiveSource?.provider ?? "config";
			}
		}
		const toolCount = host.manager
			? host.manager.getTools().filter(tool => tool.mcpServerName === preset.serverName).length
			: 0;
		views.push({
			id: preset.id,
			serverName: preset.serverName,
			displayName: preset.displayName,
			description: preset.description,
			settingId: preset.settingId,
			installed,
			enabled: installed && presetWins,
			projectBlocked,
			shadowed,
			...(shadowedBy ? { shadowedBy } : {}),
			toolExposure: mcpPresetToolExposure(preset),
			toolCount: toolCount > 0 ? toolCount : preset.tools.length,
			readOnly: mcpPresetReadOnly(preset),
			...(preset.config.type === "http" || preset.config.type === "sse" ? { url: preset.config.url } : {}),
		});
	}
	return views;
}

function countAdmitted(host: McpManageHost, tools: CustomTool[]): number {
	if (!host.isToolEnabled) return 0;
	let count = 0;
	for (const tool of tools) {
		if (tool.mcpToolExposure === "on-demand" && host.isToolEnabled(tool.name)) count += 1;
	}
	return count;
}

async function serverViews(
	host: McpManageHost,
): Promise<Array<McpServerView & { config?: MCPServerConfig; source?: SourceMeta }>> {
	const cwd = cwdOf(host);
	const loaded = await loadEffective(host);
	const { userConfig, projectConfig } = await rawScopeConfigs(cwd, host.settings);
	const overrideLists = {
		disabledServers: new Set(Array.isArray(userConfig.disabledServers) ? userConfig.disabledServers : []),
		enabledServers: new Set(Array.isArray(userConfig.enabledServers) ? userConfig.enabledServers : []),
	};
	const names = new Set<string>();
	for (const name in loaded.configs) names.add(name);
	for (const name of Object.keys(userConfig.mcpServers ?? {})) names.add(name);
	for (const name of Object.keys(projectConfig?.mcpServers ?? {})) names.add(name);
	for (const name of host.manager?.getAllServerNames() ?? []) names.add(name);
	for (const name of overrideLists.disabledServers) names.add(name);

	const managerTools = host.manager?.getTools() ?? [];
	const views: Array<McpServerView & { config?: MCPServerConfig; source?: SourceMeta }> = [];
	for (const name of [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))) {
		const effectiveConfig = loaded.configs[name];
		const effectiveSource = loaded.sources[name];
		const rawConfig = projectConfig?.mcpServers?.[name] ?? userConfig.mcpServers?.[name];
		const config = effectiveConfig ?? rawConfig ?? host.manager?.getServerConfig(name);
		const source = effectiveSource ?? host.manager?.getSource(name);
		const isPresetSource = source?.provider === "mcp-presets";
		const preset = isPresetSource ? getMcpPreset(name) : undefined;
		const enabled = effectiveConfig
			? true
			: config
				? isMcpServerEnabled(name, config, overrideLists)
				: !overrideLists.disabledServers.has(name) &&
					(host.manager?.getConnectionStatus(name) !== "disconnected" || source !== undefined);
		const tools = managerTools.filter(tool => tool.mcpServerName === name);
		const status: McpServerStatus = !enabled
			? "inactive"
			: host.manager
				? host.manager.getConnectionStatus(name)
				: "disconnected";
		views.push({
			name,
			enabled,
			status,
			transport: configTransport(config),
			exposure: config?.toolExposure ?? "all",
			sourceProvider: source?.provider ?? preset?.id ?? "config",
			sourceLevel: isPresetSource ? "builtin" : (source?.level ?? "user"),
			...(source?.path ? { sourcePath: source.path } : {}),
			toolCount: tools.length > 0 ? tools.length : preset ? preset.tools.length : 0,
			admittedCount: countAdmitted(host, tools),
			...(preset ? { preset: preset.id } : {}),
			...(config ? { config } : {}),
			...(source ? { source } : {}),
		});
	}
	return views;
}

export async function listMcpServers(host: McpManageHost): Promise<McpServerView[]> {
	return (await serverViews(host)).map(({ config: _config, source: _source, ...view }) => view);
}

export async function listMcpPresets(host: McpManageHost): Promise<McpPresetView[]> {
	return await effectivePresetViews(host);
}

export async function mcpStatus(host: McpManageHost): Promise<McpStatusView> {
	const [presets, servers] = await Promise.all([effectivePresetViews(host), listMcpServers(host)]);
	const managerTools = host.manager?.getTools() ?? [];
	return {
		presets: {
			available: MCP_PRESETS.map(preset => preset.id),
			installed: presets.filter(preset => preset.installed).map(preset => preset.id),
			projectBlocked: presets.filter(preset => preset.projectBlocked).map(preset => preset.id),
		},
		servers: {
			total: servers.length,
			connected: servers.filter(server => server.status === "connected").length,
			connecting: servers.filter(server => server.status === "connecting").length,
			disconnected: servers.filter(server => server.status === "disconnected").length,
			inactive: servers.filter(server => server.status === "inactive").length,
			onDemand: servers.filter(server => server.exposure === "on-demand").length,
			onDemandAdmitted: countAdmitted(host, managerTools),
		},
	};
}

function presetToolMinted(preset: McpPreset, rawName: string): string {
	return createMCPToolName(preset.serverName, rawName);
}

export async function describeMcpPreset(host: McpManageHost, target: string): Promise<McpPresetDetail> {
	const preset = getMcpPreset(target);
	if (!preset) throw new McpManagementError(`Unknown MCP preset: ${target}`);
	const views = await effectivePresetViews(host);
	const view = views.find(entry => entry.id === preset.id);
	if (!view) throw new McpManagementError(`Unknown MCP preset: ${target}`);
	return {
		...view,
		config: mcpPresetConfig(preset),
		tools: preset.tools.map(tool => ({
			name: tool.name,
			mintedName: presetToolMinted(preset, tool.name),
			title: tool.title,
			description: tool.description,
			readOnly: tool.readOnly,
		})),
		...(preset.localOverride ? { localOverride: structuredClone(preset.localOverride) } : {}),
	};
}

function redactedConfigDetail(config: MCPServerConfig | undefined): {
	command?: string;
	args?: string[];
	url?: string;
	envKeys: string[];
	headerKeys: string[];
} {
	if (!config) return { envKeys: [], headerKeys: [] };
	if (config.type === "http" || config.type === "sse") {
		return {
			url: redactMcpUrl(config.url),
			envKeys: [],
			headerKeys: Object.keys(config.headers ?? {}),
		};
	}
	return {
		command: config.command,
		...(config.args?.length ? { args: config.args } : {}),
		envKeys: Object.keys(config.env ?? {}),
		headerKeys: [],
	};
}

export async function describeMcpServer(host: McpManageHost, target: string): Promise<McpServerDetail> {
	const views = await serverViews(host);
	const view = views.find(entry => entry.name === target);
	const preset = getMcpPreset(target);
	if (!view && preset) {
		// Catalog-only description before the preset is installed.
		const base = (await describeMcpPreset(host, preset.id)) as McpPresetDetail;
		return {
			name: preset.serverName,
			enabled: base.enabled,
			status: base.enabled ? "disconnected" : "inactive",
			transport: configTransport(base.config),
			exposure: base.toolExposure,
			sourceProvider: "mcp-presets",
			sourceLevel: "builtin",
			toolCount: base.tools.length,
			admittedCount: 0,
			preset: preset.id,
			...redactedConfigDetail(base.config),
			instructions: undefined,
			shadowed: base.shadowed,
			...(base.shadowedBy ? { shadowedBy: base.shadowedBy } : {}),
			tools: base.tools.map(tool => ({
				name: tool.mintedName,
				rawName: tool.name,
				serverName: preset.serverName,
				title: tool.title,
				description: tool.description,
				readOnly: tool.readOnly,
				exposure: preset.config.toolExposure ?? "all",
				admitted: false,
			})),
		};
	}
	if (!view) throw new McpManagementError(`Unknown MCP server: ${target}`);
	const managerTools = (host.manager?.getTools() ?? []).filter(tool => tool.mcpServerName === view.name);
	const presetDef = view.preset ? getMcpPreset(view.preset) : undefined;
	const tools: McpToolView[] =
		managerTools.length > 0
			? managerTools.map(tool => ({
					name: tool.name,
					rawName: tool.mcpToolName ?? tool.name,
					serverName: view.name,
					title: tool.label ?? tool.name,
					description: tool.description ?? "",
					readOnly: tool.mcpReadOnlyHint,
					exposure: tool.mcpToolExposure ?? "all",
					admitted: host.isToolEnabled?.(tool.name) ?? false,
				}))
			: (presetDef?.tools ?? []).map(tool => ({
					name: presetToolMinted(presetDef!, tool.name),
					rawName: tool.name,
					serverName: view.name,
					title: tool.title,
					description: tool.description,
					readOnly: tool.readOnly,
					exposure: presetDef!.config.toolExposure ?? "all",
					admitted: false,
				}));
	return {
		name: view.name,
		enabled: view.enabled,
		status: view.status,
		transport: view.transport,
		exposure: view.exposure,
		sourceProvider: view.sourceProvider,
		sourceLevel: view.sourceLevel,
		...(view.sourcePath ? { sourcePath: view.sourcePath } : {}),
		toolCount: tools.length,
		admittedCount: view.admittedCount,
		...(view.preset ? { preset: view.preset } : {}),
		...redactedConfigDetail(view.config),
		tools,
	};
}

export async function describeMcpTool(host: McpManageHost, target: string, toolName?: string): Promise<McpToolDetail> {
	const managerTools = host.manager?.getTools() ?? [];
	let tool: CustomTool | undefined;
	if (toolName) {
		tool = managerTools.find(
			candidate =>
				candidate.mcpServerName === target && (candidate.mcpToolName === toolName || candidate.name === toolName),
		);
	} else {
		tool = managerTools.find(candidate => candidate.name === target);
	}
	const presetTarget = toolName ? getMcpPreset(target) : undefined;
	const presetByName =
		!toolName && target.startsWith("mcp__")
			? MCP_PRESETS.find(preset => preset.tools.some(meta => presetToolMinted(preset, meta.name) === target))
			: undefined;
	const preset = presetTarget ?? presetByName;
	if (!tool && preset) {
		const metaName = toolName ?? target;
		const presetTool = preset.tools.find(
			meta => meta.name === metaName || presetToolMinted(preset, meta.name) === metaName,
		);
		if (!presetTool) throw new McpManagementError(`Unknown tool "${metaName}" for preset "${preset.id}"`);
		const minted = presetToolMinted(preset, presetTool.name);
		return {
			name: minted,
			rawName: presetTool.name,
			serverName: preset.serverName,
			title: presetTool.title,
			description: presetTool.description,
			readOnly: presetTool.readOnly,
			exposure: preset.config.toolExposure ?? "all",
			admitted: host.isToolEnabled?.(minted) ?? false,
			metadataOnly: true,
			note: "The server is not connected yet; schema becomes available after it connects.",
		};
	}
	if (!tool) {
		if (toolName) throw new McpManagementError(`Unknown MCP tool: ${target}/${toolName}`);
		throw new McpManagementError(`Unknown MCP tool: ${target}`);
	}
	return {
		name: tool.name,
		rawName: tool.mcpToolName ?? tool.name,
		serverName: tool.mcpServerName ?? target,
		title: tool.label,
		description: tool.description,
		readOnly: tool.mcpReadOnlyHint,
		exposure: tool.mcpToolExposure ?? "all",
		admitted: host.isToolEnabled?.(tool.name) ?? false,
		schema: tool.parameters,
	};
}

async function reconcilePresetLive(host: McpManageHost): Promise<void> {
	if (!host.manager) return;
	await host.manager.reconcileProviderServers("mcp-presets");
	await refreshHost(host);
}

export async function installMcpPreset(host: McpManageHost, target: string): Promise<McpMutationResult> {
	const preset = getMcpPreset(target);
	if (!preset) throw new McpManagementError(`Unknown MCP preset: ${target}`);
	const handle = getMcpPresetSetting(preset);
	if (!handle) throw new McpManagementError(`MCP preset "${preset.id}" has no registered setting`);
	if (handle.provenance(host.settings) === "project") {
		throw new McpManagementError(
			`mcp.presets.${preset.id} is set in the project settings layer; built-in MCP presets can only be enabled from user/global settings.`,
		);
	}
	const previous = handle.get(host.settings);
	if (previous === true) {
		await reconcilePresetLive(host);
		return {
			ok: true,
			action: "install",
			server: preset.serverName,
			preset: preset.id,
			changed: false,
			message: `MCP preset "${preset.id}" is already installed.`,
		};
	}
	handle.set(host.settings, true);
	try {
		await reconcilePresetLive(host);
	} catch (error) {
		if (previous) handle.set(host.settings, true);
		else handle.unset(host.settings);
		await reconcilePresetLive(host).catch(() => {});
		throw new McpManagementError(
			`Failed to activate MCP preset "${preset.id}": ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	const status = host.manager?.getConnectionStatus(preset.serverName);
	return {
		ok: true,
		action: "install",
		server: preset.serverName,
		preset: preset.id,
		changed: true,
		message: `Installed built-in MCP preset "${preset.id}" (${preset.serverName}); ${
			mcpPresetToolExposure(preset) === "on-demand"
				? "tools are on-demand until individually admitted."
				: "tools are exposed when the server connects."
		}`,
		...(status ? { status, connected: status === "connected" } : {}),
	};
}

export async function uninstallMcpPreset(host: McpManageHost, target: string): Promise<McpMutationResult> {
	const preset = getMcpPreset(target);
	if (!preset) throw new McpManagementError(`Unknown MCP preset: ${target}`);
	const handle = getMcpPresetSetting(preset);
	if (!handle) throw new McpManagementError(`MCP preset "${preset.id}" has no registered setting`);
	handle.unset(host.settings);
	if (handle.get(host.settings) === true) {
		throw new McpManagementError(
			`mcp.presets.${preset.id} is still enabled by another settings layer or runtime override; clear that override to uninstall.`,
		);
	}
	await reconcilePresetLive(host);
	return {
		ok: true,
		action: "uninstall",
		server: preset.serverName,
		preset: preset.id,
		changed: true,
		message: `Uninstalled built-in MCP preset "${preset.id}"; its session admissions are cleared.`,
	};
}

export async function setMcpPresetEnabled(
	host: McpManageHost,
	target: string,
	enabled: boolean,
): Promise<McpMutationResult> {
	return enabled ? await installMcpPreset(host, target) : await uninstallMcpPreset(host, target);
}

export async function installMcpServer(host: McpManageHost, input: McpCustomServerInput): Promise<McpMutationResult> {
	if (!input.name?.trim()) throw new McpManagementError("Server name is required.");
	const name = input.name.trim();
	const reservedPreset = getMcpPreset(name);
	const config = buildCustomConfig({ ...input, name });
	const scope = input.scope ?? "user";
	const cwd = cwdOf(host);
	const filePath = getMCPConfigPath(scope, cwd);
	const existing = await readMCPConfigFile(filePath);
	const previous = existing.mcpServers?.[name];
	const normalizedExisting = previous
		? (normalizeConfigForEquality({
				...previous,
				type: previous.type ?? (previous.command ? "stdio" : "http"),
			} as MCPServerConfig) as unknown as Record<string, unknown>)
		: undefined;
	const normalizedNew = normalizeConfigForEquality(config) as unknown as Record<string, unknown>;
	const changed = !Bun.deepEquals(normalizedExisting, normalizedNew);
	if (!changed) {
		const live = await connectServerLive(host, name);
		return {
			ok: live.errors.length === 0,
			action: "install",
			server: name,
			...(reservedPreset?.serverName === name ? { preset: reservedPreset.id } : {}),
			changed: false,
			message: `MCP server "${name}" is already installed with this configuration.`,
			...(live.status ? { status: live.status, connected: live.connected } : {}),
			...(live.errors.length ? { errors: live.errors } : {}),
		};
	}
	await updateMCPServer(filePath, name, config);
	// An install converges the server to enabled: clear a stale user denylist entry.
	const userPath = getMCPConfigPath("user", cwd);
	if ((await readDisabledServers(userPath)).includes(name)) {
		await setServerDisabled(userPath, name, false);
	}
	let live: { connected: boolean; status?: McpServerStatus; errors: string[] } = { connected: false, errors: [] };
	try {
		if (host.manager) {
			const manager = host.manager;
			if (manager.getConnectionStatus(name) !== "disconnected") await manager.disconnectServer(name);
			live = await connectServerLive(host, name);
		}
	} catch (error) {
		await rollbackCustomWrite(host, filePath, name, previous);
		throw new McpManagementError(
			`Failed to connect MCP server "${name}"; config rolled back: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	if (live.errors.length > 0 && host.manager) {
		const oauthPending =
			Boolean(config.oauth?.authorizationUrl || config.oauth?.clientId) &&
			live.errors.some(error => /\b(401|403)\b|unauthori[sz]ed|www-authenticate|oauth/i.test(error));
		if (oauthPending) {
			return {
				ok: true,
				action: "install",
				server: name,
				...(reservedPreset?.serverName === name ? { preset: reservedPreset.id } : {}),
				changed: true,
				connected: false,
				...(live.status ? { status: live.status } : {}),
				message: `Installed MCP server "${name}" (${scope} config); OAuth authorization is required. Run /mcp reauth ${name} to sign in.`,
			};
		}
		await rollbackCustomWrite(host, filePath, name, previous);
		throw new McpManagementError(
			`Failed to connect MCP server "${name}"; config rolled back: ${live.errors.join("; ")}`,
		);
	}
	return {
		ok: true,
		action: "install",
		server: name,
		...(reservedPreset?.serverName === name ? { preset: reservedPreset.id } : {}),
		changed: true,
		message:
			host.manager && live.status && live.status !== "connected"
				? `Installed MCP server "${name}" (${scope} config); server is ${live.status}.`
				: `Installed MCP server "${name}" (${scope} config).`,
		...(live.status ? { status: live.status, connected: live.connected } : {}),
	};
}

async function findCustomServerLocation(
	host: McpManageHost,
	name: string,
): Promise<{ scope: "user" | "project"; filePath: string; config: MCPServerConfig } | undefined> {
	const cwd = cwdOf(host);
	const enableProject = cfgMcpEnableProjectConfig.get(host.settings);
	const userPath = getMCPConfigPath("user", cwd);
	const projectPath = getMCPConfigPath("project", cwd);
	if (enableProject) {
		const projectConfig = await readMCPConfigFile(projectPath);
		const config = projectConfig.mcpServers?.[name];
		if (config) return { scope: "project", filePath: projectPath, config };
	}
	const userConfig = await readMCPConfigFile(userPath);
	const config = userConfig.mcpServers?.[name];
	if (config) return { scope: "user", filePath: userPath, config };
	return undefined;
}

export async function setMcpServerEnabledManaged(
	host: McpManageHost,
	target: string,
	enabled: boolean,
): Promise<McpMutationResult> {
	const name = target.trim();
	if (!name) throw new McpManagementError("Server name is required.");
	const preset = getMcpPreset(name);
	const location = await findCustomServerLocation(host, name);
	// A real config file entry shadows a preset; operate on it. Otherwise a
	// virtual preset toggles its setting and never writes mcp.json.
	if (!location && preset) {
		const result = await setMcpPresetEnabled(host, preset.id, enabled);
		return { ...result, action: enabled ? "enable" : "disable" };
	}
	const cwd = cwdOf(host);
	const userPath = getMCPConfigPath("user", cwd);
	const projectPath = cfgMcpEnableProjectConfig.get(host.settings) ? getMCPConfigPath("project", cwd) : undefined;
	const managerSource = host.manager?.getSource(name);
	const knownSource = managerSource ?? (location ? sourceForWrittenConfig(cwd, location.scope) : undefined);
	if (!location && !knownSource) {
		const disabled = new Set(await readDisabledServers(userPath));
		const forced = new Set(await readEnabledServers(userPath));
		if (disabled.has(name) || (enabled && forced.has(name))) {
			// A purely discovered/foreign server toggled via user lists.
		} else {
			throw new McpManagementError(`MCP server "${name}" not found.`);
		}
	}
	// Only paths/formats Zeta owns are writable in place; third-party configs
	// use the user allowlist/denylist through setMcpServerEnabled.
	const writableProvider = knownSource?.provider === "native" || knownSource?.provider === "mcp-json";
	const sourcePath = location?.filePath ?? (writableProvider ? knownSource?.path : undefined);
	await setMcpServerEnabled({ userPath, projectPath, sourcePath, name, enabled });
	let live: { connected: boolean; status?: McpServerStatus; errors: string[] } = { connected: false, errors: [] };
	if (!enabled) {
		await host.manager?.disconnectServer(name);
		await refreshHost(host);
	} else {
		live = await connectServerLive(host, name);
	}
	return {
		ok: live.errors.length === 0,
		action: enabled ? "enable" : "disable",
		server: name,
		...(preset?.serverName === name ? { preset: preset.id } : {}),
		changed: true,
		message: enabled ? `Enabled MCP server "${name}".` : `Disabled MCP server "${name}".`,
		...(live.status ? { status: live.status, connected: live.connected } : {}),
		...(live.errors.length ? { errors: live.errors } : {}),
	};
}

export async function removeMcpServerManaged(
	host: McpManageHost,
	target: string,
	options?: { scope?: "user" | "project" },
): Promise<McpMutationResult> {
	const name = target.trim();
	if (!name) throw new McpManagementError("Server name is required.");
	const preset = getMcpPreset(name);
	const cwd = cwdOf(host);
	const userPath = getMCPConfigPath("user", cwd);
	const projectPath = getMCPConfigPath("project", cwd);
	const location = await findCustomServerLocation(host, name);
	if (options?.scope) {
		const scopedPath = options.scope === "user" ? userPath : projectPath;
		const scopedConfig = await readMCPConfigFile(scopedPath);
		if (!scopedConfig.mcpServers?.[name]) {
			throw new McpManagementError(`Server "${name}" not found in ${options.scope} config.`);
		}
		if (host.manager?.getConnectionStatus(name) !== "disconnected") await host.manager?.disconnectServer(name);
		await removeMCPServer(scopedPath, name);
		await refreshHost(host);
		return {
			ok: true,
			action: "remove",
			server: name,
			...(preset?.serverName === name ? { preset: preset.id } : {}),
			changed: true,
			message:
				preset?.serverName === name && getMcpPresetSetting(preset)?.get(host.settings)
					? `Removed server "${name}" from ${options.scope} config; the built-in preset remains installed (use /mcp preset uninstall ${preset.id}).`
					: `Removed server "${name}" from ${options.scope} config.`,
		};
	}
	if (location) {
		if (host.manager?.getConnectionStatus(name) !== "disconnected") await host.manager?.disconnectServer(name);
		await removeMCPServer(location.filePath, name);
		await setServerDisabled(userPath, name, false).catch(() => {});
		await setServerForceEnabled(userPath, name, false).catch(() => {});
		await refreshHost(host);
		return {
			ok: true,
			action: "remove",
			server: name,
			...(preset?.serverName === name ? { preset: preset.id } : {}),
			changed: true,
			message:
				preset?.serverName === name && getMcpPresetSetting(preset)?.get(host.settings)
					? `Removed server "${name}" from ${location.scope} config; the built-in preset remains installed (use /mcp preset uninstall ${preset.id}).`
					: `Removed server "${name}" from ${location.scope} config.`,
		};
	}
	const disabled = new Set(await readDisabledServers(userPath));
	const source = host.manager?.getSource(name);
	if (preset && getMcpPresetSetting(preset)?.get(host.settings)) {
		const result = await uninstallMcpPreset(host, preset.id);
		return { ...result, action: "remove" };
	}
	if (source || disabled.has(name)) {
		if (source && source.provider !== "native" && source.provider !== "mcp-json") {
			throw new McpManagementError(
				`Server "${name}" is defined by ${source.providerName || source.provider}; remove it in that tool's config or disable it with mcp_manage disable.`,
			);
		}
		// Discovered native/standalone server without a config file entry (e.g. the
		// file was removed): hide it via the user denylist.
		await setServerDisabled(userPath, name, true);
		await host.manager?.disconnectServer(name);
		await refreshHost(host);
		return {
			ok: true,
			action: "remove",
			server: name,
			changed: true,
			message: `Server "${name}" is not in a writable config file; disabled it in the user denylist instead.`,
		};
	}
	throw new McpManagementError(`MCP server "${name}" not found.`);
}

export async function reloadMcpRuntime(host: McpManageHost): Promise<McpMutationResult> {
	if (host.reload) {
		const result = await host.reload();
		if (host.manager) await refreshHost(host);
		const errors = result?.errors ? [...result.errors.values()] : [];
		return {
			ok: errors.length === 0,
			action: "reload",
			server: "*",
			changed: true,
			message: errors.length === 0 ? "Reloaded MCP runtime." : "Reloaded MCP runtime with connection errors.",
			...(errors.length ? { errors } : {}),
		};
	}
	const manager = host.manager;
	if (!manager) {
		return {
			ok: true,
			action: "reload",
			server: "*",
			changed: false,
			message: "No live MCP manager in this host; nothing to reload.",
		};
	}
	await manager.disconnectAll();
	const result = await manager.discoverAndConnect({
		...discoveryOptions(host),
		extensionRoots: host.discovery?.extensionRoots,
	});
	await refreshHost(host);
	const errors = [...result.errors.values()];
	return {
		ok: errors.length === 0,
		action: "reload",
		server: "*",
		changed: true,
		message: errors.length === 0 ? "Reloaded MCP runtime." : "Reloaded MCP runtime with connection errors.",
		...(errors.length ? { errors } : {}),
	};
}

export async function requestMcpToolAdmission(host: McpManageHost, name: string): Promise<McpMutationResult> {
	const trimmed = name.trim();
	if (!trimmed) throw new McpManagementError("Tool name is required.");
	const tool = host.manager?.getTools().find(candidate => candidate.name === trimmed);
	if (!tool) {
		throw new McpManagementError(
			`Unknown MCP tool "${trimmed}". Use mcp_manage list/describe to inspect servers; only an exact discovered tool name can be admitted.`,
		);
	}
	if (tool.mcpToolExposure !== "on-demand") {
		throw new McpManagementError(
			`Tool "${trimmed}" is not an on-demand MCP tool; its server already exposes tools normally.`,
		);
	}
	if (!host.requestTool) {
		throw new McpManagementError("This host cannot admit session tools at runtime.");
	}
	const outcome = await host.requestTool(trimmed);
	if (!outcome.enabled) {
		throw new McpManagementError(`Cannot admit MCP tool "${trimmed}": ${outcome.reason ?? "not available"}`);
	}
	return {
		ok: true,
		action: "request_tool",
		server: tool.mcpServerName ?? "",
		changed: true,
		message: `Admitted on-demand MCP tool "${trimmed}" for this session only.`,
	};
}

export function createMcpAdmin(host: McpManageHost): McpAdmin {
	return {
		listServers: () => listMcpServers(host),
		listPresets: () => listMcpPresets(host),
		status: () => mcpStatus(host),
		describe: async (target, toolName) => {
			if (toolName || target.startsWith("mcp__")) return await describeMcpTool(host, target, toolName);
			return await describeMcpServer(host, target);
		},
		installPreset: async target => await installMcpPreset(host, target),
		uninstallPreset: async target => await uninstallMcpPreset(host, target),
		setPresetEnabled: async (target, enabled) => await setMcpPresetEnabled(host, target, enabled),
		installServer: async input => await installMcpServer(host, input),
		enable: async target => await setMcpServerEnabledManaged(host, target, true),
		disable: async target => await setMcpServerEnabledManaged(host, target, false),
		remove: async (target, options) => await removeMcpServerManaged(host, target, options),
		reload: () => reloadMcpRuntime(host),
		requestTool: async name => await requestMcpToolAdmission(host, name),
	};
}

/** Config-only view shared by `zetacode mcp` (no live manager/session). */
export function createCliMcpHost(settings: Settings, cwd: string): McpManageHost {
	return {
		settings,
		cwd,
		discovery: {
			filterExa: true,
		},
	};
}
