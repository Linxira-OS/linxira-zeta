/**
 * Lightweight Git checkout catalog for the `/git` resolver.
 *
 * One repository is the common case and stays exactly as before: a cwd inside
 * a checkout opens that checkout. Outside a checkout the catalog discovers
 * the candidates the Git TUI can review:
 *
 * - a Team workspace's database rows: base repositories and their linked
 *   worktrees, plus direct child checkouts that were not registered as bases;
 * - direct child repositories of an ordinary workspace (`listDirectChildRepos`);
 * - one bounded level below those when a workspace groups checkouts in folders
 *   (`projects/api`), never an arbitrary recursive walk.
 *
 * Discovery is cheap: it reads the Team database and filesystem markers only,
 * never Git history. Row summaries (status counts, HEAD, latest subject) load
 * on demand through {@link GitCatalogCache}; the recent-commit list is paged
 * by {@link loadGitCommitPage}.
 */

import * as fs from "node:fs";
import * as fsPromises from "node:fs/promises";
import * as path from "node:path";

import type { VcsGitRepo } from "@linxiraos/pi-natives";
import * as vcs from "@linxiraos/pi-natives/vcs";

import { listDirectChildRepos } from "../utils/active-repo-context";
import {
	type EngineerRecord,
	type PmRecord,
	type RepoRecord,
	resolveTeamDbPath,
	TeamDb,
	type WorktreeRecord,
} from "./db";
import { resolveTeamLocationSync, samePath, type TeamLocation } from "./paths";

/** Hard cap on candidates one `/git` open may carry into the picker. */
export const GIT_CATALOG_MAX_TARGETS = 200;
/** Default row cap for the active Team workspace's repository pane. */
export const TEAM_GIT_CATALOG_MAX_ROWS = 40;
/** Direct child folders inspected per level by the bounded nested-workspace fallback. */
export const GIT_CATALOG_MAX_NESTED_SCAN = 32;
/** Default lifetime of a row summary, so stale counts refresh on a reopen. */
export const GIT_CATALOG_CACHE_TTL_MS = 5_000;
/** Git processes run together while enriching the picker rows. */
export const GIT_CATALOG_SUMMARY_CONCURRENCY = 6;

/** Where a candidate comes from and whether the Git TUI may write to it. */
export type GitTargetKind = "base" | "worktree" | "checkout";

/** One checkout the Git TUI can open. */
export interface GitTarget {
	/** Absolute checkout root. */
	readonly path: string;
	/** Stable display name: the repository name, or `repo/pm/engineer/home` for a worktree. */
	readonly name: string;
	readonly kind: GitTargetKind;
	/** Base repositories are review-only; worktrees and ordinary checkouts are actionable. */
	readonly readOnly: boolean;
	/** A direct child whose `.git` file points into a `modules/` git dir. */
	readonly submodule?: boolean;
	readonly teamId?: string;
	readonly repoName?: string;
	readonly pmId?: string;
	readonly engineerId?: string;
	readonly worktreeKind?: "home" | "task";
	/** Database branch, before the live checkout is read. */
	readonly branchHint?: string | null;
	/** Extra picker context (remote URL, task name); never required for selection. */
	readonly detail?: string;
}

/** Fast checkout state read for the picker; independent of the target's Team metadata. */
export interface GitTargetSummary {
	readonly branch: string | null;
	readonly staged: number;
	readonly unstaged: number;
	readonly untracked: number;
	/** Divergence needs an upstream graph walk; the lightweight catalog leaves both null. */
	readonly ahead: number | null;
	readonly behind: number | null;
	readonly headSha: string | null;
	readonly headShortSha: string | null;
	readonly headSubject: string | null;
	readonly error: string | null;
}

/** Rows the picker shows once a candidate's checkout has been read. */
export interface GitTargetRow extends GitTarget, GitTargetSummary {}

