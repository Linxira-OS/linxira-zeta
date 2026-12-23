/**
 * Bundled Team role/persona templates (ADR-0184).
 *
 * The teacher is an ordinary first-level peer: a resident, read-only knowledge
 * specialist whose persona binds by the `teacher` role slug. It has no hidden
 * manager authority; sibling workers address it through the Team room and the
 * reply routing returns the answer to the triggering asker.
 */
import { isRecord } from "@linxiraos/pi-utils/type-guards";
import { appendTeamAudit } from "./audit";
import {
	findCatalogRole,
	normalizeTeamModelSelector,
	normalizeTeamThinkingLevel,
	readTeamCatalog,
	replaceRoleInCatalog,
	teamMarkerFile,
	writeTeamMarkerFileAtomic,
	type TeamCatalogMarker,
	type TeamRole,
	type TeamRoleScope,
} from "./catalog";
import { TeamError } from "./errors";
import { createPersona, readPersona, setPersonaEnabled, updatePersona, type TeamPersonaRecord } from "./personas";

export const TEACHER_ROLE_ID = "teacher";
export const TEACHER_PERSONA_ID = "teacher";
export const TEACHER_TEMPLATE_ID = "teacher";
export const TEACHER_PERSONA_NAME = "Teacher";
export const TEACHER_PERSONA_DESCRIPTION =
	"Read-only knowledge specialist peer that answers Team questions with evidence";
export const TEACHER_PERSONA_INSTRUCTIONS = [
	"Task contract: read-only knowledge specialist and consultation peer for this Team.",
	"Inputs: questions from the Team main or sibling first-level workers, repository files, Team room history, and relevant checks.",
	"Allowed actions: read files, search, inspect diffs and history, reason, and explain; never write, edit, delete, commit, or change configuration, roles, or personas.",
	"Deliverable: a concise evidence-based answer citing file paths, symbols, or room event sequence numbers when relevant.",
	"Acceptance: separate facts from inference, name uncertainty and missing inputs, and do not invent verification results.",
	"Boundaries: no management or governance authority over other workers and no spawning; answer in the Team room with local_room_reply using the triggering event sequence so the reply returns to the asker.",
].join("\n");

export interface TeacherTemplateOptions {
	readonly model?: string;
	readonly thinking?: string;
}

export interface TeacherTemplateResult {
	readonly role: TeamRole;
	readonly persona: TeamPersonaRecord;
	readonly roleChanged: boolean;
	readonly personaChanged: boolean;
	readonly catalog: TeamCatalogMarker;
}

/** Express the read-only teacher role scopes from the catalog's declared projects/modules. */
export function teacherRoleScopes(catalog: TeamCatalogMarker): TeamRoleScope[] {
	const scopes = catalog.projects
		.map(project => ({ projectId: project.id, modules: project.modules.map(module => module.id) }))
		.filter(scope => scope.modules.length > 0 || !catalog.policy.requireModuleScope);
	if (scopes.length === 0) {
		throw new TeamError(
			"Cannot install the teacher template: the Team catalog has no project modules. Define a project/module with team_config project.put first.",
		);
	}
	return scopes;
}

/** Build the bundled teacher role semantics (resident, write:false, all project/module read scopes). */
export function buildTeacherRole(
	catalog: TeamCatalogMarker,
	options: TeacherTemplateOptions & { readonly scopes?: readonly TeamRoleScope[] } = {},
): TeamRole {
	const model = options.model === undefined ? undefined : normalizeTeamModelSelector(options.model, "teacher.model");
	const thinking =
		options.thinking === undefined ? undefined : normalizeTeamThinkingLevel(options.thinking, "teacher.thinking");
	const scopes = options.scopes ? [...options.scopes] : teacherRoleScopes(catalog);
	return {
		id: TEACHER_ROLE_ID,
		purpose:
			"read-only knowledge specialist: answers questions with evidence, explains code and design, and reports findings to the asker without editing files",
		lifecycle: "resident",
		scopes,
		write: false,
		...(model === undefined ? {} : { model }),
		...(thinking === undefined ? {} : { thinking }),
	};
}

