/**
 * Lead-only Team persona management (ADR-0094).
 *
 * The Team main may create, edit, enable/disable, and delete first-level
 * personas and their initial identity packs on the user's behalf. Every change
 * lands as versioned data under `<teamRoot>/.zeta/personas/` and appends to the
 * durable audit journal. Nested workers never receive or may execute this tool.
 */
import { type } from "@linxiraos/zeta-schema";
import type { AgentTool, AgentToolResult } from "@linxiraos/pi-agent-core";
import { resolveTeamLocation } from "../team/paths";
import {
	createPersona,
	deletePersona,
	listPersonas,
	readPersona,
	readPersonaAudit,
	setPersonaEnabled,
	updatePersona,
	type PersonaAuditRecord,
	type TeamPersonaPatch,
	type TeamPersonaRecord,
} from "../team/personas";
import personaManageDescription from "../prompts/tools/persona-manage.md" with { type: "text" };
import {
	registerPersonaRole,
	retirePersonaRole,
	TEACHER_PERSONA_DESCRIPTION,
	TEACHER_PERSONA_ID,
	TEACHER_PERSONA_INSTRUCTIONS,
	TEACHER_PERSONA_NAME,
	TEACHER_ROLE_ID,
	TEACHER_TEMPLATE_ID,
} from "../team/templates";
import type { ToolSession } from ".";
import { ToolError } from "./tool-errors";

const personaManageSchema = type({
	action: type('"list" | "get" | "create" | "update" | "enable" | "disable" | "delete" | "audit"').describe(
		"list/get/audit: read Team personas and the audit journal; create/update/enable/disable/delete: mutate persona data (Team main only)",
	),
	"id?": type("string").describe(
		"Persona id slug (lowercase letters, digits, hyphens; 1-32 chars). Required for get/update/enable/disable/delete; create uses it as id unless role is separate",
	),
	"template?": type("'teacher'").describe(
		"create only: start from the bundled read-only teacher persona template (id/role/name/description/instructions defaults; model/thinking still configurable)",
	),
	"role?": type("string").describe(
		"Role-catalog slug this persona links to (defaults to id); validated as a lowercase slug for the future ADR-0128 catalog",
	),
	"name?": type("string").describe("Display name for the persona (one line)"),
	"description?": type("string").describe("One-line summary of the persona's responsibility"),
	"instructions?": type("string").describe(
		"Initial identity pack text (required on create): the persona's role identity and scope, stored as versioned data",
	),
	"skills?": type("string[]").describe("Optional skill names this persona may use"),
	"model?": type("string | null").describe("Optional model selector; pass null to clear on update"),
	"thinking?": type("string | null").describe("Optional thinking level; pass null to clear on update"),
	"memoryScope?": type("'team' | 'global-taste'").describe("Memory scope; defaults to team (private to this Team)"),
	"workingFolder?": type("string | null").describe(
		"Optional Team-relative working folder (no absolute path or '..'); pass null to clear on update",
	),
	"responsibility?": type("string | null").describe("Optional long-lived responsibility note; pass null to clear"),
	"limit?": type("number").describe("audit: maximum recent records to return (default 50)"),
});

export type PersonaManageParams = typeof personaManageSchema.infer;

export interface PersonaManagePersonaSummary {
	id: string;
	role: string;
	name: string;
	description: string;
	enabled: boolean;
	revision: number;
	identityRevision: number;
	identityHash: string;
	model?: string;
	thinking?: string;
	pack?: { name: string; hash: string; revision: number; loadedAt: string };
	updatedAt: string;
	updatedBy: string;
}

export interface PersonaManageDetails {
	action: PersonaManageParams["action"];
	persona?: PersonaManagePersonaSummary;
	personas?: PersonaManagePersonaSummary[];
	audit?: PersonaAuditRecord[];
}

function summarizePersona(record: TeamPersonaRecord): PersonaManagePersonaSummary {
	return {
		id: record.id,
		role: record.role,
		name: record.name,
		description: record.description,
		enabled: record.enabled,
		revision: record.revision,
		identityRevision: record.identity.revision,
		identityHash: record.identity.hash,
		...(record.identity.model ? { model: record.identity.model } : {}),
		...(record.identity.thinking ? { thinking: record.identity.thinking } : {}),
		...(record.pack
			? {
					pack: {
						name: record.pack.name,
						hash: record.pack.hash,
						revision: record.pack.revision,
						loadedAt: record.pack.loadedAt,
					},
				}
			: {}),
		updatedAt: record.updatedAt,
		updatedBy: record.updatedBy,
	};
}

