import { afterEach, describe, expect, test } from "bun:test";
import { setLanguage } from "../../src/i18n";
import { getAllSettingDefs } from "../../src/config/settings-defs";
import { createSettingsHost } from "../../src/config/settings-ui";
import { BUILTIN_SLASH_COMMANDS_INTERNAL } from "../../src/slash-commands/builtin-registry";

describe("Zeta builtin surfaces", () => {
	afterEach(() => setLanguage("en"));
	test("registers every Zeta-owned slash command and its lookup is unique", () => {
		const names = BUILTIN_SLASH_COMMANDS_INTERNAL.map(command => command.name);
		for (const name of ["team", "language", "tracking", "ambient", "channels", "2fa"]) {
			expect(names).toContain(name);
		}
		const aliases = BUILTIN_SLASH_COMMANDS_INTERNAL.flatMap(command => [command.name, ...(command.aliases ?? [])]);
		expect(new Set(aliases).size).toBe(aliases.length);
	});

	test("keeps every builtin description renderable in Chinese", () => {
		setLanguage("zh");
		const names = BUILTIN_SLASH_COMMANDS_INTERNAL.map(command => command.name);
		expect(names.length).toBeGreaterThan(0);
		for (const command of BUILTIN_SLASH_COMMANDS_INTERNAL) {
			expect(() => command.description).not.toThrow();
			for (const subcommand of command.subcommands ?? []) {
				expect(() => subcommand.description).not.toThrow();
			}
		}
	});

	test("keeps the language setting on the Appearance page", () => {
		const entries = createSettingsHost().entries;
		const language = getAllSettingDefs(entries).find(def => def.path === "language");
		expect(language?.tab).toBe("appearance");
		expect(language?.group).toBe("General");
	});
});
