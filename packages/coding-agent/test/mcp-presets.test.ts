import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { clearCache as clearFsCache } from "@linxiraos/zeta/capability/fs";
import { getPathsForTab, getUi, hasUi } from "@linxiraos/zeta/config/settings-schema";
import { createSettingsHost } from "@linxiraos/zeta/config/settings-ui";
import { ZH_SETTING_TEXTS } from "@linxiraos/zeta/config/settings-zh";
import { all } from "@linxiraos/zeta/config/registry";
import { reset as resetDiscoveryCache, initializeWithSettings } from "@linxiraos/zeta/discovery";
import { loadAllMCPConfigs } from "@linxiraos/zeta/mcp/config";
import type { MCPConfigFile, MCPServerConfig } from "@linxiraos/zeta/mcp/types";
import { cfgMcpPresetSculta, cfgMcpPresetStylekit } from "@linxiraos/zeta/mcp/settings";
import {
	describeMcpPreset,
	installMcpPreset,
	installMcpServer,
	listMcpPresets,
	uninstallMcpPreset,
} from "@linxiraos/zeta/mcp/management";
import { MCPManager } from "@linxiraos/zeta/mcp/manager";
import { createExtensionDashboardRuntime } from "@linxiraos/zeta/modes/components/extensions/dashboard-runtime";
import { loadAllExtensions } from "@linxiraos/zeta/modes/components/extensions/state-manager";
import { ExtensionDashboardModel } from "@linxiraos/zeta/ui/overlays/panels/extensions-dashboard-model";
import type { ExtensionDashboardRuntime } from "@linxiraos/zeta/extensibility/inventory/extension-dashboard";
import type { Extension } from "@linxiraos/zeta/extensibility/inventory/types";
import { isBuiltinAllowedByToolProfile } from "@linxiraos/zeta/tools/tool-policy";
import { __resetDirsFromEnvForTests, getMCPConfigPath, removeWithRetries, setAgentDir } from "@linxiraos/pi-utils";

const FIXTURE_PATH = path.join(import.meta.dir, "fixtures", "on-demand-mcp.ts");

