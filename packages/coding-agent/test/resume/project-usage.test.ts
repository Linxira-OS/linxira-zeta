import { describe, expect, it } from "bun:test";
import * as os from "node:os";
import * as path from "node:path";
import {
	clearProjectUsageCache,
	emptyProjectUsageSummary,
	formatProjectUsageCost,
	loadProjectUsage,
	projectCacheHitRate,
	projectStatsFolders,
	resolveProjectStatsFolders,
	statsFolderForSessionPath,
	summarizeProjectUsage,
	type ProjectUsageRow,
} from "@linxiraos/zeta/resume/project-usage";

function row(over: Partial<ProjectUsageRow> & Pick<ProjectUsageRow, "model" | "provider">): ProjectUsageRow {
	return {
		totalTokens: 0,
		totalRequests: 0,
		totalInputTokens: 0,
		totalOutputTokens: 0,
		totalCacheReadTokens: 0,
		totalCacheWriteTokens: 0,
		totalCost: 0,
		unpricedRequests: 0,
		...over,
	};
}

const SESSIONS_ROOT = path.join(os.tmpdir(), "zeta-project-usage-sessions");

function bucketPath(bucket: string, ...inside: string[]): string {
	return path.join(SESSIONS_ROOT, bucket, ...inside);
}

describe("project usage summary", () => {
	it("sums stored tokens, cache-hit denominators, cost and top-3 models", () => {
		const summary = summarizeProjectUsage([
			row({
				model: "model-a",
				provider: "prov",
				totalTokens: 500,
				totalRequests: 2,
				totalInputTokens: 300,
				totalOutputTokens: 80,
				totalCacheReadTokens: 160,
				totalCacheWriteTokens: 10,
				totalCost: 0.081,
			}),
			row({
				model: "model-a",
				provider: "prov",
				totalTokens: 400,
				totalRequests: 1,
				totalInputTokens: 50,
				totalOutputTokens: 40,
				totalCacheReadTokens: 150,
				totalCost: 0.07,
			}),
			row({
				model: "model-b",
				provider: "prov",
				totalTokens: 300,
				totalRequests: 1,
				totalInputTokens: 100,
				totalCacheReadTokens: 100,
				totalCost: 0.05,
			}),
			row({
				model: "model-c",
				provider: "prov",
				totalTokens: 200,
				totalRequests: 1,
				totalInputTokens: 40,
				totalCacheReadTokens: 0,
				totalCost: 0.02,
			}),
			row({
				model: "model-d",
				provider: "prov",
				totalTokens: 100,
				totalRequests: 1,
				totalInputTokens: 30,
				totalCacheReadTokens: 10,
				totalCost: 0.01,
			}),
		]);

		expect(summary.status).toBe("ready");
		expect(summary.totalTokens).toBe(1500);
		expect(summary.requests).toBe(6);
		expect(summary.cacheReadTokens).toBe(420);
		expect(summary.inputTokens).toBe(520);
		expect(summary.cacheWriteTokens).toBe(10);
		expect(summary.cacheHitRate).toBeCloseTo(420 / (520 + 420));
		expect(summary.cost).toBeCloseTo(0.231);
		expect(summary.pricing).toBe("priced");
		expect(summary.unpricedRequests).toBe(0);
		expect(summary.topModels).toHaveLength(3);
		expect(summary.topModels.map(model => model.model)).toEqual(["model-a", "model-b", "model-c"]);
		expect(summary.topModels[0]).toEqual({
			provider: "prov",
			model: "model-a",
			input: 350,
			cacheRead: 310,
			totalTokens: 900,
			cacheHitRate: 310 / 660,
		});
		expect(summary.topModels[1]!.cacheHitRate).toBe(0.5);
		expect(summary.topModels[2]!.cacheHitRate).toBe(0);
	});

	it("returns zero cache-hit rates for zero denominators", () => {
		expect(projectCacheHitRate(0, 0)).toBe(0);
		expect(projectCacheHitRate(100, 0)).toBe(0);
		expect(projectCacheHitRate(0, 100)).toBe(1);
		expect(projectCacheHitRate(100, 100)).toBe(0.5);
	});

	it("tracks unpriced and partially priced usage without presenting it as free", () => {
		const unpriced = summarizeProjectUsage([
			row({
				model: "grok",
				provider: "xai-oauth",
				totalTokens: 1000,
				totalRequests: 1,
				totalInputTokens: 900,
				totalCacheReadTokens: 100,
				totalCost: 0,
				unpricedRequests: 1,
			}),
		]);
		expect(unpriced.pricing).toBe("unpriced");
		expect(unpriced.unpricedRequests).toBe(1);
		expect(formatProjectUsageCost(unpriced)).toBe("N/A");

		const partial = summarizeProjectUsage([
			row({
				model: "grok",
				provider: "xai-oauth",
				totalTokens: 1000,
				totalRequests: 2,
				totalCost: 0.5,
				unpricedRequests: 1,
			}),
		]);
		expect(partial.pricing).toBe("partial");
		expect(formatProjectUsageCost(partial)).toBe("~$0.50");

		const partialAtZero = summarizeProjectUsage([
			row({ model: "free", provider: "prov", totalTokens: 100, totalRequests: 2, unpricedRequests: 1 }),
		]);
		expect(partialAtZero.pricing).toBe("partial");
		expect(formatProjectUsageCost(partialAtZero)).toBe("N/A");

		const priced = summarizeProjectUsage([
			row({ model: "small", provider: "prov", totalTokens: 100, totalRequests: 1, totalCost: 0.0034 }),
		]);
		expect(priced.pricing).toBe("priced");
		expect(formatProjectUsageCost(priced)).toBe("~$0.0034");
	});

	it("returns the empty state for no rows or only zero activity", () => {
		const none = summarizeProjectUsage([]);
		expect(none).toEqual(emptyProjectUsageSummary("empty"));
		expect(none.status).toBe("empty");
		expect(none.topModels).toEqual([]);
		expect(formatProjectUsageCost(none)).toBe("N/A");
		expect(summarizeProjectUsage([row({ model: "idle", provider: "prov" })]).status).toBe("empty");
	});
});