/** What the resolver found and why. */
export interface GitTargetDiscovery {
	readonly cwd: string;
	/** `repository`: cwd is inside a checkout; `team`: Team database/layout; `child-repos`: filesystem discovery; `none`. */
	readonly source: "repository" | "team" | "child-repos" | "none";
	readonly team: TeamLocation | null;
	readonly targets: readonly GitTarget[];
	/** True when more candidates existed than {@link GIT_CATALOG_MAX_TARGETS}. */
	readonly truncated: boolean;
}

/** One recent commit as a one-line log gives it; full details stay in the TUI. */
export interface GitCommitSummary {
	readonly shortSha: string;
	readonly subject: string;
}

/** One lazily loaded page of recent commits. */
export interface GitCommitPage {
	readonly commits: readonly GitCommitSummary[];
	readonly hasMore: boolean;
}

export interface GitTargetDiscoveryOptions {
	readonly cwd?: string;
	/** Team database override for tests and embedded hosts; defaults to `resolveTeamDbPath()`. */
	readonly teamDbPath?: string;
	readonly maxTargets?: number;
}

export interface GitCatalogCacheOptions {
	readonly ttlMs?: number;
	readonly now?: () => number;
}

/** Team-only discovery: no child/nested filesystem fallback, only Team DB rows. */
export interface TeamGitTargetDiscoveryOptions {
	readonly cwd?: string;
	readonly teamDbPath?: string;
	readonly maxTargets?: number;
}

/** A bounded Team repository read for workspace panes; rows carry their summaries. */
export interface TeamGitCatalogOptions {
	readonly cwd?: string;
	readonly teamDbPath?: string;
	/** Row cap; clamped to {@link GIT_CATALOG_MAX_TARGETS}. */
	readonly maxTargets?: number;
	readonly cache?: GitCatalogCache;
	readonly signal?: AbortSignal;
}

export interface TeamGitCatalog {
	readonly team: TeamLocation | null;
	readonly rows: readonly GitTargetRow[];
	readonly truncated: boolean;
}

interface CachedSummary {
	readonly at: number;
	readonly value: GitTargetSummary;
}

interface CachedCommits {
	readonly at: number;
	readonly commits: readonly GitCommitSummary[];
	readonly complete: boolean;
}

