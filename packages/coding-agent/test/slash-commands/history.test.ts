import { describe, expect, it, vi } from "bun:test";
import type { InteractiveModeContext } from "@linxiraos/zeta/modes/types";
import { executeBuiltinSlashCommand } from "@linxiraos/zeta/slash-commands/builtin-registry";

function createRuntime(openInspect: ((tab: string) => void) | undefined) {
	const setText = vi.fn();
	const showSessionSelector = vi.fn();
	return {
		setText,
		showSessionSelector,
		runtime: {
			ctx: {
				composer: { setText } as unknown as InteractiveModeContext["composer"],
				...(openInspect === undefined ? { showSessionSelector } : { openInspect }),
			} as unknown as InteractiveModeContext,
		},
	};
}

describe("/history slash command", () => {
	it("opens Session history on its Sessions tab", async () => {
		const openInspect = vi.fn();
		const harness = createRuntime(openInspect);

		const handled = await executeBuiltinSlashCommand("/history", harness.runtime);

		expect(handled).toBe(true);
		expect(harness.setText).toHaveBeenCalledWith("");
		expect(openInspect).toHaveBeenCalledWith("sessions");
	});

	it("falls back to the standalone session picker when no page exists", async () => {
		const harness = createRuntime(undefined);

		await executeBuiltinSlashCommand("/history", harness.runtime);

		expect(harness.showSessionSelector).toHaveBeenCalledTimes(1);
	});
});
