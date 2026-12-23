/**
 * Team schema v2: projects, modules, role catalog, policy (ADR-0128).
 *
 * `.zeta/team.json` remains the single source of truth for a Team's project,
 * module, role and policy catalog. A v1 marker stays readable; it can be
 * upgraded idempotently with `team.upgrade` (one git project per
 * `<team>/repos/<repo>` and roles seeded from live/parked worker identities).
 *
 * Reads are strict about semantic fields: unknown kinds/lifecycles and
 * malformed references are rejected instead of silently coerced.
 */
import * as fsp from "node:fs/promises";
import * as fs from "node:fs";
import * as path from "node:path";
import { isRecord } from "@linxiraos/pi-utils/type-guards";
import { parseCliThinkingLevel } from "../thinking/levels";
import { TeamError } from "./errors";

/** Current Team marker schema version. */
export const TEAM_SCHEMA_VERSION = 2;
/** Readable legacy marker schema version; spawning requires upgrade. */
export const TEAM_LEGACY_SCHEMA_VERSION = 1;
export const TEAM_MARKER_RELATIVE = path.join(".zeta", "team.json");

export type TeamProjectKind = "git" | "dir" | "docs";
export type TeamRoleLifecycle = "resident" | "ephemeral";
export type TeamDefaultLifecycle = TeamRoleLifecycle;

export interface TeamModule {
	readonly id: string;
	readonly paths: readonly string[];
}

export interface TeamProject {
	readonly id: string;
	readonly name: string;
	readonly kind: TeamProjectKind;
	/** Project root relative to the Team root, using POSIX separators. */
	readonly root: string;
	readonly modules: readonly TeamModule[];
	/** Non-git projects normally use a copy-on-write workspace; `inPlace` opts out. */
	readonly inPlace?: boolean;
	/** Optional acceptance commands (checks are not run by the runtime). */
	readonly checks?: readonly string[];
}

export interface TeamRoleScope {
	readonly projectId: string;
	readonly modules: readonly string[];
}

export interface TeamRole {
	readonly id: string;
	readonly purpose: string;
	readonly lifecycle: TeamRoleLifecycle;
	readonly scopes: readonly TeamRoleScope[];
	readonly write: boolean;
	/** Optional model selector applied to workers of this role (args > persona > role > cli default). */
	readonly model?: string;
	/** Optional thinking selector applied to workers of this role (args > persona > role > cli default). */
	readonly thinking?: string;
	/** Retirement tombstone: the role stays listed and historical workers remain addressable. */
	readonly retiredAt?: number;
	readonly retiredReason?: string;
}

export interface TeamPolicy {
	readonly defaultLifecycle: TeamDefaultLifecycle;
	readonly maxResidents: number;
	readonly allowCrossProjectRead: boolean;
	readonly requireModuleScope: boolean;
}

export interface TeamCatalogMarker {
	readonly schemaVersion: 2;
	readonly kind: "team";
	readonly teamId: string;
	readonly name: string;
	readonly projects: readonly TeamProject[];
	readonly roles: readonly TeamRole[];
	readonly policy: TeamPolicy;
}

export interface TeamLegacyMarker {
	readonly schemaVersion: 1;
	readonly kind: "team";
	readonly teamId: string;
	readonly name: string;
}

export type TeamMarker = TeamLegacyMarker | TeamCatalogMarker;

export const TEAM_PROJECT_KINDS: readonly TeamProjectKind[] = ["git", "dir", "docs"];
export const TEAM_ROLE_LIFECYCLES: readonly TeamRoleLifecycle[] = ["resident", "ephemeral"];

export const DEFAULT_TEAM_POLICY: TeamPolicy = {
	defaultLifecycle: "ephemeral",
	maxResidents: 8,
	allowCrossProjectRead: true,
	requireModuleScope: true,
};

const TEAM_SLUG = /^[a-z][a-z0-9-]{0,31}$/;

export function isTeamSlug(value: unknown): value is string {
	return typeof value === "string" && TEAM_SLUG.test(value);
}

export function teamMarkerFile(teamRoot: string): string {
	return path.join(teamRoot, TEAM_MARKER_RELATIVE);
}

/** Human list of available (non-retired) catalog role ids for error messages. */
export function availableRoleIds(catalog: Pick<TeamCatalogMarker, "roles">): string[] {
	return catalog.roles.filter(role => role.retiredAt === undefined).map(role => role.id);
}

export function findCatalogRole(catalog: Pick<TeamCatalogMarker, "roles">, roleId: string): TeamRole | undefined {
	return catalog.roles.find(role => role.id === roleId);
}

export function isRoleRetired(role: Pick<TeamRole, "retiredAt">): boolean {
	return role.retiredAt !== undefined;
}

export function isRootWideModule(module: Pick<TeamModule, "paths">): boolean {
	return module.paths.some(pattern => normalizeGlob(pattern) === "**");
}

function requireRecord(value: unknown, label: string, file?: string): Record<string, unknown> {
	if (!isRecord(value)) {
		throw new TeamError(`Invalid ${label} (expected an object${file ? `): ${file}` : ")"}`);
	}
	return value;
}

