/**
 * Lead-only Team catalog operations shared by the `team_config` tool and the
 * `/team project|role|upgrade|status` slash commands (ADR-0128).
 *
 * Every catalog write validates the complete v2 marker, then replaces
 * `.zeta/team.json` atomically (temp file + rename).
 */
import { withFileLock } from "@linxiraos/pi-utils/file-lock";
import { isRecord } from "@linxiraos/pi-utils/type-guards";
import {
	isLegacyTeamMarker,
	normalizeTeamModelSelector,
	normalizeTeamThinkingLevel,
	readTeamCatalog,
	replaceProjectInCatalog,
	replaceRoleInCatalog,
	teamMarkerFile,
	upgradeTeamCatalog,
	writeTeamMarkerFileAtomic,
	type TeamCatalogMarker,
	type TeamMarker,
	type TeamRole,
	type TeamUpgradeResult,
	type TeamUpgradeWorker,
} from "./catalog";
import { appendTeamAudit, readTeamAudit } from "./audit";
import { TeamError } from "./errors";
import { resolveTeamLocation } from "./paths";
import { presetForTeamRole } from "./role-presets";
import { TeamLeaseManager } from "./scope";
import { expandTeamRoleTemplateInput, installTeacherTemplate, TEACHER_ROLE_ID } from "./templates";
import { runTeamSpawnCommand } from "./worker-service";
import type { VibeWorkerView } from "../vibe/runtime";
import { parseLifecycleEvent } from "../vibe/lifecycle";
import type { AgentSession } from "../session/agent-session";

export type TeamConfigOp = "project.put" | "project.list" | "role.put" | "role.list" | "team.upgrade";

/** Newest audit records `/team status` scans for durable lease violations. */
const OUT_OF_SCOPE_AUDIT_WINDOW = 500;

export interface TeamConfigSessionManager {
	getEntries(): readonly { readonly type?: string; readonly customType?: string; readonly data?: unknown }[];
}

export interface TeamConfigContext {
	readonly cwd: string;
	readonly sessionManager?: TeamConfigSessionManager;
	/** Live/parked worker identities supplied by the runtime when available. */
	readonly upgradeWorkers?: readonly TeamUpgradeWorker[];
}

export interface TeamCommandContext extends TeamConfigContext {
	/** Current worker views for `/team status`. */
	readonly workers?: readonly VibeWorkerView[];
	/** Live main session for user-initiated `/team spawn` and `/team teacher`. */
	readonly session?: AgentSession;
}

export interface TeamConfigResult {
	readonly ok: true;
	readonly op: TeamConfigOp;
	readonly schemaVersion: 1 | 2;
	readonly changed: boolean;
	readonly text: string;
	readonly data?: unknown;
}

/** Seed role identities from persisted Vibe lifecycle records in a parent session. */
export function collectUpgradeWorkersFromEntries(manager: TeamConfigSessionManager | undefined): TeamUpgradeWorker[] {
	const workers: TeamUpgradeWorker[] = [];
	if (!manager) return workers;
	for (const entry of manager.getEntries()) {
		if (entry.type !== "custom" || entry.customType !== "vibe-session-lifecycle") continue;
		const event = parseLifecycleEvent(entry.data);
		if (event?.action !== "spawn" || !event.identity?.role) continue;
		workers.push({
			role: event.identity.role,
			lifecycle: event.identity.lifecycle,
			...(event.cwd ? { cwd: event.cwd } : {}),
		});
	}
	return workers;
}

function mergeUpgradeWorkers(lists: readonly (readonly TeamUpgradeWorker[])[]): TeamUpgradeWorker[] {
	const merged: TeamUpgradeWorker[] = [];
	for (const list of lists) merged.push(...list);
	return merged;
}

function formatProjects(catalog: TeamCatalogMarker): string[] {
	if (catalog.projects.length === 0) return ["(no projects)"];
	return catalog.projects.map(project => {
		const modules = project.modules.map(module => `${module.id}=${module.paths.join(",")}`).join("; ");
		return `- ${project.id} (${project.kind}) root=${project.root} modules=[${modules || "none"}]${
			project.inPlace ? " inPlace=true" : ""
		}`;
	});
}

