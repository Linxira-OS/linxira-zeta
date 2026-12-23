/**
 * Team workspace adapter (ADR-0128 §3): Git projects keep their worktree
 * layout; `dir`/`docs` projects get a copy-on-write copy under
 * `<team>/worktrees/<project>/<role>/<home|task>` (or edit `root` in place when
 * `inPlace: true`). Also owns post-turn shell change auditing: changed paths
 * outside the role scope are reported and reverted.
 */
import * as fsp from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { type TeamCatalogMarker, type TeamProject, type TeamProjectKind, type TeamRole } from "./catalog";
import { TeamError } from "./errors";
import { canonicalPath, samePath } from "./paths";
import { isPathAllowedByTeamScope, type TeamWorkerScope } from "./scope";

export interface TeamWorkspaceInfo {
	readonly projectId: string;
	readonly projectKind: TeamProjectKind;
	readonly projectRoot: string;
	readonly workspaceRoot: string;
	readonly inPlace: boolean;
	readonly created: boolean;
}

export interface PrepareTeamWorkspaceInput {
	readonly teamRoot: string;
	readonly catalog: Pick<TeamCatalogMarker, "teamId" | "projects">;
	readonly role: Pick<TeamRole, "id">;
	readonly projectId: string;
	/** Worker entry directory; defaults to `home`. */
	readonly entry?: string;
}

async function existsDirectory(target: string): Promise<boolean> {
	try {
		return (await fsp.stat(target)).isDirectory();
	} catch {
		return false;
	}
}

/**
 * Copy one file, preferring a reflink (copy-on-write) where the filesystem
 * supports it and falling back to a full copy. A hardlink is deliberately not
 * used: an in-place write by a shell tool would mutate the project source
 * through the shared inode.
 */
async function copyFileCow(from: string, to: string): Promise<void> {
	try {
		await fsp.copyFile(from, to, fsConstants.COPYFILE_FICLONE);
	} catch {
		// Filesystem without reflink support; take the full copy.
		await fsp.copyFile(from, to);
	}
}

async function copyTree(source: string, destination: string): Promise<void> {
	await fsp.mkdir(destination, { recursive: true });
	const entries = await fsp.readdir(source, { withFileTypes: true });
	for (const entry of entries) {
		if (entry.name === ".git") continue;
		const from = path.join(source, entry.name);
		const to = path.join(destination, entry.name);
		if (entry.isDirectory()) {
			await copyTree(from, to);
		} else if (entry.isSymbolicLink()) {
			const link = await fsp.readlink(from);
			await fsp.symlink(link, to).catch(async () => {
				// Fall back to a copy on platforms without symlink privilege.
				const target = await fsp.stat(from).catch(() => undefined);
				if (target?.isDirectory()) await copyTree(from, to);
				else if (target) await copyFileCow(from, to);
			});
		} else if (entry.isFile()) {
			await copyFileCow(from, to);
		}
	}
}

export interface TeamGitSpawnResult {
	stdout: ReadableStream<Uint8Array> | null;
	stderr: ReadableStream<Uint8Array> | null;
	exited: Promise<number>;
}

export type TeamGitSpawner = (
	cmd: string[],
	options: { cwd?: string; stdout: "pipe"; stderr: "pipe"; windowsHide: true },
) => TeamGitSpawnResult;

/**
 * Run `git` hidden so a Windows host with no console (ACP/editor, background
 * service) never gets a console window from a team worktree command.
 */
export async function runTeamGit(
	args: string[],
	cwd?: string,
	spawn?: TeamGitSpawner,
): Promise<{ code: number; stdout: string; stderr: string }> {
	const options = { cwd, stdout: "pipe" as const, stderr: "pipe" as const, windowsHide: true as const };
	const child = spawn ? spawn(["git", ...args], options) : Bun.spawn(["git", ...args], options);
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { code, stdout, stderr };
}

/**
 * Prepare a worker workspace for a catalog project. Git projects require an
 * existing worktree (or a clean base repository from which one is created);
 * `dir`/`docs` projects are copied on first use (unless `inPlace`).
 */
