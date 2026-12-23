/**
 * Team module/path write scopes and the durable per-project/module write lease.
 *
 * File tools call {@link assertTeamWriteAllowed} with the session's worker scope
 * (set at spawn or inferred from a `<team>/worktrees/<project>/<role>/<home|task>`
 * checkout). A target outside the role's module globs fails hard. Shell writes
 * are audited post-turn by `workspace.ts`.
 */
import * as fsp from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { hasFsCode, isEacces } from "@linxiraos/pi-utils";
import { isRecord } from "@linxiraos/pi-utils/type-guards";
import type { VibeSessionState } from "../tools/details/vibe";
import { ToolError } from "../tools/tool-errors";
import {
	availableRoleIds,
	findCatalogRole,
	matchesTeamGlob,
	readTeamCatalogSync,
	type TeamCatalogMarker,
	type TeamProject,
	type TeamProjectKind,
	type TeamRole,
	type TeamRoleLifecycle,
} from "./catalog";
import { appendTeamAudit } from "./audit";
import { TeamError } from "./errors";
import { canonicalPath, resolveTeamLocationSync } from "./paths";

export const TEAM_LEASE_STALE_MS = 30 * 60_000;

export interface TeamScopeBinding {
	readonly projectId: string;
	readonly projectKind: TeamProjectKind;
	readonly projectRoot: string;
	readonly workspaceRoot: string;
	readonly modules: readonly string[];
	readonly paths: readonly string[];
}

/** The path/lease scope of one Team worker, fixed at spawn (or inferred for a direct session). */
export interface TeamWorkerScope {
	readonly teamRoot: string;
	readonly roleId: string;
	readonly personaId: string;
	readonly projectId: string;
	readonly projectKind: TeamProjectKind;
	readonly projectRoot: string;
	readonly workspaceRoot: string;
	readonly modules: readonly string[];
	readonly paths: readonly string[];
	readonly bindings: readonly TeamScopeBinding[];
	readonly write: boolean;
	readonly inPlace: boolean;
	readonly lifecycle: TeamRoleLifecycle;
	readonly allowCrossProjectRead: boolean;
}

export interface BuildTeamWorkerScopeInput {
	readonly teamRoot: string;
	readonly catalog: TeamCatalogMarker;
	readonly role: TeamRole;
	readonly projectId: string;
	readonly workspaceRoot: string;
	readonly inPlace?: boolean;
	readonly personaId?: string;
}

function projectScopePaths(project: TeamProject, moduleIds: readonly string[]): string[] {
	const paths: string[] = [];
	for (const moduleId of moduleIds) {
		const module = project.modules.find(entry => entry.id === moduleId);
		if (module) paths.push(...module.paths);
	}
	return [...new Set(paths)];
}

export function buildTeamWorkerScope(input: BuildTeamWorkerScopeInput): TeamWorkerScope {
	const { teamRoot, catalog, role, projectId, workspaceRoot } = input;
	const primaryProject = catalog.projects.find(project => project.id === projectId);
	if (!primaryProject) throw new TeamError(`Team project "${projectId}" does not exist.`);
	const primaryScope = role.scopes.find(scope => scope.projectId === projectId);
	if (!primaryScope) {
		throw new TeamError(
			`Role "${role.id}" has no scope in project "${projectId}". Declared projects: ${
				role.scopes.map(scope => scope.projectId).join(", ") || "(none)"
			}.`,
		);
	}
	const primaryPaths = projectScopePaths(primaryProject, primaryScope.modules);
	const primaryProjectRoot = path.resolve(teamRoot, primaryProject.root);
	const primaryWorkspaceRoot = path.resolve(workspaceRoot);
	const bindings: TeamScopeBinding[] = [];
	for (const scope of role.scopes) {
		const project = catalog.projects.find(entry => entry.id === scope.projectId);
		if (!project) continue;
		const projectRoot = path.resolve(teamRoot, project.root);
		const bindingWorkspace =
			project.id === projectId
				? primaryWorkspaceRoot
				: path.join(teamRoot, "worktrees", project.id, role.id, "home");
		bindings.push({
			projectId: project.id,
			projectKind: project.kind,
			projectRoot,
			workspaceRoot: bindingWorkspace,
			modules: [...scope.modules],
			paths: projectScopePaths(project, scope.modules),
		});
	}
	const inPlace = input.inPlace ?? primaryProject.inPlace === true;
	return {
		teamRoot: path.resolve(teamRoot),
		roleId: role.id,
		personaId: input.personaId ?? role.id,
		projectId: primaryProject.id,
		projectKind: primaryProject.kind,
		projectRoot: primaryProjectRoot,
		workspaceRoot: inPlace ? primaryProjectRoot : primaryWorkspaceRoot,
		modules: [...primaryScope.modules],
		paths: primaryPaths,
		bindings,
		write: role.write,
		inPlace,
		lifecycle: role.lifecycle,
		allowCrossProjectRead: catalog.policy.allowCrossProjectRead,
	};
}

