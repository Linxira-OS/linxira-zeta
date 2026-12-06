import { describe, expect, it, vi } from "bun:test";
import type { InteractiveModeContext } from "@linxiraos/zeta/modes/types";
import { executeBuiltinSlashCommand } from "@linxiraos/zeta/slash-commands/builtin-registry";

function createRuntime() {
	const handleCdCommand = vi.fn(async () => {});
	const showDirectoryPicker = vi.fn(async () => {});
	const showError = vi.fn();
	const setText = vi.fn();
	const addToHistory = vi.fn();
	return {
		handleCdCommand,
		showDirectoryPicker,
		showError,
		runtime: {
			ctx: {
				composer: { setText, addToHistory } as unknown as InteractiveModeContext["composer"],
				showError,
				showDirectoryPicker,
				handleCdCommand,
			} as unknown as InteractiveModeContext,
		},
	};
}

describe("/cd slash command", () => {
	it("routes a path through the workspace switch handler, not /move", async () => {
		const harness = createRuntime();
		const handled = await executeBuiltinSlashCommand("/cd /tmp/project", harness.runtime);
		expect(handled).toBe(true);
		expect(harness.handleCdCommand).toHaveBeenCalledWith("/tmp/project");
	});

	it("opens the folder picker when no path is given", async () => {
		const harness = createRuntime();
		const handled = await executeBuiltinSlashCommand("/cd", harness.runtime);
		expect(handled).toBe(true);
		expect(harness.showDirectoryPicker).toHaveBeenCalled();
		expect(harness.showError).not.toHaveBeenCalled();
	});
});