export async function prepareTeamWorkerWorkspace(input: PrepareTeamWorkspaceInput): Promise<TeamWorkspaceInfo> {
	const project = input.catalog.projects.find(entry => entry.id === input.projectId);
	if (!project) throw new TeamError(`Unknown Team project "${input.projectId}".`);
	const projectRoot = path.resolve(input.teamRoot, project.root);
	const entry = input.entry?.trim() || "home";
	if (project.kind === "git") {
		const workspaceRoot = path.join(input.teamRoot, "worktrees", project.id, input.role.id, entry);
		if (await existsDirectory(workspaceRoot)) {
			return {
				projectId: project.id,
				projectKind: project.kind,
				projectRoot,
				workspaceRoot: canonicalPath(workspaceRoot),
				inPlace: false,
				created: false,
			};
		}
		if (!(await existsDirectory(projectRoot))) {
			throw new TeamError(`Git project "${project.id}" root does not exist: ${projectRoot}`);
		}
		const branch = `team/${input.catalog.teamId}/${input.role.id}/${entry}`;
		await fsp.mkdir(path.dirname(workspaceRoot), { recursive: true });
		const added = await runTeamGit(["-C", projectRoot, "worktree", "add", "-b", branch, workspaceRoot, "HEAD"]).catch(
			error => ({ code: 1, stdout: "", stderr: String(error) }),
		);
		if (added.code !== 0 || !(await existsDirectory(workspaceRoot))) {
			await fsp.rm(workspaceRoot, { recursive: true, force: true }).catch(() => {});
			const retry = await runTeamGit(["-C", projectRoot, "worktree", "add", workspaceRoot, "HEAD"]).catch(error => ({
				code: 1,
				stdout: "",
				stderr: String(error),
			}));
			if (retry.code !== 0 || !(await existsDirectory(workspaceRoot))) {
				throw new TeamError(
					`Git project "${project.id}" has no worktree at ${workspaceRoot}; ` +
						`create one or pass an explicit worker cwd. (${(added.stderr || retry.stderr).trim() || "git worktree add failed"})`,
				);
			}
		}
		return {
			projectId: project.id,
			projectKind: project.kind,
			projectRoot,
			workspaceRoot: canonicalPath(workspaceRoot),
			inPlace: false,
			created: true,
		};
	}
	if (project.inPlace === true) {
		await fsp.mkdir(projectRoot, { recursive: true });
		return {
			projectId: project.id,
			projectKind: project.kind,
			projectRoot,
			workspaceRoot: canonicalPath(projectRoot),
			inPlace: true,
			created: false,
		};
	}
	const workspaceRoot = path.join(input.teamRoot, "worktrees", project.id, input.role.id, entry);
	if (await existsDirectory(workspaceRoot)) {
		return {
			projectId: project.id,
			projectKind: project.kind,
			projectRoot,
			workspaceRoot: canonicalPath(workspaceRoot),
			inPlace: false,
			created: false,
		};
	}
	if (!(await existsDirectory(projectRoot))) {
		throw new TeamError(`${project.kind} project "${project.id}" root does not exist: ${projectRoot}`);
	}
	await copyTree(projectRoot, workspaceRoot);
	return {
		projectId: project.id,
		projectKind: project.kind,
		projectRoot,
		workspaceRoot: canonicalPath(workspaceRoot),
		inPlace: false,
		created: true,
	};
}

// ---------------------------------------------------------------------------
// Post-turn out-of-scope change audit
// ---------------------------------------------------------------------------

export interface GitStatusEntry {
	readonly path: string;
	readonly status: string;
	/** Original path for a rename/copy entry. */
	readonly from?: string;
}

/** Parse `git status --porcelain=v1 -z`. */
export function parsePorcelainStatusZ(text: string): GitStatusEntry[] {
	const parts = text.split("\0");
	const entries: GitStatusEntry[] = [];
	for (let index = 0; index < parts.length; index++) {
		const part = parts[index]!;
		if (part.length < 4) continue;
		const status = part.slice(0, 2);
		const filePath = part.slice(3);
		if (!filePath) continue;
		let from: string | undefined;
		if (status.includes("R") || status.includes("C")) {
			const next = parts[index + 1];
			if (next !== undefined) {
				from = next;
				index++;
			}
		}
		entries.push({ path: filePath.replace(/\\/g, "/"), status, ...(from ? { from: from.replace(/\\/g, "/") } : {}) });
	}
	return entries;
}