function formatRoles(catalog: TeamCatalogMarker): string[] {
	if (catalog.roles.length === 0) return ["(no roles)"];
	return catalog.roles.map(role => {
		const scopes = role.scopes.map(scope => `${scope.projectId}:${scope.modules.join("+") || "(none)"}`).join("; ");
		const retired = role.retiredAt === undefined ? "" : ` [retired ${new Date(role.retiredAt).toISOString()}]`;
		const tuning = [
			role.model ? `model=${role.model}` : undefined,
			role.thinking ? `thinking=${role.thinking}` : undefined,
		]
			.filter(Boolean)
			.join(" ");
		// ADR-0147: a role id matching a bundled preset runs that preset's task
		// contract and tool/spawn defaults; show the binding so the lead knows it.
		const preset = presetForTeamRole(role.id);
		const presetNote = preset ? ` preset=${preset.name}${preset.requiredHostGrants ? ` grants=${preset.requiredHostGrants.join("+")}` : ""}` : "";
		return `- ${role.id} lifecycle=${role.lifecycle} write=${role.write} scopes=[${scopes || "none"}]${tuning ? ` ${tuning}` : ""}${presetNote}${retired} — ${
			role.purpose
		}`;
	});
}

function catalogText(catalog: TeamCatalogMarker, heading: string): string {
	return [
		heading,
		`schemaVersion=${catalog.schemaVersion} team=${catalog.teamId}`,
		"Projects:",
		...formatProjects(catalog),
		"Roles:",
		...formatRoles(catalog),
		`Policy: defaultLifecycle=${catalog.policy.defaultLifecycle} maxResidents=${catalog.policy.maxResidents} allowCrossProjectRead=${catalog.policy.allowCrossProjectRead} requireModuleScope=${catalog.policy.requireModuleScope}`,
	].join("\n");
}

async function requireCatalog(teamRoot: string): Promise<{ marker: TeamMarker; catalog: TeamCatalogMarker }> {
	const read = await readTeamCatalog(teamRoot);
	if (!read) throw new TeamError(`No team marker at ${teamMarkerFile(teamRoot)}.`);
	if (isLegacyTeamMarker(read.marker) || !read.catalog) {
		throw new TeamError(
			`Team "${read.marker.teamId}" uses schema v1. Run team_config { op: "team.upgrade" } or /team upgrade first.`,
		);
	}
	return { marker: read.marker, catalog: read.catalog };
}

function configAuditDetails(payload: { readonly project?: unknown; readonly role?: unknown }): Record<string, unknown> {
	const details: Record<string, unknown> = {};
	if (isRecord(payload.project) && typeof payload.project.id === "string") details.projectId = payload.project.id;
	if (isRecord(payload.role) && typeof payload.role.id === "string") details.roleId = payload.role.id;
	return details;
}

export async function applyTeamConfigOperation(
	teamRoot: string,
	op: TeamConfigOp,
	payload: { readonly project?: unknown; readonly role?: unknown; readonly context?: TeamConfigContext } = {},
): Promise<TeamConfigResult> {
	if (op !== "project.put" && op !== "role.put" && op !== "team.upgrade") {
		return applyTeamConfigOperationInner(teamRoot, op, payload);
	}
	const details = configAuditDetails(payload);
	try {
		const result = await applyTeamConfigOperationInner(teamRoot, op, payload);
		appendTeamAudit(teamRoot, {
			action: `config.${op}`,
			outcome: "ok",
			changed: result.changed,
			schemaVersion: result.schemaVersion,
			...details,
		});
		return result;
	} catch (error) {
		appendTeamAudit(teamRoot, {
			action: `config.${op}`,
			outcome: "error",
			error: error instanceof Error ? error.message : String(error),
			...details,
		});
		throw error;
	}
}

