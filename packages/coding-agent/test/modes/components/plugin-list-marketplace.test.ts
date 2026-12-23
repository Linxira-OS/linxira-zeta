import { afterAll, afterEach, describe, expect, it, spyOn } from "bun:test";
import * as os from "node:os";
import { PluginManager } from "@linxiraos/zeta/extensibility/plugins";
import { type InstalledPluginSummary, MarketplaceManager } from "@linxiraos/zeta/extensibility/plugins/marketplace";
import { createSessionPluginScope } from "@linxiraos/zeta/extensibility/plugins/session-scope";
import { createPluginSettingsHost } from "@linxiraos/zeta/extensibility/plugins/settings-host";
import type { InstalledPlugin } from "@linxiraos/zeta/extensibility/plugins/types";
import type { PluginSettingsHost } from "@linxiraos/zeta/modes/view-model/overlays/plugin-settings";
import type { KeyEvent, UiEvent } from "@linxiraos/pi-tui";
import { createTestTerminal } from "@linxiraos/pi-tui/testing/terminal";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import {
	createPluginSettings,
	type PluginSettingsCallbacks,
	type PluginStart,
} from "../../../src/ui/overlays/plugins/settings";
import { currentTheme, setCurrentTheme } from "@linxiraos/pi-tui/theme/runtime";

const restoreTheme = currentTheme();
afterAll(() => setCurrentTheme(restoreTheme));

const npm = (name: string, opts: Partial<InstalledPlugin> = {}): InstalledPlugin => ({
	name,
	version: "1.2.3",
	path: `/cache/npm/${name}`,
	manifest: { version: "1.2.3", description: `desc ${name}` },
	enabledFeatures: null,
	enabled: true,
	...opts,
});

const marketplace = (
	id: string,
	opts: Partial<Omit<InstalledPluginSummary, "id" | "entries">> & {
		entry?: Partial<InstalledPluginSummary["entries"][number]>;
	} = {},
): InstalledPluginSummary => ({
	id,
	scope: opts.scope ?? "user",
	shadowedBy: opts.shadowedBy,
	entries: [
		{
			scope: opts.scope ?? "user",
			installPath: `/cache/marketplace/${id}`,
			version: "0.4.2",
			installedAt: "2026-01-02T03:04:05.000Z",
			lastUpdated: "2026-02-03T04:05:06.000Z",
			enabled: true,
			...opts.entry,
		},
	],
});

/** The plugin settings page, drawn on a terminal and fed keys the way the settings window feeds them. */
function openPage(
	callbacks: Partial<PluginSettingsCallbacks> = {},
	start?: PluginStart,
	host: PluginSettingsHost = createPluginSettingsHost(process.cwd()),
) {
	const page = createPluginSettings(host, { onClose: () => {}, onPluginChanged: () => {}, ...callbacks }, start);
	const term = createTestTerminal(() => ({ layer: page.view }), {
		columns: 120,
		rows: 40,
		theme: loadThemeSync("dark"),
	});
	const screen = (): string => {
		term.render();
		return term.screen().join("\n");
	};
	return {
		screen,
		press(id: string, text?: string): void {
			page.key({ id, kind: "press", raw: text ?? "", ...(text === undefined ? {} : { text }) } as KeyEvent);
		},
		event(event: UiEvent): void {
			page.event(event);
		},
		prefs() {
			return page.prefs();
		},
		/** Let the host's pending loads land until `needle` shows (bounded). */
		async until(needle: string): Promise<string> {
			for (let i = 0; i < 50 && !screen().includes(needle); i++) await Promise.resolve();
			return screen();
		},
		dispose(): void {
			page.dispose();
			term.dispose();
		},
	};
}

const spies: { mockRestore(): void }[] = [];
afterEach(() => {
	for (const spy of spies.splice(0)) spy.mockRestore();
});

/**
 * The real host whose listings answer `npmPlugins` and `marketplacePlugins` (without touching the
 * plugin registries on disk).
 */
function listing(
	npmPlugins: InstalledPlugin[] | Promise<InstalledPlugin[]>,
	marketplacePlugins: InstalledPluginSummary[],
): PluginSettingsHost {
	const host = createPluginSettingsHost(process.cwd());
	const marketplaceManager = Object.create(MarketplaceManager.prototype) as MarketplaceManager;
	spies.push(spyOn(host.manager, "list").mockImplementation(() => Promise.resolve(npmPlugins)));
	spies.push(spyOn(marketplaceManager, "listInstalledPlugins").mockResolvedValue(marketplacePlugins));
	spies.push(spyOn(host, "createMarketplaceManager").mockResolvedValue(marketplaceManager));
	return host;
}

