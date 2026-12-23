/**
 * Live session-scoped plugin activation and ownership.
 *
 * Covers: loader overrides/cache isolation, session-owned installs, the
 * plugin_manager tool's session default versus explicit `scope: "all"`, and
 * marketplace entry filtering/overrides across live scopes.
 */
import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as piUtils from "@linxiraos/pi-utils";
import { removeWithRetries } from "@linxiraos/pi-utils";
import { clearClaudePluginRootsCache, listClaudePluginRoots } from "@linxiraos/zeta/discovery/helpers";
import { listZetaExtensionRoots } from "@linxiraos/zeta/discovery/zeta-extension-roots";
import { getEnabledPlugins, listInstalledPlugins } from "@linxiraos/zeta/extensibility/plugins/loader";
import { PluginManager } from "@linxiraos/zeta/extensibility/plugins/manager";
import { MarketplaceManager } from "@linxiraos/zeta/extensibility/plugins/marketplace";
import {
	createSessionPluginScope,
	runWithSessionPluginScope,
	type SessionPluginScope,
} from "@linxiraos/zeta/extensibility/plugins/session-scope";
import { PluginManagerTool } from "@linxiraos/zeta/tools/plugin-manager";
import type { ToolSession } from "@linxiraos/zeta/tools/registry";

const tempRoots: string[] = [];

afterEach(async () => {
	mock.restore();
	clearClaudePluginRootsCache();
	for (const root of tempRoots.splice(0)) {
		await removeWithRetries(root);
	}
});

async function tempDir(prefix: string): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
	tempRoots.push(dir);
	return dir;
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
	await Bun.write(filePath, `${JSON.stringify(value)}\n`);
}

async function createLocalPlugin(root: string, name: string): Promise<string> {
	const pluginDir = path.join(root, name);
	await fs.mkdir(pluginDir, { recursive: true });
	await writeJson(path.join(pluginDir, "package.json"), {
		name,
		version: "1.0.0",
		zeta: { extensions: ["./index.ts"] },
	});
	await Bun.write(path.join(pluginDir, "index.ts"), "export default {};\n");
	return pluginDir;
}

function mockPluginPaths(pluginsDir: string) {
	const lockfile = path.join(pluginsDir, "zeta-plugins.lock.json");
	spyOn(piUtils, "getPluginsDir").mockReturnValue(pluginsDir);
	spyOn(piUtils, "getPluginsNodeModules").mockReturnValue(path.join(pluginsDir, "node_modules"));
	spyOn(piUtils, "getPluginsPackageJson").mockReturnValue(path.join(pluginsDir, "package.json"));
	spyOn(piUtils, "getPluginsLockfile").mockReturnValue(lockfile);
	spyOn(piUtils, "getProjectPluginOverridesPath").mockReturnValue(path.join(pluginsDir, "plugin-overrides.json"));
	spyOn(piUtils, "getPluginDataDir").mockImplementation((name: string) => path.join(pluginsDir, "data", name));
	spyOn(piUtils, "getPluginCacheDir").mockImplementation((name: string) => path.join(pluginsDir, "cache", name));
	spyOn(piUtils, "getPluginStateDir").mockImplementation((name: string) => path.join(pluginsDir, "state", name));
	return { pluginsDir, lockfile };
}

async function plantPluginRoot(options: { home: string; cwd: string; name: string }): Promise<void> {
	const pluginsDir = path.join(options.home, ".zeta", "plugins");
	const pluginDir = path.join(pluginsDir, "node_modules", options.name);
	await fs.mkdir(pluginDir, { recursive: true });
	await writeJson(path.join(pluginDir, "package.json"), {
		name: options.name,
		version: "1.0.0",
		zeta: { extensions: ["index.ts"] },
	});
	await writeJson(path.join(pluginsDir, "package.json"), {
		dependencies: { [options.name]: "1.0.0" },
	});
	await writeJson(path.join(pluginsDir, "zeta-plugins.lock.json"), {
		plugins: { [options.name]: { version: "1.0.0", enabled: true, enabledFeatures: null } },
		settings: {},
	});
}

