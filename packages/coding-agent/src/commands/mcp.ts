/**
 * Manage MCP servers and built-in presets.
 */
import { Args, Command, Flags } from "@linxiraos/pi-utils/cli";
import { mcpHelp as commandHelp } from "../cli/command-help";
import { runMcpCommand, type McpCliAction } from "../cli/mcp-cli";

const ACTIONS: McpCliAction[] = [
	"list",
	"presets",
	"preset",
	"status",
	"show",
	"tools",
	"install",
	"enable",
	"disable",
	"remove",
	"reload",
];

export default class Mcp extends Command {
	static description = commandHelp.description;
	static args = {
		action: Args.string({ description: "MCP action", required: false, options: ACTIONS }),
		targets: Args.string({ description: "Server, preset, or tool name", required: false, multiple: true }),
	};
	static flags = {
		json: Flags.boolean({ description: "Output JSON" }),
		url: Flags.string({ description: "Custom server HTTP/SSE URL" }),
		command: Flags.string({ description: "Custom server stdio command" }),
		arg: Flags.string({ description: "Custom stdio argument (repeatable)", multiple: true }),
		env: Flags.string({ description: "Custom stdio env key=value (repeatable)", multiple: true }),
		header: Flags.string({ description: "Custom HTTP header key=value (repeatable)", multiple: true }),
		transport: Flags.string({ description: "Custom server transport", options: ["http", "sse", "stdio"] }),
		scope: Flags.string({ description: "Config scope", options: ["user", "project"] }),
		timeout: Flags.integer({ description: "Custom server timeout in milliseconds" }),
		"tool-exposure": Flags.string({ description: "Tool exposure", options: ["all", "on-demand"] }),
		"oauth-client-id": Flags.string({ description: "Custom HTTP OAuth client id (e.g. Slack app)" }),
		"oauth-client-secret": Flags.string({ description: "Custom HTTP OAuth client secret" }),
		"oauth-authorization-url": Flags.string({ description: "Custom HTTP OAuth authorization endpoint" }),
		"oauth-token-url": Flags.string({ description: "Custom HTTP OAuth token endpoint" }),
		"oauth-scope": Flags.string({ description: "Custom HTTP OAuth scopes (space/comma separated)" }),
		"oauth-resource": Flags.string({ description: "Custom HTTP OAuth RFC 8707 resource indicator" }),
		"oauth-redirect-uri": Flags.string({ description: "Custom HTTP OAuth exact redirect URI" }),
		"oauth-callback-port": Flags.integer({ description: "Custom HTTP OAuth callback port" }),
		cwd: Flags.string({ description: "Project directory (default: current directory)" }),
	};
	static examples = [
		"zetacode mcp preset list",
		"zetacode mcp preset install stylekit",
		"zetacode mcp preset show stylekit --json",
		"zetacode mcp list",
		"zetacode mcp install my-server --url https://mcp.example.com/mcp",
		"zetacode mcp install slack --url https://mcp.slack.com/mcp --oauth-authorization-url https://slack.com/oauth/v2_user/authorize --oauth-token-url https://slack.com/api/oauth.v2.user.access --oauth-client-id YOUR_ID --oauth-client-secret YOUR_SECRET",
		"zetacode mcp install local-server --command npx --arg -y --arg @example/mcp --tool-exposure on-demand",
		"zetacode mcp enable stylekit",
		"zetacode mcp disable stylekit",
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(Mcp);
		const action = (args.action ?? "list") as McpCliAction;
		const targets = Array.isArray(args.targets) ? args.targets : args.targets ? [args.targets] : [];
		const exitCode = await runMcpCommand({
			action,
			targets,
			flags: {
				json: flags.json,
				url: flags.url,
				command: flags.command,
				arg: flags.arg,
				env: flags.env,
				header: flags.header,
				transport: flags.transport as "http" | "sse" | "stdio" | undefined,
				scope: flags.scope as "user" | "project" | undefined,
				timeout: flags.timeout,
				toolExposure: flags["tool-exposure"] as "all" | "on-demand" | undefined,
				oauthClientId: flags["oauth-client-id"],
				oauthClientSecret: flags["oauth-client-secret"],
				oauthAuthorizationUrl: flags["oauth-authorization-url"],
				oauthTokenUrl: flags["oauth-token-url"],
				oauthScope: flags["oauth-scope"],
				oauthResource: flags["oauth-resource"],
				oauthRedirectUri: flags["oauth-redirect-uri"],
				oauthCallbackPort: flags["oauth-callback-port"],
				cwd: flags.cwd,
			},
		});
		if (exitCode !== 0) process.exitCode = exitCode;
	}
}