function assertKnownKeys(
	value: Record<string, unknown>,
	allowed: readonly string[],
	label: string,
	file?: string,
): void {
	const allowedSet = new Set(allowed);
	for (const key of Object.keys(value)) {
		if (allowedSet.has(key)) continue;
		throw new TeamError(`Invalid ${label}: unknown field "${key}"${file ? `: ${file}` : ""}`);
	}
}

function requireString(value: unknown, label: string, file?: string): string {
	if (typeof value !== "string" || value.length === 0) {
		throw new TeamError(`Invalid ${label} (expected a non-empty string${file ? `): ${file}` : ")"}`);
	}
	return value;
}

const TEAM_MODEL_SELECTOR_MAX = 256;

/** Validate an optional Team model selector; returns the trimmed selector or undefined. */
export function normalizeTeamModelSelector(value: unknown, label: string, file?: string): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "string") {
		throw new TeamError(`Invalid ${label} (expected a non-empty model selector${file ? `): ${file}` : ")"}`);
	}
	const trimmed = value.trim();
	if (!trimmed || trimmed.length > TEAM_MODEL_SELECTOR_MAX || /[\r\n\0]/.test(trimmed)) {
		throw new TeamError(
			`Invalid ${label} "${trimmed}" (expected a single-line model selector up to ${TEAM_MODEL_SELECTOR_MAX} characters${file ? `: ${file}` : ")"}`,
		);
	}
	return trimmed;
}

/** Validate an optional Team thinking selector; returns the canonical selector or undefined. */
export function normalizeTeamThinkingLevel(value: unknown, label: string, file?: string): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "string") {
		throw new TeamError(`Invalid ${label} (expected a thinking selector${file ? `): ${file}` : ")"}`);
	}
	const trimmed = value.trim();
	const parsed = trimmed ? parseCliThinkingLevel(trimmed) : undefined;
	if (parsed === undefined) {
		throw new TeamError(
			`Invalid ${label} "${trimmed}" (expected one of: off, minimal, low, medium, high, xhigh, max, auto${file ? `): ${file}` : ")"}`,
		);
	}
	return parsed;
}

function normalizeGlob(pattern: string): string {
	return pattern.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+/g, "/");
}

function validateModulePath(value: unknown, label: string, file?: string): string {
	const raw = requireString(value, label, file);
	const normalized = raw.replace(/\\/g, "/").replace(/^\.\//, "");
	if (!normalized || normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) {
		throw new TeamError(`Invalid ${label}: module paths must be project-relative globs${file ? `: ${file}` : ""}`);
	}
	if (normalized.split("/").includes("..")) {
		throw new TeamError(`Invalid ${label}: module path must not escape the project root${file ? `: ${file}` : ""}`);
	}
	return normalized.replace(/\/+/g, "/");
}

function validateProjectRoot(value: unknown, label: string, file?: string): string {
	const normalized = validateModulePath(value, label, file);
	if (normalized === "**" || /[*?]/.test(normalized)) {
		throw new TeamError(
			`Invalid ${label}: project root must be a concrete relative directory${file ? `: ${file}` : ""}`,
		);
	}
	return normalized.replace(/\/+$/, "");
}

function parseModule(value: unknown, label: string, file?: string): TeamModule {
	const record = requireRecord(value, label, file);
	assertKnownKeys(record, ["id", "paths"], label, file);
	const id = requireString(record.id, `${label}.id`, file);
	if (!isTeamSlug(id))
		throw new TeamError(
			`Invalid ${label}.id "${id}" (expected slug [a-z][a-z0-9-]{0,31}${file ? `): ${file}` : ")"}`,
		);
	if (!Array.isArray(record.paths) || record.paths.length === 0) {
		throw new TeamError(`Invalid ${label}.paths (expected a non-empty string array${file ? `): ${file}` : ")"}`);
	}
	const paths = record.paths.map((entry, index) => validateModulePath(entry, `${label}.paths[${index}]`, file));
	return { id, paths };
}

function parseProject(value: unknown, label: string, file?: string): TeamProject {
	const record = requireRecord(value, label, file);
	assertKnownKeys(record, ["id", "name", "kind", "root", "modules", "inPlace", "checks"], label, file);
	const id = requireString(record.id, `${label}.id`, file);
	if (!isTeamSlug(id))
		throw new TeamError(
			`Invalid ${label}.id "${id}" (expected slug [a-z][a-z0-9-]{0,31}${file ? `): ${file}` : ")"}`,
		);
	const name = requireString(record.name, `${label}.name`, file);
	const kind = record.kind;
	if (typeof kind !== "string" || !(TEAM_PROJECT_KINDS as readonly string[]).includes(kind)) {
		throw new TeamError(
			`Invalid ${label}.kind ${JSON.stringify(kind)} (expected ${TEAM_PROJECT_KINDS.join(" | ")}${file ? `): ${file}` : ")"}`,
		);
	}
	const root = validateProjectRoot(record.root, `${label}.root`, file);
	if (!Array.isArray(record.modules)) {
		throw new TeamError(`Invalid ${label}.modules (expected an array${file ? `): ${file}` : ")"}`);
	}
	const modules = record.modules.map((entry, index) => parseModule(entry, `${label}.modules[${index}]`, file));
	const ids = new Set<string>();
	for (const module of modules) {
		if (ids.has(module.id)) {
			throw new TeamError(`Invalid ${label}.modules: duplicate module id "${module.id}"${file ? `: ${file}` : ""}`);
		}
		ids.add(module.id);
	}
	for (let i = 0; i < modules.length; i++) {
		for (let j = i + 1; j < modules.length; j++) {
			for (const a of modules[i]!.paths) {
				for (const b of modules[j]!.paths) {
					if (globsOverlap(a, b)) {
						throw new TeamError(
							`Invalid ${label}.modules: paths of "${modules[i]!.id}" (${a}) and "${modules[j]!.id}" (${b}) overlap${file ? `: ${file}` : ""}`,
						);
					}
				}
			}
		}
	}
	if (record.inPlace !== undefined && typeof record.inPlace !== "boolean") {
		throw new TeamError(`Invalid ${label}.inPlace (expected boolean${file ? `): ${file}` : ")"}`);
	}
	if (record.checks !== undefined) {
		if (!Array.isArray(record.checks) || record.checks.some(entry => typeof entry !== "string")) {
			throw new TeamError(`Invalid ${label}.checks (expected string array${file ? `): ${file}` : ")"}`);
		}
	}
	return {
		id,
		name,
		kind: kind as TeamProjectKind,
		root,
		modules,
		...(record.inPlace === undefined ? {} : { inPlace: record.inPlace }),
		...(record.checks === undefined ? {} : { checks: record.checks as string[] }),
	};
}