function toolSession(cwd: string, pluginScope?: SessionPluginScope): ToolSession {
	return {
		cwd,
		hasUI: false,
		taskDepth: 0,
		...(pluginScope ? { pluginScope } : {}),
	} as ToolSession;
}

describe("loader session overrides", () => {
	test("applies an override in one scope without leaking to another or going stale after revision changes", async () => {
		const root = await tempDir("zeta-plugin-scope-loader-");
		const home = path.join(root, "home");
		const cwd = path.join(root, "project");
		await fs.mkdir(cwd, { recursive: true });
		await plantPluginRoot({ home, cwd, name: "demo-plugin" });

		const scopeA = createSessionPluginScope();
		const scopeB = createSessionPluginScope();

		expect((await getEnabledPlugins(cwd, { home, pluginScope: scopeA })).map(plugin => plugin.name)).toEqual([
			"demo-plugin",
		]);
		expect((await getEnabledPlugins(cwd, { home, pluginScope: scopeB })).map(plugin => plugin.name)).toEqual([
			"demo-plugin",
		]);

		scopeA.setOverride(["demo-plugin"], false);
		expect(await getEnabledPlugins(cwd, { home, pluginScope: scopeA })).toEqual([]);
		expect((await getEnabledPlugins(cwd, { home, pluginScope: scopeB })).map(plugin => plugin.name)).toEqual([
			"demo-plugin",
		]);

		// Same scope, new revision: cache must not return the stale disabled result.
		scopeA.setOverride(["demo-plugin"], true);
		expect((await getEnabledPlugins(cwd, { home, pluginScope: scopeA })).map(plugin => plugin.name)).toEqual([
			"demo-plugin",
		]);

		const listed = await listInstalledPlugins(cwd, { home, pluginScope: scopeA });
		expect(listed).toHaveLength(1);
		expect(listed[0]?.enabled).toBe(true);
	});

	test("active AsyncLocalStorage scope drives discovery and list", async () => {
		const root = await tempDir("zeta-plugin-scope-als-");
		const home = path.join(root, "home");
		const cwd = path.join(root, "project");
		await fs.mkdir(cwd, { recursive: true });
		await plantPluginRoot({ home, cwd, name: "als-plugin" });

		const scope = createSessionPluginScope();
		scope.setOverride(["als-plugin"], false);

		const enabled = await runWithSessionPluginScope(scope, () => getEnabledPlugins(cwd, { home }));
		expect(enabled).toEqual([]);
		const installed = await runWithSessionPluginScope(scope, () => listInstalledPlugins(cwd, { home }));
		expect(installed.map(plugin => [plugin.name, plugin.enabled])).toEqual([["als-plugin", false]]);
	});
});

