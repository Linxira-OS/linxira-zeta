/**
 * `zetacode team doctor`: validate the ownerless team root, PM workspaces,
 * canonical base repositories, database rows, and linked worktrees.
 *
 * Doctor reports drift; it never repairs. Database rows are authoritative, so
 * a marker or directory that has no row is an error, and so is a row whose
 * filesystem object is missing or has the wrong shape.
 */

import { getProjectDir } from "@linxiraos/pi-utils/dirs";
import type { VcsGitRepo } from "@linxiraos/pi-natives";
import * as vcs from "@linxiraos/pi-natives/vcs";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { resolveTeamDbPath, ROOM_KINDS, TeamDb, type RepoRecord, type WorktreeRecord } from "./db";
import { TeamError } from "./errors";
import {
	baseRepoPath,
	canonicalPath,
	engineerHomePath,
	integrationBranch,
	parsePmMarker,
	parseTeamMemberMarker,
	parseTeamMarker,
	pmMarkerPath,
	pmWorkspacePath,
	pmsRoot,
	reposRoot,
	resolveTeamLocation,
	samePath,
	taskBranch,
	taskWorktreePath,
	teamMarkerPath,
	teamMemberMarkerPath,
	type TeamMarker,
} from "./paths";

export type DoctorLevel = "error" | "warning";

export interface DoctorCheck {
	id: string;
	level: DoctorLevel;
	ok: boolean;
	detail: string;
}

export interface DoctorReport {
	teamRoot: string | null;
	teamId?: string;
	ok: boolean;
	checks: DoctorCheck[];
	/** True when this report was served from the process cache. */
	cached?: boolean;
	/** Epoch milliseconds when the underlying full report was produced. */
	checkedAt?: number;
	/** Database row fingerprint the cached report was computed against. */
	fingerprint?: string;
}

export interface DoctorOptions {
	teamRoot?: string;
	cwd?: string;
	dbPath?: string;
}

export interface CachedDoctorOptions extends DoctorOptions {
	/** Skip the cache and run the full filesystem/Git validation again. */
	refresh?: boolean;
	/** Cache age bound for filesystem-only drift; defaults to five minutes. */
	maxAgeMs?: number;
}

const DOCTOR_CACHE_MAX = 32;
const DOCTOR_CACHE_TTL_MS = 5 * 60_000;

interface DoctorCacheEntry {
	fingerprint: string;
	checkedAt: number;
	report: DoctorReport;
}

const doctorCache = new Map<string, DoctorCacheEntry>();

/** Test-only: drop every cached report. */
export function clearDoctorCache(): void {
	doctorCache.clear();
}

class Doctor {
	readonly checks: DoctorCheck[] = [];

	add(id: string, ok: boolean, detail: string, level: DoctorLevel = "error"): void {
		this.checks.push({ id, level, ok, detail });
	}

	fail(id: string, detail: string, level: DoctorLevel = "error"): void {
		this.add(id, false, detail, level);
	}

	get ok(): boolean {
		return !this.checks.some(check => !check.ok && check.level === "error");
	}
}

/** Recursively list `.git` entries below `root` (does not follow symlinks). */
async function findNestedGitEntries(root: string, prefix = ""): Promise<string[]> {
	const found: string[] = [];
	let entries: fs.Dirent[];
	try {
		entries = await fs.promises.readdir(root, { withFileTypes: true });
	} catch {
		return found;
	}
	for (const entry of entries) {
		const rel = prefix ? path.join(prefix, entry.name) : entry.name;
		if (entry.name === ".git") {
			found.push(rel);
			continue;
		}
		if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
		if (entry.name === "node_modules") continue;
		found.push(...(await findNestedGitEntries(path.join(root, entry.name), rel)));
	}
	return found;
}

/** List linked-worktree roots below `root` (a worktree root has a `.git` file). */
async function findLinkedWorktrees(root: string): Promise<string[]> {
	const found: string[] = [];
	let entries: fs.Dirent[];
	try {
		entries = await fs.promises.readdir(root, { withFileTypes: true });
	} catch {
		return found;
	}
	for (const entry of entries) {
		if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name === "node_modules") continue;
		const child = path.join(root, entry.name);
		const gitEntry = path.join(child, ".git");
		if (fs.existsSync(gitEntry)) {
			found.push(child);
			continue;
		}
		found.push(...(await findLinkedWorktrees(child)));
	}
	return found;
}