function parsePolicy(value: unknown, file?: string): TeamPolicy {
	if (value === undefined) return { ...DEFAULT_TEAM_POLICY };
	const record = requireRecord(value, "team policy", file);
	assertKnownKeys(
		record,
		["defaultLifecycle", "maxResidents", "allowCrossProjectRead", "requireModuleScope"],
		"team policy",
		file,
	);
	const defaultLifecycle = record.defaultLifecycle ?? DEFAULT_TEAM_POLICY.defaultLifecycle;
	if (
		typeof defaultLifecycle !== "string" ||
		!(TEAM_ROLE_LIFECYCLES as readonly string[]).includes(defaultLifecycle)
	) {
		throw new TeamError(
			`Invalid team policy.defaultLifecycle (expected ${TEAM_ROLE_LIFECYCLES.join(" | ")}${file ? `): ${file}` : ")"}`,
		);
	}
	const maxResidents = record.maxResidents ?? DEFAULT_TEAM_POLICY.maxResidents;
	if (typeof maxResidents !== "number" || !Number.isInteger(maxResidents) || maxResidents < 0) {
		throw new TeamError(
			`Invalid team policy.maxResidents (expected non-negative integer${file ? `): ${file}` : ")"}`,
		);
	}
	const allowCrossProjectRead = record.allowCrossProjectRead ?? DEFAULT_TEAM_POLICY.allowCrossProjectRead;
	if (typeof allowCrossProjectRead !== "boolean") {
		throw new TeamError(`Invalid team policy.allowCrossProjectRead (expected boolean${file ? `): ${file}` : ")"}`);
	}
	const requireModuleScope = record.requireModuleScope ?? DEFAULT_TEAM_POLICY.requireModuleScope;
	if (typeof requireModuleScope !== "boolean") {
		throw new TeamError(`Invalid team policy.requireModuleScope (expected boolean${file ? `): ${file}` : ")"}`);
	}
	return {
		defaultLifecycle: defaultLifecycle as TeamDefaultLifecycle,
		maxResidents,
		allowCrossProjectRead,
		requireModuleScope,
	};
}

function parseRoleScope(value: unknown, label: string, file?: string): TeamRoleScope {
	const record = requireRecord(value, label, file);
	assertKnownKeys(record, ["projectId", "modules"], label, file);
	const projectId = requireString(record.projectId, `${label}.projectId`, file);
	if (!isTeamSlug(projectId)) {
		throw new TeamError(`Invalid ${label}.projectId "${projectId}" (expected slug${file ? `): ${file}` : ")"}`);
	}
	if (
		!Array.isArray(record.modules) ||
		record.modules.some(entry => typeof entry !== "string" || entry.length === 0)
	) {
		throw new TeamError(`Invalid ${label}.modules (expected string array${file ? `): ${file}` : ")"}`);
	}
	for (const moduleId of record.modules) {
		if (!isTeamSlug(moduleId)) {
			throw new TeamError(`Invalid ${label}.modules entry "${moduleId}" (expected slug${file ? `: ${file}` : ""}`);
		}
	}
	return { projectId, modules: [...new Set(record.modules as string[])] };
}