describe("session-owned installs", () => {
	test("PluginManager.link marks a session-owned plugin visible only to its scope; global link stays global", async () => {
		const root = await tempDir("zeta-plugin-scope-link-");
		const home = path.join(root, "home");
		const cwd = path.join(root, "project");
		const pluginsDir = path.join(home, ".zeta", "plugins");
		await fs.mkdir(path.join(pluginsDir, "node_modules"), { recursive: true });
		await fs.mkdir(cwd, { recursive: true });
		const { lockfile } = mockPluginPaths(pluginsDir);

		const scopeA = createSessionPluginScope();
		const scopeB = createSessionPluginScope();
		const sessionPluginDir = await createLocalPlugin(root, "session-plugin");
		const globalPluginDir = await createLocalPlugin(root, "global-plugin");

		await new PluginManager(cwd, scopeA).link(sessionPluginDir);
		await new PluginManager(cwd, null).link(globalPluginDir);

		const lock = await Bun.file(lockfile).json();
		expect(lock.plugins["session-plugin"].sessionId).toBe(scopeA.id);
		expect(lock.plugins["global-plugin"].sessionId).toBeUndefined();

		expect((await new PluginManager(cwd, scopeA).list()).map(plugin => plugin.name).sort()).toEqual([
			"global-plugin",
			"session-plugin",
		]);
		expect((await new PluginManager(cwd, scopeB).list()).map(plugin => plugin.name)).toEqual(["global-plugin"]);
		expect((await new PluginManager(cwd, null).list()).map(plugin => plugin.name)).toEqual(["global-plugin"]);

		expect(
			(await runWithSessionPluginScope(scopeA, () => getEnabledPlugins(cwd, { home })))
				.map(plugin => plugin.name)
				.sort(),
		).toEqual(["global-plugin", "session-plugin"]);
		expect(
			(await runWithSessionPluginScope(scopeB, () => getEnabledPlugins(cwd, { home }))).map(plugin => plugin.name),
		).toEqual(["global-plugin"]);
		expect((await getEnabledPlugins(cwd, { home })).map(plugin => plugin.name)).toEqual(["global-plugin"]);

		const ctx = {
			cwd,
			home,
			repoRoot: null,
			extensionRoots: { explicit: [], configured: [], configuredLevel: "user" as const, mode: "merge" as const },
		};
		const rootsA = await runWithSessionPluginScope(scopeA, () => listZetaExtensionRoots(ctx));
		expect(rootsA.map(root => root.name).sort()).toEqual(["global-plugin", "session-plugin"]);
		const rootsB = await runWithSessionPluginScope(scopeB, () => listZetaExtensionRoots(ctx));
		expect(rootsB.map(root => root.name)).toEqual(["global-plugin"]);
	});
});