/** Resolve which role project a spawn should use (explicit cwd wins, else the role's first scope). */
export function resolveRoleProject(
	catalog: TeamCatalogMarker,
	role: TeamRole,
	options: { cwd?: string; teamRoot?: string } = {},
): TeamProject | undefined {
	if (role.scopes.length === 0) return undefined;
	if (options.cwd && options.teamRoot) {
		const absolute = path.resolve(options.teamRoot, options.cwd);
		const projects = catalog.projects
			.map(project => ({ project, root: canonicalPath(path.resolve(options.teamRoot!, project.root)) }))
			.filter(entry => entry.project.id && role.scopes.some(scope => scope.projectId === entry.project.id))
			.sort((a, b) => b.root.length - a.root.length);
		for (const entry of projects) {
			const rel = path.relative(entry.root, absolute);
			if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) return entry.project;
		}
		// A cwd already inside `<team>/worktrees/<project>/...` names its project.
		const teamRoot = canonicalPath(options.teamRoot);
		const rel = path.relative(teamRoot, absolute).replace(/\\/g, "/");
		const segments = rel.split("/").filter(Boolean);
		if (segments[0] === "worktrees" && segments[1]) {
			const segment = segments[1];
			const match = catalog.projects.find(
				project => project.id === segment || project.name === segment || path.basename(project.root) === segment,
			);
			if (match && role.scopes.some(scope => scope.projectId === match.id)) return match;
		}
	}
	for (const scope of role.scopes) {
		const project = catalog.projects.find(entry => entry.id === scope.projectId);
		if (project) return project;
	}
	return undefined;
}

export type TeamSpawnCatalogResolution =
	| { readonly kind: "none" }
	| { readonly kind: "legacy"; readonly teamRoot: string; readonly teamId: string }
	| { readonly kind: "catalog"; readonly teamRoot: string; readonly catalog: TeamCatalogMarker };

/** Resolve the Team catalog governing a worker spawn from the session cwd. */
export function resolveTeamSpawnCatalog(cwd: string): TeamSpawnCatalogResolution {
	const location = resolveTeamLocationSync(cwd);
	if (!location) return { kind: "none" };
	const read = readTeamCatalogSync(location.teamRoot);
	if (!read) return { kind: "none" };
	if (read.catalog) return { kind: "catalog", teamRoot: location.teamRoot, catalog: read.catalog };
	return { kind: "legacy", teamRoot: location.teamRoot, teamId: location.teamId };
}

/** Validate a role id against the v2 catalog for spawning (unknown/retired/no-scope fail with the available list). */
export function assertTeamCatalogRoleSpawnable(catalog: TeamCatalogMarker, roleId: string): TeamRole {
	const available = availableRoleIds(catalog);
	const role = findCatalogRole(catalog, roleId);
	if (!role) {
		throw new ToolError(
			`Role "${roleId}" is not in the team catalog. Available roles: ${
				available.join(", ") || "(none; define one with team_config role.put)"
			}.`,
		);
	}
	if (role.retiredAt !== undefined) {
		throw new ToolError(
			`Role "${roleId}" is retired (tombstone; history remains addressable). Available roles: ${
				available.join(", ") || "(none)"
			}.`,
		);
	}
	if (role.scopes.length === 0) {
		throw new ToolError(
			`Role "${roleId}" has no project/module scope and cannot be spawned. ` +
				`Define its scopes with team_config role.put. Available roles: ${available.join(", ") || "(none)"}.`,
		);
	}
	if (catalog.policy.requireModuleScope) {
		for (const scope of role.scopes) {
			if (scope.modules.length === 0) {
				throw new ToolError(
					`Role "${roleId}" scope in project "${scope.projectId}" names no module; policy.requireModuleScope is on.`,
				);
			}
		}
	}
	return role;
}

export interface TeamSpawnAdmissionOptions {
	readonly newGeneration?: boolean;
	/** Role already owning this catalog role in the current owner scope, if any. */
	readonly existing?: { readonly id: string; readonly state: VibeSessionState };
}

/**
 * One admission check for every spawn path: `vibe_spawn`, `/team spawn`, the
 * Pages operation, and direct `VibeSessionRegistry.spawn` callers. The catalog
 * is the only role source (a v1 marker blocks spawning until `team.upgrade`),
 * and one worker owns one durable role.
 */
export function assertTeamSpawnAdmitted(
	resolution: TeamSpawnCatalogResolution,
	roleId: string,
	options: TeamSpawnAdmissionOptions = {},
): void {
	if (resolution.kind === "legacy") {
		throw new ToolError(
			`Team "${resolution.teamId}" uses schema v1. Run team_config { op: "team.upgrade" } (or /team upgrade) before spawning new workers; existing workers remain addressable.`,
		);
	}
	// An existing owner is reported before the catalog lookup: its worker stays
	// reachable with `vibe_send` even when the role was retired or removed.
	const existing = options.existing;
	if (existing) {
		if (!options.newGeneration) {
			throw new ToolError(
				`Role "${roleId}" already belongs to ${existing.id} (${existing.state}). ` +
					`Use vibe_send "${existing.id}" for the next assignment; pass newGeneration:true only after that worker is idle or dead.`,
			);
		}
		if (existing.state === "starting" || existing.state === "running") {
			throw new ToolError(
				`Role "${roleId}" has a live turn in ${existing.id}. Wait for it or use vibe_send; a new generation cannot overlap it.`,
			);
		}
	}
	if (resolution.kind === "catalog") assertTeamCatalogRoleSpawnable(resolution.catalog, roleId);
}

// ---------------------------------------------------------------------------
// Write guard
// ---------------------------------------------------------------------------

/**
 * Expand the path spellings file tools accept before resolving against a
 * worker cwd: `~` home shorthand and a stray `<file>:conflict://…` prefix.
 */
