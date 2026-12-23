import { describe, expect, it } from "bun:test";
import { resolveDaemonSpawnOptions } from "../../src/launch/spawn-options";
import { resolveHostedSpawnOptions } from "../../src/backend/hosted-spawn";

describe("resolveDaemonSpawnOptions", () => {
	it("hides Windows daemons when the host has no console", () => {
		expect(
			resolveDaemonSpawnOptions({
				platform: "win32",
				hostHasInheritableConsole: false,
			}),
		).toEqual({ detached: false, windowsHide: true });
	});

	it("inherits the Windows host console instead of detaching", () => {
		expect(
			resolveDaemonSpawnOptions({
				platform: "win32",
				hostHasInheritableConsole: true,
			}),
		).toEqual({ detached: false, windowsHide: false });
	});

	it("keeps POSIX daemons in their own session", () => {
		expect(
			resolveDaemonSpawnOptions({
				platform: "linux",
				hostHasInheritableConsole: false,
			}),
		).toEqual({ detached: true });
	});
});

describe("resolveHostedSpawnOptions", () => {
	it("uses a hidden Windows console instead of a bare DETACHED_PROCESS", () => {
		expect(resolveHostedSpawnOptions("win32")).toEqual({ detached: false, windowsHide: true });
	});

	it("detaches background serve children on POSIX without a terminal", () => {
		expect(resolveHostedSpawnOptions("linux")).toEqual({ detached: true, windowsHide: true });
		expect(resolveHostedSpawnOptions("darwin")).toEqual({ detached: true, windowsHide: true });
	});
});
