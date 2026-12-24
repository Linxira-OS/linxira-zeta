/**
 * One vocabulary per setting: switching the language translates a setting's
 * row label, every choice its menu lists, and the value its row shows — the
 * row never keeps the raw English token beside a Chinese label.
 *
 * The invariant, stated testably: for any panel row and any choice value `v`
 * the host has a translation for, the label on the row's current value, the
 * label in the menu and the setting's own `ZH_OPTION_TEXTS` entry are the same
 * string; a value with no translation keeps its raw token in every surface.
 */
import { afterEach, describe, expect, it } from "bun:test";
import { settings } from "../../src/config/settings";
import { getAllSettingDefs, type EnumSettingDef, type SubmenuSettingDef } from "../../src/config/settings-defs";
import { createSettingsHost } from "../../src/config/settings-ui";
import { ZH_OPTION_TEXTS } from "../../src/config/settings-zh";
import { setLanguage } from "../../src/i18n";
import { cfgDisplayToolActivity, cfgSteeringMode } from "../../src/modes/settings";
import type { TestTerminal } from "@linxiraos/pi-tui/testing/terminal";
import { settingsScreen, setupSettingsWindow } from "../helpers/settings-window";

const setup = setupSettingsWindow();
afterEach(() => setLanguage("en"));

/** A CJK ideograph: a translated label carries one, a raw token does not. */
const CJK = /[\u3400-\u9fff]/;

const defFor = (path: string) => getAllSettingDefs(createSettingsHost().entries).find(def => def.path === path);

/** The drawn row holding `label` (frame and padding stripped), or "". */
function row(term: TestTerminal, label: string): string {
	const line = settingsScreen(term)
		.split("\n")
		.find(candidate => candidate.includes(label) && !candidate.includes("🔍"));
	return (line ?? "").replaceAll("│", "").trim();
}

describe("settings zh vocabulary", () => {
	it("labels display.toolActivity's row value and menu from one translation", () => {
		setLanguage("zh");
		const def = defFor("display.toolActivity") as SubmenuSettingDef;
		expect(def.label).toBe("工具活动");
		expect(def.options.map(option => option.label)).toEqual(["详细", "简洁", "隐藏"]);

		const term = setup();
		term.type("toolActivity");
		expect(row(term, "工具活动")).toContain("详细");

		// The menu lists the same words the row shows, not the stored tokens.
		term.press("enter");
		const menu = settingsScreen(term);
		for (const label of ["详细", "简洁", "隐藏"]) expect(menu).toContain(label);
		expect(menu).not.toContain("concise");

		// Picking 简洁 stores the raw token and the row keeps showing the label.
		term.press("down");
		term.press("enter");
		expect(cfgDisplayToolActivity.get(settings)).toBe("concise");
		expect(row(term, "工具活动")).toContain("简洁");

		// The same open window follows the language back to the English label.
		setLanguage("en");
		expect(row(term, "Tool Activity")).toContain("Concise");
	});

	it("labels enum settings' choices and row values, and cycles their raw tokens", () => {
		setLanguage("zh");
		for (const [path, label, current] of [
			["steeringMode", "引导模式", "逐条"],
			["edit.mode", "编辑模式", "行哈希替换"],
		] as const) {
			const def = defFor(path) as EnumSettingDef;
			expect(def.type).toBe("enum");
			expect(def.label).toBe(label);
			const choices = def.options ?? [];
			expect(choices.map(choice => choice.value)).toEqual([...def.values]);
			expect(choices.every(choice => CJK.test(choice.label))).toBe(true);

			const term = setup();
			term.type(label);
			expect(row(term, label)).toContain(current);
		}

		// Enter still cycles the stored value; only the text it shows is translated.
		const term = setup();
		term.type("引导模式");
		term.press("enter");
		expect(cfgSteeringMode.get(settings)).toBe("all");
		expect(row(term, "引导模式")).toContain("全部");
	});

	it("restores English labels and raw values when the language switches back", () => {
		setLanguage("en");
		expect(defFor("display.toolActivity")?.label).toBe("Tool Activity");
		const steering = defFor("steeringMode") as EnumSettingDef;
		expect(steering.label).toBe("Steering Mode");
		expect(steering.options).toBeUndefined();

		const term = setup();
		term.type("toolActivity");
		expect(row(term, "Tool Activity")).toContain("Detailed");

		const enumTerm = setup();
		enumTerm.type("steeringMode");
		expect(row(enumTerm, "Steering Mode")).toContain("one-at-a-time");
	});

	it("resolves every choice label a translation exists for from that translation", () => {
		setLanguage("zh");
		const mismatched: string[] = [];
		for (const def of getAllSettingDefs(createSettingsHost().entries)) {
			if (def.type !== "enum" && def.type !== "submenu") continue;
			for (const option of def.options ?? []) {
				const texts = ZH_OPTION_TEXTS[`${def.path}::${option.value}`];
				if (texts && option.label !== texts.label) mismatched.push(`${def.path}::${option.value}`);
			}
		}
		expect(mismatched).toEqual([]);
	});
});
