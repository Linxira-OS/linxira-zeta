import { errorMessage, getMCPConfigPath, logger } from "@linxiraos/pi-utils";
import { connectToServer, disconnectServer, listPrompts, listResources, listTools } from "../../mcp/client";
import { isMcpServerEnabled } from "../../mcp/config";
import {
	addMCPServer,
	readDisabledServers,
	readEnabledServers,
	readMCPConfigFile,
	removeMCPServer,
	setMcpServerEnabled,
} from "../../mcp/config-writer";
import { cfgMcpEnableProjectConfig } from "../../mcp/settings";
import { MCPManager } from "../../mcp/manager";
import {
	describeMcpPreset,
	listMcpPresets,
	uninstallMcpPreset,
	setMcpPresetEnabled,
	type McpManageHost,
} from "../../mcp/management";
import { getMcpPreset, getMcpPresetSetting } from "../../mcp/presets";
import {
	findMcpServerForAuth,
	MCPOAuthCancelledError,
	McpReauthRefusalError,
	reauthorizeMcpServer,
} from "../../mcp/oauth-reauth";
import type { MCPServerConfig, MCPServerConnection } from "../../mcp/types";
import { parseCommandArgs } from "../../utils/command-args";
import { openPath } from "../../utils/open";
import type { ParsedSlashCommand, SlashCommandResult, SlashCommandRuntime } from "../types";
import { commandConsumed, parseNamedScopeArgs, parseSubcommand, usage } from "./parse";

type AcpMcpScope = "user" | "project";

interface ParsedMcpAddArgs {
	name?: string;
	scope: AcpMcpScope;
	url?: string;
	transport: "http" | "sse";
	authToken?: string;
	commandTokens?: string[];
	error?: string;
}

type McpAddOptionParser = (parsed: ParsedMcpAddArgs, value: string | undefined) => string | undefined;

const MCP_ADD_USAGE =
	"Usage: /mcp add <name> [--scope project|user] [--url <url> --transport http|sse] [--token <token>] [-- <command...>]";

const MCP_ADD_OPTION_PARSERS = new Map<string, McpAddOptionParser>([
	[
		"--scope",
		(parsed, value) => {
			if (!value || (value !== "project" && value !== "user")) return "Invalid --scope value. Use project or user.";
			parsed.scope = value;
			return undefined;
		},
	],
	[
		"--url",
		(parsed, value) => {
			if (!value) return "Missing value for --url.";
			parsed.url = value;
			return undefined;
		},
	],
	[
		"--transport",
		(parsed, value) => {
			if (!value || (value !== "http" && value !== "sse")) return "Invalid --transport value. Use http or sse.";
			parsed.transport = value;
			return undefined;
		},
	],
	[
		"--token",
		(parsed, value) => {
			if (!value) return "Missing value for --token.";
			parsed.authToken = value;
			return undefined;
		},
	],
]);

interface McpConfigEntry {
	name: string;
	config: MCPServerConfig;
	scope: AcpMcpScope;
	enabled: boolean;
}

async function readMcpConfigEntries(runtime: SlashCommandRuntime): Promise<McpConfigEntry[]> {
	const userPath = getMCPConfigPath("user", runtime.cwd);
	const projectPath = getMCPConfigPath("project", runtime.cwd);
	const enableProjectConfig = cfgMcpEnableProjectConfig.get(runtime.settings);
	const [userConfig, projectConfig] = await Promise.all([
		readMCPConfigFile(userPath),
		enableProjectConfig ? readMCPConfigFile(projectPath) : Promise.resolve(null),
	]);
	const overrideLists = {
		disabledServers: new Set(Array.isArray(userConfig.disabledServers) ? userConfig.disabledServers : []),
		enabledServers: new Set(Array.isArray(userConfig.enabledServers) ? userConfig.enabledServers : []),
	};
	const entries: McpConfigEntry[] = [];
	const seen = new Set<string>();
	const addEntry = (name: string, config: MCPServerConfig, scope: AcpMcpScope): void => {
		if (seen.has(name)) return;
		// Disabled project entries still shadow same-named user entries.
		seen.add(name);
		const enabled = isMcpServerEnabled(name, config, overrideLists);
		entries.push({ name, config, scope, enabled });
	};
	for (const [name, config] of Object.entries(projectConfig?.mcpServers ?? {})) {
		addEntry(name, config, "project");
	}
	for (const [name, config] of Object.entries(userConfig.mcpServers ?? {})) {
		addEntry(name, config, "user");
	}
	return entries;
}

