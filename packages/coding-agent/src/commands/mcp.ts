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
		cwd: Flags.string({ description: "Project directory (default: current directory)" }),
	};
	static examples = [
		"zetacode mcp preset list",
		"zetacode mcp preset install stylekit",
		"zetacode mcp preset show stylekit --json",
		"zetacode mcp list",
		"zetacode mcp install my-server --url https://mcp.example.com/mcp",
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
				cwd: flags.cwd,
			},
		});
		if (exitCode !== 0) process.exitCode = exitCode;
	}
}