describe("plugin_manager tool session scope", () => {
	test("defaults install/set_enabled/uninstall to this session and honors explicit scope: all", async () => {
		const root = await tempDir("zeta-plugin-tool-scope-");
		const home = path.join(root, "home");
		const cwd = path.join(root, "project");
		const pluginsDir = path.join(home, ".zeta", "plugins");
		await fs.mkdir(path.join(pluginsDir, "node_modules"), { recursive: true });
		await fs.mkdir(cwd, { recursive: true });
		const { lockfile } = mockPluginPaths(pluginsDir);

		const scopeA = createSessionPluginScope();
		const scopeB = createSessionPluginScope();
		const tool = new PluginManagerTool(toolSession(cwd, scopeA));

		// Session-scoped local install.
		const scopedDir = await createLocalPlugin(root, "tool-scoped-plugin");
		const scopedResult = await tool.execute("1", { action: "install", target: scopedDir });
		expect(scopedResult.details?.scope).toBe("session");
		expect(scopedResult.details?.sessionId).toBe(scopeA.id);
		expect(scopedResult.details?.plugin?.ownership).toBe("session");

		let lock = await Bun.file(lockfile).json();
		expect(lock.plugins["tool-scoped-plugin"].sessionId).toBe(scopeA.id);
		expect((await new PluginManager(cwd, scopeA).list()).map(plugin => plugin.name)).toContain("tool-scoped-plugin");
		expect((await new PluginManager(cwd, scopeB).list()).map(plugin => plugin.name)).not.toContain(
			"tool-scoped-plugin",
		);
		expect((await new PluginManager(cwd, null).list()).map(plugin => plugin.name)).not.toContain(
			"tool-scoped-plugin",
		);

		// Explicit global install writes no session marker and is visible everywhere.
		const globalDir = await createLocalPlugin(root, "tool-global-plugin");
		const globalResult = await tool.execute("2", { action: "install", target: globalDir, scope: "all" });
		expect(globalResult.details?.scope).toBe("all");
		expect(globalResult.details?.plugin?.ownership).toBe("global");
		lock = await Bun.file(lockfile).json();
		expect(lock.plugins["tool-global-plugin"].sessionId).toBeUndefined();
		expect((await new PluginManager(cwd, scopeB).list()).map(plugin => plugin.name)).toContain("tool-global-plugin");

		// Session set_enabled writes a live override and never mutates the persisted lockfile.
		const enabledOff = await tool.execute("3", {
			action: "set_enabled",
			target: "tool-global-plugin",
			enabled: false,
		});
		expect(enabledOff.details?.scope).toBe("session");
		expect(enabledOff.details?.plugin?.enabled).toBe(false);
		lock = await Bun.file(lockfile).json();
		expect(lock.plugins["tool-global-plugin"].enabled).toBe(true);
		expect((await new PluginManager(cwd, scopeA).getPlugin("tool-global-plugin"))?.enabled).toBe(false);
		expect((await new PluginManager(cwd, scopeB).getPlugin("tool-global-plugin"))?.enabled).toBe(true);

		const listed = await tool.execute("3b", { action: "list" });
		const listedGlobal = listed.details?.plugins?.find(plugin => plugin.name === "tool-global-plugin");
		expect(listedGlobal?.enabled).toBe(false);
		expect(listedGlobal?.ownership).toBe("global");
		const listedScoped = listed.details?.plugins?.find(plugin => plugin.name === "tool-scoped-plugin");
		expect(listedScoped?.ownership).toBe("session");
		expect(listedScoped?.sessionId).toBe(scopeA.id);

		// Explicit global set_enabled persists to the lockfile.
		const globalOff = await tool.execute("4", {
			action: "set_enabled",
			target: "tool-global-plugin",
			enabled: false,
			scope: "all",
		});
		expect(globalOff.details?.scope).toBe("all");
		lock = await Bun.file(lockfile).json();
		expect(lock.plugins["tool-global-plugin"].enabled).toBe(false);
		expect((await new PluginManager(cwd, scopeB).getPlugin("tool-global-plugin"))?.enabled).toBe(false);

		// Session uninstall of a globally owned plugin only disables it for this session.
		const disabledGlobal = await tool.execute("5", { action: "uninstall", target: "tool-global-plugin" });
		expect(disabledGlobal.details?.plugin?.ownership).toBe("global");
		expect(disabledGlobal.details?.note).toContain("globally installed");
		expect(await fs.lstat(path.join(pluginsDir, "node_modules", "tool-global-plugin"))).toBeDefined();
		lock = await Bun.file(lockfile).json();
		expect(lock.plugins["tool-global-plugin"]).toBeDefined();

		// Session uninstall of a session-owned plugin removes the physical install.
		await tool.execute("6", { action: "uninstall", target: "tool-scoped-plugin" });
		await expect(fs.lstat(path.join(pluginsDir, "node_modules", "tool-scoped-plugin"))).rejects.toHaveProperty(
			"code",
			"ENOENT",
		);
		lock = await Bun.file(lockfile).json();
		expect(lock.plugins["tool-scoped-plugin"]).toBeUndefined();

		// Explicit global uninstall removes the physical global install.
		await tool.execute("7", { action: "uninstall", target: "tool-global-plugin", scope: "all" });
		await expect(fs.lstat(path.join(pluginsDir, "node_modules", "tool-global-plugin"))).rejects.toHaveProperty(
			"code",
			"ENOENT",
		);
		lock = await Bun.file(lockfile).json();
		expect(lock.plugins["tool-global-plugin"]).toBeUndefined();
	});

	test("supports marketplace plugin targets with session scope by default", async () => {
		const root = await tempDir("zeta-plugin-tool-marketplace-");
		const home = path.join(root, "home");
		const cwd = path.join(root, "project");
		const pluginsDir = path.join(home, ".zeta", "plugins");
		await fs.mkdir(path.join(pluginsDir, "node_modules"), { recursive: true });
		await fs.mkdir(cwd, { recursive: true });
		const { lockfile } = mockPluginPaths(pluginsDir);
		spyOn(piUtils, "getMarketplacesRegistryPath").mockReturnValue(path.join(home, ".zeta", "marketplaces.json"));
		const fixture = await buildMarketplaceFixture(root);
		const registrar = new MarketplaceManager(marketplaceOptions(home, null));
		await registrar.addMarketplace(fixture);

		const scopeA = createSessionPluginScope();
		const scopeB = createSessionPluginScope();
		const tool = new PluginManagerTool(toolSession(cwd, scopeA));

		const installed = await tool.execute("1", { action: "install", target: "hello-plugin@test-marketplace" });
		expect(installed.details?.scope).toBe("session");
		expect(installed.details?.plugin?.ownership).toBe("session");
		expect(installed.details?.plugin?.enabled).toBe(true);
		let lock = await Bun.file(lockfile).json();
		expect(lock.plugins["hello-plugin"].sessionId).toBe(scopeA.id);

		expect(
			(await runWithSessionPluginScope(scopeA, () => getEnabledPlugins(cwd, { home }))).map(plugin => plugin.name),
		).toEqual(["hello-plugin"]);
		expect(
			(await runWithSessionPluginScope(scopeB, () => getEnabledPlugins(cwd, { home }))).map(plugin => plugin.name),
		).toEqual([]);

		// Session set_enabled on a marketplace id is an override and leaves state persisted.
		const toggled = await tool.execute("2", {
			action: "set_enabled",
			target: "hello-plugin@test-marketplace",
			enabled: false,
		});
		expect(toggled.details?.scope).toBe("session");
		expect(toggled.details?.plugin?.enabled).toBe(false);
		lock = await Bun.file(lockfile).json();
		expect(lock.plugins["hello-plugin"].enabled).toBe(true);
		expect(
			(await runWithSessionPluginScope(scopeA, () => getEnabledPlugins(cwd, { home }))).map(plugin => plugin.name),
		).toEqual([]);
		expect(
			(await runWithSessionPluginScope(scopeB, () => getEnabledPlugins(cwd, { home }))).map(plugin => plugin.name),
		).toEqual([]);

		// Session uninstall removes the session-owned marketplace entry.
		const removed = await tool.execute("3", { action: "uninstall", target: "hello-plugin@test-marketplace" });
		expect(removed.details?.plugin?.enabled).toBe(false);
		const registry = await Bun.file(path.join(pluginsDir, "installed_plugins.json")).json();
		expect(registry.plugins["hello-plugin@test-marketplace"]).toBeUndefined();
	});

	test("scope: all uninstalls a session-owned plugin physically", async () => {
		const root = await tempDir("zeta-plugin-tool-all-session-owned-");
		const home = path.join(root, "home");
		const cwd = path.join(root, "project");
		const pluginsDir = path.join(home, ".zeta", "plugins");
		await fs.mkdir(path.join(pluginsDir, "node_modules"), { recursive: true });
		await fs.mkdir(cwd, { recursive: true });
		const { lockfile } = mockPluginPaths(pluginsDir);

		const scopeA = createSessionPluginScope();
		const tool = new PluginManagerTool(toolSession(cwd, scopeA));
		const dir = await createLocalPlugin(root, "session-owned-plugin");
		await tool.execute("1", { action: "install", target: dir });

		await tool.execute("2", { action: "uninstall", target: "session-owned-plugin", scope: "all" });
		await expect(fs.lstat(path.join(pluginsDir, "node_modules", "session-owned-plugin"))).rejects.toHaveProperty(
			"code",
			"ENOENT",
		);
		const lock = await Bun.file(lockfile).json();
		expect(lock.plugins["session-owned-plugin"]).toBeUndefined();
	});
});

