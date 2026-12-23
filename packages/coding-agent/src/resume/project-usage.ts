/**
 * Project-scope usage ledger for the `/resume` picker.
 *
 * Stats rows carry an encoded session bucket in `folder`, not a filesystem path
 * (`extractFolderFromPath` in `packages/stats/src/parser.ts`). A project's
 * ledger therefore comes from the session buckets of its conversations,
 * including worktrees (`resolveProject`), subagents and continuation segments.
 * The stats database and its background ingest are loaded lazily so opening
 * the picker never blocks on SQLite or the stats graph.
 */

import * as path from "node:path";
import type { FolderModelStats } from "@linxiraos/pi-stats/types";
import { getSessionsDir } from "@linxiraos/pi-utils";
import { resumePathKey } from "./paths";

/** Lifecycle of a project-usage read. */
export type ProjectUsageStatus = "ready" | "empty" | "indexing" | "unavailable";

/** How much of the project's usage has a known public-equivalent price. */
export type ProjectUsagePricing = "none" | "priced" | "partial" | "unpriced";

/** One folder+model stats row consumed by {@link summarizeProjectUsage}. */
export type ProjectUsageRow = Pick<
	FolderModelStats,
	| "model"
	| "provider"
	| "totalTokens"
	| "totalRequests"
	| "totalInputTokens"
	| "totalOutputTokens"
	| "totalCacheReadTokens"
	| "totalCacheWriteTokens"
	| "totalCost"
	| "unpricedRequests"
>;

/** One of the project's top models (by total tokens) and its cache-hit rate. */
export interface ProjectUsageModel {
	readonly provider: string;
	readonly model: string;
	readonly input: number;
	readonly cacheRead: number;
	readonly totalTokens: number;
	/** `cacheRead / (input + cacheRead)`, 0 when the denominator is 0. */
	readonly cacheHitRate: number;
}

/** Pure summary of a project's real stats-ledger rows. */
export interface ProjectUsageSummary {
	readonly status: ProjectUsageStatus;
	readonly requests: number;
	readonly inputTokens: number;
	readonly outputTokens: number;
	readonly cacheReadTokens: number;
	readonly cacheWriteTokens: number;
	readonly totalTokens: number;
	/** `Σcache_read / (Σinput + Σcache_read)`, 0 when the denominator is 0. */
	readonly cacheHitRate: number;
	/** `Σcost_total` (historical API-equivalent estimate). */
	readonly cost: number;
	/** Requests with token usage but no public-equivalent price. */
	readonly unpricedRequests: number;
	readonly pricing: ProjectUsagePricing;
	/** At most three models, busiest by stored `total_tokens` first. */
	readonly topModels: readonly ProjectUsageModel[];
	/** Why the ledger is empty/indexing/unavailable, when the source knows. */
	readonly reason?: string;
}

/** Cache-hit rate for prompt input: cached reads over input + cached reads. */
export function projectCacheHitRate(inputTokens: number, cacheReadTokens: number): number {
	const denominator = inputTokens + cacheReadTokens;
	return denominator > 0 ? cacheReadTokens / denominator : 0;
}

/** A zeroed summary for empty / indexing / unavailable states. */
export function emptyProjectUsageSummary(
	status: Exclude<ProjectUsageStatus, "ready"> = "empty",
	reason?: string,
): ProjectUsageSummary {
	return {
		status,
		requests: 0,
		inputTokens: 0,
		outputTokens: 0,
		cacheReadTokens: 0,
		cacheWriteTokens: 0,
		totalTokens: 0,
		cacheHitRate: 0,
		cost: 0,
		unpricedRequests: 0,
		pricing: "none",
		topModels: [],
		...(reason ? { reason } : {}),
	};
}

/**
 * Purely aggregate folder+model ledger rows into the project summary:
 * totals from real stored token/cost columns, overall cache-hit rate, pricing
 * completeness, and at most three models ranked by total tokens.
 */
