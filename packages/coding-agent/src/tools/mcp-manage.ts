import type { AgentTool, AgentToolResult, ToolApprovalDecision } from "@linxiraos/pi-agent-core";
import { type } from "@linxiraos/zeta-schema";
import type { DesignAdmin, DesignFeatureMutation, DesignFeatureStatus, DesignManageAction } from "../design/lifecycle";
import { McpManagementError, type McpAdmin, type McpCustomServerInput, type McpManageAction } from "../mcp/management";
import mcpManageDescription from "../prompts/tools/mcp-manage.md" with { type: "text" };
import { ToolError } from "./tool-errors";
import type { ToolSession } from ".";

type McpManageToolAction = McpManageAction | DesignManageAction;

const mcpManageSchema = type({
	action: type(
		'"list" | "presets" | "servers" | "status" | "describe" | "install" | "enable" | "disable" | "remove" | "reload" | "request_tool" | "design_status" | "design_enable" | "design_disable"',
	).describe("management operation (MCP servers/presets/tools, or the workspace OpenDesign bridge)"),
	"target?": type("string").describe(
		"Server name, preset id/server name, or exact mcp__... tool name (describe/install/enable/disable/remove/request_tool)",
	),
	"tool?": type("string").describe("With describe: one tool name on the target server (returns that one schema only)"),
	"preset?": type("string").describe("Install a built-in preset by id (alias of target for preset install)"),
	"url?": type("string").describe("Custom server HTTP/SSE endpoint URL (install with target as server name)"),
	"command?": type("string").describe("Custom server stdio executable (install with target as server name)"),
	"args?": type("string").array().describe("Custom stdio server arguments"),
	"env?": type({ "[string]": "string" }).describe("Custom stdio server environment variables"),
	"headers?": type({ "[string]": "string" }).describe("Custom HTTP/SSE server headers"),
	"oauth?": type({
		"clientId?": type("string").describe("OAuth client id (e.g. Slack app Client ID)"),
		"clientSecret?": type("string").describe("OAuth client secret (e.g. Slack app Client Secret)"),
		"authorizationUrl?": type("string").describe(
			"Explicit OAuth authorization endpoint (e.g. https://slack.com/oauth/v2_user/authorize)",
		),
		"tokenUrl?": type("string").describe(
			"Explicit OAuth token endpoint (e.g. https://slack.com/api/oauth.v2.user.access)",
		),
		"scope?": type("string").describe("Space/comma separated OAuth scopes to request"),
		"resource?": type("string").describe("RFC 8707 resource indicator (e.g. https://mcp.slack.com)"),
		"redirectUri?": type("string").describe("Exact redirect URI advertised to the provider"),
		"callbackPort?": type("number").describe("Local OAuth callback listen port"),
		"callbackPath?": type("string").describe("Local OAuth callback path"),
		"prompt?": type("string").describe("OAuth prompt parameter sent on authorization"),
	}).describe("Explicit OAuth client/endpoint settings for an HTTP/SSE server; authorize with /mcp reauth"),
	"cwd?": type("string").describe("Custom stdio server working directory"),
	"transport?": type('"http" | "sse" | "stdio"').describe("Custom server transport (inferred when omitted)"),
	"timeout?": type("number").describe("Custom server timeout in milliseconds (>= 0)"),
	"toolExposure?": type('"all" | "on-demand"').describe(
		"Custom server tool exposure; on-demand keeps tools unregistered until individually admitted",
	),
	"scope?": type('"user" | "project"').describe("Install/remove scope (install defaults to user)"),
});

export type McpManageParams = typeof mcpManageSchema.infer;

export interface McpManageDetails {
	action: McpManageToolAction;
	result: unknown;
}

function isReadAction(action: McpManageToolAction): boolean {
	return (
		action === "list" ||
		action === "presets" ||
		action === "servers" ||
		action === "status" ||
		action === "describe" ||
		action === "design_status"
	);
}

function isDesignAction(action: McpManageToolAction): action is DesignManageAction {
	return action === "design_status" || action === "design_enable" || action === "design_disable";
}

/**
 * Top-level, profile-exempt, discoverable MCP management entry. All config and
 * live-state work is delegated to the narrow {@link McpAdmin} callback injected
 * by the owning SDK session; subagents never receive the tool or the callback.
 */
export class McpManageTool implements AgentTool<typeof mcpManageSchema, McpManageDetails> {
	readonly name = "mcp_manage";
	readonly label = "MCP Manage";
	readonly summary = "Manage MCP presets/servers and admit on-demand MCP tools";
	readonly description = mcpManageDescription;
	readonly parameters = mcpManageSchema;
	readonly strict = true;
	readonly loadMode = "discoverable" as const;
	readonly approval = (args: unknown): ToolApprovalDecision => {
		const action =
			typeof args === "object" && args !== null && "action" in args
				? (args as { action?: unknown }).action
				: undefined;
		return typeof action === "string" && isReadAction(action as McpManageToolAction) ? "read" : "write";
	};

	constructor(
		private readonly session: Pick<ToolSession, "mcpAdmin" | "designAdmin" | "taskDepth" | "restrictToolNames">,
	) {}

	static createIf(session: ToolSession): McpManageTool | null {
		if ((session.taskDepth ?? 0) !== 0 || session.restrictToolNames === true) return null;
		return new McpManageTool(session);
	}

