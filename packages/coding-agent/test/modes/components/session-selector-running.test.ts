import { afterAll, describe, expect, it } from "bun:test";
import type { SessionSelectorEntry } from "@linxiraos/zeta/modes/view-model/overlays/session-selector";
import { currentTheme, setCurrentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { mountSessionSelector, sessionEntry } from "../../helpers/session-selector";

const restoreTheme = currentTheme();
afterAll(() => setCurrentTheme(restoreTheme));

describe("session selector running state", () => {
	it("renders an animated running indicator and stops the selected conversation", async () => {
		const stopped: SessionSelectorEntry[] = [];
		const picker = mountSessionSelector({
			sessions: [
				sessionEntry("active", "Active", "2024-01-03T00:00:00Z", { status: "running" }),
				sessionEntry("idle", "Idle", "2024-01-02T00:00:00Z", { status: "complete" }),
			],
			onStop: async session => {
				stopped.push(session);
			},
		});
		try {
			const rendered = picker.screen();
			expect(rendered).toMatch(/[◐◓◑◒] running/);
			picker.press("S");
			await Promise.resolve();
			expect(stopped.map(session => session.id)).toEqual(["active"]);
		} finally {
			picker.term.dispose();
		}
	});

	it("shows live/ended dots separately from busy activity and opens the live roster", async () => {
		const picker = mountSessionSelector({
			sessions: [
				sessionEntry("live-idle", "Live idle", "2024-01-03T00:00:00Z", {
					liveness: "live",
					activity: "idle",
					liveSource: "local-lease",
				}),
				sessionEntry("ended", "Ended", "2024-01-02T00:00:00Z", { liveness: "dead" }),
			],
			liveAgents: [
				{
					id: "peer",
					address: "ws/peer",
					role: "main",
					status: "running",
					local: false,
					workspaceAlias: "device-b",
				},
			],
		});
		try {
			const rendered = picker.screen();
			expect(rendered).toContain("● Live idle");
			expect(rendered).toContain("○ Ended");
			expect(rendered).not.toMatch(/[◐◓◑◒] running/);
			expect(rendered).toMatch(/L .*2 live/);
			picker.press("L");
			const roster = picker.screen();
			expect(roster).toContain("● 2 live");
			expect(roster).toContain("Live idle");
			expect(roster).toContain("peer");
			picker.press("escape");
			expect(picker.screen()).toContain("Live idle");
		} finally {
			picker.term.dispose();
		}
	});

	it("asks for confirmation before stopping a turn with multiple attached clients", async () => {
		const stopped: SessionSelectorEntry[] = [];
		const picker = mountSessionSelector({
			sessions: [
				sessionEntry("active", "Active", "2024-01-03T00:00:00Z", {
					liveness: "live",
					activity: "running",
					liveClientCount: 2,
				}),
			],
			onStop: async session => {
				stopped.push(session);
			},
		});
		try {
			picker.press("S");
			await Promise.resolve();
			expect(stopped).toHaveLength(0);
			expect(picker.screen()).toContain("Active · 2 clients");
			picker.press("S");
			await Promise.resolve();
			await Promise.resolve();
			expect(stopped.map(session => session.id)).toEqual(["active"]);
		} finally {
			picker.term.dispose();
		}
	});
});
