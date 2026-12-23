import { describe, expect, it, vi } from "bun:test";
import type { Browser, Page } from "puppeteer-core";
import { renderPlanToPng } from "../../src/channels/plan-image";
import type { LaunchHeadlessResult } from "@linxiraos/zeta/tools/browser/launch";

function fakeBrowser(
	options: { screenshot?: () => Promise<Uint8Array>; close?: () => Promise<void>; pid?: number } = {},
): Browser {
	const page = {
		setContent: async () => undefined,
		screenshot: options.screenshot ?? (async () => new Uint8Array([137, 80, 78, 71])),
	} as unknown as Page;
	return {
		newPage: async () => page,
		close: options.close ?? (async () => undefined),
		process: () => (options.pid === undefined ? null : { pid: options.pid }),
	} as unknown as Browser;
}

function launchResult(browser: Browser, extra: Partial<LaunchHeadlessResult> = {}): LaunchHeadlessResult {
	return { browser, wsEndpoint: "ws://127.0.0.1:1/devtools/browser/fake", ...extra };
}

describe("plan-image browser lifecycle", () => {
	it("times out a hanging browser.close and force-kills the process", async () => {
		const close = vi.fn(() => new Promise<void>(() => {}));
		const kill = vi.fn(async () => undefined);
		const browser = fakeBrowser({ close, pid: 4242 });
		const result = await renderPlanToPng("# Plan", {
			launch: async () => launchResult(browser, { pid: 4242 }),
			closeTimeoutMs: 30,
			screenshotTimeoutMs: 500,
			kill,
		});

		expect(result.pngData).not.toBeNull();
		expect(close).toHaveBeenCalledTimes(1);
		expect(kill).toHaveBeenCalledTimes(1);
		expect(kill).toHaveBeenCalledWith(4242);
	});

	it("times out a hanging screenshot, falls back to text, and still closes the browser", async () => {
		const close = vi.fn(async () => undefined);
		const kill = vi.fn(async () => undefined);
		const browser = fakeBrowser({
			close,
			pid: 4242,
			screenshot: () => new Promise<Uint8Array>(() => {}),
		});
		const result = await renderPlanToPng("# Plan", {
			launch: async () => launchResult(browser, { pid: 4242 }),
			screenshotTimeoutMs: 30,
			closeTimeoutMs: 500,
			kill,
		});

		expect(result).toEqual({ pngData: null, markdown: "# Plan" });
		expect(close).toHaveBeenCalledTimes(1);
		expect(kill).not.toHaveBeenCalled();
	});
});