/** Parse one role object (also used by role.put with extra retired fields). */
export function parseTeamRole(
	value: unknown,
	options: { file?: string; label?: string; allowRetiredInput?: boolean } = {},
): TeamRole & { retiredInput?: boolean; retiredReasonInput?: string } {
	const label = options.label ?? "role";
	const file = options.file;
	const record = requireRecord(value, label, file);
	const allowed = ["id", "purpose", "lifecycle", "scopes", "write", "model", "thinking", "retiredAt", "retiredReason"];
	if (options.allowRetiredInput) allowed.push("retired", "reason");
	assertKnownKeys(record, allowed, label, file);
	const id = requireString(record.id, `${label}.id`, file);
	if (!isTeamSlug(id))
		throw new TeamError(
			`Invalid ${label}.id "${id}" (expected slug [a-z][a-z0-9-]{0,31}${file ? `): ${file}` : ")"}`,
		);
	const purpose = requireString(record.purpose, `${label}.purpose`, file);
	const model = normalizeTeamModelSelector(record.model, `${label}.model`, file);
	const thinking = normalizeTeamThinkingLevel(record.thinking, `${label}.thinking`, file);
	const lifecycle = record.lifecycle;
	if (typeof lifecycle !== "string" || !(TEAM_ROLE_LIFECYCLES as readonly string[]).includes(lifecycle)) {
		throw new TeamError(
			`Invalid ${label}.lifecycle (expected ${TEAM_ROLE_LIFECYCLES.join(" | ")}${file ? `): ${file}` : ")"}`,
		);
	}
	if (typeof record.write !== "boolean") {
		throw new TeamError(`Invalid ${label}.write (expected boolean${file ? `): ${file}` : ")"}`);
	}
	if (!Array.isArray(record.scopes)) {
		throw new TeamError(`Invalid ${label}.scopes (expected an array${file ? `): ${file}` : ")"}`);
	}
	const scopes = record.scopes.map((entry, index) => parseRoleScope(entry, `${label}.scopes[${index}]`, file));
	const seenProjects = new Set<string>();
	for (const scope of scopes) {
		if (seenProjects.has(scope.projectId)) {
			throw new TeamError(
				`Invalid ${label}.scopes: duplicate project "${scope.projectId}"${file ? `: ${file}` : ""}`,
			);
		}
		seenProjects.add(scope.projectId);
	}
	if (record.retiredAt !== undefined && typeof record.retiredAt !== "number") {
		throw new TeamError(`Invalid ${label}.retiredAt (expected number${file ? `): ${file}` : ")"}`);
	}
	if (record.retiredReason !== undefined && typeof record.retiredReason !== "string") {
		throw new TeamError(`Invalid ${label}.retiredReason (expected string${file ? `): ${file}` : ")"}`);
	}
	if (options.allowRetiredInput && record.retired !== undefined && typeof record.retired !== "boolean") {
		throw new TeamError(`Invalid ${label}.retired (expected boolean${file ? `): ${file}` : ")"}`);
	}
	const result: TeamRole & { retiredInput?: boolean; retiredReasonInput?: string } = {
		id,
		purpose,
		lifecycle: lifecycle as TeamRoleLifecycle,
		scopes,
		write: record.write,
		...(model === undefined ? {} : { model }),
		...(thinking === undefined ? {} : { thinking }),
		...(record.retiredAt === undefined ? {} : { retiredAt: record.retiredAt }),
		...(record.retiredReason === undefined ? {} : { retiredReason: record.retiredReason }),
		...(options.allowRetiredInput && record.retired !== undefined ? { retiredInput: record.retired as boolean } : {}),
		...(options.allowRetiredInput && typeof record.reason === "string" ? { retiredReasonInput: record.reason } : {}),
	};
	return result;
}

function validateRoleReferences(
	role: TeamRole,
	projects: ReadonlyMap<string, TeamProject>,
	policy: TeamPolicy,
	options: { forPut?: boolean; file?: string } = {},
): void {
	const fileSuffix = options.file ? `: ${options.file}` : "";
	if (role.scopes.length === 0) {
		if (role.id !== "legacy") {
			throw new TeamError(`Invalid role "${role.id}": at least one scope is required${fileSuffix}`);
		}
		return;
	}
	const projectIds = new Set<string>();
	for (const scope of role.scopes) {
		const project = projects.get(scope.projectId);
		if (!project) {
			throw new TeamError(`Invalid role "${role.id}": unknown project "${scope.projectId}"${fileSuffix}`);
		}
		projectIds.add(project.id);
		if (policy.requireModuleScope && scope.modules.length === 0) {
			throw new TeamError(
				`Invalid role "${role.id}": project "${scope.projectId}" scope must name at least one module${fileSuffix}`,
			);
		}
		const moduleIds = new Set(project.modules.map(module => module.id));
		for (const moduleId of scope.modules) {
			const module = project.modules.find(entry => entry.id === moduleId);
			if (!module || !moduleIds.has(moduleId)) {
				throw new TeamError(
					`Invalid role "${role.id}": project "${scope.projectId}" has no module "${moduleId}"${fileSuffix}`,
				);
			}
			if (
				options.forPut &&
				role.write &&
				projectIds.size < 2 &&
				isRootWideModule(module) &&
				role.scopes.length < 2
			) {
				throw new TeamError(
					`Invalid role "${role.id}": root-wide module "${module.id}" (paths ["**"]) is allowed only for an integration role spanning multiple projects${fileSuffix}`,
				);
			}
		}
	}
}

