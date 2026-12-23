import { afterEach, beforeEach, describe, expect, it, spyOn, vi } from "bun:test";
import { VERSION } from "@linxiraos/pi-utils";
import { isBackendAttachLocalCommand } from "../../src/backend/attach-commands";
import { PAGE_NAMES } from "../../src/cli/pages-cli";
import { setLanguage } from "../../src/i18n";
import type { InteractiveModeContext } from "../../src/modes/types";
import * as serveRegistry from "../../src/server/serve-registry";
import type { ServeDiscovery } from "../../src/server/serve-registry";
import type { ServeIdentity } from "../../src/server/web-gateway/identity";
import { buildAcpBuiltinSlashCommands, executeAcpBuiltinSlashCommand } from "../../src/slash-commands/acp-builtins";
import { parsePagesPage } from "../../src/slash-commands/builtin-pages";
import { executeBuiltinSlashCommand, lookupBuiltinSlashCommand } from "../../src/slash-commands/builtin-registry";
import type { SlashCommandRuntime } from "../../src/slash-commands/types";
import * as opener from "../../src/utils/open";

const WEB_URL = "http://127.0.0.1:43141";
const SERVE_IDENTITY: ServeIdentity = {
	app: "zeta",
	version: VERSION,
	pid: process.pid,
	startedAt: new Date().toISOString(),
	webUrl: WEB_URL,
};
const SERVE_DISCOVERY: ServeDiscovery = {
	identity: SERVE_IDENTITY,
	registration: null,
	staleRegistration: null,
	probedUrl: WEB_URL,
};
const MISSING_SERVE: ServeDiscovery = {
	identity: null,
	registration: null,
	staleRegistration: null,
	probedUrl: null,
};

function createTuiHarness() {
	const setText = vi.fn();
	const showStatus = vi.fn();
	const showWarning = vi.fn();
	const showError = vi.fn();
	return {
		setText,
		showStatus,
		showWarning,
		showError,
		runtime: {
			ctx: {
				composer: { setText } as unknown as InteractiveModeContext["composer"],
				showStatus,
				showWarning,
				showError,
			} as unknown as InteractiveModeContext,
		},
	};
}

function createHeadlessRuntime() {
	const outputs: string[] = [];
	const runtime = {
		output: (text: string) => {
			outputs.push(text);
		},
	} as unknown as SlashCommandRuntime;
	return { outputs, runtime };
}

beforeEach(() => setLanguage("en"));
afterEach(() => {
	setLanguage("en");
	vi.restoreAllMocks();
});

describe("/pages parsing and registration", () => {
	it("parses every page name case-insensitively and defaults bare /pages to home", () => {
		expect(parsePagesPage("")).toBe("home");
		expect(parsePagesPage("  ")).toBe("home");
		for (const page of PAGE_NAMES) {
			expect(parsePagesPage(` ${page.toUpperCase()} `)).toBe(page);
		}
		expect(parsePagesPage("unknown")).toBeUndefined();
		expect(parsePagesPage("team extra")).toBeUndefined();
	});

	it("registers as a local TUI command with a headless handler and page subcommands", () => {
		const spec = lookupBuiltinSlashCommand("pages");
		expect(spec).toBeDefined();
		expect(spec?.subcommands?.map(subcommand => subcommand.name)).toEqual([...PAGE_NAMES]);
		expect(typeof spec?.handle).toBe("function");
		expect(typeof spec?.handleTui).toBe("function");
		expect(spec?.inlineHint).toContain("team");
		expect(spec?.inlineHint).toContain("plugins");
		expect(spec?.subcommands?.map(subcommand => subcommand.name)).toContain("plugins");
		expect(isBackendAttachLocalCommand("pages")).toBe(true);
		expect(buildAcpBuiltinSlashCommands().find(command => command.name === "pages")?.input?.hint).toContain("team");
	});
});

