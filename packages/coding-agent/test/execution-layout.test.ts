import { afterEach, describe, expect, it } from "bun:test";
import {
	configureProcessExecutionHost,
	defaultConsoleMode,
	getProcessExecutionHost,
	resetProcessExecutionHostForTests,
	resolveConsoleMode,
	resolveNativeShellLayout,
	resolveShellLayout,
} from "../src/exec/execution-layout";

const originalHostedEnv = Bun.env.ZETA_HOSTED_SHELL;

afterEach(() => {
	resetProcessExecutionHostForTests();
	if (originalHostedEnv === undefined) delete Bun.env.ZETA_HOSTED_SHELL;
	else Bun.env.ZETA_HOSTED_SHELL = originalHostedEnv;
});

describe("execution layout resolution", () => {
	it("keeps the standalone terminal default detached and windowless", () => {
		// `terminal` is the safe standalone/agent default: native Detach on Unix
		// and private windowless console/pseudoconsole on Windows.
		expect(resolveNativeShellLayout(undefined)).toBe("terminal");
		expect(resolveNativeShellLayout("terminal")).toBe("terminal");
		expect(resolveNativeShellLayout("terminal", "visible")).toBe("terminal");
		expect(resolveNativeShellLayout("terminal", "pty")).toBe("terminal");
	});

	it("maps hosted backends to the hidden/owned hosted layout on every OS", () => {
		expect(resolveNativeShellLayout("hosted")).toBe("hosted");
		expect(resolveNativeShellLayout("hosted", "hidden")).toBe("hosted");
		expect(defaultConsoleMode("hosted")).toBe("hidden");
		expect(resolveConsoleMode("hosted", undefined)).toBe("hidden");
	});

	it("shares the terminal only for an explicit viewer-owned process shell", () => {
		expect(resolveNativeShellLayout("process-shell", "hidden")).toBe("hosted");
		expect(resolveNativeShellLayout("process-shell")).toBe("hosted");
		expect(resolveNativeShellLayout("process-shell", "pty")).toBe("process");
		expect(resolveNativeShellLayout("process-shell", "visible")).toBe("process");
	});

	it("ignores the ambient ZETA_HOSTED_SHELL variable", () => {
		Bun.env.ZETA_HOSTED_SHELL = "1";
		expect(resolveNativeShellLayout("terminal")).toBe("terminal");
		expect(resolveShellLayout({ executionHost: "terminal" })).toBe("terminal");
		expect(resolveShellLayout({ executionHost: "hosted" })).toBe("hosted");
		delete Bun.env.ZETA_HOSTED_SHELL;
		// Clearing the environment must not change an explicit hosted choice.
		expect(resolveShellLayout({ executionHost: "hosted" })).toBe("hosted");
	});

	it("uses the explicit process host only when an entry point configured it", () => {
		expect(getProcessExecutionHost()).toBe("terminal");
		expect(resolveShellLayout()).toBe("terminal");
		configureProcessExecutionHost("hosted");
		expect(getProcessExecutionHost()).toBe("hosted");
		expect(resolveShellLayout()).toBe("hosted");
		// An explicit session host still wins over the process default.
		expect(resolveShellLayout({ executionHost: "terminal" })).toBe("terminal");
		expect(resolveShellLayout({ executionHost: "process-shell", consoleMode: "pty" })).toBe("process");
	});
});
