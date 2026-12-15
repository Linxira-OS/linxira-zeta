import { type } from "@linxiraos/zeta-schema";
import type { AgentTool, AgentToolContext, AgentToolResult, AgentToolUpdateCallback } from "@linxiraos/pi-agent-core";
import {
	type AgentPresetDraft,
	type AgentPresetScope,
	type UserGroupDraft,
	validateAgentPresetDraft,
	validateUserGroupDraft,
	writeAgentPreset,
	writeUserGroup,
} from "../task/agent-presets";
import manageAgentDescription from "../prompts/tools/manage-agent.md" with { type: "text" };
import type { ToolSession } from ".";
import { ToolError, throwIfAborted } from "./tool-errors";

const manageAgentSchema = type({
	action: "'create_preset' | 'create_group'",
	"scope?": "'project' | 'user'",
	"name?": "string",
	"displayName?": "string",
	"description?": "string",
	"systemPrompt?": "string",
	"tools?": "string[]",
	"groups?": "string[]",
	"ownsTodo?": "boolean",
	"groupId?": "string",
	"label?": "string",
	"parentId?": "'ordinary' | 'vibe' | 'team'",
});

export type ManageAgentParams = typeof manageAgentSchema.infer;

export interface ManageAgentToolDetails {
	action: "create_preset" | "create_group";
	created: boolean;
	cancelled?: boolean;
	reason?: "no-ui" | "validation";
	scope?: AgentPresetScope;
	name?: string;
	groupId?: string;
	path?: string;
}

type PreparedDraft =
	| { action: "create_preset"; preset: AgentPresetDraft }
	| { action: "create_group"; group: UserGroupDraft };

function escapeHtml(value: string): string {
	return Bun.escapeHTML(value);
}

function confirmIdentity(draft: PreparedDraft): string {
	if (draft.action === "create_preset") {
		return `${draft.preset.name} · ${draft.preset.displayName}`;
	}
	return `${draft.group.id} · ${draft.group.label}`;
}

function confirmationHtml(draft: PreparedDraft): string {
	const scope = escapeHtml(draft.action === "create_preset" ? draft.preset.scope : draft.group.scope);
	if (draft.action === "create_preset") {
		const preset = draft.preset;
		const groups = escapeHtml(preset.groups.join(", "));
		const tools = escapeHtml(preset.tools.join(", "));
		return `<form>
  <h1>Create agent preset</h1>
  <p><strong>${escapeHtml(preset.displayName)}</strong> <code>${escapeHtml(preset.name)}</code></p>
  <pre>${escapeHtml(preset.description)}</pre>
  <table>
    <tr><th>Groups</th><td>${groups}</td></tr>
    <tr><th>Tools</th><td>${tools}</td></tr>
    <tr><th>Owns TODO</th><td>${preset.ownsTodo ? "yes" : "no"}</td></tr>
  </table>
  <pre>${escapeHtml(preset.systemPrompt)}</pre>
  <label>Scope <select name="scope">
    <option value="project"${scope === "project" ? " selected" : ""}>Project</option>
    <option value="user"${scope === "user" ? " selected" : ""}>User</option>
  </select></label>
  <fieldset>
    <legend>Confirm ${escapeHtml(preset.name)}</legend>
    <label><input type="radio" name="confirm" value="yes"> Create this preset</label>
    <label><input type="radio" name="confirm" value="no"> Cancel</label>
  </fieldset>
</form>`;
	}
	const group = draft.group;
	return `<form>
  <h1>Create user group</h1>
  <p><strong>${escapeHtml(group.label)}</strong> <code>${escapeHtml(group.id)}</code></p>
  <p>Parent: ${escapeHtml(group.parentId)}</p>
  <label>Scope <select name="scope">
    <option value="project"${scope === "project" ? " selected" : ""}>Project</option>
    <option value="user"${scope === "user" ? " selected" : ""}>User</option>
  </select></label>
  <fieldset>
    <legend>Confirm ${escapeHtml(group.id)}</legend>
    <label><input type="radio" name="confirm" value="yes"> Create this group</label>
    <label><input type="radio" name="confirm" value="no"> Cancel</label>
  </fieldset>
</form>`;
}

function scopeFromForm(value: unknown): AgentPresetScope | undefined {
	return value === "project" || value === "user" ? value : undefined;
}