async function listDirectories(root: string): Promise<string[]> {
	try {
		const entries = await fs.promises.readdir(root, { withFileTypes: true });
		return entries.filter(entry => entry.isDirectory() && !entry.isSymbolicLink()).map(entry => entry.name);
	} catch {
		return [];
	}
}

async function checkTeamRoot(doctor: Doctor, teamRoot: string): Promise<TeamMarker | null> {
	let marker: TeamMarker | null = null;
	try {
		const markerPath = teamMarkerPath(teamRoot);
		if (!fs.existsSync(markerPath)) {
			doctor.fail("team.marker", `Missing ownerless team marker: ${markerPath}`);
		} else {
			marker = parseTeamMarker(await Bun.file(markerPath).json(), markerPath);
			doctor.add("team.marker", true, `teamId "${marker.teamId}" · name "${marker.name}"`);
		}
	} catch (error) {
		doctor.fail("team.marker", error instanceof Error ? error.message : String(error));
	}

	const git = vcs.git(teamRoot);
	doctor.add(
		"team.ownerless.not-git",
		git === null && !fs.existsSync(path.join(teamRoot, ".git")),
		git ? `Team root is inside a Git repository (${git.info().repoRoot}); it must not be` : "not a Git repository",
	);
	doctor.add(
		"team.ownerless.no-agents-md",
		!fs.existsSync(path.join(teamRoot, "AGENTS.md")),
		fs.existsSync(path.join(teamRoot, "AGENTS.md"))
			? "Team root has AGENTS.md; the root must carry no automatic agent instructions"
			: "no AGENTS.md at the team root",
	);
	return marker;
}

async function checkBaseRepo(
	doctor: Doctor,
	teamRoot: string,
	teamId: string,
	repo: RepoRecord,
	pmsDir: string,
	canonicalRepos: string,
	canonicalPmsDir: string,
): Promise<VcsGitRepo | null> {
	const expected = baseRepoPath(teamRoot, repo.name);
	const canonicalBase = canonicalPath(repo.basePath);
	if (!fs.existsSync(repo.basePath)) {
		doctor.fail(`repo.path:${repo.name}`, `Missing base repository path: ${repo.basePath}`);
		return null;
	}
	const handle = vcs.git(repo.basePath);
	if (!handle) {
		doctor.fail(`repo.git:${repo.name}`, `Base repository is not a Git repository: ${repo.basePath}`);
		return null;
	}
	const linked = handle.linkedWorktree();
	doctor.add(
		`repo.primary:${repo.name}`,
		linked === null,
		linked === null ? "primary checkout" : "Base repository is a linked worktree, not a primary checkout",
	);
	const info = handle.info();
	const rootMatches = samePath(info.repoRoot, repo.basePath);
	doctor.add(
		`repo.root:${repo.name}`,
		rootMatches,
		rootMatches
			? `repository root ${info.repoRoot}`
			: `${repo.basePath} resolves to repository root ${info.repoRoot}`,
	);
	const insideTeamRepos = canonicalBase.startsWith(`${canonicalRepos}${path.sep}`);
	if (insideTeamRepos) {
		const conventionMatches = samePath(repo.basePath, expected);
		doctor.add(
			`repo.convention:${repo.name}`,
			conventionMatches,
			conventionMatches
				? `canonical path ${expected}`
				: `Base repos under repos/ must live at ${expected}, found ${repo.basePath}`,
		);
	} else {
		doctor.add(`repo.convention:${repo.name}`, true, `linked external repository ${repo.basePath}`, "warning");
	}
	if (canonicalBase.startsWith(`${canonicalPmsDir}${path.sep}`)) {
		doctor.fail(`repo.pm-isolation:${repo.name}`, `Base repository is inside pms/: ${repo.basePath}`);
	}
	const current = await handle.currentBranch();
	doctor.add(
		`repo.branch:${repo.name}`,
		current === repo.defaultBranch,
		current === repo.defaultBranch
			? `on default branch "${current}"`
			: `Base repo is on "${current ?? "(detached)"}", expected "${repo.defaultBranch}"`,
	);

	const breadcrumbPath = teamMemberMarkerPath(repo.basePath);
	if (fs.existsSync(breadcrumbPath)) {
		try {
			const breadcrumb = parseTeamMemberMarker(await Bun.file(breadcrumbPath).json(), breadcrumbPath);
			const breadcrumbOk =
				breadcrumb.teamId === teamId &&
				breadcrumb.repoName === repo.name &&
				samePath(breadcrumb.teamRoot, teamRoot);
			doctor.add(
				`repo.breadcrumb:${repo.name}`,
				breadcrumbOk,
				breadcrumbOk
					? "team-member breadcrumb matches this team"
					: `breadcrumb names team "${breadcrumb.teamId}", repo "${breadcrumb.repoName}", root ${breadcrumb.teamRoot}`,
			);
		} catch (error) {
			doctor.fail(`repo.breadcrumb:${repo.name}`, error instanceof Error ? error.message : String(error), "warning");
		}
	} else {
		doctor.fail(
			`repo.breadcrumb:${repo.name}`,
			"No .zeta/team-member.json breadcrumb (external checkouts cannot resolve this team offline)",
			"warning",
		);
	}
	return handle;
}