describe("built-in MCP presets", () => {
	let projectDir = "";
	let userDir = "";
	let releaseSettings: (() => void) | undefined;

	beforeEach(async () => {
		resetSettingsForTest();
		projectDir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-mcp-preset-project-"));
		userDir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-mcp-preset-user-"));
		setAgentDir(userDir);
		clearFsCache();
		resetDiscoveryCache();
	});

	afterEach(async () => {
		releaseSettings?.();
		releaseSettings = undefined;
		resetSettingsForTest();
		resetDiscoveryCache();
		clearFsCache();
		__resetDirsFromEnvForTests();
		await removeWithRetries(projectDir);
		await removeWithRetries(userDir);
	});

	async function writeConfig(scope: "user" | "project", config: MCPConfigFile): Promise<void> {
		const filePath =
			scope === "user" ? getMCPConfigPath("user", projectDir) : path.join(projectDir, ".zeta", "mcp.json");
		await fs.mkdir(path.dirname(filePath), { recursive: true });
		await fs.writeFile(filePath, JSON.stringify(config, null, 2));
	}

	function bind(settings: Settings): Settings {
		releaseSettings?.();
		releaseSettings = initializeWithSettings(settings);
		return settings;
	}

	it("is absent by default and the StyleKit/Sculta settings are visible in TUI/web tools tab with zh copy", async () => {
		expect(cfgMcpPresetStylekit.default).toBe(false);
		expect(cfgMcpPresetSculta.default).toBe(false);
		const settings = bind(Settings.isolated({}));
		const config = await loadAllMCPConfigs(projectDir, { filterExa: false });
		expect(config.configs.stylekit).toBeUndefined();
		expect(config.configs.sculta).toBeUndefined();

		// TUI settings panel (ordered registry) and web tab enumeration both show them.
		const registered = all().find(setting => setting.id === "mcp.presets.stylekit");
		expect(registered).toBeDefined();
		expect(registered?.ui).toMatchObject({ tab: "tools", group: "Discovery & MCP", label: "StyleKit MCP" });
		expect(getUi("mcp.presets.stylekit")).toMatchObject({ tab: "tools", group: "Discovery & MCP" });
		expect(hasUi("mcp.presets.stylekit")).toBe(true);
		expect(getPathsForTab("tools")).toContain("mcp.presets.stylekit");
		const tuiEntry = createSettingsHost().entries.find(entry => entry.path === "mcp.presets.stylekit");
		expect(tuiEntry).toMatchObject({
			path: "mcp.presets.stylekit",
			type: "boolean",
			ui: { tab: "tools", group: "Discovery & MCP", label: "StyleKit MCP" },
		});
		expect(ZH_SETTING_TEXTS["mcp.presets.stylekit"]?.label).toBe("StyleKit MCP");
		expect(ZH_SETTING_TEXTS["mcp.presets.stylekit"]?.description).toBeTruthy();

		const registeredSculta = all().find(setting => setting.id === "mcp.presets.sculta");
		expect(registeredSculta).toBeDefined();
		expect(registeredSculta?.ui).toMatchObject({
			tab: "tools",
			group: "Discovery & MCP",
			label: "Sculta 3D MCP",
		});
		expect(getUi("mcp.presets.sculta")).toMatchObject({ tab: "tools", group: "Discovery & MCP" });
		expect(hasUi("mcp.presets.sculta")).toBe(true);
		expect(getPathsForTab("tools")).toContain("mcp.presets.sculta");
		const scultaTuiEntry = createSettingsHost().entries.find(entry => entry.path === "mcp.presets.sculta");
		expect(scultaTuiEntry).toMatchObject({
			path: "mcp.presets.sculta",
			type: "boolean",
			ui: { tab: "tools", group: "Discovery & MCP", label: "Sculta 3D MCP" },
		});
		expect(ZH_SETTING_TEXTS["mcp.presets.sculta"]?.label).toBe("Sculta 3D MCP");
		expect(ZH_SETTING_TEXTS["mcp.presets.sculta"]?.description).toBeTruthy();

		// Registry-only rows are in the web tab list, not just schema-owned ones.
		expect(getPathsForTab("tools")).toContain("mcp.evalNamespaces");
		expect(settings).toBeDefined();
	});

	it("installs the preset setting, never writes mcp.json, and is idempotent plus reversible", async () => {
		const settings = bind(Settings.isolated({}));
		const host = { settings, cwd: projectDir };
		const first = await installMcpPreset(host, "stylekit");
		expect(first.changed).toBe(true);
		expect(cfgMcpPresetStylekit.get(settings)).toBe(true);
		const second = await installMcpPreset(host, "stylekit");
		expect(second.changed).toBe(false);
		// No mcp.json shadow-write occurred in either scope.
		await expect(fs.stat(getMCPConfigPath("user", projectDir))).rejects.toThrow();
		await expect(fs.stat(path.join(projectDir, ".zeta", "mcp.json"))).rejects.toThrow();

		const loaded = await loadAllMCPConfigs(projectDir, { filterExa: false });
		expect(loaded.configs.stylekit).toMatchObject({
			type: "http",
			url: "https://www.stylekit.top/mcp",
			timeout: 60_000,
			instructions: false,
			toolExposure: "on-demand",
		});
		expect(loaded.sources.stylekit?.provider).toBe("mcp-presets");

		const removed = await uninstallMcpPreset(host, "stylekit");
		expect(removed.changed).toBe(true);
		expect(cfgMcpPresetStylekit.get(settings)).toBe(false);
		const after = await loadAllMCPConfigs(projectDir, { filterExa: false });
		expect(after.configs.stylekit).toBeUndefined();
	});

	it("installs the Sculta stdio preset with four tools, exposes it directly, and never writes mcp.json", async () => {
		const settings = bind(Settings.isolated({}));
		const host = { settings, cwd: projectDir };
		const first = await installMcpPreset(host, "sculta");
		expect(first.changed).toBe(true);
		expect(first.message).toContain("tools are exposed");
		expect(cfgMcpPresetSculta.get(settings)).toBe(true);
		await expect(fs.stat(getMCPConfigPath("user", projectDir))).rejects.toThrow();
		await expect(fs.stat(path.join(projectDir, ".zeta", "mcp.json"))).rejects.toThrow();

		const loaded = await loadAllMCPConfigs(projectDir, { filterExa: false });
		expect(loaded.configs.sculta).toMatchObject({
			type: "stdio",
			command: "npx",
			args: ["-y", "-p", "sculta-3d@0.4.7", "sculta-mcp"],
			timeout: 120_000,
			instructions: false,
			toolExposure: "all",
		});
		expect(loaded.sources.sculta?.provider).toBe("mcp-presets");

		const views = await listMcpPresets(host);
		expect(views.find(view => view.id === "sculta")).toMatchObject({
			installed: true,
			toolExposure: "all",
			toolCount: 4,
			readOnly: false,
		});
		expect(views.find(view => view.id === "stylekit")).toMatchObject({ readOnly: true });

		const detail = await describeMcpPreset(host, "sculta");
		expect(detail.config).toMatchObject({
			type: "stdio",
			command: "npx",
			args: ["-y", "-p", "sculta-3d@0.4.7", "sculta-mcp"],
		});
		expect(detail.tools.map(tool => [tool.name, tool.mintedName, tool.readOnly])).toEqual([
			["eval", "mcp__sculta_eval", false],
			["inspect", "mcp__sculta_inspect", true],
			["tx", "mcp__sculta_tx", false],
			["export", "mcp__sculta_export", false],
		]);

		const second = await installMcpPreset(host, "sculta");
		expect(second.changed).toBe(false);
		const removed = await uninstallMcpPreset(host, "sculta");
		expect(removed.changed).toBe(true);
		expect(cfgMcpPresetSculta.get(settings)).toBe(false);
		const after = await loadAllMCPConfigs(projectDir, { filterExa: false });
		expect(after.configs.sculta).toBeUndefined();
	});

	it("lets a same-named user Sculta server shadow the preset", async () => {
		const settings = bind(Settings.isolated({}));
		await installMcpPreset({ settings, cwd: projectDir }, "sculta");
		await writeConfig("user", {
			mcpServers: {
				sculta: { type: "stdio", command: "sculta-mcp", args: ["--native"] },
			},
		});
		clearFsCache();
		const loaded = await loadAllMCPConfigs(projectDir, { filterExa: false });
		expect(loaded.configs.sculta).toMatchObject({
			type: "stdio",
			command: "sculta-mcp",
			args: ["--native"],
		});
		expect(loaded.sources.sculta?.provider).toBe("native");

		const views = await listMcpPresets({ settings, cwd: projectDir });
		expect(views.find(view => view.id === "sculta")).toMatchObject({
			installed: true,
			shadowed: true,
			shadowedBy: "native",
		});
	});

	it("preserves unrelated keys when installing/updating custom servers and is idempotent", async () => {
		const settings = bind(Settings.isolated({}));
		const host = { settings, cwd: projectDir };
		const userMcp = getMCPConfigPath("user", projectDir);
		await writeConfig("user", {
			mcpServers: { existing: { type: "stdio", command: "existing-cmd" } },
			disabledServers: ["other"],
		});
		const input = { name: "custom", url: "https://mcp.example.com/mcp", scope: "user" as const };
		const first = await installMcpServer(host, input);
		expect(first.changed).toBe(true);
		const config = JSON.parse(await fs.readFile(userMcp, "utf-8")) as MCPConfigFile;
		expect(config.mcpServers?.existing).toEqual({ type: "stdio", command: "existing-cmd" });
		expect(config.disabledServers).toEqual(["other"]);
		expect(config.mcpServers?.custom).toEqual({ type: "http", url: "https://mcp.example.com/mcp" });

		const second = await installMcpServer(host, input);
		expect(second.changed).toBe(false);

		// A different config converges in place (still preserving siblings).
		const third = await installMcpServer(host, {
			...input,
			url: "https://mcp.example.com/v2",
			toolExposure: "on-demand",
		});
		expect(third.changed).toBe(true);
		const updated = JSON.parse(await fs.readFile(userMcp, "utf-8")) as MCPConfigFile;
		expect(updated.mcpServers?.custom).toEqual({
			type: "http",
			url: "https://mcp.example.com/v2",
			toolExposure: "on-demand",
		});
		expect(updated.mcpServers?.existing).toEqual({ type: "stdio", command: "existing-cmd" });

		// Invalid config is rejected before touching the file.
		await expect(installMcpServer(host, { name: "bad", url: "ftp://invalid.example/mcp" })).rejects.toThrow(
			/http or https/,
		);
		const unchanged = JSON.parse(await fs.readFile(userMcp, "utf-8")) as MCPConfigFile;
		expect(unchanged.mcpServers?.bad).toBeUndefined();

		// Project scope writes .zeta/mcp.json.
		const projectInput = { name: "proj-server", command: "proj-cmd", scope: "project" as const };
		await installMcpServer(host, projectInput);
		const projectConfig = JSON.parse(
			await fs.readFile(path.join(projectDir, ".zeta", "mcp.json"), "utf-8"),
		) as MCPConfigFile;
		expect(projectConfig.mcpServers?.["proj-server"]).toEqual({ type: "stdio", command: "proj-cmd" });
	});

	it("lets same-name higher-priority config win and dedupes a same-URL alias", async () => {
		const settings = bind(Settings.isolated({}));
		await installMcpPreset({ settings, cwd: projectDir }, "stylekit");

		// Same name in user config wins over the preset.
		await writeConfig("user", {
			mcpServers: { stylekit: { type: "stdio", command: "custom-stylekit" } },
		});
		clearFsCache();
		const sameName = await loadAllMCPConfigs(projectDir, { filterExa: false });
		expect(sameName.configs.stylekit).toMatchObject({ type: "stdio", command: "custom-stylekit" });
		expect(sameName.sources.stylekit?.provider).toBe("native");

		// Same URL under another name shadows the preset by connection equivalence.
		await writeConfig("user", {
			mcpServers: {
				"my-stylekit": { type: "http", url: "https://www.stylekit.top/mcp" },
			},
		});
		clearFsCache();
		const sameUrl = await loadAllMCPConfigs(projectDir, { filterExa: false });
		expect(Object.keys(sameUrl.configs)).toEqual(["my-stylekit"]);
		expect(sameUrl.configs.stylekit).toBeUndefined();

		// Preset list reports the shadow relationship.
		const views = await listMcpPresets({ settings, cwd: projectDir });
		expect(views.find(view => view.id === "stylekit")).toMatchObject({
			installed: true,
			shadowed: true,
			shadowedBy: "my-stylekit",
		});
	});

	it("respects disabledServers and disabledProviders", async () => {
		const settings = bind(Settings.isolated({}));
		await installMcpPreset({ settings, cwd: projectDir }, "stylekit");
		await writeConfig("user", { mcpServers: {}, disabledServers: ["stylekit"] });
		clearFsCache();
		let loaded = await loadAllMCPConfigs(projectDir, { filterExa: false });
		expect(loaded.configs.stylekit).toBeUndefined();

		// Provider switch disables the preset source entirely.
		const disabledProviders = bind(Settings.isolated({ disabledProviders: ["mcp-presets"] }));
		await installMcpPreset({ settings: disabledProviders, cwd: projectDir }, "stylekit");
		loaded = await loadAllMCPConfigs(projectDir, { filterExa: false });
		expect(loaded.configs.stylekit).toBeUndefined();
	});

	it("skips a project-layer preset enable (user/global scope only)", async () => {
		await fs.mkdir(path.join(projectDir, ".zeta"), { recursive: true });
		await fs.writeFile(
			path.join(projectDir, ".zeta", "config.yml"),
			"mcp:\n  presets:\n    stylekit: true\n    sculta: true\n",
		);
		const settings = bind(await Settings.loadIsolated({ cwd: projectDir, agentDir: userDir, inMemory: true }));
		expect(cfgMcpPresetStylekit.get(settings)).toBe(true);
		expect(cfgMcpPresetStylekit.provenance(settings)).toBe("project");
		expect(cfgMcpPresetSculta.get(settings)).toBe(true);
		expect(cfgMcpPresetSculta.provenance(settings)).toBe("project");
		const loaded = await loadAllMCPConfigs(projectDir, { filterExa: false });
		expect(loaded.configs.stylekit).toBeUndefined();
		expect(loaded.configs.sculta).toBeUndefined();

		const views = await listMcpPresets({ settings, cwd: projectDir });
		expect(views.find(view => view.id === "stylekit")).toMatchObject({
			projectBlocked: true,
			installed: false,
		});
		expect(views.find(view => view.id === "sculta")).toMatchObject({
			projectBlocked: true,
			installed: false,
		});
		await expect(installMcpPreset({ settings, cwd: projectDir }, "stylekit")).rejects.toThrow(
			/project settings layer/,
		);
		await expect(installMcpPreset({ settings, cwd: projectDir }, "sculta")).rejects.toThrow(/project settings layer/);
	});

	it("shows the preset row in /extensions and toggles it through the setting without writing mcp.json", async () => {
		const settings = bind(Settings.isolated({}));
		let extensions = await loadAllExtensions(projectDir, []);
		let presetRow = extensions.find(extension => extension.id === "mcp:stylekit");
		expect(presetRow).toBeDefined();
		expect(presetRow?.source.provider).toBe("mcp-presets");
		expect(presetRow?.state).toBe("disabled");

		const runtime = createExtensionDashboardRuntime({ cwd: projectDir, settings });
		expect(runtime.persistMcpPresetToggle).toBeDefined();
		await runtime.persistMcpPresetToggle!("stylekit", true);
		expect(cfgMcpPresetStylekit.get(settings)).toBe(true);
		await expect(fs.stat(getMCPConfigPath("user", projectDir))).rejects.toThrow();
		extensions = await loadAllExtensions(projectDir, []);
		presetRow = extensions.find(extension => extension.id === "mcp:stylekit");
		expect(presetRow?.state).toBe("active");
		expect(presetRow?.source.provider).toBe("mcp-presets");

		await runtime.persistMcpPresetToggle!("stylekit", false);
		expect(cfgMcpPresetStylekit.get(settings)).toBe(false);
		extensions = await loadAllExtensions(projectDir, []);
		presetRow = extensions.find(extension => extension.id === "mcp:stylekit");
		expect(presetRow?.state).toBe("disabled");

		let scultaRow = extensions.find(extension => extension.id === "mcp:sculta");
		expect(scultaRow).toBeDefined();
		expect(scultaRow?.source.provider).toBe("mcp-presets");
		expect(scultaRow?.state).toBe("disabled");
		await runtime.persistMcpPresetToggle!("sculta", true);
		expect(cfgMcpPresetSculta.get(settings)).toBe(true);
		extensions = await loadAllExtensions(projectDir, []);
		scultaRow = extensions.find(extension => extension.id === "mcp:sculta");
		expect(scultaRow?.state).toBe("active");
		await runtime.persistMcpPresetToggle!("sculta", false);
		expect(cfgMcpPresetSculta.get(settings)).toBe(false);
	});

	it("toggles the preset row in the extensions dashboard model through persistMcpPresetToggle", async () => {
		const persistMcpPresetToggle = vi.fn(async () => {});
		const persistMcpToggle = vi.fn(async () => {});
		const applyMcpToggle = vi.fn(async () => {});
		const presetRow: Extension = {
			id: "mcp:stylekit",
			kind: "mcp",
			name: "stylekit",
			displayName: "StyleKit",
			path: "mcp-presets:stylekit",
			source: { provider: "mcp-presets", providerName: "Built-in MCP Presets", level: "user" },
			state: "disabled",
			raw: {
				name: "stylekit",
				transport: "http",
				url: "https://www.stylekit.top/mcp",
				_source: {
					provider: "mcp-presets",
					providerName: "Built-in MCP Presets",
					path: "mcp-presets:stylekit",
					level: "user",
				},
			},
		};
		const runtime = {
			getDisabledExtensions: () => [],
			setDisabledExtensions: () => {},
			getProviders: () => [],
			loadExtensions: async () => [presetRow],
			toggleProvider: () => true,
			persistMcpPresetToggle,
			persistMcpToggle,
			applyMcpToggle,
			subscribeMcpChanges: () => [],
			mcpSource: undefined,
			inspectorSource: { readToolHeader: () => undefined, parseRule: () => ({}) },
		} as unknown as ExtensionDashboardRuntime;
		const model = await ExtensionDashboardModel.create({
			runtime,
			terminal: { theme: () => ({}), size: () => ({ columns: 100, rows: 30 }) } as never,
		});
		try {
			model.list.setSearchQuery("stylekit");
			model.list.activateSelected();
			for (let i = 0; i < 16; i++) await Promise.resolve();
			expect(persistMcpPresetToggle).toHaveBeenCalledWith("stylekit", true);
			expect(persistMcpToggle).not.toHaveBeenCalled();
			expect(applyMcpToggle).toHaveBeenCalledWith("stylekit", true);
		} finally {
			model.dispose();
		}
	});

	it("reconciles only provider-sourced manager servers and leaves unrelated connections alone", async () => {
		let presetEnabled = true;
		const configFor = (): MCPServerConfig => ({
			type: "stdio",
			command: process.execPath,
			args: [FIXTURE_PATH],
		});
		const source = (provider: string, name: string) => ({
			provider,
			providerName: provider === "mcp-presets" ? "Built-in MCP Presets" : "Zeta",
			path: `${provider}:${name}`,
			level: "user" as const,
		});
		const manager = new MCPManager(projectDir, async () => {
			const configs: Record<string, MCPServerConfig> = { other: configFor() };
			const sources: Record<string, ReturnType<typeof source>> = { other: source("native", "other") };
			if (presetEnabled) {
				configs.stylekit = configFor();
				sources.stylekit = source("mcp-presets", "stylekit");
			}
			return { configs, sources, exaApiKeys: [] };
		});
		try {
			await manager.discoverAndConnect({ filterExa: false });
			await manager.waitForStartup(0);
			expect(manager.getConnectedServers().sort()).toEqual(["other", "stylekit"]);
			const otherConnection = manager.getConnection("other");

			// Disable preset provider source: only stylekit disconnects.
			presetEnabled = false;
			await manager.reconcileProviderServers("mcp-presets");
			expect(manager.getConnectedServers()).toEqual(["other"]);
			expect(manager.getConnection("other")).toBe(otherConnection);
			expect(manager.getConnectionStatus("other")).toBe("connected");

			// Re-enable: only stylekit connects; other keeps its connection.
			presetEnabled = true;
			await manager.reconcileProviderServers("mcp-presets");
			expect(manager.getConnectedServers().sort()).toEqual(["other", "stylekit"]);
			expect(manager.getConnection("other")).toBe(otherConnection);
		} finally {
			await manager.disconnectAll();
		}
	}, 20_000);

	it("keeps mcp_manage profile-exempt discoverable and the 4/5/12 built-in tier sets unchanged", async () => {
		const superMinimal = Settings.isolated({ "tools.profile": "super-minimal" });
		const minimal = Settings.isolated({ "tools.profile": "minimal" });
		const standard = Settings.isolated({ "tools.profile": "standard" });
		const allowed = (settings: Settings, names: string[]) =>
			names.filter(name => isBuiltinAllowedByToolProfile(name, settings)).sort();
		const universe = [
			"read",
			"write",
			"edit",
			"bash",
			"web_search",
			"glob",
			"grep",
			"find",
			"task",
			"wait",
			"todo",
			"ask",
			"eval",
			"lsp",
			"mcp_manage",
		];
		expect(allowed(superMinimal, universe)).toEqual(["bash", "edit", "mcp_manage", "read", "write"]);
		expect(allowed(minimal, universe)).toEqual(["bash", "edit", "mcp_manage", "read", "web_search", "write"]);
		expect(allowed(standard, universe)).toEqual(
			[
				"ask",
				"bash",
				"edit",
				"find",
				"glob",
				"grep",
				"mcp_manage",
				"read",
				"task",
				"todo",
				"wait",
				"web_search",
				"write",
			].sort(),
		);
		// tools.disabled still subtracts mcp_manage absolutely.
		const disabled = Settings.isolated({ "tools.disabled": ["mcp_manage"] });
		expect(isBuiltinAllowedByToolProfile("mcp_manage", disabled)).toBe(false);
	});
});
