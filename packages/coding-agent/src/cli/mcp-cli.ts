/**
 * `zetacode mcp` CLI handlers.
 *
 * Shares the preset/config/live-diagnostics logic in `mcp/management.ts` with
 * `/mcp preset` and `mcp_manage`. The CLI has no session tool registry, so it
 * manages configs/settings and prints status; admission happens in a session.
 */
import {
	describeMcpPreset,
	describeMcpServer,
	describeMcpTool,
	installMcpPreset,
	installMcpServer,
	listMcpPresets,
	listMcpServers,
	mcpStatus,
	removeMcpServerManaged,
	reloadMcpRuntime,
	setMcpServerEnabledManaged,
	uninstallMcpPreset,
	type McpCustomServerInput,
	type McpManageHost,
} from "../mcp/management";
import { getMcpPreset } from "../mcp/presets";
import { initializeWithSettings } from "../discovery";
import { Settings } from "../config/settings";

export type McpCliAction =
	| "list"
	| "presets"
	| "preset"
	| "status"
	| "show"
	| "tools"
	| "install"
	| "enable"
	| "disable"
	| "remove"
	| "reload";

export interface McpCliArgs {
	action: McpCliAction;
	targets: string[];
	flags: {
		json?: boolean;
		url?: string;
		command?: string;
		arg?: string[];
		env?: string[];
		header?: string[];
		transport?: "http" | "sse" | "stdio";
		scope?: "user" | "project";
		timeout?: number;
		toolExposure?: "all" | "on-demand";
		cwd?: string;
		oauthClientId?: string;
		oauthClientSecret?: string;
		oauthAuthorizationUrl?: string;
		oauthTokenUrl?: string;
		oauthScope?: string;
		oauthResource?: string;
		oauthRedirectUri?: string;
		oauthCallbackPort?: number;
	};
	/** Test seam: management host; defaults to a config-only host. */
	host?: McpManageHost;
}

function parseKeyValues(entries: string[] | undefined): Record<string, string> | undefined {
	if (!entries || entries.length === 0) return undefined;
	const record: Record<string, string> = {};
	for (const entry of entries) {
		const at = entry.indexOf("=");
		if (at <= 0) throw new Error(`Expected key=value, got: ${entry}`);
		record[entry.slice(0, at)] = entry.slice(at + 1);
	}
	return record;
}

async function resolveHost(
	args: McpCliArgs,
): Promise<{ host: McpManageHost; flush: () => Promise<void>; release: () => void }> {
	if (args.host) return { host: args.host, flush: async () => {}, release: () => {} };
	const cwd = args.flags.cwd ?? process.cwd();
	const settings = await Settings.loadIsolated({ cwd });
	// Discovery providers (notably mcp-presets and disabledProviders) read the
	// capability-bound settings, so bind this isolated CLI view for the duration
	// of the command and release it in the finally path.
	const release = initializeWithSettings(settings);
	return {
		host: { settings, cwd, discovery: { filterExa: true } },
		flush: () => settings.flush(),
		release,
	};
}