async function getMcpConfiguredServers(runtime: SlashCommandRuntime): Promise<McpConfigEntry[]> {
	const entries = await readMcpConfigEntries(runtime);
	return entries.filter(entry => entry.enabled);
}

const ACP_PRESET_NOTE =
	"Saved for Zeta-hosted sessions; this ACP session's MCP servers are client-managed, so the preset does not activate here.";

/**
 * Config/settings-only host for ACP/CLI `/mcp preset`: an ACP-owned MCP
 * session never loads on-disk MCP configuration, so a preset can persist for
 * future Zeta-hosted sessions but must not touch the client-declared manager.
 */
function createAcpManagementHost(runtime: SlashCommandRuntime): McpManageHost {
	return {
		settings: runtime.settings,
		cwd: runtime.cwd,
		discovery: { filterExa: true },
	};
}

function validateParsedMcpAddArgs(parsed: ParsedMcpAddArgs): ParsedMcpAddArgs {
	const hasCommand = (parsed.commandTokens?.length ?? 0) > 0;
	const hasUrl = Boolean(parsed.url);
	if (!hasCommand && !hasUrl) {
		return {
			...parsed,
			error: "Provide --url or -- <command...> for non-interactive add. Usage: /mcp add <name> [--scope project|user] [--url <url> --transport http|sse] [--token <token>] [-- <command...>]",
		};
	}
	if (!parsed.name) return { ...parsed, error: "Server name required. Usage: /mcp add <name> ..." };
	if (hasCommand && hasUrl) return { ...parsed, error: "Use either --url or -- <command...>, not both." };
	if (parsed.authToken && !hasUrl) return { ...parsed, error: "--token requires --url (HTTP/SSE transport)." };
	return parsed;
}

function parseMcpAddArgs(rest: string): ParsedMcpAddArgs {
	const tokens = parseCommandArgs(rest);
	const parsed: ParsedMcpAddArgs = { scope: "project", transport: "http" };
	if (tokens.length === 0) return parsed;

	let index = 0;
	if (!tokens[0]!.startsWith("-")) {
		parsed.name = tokens[0];
		index = 1;
	}

	while (index < tokens.length) {
		const arg = tokens[index]!;
		if (arg === "--") {
			parsed.commandTokens = tokens.slice(index + 1);
			break;
		}
		const parser = MCP_ADD_OPTION_PARSERS.get(arg);
		if (!parser) return { ...parsed, error: `Unknown option: ${arg}` };
		const error = parser(parsed, tokens[index + 1]);
		if (error) return { ...parsed, error };
		index += 2;
	}

	return validateParsedMcpAddArgs(parsed);
}