async function applyTeamConfigOperationInner(
	teamRoot: string,
	op: TeamConfigOp,
	payload: { readonly project?: unknown; readonly role?: unknown; readonly context?: TeamConfigContext } = {},
): Promise<TeamConfigResult> {
	const file = teamMarkerFile(teamRoot);
	switch (op) {
		case "team.upgrade": {
			const workers = mergeUpgradeWorkers([
				payload.context?.upgradeWorkers ?? [],
				collectUpgradeWorkersFromEntries(payload.context?.sessionManager),
			]);
			const result: TeamUpgradeResult = await upgradeTeamCatalog(teamRoot, workers.length > 0 ? { workers } : {});
			return {
				ok: true,
				op,
				schemaVersion: 2,
				changed: result.upgraded,
				text: result.upgraded
					? `Team upgraded to schema v2: ${result.catalog.projects.length} project(s), ${result.catalog.roles.length} role(s).`
					: "Team is already schema v2; upgrade is a no-op.",
				data: result.catalog,
			};
		}
		case "project.list": {
			const read = await readTeamCatalog(teamRoot);
			if (!read) throw new TeamError(`No team marker at ${file}.`);
			if (isLegacyTeamMarker(read.marker) || !read.catalog) {
				return {
					ok: true,
					op,
					schemaVersion: 1,
					changed: false,
					text: `Team "${read.marker.teamId}" uses schema v1; no projects yet. Run /team upgrade.`,
					data: [],
				};
			}
			return {
				ok: true,
				op,
				schemaVersion: 2,
				changed: false,
				text: catalogText(read.catalog, "Team projects"),
				data: read.catalog.projects,
			};
		}
		case "project.put": {
			if (payload.project === undefined) throw new TeamError("project.put requires a `project` object.");
			// Serialize the read-modify-write: two concurrent team_config calls
			// would otherwise each write a marker derived from the same snapshot
			// and silently drop one change.
			return withFileLock(file, async () => {
				const { catalog } = await requireCatalog(teamRoot);
				const next = replaceProjectInCatalog(catalog, payload.project);
				await writeTeamMarkerFileAtomic(file, next);
				const project = isRecord(payload.project) ? String(payload.project.id ?? "") : "";
				return {
					ok: true,
					op,
					schemaVersion: 2,
					changed: true,
					text: catalogText(next, `Saved project "${project}"`),
					data: next,
				};
			});
		}
		case "role.list": {
			const read = await readTeamCatalog(teamRoot);
			if (!read) throw new TeamError(`No team marker at ${file}.`);
			if (isLegacyTeamMarker(read.marker) || !read.catalog) {
				return {
					ok: true,
					op,
					schemaVersion: 1,
					changed: false,
					text: `Team "${read.marker.teamId}" uses schema v1; no roles yet. Run /team upgrade.`,
					data: [],
				};
			}
			return {
				ok: true,
				op,
				schemaVersion: 2,
				changed: false,
				text: catalogText(read.catalog, "Team roles"),
				data: read.catalog.roles,
			};
		}
		case "role.put": {
			if (payload.role === undefined) throw new TeamError("role.put requires a `role` object.");
			return withFileLock(file, async () => {
				const { catalog } = await requireCatalog(teamRoot);
				const roleInput = expandTeamRoleTemplateInput(catalog, payload.role);
				const next = replaceRoleInCatalog(catalog, roleInput);
				await writeTeamMarkerFileAtomic(file, next);
				const id = isRecord(roleInput) ? String(roleInput.id ?? "") : "";
				const role = next.roles.find(entry => entry.id === id);
				const retired = role?.retiredAt !== undefined;
				return {
					ok: true,
					op,
					schemaVersion: 2,
					changed: true,
					text: catalogText(
						next,
						retired
							? `Retired role "${id}" (tombstone kept; history remains addressable)`
							: `Saved role "${id}"`,
					),
					data: next,
				};
			});
		}
	}
}

/** Resolve the Team root from `cwd`, or throw a clear TeamError. */
export async function resolveTeamRootFromCwd(cwd: string): Promise<string> {
	const location = await resolveTeamLocation(cwd).catch(error => {
		throw new TeamError(error instanceof Error ? error.message : String(error));
	});
	if (!location) throw new TeamError(`No Team marker (.zeta/team.json) found from ${cwd}.`);
	return location.teamRoot;
}

