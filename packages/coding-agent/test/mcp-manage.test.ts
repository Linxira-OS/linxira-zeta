import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { clearCache as clearFsCache } from "@linxiraos/zeta/capability/fs";
import { initializeWithSettings, reset as resetDiscoveryCache } from "@linxiraos/zeta/discovery";
import { runMcpCommand } from "@linxiraos/zeta/cli/mcp-cli";
import { loadAllMCPConfigs } from "@linxiraos/zeta/mcp/config";
import { readMCPConfigFile } from "@linxiraos/zeta/mcp/config-writer";
import {
	createMcpAdmin,
	McpManagementError,
	installMcpServer,
	type McpManageHost,
} from "@linxiraos/zeta/mcp/management";
import { cfgMcpPresetSculta, cfgMcpPresetStylekit } from "@linxiraos/zeta/mcp/settings";
import { MCPManager } from "@linxiraos/zeta/mcp/manager";
import type { CustomTool } from "@linxiraos/zeta/extensibility/custom-tools/types";
import { McpManageTool } from "@linxiraos/zeta/tools/mcp-manage";
import { AgentStorage } from "@linxiraos/zeta/session/agent-storage";
import { __resetDirsFromEnvForTests, getMCPConfigPath, removeWithRetries, setAgentDir } from "@linxiraos/pi-utils";

const FIXTURE_PATH = path.join(import.meta.dir, "fixtures", "on-demand-mcp.ts");

function fakeMcpTool(name: string, rawName: string, serverName: string): CustomTool {
	return {
		name,
		label: name,
		description: `Tool ${rawName}`,
		parameters: {
			type: "object",
			properties: { query: { type: "string" } },
			required: ["query"],
		} as CustomTool["parameters"],
		mcpServerName: serverName,
		mcpToolName: rawName,
		mcpToolExposure: "on-demand",
		mcpReadOnlyHint: true,
		async execute() {
			return { content: [{ type: "text", text: "ok" }] };
		},
	};
}