async function withPreparedMcpConnection<T>(
	runtime: SlashCommandRuntime,
	name: string,
	config: MCPServerConfig,
	fn: (connection: MCPServerConnection) => Promise<T>,
): Promise<T> {
	let connection: MCPServerConnection | undefined;
	try {
		const manager = new MCPManager(runtime.cwd);
		// Auth storage must be wired in before prepareConfig so OAuth-backed
		// servers can refresh credentials and inject Authorization headers.
		// Without this, `/mcp test|resources|prompts` silently fails for any
		// server saved by the TUI/reauth path.
		manager.setAuthStorage(runtime.session.modelRegistry.authStorage);
		const resolvedConfig = await manager.prepareConfig(config);
		// Live: these commands report what the server says now, not what the host's store remembers.
		connection = await connectToServer(name, resolvedConfig, { live: true, cwd: runtime.cwd });
		return await fn(connection);
	} finally {
		if (connection) {
			// Await cleanup so the stdio subprocess / HTTP DELETE has actually
			// released the resource before this helper returns. Fire-and-forget
			// here races with subsequent connect attempts and turns close
			// failures into unhandled rejections.
			try {
				await disconnectServer(connection);
			} catch (err) {
				logger.warn("MCP disconnect after temporary connection failed", { name, err });
			}
		}
	}
}

async function collectConnectedMcpLines(
	runtime: SlashCommandRuntime,
	collect: (serverName: string, connection: MCPServerConnection) => Promise<string[]>,
): Promise<string[] | undefined> {
	const servers = await getMcpConfiguredServers(runtime);
	if (servers.length === 0) return undefined;

	const lines: string[] = [];
	for (const { name, config } of servers) {
		try {
			const collected = await withPreparedMcpConnection(runtime, name, config, connection =>
				collect(name, connection),
			);
			lines.push(...collected);
		} catch {
			// unreachable server: skip silently
		}
	}
	return lines;
}

async function handleResourcesCommand(runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	const lines = await collectConnectedMcpLines(runtime, async (name, connection) => {
		const resources = await listResources(connection);
		return resources.map(resource => `${name}/${resource.uri}`);
	});
	if (!lines) {
		await runtime.output("No MCP servers configured.");
		return commandConsumed();
	}
	await runtime.output(lines.length > 0 ? lines.join("\n") : "No resources available on connected servers.");
	return commandConsumed();
}

async function handlePromptsCommand(runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	const lines = await collectConnectedMcpLines(runtime, async (name, connection) => {
		const prompts = await listPrompts(connection);
		return prompts.map(prompt => `${name}/${prompt.name}${prompt.description ? ` — ${prompt.description}` : ""}`);
	});
	if (!lines) {
		await runtime.output("No MCP servers configured.");
		return commandConsumed();
	}
	await runtime.output(lines.length > 0 ? lines.join("\n") : "No prompts available on connected servers.");
	return commandConsumed();
}

async function handleTestCommand(rest: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	const name = rest.split(/\s+/)[0]?.trim() ?? "";
	if (!name) return usage("Usage: /mcp test <name>", runtime);
	const servers = await getMcpConfiguredServers(runtime);
	const server = servers.find(item => item.name === name);
	if (!server) return usage(`Server "${name}" not found. Run /mcp list to see configured servers.`, runtime);

	try {
		return await withPreparedMcpConnection(runtime, name, server.config, async connection => {
			const tools = await listTools(connection);
			const lines = [`Server "${name}" connected (${tools.length} tools).`];
			for (const tool of tools) lines.push(`  - ${tool.name}`);
			await runtime.output(lines.join("\n"));
			return commandConsumed();
		});
	} catch (err) {
		return usage(`Connection to "${name}" failed: ${errorMessage(err)}`, runtime);
	}
}

function buildMcpServerConfig(parsed: ParsedMcpAddArgs): MCPServerConfig | undefined {
	if (parsed.commandTokens && parsed.commandTokens.length > 0) {
		const [command, ...args] = parsed.commandTokens;
		return { type: "stdio", command: command!, args: args.length > 0 ? args : undefined } as MCPServerConfig;
	}
	if (!parsed.url) return undefined;
	const normalizedUrl = /^https?:\/\//i.test(parsed.url) ? parsed.url : `https://${parsed.url}`;
	return {
		type: parsed.transport === "sse" ? "sse" : "http",
		url: normalizedUrl,
		headers: parsed.authToken ? { Authorization: `Bearer ${parsed.authToken}` } : undefined,
	} as MCPServerConfig;
}

