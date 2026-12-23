import { type } from "@linxiraos/zeta-schema";
import type { AgentTool, AgentToolContext, AgentToolResult, AgentToolUpdateCallback } from "@linxiraos/pi-agent-core";
import { agentDisplayName, agentGroupIds, allAgentGroups } from "../task/agent-groups";
import {
	type AgentPresetDraft,
	type AgentPresetScope,
	type UserGroupDraft,
	listUserAgentGroups,
	validateAgentGroupMembership,
	validateAgentPresetDraft,
	validateUserGroupDraft,
	writeAgentGroups,
	writeAgentPreset,
	writeUserGroup,
} from "../task/agent-presets";
import { discoverAgents } from "../task/discovery";
import { cfgTaskDisabledAgents } from "../task/settings";
import type { AgentDefinition } from "../task/types";
import manageAgentDescription from "../prompts/tools/manage-agent.md" with { type: "text" };
import type { ToolSession } from ".";
import { ToolError, throwIfAborted } from "./tool-errors";

const outputSchemaInputSchema = type("object | boolean | string | null");

const manageAgentSchema = type({
	action: "'create_preset' | 'create_group' | 'set_enabled' | 'set_group'",
	"scope?": "'project' | 'user'",
	"name?": "string",
	"displayName?": "string",
	"description?": "string",
	"systemPrompt?": "string",
	"tools?": "string[]",
	"groups?": "string[]",
	"ownsTodo?": "boolean",
	"model?": "string | string[]",
	"thinkingLevel?": "string",
	"spawns?": "string | string[]",
	"output?": outputSchemaInputSchema,
	"groupId?": "string",
	"label?": "string",
	"parentId?": "'ordinary' | 'vibe' | 'team'",
	"enabled?": "boolean",
	"group?": "string",
	"member?": "boolean",
});

export type ManageAgentParams = typeof manageAgentSchema.infer;

export type ManageAgentAction = "create_preset" | "create_group" | "set_enabled" | "set_group";

export interface ManageAgentToolDetails {
	action: ManageAgentAction;
	created: boolean;
	changed?: boolean;
	cancelled?: boolean;
	reason?: "no-ui" | "validation";
	scope?: AgentPresetScope;
	name?: string;
	groupId?: string;
	path?: string;
	enabled?: boolean;
	groups?: string[];
}

type PreparedDraft =
	| { action: "create_preset"; preset: AgentPresetDraft }
	| { action: "create_group"; group: UserGroupDraft }
	| { action: "set_enabled"; name: string; displayName: string; enabled: boolean }
	| {
			action: "set_group";
			name: string;
			displayName: string;
			agent: AgentDefinition;
			groups: string[];
			previousGroups: string[];
	  };

function escapeHtml(value: string): string {
	return Bun.escapeHTML(value);
}

function confirmIdentity(draft: PreparedDraft): string {
	if (draft.action === "create_preset") {
		return `${draft.preset.name} · ${draft.preset.displayName}`;
	}
	if (draft.action === "create_group") {
		return `${draft.group.id} · ${draft.group.label}`;
	}
	return `${draft.name} · ${draft.displayName}`;
}