export function summarizeProjectUsage(rows: readonly ProjectUsageRow[]): ProjectUsageSummary {
	let requests = 0;
	let inputTokens = 0;
	let outputTokens = 0;
	let cacheReadTokens = 0;
	let cacheWriteTokens = 0;
	let totalTokens = 0;
	let cost = 0;
	let unpricedRequests = 0;
	const models = new Map<
		string,
		{ provider: string; model: string; input: number; cacheRead: number; totalTokens: number }
	>();

	for (const row of rows) {
		requests += row.totalRequests;
		inputTokens += row.totalInputTokens;
		outputTokens += row.totalOutputTokens;
		cacheReadTokens += row.totalCacheReadTokens;
		cacheWriteTokens += row.totalCacheWriteTokens;
		totalTokens += row.totalTokens;
		cost += row.totalCost;
		unpricedRequests += row.unpricedRequests;

		const key = `${row.provider}\0${row.model}`;
		let model = models.get(key);
		if (!model) {
			model = { provider: row.provider, model: row.model, input: 0, cacheRead: 0, totalTokens: 0 };
			models.set(key, model);
		}
		model.input += row.totalInputTokens;
		model.cacheRead += row.totalCacheReadTokens;
		model.totalTokens += row.totalTokens;
	}

	if (requests === 0 && totalTokens === 0) return emptyProjectUsageSummary("empty");

	const pricing: ProjectUsagePricing =
		requests === 0
			? unpricedRequests > 0
				? "unpriced"
				: "none"
			: unpricedRequests >= requests
				? "unpriced"
				: unpricedRequests > 0
					? "partial"
					: "priced";
	const topModels = [...models.values()]
		.sort(
			(left, right) =>
				right.totalTokens - left.totalTokens ||
				(left.provider < right.provider ? -1 : left.provider > right.provider ? 1 : 0) ||
				(left.model < right.model ? -1 : left.model > right.model ? 1 : 0),
		)
		.slice(0, 3)
		.map(model => ({
			...model,
			cacheHitRate: projectCacheHitRate(model.input, model.cacheRead),
		}));

	return {
		status: "ready",
		requests,
		inputTokens,
		outputTokens,
		cacheReadTokens,
		cacheWriteTokens,
		totalTokens,
		cacheHitRate: projectCacheHitRate(inputTokens, cacheReadTokens),
		cost,
		unpricedRequests,
		pricing,
		topModels,
	};
}

/**
 * Format the project's estimated cost without pretending unknown pricing is
 * free: `~$1.23` for a priced/partial estimate, `N/A` when every request (or
 * the only priced portion, at zero) is unpriced.
 */
export function formatProjectUsageCost(
	summary: Pick<ProjectUsageSummary, "cost" | "unpricedRequests" | "pricing">,
): string {
	if (summary.pricing === "none" || summary.pricing === "unpriced") return "N/A";
	if (summary.unpricedRequests > 0 && summary.cost === 0) return "N/A";
	const digits = summary.cost > 0 && summary.cost < 0.01 ? 4 : 2;
	return `~$${summary.cost.toFixed(digits)}`;
}

/** A session shown in the picker, with the file path and working directory it already knows. */
export interface ProjectSessionRef {
	readonly path: string;
	readonly cwd?: string;
}

/**
 * The stats `folder` label for a local session file: the first path segment
 * below the managed sessions root, transformed exactly like
 * `extractFolderFromPath` in `packages/stats/src/parser.ts`.
 *
 * Returns null outside the managed sessions root: backend replicas
 * (`backend:<id>`), custom `--session-dir` files and other unindexed paths
 * have no stats bucket.
 */
export function statsFolderForSessionPath(sessionPath: string, sessionsRoot: string = getSessionsDir()): string | null {
	if (!sessionPath || sessionPath.startsWith("backend:")) return null;
	const root = path.resolve(sessionsRoot);
	const resolved = path.resolve(sessionPath);
	const relative = path.relative(root, resolved);
	if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
		return null;
	}
	const projectDir = relative.split(path.sep)[0];
	if (!projectDir || projectDir === "." || projectDir === "..") return null;
	return projectDir.replace(/^--/, "/").replace(/--/g, "/");
}

/** Distinct stats folder buckets of the supplied session paths, sorted. */
export function projectStatsFolders(
	sessions: readonly ProjectSessionRef[],
	sessionsRoot: string = getSessionsDir(),
): string[] {
	const folders = new Set<string>();
	for (const session of sessions) {
		const folder = statsFolderForSessionPath(session.path, sessionsRoot);
		if (folder !== null) folders.add(folder);
	}
	return [...folders].sort();
}

/** Resolves a cwd to its project root (worktrees share the main repository root). */
export type ProjectResolver = (
	cwd: string,
) => Promise<{ readonly projectRoot: string }> | { readonly projectRoot: string };

async function defaultResolveProject(cwd: string): Promise<{ readonly projectRoot: string }> {
	// Static import would pull the git/native project graph into every picker load; only a real local project needs it.
	const { resolveProject } = await import("../server/web-gateway/projects");
	return resolveProject(cwd);
}

export interface ResolveProjectStatsFoldersOptions {
	/** Sessions in the picker's project/folder scope. */
	readonly sessions: readonly ProjectSessionRef[];
	/** Managed sessions root; defaults to `getSessionsDir()`. */
	readonly sessionsRoot?: string;
	/** Canonical project root; defaults to the resolved root of the first session with a cwd. */
	readonly projectRoot?: string;
	/** Injectable project resolver (tests); defaults to the git-aware gateway resolver. */
	readonly resolveProject?: ProjectResolver;
}

/**
 * Collect the stats folder buckets belonging to one project, including its
 * worktrees. Sessions whose cwd resolves to the same project root as the
 * anchor are included; sessions from other projects are excluded. Preliminary
 * rows without a cwd keep their path-derived bucket so the first pass is not
 * blank while the complete scan lands.
 */