function expandGuardTarget(target: string): string {
	let value = target;
	const conflict = /^(.+):(conflict:\/\/.+)$/.exec(value);
	if (conflict) value = conflict[2]!;
	if (value === "~") return os.homedir();
	if (value.startsWith("~/") || value.startsWith("~\\")) return path.join(os.homedir(), value.slice(2));
	return value;
}

function canonicalForWrite(target: string, cwd?: string): string {
	const expanded = expandGuardTarget(target);
	const absolute = path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(cwd ?? process.cwd(), expanded);
	try {
		return canonicalPath(absolute);
	} catch {
		return absolute;
	}
}

function relativeInside(root: string, target: string): string | undefined {
	const canonicalRoot = canonicalPath(root);
	const canonicalTarget = canonicalForWrite(target);
	const rel = path.relative(canonicalRoot, canonicalTarget);
	if (rel === "") return "";
	if (rel.startsWith("..") || path.isAbsolute(rel)) return undefined;
	return rel.replace(/\\/g, "/");
}

/** Find the binding whose workspace contains `target`, with its relative path. */
function writeBindingForTarget(
	scope: TeamWorkerScope,
	target: string,
): { binding: TeamScopeBinding; relPath: string } | undefined {
	let best: { binding: TeamScopeBinding; relPath: string } | undefined;
	for (const binding of scope.bindings) {
		const rel = relativeInside(binding.workspaceRoot, target);
		if (rel === undefined) continue;
		if (!best || binding.workspaceRoot.length > best.binding.workspaceRoot.length) {
			best = { binding, relPath: rel };
		}
	}
	return best;
}

function pathAllowedByScope(scope: TeamWorkerScope, target: string): { allowed: boolean; detail: string } {
	if (!scope.write) {
		return { allowed: false, detail: `role "${scope.roleId}" is read-only (write: false)` };
	}
	const match = writeBindingForTarget(scope, target);
	if (!match) {
		return {
			allowed: false,
			detail: `target is outside the role's project workspace ${scope.workspaceRoot}`,
		};
	}
	const { binding, relPath } = match;
	if (binding.paths.some(pattern => matchesTeamGlob(relPath, pattern))) {
		return { allowed: true, detail: relPath };
	}
	return {
		allowed: false,
		detail:
			`"${relPath || "."}" is outside role "${scope.roleId}" module scope in project "${binding.projectId}" ` +
			`(modules: ${binding.modules.join(", ") || "(none)"}; paths: ${binding.paths.join(", ") || "(none)"})`,
	};
}

export function isPathAllowedByTeamScope(scope: TeamWorkerScope, targetPath: string): boolean {
	return pathAllowedByScope(scope, targetPath).allowed;
}

export function assertTeamWriteInScope(scope: TeamWorkerScope, targetPath: string): void {
	const result = pathAllowedByScope(scope, targetPath);
	if (result.allowed) return;
	throw new ToolError(`Team write lease denied: ${result.detail}.`);
}

/**
 * Re-resolve a live worker's scope against the current Team catalog. A
 * narrowed role updates its modules/paths; a retired/removed role or a
 * removed project scope is refused so a live worker cannot keep writing its
 * old module after `team_config role.put`.
 */
export function revalidateTeamWorkerScope(scope: TeamWorkerScope): TeamWorkerScope {
	let read;
	try {
		read = readTeamCatalogSync(scope.teamRoot);
	} catch (error) {
		throw new ToolError(`Team catalog is unreadable (${error instanceof Error ? error.message : String(error)}).`);
	}
	if (!read || !read.catalog) return scope;
	const catalog = read.catalog;
	const role = findCatalogRole(catalog, scope.roleId);
	if (!role) throw new ToolError(`Role "${scope.roleId}" is no longer in the team catalog.`);
	if (role.retiredAt !== undefined) throw new ToolError(`Role "${scope.roleId}" is retired (tombstone kept).`);
	if (!role.scopes.some(entry => entry.projectId === scope.projectId)) {
		throw new ToolError(`Role "${scope.roleId}" no longer has a scope in project "${scope.projectId}".`);
	}
	try {
		return buildTeamWorkerScope({
			teamRoot: scope.teamRoot,
			catalog,
			role,
			projectId: scope.projectId,
			workspaceRoot: scope.workspaceRoot,
			inPlace: scope.inPlace,
			personaId: scope.personaId,
		});
	} catch (error) {
		throw new ToolError(error instanceof Error ? error.message : String(error));
	}
}

