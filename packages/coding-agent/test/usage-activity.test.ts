import { describe, expect, test } from "bun:test";
import { loadUsageActivity } from "../src/modes/controllers/selector-controller";
import { handleUsageActivity, type UsageActivityReader } from "../src/server/web-gateway/usage-daily";
import { type DailyActivityPoint, UsageDashboardModel } from "../src/ui/overlays/panels/usage-dashboard-model";

const stored: DailyActivityPoint[] = [
	{ day: "2026-12-01", cost: 1.25, requests: 2 },
	{ day: "2026-12-02", cost: 0, requests: 1 },
];
const fresh: DailyActivityPoint[] = [
	{ day: "2026-12-01", cost: 1.25, requests: 2 },
	{ day: "2026-12-02", cost: 3.5, requests: 4 },
];

describe("serve usage activity", () => {
	test("first paint answers stored rows and coalesces the sync with a follow-up", async () => {
		const deferred = Promise.withResolvers<readonly DailyActivityPoint[]>();
		let freshReads = 0;
		const reader: UsageActivityReader = {
			readStored: async () => stored,
			readFresh: () => {
				freshReads++;
				return deferred.promise;
			},
		};

		const first = await handleUsageActivity({}, reader);
		expect(first.status).toBe(200);
		expect(await first.json()).toMatchObject({ points: stored });
		expect(freshReads).toBe(1);

		const pending = handleUsageActivity({ sync: true }, reader);
		// The follow-up waits for the sync the first request already started.
		expect(freshReads).toBe(1);
		deferred.resolve(fresh);
		const second = await pending;
		expect(second.status).toBe(200);
		expect(await second.json()).toMatchObject({ points: fresh });
	});

	test("a failed sync answers 500 and is retried on the next request", async () => {
		let attempts = 0;
		const reader: UsageActivityReader = {
			readStored: async () => stored,
			readFresh: async () => {
				attempts++;
				throw new Error("database locked");
			},
		};
		const first = await handleUsageActivity({ sync: true }, reader);
		expect(first.status).toBe(500);
		expect(await first.json()).toMatchObject({ error: expect.stringContaining("database locked") });
		const retry = await handleUsageActivity({ sync: true }, reader);
		expect(retry.status).toBe(500);
		expect(attempts).toBe(2);
	});
});

describe("dashboard usage activity loader", () => {
	test("attached mode reads the backend and keeps stored rows when the sync fails", async () => {
		const calls: Array<{ sync?: boolean }> = [];
		const backend = {
			async getUsageActivity(options: { sync?: boolean; signal?: AbortSignal } = {}) {
				calls.push(options);
				if (!options.sync) return stored;
				throw new Error("sync busy");
			},
		};
		const model = new UsageDashboardModel({
			reports: [],
			renderDetail: () => "",
			onClose: () => {},
			terminalRows: () => 20,
			loadActivity: (push, signal) => loadUsageActivity(push, signal, { backend }),
		});
		await model.loaded;
		expect(calls.map(call => call.sync === true)).toEqual([false, true]);
		expect(model.activity).toEqual(stored);
		expect(model.syncError).toContain("sync busy");
		expect(model.syncing).toBe(false);
	});

	test("standalone keeps the local worker and never touches a backend", async () => {
		let localCalls = 0;
		const pushed: DailyActivityPoint[][] = [];
		await loadUsageActivity(points => pushed.push(points), undefined, {
			local: async push => {
				localCalls++;
				push(stored);
			},
		});
		expect(localCalls).toBe(1);
		expect(pushed).toEqual([stored]);
	});

	test("the dashboard keeps session and repo summaries across a report refresh", async () => {
		const session = {
			id: "session-1",
			title: "Fix picker latency",
			model: "anthropic/claude-sonnet-4-5",
			requests: 3,
			totalTokens: 1200,
			cost: 1.25,
		};
		const repo = { root: "/work/zeta", name: "zeta" };
		const model = new UsageDashboardModel({
			reports: [],
			session,
			repo,
			renderDetail: () => "",
			loadActivity: async push => push(stored),
			refresh: async () => ({ reports: [] }),
			onClose: () => {},
			terminalRows: () => 20,
		});
		await model.loaded;
		await model.refresh();
		expect(model.data.session).toEqual(session);
		expect(model.data.repo).toEqual(repo);
	});
});
