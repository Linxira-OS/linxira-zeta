import { afterAll, describe, expect, it } from "bun:test";
import type { SessionSelectorEntry } from "@linxiraos/zeta/modes/view-model/overlays/session-selector";
import type { ProjectUsageSummary } from "@linxiraos/zeta/resume/project-usage";
import type { SessionSelectorProps } from "../../../src/ui/overlays/pickers/session-selector";
import { type MountedSessionSelector, mountSessionSelector, sessionEntry } from "../../helpers/session-selector";
import { currentTheme, setCurrentTheme } from "@linxiraos/pi-tui/theme/runtime";

const restoreTheme = currentTheme();
afterAll(() => setCurrentTheme(restoreTheme));

const USAGE: ProjectUsageSummary = {
	status: "ready",
	requests: 1,
	inputTokens: 10_000,
	outputTokens: 1_000,
	cacheReadTokens: 5_000,
	cacheWriteTokens: 0,
	totalTokens: 16_000,
	cacheHitRate: 5_000 / 15_000,
	cost: 0.42,
	unpricedRequests: 0,
	pricing: "priced",
	topModels: [
		{ provider: "prov", model: "model-a", input: 10_000, cacheRead: 5_000, totalTokens: 16_000, cacheHitRate: 1 / 3 },
	],
};

// Titled sessions are the tallest item (title + preview + metadata + blank), so they are the
// worst case for the window.
function makeTitledSessions(count: number): SessionSelectorEntry[] {
	return Array.from({ length: count }, (_, i) =>
		sessionEntry(`id-${i}`, `TITLE_${i}`, new Date(Date.UTC(2024, 0, 1) - i * 60_000).toISOString(), {
			path: `/work/TITLE_${i}.jsonl`,
		}),
	);
}

function makeSelector(
	rows: number,
	currentSessionPath?: string,
	extra: Partial<SessionSelectorProps> = {},
): MountedSessionSelector {
	const sessions = makeTitledSessions(50);
	return mountSessionSelector(
		{ sessions, ...(currentSessionPath ? { currentSessionPath } : {}), ...extra },
		{ columns: 80, rows },
	);
}

/** Titles of the session rows on screen. */
function visibleTitles(picker: MountedSessionSelector): string[] {
	return [...picker.screen().matchAll(/TITLE_\d+/g)].map(match => match[0]);
}

describe("session selector viewport", () => {
	it("shows at least two entries and grows the window with the viewport", () => {
		const smallPicker = makeSelector(24);
		const small = visibleTitles(smallPicker).length;
		smallPicker.term.dispose();
		const largePicker = makeSelector(44);
		const large = visibleTitles(largePicker).length;
		largePicker.term.dispose();
		expect(small).toBeGreaterThanOrEqual(2);
		expect(large).toBeGreaterThan(small);
	});

	it("opens with a pre-selected current session in the window, with its neighbours", () => {
		const picker = makeSelector(24, "/work/TITLE_10.jsonl");
		try {
			const visible = visibleTitles(picker);
			expect(visible).toContain("TITLE_10");
			expect(visible).toContain("TITLE_9");
			expect(visible).toContain("TITLE_11");
		} finally {
			picker.term.dispose();
		}
	});

	it("reserves footer rows for the usage strip while keeping the frame within the viewport", async () => {
		const plain = makeSelector(24);
		const plainVisible = visibleTitles(plain).length;
		plain.term.dispose();

		const withUsage = makeSelector(24, undefined, {
			fillHeight: true,
			projectUsageLoader: async () => USAGE,
		});
		try {
			for (let i = 0; i < 6; i++) await Promise.resolve();
			const screen = withUsage.screen().split("\n");
			const visible = visibleTitles(withUsage);
			expect(screen).toHaveLength(24);
			expect(screen.some(row => row.includes("Tokens 16K"))).toBe(true);
			expect(screen.some(row => row.includes("Top models"))).toBe(true);
			expect(screen.at(-1)).toStartWith("╰");
			const hints = screen.findIndex(row => row.includes("select · "));
			expect(hints).toBeGreaterThanOrEqual(0);
			expect(hints).toBeLessThan(23);
			expect(visible.length).toBeLessThan(plainVisible);
			expect(visible.length).toBeGreaterThanOrEqual(2);
		} finally {
			withUsage.term.dispose();
		}
	});
});
