/**
 * The open settings window must follow the live catalogue: an upstream sync
 * that captures `entries` or renders from a snapshot would pass static tests
 * and still leave the body English after `/language`.
 */
import { afterEach, describe, expect, it } from "bun:test";
import { createSettingsHost } from "../../src/config/settings-ui";
import { setLanguage } from "../../src/i18n";
import { settingsScreen, setupSettingsWindow } from "../helpers/settings-window";

const setup = setupSettingsWindow();

const description = (path: string): string | undefined =>
	createSettingsHost().entries.find(entry => entry.path === path)?.ui?.description;

afterEach(() => setLanguage("en"));

describe("settings language switching", () => {
	it("redraws the open window from the live catalogue in both directions", () => {
		const term = setup();
		const english = settingsScreen(term);
		expect(english).toContain("General");
		expect(english).toContain("Dark Theme");

		setLanguage("zh");
		const chinese = settingsScreen(term);
		expect(chinese).toContain("通用");
		expect(chinese).toContain("深色主题");
		expect(chinese).not.toContain("General");
		expect(chinese).not.toContain("Dark Theme");
		expect(description("theme.dark")).toContain("深色背景");

		setLanguage("en");
		const restored = settingsScreen(term);
		expect(restored).toContain("General");
		expect(restored).toContain("Dark Theme");
		expect(restored).not.toContain("通用");
		expect(description("theme.dark")).toContain("dark background");
	});
});
