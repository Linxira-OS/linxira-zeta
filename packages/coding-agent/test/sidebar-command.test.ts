import { describe, expect, it, vi } from "bun:test";
import { Settings } from "@linxiraos/zeta/config/settings";
import { cfgTuiSidebar } from "@linxiraos/zeta/modes/settings";
import { toggleSidebarSetting } from "@linxiraos/zeta/slash-commands/builtin-control";
import { lookupBuiltinSlashCommand } from "@linxiraos/zeta/slash-commands/builtin-registry";
import type { TuiSlashCommandRuntime } from "@linxiraos/zeta/slash-commands/types";

describe("/sidebar", () => {
	it("defaults to visible and persists both toggle directions", () => {
		const settings = Settings.isolated();

		expect(cfgTuiSidebar.get(settings)).toBe(true);
		expect(toggleSidebarSetting(settings)).toBe(false);
		expect(cfgTuiSidebar.get(settings)).toBe(false);
		expect(toggleSidebarSetting(settings)).toBe(true);
		expect(cfgTuiSidebar.get(settings)).toBe(true);
	});

	it("is registered and toggles the persisted setting from the TUI handler", async () => {
		const settings = Settings.isolated();
		const setText = vi.fn();
		const command = lookupBuiltinSlashCommand("sidebar");
		expect(command?.handleTui).toBeDefined();

		await command!.handleTui!(
			{ name: "sidebar", args: "", text: "/sidebar" },
			{ ctx: { settings, composer: { setText } } } as unknown as TuiSlashCommandRuntime,
		);

		expect(setText).toHaveBeenCalledWith("");
		expect(cfgTuiSidebar.get(settings)).toBe(false);
	});
});