describe("mcp_manage tool, management core, and zetacode mcp CLI", () => {
	let projectDir = "";
	let userDir = "";
	let releaseSettings: (() => void) | undefined;

	beforeEach(async () => {
		resetSettingsForTest();
		projectDir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-mcp-manage-project-"));
		userDir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-mcp-manage-user-"));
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
		AgentStorage.close();
		__resetDirsFromEnvForTests();
		await removeWithRetries(projectDir);
		await removeWithRetries(userDir);
	});

	function bind(settings = Settings.isolated({})): Settings {
		releaseSettings?.();
		releaseSettings = initializeWithSettings(settings);
		return settings;
	}

	it("runs list/status/describe/request_tool/install through the agent-facing tool without dumping schemas", async () => {
		const settings = bind();
		cfgMcpPresetStylekit.set(settings, false);
		const tools = [
			fakeMcpTool("mcp__custom_search", "search", "custom"),
			fakeMcpTool("mcp__custom_lint", "lint", "custom"),
		];
		const requestTool = vi.fn(async () => ({ enabled: true }));
		const reconcile = vi.fn(async () => {});
		const fakeManager = {
			getTools: () => tools,
			getAllServerNames: () => ["custom"],
			getConnectionStatus: () => "connected",
			getSource: () => ({
				provider: "native",
				providerName: "Zeta",
				path: getMCPConfigPath("user", projectDir),
				level: "user" as const,
			}),
			getServerConfig: () => ({ type: "stdio", command: "custom", toolExposure: "on-demand" as const }),
			reconcileProviderServers: reconcile,
			disconnectAll: vi.fn(async () => {}),
			discoverAndConnect: vi.fn(async () => ({
				errors: new Map<string, string>(),
				connectedServers: [],
				tools: [],
				exaApiKeys: [],
			})),
			disconnectServer: vi.fn(async () => {}),
		};
		const refresh = vi.fn(async () => {});
		const host: McpManageHost = {
			settings,
			cwd: projectDir,
			manager: fakeManager as unknown as MCPManager,
			refresh,
			requestTool,
			isToolEnabled: name => name === "mcp__custom_search",
		};
		const tool = new McpManageTool({ mcpAdmin: createMcpAdmin(host), taskDepth: 0 });
		expect(tool.approval({ action: "list" })).toBe("read");
		expect(tool.approval({ action: "describe" })).toBe("read");
		expect(tool.approval({ action: "install" })).toBe("write");
		expect(tool.approval({ action: "request_tool" })).toBe("write");

		// list: server + counts only, no tool names or schemas.
		const list = await tool.execute("id", { action: "list" });
		const listText = (list.content[0] as { text: string }).text;
		expect(listText).not.toContain("mcp__custom_");
		expect(listText).not.toContain("inputSchema");
		expect(JSON.parse(listText)).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ name: "custom", toolCount: 2, exposure: "on-demand", admittedCount: 1 }),
			]),
		);

		// presets: catalog metadata only, no per-tool descriptors.
		const presets = await tool.execute("id", { action: "presets" });
		const presetText = (presets.content[0] as { text: string }).text;
		expect(presetText).toContain("stylekit");
		expect(presetText).toContain("sculta");
		expect(presetText).not.toContain("stylekit_search_styles");
		expect(JSON.parse(presetText)).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ id: "stylekit", toolExposure: "on-demand", toolCount: 6, readOnly: true }),
				expect.objectContaining({ id: "sculta", toolExposure: "all", toolCount: 4, readOnly: false }),
			]),
		);

		// status counts.
		const status = await tool.execute("id", { action: "status" });
		expect(JSON.parse((status.content[0] as { text: string }).text)).toMatchObject({
			presets: { available: ["stylekit", "sculta"] },
			servers: { total: 1, connected: 1, onDemand: 1, onDemandAdmitted: 1 },
		});

		// describe server: names/descriptions only, no schemas.
		const server = await tool.execute("id", { action: "describe", target: "custom" });
		const serverText = (server.content[0] as { text: string }).text;
		const serverDetail = JSON.parse(serverText);
		expect(serverDetail.tools).toHaveLength(2);
		expect(serverDetail.tools.every((entry: { schema?: unknown }) => entry.schema === undefined)).toBe(true);
		expect(serverText).not.toContain('"properties"');
		expect(serverDetail.tools[0]).toMatchObject({ admitted: true });

		// describe one tool: exactly one schema.
		const detail = await tool.execute("id", { action: "describe", target: "mcp__custom_lint" });
		const detailText = (detail.content[0] as { text: string }).text;
		const detailPayload = JSON.parse(detailText);
		expect(detailPayload.name).toBe("mcp__custom_lint");
		expect(detailPayload.schema.properties.query).toEqual({ type: "string" });
		expect(detailText).not.toContain("mcp__custom_search");

		// request_tool admits through the host callback only.
		const admitted = await tool.execute("id", { action: "request_tool", target: "mcp__custom_lint" });
		expect(requestTool).toHaveBeenCalledWith("mcp__custom_lint");
		expect((admitted.content[0] as { text: string }).text).toContain("Admitted on-demand MCP tool");

		// Install preset toggles the setting, reconciles only the preset provider, refreshes, and never writes mcp.json.
		const installed = await tool.execute("id", { action: "install", target: "stylekit" });
		expect(cfgMcpPresetStylekit.get(settings)).toBe(true);
		expect(reconcile).toHaveBeenCalledWith("mcp-presets");
		expect(refresh).toHaveBeenCalledTimes(1);
		expect((installed.content[0] as { text: string }).text).toContain("Installed built-in MCP preset");
		await expect(fs.stat(getMCPConfigPath("user", projectDir))).rejects.toThrow();
		const removed = await tool.execute("id", { action: "remove", target: "stylekit" });
		expect(cfgMcpPresetStylekit.get(settings)).toBe(false);
		expect((removed.content[0] as { text: string }).text).toContain("Uninstalled built-in MCP preset");

		const scultaInstalled = await tool.execute("id", { action: "install", target: "sculta" });
		expect(cfgMcpPresetSculta.get(settings)).toBe(true);
		expect((scultaInstalled.content[0] as { text: string }).text).toContain("tools are exposed");
		await expect(fs.stat(getMCPConfigPath("user", projectDir))).rejects.toThrow();
		const scultaRemoved = await tool.execute("id", { action: "remove", target: "sculta" });
		expect(cfgMcpPresetSculta.get(settings)).toBe(false);
		expect((scultaRemoved.content[0] as { text: string }).text).toContain("Uninstalled built-in MCP preset");

		const reloaded = await tool.execute("id", { action: "reload" });
		expect((reloaded.content[0] as { text: string }).text).toContain("Reloaded MCP runtime");
	});

	it("lets the agent tool install and describe a custom HTTP server through its own parameter mapping", async () => {
		const settings = bind();
		const host: McpManageHost = { settings, cwd: projectDir };
		const tool = new McpManageTool({ mcpAdmin: createMcpAdmin(host), taskDepth: 0 });
		const installed = await tool.execute("id", {
			action: "install",
			target: "agent-http",
			url: "https://agent.example.com/mcp?key=secret",
			headers: { "X-Token": "top-secret" },
			timeout: 12_000,
			toolExposure: "on-demand",
			scope: "project",
		});
		expect((installed.content[0] as { text: string }).text).toContain('Installed MCP server "agent-http"');
		const projectConfig = await readMCPConfigFile(path.join(projectDir, ".zeta", "mcp.json"));
		expect(projectConfig.mcpServers?.["agent-http"]).toEqual({
			type: "http",
			url: "https://agent.example.com/mcp?key=secret",
			headers: { "X-Token": "top-secret" },
			timeout: 12_000,
			toolExposure: "on-demand",
		});
		const described = await tool.execute("id", { action: "describe", target: "agent-http" });
		const detailText = (described.content[0] as { text: string }).text;
		expect(detailText).toContain("https://agent.example.com/mcp");
		expect(detailText).toContain("X-Token");
		expect(detailText).not.toContain("top-secret");
		expect(detailText).not.toContain("key=secret");
		const removed = await tool.execute("id", { action: "remove", target: "agent-http", scope: "project" });
		expect((removed.content[0] as { text: string }).text).toContain('Removed server "agent-http"');
	});

	it("requires an admin callback and rejects unknown or non-on-demand admissions", async () => {
		const settings = bind();
		const noAdmin = new McpManageTool({ taskDepth: 0 });
		await expect(noAdmin.execute("id", { action: "list" })).rejects.toThrow(/no owning session manager/);
		const subagent = new McpManageTool({ mcpAdmin: createMcpAdmin({ settings, cwd: projectDir }), taskDepth: 1 });
		await expect(subagent.execute("id", { action: "list" })).rejects.toThrow(/top-level Zeta sessions only/);

		const host: McpManageHost = { settings, cwd: projectDir };
		await expect(createMcpAdmin(host).requestTool("mcp__missing_tool")).rejects.toThrow(/Unknown MCP tool/);
	});

	it("installs, enables, disables, removes custom stdio servers live and rolls back failed connects", async () => {
		const settings = bind();
		const manager = new MCPManager(projectDir);
		const host: McpManageHost = {
			settings,
			cwd: projectDir,
			manager,
			refresh: async () => {},
		};
		const admin = createMcpAdmin(host);
		try {
			await manager.discoverAndConnect({ filterExa: false });
			const installed = await admin.installServer({
				name: "local",
				command: process.execPath,
				args: [FIXTURE_PATH],
				scope: "project",
				toolExposure: "on-demand",
			});
			expect(installed).toMatchObject({ ok: true, changed: true, server: "local", connected: true });
			await manager.waitForPendingConnections();
			expect(manager.getConnectedServers()).toContain("local");
			expect(manager.getTools().filter(tool => tool.mcpServerName === "local")).toHaveLength(2);
			expect(manager.getTools().every(tool => tool.mcpToolExposure === "on-demand")).toBe(true);

			const listed = await admin.listServers();
			expect(listed).toEqual(
				expect.arrayContaining([expect.objectContaining({ name: "local", exposure: "on-demand", toolCount: 2 })]),
			);
			const detail = await admin.describe("mcp__local_search");
			expect(detail).toHaveProperty("schema");

			const disabled = await admin.disable("local");
			expect(disabled).toMatchObject({ ok: true, action: "disable", server: "local" });
			expect(manager.getConnectionStatus("local")).toBe("disconnected");
			const disabledList = await admin.listServers();
			expect(disabledList.find(server => server.name === "local")?.enabled).toBe(false);

			const enabled = await admin.enable("local");
			expect(enabled).toMatchObject({ ok: true, action: "enable", server: "local" });
			await manager.waitForPendingConnections();
			expect(manager.getConnectionStatus("local")).toBe("connected");

			const removed = await admin.remove("local", { scope: "project" });
			expect(removed).toMatchObject({ ok: true, changed: true });
			expect(manager.getConnectionStatus("local")).toBe("disconnected");
			const projectConfig = await readMCPConfigFile(path.join(projectDir, ".zeta", "mcp.json"));
			expect(projectConfig.mcpServers?.local).toBeUndefined();

			// Failed stdio connect rolls back the written config and keeps siblings intact.
			await installMcpServer(host, {
				name: "sibling",
				command: process.execPath,
				args: [FIXTURE_PATH],
				scope: "project",
			});
			await manager.waitForPendingConnections();
			await expect(
				admin.installServer({
					name: "broken",
					command: "zeta-definitely-not-a-real-mcp-command-xyz",
					scope: "project",
				}),
			).rejects.toThrow(/Failed to connect MCP server "broken".*rolled back/);
			const afterFailure = await readMCPConfigFile(path.join(projectDir, ".zeta", "mcp.json"));
			expect(afterFailure.mcpServers?.broken).toBeUndefined();
			expect(afterFailure.mcpServers?.sibling).toEqual({
				type: "stdio",
				command: process.execPath,
				args: [FIXTURE_PATH],
			});
		} finally {
			await manager.disconnectAll();
		}
	}, 20_000);

	it("validates custom HTTP servers, stores headers without leaking values, and reports redacted URLs", async () => {
		const settings = bind();
		const host: McpManageHost = { settings, cwd: projectDir };
		const admin = createMcpAdmin(host);
		await expect(
			admin.installServer({ name: "both", url: "https://example.com/mcp", command: "cmd" }),
		).rejects.toThrow(/either "url" or "command"/);
		await expect(admin.installServer({ name: "invalid name!", url: "https://example.com/mcp" })).rejects.toThrow();
		await expect(admin.installServer({ name: "bad-url", url: "ftp://example.com/mcp" })).rejects.toThrow(
			/http or https/,
		);

		const installed = await admin.installServer({
			name: "remote",
			url: "https://user:secret@example.com/mcp?api_key=topsecret",
			headers: { Authorization: "Bearer super-secret", "X-Trace": "1" },
			scope: "user",
		});
		expect(installed).toMatchObject({ ok: true, changed: true, server: "remote" });
		const detail = await admin.describe("remote");
		expect(detail).toMatchObject({
			name: "remote",
			transport: "http",
			url: "https://example.com/mcp",
			headerKeys: ["Authorization", "X-Trace"],
		});
		expect(JSON.stringify(detail)).not.toContain("topsecret");
		expect(JSON.stringify(detail)).not.toContain("super-secret");
		const loaded = await loadAllMCPConfigs(projectDir, { filterExa: false });
		expect(loaded.configs.remote).toMatchObject({
			type: "http",
			url: "https://user:secret@example.com/mcp?api_key=topsecret",
			headers: { Authorization: "Bearer super-secret", "X-Trace": "1" },
		});
	});

	it("shares preset/config logic with zetacode mcp CLI and prints preset JSON safely", async () => {
		const settings = bind();
		const host: McpManageHost = { settings, cwd: projectDir };
		const writes: string[] = [];
		const errWrites: string[] = [];
		const outSpy = vi.spyOn(process.stdout, "write").mockImplementation(chunk => {
			writes.push(String(chunk));
			return true;
		});
		const errSpy = vi.spyOn(process.stderr, "write").mockImplementation(chunk => {
			errWrites.push(String(chunk));
			return true;
		});
		try {
			expect(await runMcpCommand({ action: "preset", targets: ["list"], flags: {}, host })).toBe(0);
			expect(writes.join("")).toContain("stylekit");
			expect(writes.join("")).toContain("sculta");
			expect(writes.join("")).toContain("4 tools");

			writes.length = 0;
			expect(
				await runMcpCommand({ action: "preset", targets: ["show", "stylekit"], flags: { json: true }, host }),
			).toBe(0);
			const showPayload = JSON.parse(writes.join(""));
			expect(showPayload).toMatchObject({
				id: "stylekit",
				serverName: "stylekit",
				toolExposure: "on-demand",
				readOnly: true,
			});
			expect(showPayload.config).toEqual({
				type: "http",
				url: "https://www.stylekit.top/mcp",
				timeout: 60_000,
				instructions: false,
				toolExposure: "on-demand",
			});
			expect(showPayload.tools).toHaveLength(6);
			expect(showPayload.tools[0]).toMatchObject({
				name: "stylekit_search_styles",
				mintedName: "mcp__stylekit_search_styles",
				readOnly: true,
			});
			// Metadata only: no connection schema in show output.
			expect(writes.join("")).not.toContain("inputSchema");

			writes.length = 0;
			expect(
				await runMcpCommand({ action: "preset", targets: ["show", "sculta"], flags: { json: true }, host }),
			).toBe(0);
			const scultaPayload = JSON.parse(writes.join(""));
			expect(scultaPayload).toMatchObject({
				id: "sculta",
				serverName: "sculta",
				toolExposure: "all",
				readOnly: false,
			});
			expect(scultaPayload.config).toMatchObject({
				type: "stdio",
				command: "npx",
				args: ["-y", "-p", "sculta-3d@0.4.7", "sculta-mcp"],
				timeout: 120_000,
				instructions: false,
				toolExposure: "all",
			});
			expect(scultaPayload.tools).toHaveLength(4);
			expect(scultaPayload.tools[0]).toMatchObject({
				name: "eval",
				mintedName: "mcp__sculta_eval",
				readOnly: false,
			});
			expect(writes.join("")).not.toContain("inputSchema");

			// install/enable/disable all route to the setting, never mcp.json.
			writes.length = 0;
			expect(await runMcpCommand({ action: "install", targets: ["stylekit"], flags: { json: true }, host })).toBe(0);
			expect(cfgMcpPresetStylekit.get(settings)).toBe(true);
			expect(await runMcpCommand({ action: "disable", targets: ["stylekit"], flags: { json: true }, host })).toBe(0);
			expect(cfgMcpPresetStylekit.get(settings)).toBe(false);
			expect(await runMcpCommand({ action: "enable", targets: ["stylekit"], flags: { json: true }, host })).toBe(0);
			expect(cfgMcpPresetStylekit.get(settings)).toBe(true);
			expect(await runMcpCommand({ action: "install", targets: ["sculta"], flags: { json: true }, host })).toBe(0);
			expect(cfgMcpPresetSculta.get(settings)).toBe(true);
			expect(await runMcpCommand({ action: "remove", targets: ["sculta"], flags: { json: true }, host })).toBe(0);
			expect(cfgMcpPresetSculta.get(settings)).toBe(false);
			await expect(fs.stat(getMCPConfigPath("user", projectDir))).rejects.toThrow();

			// Custom server install/list/show/remove through CLI.
			expect(
				await runMcpCommand({
					action: "install",
					targets: ["cli-local"],
					flags: {
						json: true,
						command: process.execPath,
						arg: [FIXTURE_PATH],
						toolExposure: "on-demand",
						scope: "project",
					},
					host,
				}),
			).toBe(0);
			writes.length = 0;
			expect(await runMcpCommand({ action: "list", targets: [], flags: { json: true }, host })).toBe(0);
			const listPayload = JSON.parse(writes.join("")) as { servers: Array<{ name: string; toolCount: number }> };
			expect(listPayload.servers).toEqual(
				expect.arrayContaining([expect.objectContaining({ name: "cli-local", exposure: "on-demand" })]),
			);
			expect(
				await runMcpCommand({ action: "remove", targets: ["cli-local"], flags: { scope: "project" }, host }),
			).toBe(0);
			const projectConfig = await readMCPConfigFile(path.join(projectDir, ".zeta", "mcp.json"));
			expect(projectConfig.mcpServers?.["cli-local"]).toBeUndefined();

			// Real CLI path (no injected host) binds its isolated settings to capability
			// discovery so the mcp-presets provider sees the catalog/setting.
			writes.length = 0;
			expect(
				await runMcpCommand({
					action: "preset",
					targets: ["show", "stylekit"],
					flags: { json: true, cwd: projectDir },
				}),
			).toBe(0);
			expect(JSON.parse(writes.join(""))).toMatchObject({ id: "stylekit", serverName: "stylekit" });
			writes.length = 0;
			expect(
				await runMcpCommand({ action: "preset", targets: ["list"], flags: { json: true, cwd: projectDir } }),
			).toBe(0);
			expect(JSON.parse(writes.join("")).presets.some((preset: { id: string }) => preset.id === "stylekit")).toBe(
				true,
			);
			writes.length = 0;
			expect(
				await runMcpCommand({
					action: "preset",
					targets: ["show", "sculta"],
					flags: { json: true, cwd: projectDir },
				}),
			).toBe(0);
			expect(JSON.parse(writes.join(""))).toMatchObject({ id: "sculta", serverName: "sculta", readOnly: false });

			// Invalid CLI input returns non-zero with a visible error on stderr.
			expect(
				await runMcpCommand({ action: "install", targets: ["bad"], flags: { url: "ftp://bad.example/mcp" }, host }),
			).toBe(1);
			expect(errWrites.join("")).toContain("http or https");
		} finally {
			outSpy.mockRestore();
			errSpy.mockRestore();
		}
	});
});