/** Structural + reference validation for a v2 marker. */
export function validateTeamCatalog(marker: TeamCatalogMarker, file?: string): void {
	if (marker.schemaVersion !== TEAM_SCHEMA_VERSION) {
		throw new TeamError(`Invalid team schemaVersion (expected ${TEAM_SCHEMA_VERSION}${file ? `): ${file}` : ")"}`);
	}
	if (marker.kind !== "team") throw new TeamError(`Invalid team marker (kind != "team"${file ? `): ${file}` : ")"}`);
	if (!marker.teamId || !marker.name)
		throw new TeamError(`Invalid team marker (missing teamId/name${file ? `): ${file}` : ")"}`);
	const projectIds = new Set<string>();
	for (const project of marker.projects) {
		if (projectIds.has(project.id)) {
			throw new TeamError(`Invalid team marker: duplicate project id "${project.id}"${file ? `: ${file}` : ""}`);
		}
		projectIds.add(project.id);
	}
	const projectMap = new Map(marker.projects.map(project => [project.id, project]));
	const roleIds = new Set<string>();
	for (const role of marker.roles) {
		if (roleIds.has(role.id)) {
			throw new TeamError(`Invalid team marker: duplicate role id "${role.id}"${file ? `: ${file}` : ""}`);
		}
		roleIds.add(role.id);
		validateRoleReferences(role, projectMap, marker.policy, { file });
	}
}

/** Parse and validate a complete v2 marker. */
export function parseTeamCatalogMarker(value: unknown, file?: string): TeamCatalogMarker {
	const record = requireRecord(value, "team marker", file);
	assertKnownKeys(
		record,
		["schemaVersion", "kind", "teamId", "name", "projects", "roles", "policy"],
		"team marker",
		file,
	);
	if (record.kind !== "team") throw new TeamError(`Invalid team marker (kind != "team"${file ? `): ${file}` : ")"}`);
	if (record.schemaVersion !== TEAM_SCHEMA_VERSION) {
		throw new TeamError(
			`Unsupported team marker schemaVersion ${String(record.schemaVersion)} (expected ${TEAM_SCHEMA_VERSION}${file ? `): ${file}` : ")"}`,
		);
	}
	const teamId = requireString(record.teamId, "team marker.teamId", file);
	const name = requireString(record.name, "team marker.name", file);
	if (!Array.isArray(record.projects)) {
		throw new TeamError(`Invalid team marker.projects (expected an array${file ? `): ${file}` : ")"}`);
	}
	const projects = record.projects.map((entry, index) => parseProject(entry, `team marker.projects[${index}]`, file));
	if (!Array.isArray(record.roles)) {
		throw new TeamError(`Invalid team marker.roles (expected an array${file ? `): ${file}` : ")"}`);
	}
	const policy = parsePolicy(record.policy, file);
	const roles = record.roles.map((entry, index) => {
		const parsed = parseTeamRole(entry, { file, label: `team marker.roles[${index}]` });
		const { retiredInput: _retiredInput, retiredReasonInput: _retiredReasonInput, ...role } = parsed;
		return role;
	});
	const marker: TeamCatalogMarker = {
		schemaVersion: TEAM_SCHEMA_VERSION,
		kind: "team",
		teamId,
		name,
		projects,
		roles,
		policy,
	};
	validateTeamCatalog(marker, file);
	return marker;
}

export function parseTeamMarkerValue(value: unknown, file?: string): TeamMarker {
	const record = requireRecord(value, "team marker", file);
	if (record.kind !== "team") throw new TeamError(`Invalid team marker (kind != "team"${file ? `): ${file}` : ")"}`);
	if (record.schemaVersion === TEAM_LEGACY_SCHEMA_VERSION) {
		assertKnownKeys(record, ["schemaVersion", "kind", "teamId", "name"], "team marker", file);
		const teamId = requireString(record.teamId, "team marker.teamId", file);
		const name = requireString(record.name, "team marker.name", file);
		return { schemaVersion: TEAM_LEGACY_SCHEMA_VERSION, kind: "team", teamId, name };
	}
	if (record.schemaVersion === TEAM_SCHEMA_VERSION) return parseTeamCatalogMarker(value, file);
	throw new TeamError(
		`Unsupported team marker schemaVersion ${String(record.schemaVersion)} (expected ${TEAM_LEGACY_SCHEMA_VERSION} or ${TEAM_SCHEMA_VERSION}${file ? `): ${file}` : ")"}`,
	);
}

export function isTeamCatalogMarker(marker: TeamMarker | null | undefined): marker is TeamCatalogMarker {
	return marker?.schemaVersion === TEAM_SCHEMA_VERSION;
}