/**
 * Read scopes for a persona-created role: every declared project whose modules
 * satisfy `policy.requireModuleScope`. A persona is a first-level role, so the
 * role it registers must be spawnable by `vibe_spawn`/`/team spawn`.
 */
function personaRoleScopes(catalog: TeamCatalogMarker): TeamRoleScope[] {
	return catalog.projects
		.map(project => ({ projectId: project.id, modules: project.modules.map(module => module.id) }))
		.filter(scope => scope.modules.length > 0 || !catalog.policy.requireModuleScope);
}

/**
 * Build the catalog role a Team persona registers (ADR-0094: "the role is
 * registered in the Team database"). Persona roles are ephemeral and
 * write-less: a persona carries capability through its scoped pack, so creating
 * one never grants repository write scope. Model/thinking stay on the persona
 * record (they outrank the role layer), so the role carries no selector.
 */
function buildPersonaRole(catalog: TeamCatalogMarker, id: string, purpose: string): TeamRole {
	const scopes = personaRoleScopes(catalog);
	if (scopes.length === 0) {
		throw new TeamError(
			`Cannot register persona role "${id}": the Team catalog has no project scope. Define one with team_config project.put first.`,
		);
	}
	return { id, purpose, lifecycle: "ephemeral", scopes, write: false };
}

/**
 * Expand `team_config role.put { template: "teacher", ... }` sugar into a full
 * teacher role. Existing role model/thinking survive when not overridden.
 */
export function expandTeamRoleTemplateInput(catalog: TeamCatalogMarker, input: unknown): unknown {
	if (!isRecord(input) || input.template === undefined) return input;
	if (input.template !== TEACHER_TEMPLATE_ID) {
		throw new TeamError(
			`Unknown role template ${JSON.stringify(input.template)}; supported templates: ${TEACHER_TEMPLATE_ID}.`,
		);
	}
	const { template: _template, id, ...overrides } = input;
	if (id !== undefined && id !== TEACHER_ROLE_ID) {
		throw new TeamError(`The teacher template always creates role "${TEACHER_ROLE_ID}".`);
	}
	for (const key of Object.keys(overrides)) {
		if (key !== "model" && key !== "thinking") {
			throw new TeamError(
				`The teacher template sets its own purpose/lifecycle/scopes/write; only model and thinking are configurable (got "${key}").`,
			);
		}
	}
	const existing = findCatalogRole(catalog, TEACHER_ROLE_ID);
	const model = typeof overrides.model === "string" ? overrides.model : existing?.model;
	const thinking = typeof overrides.thinking === "string" ? overrides.thinking : existing?.thinking;
	return buildTeacherRole(catalog, {
		...(model === undefined ? {} : { model }),
		...(thinking === undefined ? {} : { thinking }),
	});
}

/**
 * Register the catalog role backing a persona in a v2 Team, so `vibe_spawn`
 * and `/team spawn` can address it by role id (ADR-0094).
 *
 * - A v1 Team has no role catalog: return `null` — the persona still works as
 *   identity data but nothing spawns until `/team upgrade`.
 * - An existing role is the Team catalog's, not the persona's: its lifecycle,
 *   write scope, scopes and purpose are left exactly as `team_config role.put`
 *   defined them. This is what keeps the bundled `teacher` role (resident,
 *   read-only) intact when its persona is created through the template.
 */
export async function registerPersonaRole(
	teamRoot: string,
	input: { readonly id: string; readonly purpose: string },
): Promise<{ readonly role: TeamRole; readonly registered: boolean } | null> {
	const read = await readTeamCatalog(teamRoot);
	if (!read?.catalog) return null;
	const existing = findCatalogRole(read.catalog, input.id);
	if (existing) return { role: existing, registered: false };
	const role = buildPersonaRole(read.catalog, input.id, input.purpose);
	await writeTeamMarkerFileAtomic(teamMarkerFile(teamRoot), replaceRoleInCatalog(read.catalog, role));
	return { role, registered: true };
}

/**
 * Retire the catalog role a deleted persona registered, as a tombstone so
 * historical workers stay addressable and the id is not respawnable by name.
 *
 * Only a role that still carries the persona's own registration shape is
 * touched — ephemeral, write-less, and still bearing the purpose
 * {@link registerPersonaRole} wrote. A role the Team catalog refined since
 * (a different purpose, or a write scope someone granted it deliberately) is
 * governance, not persona data, and deleting a persona must not revoke it.
 */