export async function resolveProjectStatsFolders(options: ResolveProjectStatsFoldersOptions): Promise<string[]> {
	const sessionsRoot = options.sessionsRoot ?? getSessionsDir();
	const { sessions } = options;
	const cwds = new Set<string>();
	for (const session of sessions) if (session.cwd) cwds.add(session.cwd);
	if (cwds.size === 0) return projectStatsFolders(sessions, sessionsRoot);

	const resolver = options.resolveProject ?? defaultResolveProject;
	const rootByCwd = new Map<string, string>();
	await Promise.all(
		[...cwds].map(async cwd => {
			try {
				const info = await resolver(cwd);
				rootByCwd.set(cwd, resumePathKey(info.projectRoot || cwd) || resumePathKey(cwd));
			} catch {
				rootByCwd.set(cwd, resumePathKey(cwd));
			}
		}),
	);

	let targetRoot = options.projectRoot ? resumePathKey(options.projectRoot) : "";
	if (!targetRoot) {
		const anchor = sessions.find(session => session.cwd)?.cwd;
		if (anchor) targetRoot = rootByCwd.get(anchor) ?? resumePathKey(anchor);
	}

	const folders = new Set<string>();
	for (const session of sessions) {
		const folder = statsFolderForSessionPath(session.path, sessionsRoot);
		if (folder === null) continue;
		if (session.cwd && targetRoot) {
			const root = rootByCwd.get(session.cwd) ?? resumePathKey(session.cwd);
			if (root !== targetRoot) continue;
		}
		folders.add(folder);
	}
	return [...folders].sort();
}

export interface ProjectUsageLoadOptions extends ResolveProjectStatsFoldersOptions {
	/** Test seam: supply the folder+model stats rows instead of opening the stats database. */
	readonly fetchRows?: (
		folders: readonly string[],
	) => Promise<readonly ProjectUsageRow[]> | readonly ProjectUsageRow[];
	/** Test seam: whether an empty read is still waiting on background indexing. */
	readonly indexing?: () => boolean;
}

interface CachedProjectUsage {
	readonly version: number;
	readonly expiresAt: number;
	readonly summary: ProjectUsageSummary;
}

/** Keyed by the sorted folder labels. Cleared by tests and when the stats version moves. */
const usageCache = new Map<string, CachedProjectUsage>();
const USAGE_CACHE_TTL_MS = 10_000;

/** Drop cached project usage summaries (tests, explicit refreshes). */
export function clearProjectUsageCache(): void {
	usageCache.clear();
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * Resolve the project's stats folders and read its real usage ledger. Loads
 * the stats graph lazily and starts background ingest via `statsLive()` so the
 * picker paints before SQLite is ready; never throws to the picker.
 */
export async function loadProjectUsage(options: ProjectUsageLoadOptions): Promise<ProjectUsageSummary> {
	let folders: string[];
	try {
		folders = await resolveProjectStatsFolders(options);
	} catch (error) {
		return emptyProjectUsageSummary("unavailable", errorMessage(error));
	}
	if (folders.length === 0)
		return emptyProjectUsageSummary("unavailable", "No managed session folder for this project");

	if (options.fetchRows) {
		try {
			const rows = await options.fetchRows(folders);
			const summary = summarizeProjectUsage(rows);
			if (summary.status === "empty" && options.indexing?.()) return emptyProjectUsageSummary("indexing");
			return summary;
		} catch (error) {
			return emptyProjectUsageSummary("unavailable", errorMessage(error));
		}
	}

	try {
		// Static imports would load SQLite, pricing/catalog and the session parser on every picker open;
		// the stats graph is intentionally lazy, matching `usage-daily.ts`.
		const [dbModule, rollupModule, liveModule] = await Promise.all([
			import("@linxiraos/pi-stats/db"),
			import("@linxiraos/pi-stats/rollup"),
			import("@linxiraos/pi-stats/live"),
		]);
		const live = liveModule.statsLive();
		const before = live.status();
		const cacheKey = folders.join("\0");
		const cached = usageCache.get(cacheKey);
		if (cached && cached.version === before.version && cached.expiresAt > Date.now()) return cached.summary;

		await dbModule.initDb();
		// Idempotent: starts background sync/rollup indexing on first use, like usage-daily.
		live.start();
		const status = live.status();
		const rows = rollupModule.getStatsByFolderModel(null, folders);
		const summary = summarizeProjectUsage(rows);
		if (summary.status === "empty") {
			const indexing = status.sync.phase === "syncing" || status.sync.lastSyncedAt === null;
			if (indexing) return emptyProjectUsageSummary("indexing");
			if (status.sync.phase === "error") {
				return emptyProjectUsageSummary("unavailable", status.sync.error ?? undefined);
			}
			usageCache.set(cacheKey, {
				version: status.version,
				expiresAt: Date.now() + USAGE_CACHE_TTL_MS,
				summary,
			});
			return summary;
		}
		usageCache.set(cacheKey, {
			version: status.version,
			expiresAt: Date.now() + USAGE_CACHE_TTL_MS,
			summary,
		});
		return summary;
	} catch (error) {
		return emptyProjectUsageSummary("unavailable", errorMessage(error));
	}
}