/**
 * Validate one team. `ok` is false only for error-level checks; warnings are
 * reported but do not fail the command.
 */
export async function diagnoseTeam(options: DoctorOptions = {}): Promise<DoctorReport> {
	const doctor = new Doctor();
	let teamRoot: string | null = options.teamRoot ? canonicalPath(options.teamRoot) : null;
	if (!teamRoot) {
		const location = await resolveTeamLocation(options.cwd ?? getProjectDir());
		teamRoot = location?.teamRoot ?? null;
	}
	if (!teamRoot) {
		return {
			teamRoot: null,
			ok: false,
			checks: [
				{
					id: "team.marker",
					level: "error",
					ok: false,
					detail: "No .zeta/team.json found from the current directory",
				},
			],
		};
	}

	await checkTeamRoot(doctor, teamRoot);
	let teamId: string | undefined;
	const db = new TeamDb(options.dbPath ?? resolveTeamDbPath());
	try {
		const markerPath = teamMarkerPath(teamRoot);
		let markerTeamId: string | undefined;
		if (fs.existsSync(markerPath)) {
			try {
				markerTeamId = parseTeamMarker(await Bun.file(markerPath).json(), markerPath).teamId;
			} catch {
				markerTeamId = undefined;
			}
		}
		teamId = markerTeamId;
		const team = teamId ? db.getTeam(teamId) : null;
		const teamRootMatches = team !== null && samePath(team.rootPath, teamRoot);
		doctor.add(
			"db.team",
			teamRootMatches,
			team
				? teamRootMatches
					? `registered at ${team.rootPath}`
					: `Database registers team "${team.id}" at ${team.rootPath}, marker resolves to ${teamRoot}`
				: `No database row for team "${teamId ?? "(unreadable marker)"}" in ${resolveTeamDbPath()}`,
		);
		if (!team) {
			return { teamRoot, teamId, ok: doctor.ok, checks: doctor.checks };
		}

		const pmsDir = pmsRoot(teamRoot);
		const canonicalRepos = canonicalPath(reposRoot(teamRoot));
		const canonicalPmsDir = canonicalPath(pmsDir);
		const pms = db.listPms(team.id);
		const pmByName = new Map(pms.map(pm => [pm.name, pm]));
		const pmById = new Map(pms.map(pm => [pm.id, pm]));
		const pmIds = new Set(pmByName.keys());
		for (const pm of pms) {
			const expected = pmWorkspacePath(teamRoot, pm.name);
			const exists = fs.existsSync(expected);
			doctor.add(`pm.dir:${pm.name}`, exists, exists ? expected : `Missing PM workspace: ${expected}`);
			const pathMatches = samePath(pm.workspacePath, expected);
			doctor.add(
				`pm.path:${pm.name}`,
				pathMatches,
				pathMatches
					? "workspace path matches pms/<pm>"
					: `Database path ${pm.workspacePath} does not match ${expected}`,
			);
			if (!exists) continue;
			const markerFile = pmMarkerPath(expected);
			if (!fs.existsSync(markerFile)) {
				doctor.fail(`pm.marker:${pm.name}`, `Missing PM marker: ${markerFile}`);
			} else {
				try {
					const marker = parsePmMarker(await Bun.file(markerFile).json(), markerFile);
					const markerMatches = marker.teamId === team.id && marker.pmId === pm.name;
					doctor.add(
						`pm.marker:${pm.name}`,
						markerMatches,
						markerMatches
							? `pmId "${marker.pmId}"`
							: `PM marker names team "${marker.teamId}", pm "${marker.pmId}"`,
					);
				} catch (error) {
					doctor.fail(`pm.marker:${pm.name}`, error instanceof Error ? error.message : String(error));
				}
			}
			const pmGit = vcs.git(expected);
			doctor.add(
				`pm.ownerless.not-git:${pm.name}`,
				pmGit === null && !fs.existsSync(path.join(expected, ".git")),
				pmGit ? "PM workspace is inside a Git repository; it must be a plain folder" : "plain folder",
			);
			const pmRepos = path.join(expected, "repos");
			const hasRepos = fs.existsSync(pmRepos);
			doctor.add(
				`pm.no-repos:${pm.name}`,
				!hasRepos,
				hasRepos
					? `PM workspace contains a repos/ directory; canonical repos live at ${reposRoot(teamRoot)}`
					: "no repos/ inside the PM workspace",
			);
			const nested = await findNestedGitEntries(expected);
			doctor.add(
				`pm.nested-git:${pm.name}`,
				nested.length === 0,
				nested.length === 0 ? "no nested Git entries" : `Nested Git entries: ${nested.join(", ")}`,
			);
		}
		for (const dir of await listDirectories(pmsDir)) {
			if (!pmIds.has(dir)) {
				doctor.fail(`pm.unregistered:${dir}`, `pms/${dir} exists but has no team_pms row`);
			}
		}

		const repos = db.listRepos(team.id);
		const repoByName = new Map(repos.map(repo => [repo.name, repo]));
		const repoById = new Map(repos.map(repo => [repo.id, repo]));
		const repoNames = new Set(repoByName.keys());
		/** One base-repo handle per row; reused for every worktree below. */
		const baseHandles = new Map<string, VcsGitRepo | null>();
		for (const repo of repos) {
			baseHandles.set(
				repo.id,
				await checkBaseRepo(doctor, teamRoot, team.id, repo, pmsDir, canonicalRepos, canonicalPmsDir),
			);
		}
		for (const dir of await listDirectories(reposRoot(teamRoot))) {
			if (!repoNames.has(dir)) {
				doctor.fail(`repo.unregistered:${dir}`, `repos/${dir} exists but has no repos row`);
			}
		}

		for (const binding of db.listBindings(team.id)) {
			const repo = repoById.get(binding.repoId) ?? null;
			const pm = pmById.get(binding.pmId) ?? null;
			const ok = repo !== null && pm !== null && repo.teamId === team.id && pm.teamId === team.id;
			doctor.add(
				`binding:${repo?.name ?? binding.repoId}:${pm?.name ?? binding.pmId}`,
				ok,
				ok ? "binding resolves to this team's repo and PM" : "binding references a missing or foreign row",
			);
		}

		const engineers = db.listEngineers(team.id);
		const engineerById = new Map(engineers.map(engineer => [engineer.id, engineer]));
		const worktrees = db.listWorktrees(team.id);
		const homeByEngineer = new Map<string, WorktreeRecord>();
		for (const worktree of worktrees) {
			if (worktree.kind === "home" && !homeByEngineer.has(worktree.engineerId)) {
				homeByEngineer.set(worktree.engineerId, worktree);
			}
		}
		for (const engineer of engineers) {
			const pm = pmById.get(engineer.pmId);
			const home = homeByEngineer.get(engineer.id);
			const homeBranch = pm ? integrationBranch(team.id, pm.name, engineer.name) : "";
			doctor.add(
				`engineer.home:${pm?.name ?? engineer.pmId}/${engineer.name}`,
				home !== undefined,
				home ? `home worktree ${home.path}` : `No home worktree row for branch "${homeBranch}"`,
			);
			doctor.add(
				`engineer.execution:${pm?.name ?? engineer.pmId}/${engineer.name}`,
				engineer.execution === "normal" || engineer.execution === "vibe",
				`execution "${engineer.execution}"`,
			);
		}

		const canonicalKey = (target: string): string => {
			const canonical = canonicalPath(target);
			return process.platform === "win32" ? canonical.toLowerCase() : canonical;
		};
		/** Canonical worktree paths listed by each base repo, fetched once per repo. */
		const listedWorktrees = new Map<string, Set<string>>();
		for (const worktree of worktrees) {
			const repo = repoById.get(worktree.repoId);
			const pm = pmById.get(worktree.pmId);
			const engineer = engineerById.get(worktree.engineerId);
			const label = `${repo?.name ?? worktree.repoId}/${pm?.name ?? worktree.pmId}/${
				engineer?.name ?? worktree.engineerId
			}/${worktree.name}`;
			if (!repo || !pm || !engineer) {
				doctor.fail(`worktree.refs:${label}`, "Worktree row references a missing repo, PM, or engineer");
				continue;
			}
			const expectedPath =
				worktree.kind === "home"
					? engineerHomePath(teamRoot, repo.name, pm.name, engineer.name)
					: taskWorktreePath(teamRoot, repo.name, pm.name, engineer.name, worktree.name);
			const expectedBranch =
				worktree.kind === "home"
					? integrationBranch(team.id, pm.name, engineer.name)
					: taskBranch(team.id, pm.name, engineer.name, worktree.name);
			const pathMatches = samePath(worktree.path, expectedPath);
			doctor.add(
				`worktree.path:${label}`,
				pathMatches,
				pathMatches ? expectedPath : `Recorded ${worktree.path}, expected ${expectedPath}`,
			);
			doctor.add(
				`worktree.branch:${label}`,
				worktree.branch === expectedBranch,
				worktree.branch === expectedBranch
					? expectedBranch
					: `Recorded ${worktree.branch}, expected ${expectedBranch}`,
			);
			if (!fs.existsSync(worktree.path)) {
				doctor.fail(`worktree.exists:${label}`, `Missing worktree path: ${worktree.path}`);
				continue;
			}
			const handle = vcs.git(worktree.path);
			if (!handle) {
				doctor.fail(`worktree.git:${label}`, `Not a Git worktree: ${worktree.path}`);
				continue;
			}
			const info = handle.info();
			const rootMatches = samePath(info.repoRoot, worktree.path);
			doctor.add(
				`worktree.root:${label}`,
				rootMatches,
				rootMatches ? `Git root ${info.repoRoot}` : `Git root ${info.repoRoot} does not match ${worktree.path}`,
			);
			const current = await handle.currentBranch();
			doctor.add(
				`worktree.checked-out:${label}`,
				current === worktree.branch,
				current === worktree.branch ? `on ${current}` : `On "${current ?? "(detached)"}"`,
			);
			let listedPaths = listedWorktrees.get(repo.id);
			if (!listedPaths) {
				const baseHandle = baseHandles.get(repo.id) ?? null;
				const entries = baseHandle ? await baseHandle.worktrees() : [];
				listedPaths = new Set(entries.map(entry => canonicalKey(entry.path)));
				listedWorktrees.set(repo.id, listedPaths);
			}
			const listed = listedPaths.has(canonicalKey(worktree.path));
			doctor.add(
				`worktree.registered:${label}`,
				listed,
				listed ? "listed by the base repository" : `Base repository does not list ${worktree.path}`,
			);
		}

		const registeredWorktrees = new Set(worktrees.map(row => canonicalPath(row.path)));
		for (const worktree of await findLinkedWorktrees(path.join(teamRoot, "worktrees"))) {
			if (!registeredWorktrees.has(canonicalPath(worktree))) {
				doctor.fail(
					`worktree.unregistered:${path.relative(teamRoot, worktree)}`,
					"Linked worktree on disk has no worktrees row",
				);
			}
		}

		const rooms = db.listRooms(team.id);
		const agentById = new Map(db.listAgents(team.id).map(agent => [agent.id, agent]));
		const roomNameCounts = new Map<string, number>();
		for (const room of rooms) {
			roomNameCounts.set(room.name, (roomNameCounts.get(room.name) ?? 0) + 1);
			doctor.add(`room.kind:${room.name}`, ROOM_KINDS.includes(room.kind), `kind "${room.kind}"`);
			const owner = room.pmId ? (pmById.get(room.pmId) ?? null) : null;
			const ownerOk = room.kind === "pm" ? owner !== null && owner.teamId === team.id : room.pmId === null;
			doctor.add(
				`room.pm:${room.name}`,
				ownerOk,
				room.kind === "pm"
					? ownerOk
						? `owned by PM ${owner?.name ?? room.pmId}`
						: "PM room references a missing or foreign PM"
					: room.pmId === null
						? "no owning PM"
						: `Only a pm room may name an owning PM; found ${room.pmId}`,
			);

			const members = db.listRoomMembers(room.id);
			for (const member of members) {
				const pm = pmById.get(member.agentId);
				const engineer = pm ? undefined : engineerById.get(member.agentId);
				const agent = pm || engineer ? undefined : agentById.get(member.agentId);
				const resolved = pm?.teamId === team.id || engineer?.teamId === team.id || agent?.teamId === team.id;
				doctor.add(
					`room.member:${room.name}/${member.agentId}`,
					resolved,
					resolved
						? `role "${member.role}"`
						: "Member does not resolve to this team's PM, engineer, or PM-owned agent",
				);
			}
			if (room.kind === "pm" && room.pmId && !members.some(member => member.agentId === room.pmId)) {
				doctor.fail(`room.owner-member:${room.name}`, "PM room does not list its owning PM as a member");
			}
			if (room.kind !== "pm" && members.length === 0) {
				doctor.fail(`room.empty:${room.name}`, "Room has no members", "warning");
			}

			const events = db.listRoomEvents(room.id);
			const memberIds = new Set(members.map(member => member.agentId));
			const eventBySeq = new Map(events.map(event => [event.seq, event]));
			for (const event of events) {
				const senderIsMember = memberIds.has(event.senderAgentId);
				doctor.add(
					`room.event.sender:${room.name}#${event.seq}`,
					senderIsMember,
					senderIsMember ? `sender ${event.senderAgentId}` : "Event sender is not a member of this room",
				);
				if (event.replyTo !== null) {
					const target = eventBySeq.get(event.replyTo) ?? null;
					const replyOk = target !== null && target.roomId === room.id && target.seq < event.seq;
					doctor.add(
						`room.event.reply:${room.name}#${event.seq}`,
						replyOk,
						replyOk
							? `reply to #${event.replyTo}`
							: `Reply target #${event.replyTo} is not an earlier event in this room`,
					);
				}
			}
		}
		for (const [name, count] of roomNameCounts) {
			if (count > 1) doctor.fail(`room.duplicate:${name}`, `${count} rooms share the name "${name}"`);
		}

		for (const task of db.listTasks(team.id)) {
			const label = task.taskKey;
			const pm = pmById.get(task.assignedPmId) ?? null;
			doctor.add(
				`task.pm:${label}`,
				pm !== null && pm.teamId === team.id,
				pm ? `assigned to PM ${pm.name}` : "Task references a missing or foreign PM",
			);
			if (task.assigneeAgentId) {
				const assignee = engineerById.get(task.assigneeAgentId) ?? null;
				const assigneeOk = assignee !== null && assignee.teamId === team.id && assignee.pmId === task.assignedPmId;
				doctor.add(
					`task.assignee:${label}`,
					assigneeOk,
					assigneeOk
						? `assigned to engineer ${assignee?.name}`
						: "Task assignee is missing, foreign, or owned by another PM",
				);
			}
			if (task.ownerAgentId) {
				const ownerPm = pmById.get(task.ownerAgentId);
				const ownerEngineer = ownerPm ? undefined : engineerById.get(task.ownerAgentId);
				const ownerAgent = ownerPm || ownerEngineer ? undefined : agentById.get(task.ownerAgentId);
				const ownerOk =
					ownerPm?.teamId === team.id || ownerEngineer?.teamId === team.id || ownerAgent?.teamId === team.id;
				doctor.add(
					`task.owner:${label}`,
					ownerOk,
					ownerOk ? `owner ${task.ownerAgentId}` : "Task owner does not resolve to this team",
				);
			}
			const leaseConsistent =
				task.status === "claimed"
					? task.ownerAgentId !== null && task.leaseExpiresAt !== null
					: task.leaseExpiresAt === null;
			doctor.add(
				`task.lease:${label}`,
				leaseConsistent,
				leaseConsistent
					? task.leaseExpiresAt === null
						? "no lease"
						: `lease until ${new Date(task.leaseExpiresAt * 1000).toISOString()}`
					: "Claimed tasks need an owner and lease; other statuses must not keep a lease",
			);
			if (
				task.status === "claimed" &&
				task.leaseExpiresAt !== null &&
				task.leaseExpiresAt <= Math.floor(Date.now() / 1000)
			) {
				doctor.add(`task.lease-expired:${label}`, false, "Lease expired; the task is reclaimable", "warning");
			}
			for (const event of db.listTaskEvents(task.id)) {
				const actor = pmById.get(event.actorAgentId);
				const actorEngineer = actor ? undefined : engineerById.get(event.actorAgentId);
				const actorAgent = actor || actorEngineer ? undefined : agentById.get(event.actorAgentId);
				const actorOk =
					actor?.teamId === team.id || actorEngineer?.teamId === team.id || actorAgent?.teamId === team.id;
				doctor.add(
					`task.event.actor:${label}#${event.seq}`,
					actorOk,
					actorOk ? `actor ${event.actorAgentId}` : "Task event actor does not resolve to this team",
				);
			}
		}

		return { teamRoot, teamId: team.id, ok: doctor.ok, checks: doctor.checks };
	} catch (error) {
		if (error instanceof TeamError) {
			doctor.fail("team", error.message);
			return { teamRoot, teamId, ok: false, checks: doctor.checks };
		}
		throw error;
	} finally {
		db.close();
	}
}

