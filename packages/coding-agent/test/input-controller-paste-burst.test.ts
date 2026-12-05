/**
 * Input that arrives with or right after a paste:
 * - a menu-sized paste whose stdin read also carries Enter (the driver marks that key
 *   `afterPaste`) is staged as a chip and submitted instead of opening the large-paste menu;
 * - keys typed while an image paste is still landing wait for it and replay in order, so an
 *   Enter right after Ctrl+V submits with the image attached.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "bun:test";
import { isSettingsInitialized, Settings } from "@linxiraos/zeta/config/settings";
import { ExtensionUiController } from "@linxiraos/zeta/modes/controllers/extension-ui-controller";
import { InputController } from "@linxiraos/zeta/modes/controllers/input-controller";
import type { InteractiveModeContext } from "@linxiraos/zeta/modes/types";
import { bubbleEvent } from "@linxiraos/pi-tui/dispatch";
import { currentTheme, setCurrentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { initTheme } from "../src/ui/theme/service";
import { attachTerminal, createInteractiveModeContext } from "./helpers/interactive-mode-context";

const PNG_1X1 = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
	"base64",
);

const restoreTheme = currentTheme();

afterAll(() => {
	setCurrentTheme(restoreTheme);
});

beforeAll(async () => {
	initTheme();
	if (!isSettingsInitialized()) await Settings.init({ inMemory: true });
});

afterEach(() => {
	vi.restoreAllMocks();
});

function setup(readImage: () => Promise<{ data: Uint8Array; mimeType: string } | null> = async () => null) {
	const ctx = createInteractiveModeContext({
		settings: Settings.isolated({ "paste.largeMenuThreshold": 20, "images.autoResize": false }),
		session: { prewarmModelConnection: () => {} },
	});
	const submitted: string[] = [];
	const controller = new InputController(ctx, {
		readImage: readImage as never,
		readText: async () => "",
		readMacFileUrls: async () => [],
		isTerminalLocal: () => true,
	});
	controller.setupKeyHandlers();
	ctx.composer.onSubmit = text => {
		submitted.push(text);
	};
	const term = attachTerminal(ctx);
	return { ctx, term, controller, submitted };
}

const LARGE = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n");

function enter(ctx: InteractiveModeContext, afterPaste: boolean): void {
	ctx.shell.input({
		type: "key",
		key: { id: "enter", kind: "press", raw: "\r", ...(afterPaste ? { afterPaste } : {}) },
	});
}

describe("paste then Enter in one read", () => {
	it("stages the paste and submits it without the large-paste menu", async () => {
		const { ctx, term, submitted } = setup();
		term.paste(LARGE);
		enter(ctx, true);
		await Promise.resolve();
		expect(ctx.showHookSelector).not.toHaveBeenCalled();
		// The chip is staged with the space after it, as a typed chip is.
		expect(submitted).toEqual([`${LARGE} `]);
	});

	it("opens the menu when Enter comes in a later read", async () => {
		const { ctx, term, submitted } = setup();
		const menu = new ExtensionUiController(ctx);
		const opened = vi.spyOn(ctx, "showHookSelector").mockImplementation((...args) => menu.showHookSelector(...args));
		term.paste(LARGE);
		await Promise.resolve();
		expect(opened).toHaveBeenCalledTimes(1);
		// The open menu takes the Enter: it picks the first action instead of submitting the draft.
		enter(ctx, false);
		expect(await opened.mock.results[0]?.value).toBe("Attach as a wrapped block");
		expect(submitted).toEqual([]);
	});
});

describe("an image the terminal pastes (OSC 5522)", () => {
	/** One kitty OSC 5522 packet through the shell, as the terminal driver delivers it. */
	function osc(ctx: InteractiveModeContext, metadata: string, payload?: string): void {
		ctx.shell.input({
			type: "osc",
			raw: `\x1b]5522;type=read:${metadata}${payload === undefined ? "" : `;${payload}`}\x1b\\`,
		});
	}

	const imageMime = Buffer.from("image/png", "utf8").toString("base64");

	it("shows its chip while the bytes arrive, keeps typing, and holds Enter and what follows until it lands", async () => {
		const { ctx, term, submitted } = setup();
		osc(ctx, "status=OK");
		osc(ctx, `status=DATA:mime=${imageMime}`);
		osc(ctx, "status=DONE");
		const [chip] = ctx.composer.chips();
		expect(chip).toBeDefined();
		expect(ctx.composer.attachmentProgress(chip!)).toBeNull();

		term.type("hi");
		expect(ctx.composer.text()).toBe(`${chip!.label} hi`);
		enter(ctx, false);
		term.type("x");
		expect(submitted).toEqual([]);
		const attached = ctx.composer.whenAttached();

		osc(ctx, `status=DATA:mime=${imageMime}`, PNG_1X1.toString("base64"));
		osc(ctx, "status=DONE");
		await attached;
		expect(submitted).toHaveLength(1);
		expect(submitted[0]).toMatch(/^\[Image #1, \d+x\d+\] hi$/);
		// The key typed after Enter starts the next draft.
		expect(ctx.composer.text()).toBe("x");
	});

	it("removes the chip and marker when the read fails, submitting only the typing", async () => {
		const { ctx, term, submitted } = setup();
		osc(ctx, "status=OK");
		osc(ctx, `status=DATA:mime=${imageMime}`);
		osc(ctx, "status=DONE");
		expect(ctx.composer.chips()).toHaveLength(1);
		term.type("hi");
		enter(ctx, false);
		osc(ctx, "status=EIO");
		await ctx.composer.whenAttached();
		expect(ctx.composer.chips()).toEqual([]);
		expect(ctx.composer.pendingImages).toEqual([]);
		expect(submitted).toEqual(["hi"]);
	});
});

describe("keys typed during an image paste", () => {
	it.each(["Enter", "the send button"])("waits for the image before submitting with %s", async action => {
		const { promise: gate, resolve: release } = Promise.withResolvers<void>();
		const { ctx, term, submitted } = setup(async () => {
			await gate;
			return { data: new Uint8Array(PNG_1X1), mimeType: "image/png" };
		});
		term.paste("");
		term.type("hi");
		if (action === "Enter") enter(ctx, false);
		else bubbleEvent([ctx.composer.node], { type: "action", key: "send", act: "submit", mods: [] });
		expect(ctx.composer.text()).toBe("");
		expect(submitted).toEqual([]);

		release();
		for (let i = 0; i < 200 && submitted.length === 0; i++) await Bun.sleep(5);
		expect(submitted[0]).toMatch(/^\[Image #1[^\]]*\] hi$/);
		// The submission carries the image the paste attached.
		expect(ctx.composer.pendingImages).toHaveLength(1);
		expect(ctx.composer.text()).toBe("");
	});
});
