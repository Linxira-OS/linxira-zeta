import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import type { InteractiveModeContext } from "@linxiraos/zeta/modes/types";
import { executeBuiltinSlashCommand } from "@linxiraos/zeta/slash-commands/builtin-registry";

beforeEach(async () => {
	resetSettingsForTest();
	await Settings.init({ inMemory: true, overrides: { doubleEscapeAction: "none" } });
});

afterEach(() => {
	resetSettingsForTest();
});

describe("/branch slash command", () => {
	it("opens the branch selector even when double-Escape is disabled", async () => {
		const showTreeSelector = vi.fn();
		const showUserMessageSelector = vi.fn();
		const setText = vi.fn();
		const runtime = {
			ctx: {
				collabGuest: false,
				showTreeSelector,
				showUserMessageSelector,
				composer: { setText },
			} as unknown as InteractiveModeContext,
		};

		expect(await executeBuiltinSlashCommand("/branch", runtime)).toBe(true);
		expect(showUserMessageSelector).toHaveBeenCalledTimes(1);
		expect(showTreeSelector).not.toHaveBeenCalled();
		expect(setText).toHaveBeenCalledWith("");
	});

	it("routes /rewind to the same selector while /tree stays on the tree picker", async () => {
		const showTreeSelector = vi.fn();
		const showUserMessageSelector = vi.fn();
		const setText = vi.fn();
		const runtime = {
			ctx: {
				collabGuest: false,
				showTreeSelector,
				showUserMessageSelector,
				composer: { setText },
			} as unknown as InteractiveModeContext,
		};

		expect(await executeBuiltinSlashCommand("/rewind", runtime)).toBe(true);
		expect(showUserMessageSelector).toHaveBeenCalledTimes(1);
		expect(showTreeSelector).not.toHaveBeenCalled();

		expect(await executeBuiltinSlashCommand("/tree", runtime)).toBe(true);
		expect(showTreeSelector).toHaveBeenCalledTimes(1);
	});

	it("routes /context and /trajectory into the unified Inspect page", async () => {
		const handleContextCommand = vi.fn();
		const handleTrajectoryCommand = vi.fn();
		const setText = vi.fn();
		const runtime = {
			ctx: {
				collabGuest: false,
				handleContextCommand,
				handleTrajectoryCommand,
				composer: { setText },
			} as unknown as InteractiveModeContext,
		};

		expect(await executeBuiltinSlashCommand("/context", runtime)).toBe(true);
		expect(handleContextCommand).toHaveBeenCalledTimes(1);
		expect(setText).toHaveBeenCalledWith("");

		expect(await executeBuiltinSlashCommand("/trajectory", runtime)).toBe(true);
		expect(handleTrajectoryCommand).toHaveBeenCalledTimes(1);
	});
});