async function confirmViaHost(
	context: AgentToolContext | undefined,
	draft: PreparedDraft,
	signal: AbortSignal | undefined,
): Promise<{ confirmed: boolean; scope?: AgentPresetScope; noUi?: boolean }> {
	const ui = context?.ui;
	if (!context?.hasUI || !ui) return { confirmed: false, noUi: true };
	const identity = confirmIdentity(draft);
	const title = draft.action === "create_preset" ? "Create agent preset" : "Create user group";
	const formDialog = ui.formDialog?.bind(ui);
	if (formDialog) {
		const answer = await formDialog(confirmationHtml(draft), { signal });
		if (!answer || answer.timedOut) return { confirmed: false };
		const confirm = answer.data.confirm;
		const confirmed = confirm === "yes" || (Array.isArray(confirm) && confirm.includes("yes"));
		return { confirmed, scope: scopeFromForm(answer.data.scope) };
	}
	const confirm = ui.confirm?.bind(ui);
	if (confirm) {
		const confirmed = await confirm(title, `Create ${identity}?`, { signal });
		return { confirmed };
	}
	return { confirmed: false, noUi: true };
}

/**
 * Main-agent-assisted persistent preset/group creation. Workers are rejected
 * by both registration and execution; writes require explicit host UI confirmation.
 */
export class ManageAgentTool implements AgentTool<typeof manageAgentSchema, ManageAgentToolDetails> {
	readonly name = "manage_agent";
	readonly approval = "write" as const;
	readonly label = "Manage Agent";
	readonly description = manageAgentDescription;
	readonly parameters = manageAgentSchema;
	readonly strict = true;
	readonly loadMode = "essential" as const;
	readonly summary = "Draft and confirm a persistent agent preset or user group";

	constructor(private readonly session: ToolSession) {}

	static createIf(session: ToolSession): ManageAgentTool | null {
		if ((session.taskDepth ?? 0) > 0) return null;
		if (!session.hasUI && session.tanFork !== true) return null;
		if (session.canPromptUser === false && session.tanFork !== true) return null;
		return new ManageAgentTool(session);
	}

	async execute(
		_toolCallId: string,
		params: ManageAgentParams,
		signal?: AbortSignal,
		_onUpdate?: AgentToolUpdateCallback<ManageAgentToolDetails>,
		context?: AgentToolContext,
	): Promise<AgentToolResult<ManageAgentToolDetails>> {
		if ((this.session.taskDepth ?? 0) > 0) {
			throw new ToolError("Worker/subagent sessions cannot create persistent agent presets or groups.");
		}
		throwIfAborted(signal);

		let draft: PreparedDraft;
		try {
			draft =
				params.action === "create_preset"
					? { action: "create_preset", preset: validateAgentPresetDraft(params) }
					: { action: "create_group", group: validateUserGroupDraft(params) };
		} catch (error) {
			throw new ToolError(error instanceof Error ? error.message : String(error));
		}

		const confirmation = await confirmViaHost(context, draft, signal);
		throwIfAborted(signal);
		if (confirmation.noUi) {
			return {
				isError: true,
				content: [
					{
						type: "text",
						text: "Creating a persistent agent preset or group requires an interactive user confirmation. No files were written.",
					},
				],
				details: { action: params.action, created: false, reason: "no-ui" },
			};
		}
		if (!confirmation.confirmed) {
			return {
				content: [{ type: "text", text: "Cancelled; no persistent agent preset or group was written." }],
				details: { action: params.action, created: false, cancelled: true },
			};
		}
		const draftScope = draft.action === "create_preset" ? draft.preset.scope : draft.group.scope;
		const scope = confirmation.scope ?? draftScope;
		try {
			if (draft.action === "create_preset") {
				const preset = draft.preset;
				const filePath = await writeAgentPreset(this.session.cwd, { ...preset, scope });
				// task/index imports tool modules that reach this registry; lazy-load its refresh to avoid the cycle.
				const { refreshAgentDiscovery } = await import("../task");
				await refreshAgentDiscovery(this.session.cwd, this.session.effectiveExtensionRoots?.());
				return {
					content: [
						{
							type: "text",
							text: `Created agent preset "${preset.name}" (${preset.displayName}) at ${filePath}.`,
						},
					],
					details: {
						action: "create_preset",
						created: true,
						name: preset.name,
						scope,
						path: filePath,
					},
				};
			}
			const group = draft.group;
			const written = await writeUserGroup(this.session.cwd, { ...group, scope });
			return {
				content: [{ type: "text", text: `Created user group "${written.group.id}" (${written.group.label}).` }],
				details: {
					action: "create_group",
					created: true,
					groupId: written.group.id,
					scope,
					path: written.filePath,
				},
			};
		} catch (error) {
			throw new ToolError(error instanceof Error ? error.message : String(error));
		}
	}
}
