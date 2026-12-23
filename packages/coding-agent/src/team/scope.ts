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
import { isRecord } from "@linxiraos/pi-utils/type-guards";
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

// ---------------------------------------------------------------------------
// Write guard
// ---------------------------------------------------------------------------

function canonicalForWrite(target: string): string {
	const absolute = path.resolve(target);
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

/** Infer a worker scope from a checkout path when no explicit scope was attached. */
function inferTeamWorkerScope(cwd: string): TeamWorkerScope | "none" | { readonly denied: string } {
	const location = resolveTeamLocationSync(cwd);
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

export interface TeamWriteGuardSession {
	readonly cwd: string;
	readonly teamWriteScope?: TeamWorkerScope;
}

function resolveSessionGuardScope(session: TeamWriteGuardSession): TeamWorkerScope | "none" | { denied: string } {
	if (session.teamWriteScope) return session.teamWriteScope;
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
	const canonicalTarget = canonicalForWrite(targetPath);
	const relTeam = path.relative(canonicalTeamRoot, canonicalTarget);
	if (relTeam.startsWith("..") || path.isAbsolute(relTeam)) return;
	for (const binding of scope.bindings) {
		if (relativeInside(binding.workspaceRoot, targetPath) !== undefined) return;
		if (relativeInside(binding.projectRoot, targetPath) !== undefined) return;
	}
	const rel = relTeam.replace(/\\/g, "/");
	throw new ToolError(
		`Team read policy denied: role "${scope.roleId}" cannot read across projects (allowCrossProjectRead is false): "${rel}".`,
	);
}

/** Hard-denies a file-tool write outside the Team worker's module/path scope. */
export function assertTeamWriteAllowed(session: TeamWriteGuardSession, targetPath: string): void {
	let scope: TeamWorkerScope | undefined;
	if (session.teamWriteScope) {
		scope = session.teamWriteScope;
	} else {
		const inferred = inferTeamWorkerScope(session.cwd);
		if (inferred === "none") return;
		if ("denied" in inferred) {
			throw new ToolError(`Team write lease denied: ${inferred.denied}`);
		}
		scope = inferred;
	}
	assertTeamWriteInScope(scope, targetPath);
}

/**
 * Guard a glob/directory tool target (`ast_edit`) by its literal prefix: the
 * literal base must fall inside an allowed module scope, or the role must hold
 * a root-wide (`**`) module.
 */
export function assertTeamWriteGlobAllowed(session: TeamWriteGuardSession, rawTarget: string): void {
	let scope: TeamWorkerScope | undefined;
	if (session.teamWriteScope) {
		scope = session.teamWriteScope;
	} else {
		const inferred = inferTeamWorkerScope(session.cwd);
		if (inferred === "none") return;
		if ("denied" in inferred) throw new ToolError(`Team write lease denied: ${inferred.denied}`);
		scope = inferred;
	}
	if (!scope.write)
		throw new ToolError(`Team write lease denied: role "${scope.roleId}" is read-only (write: false).`);
	const base = rawTarget.split(/[*?[{]/)[0] ?? "";
	const absolute = path.resolve(session.cwd, base || ".");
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
		const staleMs = this.#staleMs ?? leaseStaleMs();
		if (now - record.heartbeatAt > staleMs) return true;
		if (record.host === os.hostname() && record.pid !== process.pid && !processAlive(record.pid)) return true;
		return false;
	}

	async createLeaseForTests(record: TeamModuleLeaseRecord): Promise<void> {
		await fsp.mkdir(this.directory, { recursive: true });
		await fsp.writeFile(this.leaseFile(record.projectId, record.moduleId), `${JSON.stringify(record)}\n`, "utf8");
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
				// A corrupt lease is reported as stale so a writer can reclaim it.
			}
			if (!record) continue;
			entries.push({ ...record, stale: this.#isStale(record, now), file });
		}
		return entries;
	}

	async #read(file: string): Promise<TeamModuleLeaseRecord | undefined> {
		try {
			return parseLeaseRecord(JSON.parse(await fsp.readFile(file, "utf8")) as unknown);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
			return undefined;
		}
	}

	async acquire(input: TeamLeaseAcquireInput): Promise<TeamModuleLease> {
		await fsp.mkdir(this.directory, { recursive: true });
		const file = this.leaseFile(input.projectId, input.moduleId);
		const now = input.now ?? Date.now();
		const pid = input.pid ?? process.pid;
		const host = input.host ?? os.hostname();
		for (let attempt = 0; attempt < 3; attempt++) {
			const existing = await this.#read(file);
			if (existing && !this.#isStale(existing, now)) {
				const sameOwner =
					existing.agentId === input.agentId && existing.roleId === input.roleId && existing.pid === pid;
				if (!sameOwner) throw new TeamLeaseConflictError(input.projectId, input.moduleId, existing);
			}
			const token = `${pid}-${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
			const record: TeamModuleLeaseRecord = {
				projectId: input.projectId,
				moduleId: input.moduleId,
				roleId: input.roleId,
				agentId: input.agentId,
				...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
				token: existing && !this.#isStale(existing, now) ? existing.token : token,
				pid,
				host,
				acquiredAt: existing && !this.#isStale(existing, now) ? existing.acquiredAt : now,
				heartbeatAt: now,
			};
			const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
			await fsp.writeFile(temp, `${JSON.stringify(record)}\n`, "utf8");
			try {
				await fsp.rename(temp, file);
			} catch (error) {
				await fsp.rm(temp, { force: true }).catch(() => {});
				throw error;
			}
			return this.#makeLease(record, file);
		}
		throw new TeamError(`Could not acquire Team module lease ${input.projectId}/${input.moduleId}.`);
	}

	#makeLease(record: TeamModuleLeaseRecord, file: string): TeamModuleLease {
		const manager = this;
		return {
			projectId: record.projectId,
			moduleId: record.moduleId,
			roleId: record.roleId,
			agentId: record.agentId,
			token: record.token,
			file,
			async release(): Promise<void> {
				const current = await manager.#read(file);
				if (!current || current.token !== record.token) return;
				await fsp.rm(file, { force: true });
			},
			async heartbeat(): Promise<void> {
				const current = await manager.#read(file);
				if (!current || current.token !== record.token) return;
				const next: TeamModuleLeaseRecord = { ...current, heartbeatAt: Date.now() };
				const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
				await fsp.writeFile(temp, `${JSON.stringify(next)}\n`, "utf8");
				await fsp.rename(temp, file).catch(async error => {
					await fsp.rm(temp, { force: true }).catch(() => {});
					throw error;
				});
				record = next;
			},
		};
	}

	/** Remove stale lease files; returns the reclaimed records. */
	async reclaimStale(now = Date.now()): Promise<TeamModuleLeaseListEntry[]> {
		const entries = await this.list(now);
		const reclaimed: TeamModuleLeaseListEntry[] = [];
		for (const entry of entries) {
			if (!entry.stale) continue;
			await fsp.rm(entry.file, { force: true }).catch(() => {});
			reclaimed.push(entry);
		}
		return reclaimed;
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
	if (role.scopes.length === 0) {
		throw new TeamError(`Role "${roleId}" has no project/module scope; it cannot hold a write lease.`);
	}
	const leases: TeamModuleLease[] = [];
	try {
		for (const scope of role.scopes) {
			const project = catalog.projects.find(entry => entry.id === scope.projectId);
			if (!project) throw new TeamError(`Role "${roleId}" names missing project "${scope.projectId}".`);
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
	await Promise.allSettled(leases.map(lease => lease.release()));
}