/**
 * Database-row fingerprint for a Team. The doctor's expensive work is
 * filesystem/Git traversal; structural rows change rarely, so a stable
 * fingerprint plus a short TTL keeps routine workspace reads off that path.
 * `refresh` bypasses the cache for on-disk drift the rows cannot see.
 */
function doctorFingerprint(teamRoot: string, dbPath: string): string {
	const canonicalRoot = canonicalPath(teamRoot);
	const parts: (string | number)[] = [canonicalRoot, path.resolve(dbPath)];
	try {
		const stat = fs.statSync(dbPath);
		parts.push(stat.mtimeMs, stat.size);
	} catch {
		// A missing database is diagnosed by the full run; the cache simply misses.
	}
	const db = new TeamDb(dbPath);
	try {
		const team = db.getTeamByRoot(canonicalRoot);
		parts.push(team?.id ?? "-", team?.name ?? "");
		if (!team) return createHash("sha256").update(parts.join("\u0000")).digest("hex");
		for (const pm of db.listPms(team.id)) parts.push("pm", pm.id, pm.name, pm.workspacePath);
		for (const repo of db.listRepos(team.id)) {
			parts.push("repo", repo.id, repo.name, repo.basePath, repo.defaultBranch, repo.remoteUrl ?? "");
		}
		for (const worktree of db.listWorktrees(team.id)) {
			parts.push("worktree", worktree.id, worktree.path, worktree.branch, worktree.kind);
		}
		for (const engineer of db.listEngineers(team.id)) {
			parts.push("engineer", engineer.id, engineer.name, engineer.execution);
		}
	} finally {
		db.close();
	}
	return createHash("sha256").update(parts.join("\u0000")).digest("hex");
}

