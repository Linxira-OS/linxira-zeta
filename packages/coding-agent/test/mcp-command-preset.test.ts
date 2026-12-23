import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { clearCache as clearFsCache } from "@linxiraos/zeta/capability/fs";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { initializeWithSettings, reset as resetDiscoveryCache } from "@linxiraos/zeta/discovery";
import { readMCPConfigFile } from "@linxiraos/zeta/mcp/config-writer";
import { cfgMcpPresetSculta, cfgMcpPresetStylekit } from "@linxiraos/zeta/mcp/settings";
import { MCPCommandController } from "@linxiraos/zeta/modes/controllers/mcp-command-controller";
import type { SourceMeta } from "@linxiraos/zeta/capability/types";
import type { MCPServerConfig } from "@linxiraos/zeta/mcp/types";
import { handleMcpAcp } from "@linxiraos/zeta/slash-commands/helpers/mcp";
import type { SlashCommandRuntime } from "@linxiraos/zeta/slash-commands/types";
import {
	__resetDirsFromEnvForTests,
	getConfigRootDir,
	getMCPConfigPath,
	getProjectDir,
	removeWithRetries,
	setAgentDir,
	setProjectDir,
} from "@linxiraos/pi-utils";
import { createInteractiveModeContext, createMcpManagerStub } from "./helpers/interactive-mode-context";
import { initTheme } from "../src/ui/theme/service";

const originalProjectDir = getProjectDir();
const originalAgentDir = process.env.ZETA_CODING_AGENT_DIR;
const fallbackAgentDir = path.join(getConfigRootDir(), "agent");

function restoreAgentDir(): void {
	if (originalAgentDir) {
		setAgentDir(originalAgentDir);
		process.env.ZETA_CODING_AGENT_DIR = originalAgentDir;
		Bun.env.ZETA_CODING_AGENT_DIR = originalAgentDir;
		return;
	}
	setAgentDir(fallbackAgentDir);
	delete process.env.ZETA_CODING_AGENT_DIR;
	delete Bun.env.ZETA_CODING_AGENT_DIR;
}

async function exists(filePath: string): Promise<boolean> {
	try {
		await fs.stat(filePath);
		return true;
	} catch {
		return false;
	}
}