/** Infer a worker scope from a checkout path when no explicit scope was attached. */
function inferTeamWorkerScope(cwd: string): TeamWorkerScope | "none" | { readonly denied: string } {
	let location;
	try {
		location = resolveTeamLocationSync(cwd);
	} catch (error) {
		// Marker probes must not turn an ordinary read of an unreadable path
		// into a raw filesystem error before the tool wraps its own failure.
		if (isEacces(error) || hasFsCode(error, "EPERM") || hasFsCode(error, "ENOTDIR")) return "none";
		throw error;
	}
	if (!location) return "none";
	let catalog: TeamCatalogMarker | null;
	try {
		catalog = readTeamCatalogSync(location.teamRoot)?.catalog ?? null;
	} catch (error) {
		return { denied: `Team catalog is unreadable (${error instanceof Error ? error.message : String(error)}).` };
	}
	if (!catalog) return "none";
	const canonicalTeamRoot = canonicalPath(location.teamRoot);
	const relative = path.relative(canonicalTeamRoot, canonicalPath(cwd)).replace(/\\/g, "/");
	const segments = relative.split("/").filter(Boolean);
	if (segments[0] !== "worktrees" || segments.length < 3) return "none";
	const [, projectSegment, roleSegment, entrySegment] = segments;
	if (!projectSegment || !roleSegment) return "none";
	const project = catalog.projects.find(
		entry =>
			entry.id === projectSegment || entry.name === projectSegment || path.basename(entry.root) === projectSegment,
	);
	if (!project) {
		return { denied: `Team project "${projectSegment}" is not in the team catalog.` };
	}
	const role =
		findCatalogRole(catalog, roleSegment) ??
		catalog.roles.find(candidate => roleSegment.startsWith(`${candidate.id}-`));
	if (!role) {
		return {
			denied:
				`Team worker role "${roleSegment}" is not in the team catalog. ` +
				`Available roles: ${availableRoleIds(catalog).join(", ") || "(none)"}.`,
		};
	}
	if (!role.scopes.some(scope => scope.projectId === project.id)) {
		return {
			denied: `Role "${role.id}" has no scope in project "${project.id}".`,
		};
	}
	const worktreeRoot = path.join(canonicalTeamRoot, "worktrees", projectSegment, roleSegment, entrySegment ?? "home");
	try {
		return buildTeamWorkerScope({
			teamRoot: location.teamRoot,
			catalog,
			role,
			projectId: project.id,
			workspaceRoot: worktreeRoot,
			inPlace: project.inPlace === true,
		});
	} catch (error) {
		return { denied: error instanceof Error ? error.message : String(error) };
	}
}

/**
 * Whether an explicit worker cwd sits inside the role's bound project: the
 * project root itself or the project's role worktree
 * (`<team>/worktrees/<project>/<role>/<entry>`).
 */
export function isTeamWorkerCwdInRoleProject(input: {
	readonly teamRoot: string;
	readonly project: TeamProject;
	readonly role: TeamRole;
	readonly cwd: string;
}): boolean {
	const canonicalTeamRoot = canonicalPath(input.teamRoot);
	const canonicalCwd = canonicalPath(path.resolve(input.cwd));
	const projectRoot = canonicalPath(path.resolve(input.teamRoot, input.project.root));
	const inside = (root: string): boolean => {
		const rel = path.relative(root, canonicalCwd);
		return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
	};
	if (inside(projectRoot)) return true;
	const rel = path.relative(canonicalTeamRoot, canonicalCwd).replace(/\\/g, "/");
	const segments = rel.split("/").filter(Boolean);
	if (segments[0] !== "worktrees" || segments.length < 3) return false;
	const projectSegment = segments[1]!;
	const roleSegment = segments[2]!;
	const projectMatches =
		projectSegment === input.project.id ||
		projectSegment === input.project.name ||
		projectSegment === path.basename(input.project.root);
	const roleMatches = roleSegment === input.role.id || roleSegment.startsWith(`${input.role.id}-`);
	return projectMatches && roleMatches;
}

export interface TeamWriteGuardSession {
	readonly cwd: string;
	readonly teamWriteScope?: TeamWorkerScope;
}

function resolveSessionGuardScope(session: TeamWriteGuardSession): TeamWorkerScope | "none" | { denied: string } {
	if (session.teamWriteScope) {
		try {
			return revalidateTeamWorkerScope(session.teamWriteScope);
		} catch (error) {
			return { denied: error instanceof Error ? error.message : String(error) };
		}
	}
	return inferTeamWorkerScope(session.cwd);
}

/** Read policy: cross-project reads are allowed unless `policy.allowCrossProjectRead` is false. */
export function assertTeamReadAllowed(session: TeamWriteGuardSession, targetPath: string): void {
	const resolved = resolveSessionGuardScope(session);
	if (resolved === "none") return;
	if ("denied" in resolved) throw new ToolError(`Team read policy denied: ${resolved.denied}`);
	const scope = resolved;
	if (scope.allowCrossProjectRead) return;
	const canonicalTeamRoot = canonicalPath(scope.teamRoot);
	const canonicalTarget = canonicalForWrite(targetPath, session.cwd);
	const relTeam = path.relative(canonicalTeamRoot, canonicalTarget);
	if (relTeam.startsWith("..") || path.isAbsolute(relTeam)) return;
	for (const binding of scope.bindings) {
		if (relativeInside(binding.workspaceRoot, canonicalTarget) !== undefined) return;
		if (relativeInside(binding.projectRoot, canonicalTarget) !== undefined) return;
	}
	const rel = relTeam.replace(/\\/g, "/");
	throw new ToolError(
		`Team read policy denied: role "${scope.roleId}" cannot read across projects (allowCrossProjectRead is false): "${rel}".`,
	);
}

/** Hard-denies a file-tool write outside the Team worker's module/path scope. */
export function assertTeamWriteAllowed(session: TeamWriteGuardSession, targetPath: string): void {
	const resolved = resolveSessionGuardScope(session);
	if (resolved === "none") return;
	if ("denied" in resolved) throw new ToolError(`Team write lease denied: ${resolved.denied}`);
	const target = canonicalForWrite(targetPath, session.cwd);
	assertTeamWriteInScope(resolved, target);
}