function cacheKey(checkoutPath: string): string {
	const resolved = path.resolve(checkoutPath);
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/** Summary/commit cache keyed by canonical checkout path, with a short TTL. */
export class GitCatalogCache {
	readonly ttlMs: number;
	readonly #now: () => number;
	readonly #summaries = new Map<string, CachedSummary>();
	readonly #commits = new Map<string, CachedCommits>();

	constructor(options: GitCatalogCacheOptions = {}) {
		this.ttlMs = Math.max(0, options.ttlMs ?? GIT_CATALOG_CACHE_TTL_MS);
		this.#now = options.now ?? Date.now;
	}

	getSummary(checkoutPath: string): GitTargetSummary | undefined {
		const key = cacheKey(checkoutPath);
		const entry = this.#summaries.get(key);
		if (!entry) return undefined;
		if (this.#now() - entry.at >= this.ttlMs) {
			this.#summaries.delete(key);
			return undefined;
		}
		return entry.value;
	}

	setSummary(checkoutPath: string, value: GitTargetSummary): void {
		this.#summaries.set(cacheKey(checkoutPath), { at: this.#now(), value });
	}

	getCommits(checkoutPath: string): CachedCommits | undefined {
		const key = cacheKey(checkoutPath);
		const entry = this.#commits.get(key);
		if (!entry) return undefined;
		if (this.#now() - entry.at >= this.ttlMs) {
			this.#commits.delete(key);
			return undefined;
		}
		return entry;
	}

	setCommits(checkoutPath: string, commits: readonly GitCommitSummary[], complete: boolean): void {
		this.#commits.set(cacheKey(checkoutPath), { at: this.#now(), commits, complete });
	}

	clear(): void {
		this.#summaries.clear();
		this.#commits.clear();
	}
}

/** Shared cache for interactive `/git` and the standalone command. */
export const gitCatalogCache = new GitCatalogCache();

function safeTeamLocation(startDir: string): TeamLocation | null {
	try {
		return resolveTeamLocationSync(startDir);
	} catch {
		// A malformed marker is a `team doctor` problem; /git still resolves what it can.
		return null;
	}
}

function findGitRepo(startDir: string): { root: string; repo: VcsGitRepo } | null {
	try {
		const repo = vcs.git(startDir);
		if (!repo) return null;
		return { root: path.resolve(repo.info().repoRoot), repo };
	} catch {
		return null;
	}
}

/** Whether `dir` itself is the root of a Git checkout (including a linked worktree). */
function isGitCheckoutRoot(dir: string): boolean {
	try {
		const info = vcs.gitInfo(dir);
		return info !== null && samePath(info.repoRoot, dir);
	} catch {
		return false;
	}
}

function isSubmoduleCheckout(checkoutPath: string): boolean {
	try {
		const gitEntry = path.join(checkoutPath, ".git");
		if (!fs.statSync(gitEntry).isFile()) return false;
		const text = fs.readFileSync(gitEntry, "utf8");
		const pointer = /^gitdir:\s*(.+)$/im.exec(text);
		if (!pointer) return false;
		const gitDir = path.resolve(checkoutPath, pointer[1]!.trim());
		return /(^|[\\/])modules([\\/]|$)/i.test(gitDir);
	} catch {
		return false;
	}
}

function checkoutTarget(checkoutPath: string, name = path.basename(checkoutPath)): GitTarget {
	const resolved = path.resolve(checkoutPath);
	return {
		path: resolved,
		name,
		kind: "checkout",
		readOnly: false,
		...(isSubmoduleCheckout(resolved) ? { submodule: true } : {}),
	};
}

function baseTarget(repo: RepoRecord, team: TeamLocation): GitTarget {
	return {
		path: path.resolve(repo.basePath),
		name: repo.name,
		kind: "base",
		readOnly: true,
		teamId: team.teamId,
		repoName: repo.name,
		branchHint: repo.defaultBranch || null,
		...(repo.remoteUrl ? { detail: repo.remoteUrl } : {}),
	};
}

function worktreeTarget(worktree: WorktreeRecord, index: TeamCheckoutIndex, team: TeamLocation): GitTarget {
	const repoName = index.bases.find(repo => repo.id === worktree.repoId)?.name ?? worktree.repoId.split(":").pop()!;
	const pmName = index.pms.find(pm => pm.id === worktree.pmId)?.name ?? worktree.pmId.split(":").pop()!;
	const engineerName =
		index.engineers.find(engineer => engineer.id === worktree.engineerId)?.name ??
		worktree.engineerId.split(":").pop()!;
	const leaf = worktree.kind === "home" ? "home" : worktree.name;
	return {
		path: path.resolve(worktree.path),
		name: `${repoName}/${pmName}/${engineerName}/${leaf}`,
		kind: "worktree",
		readOnly: false,
		teamId: team.teamId,
		repoName,
		pmId: worktree.pmId,
		engineerId: worktree.engineerId,
		worktreeKind: worktree.kind,
		branchHint: worktree.branch || null,
		detail: worktree.kind === "task" ? worktree.name : undefined,
	};
}

interface TeamCheckoutIndex {
	readonly team: TeamLocation;
	readonly bases: readonly RepoRecord[];
	readonly worktrees: readonly WorktreeRecord[];
	readonly pms: readonly PmRecord[];
	readonly engineers: readonly EngineerRecord[];
}

async function readTeamCheckoutIndex(
	location: TeamLocation,
	dbPath: string | undefined,
): Promise<TeamCheckoutIndex | null> {
	const file = dbPath ? path.resolve(dbPath) : resolveTeamDbPath();
	// Never create a database as a side effect of opening /git.
	if (!fs.existsSync(file)) return null;
	let db: TeamDb;
	try {
		db = new TeamDb(file);
	} catch {
		return null;
	}
	try {
		const team =
			db.getTeam(location.teamId) ??
			db.getTeamByRoot(location.teamRoot) ??
			db.listTeams().find(candidate => samePath(candidate.rootPath, location.teamRoot));
		if (!team) return null;
		return {
			team: location,
			bases: db.listRepos(team.id),
			worktrees: db.listWorktrees(team.id),
			pms: db.listPms(team.id),
			engineers: db.listEngineers(team.id),
		};
	} catch {
		return null;
	} finally {
		db.close();
	}
}

function teamTargets(index: TeamCheckoutIndex): GitTarget[] {
	const targets: GitTarget[] = [];
	for (const repo of index.bases) {
		if (isGitCheckoutRoot(repo.basePath)) targets.push(baseTarget(repo, index.team));
	}
	for (const worktree of index.worktrees) {
		if (!isGitCheckoutRoot(worktree.path)) continue;
		targets.push(worktreeTarget(worktree, index, index.team));
	}
	return targets;
}

/** Classify a checkout selected from inside a Team root as its base/worktree row. */
async function classifyCheckout(
	root: string,
	location: TeamLocation | null,
	options: GitTargetDiscoveryOptions,
): Promise<GitTarget> {
	if (location) {
		const index = await readTeamCheckoutIndex(location, options.teamDbPath);
		if (index) {
			const base = index.bases.find(repo => samePath(repo.basePath, root));
			if (base) return baseTarget(base, location);
			const worktree = index.worktrees.find(candidate => samePath(candidate.path, root));
			if (worktree) return worktreeTarget(worktree, index, location);
		}
	}
	return checkoutTarget(root);
}

async function childTargets(cwd: string): Promise<GitTarget[]> {
	let children: string[];
	try {
		children = await listDirectChildRepos(cwd);
	} catch {
		return [];
	}
	const targets: GitTarget[] = [];
	for (const child of children) {
		if (!isGitCheckoutRoot(child)) continue;
		targets.push(checkoutTarget(child));
	}
	return targets;
}

const NEVER_RECURSE: Record<string, true> = {
	node_modules: true,
	target: true,
	dist: true,
	build: true,
	out: true,
	coverage: true,
	vendor: true,
	".git": true,
	".cache": true,
};

async function readDirectories(dir: string): Promise<fs.Dirent[]> {
	try {
		const entries = await fsPromises.readdir(dir, { withFileTypes: true });
		entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
		return entries;
	} catch {
		return [];
	}
}

/**
 * One bounded look below the workspace: grouped checkouts (`projects/api`,
 * `services/worker`) become rows, while folder levels below that stay
 * undiscovered. The caps keep `/git` cheap at a home directory or a large
 * monorepo-style workspace.
 */
async function nestedTargets(cwd: string): Promise<GitTarget[]> {
	const targets: GitTarget[] = [];
	let scanned = 0;
	for (const entry of await readDirectories(cwd)) {
		if (scanned >= GIT_CATALOG_MAX_NESTED_SCAN) break;
		if (!entry.isDirectory() || entry.name.startsWith(".") || NEVER_RECURSE[entry.name] === true) continue;
		scanned++;
		const group = path.join(cwd, entry.name);
		let childrenScanned = 0;
		for (const child of await readDirectories(group)) {
			if (childrenScanned >= GIT_CATALOG_MAX_NESTED_SCAN) break;
			if (!child.isDirectory() || child.name.startsWith(".") || NEVER_RECURSE[child.name] === true) continue;
			childrenScanned++;
			const candidate = path.join(group, child.name);
			if (isGitCheckoutRoot(candidate)) targets.push(checkoutTarget(candidate, `${entry.name}/${child.name}`));
		}
	}
	return targets;
}

function dedupeTargets(targets: readonly GitTarget[]): GitTarget[] {
	const seen = new Set<string>();
	const unique: GitTarget[] = [];
	for (const target of targets) {
		const key = cacheKey(target.path);
		if (seen.has(key)) continue;
		seen.add(key);
		unique.push(target);
	}
	return unique;
}

const KIND_ORDER: Record<GitTargetKind, number> = { base: 0, worktree: 1, checkout: 2 };

function finishDiscovery(
	cwd: string,
	source: GitTargetDiscovery["source"],
	team: TeamLocation | null,
	targets: readonly GitTarget[],
	maxTargets: number,
): GitTargetDiscovery {
	const sorted = dedupeTargets(targets).sort(
		(left, right) =>
			KIND_ORDER[left.kind] - KIND_ORDER[right.kind] ||
			left.name.localeCompare(right.name) ||
			left.path.localeCompare(right.path),
	);
	const cap = Math.max(1, maxTargets);
	return {
		cwd,
		source,
		team,
		targets: sorted.slice(0, cap),
		truncated: sorted.length > cap,
	};
}

/**
 * Find the Git checkouts available from `cwd`, without reading Git status or
 * history. A cwd inside a checkout is always that checkout (classified from
 * the Team database when it is a Team base or worktree).
 */
export async function resolveGitTargets(options: GitTargetDiscoveryOptions = {}): Promise<GitTargetDiscovery> {
	const cwd = path.resolve(options.cwd ?? process.cwd());
	const maxTargets = options.maxTargets ?? GIT_CATALOG_MAX_TARGETS;
	const location = safeTeamLocation(cwd);
	const repo = findGitRepo(cwd);
	if (repo) {
		const target = await classifyCheckout(repo.root, location, options);
		return finishDiscovery(cwd, "repository", location, [target], maxTargets);
	}

	if (location) {
		const index = await readTeamCheckoutIndex(location, options.teamDbPath);
		const targets: GitTarget[] = index ? teamTargets(index) : [];
		targets.push(...(await childTargets(cwd)));
		if (targets.length === 0) targets.push(...(await nestedTargets(cwd)));
		return finishDiscovery(cwd, "team", location, targets, maxTargets);
	}

	const children = await childTargets(cwd);
	if (children.length > 0) return finishDiscovery(cwd, "child-repos", null, children, maxTargets);
	const nested = await nestedTargets(cwd);
	return finishDiscovery(cwd, nested.length > 0 ? "child-repos" : "none", null, nested, maxTargets);
}

/**
 * Team-only discovery for a workspace pane: resolve the Team marker from
 * `cwd` and read its base repositories and linked worktrees from the Team
 * database. It deliberately skips the child/nested filesystem fallback, and
 * it still lists the whole Team when `cwd` itself is a base or worktree.
 */
export async function resolveTeamGitTargets(options: TeamGitTargetDiscoveryOptions = {}): Promise<GitTargetDiscovery> {
	const cwd = path.resolve(options.cwd ?? process.cwd());
	const maxTargets = options.maxTargets ?? GIT_CATALOG_MAX_TARGETS;
	const location = safeTeamLocation(cwd);
	if (!location) return finishDiscovery(cwd, "none", null, [], maxTargets);
	const index = await readTeamCheckoutIndex(location, options.teamDbPath);
	return finishDiscovery(cwd, "team", location, index ? teamTargets(index) : [], maxTargets);
}

/**
 * Bounded repository rows for the active Team workspace: discovery is DB and
 * filesystem-marker only, and Git summaries run once per row through the
 * shared cache. A caller opening the pane repeatedly pays only the cache TTL.
 */
export async function loadTeamGitCatalog(options: TeamGitCatalogOptions = {}): Promise<TeamGitCatalog> {
	const maxTargets = Math.max(1, Math.min(options.maxTargets ?? TEAM_GIT_CATALOG_MAX_ROWS, GIT_CATALOG_MAX_TARGETS));
	const discovery = await resolveTeamGitTargets({
		cwd: options.cwd,
		teamDbPath: options.teamDbPath,
		maxTargets,
	});
	const rows =
		discovery.targets.length === 0
			? []
			: await loadGitTargetRows(discovery.targets, { cache: options.cache, signal: options.signal });
	return { team: discovery.team, rows, truncated: discovery.truncated };
}

/** Parse `git status --porcelain` counts without materializing file lists. */
export function parsePorcelainCounts(text: string): { staged: number; unstaged: number; untracked: number } {
	let staged = 0;
	let unstaged = 0;
	let untracked = 0;
	for (const line of text.split(/\r?\n/)) {
		if (line.length < 2) continue;
		const x = line[0]!;
		const y = line[1]!;
		if (x === "?" && y === "?") {
			untracked++;
			continue;
		}
		if (x !== " ") staged++;
		if (y !== " ") unstaged++;
	}
	return { staged, unstaged, untracked };
}

function parseOneline(line: string): GitCommitSummary | null {
	const text = line.trim();
	if (text === "") return null;
	const separator = text.indexOf(" ");
	if (separator === -1) return { shortSha: text, subject: "" };
	return { shortSha: text.slice(0, separator), subject: text.slice(separator + 1) };
}

function errorSummary(target: GitTarget, error: string): GitTargetSummary {
	return {
		branch: target.branchHint ?? null,
		staged: 0,
		unstaged: 0,
		untracked: 0,
		ahead: null,
		behind: null,
		headSha: null,
		headShortSha: null,
		headSubject: null,
		error,
	};
}

const UNREADABLE_CHECKOUT = "not a readable git checkout";

/**
 * Read one row's fast Git state: branch, status counts, HEAD and the latest
 * subject. No full history and no diff; failures become a row error instead
 * of failing the picker.
 */
export async function loadGitTargetSummary(
	target: GitTarget,
	options: { cache?: GitCatalogCache; signal?: AbortSignal } = {},
): Promise<GitTargetRow> {
	const cache = options.cache ?? gitCatalogCache;
	const cached = cache.getSummary(target.path);
	if (cached) return { ...target, ...cached };
	const repo = findGitRepo(target.path);
	if (!repo || !samePath(repo.root, target.path)) {
		const summary = errorSummary(target, UNREADABLE_CHECKOUT);
		cache.setSummary(target.path, summary);
		return { ...target, ...summary };
	}
	try {
		const [branch, headSha, onelines, statusText] = await Promise.all([
			repo.repo.currentBranch(options.signal).catch(() => null),
			repo.repo.headSha(options.signal).catch(() => null),
			repo.repo.logOnelines(1, options.signal).catch(() => []),
			repo.repo.statusPorcelain({ untracked: "all" }, options.signal).catch(() => null),
		]);
		const counts = statusText === null ? null : parsePorcelainCounts(statusText);
		const oneline = onelines.length > 0 ? parseOneline(onelines[0]!) : null;
		const summary: GitTargetSummary = {
			branch: branch ?? target.branchHint ?? null,
			staged: counts?.staged ?? 0,
			unstaged: counts?.unstaged ?? 0,
			untracked: counts?.untracked ?? 0,
			ahead: null,
			behind: null,
			headSha: headSha ?? null,
			headShortSha: oneline?.shortSha ?? null,
			headSubject: oneline?.subject ?? null,
			error: counts === null ? "git status unavailable" : null,
		};
		cache.setSummary(target.path, summary);
		return { ...target, ...summary };
	} catch (error) {
		const summary = errorSummary(target, error instanceof Error ? error.message : String(error));
		cache.setSummary(target.path, summary);
		return { ...target, ...summary };
	}
}

/** Enrich targets in stable order with bounded parallel Git reads. */
export async function loadGitTargetRows(
	targets: readonly GitTarget[],
	options: { cache?: GitCatalogCache; signal?: AbortSignal; concurrency?: number } = {},
): Promise<GitTargetRow[]> {
	const cache = options.cache ?? gitCatalogCache;
	const rows: GitTargetRow[] = [];
	let next = 0;
	const concurrency = Math.max(
		1,
		Math.min(options.concurrency ?? GIT_CATALOG_SUMMARY_CONCURRENCY, targets.length || 1),
	);
	const worker = async (): Promise<void> => {
		while (next < targets.length) {
			const index = next++;
			rows[index] = await loadGitTargetSummary(targets[index]!, { cache, signal: options.signal });
		}
	};
	await Promise.all(Array.from({ length: concurrency }, worker));
	return rows;
}

/**
 * One target when only one candidate exists; otherwise ask `pick`. This keeps
 * a cwd inside a checkout (and a single-repository workspace) on the
 * zero-friction path and makes the picker a pure consequence of ambiguity.
 */
export async function chooseGitTarget<T>(
	targets: readonly T[],
	pick: (targets: readonly T[]) => Promise<T | null>,
): Promise<T | null> {
	if (targets.length === 0) return null;
	if (targets.length === 1) return targets[0] ?? null;
	return pick(targets);
}

/** Picker copy for one row: all catalog facts on the label, HEAD/path/error on the detail line. */
export function formatGitTargetRow(row: GitTargetRow): { label: string; description: string } {
	const kind = gitTargetKindLabel(row);
	const branch = row.branch ?? "detached";
	const status = `${row.staged} staged · ${row.unstaged} unstaged · ${row.untracked} untracked`;
	const divergence = row.ahead === null && row.behind === null ? "" : ` · ↑${row.ahead ?? 0} ↓${row.behind ?? 0}`;
	const head = row.headSha
		? `${row.headShortSha ?? row.headSha.slice(0, 7)} ${row.headSubject ?? ""}`.trim()
		: row.error
			? "HEAD unavailable"
			: "no commits";
	const label = `${row.name} · ${kind}${row.readOnly ? " (read-only)" : ""} · ${branch} · ${status}${divergence}`;
	const description = `${head} · ${row.path}${row.error ? ` · ${row.error}` : ""}`;
	return { label, description };
}

/** Human kind label, including the submodule detail for child checkouts. */
export function gitTargetKindLabel(target: Pick<GitTarget, "kind" | "submodule">): string {
	if (target.kind === "checkout" && target.submodule) return "submodule";
	return target.kind;
}

function pageOf(
	cached: { commits: readonly GitCommitSummary[]; complete: boolean },
	offset: number,
	limit: number,
): GitCommitPage {
	const commits = cached.commits.slice(offset, offset + limit);
	return {
		commits,
		hasMore: commits.length === limit && (!cached.complete || cached.commits.length > offset + commits.length),
	};
}

/**
 * Lazily load one page of recent commits for a checkout. The first page is
 * one `git log` call; a later page grows the cached prefix instead of reading
 * the whole history, and a complete short history is reused as-is.
 */
export async function loadGitCommitPage(
	checkoutPath: string,
	options: { offset?: number; limit?: number; cache?: GitCatalogCache; signal?: AbortSignal } = {},
): Promise<GitCommitPage> {
	const offset = Math.max(0, Math.floor(options.offset ?? 0));
	const limit = Math.max(1, Math.floor(options.limit ?? 20));
	const cache = options.cache ?? gitCatalogCache;
	const cached = cache.getCommits(checkoutPath);
	if (cached && (cached.commits.length >= offset + limit || cached.complete)) return pageOf(cached, offset, limit);
	const repo = findGitRepo(checkoutPath);
	if (!repo) return { commits: [], hasMore: false };
	const requested = offset + limit + 1;
	const lines = await repo.repo.logOnelines(requested, options.signal).catch(() => []);
	const commits = lines.map(parseOneline).filter((commit): commit is GitCommitSummary => commit !== null);
	const complete = lines.length < requested;
	cache.setCommits(checkoutPath, commits, complete);
	return pageOf({ commits, complete }, offset, limit);
}
