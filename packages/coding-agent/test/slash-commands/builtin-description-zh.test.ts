import { afterEach, describe, expect, it } from "bun:test";
import { setLanguage } from "../../src/i18n";
import { BUILTIN_SLASH_COMMAND_DEFS, BUILTIN_SLASH_COMMANDS_INTERNAL } from "../../src/slash-commands/builtin-registry";
import { resolveCommandDescription } from "../../src/slash-commands/helpers/description";
import { BUILTIN_DESCRIPTION_ZH } from "../../src/slash-commands/helpers/description-zh";

afterEach(() => setLanguage("en"));

describe("builtin slash descriptions", () => {
	it("localizes a plain description under zh and restores English", () => {
		const command = BUILTIN_SLASH_COMMANDS_INTERNAL.find(candidate => candidate.name === "hotkeys")!;
		expect(typeof command.description).toBe("string");
		setLanguage("zh");
		expect(resolveCommandDescription(command.description, command.name)).toBe(BUILTIN_DESCRIPTION_ZH.hotkeys);
		setLanguage("en");
		expect(resolveCommandDescription(command.description, command.name)).toBe("Show all keyboard shortcuts");
	});

	it("covers every visible builtin whose description is still a plain string", () => {
		const missing = BUILTIN_SLASH_COMMANDS_INTERNAL.filter(
			command =>
				command.hidden !== true &&
				typeof command.description === "string" &&
				!(command.name in BUILTIN_DESCRIPTION_ZH),
		).map(command => command.name);
		expect(missing).toEqual([]);
	});

	it("does not leak an English subcommand sentence into the Chinese menu", () => {
		const parent = BUILTIN_SLASH_COMMANDS_INTERNAL.find(command => command.name === "session")!;
		const subcommand = parent.subcommands!.find(item => typeof item.description === "string")!;
		const description = subcommand.description as string;
		setLanguage("zh");
		expect(resolveCommandDescription(description, `${parent.name} ${subcommand.name}`)).toBe("");
		setLanguage("en");
		expect(resolveCommandDescription(description, `${parent.name} ${subcommand.name}`)).toBe(description);
	});

	it("does not list hidden builtins in the TUI picker", () => {
		const listed = new Set(BUILTIN_SLASH_COMMAND_DEFS.map(command => command.name));
		expect(listed.has("initzetateam")).toBe(false);
		expect(listed.has("teamworker")).toBe(false);
		expect(listed.has("team")).toBe(true);
	});
});