describe("/pages interactive TUI command", () => {
	it("opens the team page at /pages/team/ from the discovered serve", async () => {
		const openSpy = spyOn(opener, "openPath").mockImplementation(() => {});
		const discoverSpy = spyOn(serveRegistry, "discoverServeInstance").mockResolvedValue(SERVE_DISCOVERY);
		const harness = createTuiHarness();

		expect(await executeBuiltinSlashCommand("/pages team", harness.runtime)).toBe(true);

		expect(discoverSpy).toHaveBeenCalledTimes(1);
		expect(openSpy).toHaveBeenCalledWith(`${WEB_URL}/pages/team/`);
		expect(harness.showStatus).toHaveBeenCalledWith(`Opening ${WEB_URL}/pages/team/`);
		expect(harness.setText).toHaveBeenCalledWith("");
	});

	it("defaults bare /pages to home and resolves every page route", async () => {
		const openSpy = spyOn(opener, "openPath").mockImplementation(() => {});
		spyOn(serveRegistry, "discoverServeInstance").mockResolvedValue(SERVE_DISCOVERY);
		const harness = createTuiHarness();

		await executeBuiltinSlashCommand("/pages", harness.runtime);
		expect(openSpy).toHaveBeenCalledWith(`${WEB_URL}/pages/home/`);

		for (const page of PAGE_NAMES) {
			openSpy.mockClear();
			await executeBuiltinSlashCommand(`/pages ${page}`, harness.runtime);
			expect(openSpy).toHaveBeenCalledWith(`${WEB_URL}/pages/${page}/`);
		}
	});

	it("shows an actionable error without throwing when no serve is running", async () => {
		const openSpy = spyOn(opener, "openPath").mockImplementation(() => {});
		spyOn(serveRegistry, "discoverServeInstance").mockResolvedValue(MISSING_SERVE);
		const harness = createTuiHarness();

		expect(await executeBuiltinSlashCommand("/pages team", harness.runtime)).toBe(true);

		expect(openSpy).not.toHaveBeenCalled();
		expect(harness.showStatus).not.toHaveBeenCalled();
		expect(harness.showError).toHaveBeenCalledTimes(1);
		expect(harness.showError.mock.calls[0]?.[0]).toContain("zetacode serve");
		expect(harness.setText).toHaveBeenCalledWith("");
	});

	it("reports a serve that lacks page URLs without throwing", async () => {
		const openSpy = spyOn(opener, "openPath").mockImplementation(() => {});
		const identity: ServeIdentity = {
			app: "zeta",
			version: VERSION,
			pid: process.pid,
			startedAt: new Date().toISOString(),
		};
		spyOn(serveRegistry, "discoverServeInstance").mockResolvedValue({
			identity,
			registration: null,
			staleRegistration: null,
			probedUrl: null,
		});
		const harness = createTuiHarness();

		await executeBuiltinSlashCommand("/pages rooms", harness.runtime);

		expect(openSpy).not.toHaveBeenCalled();
		expect(harness.showError).toHaveBeenCalledWith(expect.stringContaining("does not advertise the rooms page"));
	});

	it("shows usage for an unknown page name", async () => {
		const openSpy = spyOn(opener, "openPath").mockImplementation(() => {});
		const discoverSpy = spyOn(serveRegistry, "discoverServeInstance");
		const harness = createTuiHarness();

		await executeBuiltinSlashCommand("/pages nope", harness.runtime);

		expect(discoverSpy).not.toHaveBeenCalled();
		expect(openSpy).not.toHaveBeenCalled();
		expect(harness.showWarning).toHaveBeenCalledWith(expect.stringContaining("Usage: /pages"));
		expect(harness.showWarning.mock.calls[0]?.[0]).toContain("home|resume|team|rooms|im|models|board");
	});
});

describe("/pages headless handler", () => {
	it("outputs the resolved URL for ACP/forwarded invocations", async () => {
		const openSpy = spyOn(opener, "openPath").mockImplementation(() => {});
		spyOn(serveRegistry, "discoverServeInstance").mockResolvedValue(SERVE_DISCOVERY);
		const { outputs, runtime } = createHeadlessRuntime();

		const result = await executeAcpBuiltinSlashCommand("/pages team", runtime);

		expect(result).toEqual({ consumed: true });
		expect(openSpy).toHaveBeenCalledWith(`${WEB_URL}/pages/team/`);
		expect(outputs).toEqual([`Opening ${WEB_URL}/pages/team/`]);
	});

	it("outputs actionable text and marks failure when no serve is running", async () => {
		const openSpy = spyOn(opener, "openPath").mockImplementation(() => {});
		spyOn(serveRegistry, "discoverServeInstance").mockResolvedValue(MISSING_SERVE);
		const { outputs, runtime } = createHeadlessRuntime();

		const result = await executeAcpBuiltinSlashCommand("/pages team", runtime);

		expect(result).toEqual({ consumed: true, failed: true });
		expect(openSpy).not.toHaveBeenCalled();
		expect(outputs[0]).toContain("zetacode serve");
	});

	it("outputs usage and marks failure for an unknown page name", async () => {
		const discoverSpy = spyOn(serveRegistry, "discoverServeInstance");
		const { outputs, runtime } = createHeadlessRuntime();

		const result = await executeAcpBuiltinSlashCommand("/pages nope", runtime);

		expect(result).toEqual({ consumed: true, failed: true });
		expect(discoverSpy).not.toHaveBeenCalled();
		expect(outputs[0]).toContain("Usage: /pages");
	});
});