async function handleAddCommand(rest: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	if (!rest) return usage(MCP_ADD_USAGE, runtime);
	const parsed = parseMcpAddArgs(rest);
	if (parsed.error) return usage(parsed.error, runtime);
	if (!parsed.name) return usage(MCP_ADD_USAGE, runtime);
	const config = buildMcpServerConfig(parsed);
	if (!config) return usage(MCP_ADD_USAGE, runtime);
	try {
		const filePath = getMCPConfigPath(parsed.scope, runtime.cwd);
		await addMCPServer(filePath, parsed.name, config);
		await runtime.output(`Added MCP server "${parsed.name}" (${parsed.scope}).`);
		return commandConsumed();
	} catch (err) {
		return usage(`Failed to add server: ${errorMessage(err)}`, runtime);
	}
}

async function handleListCommand(runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	try {
		const entries = await readMcpConfigEntries(runtime);
		const presets = (await listMcpPresets(createAcpManagementHost(runtime))).filter(
			preset => preset.installed && !preset.shadowed,
		);
		if (entries.length === 0 && presets.length === 0) {
			await runtime.output("No MCP servers configured.");
			return commandConsumed();
		}
		const rows = entries.map(({ name, config, scope, enabled }) => {
			const type = config.type ?? "stdio";
			let location: string | undefined;
			if (config.type === "http" || config.type === "sse") {
				// Strip query string and userinfo from URLs to avoid leaking
				// API keys carried in the query (e.g. `?apiKey=…`). Skip the
				// redaction entirely for missing/empty URLs so the row falls
				// back to `(unknown)` rather than the misleading `(hidden)`
				// label reserved for unparseable values.
				const raw = (config as { url?: string }).url;
				if (raw) {
					try {
						const parsed = new URL(raw);
						const pathOnly = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname : "";
						location = `${parsed.origin}${pathOnly}`;
					} catch {
						location = "(hidden)";
					}
				}
			} else {
				location = (config as { command: string }).command;
			}
			return `${name} | ${type} | ${enabled ? "enabled" : "disabled"} | ${location ?? "(unknown)"} [${scope}]`;
		});
		for (const preset of presets) {
			if (entries.some(entry => entry.name === preset.serverName)) continue;
			const location = preset.url ? redactUrl(preset.url) : "(preset)";
			rows.push(`${preset.serverName} | http | enabled | ${location} [preset]`);
		}
		await runtime.output(rows.join("\n"));
		return commandConsumed();
	} catch (err) {
		return usage(`Failed to list MCP servers: ${errorMessage(err)}`, runtime);
	}
}

function redactUrl(raw: string): string {
	try {
		const parsed = new URL(raw);
		const pathOnly = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname : "";
		return `${parsed.origin}${pathOnly}`;
	} catch {
		return "(hidden)";
	}
}

async function handleEnableDisableCommand(
	verb: "enable" | "disable",
	rest: string,
	runtime: SlashCommandRuntime,
): Promise<SlashCommandResult> {
	const name = rest.split(/\s+/)[0] ?? "";
	if (!name) return usage(`Usage: /mcp ${verb} <name>`, runtime);
	const enabled = verb === "enable";
	try {
		const entries = await readMcpConfigEntries(runtime);
		const entry = entries.find(item => item.name === name);
		const enableProjectConfig = cfgMcpEnableProjectConfig.get(runtime.settings);
		const userPath = getMCPConfigPath("user", runtime.cwd);
		if (!entry) {
			const preset = getMcpPreset(name);
			if (preset) {
				const result = await setMcpPresetEnabled(createAcpManagementHost(runtime), preset.id, enabled);
				await runtime.output(`${result.message}\n${ACP_PRESET_NOTE}`);
				return commandConsumed();
			}
			const [disabledList, enabledList] = await Promise.all([
				readDisabledServers(userPath),
				readEnabledServers(userPath),
			]);
			if (enabled && !disabledList.includes(name) && !enabledList.includes(name)) {
				return usage(`Server "${name}" not found in user or project config.`, runtime);
			}
		}
		await setMcpServerEnabled({
			userPath,
			projectPath: enableProjectConfig ? getMCPConfigPath("project", runtime.cwd) : undefined,
			sourcePath: entry ? getMCPConfigPath(entry.scope, runtime.cwd) : undefined,
			name,
			enabled,
		});
		await runtime.output(
			entry
				? `Server "${name}" ${enabled ? "enabled" : "disabled"} (${entry.scope} config).`
				: `Server "${name}" ${enabled ? "enabled" : "disabled"}.`,
		);
		return commandConsumed();
	} catch (err) {
		return usage(`Failed to ${verb} MCP server: ${errorMessage(err)}`, runtime);
	}
}

