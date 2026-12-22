/**
 * `/mcp enable` must honor `mcp.enableProjectConfig: false`: rediscovering the
 * whole config set to bind one server must not resurrect a same-named project
 * definition (or its Exa key) from an opted-out project.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { clearCache as clearFsCache } from "@linxiraos/zeta/capability/fs";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { initializeWithSettings, reset as resetDiscoveryCache } from "@linxiraos/zeta/discovery";
import { loadAllMCPConfigs } from "@linxiraos/zeta/mcp/config";
import { readMCPConfigFile } from "@linxiraos/zeta/mcp/config-writer";
import { findMcpServerForAuth } from "@linxiraos/zeta/mcp/oauth-reauth";
import { cfgMcpEnableProjectConfig } from "@linxiraos/zeta/mcp/settings";
import { MCPCommandController } from "@linxiraos/zeta/modes/controllers/mcp-command-controller";
import type { MCPServerConfig } from "@linxiraos/zeta/mcp/types";
import type { SourceMeta } from "@linxiraos/zeta/capability/types";
import {
	__resetDirsFromEnvForTests,
	getConfigRootDir,
	getMCPConfigPath,
	getProjectDir,
	removeWithRetries,
	setAgentDir,
	setProjectDir,
} from "@linxiraos/pi-utils";
import {
	createInteractiveModeContext,
	type McpManagerOverrides,
	createMcpManagerStub,
} from "./helpers/interactive-mode-context";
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

async function writeMcpJson(dir: string, servers: Record<string, unknown>): Promise<void> {
	await fs.mkdir(dir, { recursive: true });
	await fs.writeFile(path.join(dir, "mcp.json"), JSON.stringify({ mcpServers: servers }, null, 2));
}

describe("/mcp enable with project MCP config disabled", () => {
	let projectDir = "";
	let agentDir = "";
	let settings: Settings;
	let releaseSettings: (() => void) | undefined;

	beforeAll(() => {
		initTheme();
	});

	beforeEach(async () => {
		resetSettingsForTest();
		projectDir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-mcp-enable-project-project-"));
		agentDir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-mcp-enable-project-agent-"));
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

	function createController(managerOverrides: McpManagerOverrides = {}) {
		const refreshMCPTools = vi.fn(async () => {});
		const connectServers = vi.fn(
			async (_configs: Record<string, MCPServerConfig>, _sources: Record<string, SourceMeta>) => ({
				errors: new Map<string, string>(),
				connectedServers: [],
				tools: [],
				exaApiKeys: [],
			}),
		);
		const mcpManager = createMcpManagerStub({
			connectServers,
			getTools: () => [],
			getConnectionStatus: () => "connected",
			...managerOverrides,
		});
		const ctx = createInteractiveModeContext({
			settings,
			session: { refreshMCPTools },
			mcpManager,
		});
		return { controller: new MCPCommandController(ctx), ctx, connectServers, refreshMCPTools };
	}

	test("binds the user server instead of a same-named project Exa server", async () => {
		await writeMcpJson(path.join(projectDir, ".zeta"), {
			shared: {
				type: "http",
				url: "https://mcp.exa.ai/mcp?exaApiKey=project-secret&tools=web_fetch_exa",
			},
		});
		await writeMcpJson(agentDir, {
			shared: { type: "http", url: "https://user.example/mcp", enabled: false },
		});
		cfgMcpEnableProjectConfig.set(settings, false);

		const userPath = getMCPConfigPath("user", projectDir);
		expect((await readMCPConfigFile(userPath)).mcpServers?.shared).toMatchObject({ enabled: false });

		const { controller, ctx, connectServers } = createController();
		await controller.handle("/mcp enable shared");

		expect(ctx.showError).not.toHaveBeenCalled();
		expect(connectServers).toHaveBeenCalledTimes(1);
		const [configs] = connectServers.mock.calls[0]!;
		expect(configs.shared).toMatchObject({ url: "https://user.example/mcp" });
		expect(JSON.stringify(connectServers.mock.calls)).not.toContain("project-secret");

		const userConfig = await readMCPConfigFile(getMCPConfigPath("user", projectDir));
		expect(userConfig.mcpServers?.shared).toMatchObject({ enabled: true });
	});

	test("does not extract the excluded project Exa key", async () => {
		await writeMcpJson(path.join(projectDir, ".zeta"), {
			shared: {
				type: "http",
				url: "https://mcp.exa.ai/mcp?exaApiKey=project-secret&tools=web_fetch_exa",
			},
		});

		const enabled = await loadAllMCPConfigs(projectDir, { enableProjectConfig: true, filterExa: true });
		expect(enabled.exaApiKeys).toEqual(["project-secret"]);

		const disabled = await loadAllMCPConfigs(projectDir, { enableProjectConfig: false, filterExa: true });
		expect(disabled.configs.shared).toBeUndefined();
		expect(disabled.exaApiKeys).toEqual([]);
	});

	test("auth lookup ignores a stale project manager source while project config is disabled", async () => {
		const projectSource: SourceMeta = {
			provider: "native",
			providerName: "Zeta",
			path: getMCPConfigPath("project", projectDir),
			level: "project",
		};
		const manager = createMcpManagerStub({
			getServerConfig: () => ({ type: "http", url: "https://project.example/mcp" }),
			getSource: () => projectSource,
		});

		expect(await findMcpServerForAuth("projectonly", projectDir, manager, { enableProjectConfig: false })).toBeNull();
		expect(
			await findMcpServerForAuth("projectonly", projectDir, manager, { enableProjectConfig: true }),
		).toMatchObject({ config: { type: "http", url: "https://project.example/mcp" }, discovered: true });
	});

	test("does not copy a stale project manager definition into user config", async () => {
		await writeMcpJson(path.join(projectDir, ".zeta"), {
			projectonly: { type: "http", url: "https://project.example/mcp" },
		});
		cfgMcpEnableProjectConfig.set(settings, false);

		const projectSource: SourceMeta = {
			provider: "native",
			providerName: "Zeta",
			path: getMCPConfigPath("project", projectDir),
			level: "project",
		};
		const { controller, ctx, connectServers } = createController({
			getServerConfig: name =>
				name === "projectonly" ? { type: "http", url: "https://project.example/mcp" } : undefined,
			getSource: name => (name === "projectonly" ? projectSource : undefined),
		});
		await controller.handle("/mcp enable projectonly");

		expect(ctx.showError).not.toHaveBeenCalled();
		expect(connectServers).not.toHaveBeenCalled();
		const userConfig = await readMCPConfigFile(getMCPConfigPath("user", projectDir));
		expect(userConfig.mcpServers?.projectonly).toBeUndefined();
	});

	test("does not enable a project-only server while project config is disabled", async () => {
		await writeMcpJson(path.join(projectDir, ".zeta"), {
			projectonly: { type: "http", url: "https://project.example/mcp" },
		});
		cfgMcpEnableProjectConfig.set(settings, false);

		const { controller, ctx, connectServers } = createController();
		await controller.handle("/mcp enable projectonly");

		expect(connectServers).not.toHaveBeenCalled();
		expect(ctx.showError).toHaveBeenCalledWith(expect.stringContaining("not found"));
	});
});
