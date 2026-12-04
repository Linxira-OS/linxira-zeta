import { describe, expect, test } from "bun:test";
import { checkGuide } from "./check-i18n-guide";

describe("localization guide guard", () => {
	test("accepts a guide carrying both runtimes and the new-locale anchors", () => {
		const outcome = checkGuide(
			[
				"# Localization and generated-text contribution guide",
				"## 6. Add a new locale end to end",
				"## 6.3 Terminal / TSP catalogue",
				"## 6.4 Cross-runtime consistency",
				"## 7. Review checklist",
				"ZetaLanguage LANGUAGE_TAGS CATALOGUES normalize",
				"packages/coding-agent/src/i18n/index.ts",
				"terminal/frontend/i18n/index.ts Locale dictionaries detectLocale",
				"term-model.ts SetConfigOption",
				"check-i18n-consistency.ts terminal/frontend/i18n/index.test.ts",
			].join("\n"),
		);
		expect(outcome).toEqual({ missing: [], exitCode: 0 });
	});

	test("names every missing anchor instead of failing silently", () => {
		const outcome = checkGuide("# unrelated guide");
		expect(outcome.exitCode).toBe(1);
		expect(outcome.missing).toContain("## 6. Add a new locale end to end");
		expect(outcome.missing).toContain("terminal/frontend/i18n/index.ts");
		expect(outcome.missing).toContain("term-model.ts");
	});
});