function personaLine(summary: PersonaManagePersonaSummary): string {
	const state = summary.enabled ? "enabled" : "disabled";
	const pack = summary.pack
		? ` pack=${summary.pack.name}@${summary.pack.revision}:${summary.pack.hash.slice(0, 12)}`
		: " pack=none";
	const tuning = [
		summary.model ? `model=${summary.model}` : undefined,
		summary.thinking ? `thinking=${summary.thinking}` : undefined,
	]
		.filter(Boolean)
		.join(" ");
	return `- ${summary.id} (role ${summary.role}) [${state} rev=${summary.revision} identity=${summary.identityRevision}:${summary.identityHash.slice(0, 12)}]${pack}${tuning ? ` ${tuning}` : ""} — ${summary.name}`;
}

function requireId(params: PersonaManageParams): string {
	if (!params.id || params.id.trim().length === 0) {
		throw new ToolError(`persona_manage ${params.action} requires a non-empty "id" slug.`);
	}
	return params.id.trim();
}

export class PersonaManageTool implements AgentTool<typeof personaManageSchema, PersonaManageDetails> {
	readonly name = "persona_manage";
	readonly label = "Persona Manager";
	readonly summary = "Create, edit, enable/disable, or delete Team personas and identity packs";
	readonly description = personaManageDescription;
	readonly parameters = personaManageSchema;
	readonly strict = true;
	readonly approval = (args: unknown): "read" | "write" => {
		const action = typeof args === "object" && args !== null && "action" in args ? args.action : undefined;
		return action === "list" || action === "get" || action === "audit" ? "read" : "write";
	};

	constructor(private readonly session: Pick<ToolSession, "cwd" | "taskDepth" | "teamPersona" | "getAgentId">) {}

	static createIf(session: ToolSession): PersonaManageTool | null {
		if ((session.taskDepth ?? 0) > 0 || session.teamPersona !== undefined) return null;
		return new PersonaManageTool(session);
	}

