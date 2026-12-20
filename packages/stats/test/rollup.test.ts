import { describe, expect, it } from "bun:test";
import { initDb, insertMessageStats, insertToolCalls } from "@linxiraos/pi-stats/db";
import {
	getDailyActivityFromRollup,
	getOverallStats,
	getRollupStatus,
	getSessionRollups,
	getStatsByFolder,
	getStatsByFolderModel,
	getStatsByModel,
	getTimeSeries,
	getToolStats,
	getToolTimeSeries,
	refreshRollups,
} from "@linxiraos/pi-stats/rollup";
import type { MessageStats, ToolCallStats } from "@linxiraos/pi-stats/types";
import { installStatsTestIsolation } from "./helpers/temp-agent";

installStatsTestIsolation("@pi-stats-rollup-");

const HOUR = 60 * 60 * 1000;
// Anchor mid-hour so a cutoff can split an hour.
const BASE = Math.floor(Date.now() / HOUR) * HOUR - 5 * HOUR;

function message(entryId: string, timestamp: number, over: Partial<MessageStats> = {}): MessageStats {
	return {
		sessionFile: `/tmp/${entryId}.jsonl`,
		entryId,
		folder: "/work/a",
		model: "model-x",
		provider: "prov",
		api: "openai-responses",
		timestamp,
		duration: 2000,
		ttft: 300,
		stopReason: "stop",
		errorMessage: null,
		usage: {
			input: 100,
			output: 40,
			cacheRead: 60,
			cacheWrite: 0,
			totalTokens: 200,
			cost: { input: 0.01, output: 0.02, cacheRead: 0.001, cacheWrite: 0, total: 0.031 },
		},
		agentType: "main",
		...over,
	};
}

function toolCall(entryId: string, timestamp: number, toolName: string): ToolCallStats {
	return {
		sessionFile: `/tmp/${entryId}.jsonl`,
		entryId,
		toolCallId: `${entryId}-${toolName}`,
		folder: "/work/a",
		toolName,
		model: "model-x",
		provider: "prov",
		timestamp,
		agentType: "main",
		callsInTurn: 1,
		argsChars: 10,
	};
}

function snapshot(cutoff: number | null) {
	return {
		overall: getOverallStats(cutoff),
		byModel: getStatsByModel(cutoff),
		byFolder: getStatsByFolder(cutoff),
		series: getTimeSeries({ cutoff, bucketMs: HOUR }),
		tools: getToolStats(cutoff),
		toolSeries: getToolTimeSeries({ cutoff, bucketMs: HOUR }),
		sessions: getSessionRollups().sort((a, b) => a.sessionFile.localeCompare(b.sessionFile)),
	};
}