function printJson(value: unknown): void {
	process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function printPresetLines(presets: Awaited<ReturnType<typeof listMcpPresets>>): void {
	if (presets.length === 0) {
		process.stdout.write("No built-in MCP presets.\n");
		return;
	}
	for (const preset of presets) {
		const state = preset.projectBlocked
			? "blocked-by-project"
			: preset.shadowed
				? `shadowed${preset.shadowedBy ? `:${preset.shadowedBy}` : ""}`
				: preset.enabled
					? "installed"
					: "available";
		const kind = preset.readOnly ? "read-only tools" : "tools";
		const location = preset.url ?? (preset.toolExposure === "on-demand" ? "(preset)" : "(stdio)");
		process.stdout.write(
			`${preset.id} | ${state} | ${location} | ${preset.toolCount} ${kind} | ${preset.toolExposure}\n`,
		);
	}
}

export async function runMcpCommand(args: McpCliArgs): Promise<number> {
	const { host, flush, release } = await resolveHost(args);
	try {
		let result: unknown;
		switch (args.action) {
			case "list": {
				const servers = await listMcpServers(host);
				if (args.flags.json) printJson({ servers });
				else if (servers.length === 0) process.stdout.write("No MCP servers configured.\n");
				else {
					for (const server of servers) {
						process.stdout.write(
							`${server.name} | ${server.enabled ? server.status : "disabled"} | ${server.transport} | ${server.exposure} | ${server.toolCount} tools | ${server.sourceProvider}${server.preset ? ` (preset ${server.preset})` : ""}\n`,
						);
					}
				}
				return 0;
			}
			case "presets": {
				const presets = await listMcpPresets(host);
				if (args.flags.json) printJson({ presets });
				else printPresetLines(presets);
				return 0;
			}
			case "preset": {
				const sub = (args.targets[0] ?? "list").toLowerCase();
				const target = args.targets.slice(1).join(" ").trim();
				if (sub === "list") {
					const presets = await listMcpPresets(host);
					if (args.flags.json) printJson({ presets });
					else printPresetLines(presets);
					return 0;
				}
				if (!target) throw new Error(`Usage: ${process.argv[1] ?? "zetacode"} mcp preset ${sub} <preset>`);
				if (sub === "show") {
					const detail = await describeMcpPreset(host, target);
					if (args.flags.json) printJson(detail);
					else {
						process.stdout.write(`${detail.id} — ${detail.description}\n`);
						for (const tool of detail.tools) {
							process.stdout.write(`  ${tool.name} — ${tool.description}\n`);
						}
					}
					return 0;
				}
				if (sub === "install" || sub === "uninstall") {
					result =
						sub === "install" ? await installMcpPreset(host, target) : await uninstallMcpPreset(host, target);
					await flush();
					if (args.flags.json) printJson(result);
					else process.stdout.write(`${(result as { message: string }).message}\n`);
					return 0;
				}
				throw new Error(`Unknown mcp preset action: ${sub}. Use list|show|install|uninstall.`);
			}
			case "status": {
				const status = await mcpStatus(host);
				if (args.flags.json) printJson(status);
				else {
					process.stdout.write(
						`Presets: ${status.presets.installed.join(", ") || "none"} installed (${status.presets.available.join(", ")} available)\n`,
					);
					process.stdout.write(
						`Servers: ${status.servers.total} total, ${status.servers.connected} connected, ${status.servers.connecting} connecting, ${status.servers.disconnected} disconnected, ${status.servers.inactive} inactive\n`,
					);
					process.stdout.write(
						`On-demand: ${status.servers.onDemand} servers, ${status.servers.onDemandAdmitted} tools admitted in sessions\n`,
					);
				}
				return 0;
			}
			case "show":
			case "tools": {
				const target = args.targets.join(" ").trim();
				if (!target) throw new Error(`Usage: mcp ${args.action} <server|mcp__tool>`);
				if (args.action === "show" && getMcpPreset(target)) {
					result = await describeMcpPreset(host, target);
				} else if (target.startsWith("mcp__") || args.action === "tools") {
					try {
						result = await describeMcpTool(host, target);
					} catch {
						result = await describeMcpServer(host, target);
					}
				} else {
					result = await describeMcpServer(host, target);
				}
				if (args.flags.json) printJson(result);
				else process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
				return 0;
			}
			case "install": {
				const target = args.targets.join(" ").trim();
				if (!target) throw new Error("Usage: mcp install <preset|server> [--url <url> | --command <cmd>]");
				const isCustom = Boolean(args.flags.url || args.flags.command);
				if (!isCustom) {
					result = await installMcpPreset(host, target);
				} else {
					const oauth = {
						...(args.flags.oauthClientId ? { clientId: args.flags.oauthClientId } : {}),
						...(args.flags.oauthClientSecret ? { clientSecret: args.flags.oauthClientSecret } : {}),
						...(args.flags.oauthAuthorizationUrl ? { authorizationUrl: args.flags.oauthAuthorizationUrl } : {}),
						...(args.flags.oauthTokenUrl ? { tokenUrl: args.flags.oauthTokenUrl } : {}),
						...(args.flags.oauthScope ? { scope: args.flags.oauthScope } : {}),
						...(args.flags.oauthResource ? { resource: args.flags.oauthResource } : {}),
						...(args.flags.oauthRedirectUri ? { redirectUri: args.flags.oauthRedirectUri } : {}),
						...(args.flags.oauthCallbackPort !== undefined ? { callbackPort: args.flags.oauthCallbackPort } : {}),
					};
					const input: McpCustomServerInput = {
						name: target,
						...(args.flags.url ? { url: args.flags.url } : {}),
						...(args.flags.command ? { command: args.flags.command } : {}),
						...(args.flags.arg?.length ? { args: args.flags.arg } : {}),
						...(parseKeyValues(args.flags.env) ? { env: parseKeyValues(args.flags.env) } : {}),
						...(parseKeyValues(args.flags.header) ? { headers: parseKeyValues(args.flags.header) } : {}),
						...(Object.keys(oauth).length > 0 ? { oauth } : {}),
						...(args.flags.transport ? { transport: args.flags.transport } : {}),
						...(args.flags.scope ? { scope: args.flags.scope } : {}),
						...(args.flags.timeout !== undefined ? { timeout: args.flags.timeout } : {}),
						...(args.flags.toolExposure ? { toolExposure: args.flags.toolExposure } : {}),
					};
					result = await installMcpServer(host, input);
				}
				await flush();
				if (args.flags.json) printJson(result);
				else process.stdout.write(`${(result as { message: string }).message}\n`);
				return 0;
			}
			case "enable":
			case "disable": {
				const target = args.targets.join(" ").trim();
				if (!target) throw new Error(`Usage: mcp ${args.action} <server|preset>`);
				result = await setMcpServerEnabledManaged(host, target, args.action === "enable");
				await flush();
				if (args.flags.json) printJson(result);
				else process.stdout.write(`${(result as { message: string }).message}\n`);
				return 0;
			}
			case "remove": {
				const target = args.targets.join(" ").trim();
				if (!target) throw new Error("Usage: mcp remove <server|preset> [--scope user|project]");
				result = await removeMcpServerManaged(
					host,
					target,
					args.flags.scope ? { scope: args.flags.scope } : undefined,
				);
				await flush();
				if (args.flags.json) printJson(result);
				else process.stdout.write(`${(result as { message: string }).message}\n`);
				return 0;
			}
			case "reload": {
				result = await reloadMcpRuntime(host);
				if (args.flags.json) printJson(result);
				else process.stdout.write(`${(result as { message: string }).message}\n`);
				return 0;
			}
		}
	} catch (error) {
		process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
		return 1;
	} finally {
		release();
	}
}
