import { describe, expect, it } from "bun:test";
import { orderedSettings } from "@linxiraos/zeta/config/all-settings";
import { getPathsForTab, getUi, hasUi } from "@linxiraos/zeta/config/settings-schema";
import { createSettingsHost } from "@linxiraos/zeta/config/settings-ui";

describe("tool activity settings", () => {
	it("exposes display.toolActivity once and drops the legacy boolean", () => {
		const ordered = orderedSettings();
		expect(ordered.filter(setting => setting.id === "display.toolActivity")).toHaveLength(1);
		expect(ordered.some(setting => setting.id === "display.hideToolActivity")).toBe(false);
		expect(getUi("display.toolActivity")?.tab).toBe("appearance");
		expect(hasUi("display.hideToolActivity")).toBe(false);

		const appearance = getPathsForTab("appearance");
		expect(appearance.filter(path => path === "display.toolActivity")).toHaveLength(1);
		expect(appearance).not.toContain("display.hideToolActivity");

		const entries = createSettingsHost().entries;
		expect(entries.filter(entry => entry.path === "display.toolActivity")).toHaveLength(1);
		expect(entries.some(entry => entry.path === "display.hideToolActivity")).toBe(false);
	});
});