/**
 * Cached {@link diagnoseTeam}. A hit returns the last report for the same Team
 * rows; `refresh: true` forces a full filesystem/Git run. Callers that need a
 * guaranteed-current report (CLI compatibility checks) call `diagnoseTeam`
 * directly.
 */
export async function diagnoseTeamCached(options: CachedDoctorOptions = {}): Promise<DoctorReport> {
	let teamRoot = options.teamRoot ? canonicalPath(options.teamRoot) : null;
	if (!teamRoot) teamRoot = (await resolveTeamLocation(options.cwd ?? getProjectDir()))?.teamRoot ?? null;
	if (!teamRoot) return diagnoseTeam(options);

	const dbPath = options.dbPath ?? resolveTeamDbPath();
	const key = `${path.resolve(dbPath)}\u0000${teamRoot}`;
	const fingerprint = doctorFingerprint(teamRoot, dbPath);
	const cached = doctorCache.get(key);
	const maxAgeMs = options.maxAgeMs ?? DOCTOR_CACHE_TTL_MS;
	if (!options.refresh && cached && cached.fingerprint === fingerprint && Date.now() - cached.checkedAt <= maxAgeMs) {
		return { ...cached.report, cached: true, checkedAt: cached.checkedAt, fingerprint };
	}

	const report = await diagnoseTeam({ ...options, teamRoot });
	const checkedAt = Date.now();
	if (doctorCache.size >= DOCTOR_CACHE_MAX && !doctorCache.has(key)) {
		const oldest = doctorCache.keys().next().value;
		if (oldest !== undefined) doctorCache.delete(oldest);
	}
	doctorCache.set(key, { fingerprint, checkedAt, report });
	return { ...report, cached: false, checkedAt, fingerprint };
}