function parseJsonPayload(raw: string, label: string): unknown {
	const text = raw.trim();
	if (!text) throw new TeamError(`${label} requires a JSON object.`);
	try {
		const parsed: unknown = JSON.parse(text);
		if (!isRecord(parsed)) throw new TeamError(`${label} requires a JSON object.`);
		return parsed;
	} catch (error) {
		if (error instanceof TeamError) throw error;
		throw new TeamError(`${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
	}
}

export interface TeamCommandOutcome {
	readonly ok: boolean;
	readonly text: string;
}

function parseTeacherTemplateArgs(tokens: readonly string[]): { model?: string; thinking?: string } {
	let model: string | undefined;
	let thinking: string | undefined;
	for (let index = 0; index < tokens.length; index++) {
		const flag = tokens[index]!.trim();
		if (flag !== "--model" && flag !== "--thinking") {
			throw new TeamError(
				`Unknown teacher option "${flag}". Usage: /team teacher [--model selector] [--thinking level]`,
			);
		}
		const value = tokens[++index]?.trim();
		if (!value) throw new TeamError(`${flag} requires a value.`);
		if (flag === "--model") model = normalizeTeamModelSelector(value, "model");
		else thinking = normalizeTeamThinkingLevel(value, "thinking");
	}
	return {
		...(model === undefined ? {} : { model }),
		...(thinking === undefined ? {} : { thinking }),
	};
}

function usageText(): string {
	return [
		"Usage:",
		"  /team project list | /team project put <json>",
		"  /team role list | /team role put <json>",
		"  /team teacher [--model selector] [--thinking level]",
		"  /team spawn <role> [--lifecycle resident|ephemeral] [--persona id] [--model selector] [--thinking level] [--name name] [--prompt text]",
		"  /team upgrade",
		"  /team status",
	].join("\n");
}

/**
 * Parse and execute `/team <args>` catalog/status subcommands. Returns
 * `undefined` when the arguments are not a catalog/status command.
 */
export async function handleTeamSubcommand(
	args: readonly string[],
	context: TeamCommandContext,
): Promise<TeamCommandOutcome | undefined> {
	const [first = "", ...rest] = args;
	const lower = first.toLowerCase();
	if (!first) return undefined;
	if (lower === "status") {
		const report = await buildTeamStatusReport({ cwd: context.cwd, workers: context.workers });
		return { ok: true, text: report.text };
	}
	if (lower === "spawn") {
		if (!context.session) {
			return { ok: false, text: "/team spawn requires a live Team main session." };
		}
		const outcome = await runTeamSpawnCommand(context.session, rest);
		return { ok: outcome.ok, text: outcome.text };
	}
	if (lower === "teacher" || (lower === "role" && rest[0]?.toLowerCase() === "template")) {
		const roleTemplate = lower === "role";
		if (roleTemplate && rest[1]?.toLowerCase() !== TEACHER_ROLE_ID) {
			return { ok: false, text: usageText() };
		}
		const tokens = roleTemplate ? rest.slice(2) : rest;
		try {
			const options = parseTeacherTemplateArgs(tokens);
			const teamRoot = await resolveTeamRootFromCwd(context.cwd);
			const actor = context.session?.getAgentId?.() || "team-main";
			const result = await installTeacherTemplate(teamRoot, { actor, ...options });
			const tuning = [
				result.role.model ? `model=${result.role.model}` : undefined,
				result.role.thinking ? `thinking=${result.role.thinking}` : undefined,
			]
				.filter(Boolean)
				.join(" ");
			return {
				ok: true,
				text: [
					`Teacher template ready: role "${result.role.id}" (${result.role.lifecycle}, write=${result.role.write}, read-only)${tuning ? ` ${tuning}` : ""}.`,
					`Persona "${result.persona.id}" (role ${result.persona.role}, revision ${result.persona.revision})${result.persona.enabled ? "" : " [disabled]"}.`,
					"Spawn it with /team spawn teacher; it remains a first-level peer and replies to room askers.",
				].join("\n"),
			};
		} catch (error) {
			return {
				ok: false,
				text: `teacher template failed: ${error instanceof Error ? error.message : String(error)}`,
			};
		}
	}
	if (lower === "upgrade" || lower === "team.upgrade" || (lower === "team" && rest[0]?.toLowerCase() === "upgrade")) {
		try {
			const teamRoot = await resolveTeamRootFromCwd(context.cwd);
			const result = await applyTeamConfigOperation(teamRoot, "team.upgrade", { context });
			return { ok: true, text: result.text };
		} catch (error) {
			return { ok: false, text: `Team upgrade failed: ${error instanceof Error ? error.message : String(error)}` };
		}
	}
	if (lower === "project.list" || (lower === "project" && rest[0]?.toLowerCase() === "list")) {
		try {
			const teamRoot = await resolveTeamRootFromCwd(context.cwd);
			const result = await applyTeamConfigOperation(teamRoot, "project.list");
			return { ok: true, text: result.text };
		} catch (error) {
			return { ok: false, text: `project.list failed: ${error instanceof Error ? error.message : String(error)}` };
		}
	}
	if (lower === "role.list" || (lower === "role" && rest[0]?.toLowerCase() === "list")) {
		try {
			const teamRoot = await resolveTeamRootFromCwd(context.cwd);
			const result = await applyTeamConfigOperation(teamRoot, "role.list");
			return { ok: true, text: result.text };
		} catch (error) {
			return { ok: false, text: `role.list failed: ${error instanceof Error ? error.message : String(error)}` };
		}
	}
	if (lower === "project.put" || (lower === "project" && rest[0]?.toLowerCase() === "put")) {
		const json = lower === "project.put" ? rest.join(" ") : rest.slice(1).join(" ");
		try {
			const project = parseJsonPayload(json, "project.put");
			const teamRoot = await resolveTeamRootFromCwd(context.cwd);
			const result = await applyTeamConfigOperation(teamRoot, "project.put", { project });
			return { ok: true, text: result.text };
		} catch (error) {
			return { ok: false, text: `project.put failed: ${error instanceof Error ? error.message : String(error)}` };
		}
	}
	if (lower === "role.put" || (lower === "role" && rest[0]?.toLowerCase() === "put")) {
		const json = lower === "role.put" ? rest.join(" ") : rest.slice(1).join(" ");
		try {
			const role = parseJsonPayload(json, "role.put");
			const teamRoot = await resolveTeamRootFromCwd(context.cwd);
			const result = await applyTeamConfigOperation(teamRoot, "role.put", { role });
			return { ok: true, text: result.text };
		} catch (error) {
			return { ok: false, text: `role.put failed: ${error instanceof Error ? error.message : String(error)}` };
		}
	}
	if (lower === "project" || lower === "role") {
		return { ok: false, text: usageText() };
	}
	return undefined;
}

export interface TeamStatusReport {
	readonly text: string;
	readonly data: {
		readonly schemaVersion: 1 | 2 | "missing";
		readonly teamId?: string;
		readonly projects: number;
		readonly roles: number;
		readonly retiredRoles: number;
		readonly unboundWorkers: string[];
		readonly outOfScopeChanges: Array<{ workerId: string; paths: readonly string[] }>;
		readonly leases: { held: number; stale: number };
		readonly residentCap: { residents: number; maxResidents: number; atCap: boolean };
	};
}

function roleIsBound(role: TeamRole | undefined): boolean {
	return role !== undefined && role.scopes.length > 0;
}

/** `/team status`: unbound workers, out-of-scope changes, stale leases, resident-cap pressure. */
export async function buildTeamStatusReport(
	context: Pick<TeamCommandContext, "cwd" | "workers">,
): Promise<TeamStatusReport> {
	let teamRoot: string;
	try {
		teamRoot = await resolveTeamRootFromCwd(context.cwd);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return {
			text: `Team status unavailable: ${message}`,
			data: {
				schemaVersion: "missing",
				projects: 0,
				roles: 0,
				retiredRoles: 0,
				unboundWorkers: [],
				outOfScopeChanges: [],
				leases: { held: 0, stale: 0 },
				residentCap: { residents: 0, maxResidents: 0, atCap: false },
			},
		};
	}
	const read = await readTeamCatalog(teamRoot);
	if (!read) {
		return {
			text: `Team status unavailable: no team marker at ${teamMarkerFile(teamRoot)}.`,
			data: {
				schemaVersion: "missing",
				projects: 0,
				roles: 0,
				retiredRoles: 0,
				unboundWorkers: [],
				outOfScopeChanges: [],
				leases: { held: 0, stale: 0 },
				residentCap: { residents: 0, maxResidents: 0, atCap: false },
			},
		};
	}
	const catalog = read.catalog;
	const workers = context.workers ?? [];
	if (isLegacyTeamMarker(read.marker) || !catalog) {
		const outOfScopeChanges = workers
			.filter(worker => worker.violations && worker.violations.length > 0)
			.map(worker => ({ workerId: worker.id, paths: worker.violations! }));
		return {
			text: [
				`Team ${read.marker.name} (${read.marker.teamId}) — schema v1`,
				"Upgrade required before spawning new workers: run /team upgrade (or team_config team.upgrade).",
				`Workers: ${workers.length}`,
				`Out-of-scope changes: ${outOfScopeChanges.length}`,
			].join("\n"),
			data: {
				schemaVersion: 1,
				teamId: read.marker.teamId,
				projects: 0,
				roles: 0,
				retiredRoles: 0,
				unboundWorkers: [],
				outOfScopeChanges,
				leases: { held: 0, stale: 0 },
				residentCap: { residents: 0, maxResidents: 0, atCap: false },
			},
		};
	}
	const roleById = new Map(catalog.roles.map(role => [role.id, role]));
	const unboundWorkers = workers
		.filter(worker => !roleIsBound(roleById.get(worker.identity.role ?? "")))
		.map(worker => worker.id);
	// Live records carry the newest report; the audit ledger keeps the ones a
	// restarted runtime no longer has in memory (ADR-0128 §3: the runtime
	// records the post-turn changed-path set).
	const outOfScopeByWorker = new Map<string, readonly string[]>();
	for (const record of readTeamAudit(teamRoot).slice(-OUT_OF_SCOPE_AUDIT_WINDOW)) {
		if (record.action !== "worker.violation") continue;
		if (typeof record.agentId !== "string" || !Array.isArray(record.violations)) continue;
		const paths = record.violations.filter((path): path is string => typeof path === "string");
		if (paths.length === 0) continue;
		outOfScopeByWorker.set(record.agentId, paths);
	}
	for (const worker of workers) {
		if (!worker.violations?.length) continue;
		outOfScopeByWorker.set(worker.id, worker.violations);
	}
	const outOfScopeChanges = [...outOfScopeByWorker].map(([workerId, paths]) => ({ workerId, paths }));
	const leases = await new TeamLeaseManager(teamRoot).list();
	const heldLeases = leases.filter(lease => !lease.stale);
	const staleLeases = leases.filter(lease => lease.stale);
	const residents = workers.filter(
		worker => worker.state !== "dead" && worker.identity.lifecycle === "resident",
	).length;
	const maxResidents = catalog.policy.maxResidents;
	const atCap = residents >= maxResidents && maxResidents > 0;
	const retiredRoles = catalog.roles.filter(role => role.retiredAt !== undefined).length;
	const lines = [
		`Team ${catalog.name} (${catalog.teamId}) — schema v2`,
		`Projects: ${catalog.projects.length} · Roles: ${catalog.roles.length} (${retiredRoles} retired)`,
		`Workers: ${workers.length} · residents ${residents}/${maxResidents}${atCap ? " (resident cap reached)" : ""}`,
		`Unbound workers: ${unboundWorkers.length > 0 ? unboundWorkers.join(", ") : "none"}`,
		`Out-of-scope changes: ${
			outOfScopeChanges.length > 0
				? outOfScopeChanges.map(entry => `${entry.workerId}:${entry.paths.join(",")}`).join("; ")
				: "none"
		}`,
		`Leases: ${heldLeases.length} held, ${staleLeases.length} stale${
			staleLeases.length > 0
				? ` (${staleLeases.map(lease => `${lease.projectId}/${lease.moduleId}`).join(", ")})`
				: ""
		}`,
	];
	return {
		text: lines.join("\n"),
		data: {
			schemaVersion: 2,
			teamId: catalog.teamId,
			projects: catalog.projects.length,
			roles: catalog.roles.length,
			retiredRoles,
			unboundWorkers,
			outOfScopeChanges,
			leases: { held: heldLeases.length, stale: staleLeases.length },
			residentCap: { residents, maxResidents, atCap },
		},
	};
}
