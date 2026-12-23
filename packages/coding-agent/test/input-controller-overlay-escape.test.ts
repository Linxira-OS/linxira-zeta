/**
 * Regression: a key that dismisses a fullscreen overlay must not interrupt the main turn.
 * Native hosts can close a page/sheet and forward the same Escape to the terminal; the
 * composer sees a second Escape after focus returns. Also guards a modal overlay that still
 * owns the screen even if a focus handoff briefly points at the composer.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "bun:test";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { InputController } from "@linxiraos/zeta/modes/controllers/input-controller";
import { SelectorController } from "@linxiraos/zeta/modes/controllers/selector-controller";
import { SessionObserverRegistry } from "@linxiraos/zeta/task/session-observer-registry";
import { initTheme } from "../src/ui/theme/service";
import { attachTerminal, createInteractiveModeContext } from "./helpers/interactive-mode-context";

describe("overlay close Escape leak", () => {
	beforeAll(() => {
		initTheme();
	});

	afterEach(() => {
		vi.restoreAllMocks();
		resetSettingsForTest();
	});

	it("ignores an Escape forwarded right after a hosted overlay closes, then resumes interrupts", async () => {
		await Settings.init({ inMemory: true });
		const abort = vi.fn(async () => {});
		const ctx = createInteractiveModeContext({ session: { isStreaming: true, abort } as never });
		ctx.ensureWorkingRow?.();
		const input = new InputController(ctx);
		input.setupKeyHandlers();
		const term = attachTerminal(ctx, { columns: 120, rows: 40 });
		const interrupt = vi.spyOn(input, "handleInterrupt").mockImplementation(() => {});
		try {
			new SelectorController(ctx).showAgentHub(new SessionObserverRegistry());
			expect(ctx.shell.overlays.open()).toBe(true);
			// The host closes the overlay (as a Tern page close does), returning focus to the composer.
			ctx.shell.overlays.closeAll();
			expect(ctx.shell.focused()).toBe(ctx.composer.field);

			term.press("escape");
			expect(interrupt).not.toHaveBeenCalled();

			const future = Date.now() + 1_000;
			vi.spyOn(Date, "now").mockReturnValue(future);
			term.press("escape");
			expect(interrupt).toHaveBeenCalledTimes(1);
		} finally {
			term.dispose();
			ctx.shell.overlays.closeAll();
		}
	});

	it("consumes Escape at the composer while a fullscreen overlay is still open", async () => {
		await Settings.init({ inMemory: true });
		const ctx = createInteractiveModeContext({
			session: { isStreaming: true, abort: vi.fn(async () => {}) } as never,
		});
		ctx.ensureWorkingRow?.();
		const input = new InputController(ctx);
		input.setupKeyHandlers();
		const term = attachTerminal(ctx, { columns: 120, rows: 40 });
		const interrupt = vi.spyOn(input, "handleInterrupt").mockImplementation(() => {});
		try {
			new SelectorController(ctx).showAgentHub(new SessionObserverRegistry());
			ctx.shell.focus(ctx.composer.field);
			term.press("escape");
			expect(interrupt).not.toHaveBeenCalled();
			expect(ctx.shell.overlays.open()).toBe(true);
		} finally {
			term.dispose();
			ctx.shell.overlays.closeAll();
		}
	});
});