	async execute(_id: string, params: McpManageParams): Promise<AgentToolResult<McpManageDetails>> {
		const depth = this.session.taskDepth ?? 0;
		if (depth !== 0 || this.session.restrictToolNames === true) {
			throw new ToolError(
				"mcp_manage is available in top-level Zeta sessions only; subagents cannot change MCP state.",
			);
		}
		const action = params.action as McpManageToolAction;
		try {
			const result = isDesignAction(action)
				? await this.#runDesign(action)
				: await this.#run(this.#requireMcpAdmin(), action, params);
			const text = this.#format(action, result);
			return { content: [{ type: "text", text }], details: { action, result } };
		} catch (error) {
			if (error instanceof McpManagementError) throw new ToolError(error.message);
			if (error instanceof ToolError) throw error;
			throw new ToolError(error instanceof Error ? error.message : String(error));
		}
	}

	#requireMcpAdmin(): McpAdmin {
		const admin = this.session.mcpAdmin;
		if (!admin) {
			throw new ToolError("MCP management is not available in this host (no owning session manager).");
		}
		return admin;
	}

	async #runDesign(action: DesignManageAction): Promise<DesignFeatureStatus | DesignFeatureMutation> {
		const design: DesignAdmin | undefined = this.session.designAdmin;
		if (!design) {
			throw new ToolError("OpenDesign management is not available in this host (no owning session manager).");
		}
		if (action === "design_status") return await design.status();
		if (action === "design_enable") return await design.enable();
		return await design.disable();
	}

	async #run(admin: McpAdmin, action: McpManageAction, params: McpManageParams): Promise<unknown> {
		switch (action) {
			case "list":
			case "servers":
				return await admin.listServers();
			case "presets":
				return await admin.listPresets();
			case "status":
				return await admin.status();
			case "describe": {
				const target = params.target?.trim();
				if (!target)
					throw new ToolError("describe requires target (a server/preset name or exact mcp__... tool name).");
				return await admin.describe(target, params.tool?.trim());
			}
			case "install": {
				if (params.preset) return await admin.installPreset(params.preset);
				const target = params.target?.trim();
				if (!target) throw new ToolError("install requires target (preset id/server name or new server name).");
				const isCustom = Boolean(params.url || params.command);
				if (!isCustom) return await admin.installPreset(target);
				const oauth = params.oauth
					? {
							...(params.oauth.clientId !== undefined ? { clientId: params.oauth.clientId } : {}),
							...(params.oauth.clientSecret !== undefined ? { clientSecret: params.oauth.clientSecret } : {}),
							...(params.oauth.authorizationUrl !== undefined
								? { authorizationUrl: params.oauth.authorizationUrl }
								: {}),
							...(params.oauth.tokenUrl !== undefined ? { tokenUrl: params.oauth.tokenUrl } : {}),
							...(params.oauth.scope !== undefined ? { scope: params.oauth.scope } : {}),
							...(params.oauth.resource !== undefined ? { resource: params.oauth.resource } : {}),
							...(params.oauth.redirectUri !== undefined ? { redirectUri: params.oauth.redirectUri } : {}),
							...(params.oauth.callbackPort !== undefined ? { callbackPort: params.oauth.callbackPort } : {}),
							...(params.oauth.callbackPath !== undefined ? { callbackPath: params.oauth.callbackPath } : {}),
							...(params.oauth.prompt !== undefined ? { prompt: params.oauth.prompt } : {}),
						}
					: undefined;
				const input: McpCustomServerInput = {
					name: target,
					...(params.url !== undefined ? { url: params.url } : {}),
					...(params.command !== undefined ? { command: params.command } : {}),
					...(params.args !== undefined ? { args: params.args } : {}),
					...(params.env !== undefined ? { env: params.env } : {}),
					...(params.cwd !== undefined ? { cwd: params.cwd } : {}),
					...(params.headers !== undefined ? { headers: params.headers } : {}),
					...(oauth && Object.keys(oauth).length > 0 ? { oauth } : {}),
					...(params.transport !== undefined ? { transport: params.transport } : {}),
					...(params.timeout !== undefined ? { timeout: params.timeout } : {}),
					...(params.toolExposure !== undefined ? { toolExposure: params.toolExposure } : {}),
					...(params.scope !== undefined ? { scope: params.scope } : {}),
				};
				return await admin.installServer(input);
			}
			case "enable": {
				const target = params.target?.trim();
				if (!target) throw new ToolError("enable requires target (server or preset name).");
				return await admin.enable(target);
			}
			case "disable": {
				const target = params.target?.trim();
				if (!target) throw new ToolError("disable requires target (server or preset name).");
				return await admin.disable(target);
			}
			case "remove": {
				const target = params.target?.trim();
				if (!target) throw new ToolError("remove requires target (server or preset name).");
				return await admin.remove(target, params.scope ? { scope: params.scope } : undefined);
			}
			case "reload":
				return await admin.reload();
			case "request_tool": {
				const target = params.target?.trim();
				if (!target) throw new ToolError("request_tool requires target: the exact mcp__... tool name to admit.");
				return await admin.requestTool(target);
			}
			default:
				throw new ToolError(`Unknown mcp_manage action: ${String(action)}`);
		}
	}

	#format(action: McpManageToolAction, result: unknown): string {
		if (isReadAction(action)) return JSON.stringify(result, null, 2);
		if (result && typeof result === "object" && "message" in result) {
			const mutation = result as { message?: unknown; errors?: unknown };
			const lines = [String(mutation.message ?? "")];
			if (Array.isArray(mutation.errors) && mutation.errors.length > 0) {
				lines.push(`Errors: ${mutation.errors.map(String).join("; ")}`);
			}
			return lines.join("\n");
		}
		return typeof result === "string" ? result : JSON.stringify(result, null, 2);
	}
}