describe("plugin settings list", () => {
	it("opens a marketplace entry's detail on Enter", async () => {
		const host = listing([npm("filler")], [marketplace("pick@mkt")]);
		spies.push(spyOn(PluginManager.prototype, "getPlugin").mockResolvedValue(undefined));
		const page = openPage({}, undefined, host);
		try {
			await page.until("pick@mkt");
			page.press("down");
			page.press("enter");
			const detail = await page.until("All sessions");
			expect(detail).toContain("pick@mkt");
			expect(detail).toContain("/cache/marketplace/pick@mkt");
		} finally {
			page.dispose();
		}
	});

	it("awaits plugin-change reload callback after toggling a marketplace plugin", async () => {
		const plugin = marketplace("toggle@mkt");
		const order: string[] = [];
		const reloaded = Promise.withResolvers<void>();
		const host = listing([], [plugin]);
		spies.push(spyOn(PluginManager.prototype, "getPlugin").mockResolvedValue(undefined));
		const setEnabledSpy = spyOn(MarketplaceManager.prototype, "setPluginEnabled").mockImplementation(
			async (pluginId, enabled, scope) => {
				order.push(`set:${pluginId}:${enabled}:${scope}`);
			},
		);
		spies.push(setEnabledSpy);
		const page = openPage(
			{
				onPluginChanged: async () => {
					order.push("reload");
					reloaded.resolve();
				},
			},
			undefined,
			host,
		);
		try {
			expect(await page.until("toggle@mkt")).toContain("toggle@mkt");
			page.press("enter");
			await page.until("All sessions");
			page.press("space", " ");
			await reloaded.promise;

			expect(setEnabledSpy).toHaveBeenCalledWith("toggle@mkt", false, "user");
			expect(order).toEqual(["set:toggle@mkt:false:user", "reload"]);
		} finally {
			page.dispose();
		}
	});

	it("closes on Escape while the plugin list is still loading", () => {
		const pending = Promise.withResolvers<InstalledPlugin[]>();
		const host = listing(pending.promise, []);
		let closed = 0;
		const page = openPage({ onClose: () => closed++ }, undefined, host);
		try {
			// Nothing has loaded yet — Escape must still dismiss the panel.
			page.press("escape");
			expect(closed).toBe(1);
			// Other keys are swallowed, not treated as close.
			page.press("enter");
			expect(closed).toBe(1);
		} finally {
			pending.resolve([]);
			page.dispose();
		}
	});

	it("still mounts the list when the npm plugin listing rejects", async () => {
		const host = listing(Promise.reject(new Error("corrupt registry")), [marketplace("survivor@mkt")]);
		let closed = 0;
		const page = openPage({ onClose: () => closed++ }, undefined, host);
		try {
			expect(await page.until("survivor@mkt")).toContain("survivor@mkt");
			// Once mounted, Escape routes through the list view's cancel path.
			page.press("escape");
			expect(closed).toBe(1);
		} finally {
			page.dispose();
		}
	});
});

describe("marketplace plugin detail", () => {
	it("exposes the enable toggle and metadata", async () => {
		spies.push(spyOn(PluginManager.prototype, "getPlugin").mockResolvedValue(undefined));
		const plugin = marketplace("plugin@mkt", { entry: { gitCommitSha: "abc1234", enabled: false } });
		const page = openPage({}, { kind: "mkt", plugin });
		try {
			const text = await page.until("plugin@mkt");
			expect(text).toContain("All sessions");
			expect(text).toContain("This session");
			expect(text).toContain("0.4.2");
			expect(text).toContain("abc1234");
			expect(text).toContain("user");
			expect(text).toContain("/cache/marketplace/plugin@mkt");
		} finally {
			page.dispose();
		}
	});

	it("disables the plugin when the enabled toggle is activated", async () => {
		spies.push(spyOn(PluginManager.prototype, "getPlugin").mockResolvedValue(undefined));
		const calls: boolean[] = [];
		spies.push(
			spyOn(MarketplaceManager.prototype, "setPluginEnabled").mockImplementation(async (_id, enabled) => {
				calls.push(enabled);
			}),
		);
		const changed = Promise.withResolvers<void>();
		const page = openPage(
			{ onPluginChanged: () => changed.resolve() },
			{ kind: "mkt", plugin: marketplace("toggle@mkt") },
		);
		try {
			await page.until("All sessions");
			page.press("space", " ");
			await changed.promise;
			expect(calls).toEqual([false]);
		} finally {
			page.dispose();
		}
	});

	it("renders and updates settings from the marketplace runtime package", async () => {
		const runtimePlugin = npm("omp-commit", {
			manifest: {
				version: "1.0.0",
				settings: { mainBranchProtection: { type: "boolean", default: true } },
			},
		});
		spies.push(spyOn(PluginManager.prototype, "getPlugin").mockResolvedValue(runtimePlugin));
		spies.push(spyOn(PluginManager.prototype, "getPluginSettings").mockResolvedValue({}));
		const changes: Array<[string, string, unknown]> = [];
		spies.push(
			spyOn(PluginManager.prototype, "setPluginSetting").mockImplementation(async (name, key, value) => {
				changes.push([name, key, value]);
			}),
		);
		const page = openPage({}, { kind: "mkt", plugin: marketplace("omp-commit@market") });
		try {
			const text = await page.until("mainBranchProtection");
			expect(text).toContain("mainBranchProtection");
			expect(text).toContain("true");

			page.press("down");
			page.press("down");
			page.press("space", " ");
			await Promise.resolve();
			expect(changes).toEqual([["omp-commit", "mainBranchProtection", false]]);
		} finally {
			page.dispose();
		}
	});

	it("shortens home-relative install paths to ~ before rendering", async () => {
		spies.push(spyOn(PluginManager.prototype, "getPlugin").mockResolvedValue(undefined));
		const home = os.homedir();
		const installPath = `${home}/.zeta/cache/plugins/sample@mkt`;
		const page = openPage({}, { kind: "mkt", plugin: marketplace("sample@mkt", { entry: { installPath } }) });
		try {
			const text = await page.until("~/.zeta/cache/plugins/sample@mkt");
			expect(text).toContain("~/.zeta/cache/plugins/sample@mkt");
			expect(text).not.toContain(home);
		} finally {
			page.dispose();
		}
	});
});

