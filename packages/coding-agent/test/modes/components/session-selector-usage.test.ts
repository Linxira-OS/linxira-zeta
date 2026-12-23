import { afterAll, describe, expect, it } from "bun:test";
import type { SessionSelectorEntry } from "@linxiraos/zeta/modes/view-model/overlays/session-selector";
import { emptyProjectUsageSummary, type ProjectUsageSummary } from "@linxiraos/zeta/resume/project-usage";
import { currentTheme, setCurrentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { mountSessionSelector, sessionEntry } from "../../helpers/session-selector";

const restoreTheme = currentTheme();
afterAll(() => setCurrentTheme(restoreTheme));

async function settle(): Promise<void> {
	for (let i = 0; i < 6; i++) await Promise.resolve();
}

const READY: ProjectUsageSummary = {
	status: "ready",
	requests: 3,
	inputTokens: 600_000,
	outputTokens: 100_000,
	cacheReadTokens: 300_000,
	cacheWriteTokens: 0,
	totalTokens: 1_200_000,
	cacheHitRate: 300_000 / 900_000,
	cost: 1.234,
	unpricedRequests: 0,
	pricing: "priced",
	topModels: [
		{
			provider: "anthropic",
			model: "claude-sonnet-4-5",
			input: 800_000,
			cacheRead: 200_000,
			totalTokens: 700_000,
			cacheHitRate: 0.2,
		},
		{
			provider: "openai",
			model: "gpt-5",
			input: 100_000,
			cacheRead: 100_000,
			totalTokens: 300_000,
			cacheHitRate: 0.5,
		},
		{
			provider: "google",
			model: "gemini-2.5-pro",
			input: 50_000,
			cacheRead: 0,
			totalTokens: 200_000,
			cacheHitRate: 0,
		},
	],
};

function sessions(): SessionSelectorEntry[] {
	return [
		sessionEntry("alpha", "Alpha session", "2024-01-03T00:00:00Z"),
		sessionEntry("beta", "Beta session", "2024-01-02T00:00:00Z"),
	];
}

describe("session selector project usage strip", () => {
	it("renders the four project metrics in the folder scope", async () => {
		const seen: string[][] = [];
		const picker = mountSessionSelector({
			sessions: sessions(),
			projectUsageLoader: async entries => {
				seen.push(entries.map(entry => entry.id));
				return READY;
			},
		});
		try {
			await settle();
			const rendered = picker.screen();
			expect(seen).toEqual([["alpha", "beta"]]);
			expect(rendered).toContain("Tokens 1.2M");
			expect(rendered).toContain("Cache hit 33.3%");
			expect(rendered).toContain("Est. cost ~$1.23");
			expect(rendered).toContain("Top models");
			expect(rendered).toContain("claude-sonnet-4-5 58.3%");
			expect(rendered).toContain("gpt-5 25.0%");
			expect(rendered).toContain("gemini-2.5-pro 16.7%");
			expect(rendered).toContain("━━━━");
			// The strip sits above the key hints.
			const lines = rendered.split("\n");
			const metricsRow = lines.findIndex(line => line.includes("Est. cost"));
			const hintsRow = lines.findIndex(line => line.includes("select · "));
			expect(metricsRow).toBeGreaterThanOrEqual(0);
			expect(hintsRow).toBeGreaterThan(metricsRow);
		} finally {
			picker.term.dispose();
		}
	});

	it("hides the strip in all-projects scope and restores it in folder scope", async () => {
		const picker = mountSessionSelector({
			sessions: sessions(),
			projectUsageLoader: async () => READY,
			loadAllSessions: async () => ({
				sessions: [
					...sessions(),
					sessionEntry("other", "Other project", "2024-01-01T00:00:00Z", { cwd: "/elsewhere" }),
				],
			}),
		});
		try {
			await settle();
			expect(picker.screen()).toContain("Est. cost");
			picker.press("tab");
			await settle();
			const all = picker.screen();
			expect(all).toContain("(all projects)");
			expect(all).not.toContain("Est. cost");
			expect(all).not.toContain("Top models");
			expect(all).not.toContain("Tokens 1.2M");
			picker.press("tab");
			await settle();
			expect(picker.screen()).toContain("Est. cost");
		} finally {
			picker.term.dispose();
		}
	});

	it("shows N/A for unpriced project usage instead of $0.00", async () => {
		const picker = mountSessionSelector({
			sessions: sessions(),
			projectUsageLoader: async () => ({
				...READY,
				cost: 0,
				unpricedRequests: 3,
				pricing: "unpriced",
			}),
		});
		try {
			await settle();
			const rendered = picker.screen();
			expect(rendered).toContain("Est. cost N/A");
			expect(rendered).not.toContain("$0.00");
		} finally {
			picker.term.dispose();
		}
	});

	it("shows empty, indexing and unavailable states without fake metrics", async () => {
		for (const [summary, text] of [
			[emptyProjectUsageSummary("empty"), "No usage recorded for this project yet"],
			[emptyProjectUsageSummary("indexing"), "Indexing usage…"],
			[emptyProjectUsageSummary("unavailable"), "Usage unavailable"],
		] as const) {
			const picker = mountSessionSelector({
				sessions: sessions(),
				projectUsageLoader: async () => summary,
			});
			try {
				await settle();
				const rendered = picker.screen();
				expect(rendered).toContain(text);
				expect(rendered).not.toContain("Est. cost");
				expect(rendered).not.toContain("Tokens 0");
			} finally {
				picker.term.dispose();
			}
		}
	});
});