/**
 * Guard a handler-owned write (SSH, config, proc, …) that has no local file
 * backing inside the worker checkout. Non-Team sessions pass through; a Team
 * worker may only write files that resolve inside its module scope.
 */
export function assertTeamHandlerWriteAllowed(session: TeamWriteGuardSession, label: string): void {
	const resolved = resolveSessionGuardScope(session);
	if (resolved === "none") return;
	if ("denied" in resolved) throw new ToolError(`Team write lease denied: ${resolved.denied}`);
	if (!resolved.write) {
		throw new ToolError(`Team write lease denied: role "${resolved.roleId}" is read-only (write: false).`);
	}
	throw new ToolError(
		`Team write lease denied: "${label}" has no local file backing inside role "${resolved.roleId}" module scope.`,
	);
}

/**
 * Guard a glob/directory tool target (`ast_edit`) by its literal prefix: the
 * literal base must fall inside an allowed module scope, or the role must hold
 * a root-wide (`**`) module.
 */
export function assertTeamWriteGlobAllowed(session: TeamWriteGuardSession, rawTarget: string): void {
	const resolved = resolveSessionGuardScope(session);
	if (resolved === "none") return;
	if ("denied" in resolved) throw new ToolError(`Team write lease denied: ${resolved.denied}`);
	const scope = resolved;
	if (!scope.write)
		throw new ToolError(`Team write lease denied: role "${scope.roleId}" is read-only (write: false).`);
	const base = rawTarget.split(/[*?[{]/)[0] ?? "";
	const absolute = canonicalForWrite(base || ".", session.cwd);
	const match = writeBindingForTarget(scope, absolute);
	if (!match) {
		throw new ToolError(
			`Team write lease denied: target "${rawTarget}" is outside the role's project workspace ${scope.workspaceRoot}.`,
		);
	}
	const { binding, relPath } = match;
	if (binding.paths.some(pattern => matchesTeamGlob(relPath, pattern))) return;
	// A directory/glob base can sit above its allowed module paths; permit it
	// only when the base itself is an ancestor of an allowed path prefix.
	const allowedPrefixes = binding.paths.map(pattern => pattern.split(/[*?[{]/)[0]?.replace(/\/+$/, "") ?? "");
	for (const prefix of allowedPrefixes) {
		if (!prefix) {
			if (binding.paths.some(pattern => matchesTeamGlob(relPath, pattern))) return;
			continue;
		}
		if (relPath === prefix || relPath.startsWith(`${prefix}/`)) return;
	}
	throw new ToolError(
		`Team write lease denied: "${rawTarget}" is outside role "${scope.roleId}" module scope in project "${binding.projectId}".`,
	);
}

// ---------------------------------------------------------------------------
// Durable module lease manager
// ---------------------------------------------------------------------------

export interface TeamModuleLeaseRecord {
	readonly projectId: string;
	readonly moduleId: string;
	readonly roleId: string;
	readonly agentId: string;
	readonly sessionId?: string;
	readonly token: string;
	readonly pid: number;
	readonly host: string;
	readonly acquiredAt: number;
	readonly heartbeatAt: number;
}

export interface TeamModuleLeaseListEntry extends TeamModuleLeaseRecord {
	readonly stale: boolean;
	readonly file: string;
}

export interface TeamModuleLease {
	readonly projectId: string;
	readonly moduleId: string;
	readonly roleId: string;
	readonly agentId: string;
	readonly token: string;
	readonly file: string;
	release(): Promise<void>;
	heartbeat(): Promise<void>;
}

export class TeamLeaseConflictError extends TeamError {
	override name = "TeamLeaseConflictError";
	readonly holder: TeamModuleLeaseRecord | undefined;

	constructor(projectId: string, moduleId: string, holder?: TeamModuleLeaseRecord) {
		super(
			`Team module lease ${projectId}/${moduleId} is already held by ` +
				(holder
					? `role "${holder.roleId}" worker "${holder.agentId}" (pid ${holder.pid} on ${holder.host})`
					: "another writer") +
				". One writer per project/module pair; wait, release, or choose another module.",
		);
		this.holder = holder;
	}
}

/** A held lease whose token no longer matches the durable record (stolen/reclaimed/released elsewhere). */
export class TeamLeaseLostError extends TeamError {
	override name = "TeamLeaseLostError";

	constructor(projectId: string, moduleId: string, roleId: string, agentId: string) {
		super(
			`Team module lease ${projectId}/${moduleId} is no longer held by role "${roleId}" worker "${agentId}" ` +
				"(token mismatch or record missing); the lease was released, reclaimed, or taken over.",
		);
	}
}

export interface TeamLeaseAcquireInput {
	readonly projectId: string;
	readonly moduleId: string;
	readonly roleId: string;
	readonly agentId: string;
	readonly sessionId?: string;
	readonly pid?: number;
	readonly host?: string;
	readonly now?: number;
}

function processAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

function parseLeaseRecord(value: unknown): TeamModuleLeaseRecord | undefined {
	if (!isRecord(value)) return undefined;
	if (
		typeof value.projectId !== "string" ||
		typeof value.moduleId !== "string" ||
		typeof value.roleId !== "string" ||
		typeof value.agentId !== "string" ||
		typeof value.token !== "string" ||
		typeof value.pid !== "number" ||
		typeof value.host !== "string" ||
		typeof value.acquiredAt !== "number" ||
		typeof value.heartbeatAt !== "number"
	) {
		return undefined;
	}
	return {
		projectId: value.projectId,
		moduleId: value.moduleId,
		roleId: value.roleId,
		agentId: value.agentId,
		...(typeof value.sessionId === "string" ? { sessionId: value.sessionId } : {}),
		token: value.token,
		pid: value.pid,
		host: value.host,
		acquiredAt: value.acquiredAt,
		heartbeatAt: value.heartbeatAt,
	};
}

function leaseStaleMs(): number {
	const raw = process.env.PI_TEAM_LEASE_STALE_MS?.trim();
	if (!raw) return TEAM_LEASE_STALE_MS;
	const parsed = Number(raw);
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : TEAM_LEASE_STALE_MS;
}

/** How often an active turn refreshes its module-lease heartbeat (well under the stale window). */
export function teamLeaseHeartbeatIntervalMs(): number {
	return Math.max(5, Math.min(60_000, Math.floor(leaseStaleMs() / 3)));
}

export class TeamLeaseManager {
	readonly teamRoot: string;
	readonly #staleMs: number | undefined;

	constructor(teamRoot: string, options: { staleMs?: number } = {}) {
		this.teamRoot = path.resolve(teamRoot);
		this.#staleMs = options.staleMs;
	}

	get directory(): string {
		return path.join(this.teamRoot, ".zeta", "team", "leases");
	}

	leaseFile(projectId: string, moduleId: string): string {
		return path.join(this.directory, `${projectId}__${moduleId}.json`);
	}

	#isStale(record: TeamModuleLeaseRecord, now: number): boolean {
		if (record.host === os.hostname() && record.pid !== process.pid) {
			// Another local process that is still alive owns its lease regardless
			// of heartbeat age; only a dead process is reclaimable by age.
			if (!processAlive(record.pid)) return true;
			return false;
		}
		return now - record.heartbeatAt > (this.#staleMs ?? leaseStaleMs());
	}

	#audit(action: string, outcome: "ok" | "error", details: Record<string, unknown>): void {
		appendTeamAudit(this.teamRoot, { action, outcome, ...details });
	}

	async #withLeaseLock<T>(file: string, work: () => Promise<T>): Promise<T> {
		await fsp.mkdir(this.directory, { recursive: true });
		const lockFile = `${file}.lock`;
		const deadline = Date.now() + 10_000;
		for (;;) {
			try {
				const handle = await fsp.open(lockFile, "wx");
				try {
					await handle.writeFile(
						`${JSON.stringify({ pid: process.pid, host: os.hostname(), at: Date.now() })}\n`,
						"utf8",
					);
				} finally {
					await handle.close();
				}
				break;
			} catch (error) {
				const code = (error as NodeJS.ErrnoException).code;
				// Windows reports a delete-pending or still-open lock file as
				// EPERM/EACCES instead of EEXIST; both mean "someone else holds it",
				// so they take the same wait-and-retry path.
				const contended =
					code === "EEXIST" || (process.platform === "win32" && (code === "EPERM" || code === "EACCES"));
				if (!contended) throw error;
				try {
					const parsed = JSON.parse(await fsp.readFile(lockFile, "utf8")) as unknown;
					if (isRecord(parsed) && typeof parsed.at === "number") {
						const ownerDead =
							parsed.host === os.hostname() &&
							typeof parsed.pid === "number" &&
							parsed.pid !== process.pid &&
							!processAlive(parsed.pid);
						if (ownerDead || Date.now() - parsed.at > 30_000) {
							await fsp.rm(lockFile, { force: true });
							continue;
						}
					}
				} catch {
					// Lock file may be mid-write; retry below.
				}
				if (Date.now() >= deadline) {
					throw new TeamError(`Timed out waiting for Team lease lock ${path.basename(lockFile)}.`);
				}
				const delay = Promise.withResolvers<void>();
				setTimeout(delay.resolve, 5 + Math.floor(Math.random() * 10));
				await delay.promise;
			}
		}
		try {
			return await work();
		} finally {
			await fsp.rm(lockFile, { force: true }).catch(() => {});
		}
	}

	async #writeRecord(file: string, record: TeamModuleLeaseRecord): Promise<void> {
		const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
		const data = `${JSON.stringify(record)}\n`;
		const handle = await fsp.open(temp, "w");
		try {
			await handle.writeFile(data, "utf8");
			await handle.sync();
		} finally {
			await handle.close();
		}
		try {
			await fsp.rename(temp, file);
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			if (process.platform === "win32" && (code === "EEXIST" || code === "EPERM" || code === "EACCES")) {
				await fsp.rm(file, { force: true });
				await fsp.rename(temp, file);
				return;
			}
			await fsp.rm(temp, { force: true }).catch(() => {});
			throw error;
		}
	}

	async #createRecordExclusive(file: string, record: TeamModuleLeaseRecord): Promise<boolean> {
		let handle: fsp.FileHandle;
		try {
			handle = await fsp.open(file, "wx");
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
			throw error;
		}
		try {
			await handle.writeFile(`${JSON.stringify(record)}\n`, "utf8");
			await handle.sync();
			return true;
		} catch (error) {
			await handle.close().catch(() => {});
			await fsp.rm(file, { force: true }).catch(() => {});
			throw error;
		} finally {
			await handle.close().catch(() => {});
		}
	}

	async createLeaseForTests(record: TeamModuleLeaseRecord): Promise<void> {
		await fsp.mkdir(this.directory, { recursive: true });
		const file = this.leaseFile(record.projectId, record.moduleId);
		// Take the same lock as acquire/heartbeat/release so a simulated takeover
		// cannot interleave with a live heartbeat rewrite.
		await this.#withLeaseLock(file, async () => {
			await this.#writeRecord(file, record);
		});
	}

	/** All durable lease records, with stale flags computed at `now`. */
	async list(now = Date.now()): Promise<TeamModuleLeaseListEntry[]> {
		let names: string[];
		try {
			names = await fsp.readdir(this.directory);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
			throw error;
		}
		const entries: TeamModuleLeaseListEntry[] = [];
		for (const name of names.sort()) {
			if (!name.endsWith(".json")) continue;
			const file = path.join(this.directory, name);
			let record: TeamModuleLeaseRecord | undefined;
			try {
				record = parseLeaseRecord(JSON.parse(await fsp.readFile(file, "utf8")) as unknown);
			} catch {
				// A corrupt lease is skipped; a writer may still replace it.
			}
			if (!record) continue;
			entries.push({ ...record, stale: this.#isStale(record, now), file });
		}
		return entries;
	}

	async #read(file: string): Promise<TeamModuleLeaseRecord | undefined> {
		try {
			return parseLeaseRecord(JSON.parse(await fsp.readFile(file, "utf8")) as unknown);
		} catch {
			return undefined;
		}
	}

	async acquire(input: TeamLeaseAcquireInput): Promise<TeamModuleLease> {
		await fsp.mkdir(this.directory, { recursive: true });
		const file = this.leaseFile(input.projectId, input.moduleId);
		const now = input.now ?? Date.now();
		const pid = input.pid ?? process.pid;
		const host = input.host ?? os.hostname();
		for (let attempt = 0; attempt < 5; attempt++) {
			const outcome = await this.#withLeaseLock<TeamModuleLease | undefined>(file, async () => {
				const existing = await this.#read(file);
				const stale = existing ? this.#isStale(existing, now) : false;
				const sameOwner =
					existing !== undefined &&
					!stale &&
					existing.agentId === input.agentId &&
					existing.roleId === input.roleId &&
					existing.pid === pid &&
					existing.host === host;
				if (existing && !stale && !sameOwner) {
					this.#audit("lease.acquire", "error", {
						projectId: input.projectId,
						moduleId: input.moduleId,
						roleId: input.roleId,
						agentId: input.agentId,
						pid,
						host,
						error: "held",
						holder: {
							roleId: existing.roleId,
							agentId: existing.agentId,
							pid: existing.pid,
							host: existing.host,
						},
					});
					throw new TeamLeaseConflictError(input.projectId, input.moduleId, existing);
				}
				const token = `${pid}-${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
				const record: TeamModuleLeaseRecord = {
					projectId: input.projectId,
					moduleId: input.moduleId,
					roleId: input.roleId,
					agentId: input.agentId,
					...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
					token: sameOwner ? existing!.token : token,
					pid,
					host,
					acquiredAt: sameOwner ? existing!.acquiredAt : now,
					heartbeatAt: now,
				};
				if (!existing) {
					const created = await this.#createRecordExclusive(file, record);
					// Under the lock an existing-but-unreadable file is corrupt; replace it.
					if (!created) await this.#writeRecord(file, record);
				} else {
					await this.#writeRecord(file, record);
				}
				this.#audit("lease.acquire", "ok", {
					projectId: input.projectId,
					moduleId: input.moduleId,
					roleId: input.roleId,
					agentId: input.agentId,
					token: record.token,
					pid,
					host,
					reused: sameOwner,
					stoleStale: existing !== undefined && stale,
					...(existing && stale
						? {
								previousHolder: {
									roleId: existing.roleId,
									agentId: existing.agentId,
									pid: existing.pid,
									host: existing.host,
								},
							}
						: {}),
				});
				return this.#makeLease(record, file);
			});
			if (outcome) return outcome;
		}
		throw new TeamError(`Could not acquire Team module lease ${input.projectId}/${input.moduleId}.`);
	}

	#makeLease(initial: TeamModuleLeaseRecord, file: string): TeamModuleLease {
		const manager = this;
		let record = initial;
		return {
			projectId: record.projectId,
			moduleId: record.moduleId,
			roleId: record.roleId,
			agentId: record.agentId,
			token: record.token,
			file,
			async release(): Promise<void> {
				await manager.#withLeaseLock(file, async () => {
					const current = await manager.#read(file);
					if (!current || current.token !== record.token) {
						manager.#audit("lease.release", "error", {
							projectId: record.projectId,
							moduleId: record.moduleId,
							roleId: record.roleId,
							agentId: record.agentId,
							token: record.token,
							error: "token mismatch or missing",
						});
						throw new TeamLeaseLostError(record.projectId, record.moduleId, record.roleId, record.agentId);
					}
					await fsp.rm(file, { force: true });
					manager.#audit("lease.release", "ok", {
						projectId: record.projectId,
						moduleId: record.moduleId,
						roleId: record.roleId,
						agentId: record.agentId,
						token: record.token,
						pid: record.pid,
						host: record.host,
					});
				});
			},
			async heartbeat(): Promise<void> {
				await manager.#withLeaseLock(file, async () => {
					const current = await manager.#read(file);
					if (!current || current.token !== record.token) {
						manager.#audit("lease.heartbeat", "error", {
							projectId: record.projectId,
							moduleId: record.moduleId,
							roleId: record.roleId,
							agentId: record.agentId,
							token: record.token,
							error: "token mismatch or missing",
						});
						throw new TeamLeaseLostError(record.projectId, record.moduleId, record.roleId, record.agentId);
					}
					const next: TeamModuleLeaseRecord = { ...current, heartbeatAt: Date.now() };
					await manager.#writeRecord(file, next);
					record = next;
					manager.#audit("lease.heartbeat", "ok", {
						projectId: record.projectId,
						moduleId: record.moduleId,
						roleId: record.roleId,
						agentId: record.agentId,
						token: record.token,
					});
				});
			},
		};
	}

	/** Remove stale lease files; returns the reclaimed records. */
	async reclaimStale(now = Date.now()): Promise<TeamModuleLeaseListEntry[]> {
		const entries = await this.list(now);
		const reclaimed: TeamModuleLeaseListEntry[] = [];
		for (const entry of entries) {
			if (!entry.stale) continue;
			const removed = await this.#withLeaseLock<TeamModuleLeaseListEntry | undefined>(entry.file, async () => {
				const current = await this.#read(entry.file);
				if (!current || current.token !== entry.token || !this.#isStale(current, now)) return undefined;
				await fsp.rm(entry.file, { force: true });
				this.#audit("lease.reclaim", "ok", {
					projectId: current.projectId,
					moduleId: current.moduleId,
					roleId: current.roleId,
					agentId: current.agentId,
					token: current.token,
				});
				return { ...current, stale: true, file: entry.file };
			});
			if (removed) reclaimed.push(removed);
		}
		return reclaimed;
	}

	/**
	 * Release every durable module lease held by an agent id. Used by restart
	 * reconciliation for a spawn that never began a turn and has no live record.
	 */
	async releaseAgentLeases(agentId: string, options: { sessionId?: string } = {}): Promise<number> {
		const entries = await this.list();
		let released = 0;
		for (const entry of entries) {
			if (entry.agentId !== agentId) continue;
			if (
				options.sessionId !== undefined &&
				entry.sessionId !== undefined &&
				entry.sessionId !== options.sessionId
			) {
				continue;
			}
			const removed = await this.#withLeaseLock<boolean>(entry.file, async () => {
				const current = await this.#read(entry.file);
				if (!current || current.agentId !== agentId) return false;
				if (
					options.sessionId !== undefined &&
					current.sessionId !== undefined &&
					current.sessionId !== options.sessionId
				) {
					return false;
				}
				await fsp.rm(entry.file, { force: true });
				this.#audit("lease.release", "ok", {
					projectId: current.projectId,
					moduleId: current.moduleId,
					roleId: current.roleId,
					agentId: current.agentId,
					token: current.token,
					trigger: "reconcile",
				});
				return true;
			});
			if (removed) released++;
		}
		return released;
	}
}

export interface AcquireRoleLeasesInput {
	readonly agentId: string;
	readonly sessionId?: string;
	readonly pid?: number;
	readonly host?: string;
	readonly now?: number;
}

/** Acquire one lease per module in every declared scope of `role`; rolls back on conflict. */
export async function acquireRoleModuleLeases(
	manager: TeamLeaseManager,
	catalog: TeamCatalogMarker,
	roleId: string,
	input: AcquireRoleLeasesInput,
): Promise<TeamModuleLease[]> {
	const role = findCatalogRole(catalog, roleId);
	if (!role) throw new TeamError(`Unknown Team role "${roleId}".`);
	// Read-only roles hold no write leases and never fall back to all project modules.
	if (!role.write) return [];
	if (role.scopes.length === 0) {
		throw new TeamError(`Role "${roleId}" has no project/module scope; it cannot hold a write lease.`);
	}
	const leases: TeamModuleLease[] = [];
	try {
		for (const scope of role.scopes) {
			const project = catalog.projects.find(entry => entry.id === scope.projectId);
			if (!project) throw new TeamError(`Role "${roleId}" names missing project "${scope.projectId}".`);
			if (scope.modules.length === 0 && catalog.policy.requireModuleScope) {
				throw new TeamError(`Role "${roleId}" scope in project "${project.id}" names no module.`);
			}
			const moduleIds = scope.modules.length > 0 ? scope.modules : project.modules.map(module => module.id);
			for (const moduleId of moduleIds) {
				leases.push(
					await manager.acquire({
						projectId: project.id,
						moduleId,
						roleId,
						agentId: input.agentId,
						...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
						...(input.pid === undefined ? {} : { pid: input.pid }),
						...(input.host === undefined ? {} : { host: input.host }),
						...(input.now === undefined ? {} : { now: input.now }),
					}),
				);
			}
		}
		return leases;
	} catch (error) {
		await Promise.allSettled(leases.map(lease => lease.release()));
		throw error;
	}
}

export async function releaseTeamModuleLeases(leases: readonly TeamModuleLease[] | undefined): Promise<void> {
	if (!leases || leases.length === 0) return;
	const results = await Promise.allSettled(leases.map(lease => lease.release()));
	const failure = results.find(result => result.status === "rejected");
	if (failure) throw failure.reason;
}
