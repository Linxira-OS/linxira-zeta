import { afterEach, describe, expect, it } from "bun:test";
import { setLanguage } from "../../../src/i18n";
import { tipPool, welcomeTip } from "../../../src/ui/welcome/tips";

afterEach(() => setLanguage("en"));

describe("welcome tips language", () => {
	it("uses the Chinese pool under zh and restores the English pool", () => {
		setLanguage("zh");
		const chinese = tipPool(false);
		expect(chinese.length).toBeGreaterThan(0);
		expect(chinese.every(tip => /[\u4e00-\u9fff]/.test(tip))).toBe(true);
		expect(welcomeTip({ nagRoll: 0.9, tipRoll: 0.37, preset: "nerd", tern: false })).toMatch(/[\u4e00-\u9fff]/);

		setLanguage("en");
		const english = tipPool(false);
		expect(english).toHaveLength(chinese.length);
		expect(english.some(tip => /[\u4e00-\u9fff]/.test(tip))).toBe(false);
	});

	it("localizes the nerd-font nag", () => {
		setLanguage("zh");
		expect(welcomeTip({ nagRoll: 0, tipRoll: 0, preset: "unicode", tern: false })).toContain("Nerd Font");
	});
});
