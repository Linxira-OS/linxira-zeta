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
});