describe("plugin session controls", () => {
	it("toggles all-sessions and this-session independently for an npm plugin and resets the override", async () => {
		const scope = createSessionPluginScope();
		const host = createPluginSettingsHost(process.cwd(), { pluginScope: scope });
		const setEnabled = spyOn(host.manager, "setEnabled").mockResolvedValue();
		spies.push(setEnabled);
		const page = openPage({}, { kind: "npm", plugin: npm("alpha", { enabled: true }) }, host);
		const switchOn = (id: string): boolean | undefined => {
			const control = page
				.prefs()
				.sections.find(section => section.id === "plugin")
				?.rows.find(row => row.id === id)?.control;
			return control?.k === "switch" ? control.on : undefined;
		};
		try {
			const text = await page.until("This session");
			expect(text).toContain("All sessions");
			expect(switchOn("__all_enabled__")).toBe(true);
			expect(switchOn("__session_enabled__")).toBe(true);

			page.press("down");
			page.press("space", " ");
			expect(scope.getOverride(["alpha"])).toBe(false);
			expect(setEnabled).not.toHaveBeenCalled();
			expect(switchOn("__all_enabled__")).toBe(true);
			expect(switchOn("__session_enabled__")).toBe(false);
			expect(
				page
					.prefs()
					.sections.find(section => section.id === "plugin")
					?.rows.find(row => row.id === "__session_reset__")?.control,
			).toEqual({ k: "action", label: "Reset", act: "reset-session" });

			page.press("up");
			page.press("space", " ");
			expect(setEnabled).toHaveBeenCalledWith("alpha", false);
			expect(switchOn("__all_enabled__")).toBe(false);
			expect(switchOn("__session_enabled__")).toBe(false);

			page.press("space", " ");
			expect(setEnabled).toHaveBeenLastCalledWith("alpha", true);
			expect(switchOn("__all_enabled__")).toBe(true);
			expect(switchOn("__session_enabled__")).toBe(false);
			expect(scope.getOverride(["alpha"])).toBe(false);

			page.press("down");
			page.press("down");
			page.press("enter");
			expect(scope.getOverride(["alpha"])).toBeUndefined();
			expect(switchOn("__session_enabled__")).toBe(true);
			expect(page.screen()).not.toContain("Reset to all-sessions default");
		} finally {
			page.dispose();
		}
	});

	it("uses both package name and marketplace id keys for a marketplace plugin and resets its override", async () => {
		const scope = createSessionPluginScope();
		const host = createPluginSettingsHost(process.cwd(), { pluginScope: scope });
		spies.push(spyOn(PluginManager.prototype, "getPlugin").mockResolvedValue(undefined));
		const setEnabled = spyOn(MarketplaceManager.prototype, "setPluginEnabled").mockResolvedValue();
		spies.push(setEnabled);
		const page = openPage({}, { kind: "mkt", plugin: marketplace("tool@mkt") }, host);
		try {
			expect(await page.until("This session")).toContain("All sessions");
			page.press("down");
			page.press("space", " ");
			expect(scope.getOverride(["tool", "tool@mkt"])).toBe(false);
			expect(scope.snapshot()).toEqual({ tool: false, "tool@mkt": false });
			expect(setEnabled).not.toHaveBeenCalled();
			expect(page.screen()).toContain("Reset to all-sessions default");

			page.event({ type: "action", key: "prefs", act: "reset-session", value: "__session_reset__", mods: [] });
			expect(scope.getOverride(["tool", "tool@mkt"])).toBeUndefined();
			expect(scope.snapshot()).toEqual({});

			const stored = Promise.withResolvers<void>();
			setEnabled.mockImplementation(async () => {
				stored.resolve();
			});
			page.press("up");
			page.press("space", " ");
			await stored.promise;
			expect(setEnabled).toHaveBeenCalledWith("tool@mkt", false, "user");
		} finally {
			page.dispose();
		}
	});

	it("shows the effective session state in the plugin list", () => {
		const scope = createSessionPluginScope();
		scope.setOverride(["alpha"], false);
		scope.setOverride(["tool@mkt"], false);
		const host = createPluginSettingsHost(process.cwd(), { pluginScope: scope });
		const entries = [
			{ kind: "npm" as const, plugin: npm("alpha", { enabled: true }) },
			{ kind: "marketplace" as const, plugin: marketplace("tool@mkt") },
		];
		const page = openPage({}, { kind: "list", entries }, host);
		try {
			const rows = page.prefs().sections.find(section => section.id === "installed")?.rows ?? [];
			expect(rows.find(row => row.id === "npm:alpha")?.hint).toContain("Disabled");
			expect(rows.find(row => row.id === "mkt:user:tool@mkt")?.hint).toContain("Disabled");
		} finally {
			page.dispose();
		}
		const enabledScope = createSessionPluginScope();
		enabledScope.setOverride(["beta"], true);
		const enabledHost = createPluginSettingsHost(process.cwd(), { pluginScope: enabledScope });
		const enabledPage = openPage(
			{},
			{ kind: "list", entries: [{ kind: "npm", plugin: npm("beta", { enabled: false }) }] },
			enabledHost,
		);
		try {
			const row = enabledPage.prefs().sections.find(section => section.id === "installed")?.rows[0];
			expect(row?.hint).toContain("Enabled");
		} finally {
			enabledPage.dispose();
		}
	});
});

