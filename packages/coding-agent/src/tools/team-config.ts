/**
 * Lead-only `team_config` tool (ADR-0128): project.put/list, role.put/list and
 * team.upgrade. Workers never receive this tool; catalog writes validate the
 * whole v2 marker and replace `.zeta/team.json` atomically.
 */
import { type } from "@linxiraos/zeta-schema";
import type { AgentTool, AgentToolResult } from "@linxiraos/pi-agent-core";
import { prompt } from "@linxiraos/pi-utils";
import teamConfigDescription from "../prompts/tools/team-config.md" with { type: "text" };
import { applyTeamConfigOperation, resolveTeamRootFromCwd, type TeamConfigOp } from "../team/config-ops";
import { VibeSessionRegistry } from "../vibe/runtime";
import type { Tool, ToolSession } from "./index";
import { ToolError } from "./tool-errors";

const teamConfigSchema = type({
	op: type("'project.put' | 'project.list' | 'role.put' | 'role.list' | 'team.upgrade'").describe(
		"catalog operation: define/list a project or role, or idempotently upgrade a v1 Team marker",
	),
	"project?": type("object").describe(
		"project.put payload: { id, name, kind: 'git'|'dir'|'docs', root, modules: [{ id, paths: [globs] }], inPlace?, checks? }",
	),
	"role?": type("object").describe(
		"role.put payload: { id, purpose, lifecycle: 'resident'|'ephemeral', scopes: [{ projectId, modules: [ids] }], write, model?, thinking?, retired?, reason? } or { template: 'teacher', model?, thinking? } for the bundled read-only teacher role",
	),
});

export interface TeamConfigToolDetails {
	op: TeamConfigOp;
	text: string;
}

export class TeamConfigTool implements AgentTool<typeof teamConfigSchema, TeamConfigToolDetails> {
	readonly name = "team_config";
	readonly approval = "write" as const;
	readonly label = "Team Config";
	readonly summary = "Manage the Team project/module/role catalog (lead only)";
	readonly description: string;
	readonly parameters = teamConfigSchema;
	readonly strict = true;

	constructor(private readonly session: ToolSession) {
		this.description = prompt.render(teamConfigDescription);
	}

	async execute(
		_toolCallId: string,
		params: typeof teamConfigSchema.infer,
	): Promise<AgentToolResult<TeamConfigToolDetails>> {
		// Lead-only: workers are subagents and never receive Team tools.
		if ((this.session.taskDepth ?? 0) > 0) {
			throw new ToolError("team_config is available only to the Team lead/owner; workers cannot edit the catalog.");
		}
		const op = params.op as TeamConfigOp;
		try {
			const teamRoot = await resolveTeamRootFromCwd(this.session.cwd);
			const result = await applyTeamConfigOperation(teamRoot, op, {
				...(params.project === undefined ? {} : { project: params.project }),
				...(params.role === undefined ? {} : { role: params.role }),
				context: {
					cwd: this.session.cwd,
					...(this.session.sessionManager ? { sessionManager: this.session.sessionManager } : {}),
					upgradeWorkers: VibeSessionRegistry.global().upgradeWorkerInputs(this.session),
				},
			});
			return {
				content: [{ type: "text", text: result.text }],
				details: { op: result.op, text: result.text },
			};
		} catch (error) {
			throw new ToolError(error instanceof Error ? error.message : String(error));
		}
	}
}

export function createTeamConfigTool(session: ToolSession): Tool[] {
	return [new TeamConfigTool(session)];
}