/** Read and parse `.zeta/team.json`, or `null` when absent. */
export async function readTeamMarkerFile(teamRoot: string): Promise<TeamMarker | null> {
	const file = teamMarkerFile(teamRoot);
	let text: string;
	try {
		text = await fsp.readFile(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
	let value: unknown;
	try {
		value = JSON.parse(text) as unknown;
	} catch (error) {
		throw new TeamError(
			`Invalid team marker JSON: ${file} (${error instanceof Error ? error.message : String(error)})`,
		);
	}
	return parseTeamMarkerValue(value, file);
}

/** Synchronous read for spawn/guard paths that cannot await. */
export function readTeamMarkerFileSync(teamRoot: string): TeamMarker | null {
	const file = teamMarkerFile(teamRoot);
	let text: string;
	try {
		text = fs.readFileSync(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
	let value: unknown;
	try {
		value = JSON.parse(text) as unknown;
	} catch (error) {
		throw new TeamError(
			`Invalid team marker JSON: ${file} (${error instanceof Error ? error.message : String(error)})`,
		);
	}
	return parseTeamMarkerValue(value, file);
}

/** Atomic marker replacement: write a sibling temp file, then rename it into place. */
export async function writeTeamMarkerFileAtomic(file: string, marker: TeamMarker): Promise<void> {
	const dir = path.dirname(file);
	await fsp.mkdir(dir, { recursive: true });
	const temp = path.join(
		dir,
		`.${path.basename(file)}.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}.tmp`,
	);
	const text = `${JSON.stringify(marker, null, "\t")}\n`;
	await fsp.writeFile(temp, text, "utf8");
	try {
		await fsp.rename(temp, file);
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (process.platform === "win32" && (code === "EEXIST" || code === "EPERM" || code === "EACCES")) {
			// Windows can refuse an overwriting rename while another handle is open.
			await fsp.rm(file, { force: true });
			await fsp.rename(temp, file);
			return;
		}
		await fsp.rm(temp, { force: true }).catch(() => {});
		throw error;
	}
}

export interface TeamCatalogRead {
	readonly marker: TeamMarker;
	readonly catalog: TeamCatalogMarker | null;
}

export async function readTeamCatalog(teamRoot: string): Promise<TeamCatalogRead | null> {
	const marker = await readTeamMarkerFile(teamRoot);
	if (!marker) return null;
	return { marker, catalog: marker.schemaVersion === TEAM_SCHEMA_VERSION ? marker : null };
}

export function readTeamCatalogSync(teamRoot: string): TeamCatalogRead | null {
	const marker = readTeamMarkerFileSync(teamRoot);
	if (!marker) return null;
	return { marker, catalog: marker.schemaVersion === TEAM_SCHEMA_VERSION ? marker : null };
}

// ---------------------------------------------------------------------------
// Glob matching / overlap
// ---------------------------------------------------------------------------

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function globToRegExp(pattern: string): RegExp {
	const normalized = normalizeGlob(pattern);
	let source = "^";
	for (let index = 0; index < normalized.length; index++) {
		const char = normalized[index]!;
		if (char === "*") {
			const next = normalized[index + 1];
			if (next === "*") {
				index++;
				if (normalized[index + 1] === "/") {
					index++;
					source += "(?:.*/)?";
				} else {
					source += ".*";
				}
			} else {
				source += "[^/]*";
			}
		} else if (char === "?") {
			source += "[^/]";
		} else {
			source += escapeRegExp(char);
		}
	}
	source += "$";
	return new RegExp(source);
}

/** Whether a project-relative path matches a module glob. */
export function matchesTeamGlob(relPath: string, pattern: string): boolean {
	const normalizedPath = normalizeGlob(relPath).replace(/^\/+/, "");
	const normalizedPattern = normalizeGlob(pattern);
	if (normalizedPattern === "**") return true;
	return globToRegExp(normalizedPattern).test(normalizedPath);
}

function segmentPatternsOverlap(left: string, right: string): boolean {
	if (left === right) return true;
	const leftWild = /[*?]/.test(left);
	const rightWild = /[*?]/.test(right);
	if (!leftWild && !rightWild) return false;
	if (!leftWild) return globToRegExp(left).test(right);
	if (!rightWild) return globToRegExp(right).test(left);
	const prefixOf = (segment: string): string => segment.split(/[*?]/)[0] ?? "";
	const suffixOf = (segment: string): string => {
		const match = /[^*?]*$/.exec(segment);
		return match?.[0] ?? "";
	};
	const lp = prefixOf(left);
	const rp = prefixOf(right);
	if (lp && rp && !lp.startsWith(rp) && !rp.startsWith(lp)) return false;
	const ls = suffixOf(left);
	const rs = suffixOf(right);
	if (ls && rs && !ls.endsWith(rs) && !rs.endsWith(ls)) return false;
	return true;
}

function splitGlob(pattern: string): string[] {
	const normalized = normalizeGlob(pattern).replace(/^\/+/, "").replace(/\/+$/, "");
	return normalized === "" ? [] : normalized.split("/");
}

/** Conservative module-glob overlap test (used to reject overlapping modules). */
export function globsOverlap(left: string, right: string): boolean {
	const a = splitGlob(left);
	const b = splitGlob(right);
	const memo = new Map<string, boolean>();
	const visit = (i: number, j: number): boolean => {
		const key = `${i}:${j}`;
		const cached = memo.get(key);
		if (cached !== undefined) return cached;
		let result: boolean;
		if (i === a.length && j === b.length) result = true;
		else if (i === a.length) result = b[j] === "**" && visit(i, j + 1);
		else if (j === b.length) result = a[i] === "**" && visit(i + 1, j);
		else if (a[i] === "**") result = visit(i + 1, j) || visit(i, j + 1);
		else if (b[j] === "**") result = visit(i, j + 1) || visit(i + 1, j);
		else result = segmentPatternsOverlap(a[i]!, b[j]!) && visit(i + 1, j + 1);
		memo.set(key, result);
		return result;
	};
	return visit(0, 0);
}

// ---------------------------------------------------------------------------
// Catalog mutations (team_config project.put / role.put)
// ---------------------------------------------------------------------------

function cloneCatalog(marker: TeamCatalogMarker): TeamCatalogMarker {
	return {
		...marker,
		projects: marker.projects.map(project => ({
			...project,
			modules: project.modules.map(module => ({ ...module })),
		})),
		roles: marker.roles.map(role => ({
			...role,
			scopes: role.scopes.map(scope => ({ ...scope, modules: [...scope.modules] })),
		})),
		policy: { ...marker.policy },
	};
}

export function replaceProjectInCatalog(catalog: TeamCatalogMarker, projectInput: unknown): TeamCatalogMarker {
	const project = parseProject(projectInput, "project.put.project");
	const next = cloneCatalog(catalog);
	const index = next.projects.findIndex(entry => entry.id === project.id);
	const projects = [...next.projects];
	if (index >= 0) projects[index] = project;
	else projects.push(project);
	const updated: TeamCatalogMarker = { ...next, projects };
	validateTeamCatalog(updated);
	return updated;
}

export function replaceRoleInCatalog(catalog: TeamCatalogMarker, roleInput: unknown): TeamCatalogMarker {
	const record = requireRecord(roleInput, "role.put.role");
	if (record.retired === true && record.purpose === undefined) {
		// Tombstone-only update: keep every field and historical record intact.
		const id = requireString(record.id, "role.put.role.id");
		const existing = catalog.roles.find(role => role.id === id);
		if (!existing) throw new TeamError(`Unknown role "${id}" in team catalog.`);
		if (record.reason !== undefined && typeof record.reason !== "string") {
			throw new TeamError("Invalid role.put.role.reason (expected string).");
		}
		const retiredReason = typeof record.reason === "string" ? record.reason : existing.retiredReason;
		const retired: TeamRole = {
			...existing,
			retiredAt: existing.retiredAt ?? Date.now(),
			...(retiredReason === undefined ? {} : { retiredReason }),
		};
		const updated: TeamCatalogMarker = {
			...cloneCatalog(catalog),
			roles: catalog.roles.map(role => (role.id === id ? retired : role)),
		};
		validateTeamCatalog(updated);
		return updated;
	}
	const parsed = parseTeamRole(roleInput, { label: "role.put.role", allowRetiredInput: true });
	const { retiredInput, retiredReasonInput, ...base } = parsed;
	let role: TeamRole = base;
	if (retiredInput === true) {
		role = {
			...base,
			retiredAt: base.retiredAt ?? Date.now(),
			...(retiredReasonInput !== undefined ? { retiredReason: retiredReasonInput } : {}),
		};
	} else if (retiredInput === false) {
		const { retiredAt: _retiredAt, retiredReason: _retiredReason, ...active } = base;
		role = active;
	}
	const projects = new Map(catalog.projects.map(project => [project.id, project]));
	validateRoleReferences(role, projects, catalog.policy, { forPut: true });
	const next = cloneCatalog(catalog);
	const index = next.roles.findIndex(entry => entry.id === role.id);
	const roles = [...next.roles];
	if (index >= 0) roles[index] = role;
	else roles.push(role);
	const updated: TeamCatalogMarker = { ...next, roles };
	validateTeamCatalog(updated);
	return updated;
}

// ---------------------------------------------------------------------------
// v1 -> v2 migration
// ---------------------------------------------------------------------------

export interface TeamUpgradeWorker {
	readonly role: string;
	readonly lifecycle?: TeamRoleLifecycle;
	/** Worker checkout cwd when known; used to resolve its project. */
	readonly cwd?: string;
	/** Project directory name under `<team>/worktrees/<project>/...` when known. */
	readonly worktreeProject?: string;
	readonly projectId?: string;
}

export interface TeamUpgradeOptions {
	/** Override the scanned `<team>/repos` directory names (tests/CLI). */
	readonly repos?: readonly string[];
	/** Live/parked worker identities to seed roles from. */
	readonly workers?: readonly TeamUpgradeWorker[];
	/** Scan `<team>/worktrees/<project>/<role>` for additional role names (default true). */
	readonly scanWorktrees?: boolean;
}

export interface TeamUpgradeResult {
	readonly upgraded: boolean;
	readonly catalog: TeamCatalogMarker;
}

function slugify(value: string, fallback: string): string {
	const slug = value
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, "-")
		.replace(/-+/g, "-")
		.replace(/^-+|-+$/g, "");
	let result = slug;
	if (!result || !/^[a-z]/.test(result)) result = `${fallback}-${result}`.replace(/-+$/g, "");
	if (result.length > 32) result = result.slice(0, 32).replace(/-+$/g, "");
	if (!result) result = fallback;
	return result;
}

function uniqueSlug(base: string, used: Set<string>): string {
	let candidate = base;
	let suffix = 2;
	while (used.has(candidate)) {
		const tail = `-${suffix++}`;
		candidate = `${base.slice(0, 32 - tail.length).replace(/-+$/g, "")}${tail}`;
	}
	used.add(candidate);
	return candidate;
}

async function listDirectories(dir: string): Promise<string[]> {
	try {
		const entries = await fsp.readdir(dir, { withFileTypes: true });
		return entries
			.filter(entry => entry.isDirectory())
			.map(entry => entry.name)
			.sort();
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
}

function posixJoin(...parts: string[]): string {
	return parts.join("/").replace(/\/+/g, "/");
}

function projectMatchKey(value: string): string {
	return value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

interface ResolvedUpgradeProject {
	readonly project: TeamProject;
	readonly dirName: string;
}

async function scanWorktreeRoles(teamRoot: string): Promise<Array<{ projectDir: string; role: string }>> {
	const worktreesRoot = path.join(teamRoot, "worktrees");
	const projects = await listDirectories(worktreesRoot);
	const found: Array<{ projectDir: string; role: string }> = [];
	for (const projectDir of projects) {
		const roles = await listDirectories(path.join(worktreesRoot, projectDir));
		for (const role of roles) found.push({ projectDir, role });
	}
	return found;
}

export async function upgradeTeamCatalog(
	teamRoot: string,
	options: TeamUpgradeOptions = {},
): Promise<TeamUpgradeResult> {
	const file = teamMarkerFile(teamRoot);
	const current = await readTeamMarkerFile(teamRoot);
	if (!current) throw new TeamError(`No team marker at ${file}; cannot upgrade.`);
	if (current.schemaVersion === TEAM_SCHEMA_VERSION) {
		return { upgraded: false, catalog: current };
	}
	const repos = options.repos ?? (await listDirectories(path.join(teamRoot, "repos")));
	const usedProjectIds = new Set<string>();
	const resolvedProjects: ResolvedUpgradeProject[] = [];
	const projects: TeamProject[] = [];
	for (const repoName of repos) {
		const id = uniqueSlug(isTeamSlug(repoName) ? repoName : slugify(repoName, "project"), usedProjectIds);
		const project: TeamProject = {
			id,
			name: repoName,
			kind: "git",
			root: posixJoin("repos", repoName),
			modules: [{ id: "root", paths: ["**"] }],
		};
		projects.push(project);
		resolvedProjects.push({ project, dirName: repoName });
	}
	const workers: TeamUpgradeWorker[] = [...(options.workers ?? [])];
	if (options.scanWorktrees !== false) {
		for (const entry of await scanWorktreeRoles(teamRoot)) {
			workers.push({ role: entry.role, worktreeProject: entry.projectDir });
		}
	}
	const resolveProject = (worker: TeamUpgradeWorker): TeamProject | undefined => {
		if (worker.projectId) {
			const direct = resolvedProjects.find(entry => entry.project.id === worker.projectId);
			if (direct) return direct.project;
		}
		if (worker.worktreeProject) {
			const key = projectMatchKey(worker.worktreeProject);
			const match = resolvedProjects.find(
				entry =>
					projectMatchKey(entry.dirName) === key ||
					projectMatchKey(entry.project.name) === key ||
					projectMatchKey(entry.project.id) === key,
			);
			if (match) return match.project;
		}
		if (worker.cwd) {
			const relative = path.relative(teamRoot, path.resolve(teamRoot, worker.cwd)).replace(/\\/g, "/");
			const segments = relative.split("/").filter(Boolean);
			if (segments[0] === "worktrees" && segments.length >= 2 && segments[1]) {
				const worktreeProject = segments[1];
				const key = projectMatchKey(worktreeProject);
				const match = resolvedProjects.find(
					entry =>
						projectMatchKey(entry.dirName) === key ||
						projectMatchKey(entry.project.name) === key ||
						projectMatchKey(entry.project.id) === key,
				);
				if (match) return match.project;
			}
		}
		return undefined;
	};
	const roleProjects = new Map<string, Set<string>>();
	const roleLifecycle = new Map<string, TeamRoleLifecycle>();
	let needsLegacy = false;
	for (const worker of workers) {
		const rawRole = worker.role.trim().toLowerCase();
		const project = resolveProject(worker);
		if (!project || !isTeamSlug(rawRole)) {
			needsLegacy = true;
			continue;
		}
		let set = roleProjects.get(rawRole);
		if (!set) {
			set = new Set<string>();
			roleProjects.set(rawRole, set);
		}
		set.add(project.id);
		roleLifecycle.set(rawRole, worker.lifecycle ?? roleLifecycle.get(rawRole) ?? "resident");
	}
	const roles: TeamRole[] = [];
	for (const [roleId, projectIds] of [...roleProjects.entries()].sort(([a], [b]) => a.localeCompare(b))) {
		roles.push({
			id: roleId,
			purpose: `Migrated v1 role "${roleId}"`,
			lifecycle: roleLifecycle.get(roleId) ?? "resident",
			scopes: [...projectIds].sort().map(projectId => ({ projectId, modules: ["root"] })),
			write: true,
		});
	}
	if (needsLegacy || (workers.length > 0 && roles.length === 0)) {
		if (!roles.some(role => role.id === "legacy")) {
			roles.push({
				id: "legacy",
				purpose: "Migrated v1 workers whose project could not be resolved",
				lifecycle: "resident",
				scopes: [],
				write: false,
			});
		}
	}
	const catalog: TeamCatalogMarker = {
		schemaVersion: TEAM_SCHEMA_VERSION,
		kind: "team",
		teamId: current.teamId,
		name: current.name,
		projects,
		roles,
		policy: { ...DEFAULT_TEAM_POLICY },
	};
	validateTeamCatalog(catalog, file);
	await writeTeamMarkerFileAtomic(file, catalog);
	return { upgraded: true, catalog };
}

/**
 * Whether a raw marker shape is a readable v1 marker whose team still needs
 * `team.upgrade` before admitting new workers.
 */
export function isLegacyTeamMarker(marker: TeamMarker | null | undefined): marker is TeamLegacyMarker {
	return marker?.schemaVersion === TEAM_LEGACY_SCHEMA_VERSION;
}