async function handleRemoveCommand(rest: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	const parsed = parseNamedScopeArgs(rest, "Invalid --scope value. Use project or user.");
	if (parsed.error) return usage(parsed.error, runtime);
	if (!parsed.name) return usage("Usage: /mcp remove <name> [--scope project|user]", runtime);
	try {
		const preset = getMcpPreset(parsed.name);
		if (preset) {
			const enableProjectConfig = cfgMcpEnableProjectConfig.get(runtime.settings);
			const [userConfig, projectConfig] = await Promise.all([
				readMCPConfigFile(getMCPConfigPath("user", runtime.cwd)),
				enableProjectConfig ? readMCPConfigFile(getMCPConfigPath("project", runtime.cwd)) : Promise.resolve(null),
			]);
			if (!userConfig.mcpServers?.[parsed.name] && !projectConfig?.mcpServers?.[parsed.name]) {
				if (getMcpPresetSetting(preset)?.get(runtime.settings)) {
					const result = await uninstallMcpPreset(createAcpManagementHost(runtime), preset.id);
					await runtime.output(`${result.message}\n${ACP_PRESET_NOTE}`);
					return commandConsumed();
				}
				return usage(
					`Server "${parsed.name}" is a built-in MCP preset (mcp.presets.${preset.id}) and is not installed. Use /mcp preset install ${preset.id}.`,
					runtime,
				);
			}
		}
		const filePath = getMCPConfigPath(parsed.scope, runtime.cwd);
		await removeMCPServer(filePath, parsed.name);
		await runtime.output(`Removed server "${parsed.name}" from ${parsed.scope} config.`);
		return commandConsumed();
	} catch (err) {
		return usage(`Failed to remove MCP server: ${errorMessage(err)}`, runtime);
	}
}

/**
 * `/mcp reauth <name>` for ACP/text/RPC mode: the shared engine in
 * `mcp/oauth-reauth.ts` (same browser flow, client-credential assembly, and
 * persistence policy as the TUI) presented as plain text.
 *
 * zetacode usually runs on the user's machine when driven over ACP (emacs via
 * agent-shell, Zed), so opening the browser works like the TUI. No clipboard
 * copy: OSC 52 escape sequences would corrupt the ACP JSON-RPC stream on
 * stdout, so the URL is emitted as text for the client to render. No
 * manual-code input either (ACP has no composer to claim), so the OAuth
 * redirect must reach this machine's local callback server: the printed URL
 * helps when the browser fails to open, not when zetacode runs on a remote host.
 */