function confirmationHtml(draft: PreparedDraft): string {
	if (draft.action === "set_enabled") {
		const verb = draft.enabled ? "Enable" : "Disable";
		const effect = draft.enabled ? "Remove from" : "Add to";
		return `<form>
  <h1>${verb} agent preset</h1>
  <p><strong>${escapeHtml(draft.displayName)}</strong> <code>${escapeHtml(draft.name)}</code></p>
  <p>${effect} <code>task.disabledAgents</code>.</p>
  <fieldset>
    <legend>Confirm ${escapeHtml(draft.name)}</legend>
    <label><input type="radio" name="confirm" value="yes"> ${verb} this preset</label>
    <label><input type="radio" name="confirm" value="no"> Cancel</label>
  </fieldset>
</form>`;
	}
	if (draft.action === "set_group") {
		return `<form>
  <h1>Update agent preset groups</h1>
  <p><strong>${escapeHtml(draft.displayName)}</strong> <code>${escapeHtml(draft.name)}</code></p>
  <table>
    <tr><th>Previous groups</th><td>${escapeHtml(draft.previousGroups.join(", ") || "(none)")}</td></tr>
    <tr><th>New groups</th><td>${escapeHtml(draft.groups.join(", "))}</td></tr>
  </table>
  <fieldset>
    <legend>Confirm ${escapeHtml(draft.name)}</legend>
    <label><input type="radio" name="confirm" value="yes"> Update these groups</label>
    <label><input type="radio" name="confirm" value="no"> Cancel</label>
  </fieldset>
</form>`;
	}
	const scope = escapeHtml(draft.action === "create_preset" ? draft.preset.scope : draft.group.scope);
	if (draft.action === "create_preset") {
		const preset = draft.preset;
		const groups = escapeHtml(preset.groups.join(", "));
		const tools = escapeHtml(preset.tools.join(", "));
		const model = escapeHtml(preset.model?.length ? preset.model.join(", ") : "(inherit)");
		const thinking = escapeHtml(preset.thinkingLevel ?? "(inherit)");
		const spawns = escapeHtml(
			preset.spawns === undefined
				? "(default)"
				: preset.spawns === "*"
					? "* (any agent)"
					: preset.spawns.length === 0
						? "(none)"
						: preset.spawns.join(", "),
		);
		const output = preset.output === undefined ? undefined : escapeHtml(JSON.stringify(preset.output));
		return `<form>
  <h1>Create agent preset</h1>
  <p><strong>${escapeHtml(preset.displayName)}</strong> <code>${escapeHtml(preset.name)}</code></p>
  <pre>${escapeHtml(preset.description)}</pre>
  <table>
    <tr><th>Groups</th><td>${groups}</td></tr>
    <tr><th>Tools</th><td>${tools}</td></tr>
    <tr><th>Model</th><td>${model}</td></tr>
    <tr><th>Thinking level</th><td>${thinking}</td></tr>
    <tr><th>Spawns</th><td>${spawns}</td></tr>
    ${output === undefined ? "" : `<tr><th>Output</th><td><code>${output}</code></td></tr>`}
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

function presetSummary(preset: AgentPresetDraft): string {
	const lines = [
		`Model: ${preset.model?.length ? preset.model.join(", ") : "(inherit)"}`,
		`Thinking level: ${preset.thinkingLevel ?? "(inherit)"}`,
		`Spawns: ${
			preset.spawns === undefined
				? "(default)"
				: preset.spawns === "*"
					? "* (any agent)"
					: preset.spawns.length === 0
						? "(none)"
						: preset.spawns.join(", ")
		}`,
	];
	if (preset.output !== undefined) lines.push(`Output: ${JSON.stringify(preset.output)}`);
	return lines.join("\n");
}

async function confirmViaHost(
	context: AgentToolContext | undefined,
	draft: PreparedDraft,
	signal: AbortSignal | undefined,
): Promise<{ confirmed: boolean; scope?: AgentPresetScope; noUi?: boolean }> {
	const ui = context?.ui;
	if (!context?.hasUI || !ui) return { confirmed: false, noUi: true };
	const identity = confirmIdentity(draft);
	const title =
		draft.action === "create_preset"
			? "Create agent preset"
			: draft.action === "create_group"
				? "Create user group"
				: draft.action === "set_enabled"
					? draft.enabled
						? "Enable agent preset"
						: "Disable agent preset"
					: "Update agent preset groups";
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
		const details = draft.action === "create_preset" ? `\n${presetSummary(draft.preset)}` : "";
		let message: string;
		if (draft.action === "create_preset" || draft.action === "create_group") {
			message = `Create ${identity}?${details}`;
		} else if (draft.action === "set_enabled") {
			message = `${draft.enabled ? "Enable" : "Disable"} agent preset ${identity}?`;
		} else {
			message = `Set groups for ${identity} to ${draft.groups.join(", ")}?`;
		}
		const confirmed = await confirm(title, message, { signal });
		return { confirmed };
	}
	return { confirmed: false, noUi: true };
}

/**
 * Main-agent-assisted persistent preset/group management. Workers are rejected
 * by both registration and execution; every mutation requires explicit host UI
 * confirmation before changing settings or files.
 */
export class ManageAgentTool implements AgentTool<typeof manageAgentSchema, ManageAgentToolDetails> {
	readonly name = "manage_agent";
	readonly approval = "write" as const;
	readonly label = "Manage Agent";
	readonly description = manageAgentDescription;
	readonly parameters = manageAgentSchema;
	readonly strict = true;
	readonly loadMode = "essential" as const;
	readonly summary = "Create, enable or disable, or regroup a persistent agent preset, or create a user group";

	constructor(private readonly session: ToolSession) {}

	static createIf(session: ToolSession): ManageAgentTool | null {
		if ((session.taskDepth ?? 0) > 0) return null;
		if (session.getPlanModeState?.()?.enabled === true) return null;
		if (!session.hasUI && session.tanFork !== true) return null;
		if (session.canPromptUser === false && session.tanFork !== true) return null;
		return new ManageAgentTool(session);
	}

	async #knownAgentNames(): Promise<string[]> {
		const discovered = await discoverAgents(this.session.cwd, undefined, this.session.effectiveExtensionRoots?.());
		const names = new Set(discovered.agents.map(agent => agent.name));
		for (const agent of this.session.getSessionAgents?.() ?? []) names.add(agent.name);
		return [...names];
	}

	async #findAgent(name: string): Promise<{ agent: AgentDefinition; displayName: string } | undefined> {
		const discovered = await discoverAgents(this.session.cwd, undefined, this.session.effectiveExtensionRoots?.());
		const matches = [...discovered.agents, ...(this.session.getSessionAgents?.() ?? [])];
		const agent = matches.find(candidate => candidate.name === name);
		if (!agent) return undefined;
		return { agent, displayName: agentDisplayName(agent) };
	}

	async #draftSetEnabled(params: ManageAgentParams): Promise<PreparedDraft> {
		const name = typeof params.name === "string" ? params.name.trim() : "";
		if (!name) throw new Error("name is required for set_enabled.");
		if (typeof params.enabled !== "boolean") throw new Error("enabled must be a boolean for set_enabled.");
		const resolved = await this.#findAgent(name);
		if (!resolved) throw new Error(`Unknown agent preset "${name}".`);
		return { action: "set_enabled", name, displayName: resolved.displayName, enabled: params.enabled };
	}

	async #draftSetGroup(params: ManageAgentParams): Promise<PreparedDraft> {
		const name = typeof params.name === "string" ? params.name.trim() : "";
		if (!name) throw new Error("name is required for set_group.");
		const resolved = await this.#findAgent(name);
		if (!resolved) throw new Error(`Unknown agent preset "${name}".`);
		const previousGroups = agentGroupIds(resolved.agent);
		if (params.groups !== undefined && params.group !== undefined) {
			throw new Error("set_group accepts either groups (array) or group (+ optional member), not both.");
		}
		let desired: string[];
		if (params.groups !== undefined) {
			if (!Array.isArray(params.groups) || params.groups.some(group => typeof group !== "string")) {
				throw new Error("groups must be an array of group ids.");
			}
			desired = validateAgentGroupMembership(params.groups);
		} else if (params.group !== undefined) {
			if (typeof params.group !== "string" || params.group.trim().length === 0) {
				throw new Error("group must be a non-empty group id.");
			}
			if (params.member !== undefined && typeof params.member !== "boolean") {
				throw new Error("member must be a boolean.");
			}
			const group = params.group.trim();
			const member = params.member !== false;
			desired = member
				? [...new Set([...previousGroups, group])]
				: previousGroups.filter(existing => existing !== group);
			desired = validateAgentGroupMembership(desired);
		} else {
			throw new Error("set_group requires groups (array) or group (+ optional member).");
		}
		const catalog = allAgentGroups(await listUserAgentGroups(this.session.cwd));
		const knownGroups = new Set(catalog.map(group => group.id));
		for (const group of desired) {
			if (!knownGroups.has(group)) {
				throw new Error(`Unknown group id "${group}". Known groups: ${[...knownGroups].sort().join(", ")}.`);
			}
		}
		return {
			action: "set_group",
			name,
			displayName: resolved.displayName,
			agent: resolved.agent,
			groups: desired,
			previousGroups,
		};
	}

	async #applySetEnabled(
		draft: Extract<PreparedDraft, { action: "set_enabled" }>,
	): Promise<AgentToolResult<ManageAgentToolDetails>> {
		const settings = this.session.settings;
		const member = !draft.enabled;
		const before = cfgTaskDisabledAgents.get(settings);
		const beforeDisabled = before.includes(draft.name);
		if (beforeDisabled !== member) {
			cfgTaskDisabledAgents.setMember(settings, draft.name, { member });
			// An isolated/overlay settings view can project a list over the global
			// layer; reflect the change on the live view while the persisted global
			// write above still merges item-by-item with concurrent edits.
			if (cfgTaskDisabledAgents.get(settings).includes(draft.name) !== member) {
				const merged = cfgTaskDisabledAgents.get(settings);
				const next = member ? [...new Set([...merged, draft.name])] : merged.filter(name => name !== draft.name);
				cfgTaskDisabledAgents.override(settings, next);
			}
		}
		const changed = beforeDisabled !== member;
		return {
			content: [
				{
					type: "text",
					text: changed
						? `${draft.enabled ? "Enabled" : "Disabled"} agent preset "${draft.name}" (${draft.displayName}).`
						: `Agent preset "${draft.name}" (${draft.displayName}) is already ${draft.enabled ? "enabled" : "disabled"}.`,
				},
			],
			details: {
				action: "set_enabled",
				created: changed,
				changed,
				name: draft.name,
				enabled: draft.enabled,
			},
		};
	}

	async #applySetGroup(
		draft: Extract<PreparedDraft, { action: "set_group" }>,
	): Promise<AgentToolResult<ManageAgentToolDetails>> {
		const written = await writeAgentGroups(this.session.cwd, draft.agent, draft.groups);
		const { refreshAgentDiscovery } = await import("../task");
		await refreshAgentDiscovery(this.session.cwd, this.session.effectiveExtensionRoots?.());
		const changed = JSON.stringify(draft.previousGroups) !== JSON.stringify(written.groups);
		return {
			content: [
				{
					type: "text",
					text: `Updated groups for agent preset "${draft.name}" (${draft.displayName}) to ${written.groups.join(", ")} at ${written.path}.`,
				},
			],
			details: {
				action: "set_group",
				created: changed,
				changed,
				name: draft.name,
				groups: written.groups,
				path: written.path,
			},
		};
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
		if (this.session.getPlanModeState?.()?.enabled === true) {
			throw new ToolError(
				"Plan mode: creating persistent agent presets or groups is unavailable. Exit plan mode first.",
			);
		}
		throwIfAborted(signal);

		let draft: PreparedDraft;
		try {
			if (params.action === "create_preset") {
				const knownAgents = await this.#knownAgentNames();
				draft = { action: "create_preset", preset: validateAgentPresetDraft(params, { knownAgents }) };
			} else if (params.action === "create_group") {
				draft = { action: "create_group", group: validateUserGroupDraft(params) };
			} else if (params.action === "set_enabled") {
				draft = await this.#draftSetEnabled(params);
			} else {
				draft = await this.#draftSetGroup(params);
			}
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
						text: "Creating or editing a persistent agent preset or group requires an interactive user confirmation. No files were written.",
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
		try {
			if (draft.action === "set_enabled") return await this.#applySetEnabled(draft);
			if (draft.action === "set_group") return await this.#applySetGroup(draft);
			if (draft.action === "create_preset") {
				const preset = draft.preset;
				const scope = confirmation.scope ?? preset.scope;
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
			const scope = confirmation.scope ?? group.scope;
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