describe("rollups", () => {
	it("answer range queries identically before and after dirty hours are rolled", async () => {
		await initDb();
		insertMessageStats([
			message("a", BASE + 10 * 60_000),
			message("b", BASE + 50 * 60_000, { stopReason: "error", model: "model-y", folder: "/work/b" }),
			message("c", BASE + HOUR + 5 * 60_000, { duration: null, ttft: null }),
			message("d", BASE + 3 * HOUR, { agentType: "subagent" }),
		]);
		insertToolCalls([toolCall("a", BASE + 10 * 60_000, "grep"), toolCall("d", BASE + 3 * HOUR, "read")]);
		// Splits the first hour: excludes "a" (…:10) but keeps "b" (…:50).
		const cutoff = BASE + 30 * 60_000;

		const raw = snapshot(cutoff);
		const rawAll = snapshot(null);
		expect(getRollupStatus().dirtyHours).toBeGreaterThan(0);

		await refreshRollups();
		expect(getRollupStatus().dirtyHours).toBe(0);
		expect(snapshot(cutoff)).toEqual(raw);
		expect(snapshot(null)).toEqual(rawAll);

		expect(raw.overall.totalRequests).toBe(3);
		expect(raw.overall.failedRequests).toBe(1);
		// "c" has no timing, so averages cover only the timed requests.
		expect(raw.overall.avgDuration).toBe(2000);
		expect(raw.overall.avgTokensPerSecond).toBe(20);
		expect(raw.tools.map(t => t.tool)).toEqual(["read"]);
		expect(rawAll.overall.totalRequests).toBe(4);
		expect(rawAll.tools.map(t => t.tool).sort()).toEqual(["grep", "read"]);
		expect(rawAll.sessions.find(s => s.sessionFile === "/tmp/d.jsonl")).toMatchObject({ requests: 1, toolCalls: 1 });
	});

	it("shows rows written into an already rolled hour before the next refresh", async () => {
		await initDb();
		insertMessageStats([message("a", BASE + 10 * 60_000)]);
		await refreshRollups();

		insertMessageStats([message("late", BASE + 20 * 60_000, { model: "model-late" })]);
		expect(getOverallStats(null).totalRequests).toBe(2);
		expect(
			getStatsByModel(null)
				.map(m => m.model)
				.sort(),
		).toEqual(["model-late", "model-x"]);

		await refreshRollups();
		expect(getOverallStats(null).totalRequests).toBe(2);
	});

	it("groups folder+model stats and filters by project folders", async () => {
		await initDb();
		const usage = (input: number, cacheRead: number, totalTokens: number, total: number): MessageStats["usage"] => ({
			input,
			output: 40,
			cacheRead,
			cacheWrite: 0,
			totalTokens,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total },
		});
		insertMessageStats([
			message("a", BASE + 10 * 60_000, {
				folder: "--work--pi--",
				model: "model-x",
				provider: "prov",
				usage: usage(100, 60, 200, 0.031),
			}),
			message("b", BASE + 20 * 60_000, {
				folder: "--work--pi--",
				model: "model-x",
				provider: "prov",
				agentType: "subagent",
				usage: usage(200, 100, 300, 0.05),
			}),
			message("c", BASE + 2 * HOUR, {
				folder: "--work--pi-wt--",
				model: "model-x",
				provider: "prov",
				usage: usage(50, 150, 400, 0.07),
			}),
			message("d", BASE + 30 * 60_000, {
				folder: "--work--pi--",
				model: "model-y",
				provider: "xai-oauth",
				usage: usage(50, 0, 50, 0),
			}),
			message("e", BASE + 40 * 60_000, {
				folder: "--work--other--",
				model: "model-z",
				provider: "prov",
				usage: usage(100, 0, 999, 0.09),
			}),
		]);

		const folders = ["--work--pi--", "--work--pi-wt--"];
		const read = () => getStatsByFolderModel(null, folders);
		const beforeRollup = read();
		await refreshRollups();
		expect(read()).toEqual(beforeRollup);

		expect(beforeRollup.map(row => `${row.folder}/${row.model}/${row.provider}`)).toEqual([
			"--work--pi--/model-x/prov",
			"--work--pi-wt--/model-x/prov",
			"--work--pi--/model-y/xai-oauth",
		]);
		expect(beforeRollup[0]).toMatchObject({
			folder: "--work--pi--",
			model: "model-x",
			provider: "prov",
			totalTokens: 500,
			totalRequests: 2,
			totalInputTokens: 300,
			totalCacheReadTokens: 160,
			unpricedRequests: 0,
		});
		expect(beforeRollup[0]!.totalCost).toBeCloseTo(0.081);
		expect(beforeRollup[0]!.cacheRate).toBeCloseTo(160 / 460);
		expect(beforeRollup[2]).toMatchObject({ totalTokens: 50, unpricedRequests: 1 });
		expect(getStatsByFolderModel(null).some(row => row.folder === "--work--other--")).toBe(true);
		expect(getStatsByFolderModel(null, [])).toEqual([]);
		// The cutoff still splits hours like every other range query: the partial hour
		// (b + d) plus the later worktree hour (c), never a (…:10).
		expect(getStatsByFolderModel(BASE + 15 * 60_000, folders).map(row => row.totalTokens)).toEqual([400, 300, 50]);
	});

	it("leaves daily activity to the exact query in half-hour-offset timezones", async () => {
		await initDb();
		insertMessageStats([message("a", BASE + 10 * 60_000)]);
		await refreshRollups();
		const previousTz = process.env.TZ;
		process.env.TZ = "Asia/Kolkata";
		try {
			expect(new Date().getTimezoneOffset()).toBe(-330);
			expect(getDailyActivityFromRollup(BASE - 24 * HOUR)).toBeNull();
		} finally {
			if (previousTz === undefined) delete process.env.TZ;
			else process.env.TZ = previousTz;
		}
	});
});