export interface WorkspaceFileStamp {
	readonly size: number;
	readonly mtimeMs: number;
	readonly ctimeMs: number;
}

export interface GitWorkspaceSnapshot {
	readonly kind: "git";
	readonly statuses: ReadonlyMap<string, GitStatusEntry>;
	/** HEAD commit before/after the turn; a changed HEAD exposes committed changes hidden from status. */
	readonly head?: string;
	/** Content hash per dirty/untracked path; a pre-dirty file modified again changes bytes, not status. */
	readonly hashes: ReadonlyMap<string, string>;
	/** Pre-turn bytes of dirty/untracked files, to revert only the turn's delta. */
	readonly preTurnFiles: ReadonlyMap<string, Buffer>;
}

export type TeamWorkspaceSnapshot =
	| GitWorkspaceSnapshot
	| { readonly kind: "files"; readonly files: ReadonlyMap<string, string> };

async function walkFileStamps(root: string, prefix = ""): Promise<Map<string, string>> {
	const map = new Map<string, string>();
	const entries = await fsp.readdir(path.join(root, prefix), { withFileTypes: true }).catch(() => []);
	for (const entry of entries) {
		if (entry.name === ".git") continue;
		const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
		const absolute = path.join(root, rel);
		if (entry.isDirectory()) {
			for (const [key, value] of await walkFileStamps(root, rel)) map.set(key, value);
		} else if (entry.isFile()) {
			const stat = await fsp.stat(absolute).catch(() => undefined);
			if (stat) map.set(rel, `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`);
		}
	}
	return map;
}

async function gitStatusMap(workspaceRoot: string): Promise<Map<string, GitStatusEntry> | undefined> {
	const result = await runTeamGit(["-C", workspaceRoot, "status", "--porcelain=v1", "-z", "-uall"]).catch(
		() => undefined,
	);
	if (!result || result.code !== 0) return undefined;
	const map = new Map<string, GitStatusEntry>();
	for (const entry of parsePorcelainStatusZ(result.stdout)) {
		map.set(entry.path, entry);
		if (entry.from) map.set(entry.from, entry);
	}
	return map;
}

async function gitHead(workspaceRoot: string): Promise<string | undefined> {
	const result = await runTeamGit(["-C", workspaceRoot, "rev-parse", "--verify", "HEAD"]).catch(() => undefined);
	if (!result || result.code !== 0) return undefined;
	const head = result.stdout.trim();
	return head || undefined;
}

async function gitDiffNames(workspaceRoot: string, args: readonly string[]): Promise<string[]> {
	const result = await runTeamGit(["-C", workspaceRoot, "diff", "--name-only", "-z", ...args]).catch(() => undefined);
	if (!result || result.code !== 0) return [];
	return result.stdout
		.split("\0")
		.map(entry => entry.replace(/\\/g, "/"))
		.filter(Boolean);
}

function contentDigest(buffer: Buffer): string {
	return `sha256:${createHash("sha256").update(buffer).digest("hex")}`;
}

async function readFileBytes(absolute: string): Promise<Buffer | undefined> {
	try {
		const stat = await fsp.stat(absolute);
		if (!stat.isFile()) return undefined;
		return await fsp.readFile(absolute);
	} catch {
		return undefined;
	}
}

/** Capture the workspace's dirty/new paths before or after a worker turn. */
export async function captureTeamWorkspaceSnapshot(scope: TeamWorkerScope): Promise<TeamWorkspaceSnapshot> {
	if (scope.projectKind === "git") {
		const statuses = await gitStatusMap(scope.workspaceRoot);
		if (statuses) {
			const head = await gitHead(scope.workspaceRoot);
			const hashes = new Map<string, string>();
			const preTurnFiles = new Map<string, Buffer>();
			for (const relPath of statuses.keys()) {
				const absolute = path.join(scope.workspaceRoot, relPath);
				const bytes = await readFileBytes(absolute);
				hashes.set(relPath, bytes ? contentDigest(bytes) : "absent");
				if (bytes) preTurnFiles.set(relPath, bytes);
			}
			return {
				kind: "git",
				statuses,
				...(head ? { head } : {}),
				hashes,
				preTurnFiles,
			};
		}
	}
	return { kind: "files", files: await walkFileStamps(scope.workspaceRoot) };
}