describe("plugin settings manager action", () => {
	it("creates a host with the optional session scope and manager opener", () => {
		const scope = createSessionPluginScope();
		const openManager = async () => ({ url: "http://127.0.0.1:1234/pages/plugins/" });
		const host = createPluginSettingsHost(process.cwd(), { pluginScope: scope, openManager });
		expect(host.pluginScope).toBe(scope);
		expect(host.openManager).toBe(openManager);
		const legacy = createPluginSettingsHost(process.cwd());
		expect(legacy.pluginScope).toBeUndefined();
		expect(typeof legacy.openManager).toBe("function");
	});

	it("opens the full plugin manager from the list footer and shows the status", async () => {
		let calls = 0;
		const host = createPluginSettingsHost(process.cwd(), {
			openManager: async () => {
				calls++;
				return { url: "http://127.0.0.1:4321/pages/plugins/" };
			},
		});
		const page = openPage({}, { kind: "list", entries: [] }, host);
		try {
			expect(page.screen()).toContain("Open full plugin manager in browser");
			page.press("ctrl+o");
			const text = await page.until("http://127.0.0.1:4321/pages/plugins/");
			expect(calls).toBe(1);
			expect(text).toContain("Full plugin manager opened at http://127.0.0.1:4321/pages/plugins/");
		} finally {
			page.dispose();
		}
	});

	it("opens the full plugin manager from the detail action row", async () => {
		let calls = 0;
		const host = createPluginSettingsHost(process.cwd(), {
			openManager: async () => {
				calls++;
				return { url: "http://127.0.0.1:4321/pages/plugins/" };
			},
		});
		spies.push(spyOn(PluginManager.prototype, "getPlugin").mockResolvedValue(undefined));
		const page = openPage({}, { kind: "mkt", plugin: marketplace("tool@mkt") }, host);
		try {
			await page.until("This session");
			const action = page.prefs().sections.find(section => section.id === "actions")?.rows[0];
			expect(action?.label).toBe("Open full plugin manager in browser");
			page.event({ type: "action", key: "prefs", act: "open-manager", value: "__open_manager__", mods: [] });
			await page.until("http://127.0.0.1:4321/pages/plugins/");
			expect(calls).toBe(1);
		} finally {
			page.dispose();
		}
	});

	it("shows a visible error notice when opening the full plugin manager fails", async () => {
		const host = createPluginSettingsHost(process.cwd(), {
			openManager: async () => {
				throw new Error("serve is offline");
			},
		});
		const page = openPage({}, { kind: "npm", plugin: npm("alpha") }, host);
		try {
			await page.until("This session");
			page.event({ type: "action", key: "prefs", act: "open-manager", value: "__open_manager__", mods: [] });
			const text = await page.until("serve is offline");
			expect(text).toContain("Could not open plugin manager: serve is offline");
			expect(page.prefs().lead).toContain("serve is offline");
		} finally {
			page.dispose();
		}
	});
});