export async function retirePersonaRole(
	teamRoot: string,
	input: { readonly id: string; readonly purpose: string; readonly reason: string },
): Promise<boolean> {
	const read = await readTeamCatalog(teamRoot);
	if (!read?.catalog) return false;
	const existing = findCatalogRole(read.catalog, input.id);
	if (!existing || existing.retiredAt !== undefined) return false;
	const personaOwned = !existing.write && existing.lifecycle === "ephemeral" && existing.purpose === input.purpose;
	if (!personaOwned) return false;
	const retired: TeamRole = { ...existing, retiredAt: Date.now(), retiredReason: input.reason };
	await writeTeamMarkerFileAtomic(teamMarkerFile(teamRoot), replaceRoleInCatalog(read.catalog, retired));
	return true;
}

/** Install/refresh the bundled teacher role and persona in a v2 Team. */
export async function installTeacherTemplate(
	teamRoot: string,
	options: { readonly actor: string } & TeacherTemplateOptions,
): Promise<TeacherTemplateResult> {
	const read = await readTeamCatalog(teamRoot);
	if (!read) throw new TeamError(`No team marker at ${teamMarkerFile(teamRoot)}.`);
	if (!read.catalog) {
		throw new TeamError(
			`Team "${read.marker.teamId}" uses schema v1. Run team_config { op: "team.upgrade" } (or /team upgrade) first.`,
		);
	}
	const catalog = read.catalog;
	const existingRole = findCatalogRole(catalog, TEACHER_ROLE_ID);
	const model = options.model ?? existingRole?.model;
	const thinking = options.thinking ?? existingRole?.thinking;
	const role = buildTeacherRole(catalog, {
		...(model === undefined ? {} : { model }),
		...(thinking === undefined ? {} : { thinking }),
	});
	const nextCatalog = replaceRoleInCatalog(catalog, role);
	const roleChanged = JSON.stringify(findCatalogRole(nextCatalog, TEACHER_ROLE_ID)) !== JSON.stringify(existingRole);
	if (roleChanged) await writeTeamMarkerFileAtomic(teamMarkerFile(teamRoot), nextCatalog);

	let persona = readPersona(teamRoot, TEACHER_PERSONA_ID);
	let personaChanged = false;
	if (!persona) {
		persona = createPersona({
			teamRoot,
			id: TEACHER_PERSONA_ID,
			role: TEACHER_ROLE_ID,
			name: TEACHER_PERSONA_NAME,
			description: TEACHER_PERSONA_DESCRIPTION,
			instructions: TEACHER_PERSONA_INSTRUCTIONS,
			...(options.model === undefined ? {} : { model: options.model }),
			...(options.thinking === undefined ? {} : { thinking: options.thinking }),
			actor: options.actor,
		});
		personaChanged = true;
	} else {
		const patch = {
			actor: options.actor,
			...(persona.role === TEACHER_ROLE_ID ? {} : { role: TEACHER_ROLE_ID }),
			...(options.model === undefined ? {} : { model: options.model }),
			...(options.thinking === undefined ? {} : { thinking: options.thinking }),
		};
		if (Object.keys(patch).length > 1) {
			const updated = updatePersona(teamRoot, TEACHER_PERSONA_ID, patch);
			personaChanged = updated.revision !== persona.revision;
			persona = updated;
		}
		if (!persona.enabled) {
			persona = setPersonaEnabled(teamRoot, TEACHER_PERSONA_ID, true, options.actor);
			personaChanged = true;
		}
	}
	if (roleChanged || personaChanged) {
		appendTeamAudit(teamRoot, {
			action: "template.teacher",
			outcome: "ok",
			actor: options.actor,
			roleId: TEACHER_ROLE_ID,
			personaId: TEACHER_PERSONA_ID,
			...(role.model ? { model: role.model } : {}),
			...(role.thinking ? { thinking: role.thinking } : {}),
		});
	}
	return { role, persona, roleChanged, personaChanged, catalog: nextCatalog };
}