export interface TeamTurnViolationReport {
	readonly changed: string[];
	readonly violations: string[];
	readonly reverted: string[];
	readonly unreverted: string[];
}

function gitStatusChangedPaths(before: GitWorkspaceSnapshot, after: GitWorkspaceSnapshot): string[] {
	const changed = new Set<string>();
	for (const [filePath, entry] of after.statuses) {
		const previous = before.statuses.get(filePath);
		const hashChanged = (before.hashes.get(filePath) ?? "absent") !== (after.hashes.get(filePath) ?? "absent");
		if (!previous || previous.status !== entry.status || hashChanged) changed.add(filePath);
	}
	for (const filePath of before.statuses.keys()) {
		if (!after.statuses.has(filePath)) changed.add(filePath);
	}
	return [...changed];
}

function fileChangedPaths(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] {
	const changed = new Set<string>();
	for (const [filePath, stamp] of after) {
		if (before.get(filePath) !== stamp) changed.add(filePath);
	}
	for (const filePath of before.keys()) {
		if (!after.has(filePath)) changed.add(filePath);
	}
	return [...changed].sort();
}

async function gitPathExistsAt(workspaceRoot: string, rev: string, relPath: string): Promise<boolean> {
	const result = await runTeamGit(["-C", workspaceRoot, "cat-file", "-e", `${rev}:${relPath}`]).catch(() => undefined);
	return result?.code === 0;
}

async function revertGitPath(
	scope: TeamWorkerScope,
	relPath: string,
	before: GitWorkspaceSnapshot,
	status: string | undefined,
	committed: ReadonlySet<string>,
): Promise<boolean> {
	const absolute = path.join(scope.workspaceRoot, relPath);
	const beforeEntry = before.statuses.get(relPath);
	const beforeBytes = before.preTurnFiles.get(relPath);
	const sourceRev = before.head ?? "HEAD";
	if (beforeBytes) {
		// A pre-turn dirty/untracked file keeps its pre-turn bytes; only the
		// worker's delta is rolled back.
		await fsp.mkdir(path.dirname(absolute), { recursive: true });
		await fsp.writeFile(absolute, beforeBytes);
		if (beforeEntry?.status.includes("?")) {
			await runTeamGit(["-C", scope.workspaceRoot, "rm", "--cached", "--ignore-unmatch", "-q", "--", relPath]);
			return true;
		}
		const wasStaged = beforeEntry !== undefined && beforeEntry.status[0] !== " ";
		if (!wasStaged) {
			await runTeamGit(["-C", scope.workspaceRoot, "reset", "-q", "--", relPath]);
		} else if (committed.has(relPath) || status === undefined) {
			await runTeamGit(["-C", scope.workspaceRoot, "restore", `--source=${sourceRev}`, "--staged", "--", relPath]);
		}
		return true;
	}
	if (status?.includes("?")) {
		await fsp.rm(absolute, { recursive: true, force: true });
		return true;
	}
	const existed = before.head ? await gitPathExistsAt(scope.workspaceRoot, before.head, relPath) : true;
	if (!existed) {
		await runTeamGit(["-C", scope.workspaceRoot, "rm", "--cached", "--ignore-unmatch", "-q", "--", relPath]);
		await fsp.rm(absolute, { recursive: true, force: true });
		return true;
	}
	const restored = await runTeamGit([
		"-C",
		scope.workspaceRoot,
		"restore",
		`--source=${sourceRev}`,
		"--staged",
		"--worktree",
		"--",
		relPath,
	]);
	if (restored.code === 0) return true;
	const fallback = await runTeamGit(["-C", scope.workspaceRoot, "checkout", sourceRev, "--", relPath]);
	if (fallback.code === 0) return true;
	await fsp.rm(absolute, { recursive: true, force: true }).catch(() => {});
	return false;
}

