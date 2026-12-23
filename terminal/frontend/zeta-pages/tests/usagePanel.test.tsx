import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test } from "vitest";
import type {
	ConfigWriteResult,
	PagesClient,
	StatsDashboardReadModel,
	TokenUsageReadModel,
} from "@linxiraos/pages-contract";
import { setLocale } from "../../i18n";
import { UsagePanelView, openStatisticsDashboard, summarizeUsage } from "../UsagePanel";

afterEach(() => setLocale("en"));

function sampleUsage(overrides: Partial<TokenUsageReadModel> = {}): TokenUsageReadModel {
	return {
		generatedAt: "2026-12-21T10:00:00.000Z",
		days: [
			{ date: "2026-12-20", totalTokens: 1200 },
			{ date: "2026-12-21", totalTokens: 3000 },
		],
		models: [{ id: "openai/gpt" }, { id: "anthropic/claude" }, { id: "其他" }],
		byModel: [
			{ date: "2026-12-20", model: "openai/gpt", tokens: 1000 },
			{ date: "2026-12-20", model: "anthropic/claude", tokens: 200 },
			{ date: "2026-12-21", model: "openai/gpt", tokens: 2500 },
			{ date: "2026-12-21", model: "其他", tokens: 500 },
		],
		hours: [
			{ hour: 9, model: "openai/gpt", tokens: 1500 },
			{ hour: 10, model: "anthropic/claude", tokens: 500 },
			{ hour: 10, model: "其他", tokens: 1000 },
		],
		...overrides,
	};
}

const NOW = new Date(2026, 11, 21, 12, 0, 0);

describe("usage summary projection", () => {
	test("computes totals, recent calendar days, model legend totals and today's hours", () => {
		const summary = summarizeUsage(sampleUsage(), NOW);
		expect(summary.totalTokens).toBe(4200);
		expect(summary.todayTokens).toBe(3000);
		expect(summary.activeDays).toBe(2);
		expect(summary.modelTotals.map(model => [model.id, model.tokens])).toEqual([
			["openai/gpt", 3500],
			["anthropic/claude", 200],
			["其他", 500],
		]);
		expect(summary.recentDays).toHaveLength(14);
		expect(summary.recentDays.at(-1)).toMatchObject({ key: "2026-12-21", totalTokens: 3000, heightPct: 100 });
		expect(summary.hourly).toHaveLength(24);
		expect(summary.hourly[9]?.totalTokens).toBe(1500);
		expect(summary.hourly[10]?.totalTokens).toBe(1500);
	});
});

describe("UsagePanelView", () => {
	test("renders headline totals, recent daily, model legend, today hourly and the statistics action", () => {
		setLocale("en");
		const markup = renderToStaticMarkup(
			<UsagePanelView usage={sampleUsage()} now={NOW} onOpenStatistics={() => {}} />,
		);
		expect(markup).toContain("Token usage");
		expect(markup).toContain("Total tokens");
		expect(markup).toContain("4,200");
		expect(markup).toContain("Today");
		expect(markup).toContain("3,000");
		expect(markup).toContain("Active days");
		expect(markup).toContain("Last 14 days");
		expect(markup).toContain("2026-12-21");
		expect(markup).toContain("Models");
		expect(markup).toContain("openai/gpt");
		expect(markup).toContain("3,500");
		expect(markup).toContain("anthropic/claude");
		expect(markup).toContain("Other");
		expect(markup).toContain("Today by hour");
		expect(markup).toContain("09:00");
		expect(markup).toContain("Open statistics");
	});

	test("shows unavailableReason honestly instead of fabricated charts", () => {
		setLocale("en");
		const reason = "Statistics database has no recorded usage yet";
		const markup = renderToStaticMarkup(
			<UsagePanelView
				usage={sampleUsage({ days: [], models: [], byModel: [], hours: [], unavailableReason: reason })}
				now={NOW}
				onOpenStatistics={() => {}}
			/>,
		);
		expect(markup).toContain("usage-panel-unavailable");
		expect(markup).toContain(reason);
		expect(markup).not.toContain("usage-panel-totals");
		expect(markup).not.toContain("usage-legend");
		expect(markup).toContain("Open statistics");
	});

	test("shows an honest empty state when no reason and no series exist", () => {
		setLocale("en");
		const markup = renderToStaticMarkup(
			<UsagePanelView
				usage={sampleUsage({ days: [], models: [], byModel: [], hours: [] })}
				now={NOW}
				onOpenStatistics={() => {}}
			/>,
		);
		expect(markup).toContain("No token usage has been recorded yet.");
		expect(markup).not.toContain("usage-panel-totals");
	});

	test("shows a query error with retry and keeps Open statistics available", () => {
		setLocale("en");
		const markup = renderToStaticMarkup(
			<UsagePanelView usage={null} loading={false} error="Failed to read usage" onRetry={() => {}} onOpenStatistics={() => {}} />,
		);
		expect(markup).toContain("Failed to read usage");
		expect(markup).toContain("Retry");
		expect(markup).toContain("Open statistics");
	});
});

