import { describe, expect, it } from "bun:test";
import { Settings } from "@linxiraos/zeta/config/settings";
import { cfgBashClientTerminal } from "@linxiraos/zeta/exec/settings";
import type { ClientBridge, ClientBridgeTerminalHandle } from "@linxiraos/zeta/session/client-bridge";
import { clientTerminalRouteAvailable } from "@linxiraos/zeta/tools/bash";

const handle: ClientBridgeTerminalHandle = {
	terminalId: "term-route",
	waitForExit: async () => ({ exitCode: 0, signal: null }),
	currentOutput: async () => ({ output: "", truncated: false }),
	kill: async () => {},
	release: async () => {},
};

const terminalBridge: ClientBridge = {
	capabilities: { terminal: true },
	createTerminal: async () => handle,
};

describe("bash client-terminal routing", () => {
	it("defaults bash.clientTerminal to false", () => {
		expect(cfgBashClientTerminal.get(Settings.isolated({}))).toBe(false);
	});

	it("keeps a foreground call on the embedded engine by default, even when the client advertises a terminal", () => {
		// The predicate is the single gate before clientBridge.createTerminal(); a
		// false result means the ACP editor terminal is never created or focused.
		expect(
			clientTerminalRouteAvailable({
				settings: Settings.isolated({}),
				clientBridge: terminalBridge,
				platform: "linux",
			}),
		).toBe(false);
	});

	it("uses the client terminal only when explicitly opted in on a non-Windows host", () => {
		const settings = Settings.isolated({ "bash.clientTerminal": true });
		expect(clientTerminalRouteAvailable({ settings, clientBridge: terminalBridge, platform: "linux" })).toBe(true);
		expect(clientTerminalRouteAvailable({ settings, clientBridge: terminalBridge, platform: "darwin" })).toBe(true);
	});

	it("never routes on Windows, even when explicitly enabled", () => {
		expect(
			clientTerminalRouteAvailable({
				settings: Settings.isolated({ "bash.clientTerminal": true }),
				clientBridge: terminalBridge,
				platform: "win32",
			}),
		).toBe(false);
	});

	it("never routes in a TUI session, regardless of advertised capabilities", () => {
		expect(
			clientTerminalRouteAvailable({
				settings: Settings.isolated({ "bash.clientTerminal": true }),
				clientBridge: terminalBridge,
				tuiTranscript: true,
				platform: "linux",
			}),
		).toBe(false);
	});

	it("keeps PTY, virtual-CWD, and tool-command lines on their dedicated engines", () => {
		const settings = Settings.isolated({ "bash.clientTerminal": true });
		expect(
			clientTerminalRouteAvailable({ settings, clientBridge: terminalBridge, pty: true, platform: "linux" }),
		).toBe(false);
		expect(
			clientTerminalRouteAvailable({
				settings,
				clientBridge: terminalBridge,
				virtualCwd: "local://scratch",
				platform: "linux",
			}),
		).toBe(false);
		expect(
			clientTerminalRouteAvailable({
				settings,
				clientBridge: terminalBridge,
				invokedCommand: "fake",
				platform: "linux",
			}),
		).toBe(false);
	});
});
