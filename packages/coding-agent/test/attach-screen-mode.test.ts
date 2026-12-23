/**
 * Screen default: every plain-terminal launch (standalone and connected)
 * defaults to app-owned transcript scrolling (fullscreen) unless `tui.screen`
 * was explicitly configured; explicit inline keeps terminal scrollback.
 */
import { describe, expect, it } from "bun:test";
import { backendAttachIntent, resolveStartupScreenMode } from "../src/backend/attach-intent";
import { parseArgs } from "../src/cli/args";
import { cfgTuiScreen } from "../src/modes/settings";
import { Settings } from "../src/config/settings";

describe("startup screen mode resolution", () => {
	it("defaults every launch to fullscreen unless inline was explicitly configured", () => {
		expect(
			resolveStartupScreenMode({ configured: "fullscreen", explicitlyConfigured: false, attachIntent: false }),
		).toBe("fullscreen");
		expect(
			resolveStartupScreenMode({ configured: undefined, explicitlyConfigured: false, attachIntent: false }),
		).toBe("fullscreen");
		expect(resolveStartupScreenMode({ configured: "inline", explicitlyConfigured: false, attachIntent: true })).toBe(
			"fullscreen",
		);
	});

	it("honours an explicit tui.screen in either direction", () => {
		expect(resolveStartupScreenMode({ configured: "inline", explicitlyConfigured: true, attachIntent: true })).toBe(
			"inline",
		);
		expect(
			resolveStartupScreenMode({ configured: "fullscreen", explicitlyConfigured: true, attachIntent: false }),
		).toBe("fullscreen");
	});

	it("uses attach intent from the startup arguments and settings provenance", () => {
		const standaloneArgs = parseArgs(["--standalone"]);
		const attachArgs = parseArgs(["--attach"]);
		const standaloneIntent = backendAttachIntent(standaloneArgs, ["--standalone"], {
			interactive: true,
			backendEnabled: true,
		});
		const attachIntent = backendAttachIntent(attachArgs, ["--attach"], { interactive: true, backendEnabled: false });
		expect(standaloneIntent).toBeUndefined();
		expect(attachIntent).toBeDefined();

		const unconfigured = Settings.isolated({});
		const configured = Settings.isolated({ "tui.screen": "inline" });
		expect(cfgTuiScreen.provenance(unconfigured)).toBe("default");
		expect(cfgTuiScreen.provenance(configured)).not.toBe("default");
		expect(cfgTuiScreen.get(unconfigured)).toBe("fullscreen");

		expect(
			resolveStartupScreenMode({
				configured: cfgTuiScreen.get(unconfigured),
				explicitlyConfigured: cfgTuiScreen.provenance(unconfigured) !== "default",
				attachIntent: standaloneIntent !== undefined,
			}),
		).toBe("fullscreen");
		expect(
			resolveStartupScreenMode({
				configured: cfgTuiScreen.get(unconfigured),
				explicitlyConfigured: cfgTuiScreen.provenance(unconfigured) !== "default",
				attachIntent: attachIntent !== undefined,
			}),
		).toBe("fullscreen");
		expect(
			resolveStartupScreenMode({
				configured: cfgTuiScreen.get(configured),
				explicitlyConfigured: cfgTuiScreen.provenance(configured) !== "default",
				attachIntent: attachIntent !== undefined,
			}),
		).toBe("inline");
	});
});