async function handleReauthCommand(rest: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	// `reauth` takes no other flags, so the entire rest is the server name —
	// `validateServerName` permits spaces, and splitting on whitespace (or
	// un-quoting) would truncate "MaaS Slack" to "MaaS".
	const name = rest.trim();
	if (!name) return usage("Usage: /mcp reauth <name>", runtime);
	const found = await findMcpServerForAuth(name, runtime.cwd, runtime.mcpManager, {
		preferManager: true,
		// `mcp.enableProjectConfig: false` opts the project out of project-scoped
		// config; the lookup must not resurrect (or write bindings for) an
		// opted-out entry.
		enableProjectConfig: cfgMcpEnableProjectConfig.get(runtime.settings),
	});
	if (!found) {
		const preset = getMcpPreset(name);
		if (preset) {
			return usage(
				`Server "${name}" is a built-in MCP preset (mcp.presets.${preset.id}). Use /mcp preset show ${preset.id} or add a user-level same-name server in mcp.json to customize it.`,
				runtime,
			);
		}
		return usage(`Server "${name}" not found. Run /mcp list to see configured servers.`, runtime);
	}
	if (found.discovered && runtime.mcpManager?.getSource(name)?.provider === "mcp-presets") {
		const preset = getMcpPreset(name);
		return usage(
			`Server "${name}" is a built-in MCP preset (mcp.presets.${preset?.id ?? name}); it has no user-editable OAuth config. Add a user-level same-name server in mcp.json to customize it.`,
			runtime,
		);
	}

	const emit = (text: string): void => {
		void Promise.resolve(runtime.output(text)).catch(() => {});
	};
	const run = async (): Promise<SlashCommandResult> => {
		try {
			await reauthorizeMcpServer(name, found, {
				authStorage: runtime.session.modelRegistry.authStorage,
				signal: runtime.signal,
				cwd: runtime.cwd,
				onReauthorizing: () => emit(`Reauthorizing "${name}"… opening your browser (5 minute timeout).`),
				onAuth: info => {
					openPath(info.url);
					emit(
						[
							"━━━ OAuth Authorization Required ━━━",
							"Opening your browser to authorize. If it did not open:",
							info.url,
							...(info.instructions ? ["", info.instructions] : []),
						].join("\n"),
					);
				},
				onProgress: message => emit(message),
			});
			// Ask the host to pick the fresh credential up now when it keeps a
			// live manager for this server (the ACP session manager does); RPC
			// and print mode have none, so the guidance says what to do instead.
			const state = await runtime.reconnectMcpServer?.(name, found.config);
			const suffix =
				state === "connected"
					? " Server reconnected."
					: state === "connecting"
						? " Server reconnecting…"
						: state === "disconnected"
							? " Server still disconnected; restart the session (or reconnect it interactively) to use the fresh credential."
							: " Credentials apply on the next connection; restart the session if the server stays disconnected.";
			emit(`✓ Reauthorized "${name}" (${found.scope} config).${suffix}`);
			return commandConsumed();
		} catch (error) {
			if (error instanceof McpReauthRefusalError) {
				return usage(error.message, runtime);
			}
			if (error instanceof MCPOAuthCancelledError) {
				emit(`Reauthorization cancelled for "${name}".`);
				return commandConsumed();
			}
			return usage(`Failed to reauthorize server "${name}": ${errorMessage(error)}`, runtime);
		}
	};

	// RPC's prompt API must return immediately and keep its serialized command
	// queue free for `abort`; a browser wait would otherwise park it for up to
	// five minutes (same dispatch as /compact and /handoff use).
	if (runtime.runCommandInBackground) {
		runtime.runCommandInBackground(() =>
			run().then(
				() => undefined,
				() => undefined,
			),
		);
		return commandConsumed();
	}
	return await run();
}

const MCP_HELP_TEXT = [
	"MCP server management (ACP mode)",
	"  /mcp list                                               List configured servers",
	"  /mcp enable <name>                                      Enable a server",
	"  /mcp disable <name>                                     Disable a server",
	"  /mcp remove <name> [--scope project|user]               Remove a server",
	"  /mcp preset list|install|uninstall|show <preset>        Manage built-in MCP presets (StyleKit, Sculta)",
	"  /mcp reload                                             Reload MCP runtime",
	"  /mcp resources                                          List resources from all servers",
	"  /mcp prompts                                            List prompts from all servers",
	"  /mcp test <name>                                        Test connection to a server",
	"  /mcp reauth <name>                                      Reauthorize OAuth for a server (opens browser)",
	"  /mcp add <name> [--scope project|user] [--url <url>]    Add a server (non-interactive)",
	"  /mcp add <name> [-- <command...>]                       Add a stdio server",
	"  /mcp help                                               Show this help",
].join("\n");