describe("/mcp preset and guarded preset toggles", () => {
	let projectDir = "";
	let agentDir = "";
	let settings: Settings;
	let releaseSettings: (() => void) | undefined;

	beforeAll(() => {
		initTheme();
	});

	beforeEach(async () => {
		resetSettingsForTest();
		projectDir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-mcp-preset-cmd-project-"));
		agentDir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-mcp-preset-cmd-agent-"));
		setProjectDir(projectDir);
		setAgentDir(agentDir);
		clearFsCache();
		resetDiscoveryCache();
		settings = Settings.isolated();
		releaseSettings = initializeWithSettings(settings);
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		releaseSettings?.();
		releaseSettings = undefined;
		resetSettingsForTest();
		resetDiscoveryCache();
		clearFsCache();
		setProjectDir(originalProjectDir);
		restoreAgentDir();
		__resetDirsFromEnvForTests();
		await removeWithRetries(projectDir);
		await removeWithRetries(agentDir);
	});

	function createController(overrides: { sourceProvider?: string } = {}) {
		const refreshMCPTools = vi.fn(async () => {});
		const reconcileProviderServers = vi.fn(async () => {});
		const disconnectServer = vi.fn(async () => {});
		const connectServers = vi.fn(
			async (_configs: Record<string, MCPServerConfig>, _sources: Record<string, SourceMeta>) => ({
				errors: new Map<string, string>(),
				connectedServers: [],
				tools: [],
				exaApiKeys: [],
			}),
		);
		const mcpManager = createMcpManagerStub({
			reconcileProviderServers,
			disconnectServer,
			connectServers,
			getTools: () => [],
			getSource: name =>
				overrides.sourceProvider && name === "stylekit"
					? {
							provider: overrides.sourceProvider,
							providerName: "Built-in MCP Presets",
							path: "mcp-presets:stylekit",
							level: "user" as const,
						}
					: undefined,
			getServerConfig: name =>
				name === "stylekit"
					? {
							type: "http" as const,
							url: "https://www.stylekit.top/mcp",
							timeout: 60_000,
							instructions: false,
							toolExposure: "on-demand" as const,
						}
					: undefined,
		});
		const ctx = createInteractiveModeContext({
			settings,
			session: { refreshMCPTools },
			mcpManager,
		});
		const controller = new MCPCommandController(ctx);
		return {
			controller,
			ctx,
			manager: mcpManager,
			refreshMCPTools,
			reconcileProviderServers,
			disconnectServer,
			connectServers,
		};
	}

	test("lists/shows presets and installs/uninstalls via setting without reconnect-all or mcp.json writes", async () => {
		const { controller, ctx, manager, refreshMCPTools, reconcileProviderServers } = createController();
		await controller.handle("/mcp preset list");
		expect(ctx.showCommandReport).toHaveBeenCalledWith(expect.objectContaining({ title: "Built-in MCP Presets" }));
		await controller.handle("/mcp preset show stylekit");
		expect(ctx.showCommandReport).toHaveBeenCalledWith(expect.objectContaining({ title: "MCP Preset: stylekit" }));
		expect(ctx.showError).not.toHaveBeenCalled();

		await controller.handle("/mcp preset install stylekit");
		expect(cfgMcpPresetStylekit.get(settings)).toBe(true);
		expect(reconcileProviderServers).toHaveBeenCalledWith("mcp-presets");
		expect(refreshMCPTools).toHaveBeenCalledWith([]);
		expect(manager.disconnectAll).not.toHaveBeenCalled();
		expect(manager.discoverAndConnect).not.toHaveBeenCalled();
		expect(manager.connectServers).not.toHaveBeenCalled();
		expect(await exists(getMCPConfigPath("user", projectDir))).toBe(false);
		expect(await exists(path.join(projectDir, ".zeta", "mcp.json"))).toBe(false);

		await controller.handle("/mcp preset uninstall stylekit");
		expect(cfgMcpPresetStylekit.get(settings)).toBe(false);
		expect(reconcileProviderServers).toHaveBeenCalledTimes(2);
		expect(await exists(getMCPConfigPath("user", projectDir))).toBe(false);
	});

	test("shows and toggles the Sculta stdio preset through the setting without platform reconnect-all", async () => {
		const { controller, ctx, manager, reconcileProviderServers } = createController();
		await controller.handle("/mcp preset show sculta");
		expect(ctx.showCommandReport).toHaveBeenCalledWith(expect.objectContaining({ title: "MCP Preset: sculta" }));
		expect(ctx.showError).not.toHaveBeenCalled();

		await controller.handle("/mcp preset install sculta");
		expect(cfgMcpPresetSculta.get(settings)).toBe(true);
		expect(reconcileProviderServers).toHaveBeenCalledWith("mcp-presets");
		expect(manager.disconnectAll).not.toHaveBeenCalled();
		expect(manager.discoverAndConnect).not.toHaveBeenCalled();
		expect(manager.connectServers).not.toHaveBeenCalled();
		expect(await exists(getMCPConfigPath("user", projectDir))).toBe(false);
		expect(await exists(path.join(projectDir, ".zeta", "mcp.json"))).toBe(false);

		await controller.handle("/mcp preset uninstall sculta");
		expect(cfgMcpPresetSculta.get(settings)).toBe(false);
		expect(await exists(getMCPConfigPath("user", projectDir))).toBe(false);
	});

	test("routes /mcp enable/disable/remove of the virtual preset to its setting and guards reauth", async () => {
		const { controller, ctx, manager, reconcileProviderServers } = createController({
			sourceProvider: "mcp-presets",
		});

		await controller.handle("/mcp enable stylekit");
		expect(cfgMcpPresetStylekit.get(settings)).toBe(true);
		expect(reconcileProviderServers).toHaveBeenLastCalledWith("mcp-presets");
		expect(await exists(getMCPConfigPath("user", projectDir))).toBe(false);

		await controller.handle("/mcp disable stylekit");
		expect(cfgMcpPresetStylekit.get(settings)).toBe(false);
		expect(reconcileProviderServers).toHaveBeenLastCalledWith("mcp-presets");
		expect(await exists(getMCPConfigPath("user", projectDir))).toBe(false);

		await controller.handle("/mcp preset install stylekit");
		await controller.handle("/mcp remove stylekit --scope user");
		expect(cfgMcpPresetStylekit.get(settings)).toBe(false);
		expect(await exists(getMCPConfigPath("user", projectDir))).toBe(false);
		expect(manager.disconnectAll).not.toHaveBeenCalled();

		const showErrorMock = ctx.showError as unknown as ReturnType<typeof vi.fn>;
		showErrorMock.mockClear();
		await controller.handle("/mcp reauth stylekit");
		expect(showErrorMock).toHaveBeenCalledWith(expect.stringContaining("built-in MCP preset"));
		expect(await exists(getMCPConfigPath("user", projectDir))).toBe(false);
	});

	test("a real user config entry shadows the preset and still toggles the real server", async () => {
		cfgMcpPresetStylekit.set(settings, true);
		await fs.mkdir(agentDir, { recursive: true });
		await fs.writeFile(
			getMCPConfigPath("user", projectDir),
			JSON.stringify({ mcpServers: { stylekit: { type: "stdio", command: "local-stylekit" } } }),
		);
		const { controller, manager, reconcileProviderServers, disconnectServer, connectServers } = createController();
		await controller.handle("/mcp disable stylekit");
		expect(disconnectServer).toHaveBeenCalledWith("stylekit");
		expect(connectServers).not.toHaveBeenCalled();
		expect(reconcileProviderServers).not.toHaveBeenCalled();
		expect(cfgMcpPresetStylekit.get(settings)).toBe(true);
		const userConfig = await readMCPConfigFile(getMCPConfigPath("user", projectDir));
		expect(userConfig.mcpServers?.stylekit).toEqual({
			type: "stdio",
			command: "local-stylekit",
			enabled: false,
		});

		await controller.handle("/mcp enable stylekit");
		expect(connectServers).toHaveBeenCalledTimes(1);
		const [configs] = connectServers.mock.calls[0]!;
		expect(configs.stylekit).toMatchObject({ type: "stdio", command: "local-stylekit" });
		expect(manager.disconnectAll).not.toHaveBeenCalled();
	});

	test("ACP /mcp preset persists for Zeta-hosted sessions without touching the client-managed MCP session", async () => {
		const outputs: string[] = [];
		const reconcileProviderServers = vi.fn(async () => {});
		const runtime = {
			session: { modelRegistry: { authStorage: {} } },
			sessionManager: {},
			settings,
			cwd: projectDir,
			mcpManager: {
				reconcileProviderServers,
				disconnectServer: vi.fn(),
				getServerConfig: () => ({
					type: "http",
					url: "https://www.stylekit.top/mcp",
					timeout: 60_000,
					instructions: false,
					toolExposure: "on-demand",
				}),
				getSource: () => ({
					provider: "mcp-presets",
					providerName: "Built-in MCP Presets",
					path: "mcp-presets:stylekit",
					level: "user",
				}),
			},
			output: (text: string) => outputs.push(text),
			refreshCommands: () => {},
			reloadPlugins: () => Promise.resolve(),
		} as unknown as SlashCommandRuntime;
		const run = (args: string) => handleMcpAcp({ name: "mcp", args, text: `/mcp ${args}` }, runtime);

		expect(await run("preset list")).toEqual({ consumed: true });
		expect(outputs.at(-1)).toContain("stylekit");
		expect(outputs.at(-1)).toContain("sculta");

		outputs.length = 0;
		expect(await run("preset show stylekit")).toEqual({ consumed: true });
		const shown = JSON.parse(outputs.at(-1) ?? "{}");
		expect(shown).toMatchObject({ id: "stylekit", serverName: "stylekit", toolExposure: "on-demand" });
		expect(shown.tools).toHaveLength(6);
		expect(outputs.at(-1)).not.toContain("inputSchema");

		outputs.length = 0;
		expect(await run("preset show sculta")).toEqual({ consumed: true });
		const shownSculta = JSON.parse(outputs.at(-1) ?? "{}");
		expect(shownSculta).toMatchObject({
			id: "sculta",
			serverName: "sculta",
			toolExposure: "all",
			readOnly: false,
		});
		expect(shownSculta.config).toMatchObject({
			type: "stdio",
			command: "npx",
			args: ["-y", "-p", "sculta-3d@0.4.7", "sculta-mcp"],
		});
		expect(shownSculta.tools).toHaveLength(4);
		expect(outputs.at(-1)).not.toContain("inputSchema");

		outputs.length = 0;
		expect(await run("preset install stylekit")).toEqual({ consumed: true });
		expect(cfgMcpPresetStylekit.get(settings)).toBe(true);
		expect(outputs.at(-1)).toContain("Saved for Zeta-hosted sessions");
		expect(reconcileProviderServers).not.toHaveBeenCalled();
		expect(await exists(getMCPConfigPath("user", projectDir))).toBe(false);

		outputs.length = 0;
		expect(await run("preset install sculta")).toEqual({ consumed: true });
		expect(cfgMcpPresetSculta.get(settings)).toBe(true);
		expect(outputs.at(-1)).toContain("Saved for Zeta-hosted sessions");
		expect(reconcileProviderServers).not.toHaveBeenCalled();
		expect(await exists(getMCPConfigPath("user", projectDir))).toBe(false);
		expect(await run("remove sculta")).toEqual({ consumed: true });
		expect(cfgMcpPresetSculta.get(settings)).toBe(false);

		expect(await run("disable stylekit")).toEqual({ consumed: true });
		expect(cfgMcpPresetStylekit.get(settings)).toBe(false);
		expect(outputs.at(-1)).toContain("Saved for Zeta-hosted sessions");
		expect(reconcileProviderServers).not.toHaveBeenCalled();

		expect(await run("enable stylekit")).toEqual({ consumed: true });
		expect(cfgMcpPresetStylekit.get(settings)).toBe(true);
		expect(await run("remove stylekit")).toEqual({ consumed: true });
		expect(cfgMcpPresetStylekit.get(settings)).toBe(false);
		expect(await exists(getMCPConfigPath("user", projectDir))).toBe(false);

		outputs.length = 0;
		const reauth = await run("reauth stylekit");
		expect(reauth).toEqual({ consumed: true, failed: true });
		expect(outputs.at(-1)).toContain("built-in MCP preset");
	});
});
