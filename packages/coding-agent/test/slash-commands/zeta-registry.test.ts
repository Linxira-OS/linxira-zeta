import { describe, expect, test } from "bun:test";
import { getAllSettingDefs } from "../../src/config/settings-defs";
import { createSettingsHost } from "../../src/config/settings-ui";
import { BUILTIN_SLASH_COMMANDS_INTERNAL } from "../../src/slash-commands/builtin-registry";

describe("Zeta builtin surfaces", () => {
	test("registers every Zeta-owned slash command and its lookup is unique", () => {
		const names = BUILTIN_SLASH_COMMANDS_INTERNAL.map(command => command.name);
		for (const name of ["team", "language", "tracking", "ambient", "channels", "2fa"]) {
			expect(names).toContain(name);
		}
		const aliases = BUILTIN_SLASH_COMMANDS_INTERNAL.flatMap(command => [command.name, ...(command.aliases ?? [])]);
		expect(new Set(aliases).size).toBe(aliases.length);
	});

	test("keeps the language setting on the Appearance page", () => {
		const entries = createSettingsHost().entries;
		const language = getAllSettingDefs(entries).find(def => def.path === "language");
		expect(language?.tab).toBe("appearance");
		expect(language?.group).toBe("General");
	});
});