async function handlePresetCommand(rest: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	const tokens = parseCommandArgs(rest);
	const action = (tokens[0] ?? "list").toLowerCase();
	const target = tokens.slice(1).join(" ").trim();
	const host = createAcpManagementHost(runtime);
	try {
		if (action === "list") {
			const presets = await listMcpPresets(host);
			await runtime.output(
				presets.length === 0
					? "No built-in MCP presets."
					: presets
							.map(preset => {
								const state = preset.projectBlocked
									? "blocked by project settings"
									: preset.shadowed
										? `shadowed${preset.shadowedBy ? ` by ${preset.shadowedBy}` : ""}`
										: preset.enabled
											? "installed"
											: "available";
								const kind = preset.readOnly ? "read-only tools" : "tools";
								const location = preset.url ?? (preset.toolExposure === "on-demand" ? "(preset)" : "(stdio)");
								return `${preset.id} | ${state} | ${location} | ${preset.toolCount} ${kind} | ${preset.toolExposure}`;
							})
							.join("\n"),
			);
			return commandConsumed();
		}
		if (!target) return usage(`Usage: /mcp preset ${action} <preset>`, runtime);
		if (action === "show") {
			const detail = await describeMcpPreset(host, target);
			await runtime.output(JSON.stringify(detail, null, 2));
			return commandConsumed();
		}
		if (action === "install" || action === "uninstall") {
			const result = await setMcpPresetEnabled(host, target, action === "install");
			await runtime.output(`${result.message}\n${ACP_PRESET_NOTE}`);
			return commandConsumed();
		}
		return usage(`Unknown /mcp preset subcommand: ${action}. Use /mcp preset list|install|uninstall|show.`, runtime);
	} catch (err) {
		return usage(errorMessage(err), runtime);
	}
}

const TUI_ONLY_MCP_VERBS = new Set(["unauth", "reconnect"]);

/** ACP/text-mode `/mcp` handler. Shared by both dispatchers via the spec. */
export async function handleMcpAcp(
	command: ParsedSlashCommand,
	runtime: SlashCommandRuntime,
): Promise<SlashCommandResult> {
	const { verb, rest } = parseSubcommand(command.args);
	if (!verb || verb === "help") {
		await runtime.output(MCP_HELP_TEXT);
		return commandConsumed();
	}
	if (verb === "notifications") {
		return usage(
			"MCP notifications require the TUI client (live MCPManager). Use /mcp list to see server status.",
			runtime,
		);
	}
	if (TUI_ONLY_MCP_VERBS.has(verb)) {
		return usage(`/mcp ${verb} requires OAuth or browser flows only available in the TUI client.`, runtime);
	}
	switch (verb) {
		case "resources":
			return await handleResourcesCommand(runtime);
		case "prompts":
			return await handlePromptsCommand(runtime);
		case "test":
			return await handleTestCommand(rest, runtime);
		case "reauth":
			return await handleReauthCommand(rest, runtime);
		case "add":
			return await handleAddCommand(rest, runtime);
		case "reload":
			await runtime.refreshCommands();
			await runtime.output("MCP runtime reload requested.");
			return commandConsumed();
		case "list":
			return await handleListCommand(runtime);
		case "enable":
		case "disable":
			return await handleEnableDisableCommand(verb, rest, runtime);
		case "remove":
		case "rm":
			return await handleRemoveCommand(rest, runtime);
		case "preset":
			return await handlePresetCommand(rest, runtime);
		default:
			return usage(`Unknown /mcp subcommand: ${verb}. Use /mcp help for available subcommands.`, runtime);
	}
}