describe("project stats folder resolution", () => {
	it("maps session files to the same encoded stats folder buckets as extractFolderFromPath", () => {
		expect(statsFolderForSessionPath(bucketPath("--work--pi--", "s.jsonl"), SESSIONS_ROOT)).toBe("/work/pi/");
		expect(statsFolderForSessionPath(bucketPath("-home-proj", "s.jsonl"), SESSIONS_ROOT)).toBe("-home-proj");
		// Subagents and continuation segments share their conversation's bucket.
		expect(statsFolderForSessionPath(bucketPath("-home-proj", "1700_uuid", "subagent.jsonl"), SESSIONS_ROOT)).toBe(
			"-home-proj",
		);
		expect(statsFolderForSessionPath(bucketPath("-home-proj", "cont.jsonl"), SESSIONS_ROOT)).toBe("-home-proj");
		// Custom session dirs, backend replicas and paths outside the root have no stats bucket.
		expect(statsFolderForSessionPath(path.join(os.tmpdir(), "custom", "s.jsonl"), SESSIONS_ROOT)).toBeNull();
		expect(statsFolderForSessionPath("backend:abc", SESSIONS_ROOT)).toBeNull();
	});

	it("collects the project root and worktree buckets and excludes other projects", async () => {
		const repo = path.join(os.tmpdir(), "zeta-usage-repo");
		const worktree = path.join(os.tmpdir(), "zeta-usage-repo-wt");
		const other = path.join(os.tmpdir(), "zeta-usage-other");
		const sessions = [
			{ path: bucketPath("--repo--", "main.jsonl"), cwd: repo },
			{ path: bucketPath("--repo-wt--", "wt.jsonl"), cwd: worktree },
			{ path: bucketPath("--other--", "other.jsonl"), cwd: other },
			// Preliminary history rows carry no cwd yet; their path-derived bucket stays in scope.
			{ path: bucketPath("--repo--", "preliminary.jsonl"), cwd: "" },
		];
		const resolveProject = (cwd: string) => ({ projectRoot: cwd === worktree ? repo : cwd });

		const folders = await resolveProjectStatsFolders({
			sessions,
			sessionsRoot: SESSIONS_ROOT,
			resolveProject,
		});
		expect(folders).toEqual(["/repo-wt/", "/repo/"].sort());

		const explicit = await resolveProjectStatsFolders({
			sessions: [sessions[2]!, sessions[1]!, sessions[0]!],
			sessionsRoot: SESSIONS_ROOT,
			projectRoot: repo,
			resolveProject,
		});
		expect(explicit).toEqual(["/repo-wt/", "/repo/"].sort());
		expect(projectStatsFolders(sessions, SESSIONS_ROOT)).toEqual(["/other/", "/repo-wt/", "/repo/"].sort());
	});
});

describe("lazy project usage load", () => {
	it("reads injected rows for the resolved folders", async () => {
		const foldersSeen: (readonly string[])[] = [];
		const summary = await loadProjectUsage({
			sessions: [{ path: bucketPath("--repo--", "a.jsonl"), cwd: path.join(os.tmpdir(), "repo") }],
			sessionsRoot: SESSIONS_ROOT,
			resolveProject: cwd => ({ projectRoot: cwd }),
			fetchRows: folders => {
				foldersSeen.push(folders);
				return [
					row({
						model: "model-a",
						provider: "prov",
						totalTokens: 200,
						totalRequests: 1,
						totalInputTokens: 100,
						totalCacheReadTokens: 60,
						totalCost: 0.03,
					}),
				];
			},
		});
		expect(foldersSeen).toEqual([["/repo/"]]);
		expect(summary.status).toBe("ready");
		expect(summary.totalTokens).toBe(200);
		expect(summary.cacheHitRate).toBeCloseTo(60 / 160);
	});

	it("reports indexing, empty and unavailable states without throwing", async () => {
		const sessions = [{ path: bucketPath("--repo--", "a.jsonl"), cwd: path.join(os.tmpdir(), "repo") }];
		const base = {
			sessions,
			sessionsRoot: SESSIONS_ROOT,
			resolveProject: (cwd: string) => ({ projectRoot: cwd }),
		};

		const indexing = await loadProjectUsage({ ...base, fetchRows: () => [], indexing: () => true });
		expect(indexing.status).toBe("indexing");
		const empty = await loadProjectUsage({ ...base, fetchRows: () => [], indexing: () => false });
		expect(empty.status).toBe("empty");
		const unavailable = await loadProjectUsage({
			...base,
			fetchRows: () => {
				throw new Error("stats db locked");
			},
		});
		expect(unavailable.status).toBe("unavailable");
		expect(unavailable.reason).toBe("stats db locked");
		const noFolders = await loadProjectUsage({
			sessions: [{ path: "backend:abc", cwd: "/remote" }],
			sessionsRoot: SESSIONS_ROOT,
			resolveProject: cwd => ({ projectRoot: cwd }),
			fetchRows: () => {
				throw new Error("should not read");
			},
		});
		expect(noFolders.status).toBe("unavailable");

		clearProjectUsageCache();
	});
});