	async execute(_id: string, params: PersonaManageParams): Promise<AgentToolResult<PersonaManageDetails>> {
		if ((this.session.taskDepth ?? 0) > 0 || this.session.teamPersona !== undefined) {
			throw new ToolError(
				"persona_manage is available to the Team main only; workers and nested sessions cannot create or edit personas or packs.",
			);
		}
		const location = await resolveTeamLocation(this.session.cwd);
		if (!location) {
			throw new ToolError(
				`persona_manage requires a Team root (.zeta/team.json) above ${this.session.cwd}; no Team was found.`,
			);
		}
		const teamRoot = location.teamRoot;
		const actor = this.session.getAgentId?.() || "team-main";
		try {
			switch (params.action) {
				case "list": {
					const personas = listPersonas(teamRoot).map(summarizePersona);
					const text =
						personas.length === 0
							? 'No Team personas. Use action "create" with id + instructions to add one.'
							: [
									`Team personas (${personas.length}, team ${location.teamName}):`,
									...personas.map(personaLine),
								].join("\n");
					return { content: [{ type: "text", text }], details: { action: "list", personas } };
				}
				case "get": {
					const record = readPersona(teamRoot, requireId(params));
					if (!record) throw new ToolError(`Persona "${params.id}" does not exist in Team ${location.teamName}.`);
					const persona = summarizePersona(record);
					return {
						content: [{ type: "text", text: personaLine(persona) }],
						details: { action: "get", persona },
					};
				}
				case "create": {
					if (params.template !== undefined && params.template !== TEACHER_TEMPLATE_ID) {
						throw new ToolError(
							`Unknown persona template ${JSON.stringify(params.template)}; supported templates: ${TEACHER_TEMPLATE_ID}.`,
						);
					}
					const template = params.template === TEACHER_TEMPLATE_ID ? TEACHER_TEMPLATE_ID : undefined;
					const id = template ? params.id?.trim() || TEACHER_PERSONA_ID : requireId(params);
					const record = createPersona({
						teamRoot,
						id,
						role: params.role ?? (template ? TEACHER_ROLE_ID : undefined),
						name: params.name ?? (template ? TEACHER_PERSONA_NAME : undefined),
						description: params.description ?? (template ? TEACHER_PERSONA_DESCRIPTION : undefined),
						instructions: params.instructions ?? (template ? TEACHER_PERSONA_INSTRUCTIONS : ""),
						skills: params.skills,
						model: typeof params.model === "string" ? params.model : undefined,
						thinking: typeof params.thinking === "string" ? params.thinking : undefined,
						memoryScope: params.memoryScope,
						workingFolder: typeof params.workingFolder === "string" ? params.workingFolder : undefined,
						responsibility:
							typeof params.responsibility === "string"
								? params.responsibility
								: template
									? "read-only knowledge specialist consultation peer"
									: undefined,
						actor,
					});
					const role = await registerPersonaRole(teamRoot, {
						id: record.role,
						purpose: record.description || `Team persona ${record.id}`,
					});
					const persona = summarizePersona(record);
					return {
						content: [
							{
								type: "text",
								text: `Created Team persona "${persona.id}" (role ${persona.role}) at revision ${persona.revision}; identity pack ${persona.identityRevision}:${persona.identityHash.slice(0, 12)}. The change is in the audit journal.${
									role === null
										? ` Role "${persona.role}" is not in the Team catalog (schema v1); run /team upgrade before spawning it.`
										: role.registered
											? ` Role "${persona.role}" was registered in the Team catalog as an ephemeral, read-only first-level role.`
											: ""
								}`,
							},
						],
						details: { action: "create", persona },
					};
				}
				case "update": {
					const id = requireId(params);
					const patch: TeamPersonaPatch = {
						actor,
						...(params.role === undefined ? {} : { role: params.role }),
						...(params.name === undefined ? {} : { name: params.name }),
						...(params.description === undefined ? {} : { description: params.description }),
						...(params.instructions === undefined ? {} : { instructions: params.instructions }),
						...(params.skills === undefined ? {} : { skills: params.skills }),
						...(params.model === undefined ? {} : { model: params.model }),
						...(params.thinking === undefined ? {} : { thinking: params.thinking }),
						...(params.memoryScope === undefined ? {} : { memoryScope: params.memoryScope }),
						...(params.workingFolder === undefined ? {} : { workingFolder: params.workingFolder }),
						...(params.responsibility === undefined ? {} : { responsibility: params.responsibility }),
					};
					const record = updatePersona(teamRoot, id, patch);
					const role = await registerPersonaRole(teamRoot, {
						id: record.role,
						purpose: record.description || `Team persona ${record.id}`,
					});
					const persona = summarizePersona(record);
					return {
						content: [
							{
								type: "text",
								text: `Updated Team persona "${persona.id}" to revision ${persona.revision} (identity pack ${persona.identityRevision}:${persona.identityHash.slice(0, 12)}).${
									role?.registered
										? ` Role "${persona.role}" was registered in the Team catalog as an ephemeral, read-only first-level role.`
										: ""
								}`,
							},
						],
						details: { action: "update", persona },
					};
				}
				case "enable":
				case "disable": {
					const enabled = params.action === "enable";
					const record = setPersonaEnabled(teamRoot, requireId(params), enabled, actor);
					const persona = summarizePersona(record);
					return {
						content: [
							{
								type: "text",
								text: `Persona "${persona.id}" is now ${enabled ? "enabled" : "disabled"} (revision ${persona.revision}).${
									enabled
										? ""
										: " Its pack will not load into new sessions; existing transcripts remain readable."
								}`,
							},
						],
						details: { action: params.action, persona },
					};
				}
				case "delete": {
					const record = deletePersona(teamRoot, requireId(params), actor);
					const retired = await retirePersonaRole(teamRoot, {
						id: record.role,
						purpose: record.description || `Team persona ${record.id}`,
						reason: `Team persona "${record.id}" was deleted`,
					});
					const persona = summarizePersona(record);
					return {
						content: [
							{
								type: "text",
								text: `Deleted Team persona "${persona.id}". Its pack will not load into new sessions; existing transcripts and the audit journal remain readable.${
									retired ? ` Role "${persona.role}" was retired in the Team catalog (tombstone kept).` : ""
								}`,
							},
						],
						details: { action: "delete", persona },
					};
				}
				case "audit": {
					const limit =
						typeof params.limit === "number" && Number.isFinite(params.limit)
							? Math.max(1, Math.min(500, Math.trunc(params.limit)))
							: 50;
					const all = readPersonaAudit(teamRoot);
					const audit = all.slice(-limit);
					const lines = audit.map(
						entry =>
							`- ${entry.timestamp} ${entry.action} persona=${entry.personaId} actor=${entry.actor} revision=${entry.personaRevision ?? "n/a"} pack=${entry.packName ?? "none"}@${entry.packRevision ?? "n/a"}:${entry.packHash?.slice(0, 12) ?? "none"}`,
					);
					return {
						content: [
							{
								type: "text",
								text: lines.length === 0 ? "No persona audit records." : lines.join("\n"),
							},
						],
						details: { action: "audit", audit },
					};
				}
			}
		} catch (error) {
			if (error instanceof ToolError) throw error;
			throw new ToolError(error instanceof Error ? error.message : String(error));
		}
	}
}
