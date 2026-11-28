import { afterEach, describe, expect, it } from "bun:test";
import { setTuiTextSource, tuiText } from "@linxiraos/pi-tui";
import { setLanguage } from "./index";
import { wireTuiTexts } from "./wire-tui";

afterEach(() => {
	setTuiTextSource(undefined);
	setLanguage("en");
});

describe("TUI text wiring", () => {
	it("routes pi-tui fallbacks through the active catalogue", () => {
		setLanguage("zh");
		wireTuiTexts();
		expect(tuiText("cdPickerTitle", "Change directory")).toBe("切换目录");
		expect(tuiText("tip1", "fallback")).not.toBe("fallback");
	});

	it("uses the English catalogue when the language is English", () => {
		setLanguage("en");
		wireTuiTexts();
		expect(tuiText("cdPickerTitle", "fallback")).toBe("Change directory");
	});
});