async function buildMarketplaceFixture(root: string): Promise<string> {
	const marketplaceDir = path.join(root, "marketplace");
	const pluginDir = path.join(marketplaceDir, "plugins", "hello-plugin");
	await fs.mkdir(path.join(marketplaceDir, ".claude-plugin"), { recursive: true });
	await fs.mkdir(path.join(pluginDir, ".claude-plugin"), { recursive: true });
	await writeJson(path.join(marketplaceDir, ".claude-plugin", "marketplace.json"), {
		name: "test-marketplace",
		owner: { name: "Test Author" },
		plugins: [
			{
				name: "hello-plugin",
				source: "./plugins/hello-plugin",
				version: "1.0.0",
			},
		],
	});
	await writeJson(path.join(pluginDir, ".claude-plugin", "plugin.json"), {
		name: "hello-plugin",
		version: "1.0.0",
	});
	await writeJson(path.join(pluginDir, "package.json"), {
		name: "hello-plugin",
		version: "1.0.0",
		zeta: { extensions: ["./index.ts"] },
	});
	await Bun.write(path.join(pluginDir, "index.ts"), "export default {};\n");
	return marketplaceDir;
}

function marketplaceOptions(home: string, scope: SessionPluginScope | null) {
	const pluginsDir = path.join(home, ".zeta", "plugins");
	return {
		marketplacesRegistryPath: path.join(home, ".zeta", "marketplaces.json"),
		installedRegistryPath: path.join(pluginsDir, "installed_plugins.json"),
		marketplacesCacheDir: path.join(pluginsDir, "cache", "marketplaces"),
		pluginsCacheDir: path.join(pluginsDir, "cache", "plugins"),
		pluginScope: scope,
	};
}

