import { afterEach, describe, expect, it } from "bun:test";
import { Settings } from "../../src/config/settings";
import { M, setLanguage } from "../../src/i18n";
import {
	buildTuiBuiltinSlashCommands,
	BUILTIN_SLASH_COMMAND_DEFS,
	BUILTIN_SLASH_COMMANDS_INTERNAL,
} from "../../src/slash-commands/builtin-registry";
import { resolveCommandDescription } from "../../src/slash-commands/helpers/description";
import { BUILTIN_DESCRIPTION_ZH } from "../../src/slash-commands/helpers/description-zh";
import type { TuiSlashCommandRuntime } from "../../src/slash-commands/types";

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

	it("localizes the live clear description without hiding its streaming state", () => {
		const session = { isStreaming: false };
		const runtime = { ctx: { session } } as unknown as TuiSlashCommandRuntime;
		const clear = buildTuiBuiltinSlashCommands(runtime).find(command => command.name === "clear");
		setLanguage("zh");
		expect(clear?.getAutocompleteDescription?.()).toBe("清空：丢弃上下文，保留会话");
		session.isStreaming = true;
		expect(clear?.getAutocompleteDescription?.()).toBe("清空：流式输出期间不可用");
		setLanguage("en");
		expect(clear?.getAutocompleteDescription?.()).toBe("Clear: unavailable while streaming");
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

	it("localizes mode command descriptions and autocomplete states under zh", () => {
		const settings = Settings.isolated({});
		const runtime = {
			ctx: {
				session: { getStrategyModeState: () => ({ enabled: false, profiles: [] }) },
				settings,
			},
		} as unknown as TuiSlashCommandRuntime;
		const strategy = buildTuiBuiltinSlashCommands(runtime).find(command => command.name === "strategy")!;
		const fast = BUILTIN_SLASH_COMMANDS_INTERNAL.find(command => command.name === "fast")!;
		const ultrafast = BUILTIN_SLASH_COMMANDS_INTERNAL.find(command => command.name === "ultrafast")!;

		setLanguage("zh");
		expect(resolveCommandDescription(strategy.description, "strategy")).toBe(M.cmdStrategy);
		expect(strategy.getAutocompleteDescription?.()).toBe("策略：关闭");
		expect(resolveCommandDescription(fast.description, fast.name)).toBe(M.cmdFast);
		expect(resolveCommandDescription(ultrafast.description, ultrafast.name)).toBe(
			"在支持的 OpenAI 系列模型上切换 Ultrafast 服务",
		);

		setLanguage("en");
		expect(strategy.getAutocompleteDescription?.()).toBe("Strategy: off");
		expect(resolveCommandDescription(ultrafast.description, ultrafast.name)).toBe(
			"Toggle Ultrafast service on supported OpenAI-family models",
		);
	});
});