async function revertCopiedPath(scope: TeamWorkerScope, relPath: string): Promise<boolean> {
	const target = path.join(scope.workspaceRoot, relPath);
	const source = path.join(scope.projectRoot, relPath);
	// A worker bound to the project root itself (explicit cwd, non-`inPlace`
	// project) has no isolated copy: deleting the target would delete the only
	// copy, so never roll back and let the caller report it as unreverted.
	if (samePath(source, target)) return false;
	let sourceStat;
	try {
		sourceStat = await fsp.stat(source);
	} catch {
		sourceStat = undefined;
	}
	if (sourceStat?.isDirectory()) {
		await fsp.rm(target, { recursive: true, force: true });
		await copyTree(source, target);
		return true;
	}
	if (sourceStat?.isFile()) {
		await fsp.mkdir(path.dirname(target), { recursive: true });
		await fsp.copyFile(source, target);
		return true;
	}
	await fsp.rm(target, { recursive: true, force: true });
	return true;
}

/**
 * Compare the workspace with its pre-turn snapshot, report out-of-scope paths
 * and revert them when the workspace is isolated (copy/worktree). `inPlace`
 * workspaces report violations without destructive rollback.
 */
export async function auditAndRevertTeamTurn(
	scope: TeamWorkerScope,
	before: TeamWorkspaceSnapshot,
): Promise<TeamTurnViolationReport> {
	const after = await captureTeamWorkspaceSnapshot(scope);
	let changed: string[];
	let gitBefore: GitWorkspaceSnapshot | undefined;
	let gitStatuses: ReadonlyMap<string, GitStatusEntry> | undefined;
	const committed = new Set<string>();
	if (before.kind === "git" && after.kind === "git") {
		const statusChanged = gitStatusChangedPaths(before, after);
		const headChanged = before.head !== undefined && after.head !== undefined && before.head !== after.head;
		if (headChanged && before.head && after.head) {
			for (const relPath of await gitDiffNames(scope.workspaceRoot, [before.head, after.head]))
				committed.add(relPath);
			// A changed HEAD can hide clean paths; compare the working tree to the pre-turn commit too.
			const worktreeVsBefore = await gitDiffNames(scope.workspaceRoot, [before.head]);
			for (const relPath of committed) statusChanged.push(relPath);
			for (const relPath of worktreeVsBefore) statusChanged.push(relPath);
		}
		changed = [...new Set(statusChanged)].sort();
		gitBefore = before;
		gitStatuses = after.statuses;
	} else if (before.kind === "files" && after.kind === "files") {
		changed = fileChangedPaths(before.files, after.files);
	} else {
		changed = after.kind === "git" ? [...after.statuses.keys()].sort() : [...after.files.keys()].sort();
		if (after.kind === "git") gitStatuses = after.statuses;
	}
	const violations = changed.filter(
		relPath => !isPathAllowedByTeamScope(scope, path.join(scope.workspaceRoot, relPath)),
	);
	const reverted: string[] = [];
	const unreverted: string[] = [];
	if (scope.inPlace || violations.length === 0) {
		unreverted.push(...violations);
	} else {
		if (gitBefore?.head && violations.some(relPath => committed.has(relPath))) {
			// Undo an out-of-scope commit into the worktree before reverting those paths.
			await runTeamGit(["-C", scope.workspaceRoot, "reset", "--soft", gitBefore.head]).catch(() => undefined);
		}
		for (const relPath of violations) {
			let ok = false;
			try {
				if (scope.projectKind === "git" && gitBefore && gitStatuses) {
					ok = await revertGitPath(scope, relPath, gitBefore, gitStatuses.get(relPath)?.status, committed);
				} else {
					ok = await revertCopiedPath(scope, relPath);
				}
			} catch {
				ok = false;
			}
			if (ok) reverted.push(relPath);
			else unreverted.push(relPath);
		}
	}
	return { changed, violations, reverted, unreverted };
}

/** One-line turn-result notice for a post-turn audit report. */
export function formatTeamViolationNotice(report: TeamTurnViolationReport): string {
	if (report.violations.length === 0) return "";
	const reverted = report.reverted.length > 0 ? ` Reverted: ${report.reverted.join(", ")}.` : "";
	const unreverted =
		report.unreverted.length > 0 ? ` Needs review before integration: ${report.unreverted.join(", ")}.` : "";
	return `Lease violation: out-of-scope changes ${report.violations.join(", ")}.${reverted}${unreverted}`;
}
