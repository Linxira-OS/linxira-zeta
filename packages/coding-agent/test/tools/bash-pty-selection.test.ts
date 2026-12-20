import { afterEach, describe, expect, it } from "bun:test";
import { canUseInteractiveBashPty, resolvePtyViewer, serviceUsesPty } from "@linxiraos/zeta/tools/bash-pty-selection";

const originalPlatform = process.platform;
const originalNoPty = Bun.env.PI_NO_PTY;
const originalHosted = Bun.env.ZETA_HOSTED_SHELL;

function setPlatform(platform: NodeJS.Platform): void {
	Object.defineProperty(process, "platform", {
		value: platform,
		configurable: true,
		writable: true,
	});
}

function restorePlatform(): void {
	Object.defineProperty(process, "platform", {
		value: originalPlatform,
		configurable: true,
		writable: true,
	});
}

function setNoPty(value: string | undefined): void {
	if (value === undefined) {
		delete Bun.env.PI_NO_PTY;
		return;
	}
	Bun.env.PI_NO_PTY = value;
}

function interactiveContext() {
	return { hasUI: true, ui: { supportsCustomView: true } };
}

describe("bash PTY selection", () => {
	afterEach(() => {
		restorePlatform();
		setNoPty(originalNoPty);
		if (originalHosted === undefined) delete Bun.env.ZETA_HOSTED_SHELL;
		else Bun.env.ZETA_HOSTED_SHELL = originalHosted;
	});

	it("allows interactive PTY on Windows when requested with UI", () => {
		setPlatform("win32");
		setNoPty(undefined);

		expect(canUseInteractiveBashPty(true, interactiveContext())).toBe(true);
	});

	it("refuses a host whose custom view cannot render (backend gateway)", () => {
		setPlatform("win32");
		setNoPty(undefined);

		expect(canUseInteractiveBashPty(true, { hasUI: true, ui: { supportsCustomView: false } })).toBe(false);
		expect(canUseInteractiveBashPty(true, { hasUI: true, ui: {} })).toBe(false);
		expect(canUseInteractiveBashPty(true, { hasUI: true, ui: { supportsCustomView: true } })).toBe(true);
	});

	it("defaults a named service to a PTY only where a surface can draw it", () => {
		setPlatform("win32");
		setNoPty(undefined);
		expect(serviceUsesPty(undefined, interactiveContext())).toBe(true);
		expect(serviceUsesPty(undefined, { hasUI: true, ui: { supportsCustomView: false } })).toBe(false);
		expect(serviceUsesPty(true, { hasUI: true, ui: { supportsCustomView: false } })).toBe(false);

		setNoPty("1");
		expect(serviceUsesPty(true, interactiveContext())).toBe(false);
	});

	it("allows interactive PTY on non-Windows when requested with UI and not disabled", () => {
		setPlatform("linux");
		setNoPty(undefined);

		expect(canUseInteractiveBashPty(true, interactiveContext())).toBe(true);
		expect(canUseInteractiveBashPty(false, interactiveContext())).toBe(false);
		expect(canUseInteractiveBashPty(true, undefined)).toBe(false);

		setNoPty("1");
		expect(canUseInteractiveBashPty(true, interactiveContext())).toBe(false);
	});

	it("degrades backend pty requests to pipes regardless of the ambient hosted env", () => {
		setPlatform("win32");
		setNoPty(undefined);
		Bun.env.ZETA_HOSTED_SHELL = "1";
		const hosted = {
			hasUI: true,
			ui: { supportsCustomView: false },
			executionHost: "hosted" as const,
			consoleMode: "hidden" as const,
		};
		expect(canUseInteractiveBashPty(true, hosted)).toBe(false);
		expect(serviceUsesPty(true, hosted)).toBe(false);
		expect(resolvePtyViewer(true, hosted)).toBeUndefined();
		// Clearing the environment still denies a hosted backend.
		delete Bun.env.ZETA_HOSTED_SHELL;
		expect(canUseInteractiveBashPty(true, hosted)).toBe(false);
		expect(resolvePtyViewer(true, hosted)).toBeUndefined();
	});

	it("requires the explicit supportsCustomView token, even when a UI exists", () => {
		setPlatform("linux");
		setNoPty(undefined);
		const context = { hasUI: true, ui: { supportsCustomView: true }, executionHost: "terminal" as const };
		expect(resolvePtyViewer(true, context)).toBe("custom-view");
		expect(resolvePtyViewer(false, context)).toBeUndefined();
		expect(canUseInteractiveBashPty(true, { ...context, consoleMode: "hidden" })).toBe(false);
		expect(resolvePtyViewer(true, { ...context, consoleMode: "hidden" })).toBeUndefined();
	});
});