function fakeClient(
	dashboard: StatsDashboardReadModel,
	receipt: ConfigWriteResult = { applied: true, runtimeEffect: "immediate", message: "Opening dashboard" },
): { client: PagesClient; queries: string[]; commands: string[] } {
	const queries: string[] = [];
	const commands: string[] = [];
	let state: { commands: Record<string, unknown> } = { commands: {} };
	const client = {
		async query(name: string): Promise<unknown> {
			queries.push(name);
			if (name === "stats.dashboard") return dashboard;
			throw new Error(`unexpected query ${name}`);
		},
		async command(name: string): Promise<unknown> {
			commands.push(name);
			const requestId = `req-${commands.length}`;
			state = {
				commands: {
					[requestId]: {
						requestId,
						commandName: name,
						status: "completed",
						result: receipt,
						observedAt: "2026-12-21T10:00:00.000Z",
					},
				},
			};
			return {
				requestId,
				commandName: name,
				status: "local_pending",
				idempotencyKey: "idem-1",
				issuedAt: "2026-12-21T10:00:00.000Z",
			};
		},
		getState: () => state,
		subscribe: () => () => {},
		async bootstrap() {
			return { contractVersion: 2 };
		},
		async close() {},
	};
	return { client: client as unknown as PagesClient, queries, commands };
}

describe("openStatisticsDashboard", () => {
	test("probes stats.dashboard and then asks the Host to open the dashboard", async () => {
		const fake = fakeClient({
			available: true,
			url: "http://127.0.0.1:43147/#/overview?range=all",
		});
		const result = await openStatisticsDashboard(fake.client);
		expect(fake.queries).toEqual(["stats.dashboard"]);
		expect(fake.commands).toEqual(["usage.openDashboard"]);
		expect(result).toEqual({
			ok: true,
			url: "http://127.0.0.1:43147/#/overview?range=all",
			message: "Opening dashboard",
		});
	});

	test("returns the dashboard's unavailable reason without invoking the opener", async () => {
		const fake = fakeClient({
			available: false,
			reason: "The statistics dashboard at http://127.0.0.1:43147 did not answer.",
		});
		const result = await openStatisticsDashboard(fake.client);
		expect(fake.queries).toEqual(["stats.dashboard"]);
		expect(fake.commands).toEqual([]);
		expect(result).toEqual({
			ok: false,
			reason: "The statistics dashboard at http://127.0.0.1:43147 did not answer.",
		});
	});

	test("surfaces a failed open receipt as the real reason", async () => {
		const fake = fakeClient(
			{ available: true, url: "http://127.0.0.1:43147/#/overview?range=all" },
			{ applied: false, runtimeEffect: "immediate", message: "The statistics dashboard is not available." },
		);
		const result = await openStatisticsDashboard(fake.client);
		expect(result).toEqual({
			ok: false,
			url: "http://127.0.0.1:43147/#/overview?range=all",
			reason: "The statistics dashboard is not available.",
		});
	});
});