describe("marketplace session scope", () => {
	test("session-scoped marketplace install is visible/loaded only in its owning scope", async () => {
		const root = await tempDir("zeta-marketplace-session-scope-");
		const home = path.join(root, "home");
		const cwd = path.join(root, "project");
		await fs.mkdir(cwd, { recursive: true });
		const fixture = await buildMarketplaceFixture(root);
		const scopeA = createSessionPluginScope();
		const scopeB = createSessionPluginScope();
		const mktA = new MarketplaceManager(marketplaceOptions(home, scopeA));
		const mktB = new MarketplaceManager(marketplaceOptions(home, scopeB));
		const mktGlobal = new MarketplaceManager(marketplaceOptions(home, null));

		await mktA.addMarketplace(fixture);
		const entry = await mktA.installPlugin("hello-plugin", "test-marketplace");
		expect(entry.sessionId).toBe(scopeA.id);

		expect((await mktA.listInstalledPlugins()).map(summary => summary.id)).toEqual(["hello-plugin@test-marketplace"]);
		expect(await mktB.listInstalledPlugins()).toEqual([]);
		expect(await mktGlobal.listInstalledPlugins()).toEqual([]);

		const loadedA = await runWithSessionPluginScope(scopeA, () => getEnabledPlugins(cwd, { home }));
		expect(loadedA.map(plugin => plugin.name)).toEqual(["hello-plugin"]);
		const loadedB = await runWithSessionPluginScope(scopeB, () => getEnabledPlugins(cwd, { home }));
		expect(loadedB).toEqual([]);
		expect(await getEnabledPlugins(cwd, { home })).toEqual([]);

		// Discovery roots are scope-filtered and cached per scope id/revision.
		expect((await runWithSessionPluginScope(scopeB, () => listClaudePluginRoots(home, cwd))).roots).toEqual([]);
		expect(
			(await runWithSessionPluginScope(scopeA, () => listClaudePluginRoots(home, cwd))).roots.map(
				rootEntry => rootEntry.id,
			),
		).toEqual(["hello-plugin@test-marketplace"]);
		expect((await runWithSessionPluginScope(scopeB, () => listClaudePluginRoots(home, cwd))).roots).toEqual([]);
	});

	test("session set_enabled/override re-enables a globally disabled marketplace entry without changing persisted state", async () => {
		const root = await tempDir("zeta-marketplace-session-override-");
		const home = path.join(root, "home");
		const cwd = path.join(root, "project");
		await fs.mkdir(cwd, { recursive: true });
		const fixture = await buildMarketplaceFixture(root);
		const scopeA = createSessionPluginScope();
		const scopeB = createSessionPluginScope();
		const mktA = new MarketplaceManager(marketplaceOptions(home, scopeA));
		const mktB = new MarketplaceManager(marketplaceOptions(home, scopeB));
		const mktGlobal = new MarketplaceManager(marketplaceOptions(home, null));

		await mktGlobal.addMarketplace(fixture);
		await mktGlobal.installPlugin("hello-plugin", "test-marketplace");
		await mktGlobal.setPluginEnabled("hello-plugin@test-marketplace", false);

		const pluginsDir = path.join(home, ".zeta", "plugins");
		const lockPath = path.join(pluginsDir, "zeta-plugins.lock.json");
		const persistedBefore = await Bun.file(lockPath).json();

		expect((await runWithSessionPluginScope(scopeA, () => listClaudePluginRoots(home, cwd))).roots).toEqual([]);
		expect(
			(await runWithSessionPluginScope(scopeA, () => getEnabledPlugins(cwd, { home }))).map(plugin => plugin.name),
		).toEqual([]);

		// A direct scope override (new revision) invalidates the scoped discovery cache
		// without an explicit cache clear, then clears back to the globally disabled state.
		scopeA.setOverride(["hello-plugin@test-marketplace"], true);
		expect(
			(await runWithSessionPluginScope(scopeA, () => listClaudePluginRoots(home, cwd))).roots.map(
				rootEntry => rootEntry.id,
			),
		).toEqual(["hello-plugin@test-marketplace"]);
		scopeA.setOverride(["hello-plugin@test-marketplace"], undefined);
		expect((await runWithSessionPluginScope(scopeA, () => listClaudePluginRoots(home, cwd))).roots).toEqual([]);

		// Session override through the marketplace manager re-enables only scope A.
		await mktA.setPluginEnabled("hello-plugin@test-marketplace", true);
		const persistedAfter = await Bun.file(lockPath).json();
		expect(persistedAfter).toEqual(persistedBefore);
		const registry = await Bun.file(path.join(pluginsDir, "installed_plugins.json")).json();
		expect(registry.plugins["hello-plugin@test-marketplace"][0].enabled).toBe(false);

		expect(
			(await runWithSessionPluginScope(scopeA, () => listClaudePluginRoots(home, cwd))).roots.map(
				rootEntry => rootEntry.id,
			),
		).toEqual(["hello-plugin@test-marketplace"]);
		expect((await runWithSessionPluginScope(scopeB, () => listClaudePluginRoots(home, cwd))).roots).toEqual([]);
		expect(
			(await runWithSessionPluginScope(scopeA, () => getEnabledPlugins(cwd, { home }))).map(plugin => plugin.name),
		).toEqual(["hello-plugin"]);
		expect(
			(await runWithSessionPluginScope(scopeB, () => getEnabledPlugins(cwd, { home }))).map(plugin => plugin.name),
		).toEqual([]);
		const listedA = await mktA.listInstalledPlugins();
		expect(listedA[0]?.entries[0]?.enabled).toBe(true);
		const listedB = await mktB.listInstalledPlugins();
		expect(listedB[0]?.entries[0]?.enabled).toBe(false);
	});

	test("session uninstall disables a globally owned marketplace plugin; session-owned uninstall removes it", async () => {
		const root = await tempDir("zeta-marketplace-session-uninstall-");
		const home = path.join(root, "home");
		const cwd = path.join(root, "project");
		await fs.mkdir(cwd, { recursive: true });
		const fixture = await buildMarketplaceFixture(root);
		const scopeA = createSessionPluginScope();
		const mktA = new MarketplaceManager(marketplaceOptions(home, scopeA));
		const mktGlobal = new MarketplaceManager(marketplaceOptions(home, null));

		await mktGlobal.addMarketplace(fixture);
		await mktGlobal.installPlugin("hello-plugin", "test-marketplace");
		await mktA.uninstallPlugin("hello-plugin@test-marketplace");
		expect((await mktGlobal.listInstalledPlugins()).map(summary => summary.id)).toEqual([
			"hello-plugin@test-marketplace",
		]);
		const listedA = await mktA.listInstalledPlugins();
		expect(listedA[0]?.entries[0]?.enabled).toBe(false);

		// A session-owned install is physically removed by its owning session.
		const scopeB = createSessionPluginScope();
		const mktB = new MarketplaceManager(marketplaceOptions(home, scopeB));
		await mktB.installPlugin("hello-plugin", "test-marketplace", { force: true });
		expect((await mktB.listInstalledPlugins()).some(summary => summary.id === "hello-plugin@test-marketplace")).toBe(
			true,
		);
		await mktB.uninstallPlugin("hello-plugin@test-marketplace");
		expect((await mktB.listInstalledPlugins()).some(summary => summary.id === "hello-plugin@test-marketplace")).toBe(
			false,
		);
	});
});
