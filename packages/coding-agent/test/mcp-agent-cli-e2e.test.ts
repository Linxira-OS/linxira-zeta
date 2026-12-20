/**
 * Agent/CLI ↔ MCP end-to-end flow ("帮我装个 MCP/CLI").
 *
 * Uses the real stdio fixture MCP server and a real `createAgentSession` with
 * its owned MCPManager (no network, temp HOME/agent/project dirs):
 * - `zetacode mcp install` writes project config, then the agent session
 *   discovers it, lists/describes/admits on-demand tools, and disables/enables/
 *   removes it through `mcp_manage`;
 * - the agent itself installs a custom CLI/stdio MCP server through `mcp_manage`,
 *   exposes only the specifically admitted on-demand tool, is visible to the
 *   CLI, disables/enables/removes it, and rolls back a failed connect while
 *   keeping siblings.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { __resetDirsFromEnvForTests, setAgentDir } from "@linxiraos/pi-utils";
import { clearCache as clearFsCache } from "@linxiraos/zeta/capability/fs";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings, resetSettingsForTest } from "@linxiraos/zeta/config/settings";
import { reset as resetDiscoveryCache } from "@linxiraos/zeta/discovery";
import { MCPManager } from "@linxiraos/zeta/mcp/manager";
import { disposeLocalMcpHost } from "@linxiraos/zeta/mcp/host/local";
import { readMCPConfigFile } from "@linxiraos/zeta/mcp/config-writer";
import { createAgentSession } from "@linxiraos/zeta/sdk";
import type { AgentSession } from "@linxiraos/zeta/session/agent-session";
import type { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { createInMemoryAuthStorage } from "./helpers/agent-session-setup";

const REPO_ROOT = path.resolve(import.meta.dir, "../../..");
const CLI_ENTRY = path.join(REPO_ROOT, "packages/coding-agent/src/cli.ts");
const FIXTURE_PATH = path.join(import.meta.dir, "fixtures", "on-demand-mcp.ts");
const ENV_KEYS = [
	"HOME",
	"USERPROFILE",
	"ZETA_CONFIG_DIR",
	"ZETA_CODING_AGENT_DIR",
	"ZETA_TRASH_DIR",
	"ZETA_BUILTIN_PLUGINS_DIR",
	"ZETA_OFFICIAL_SKILLS_DIR",
	"XDG_DATA_HOME",
	"XDG_STATE_HOME",
	"XDG_CACHE_HOME",
	"XDG_CONFIG_HOME",
] as const;

const previousEnv = new Map<string, string | undefined>();
let tempRoot = "";
let home = "";
let agentDir = "";
let projectDir = "";

beforeEach(() => {
	for (const key of ENV_KEYS) previousEnv.set(key, process.env[key]);
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-mcp-agent-cli-e2e-"));
});

afterEach(async () => {
	MCPManager.resetForTests();
	await disposeLocalMcpHost();
	resetSettingsForTest();
	resetDiscoveryCache();
	clearFsCache();
	for (const key of ENV_KEYS) {
		const value = previousEnv.get(key);
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	previousEnv.clear();
	__resetDirsFromEnvForTests();
	if (tempRoot) {
		try {
			fs.rmSync(tempRoot, { recursive: true, force: true });
		} catch (error) {
			// Windows can keep the temp directory busy briefly after a stdio MCP child
			// exits; the cleanup is best-effort here and the OS temp reaper handles it.
			const code = (error as NodeJS.ErrnoException).code;
			if (process.platform !== "win32" || (code !== "EBUSY" && code !== "EPERM" && code !== "ENOTEMPTY"))
				throw error;
		}
	}
});

interface AgentState {
	session: AgentSession;
	authStorage: AuthStorage;
	manager: MCPManager;
}

async function startMcpSession(): Promise<AgentState> {
	const authStorage = createInMemoryAuthStorage();
	const modelRegistry = new ModelRegistry(authStorage, path.join(agentDir, "models.yml"));
	const model = getBundledModel("openai", "gpt-4o-mini");
	if (!model) throw new Error("Expected bundled gpt-4o-mini model");
	const { session } = await createAgentSession({
		cwd: projectDir,
		agentDir,
		model,
		modelRegistry,
		sessionManager: SessionManager.inMemory(projectDir),
		settings: Settings.isolated({
			"compaction.enabled": false,
			"mcp.shared": false,
			"mcp.startupTimeoutMs": 0,
			"tools.commands": false,
			"tools.xdev": false,
		}),
		enableMCP: true,
		enableLsp: false,
		skipPythonPreflight: true,
		disableExtensionDiscovery: true,
		skills: [],
		contextFiles: [],
		promptTemplates: [],
		slashCommands: [],
		rules: [],
		workspaceTree: { rootPath: projectDir, rendered: "", truncated: false, totalLines: 0, agentsMdFiles: [] },
	});
	const manager = MCPManager.instance();
	if (!(manager instanceof MCPManager)) throw new Error("Expected the session's owned MCPManager instance");
	// A zero startup window still returns after discovery's pending handshakes settle.
	await manager.waitForPendingConnections();
	await session.refreshMCPTools(manager.getTools());
	return { session, authStorage, manager };
}

async function runMcpManage(state: AgentState, params: Record<string, unknown>): Promise<string> {
	const tool = state.session.getToolByName("mcp_manage");
	if (!tool) throw new Error("mcp_manage not registered");
	const result = await tool.execute("mcp-agent-cli-e2e", params);
	return result.content.flatMap(block => (block.type === "text" ? [block.text] : [])).join("");
}

async function runCli(args: string[]): Promise<{ exitCode: number; stdout: string; stderr: string }> {
	const child = Bun.spawn([process.execPath, CLI_ENTRY, ...args], {
		cwd: projectDir,
		env: { ...process.env, NO_COLOR: "1" } as Record<string, string>,
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { exitCode, stdout, stderr };
}

function setupDirs(): void {
	home = path.join(tempRoot, "home");
	agentDir = path.join(tempRoot, "agent");
	projectDir = path.join(tempRoot, "project");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(agentDir, { recursive: true });
	fs.mkdirSync(projectDir, { recursive: true });
	process.env.HOME = home;
	process.env.USERPROFILE = home;
	delete process.env.ZETA_CONFIG_DIR;
	process.env.ZETA_CODING_AGENT_DIR = agentDir;
	process.env.ZETA_TRASH_DIR = path.join(tempRoot, "trash");
	process.env.ZETA_BUILTIN_PLUGINS_DIR = path.join(tempRoot, "no-builtin-plugins");
	process.env.ZETA_OFFICIAL_SKILLS_DIR = path.join(tempRoot, "no-official-skills");
	for (const key of ["XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME", "XDG_CONFIG_HOME"]) {
		delete process.env[key];
	}
	setAgentDir(agentDir);
	__resetDirsFromEnvForTests();
	resetSettingsForTest();
	MCPManager.resetForTests();
	clearFsCache();
	resetDiscoveryCache();
}

describe("Agent/CLI MCP end-to-end", () => {
	it("CLI installs a custom on-demand stdio server; the agent session manages it through mcp_manage", async () => {
		setupDirs();
		const cli = await runCli([
			"mcp",
			"install",
			"cli-local",
			"--command",
			process.execPath,
			"--arg",
			FIXTURE_PATH,
			"--tool-exposure",
			"on-demand",
			"--scope",
			"project",
			"--cwd",
			projectDir,
			"--json",
		]);
		expect(cli.exitCode, `cli mcp install failed:\n${cli.stdout}\n${cli.stderr}`).toBe(0);
		const projectConfigPath = path.join(projectDir, ".zeta", "mcp.json");
		const installed = await readMCPConfigFile(projectConfigPath);
		expect(installed.mcpServers?.["cli-local"]).toEqual({
			type: "stdio",
			command: process.execPath,
			args: [FIXTURE_PATH],
			toolExposure: "on-demand",
		});

		const state = await startMcpSession();
		try {
			expect(state.manager.getConnectionStatus("cli-local")).toBe("connected");
			expect(
				state.manager
					.getTools()
					.map(tool => tool.name)
					.sort(),
			).toEqual(["mcp__cli_local_lint", "mcp__cli_local_search"]);
			expect(state.manager.getTools().every(tool => tool.mcpToolExposure === "on-demand")).toBe(true);
			// No on-demand tool enters the registry/active set/prompt before admission.
			expect(state.session.getToolByName("mcp__cli_local_search")).toBeUndefined();
			expect(state.session.getActiveToolNames().filter(name => name.startsWith("mcp__cli_local_"))).toEqual([]);
			expect(state.session.systemPrompt.join("\n")).not.toContain("mcp__cli_local_");

			const listText = await runMcpManage(state, { action: "list" });
			const servers = JSON.parse(listText) as Array<{
				name: string;
				toolCount: number;
				exposure: string;
				status: string;
			}>;
			expect(servers).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						name: "cli-local",
						toolCount: 2,
						exposure: "on-demand",
						status: "connected",
					}),
				]),
			);

			const serverDescription = JSON.parse(
				await runMcpManage(state, { action: "describe", target: "cli-local" }),
			) as { tools: Array<{ name: string; schema?: unknown }> };
			expect(serverDescription.tools.map(tool => tool.name).sort()).toEqual([
				"mcp__cli_local_lint",
				"mcp__cli_local_search",
			]);
			expect(serverDescription.tools.every(tool => tool.schema === undefined)).toBe(true);

			const toolDescription = JSON.parse(
				await runMcpManage(state, { action: "describe", target: "mcp__cli_local_search" }),
			) as { name: string; schema: { properties?: Record<string, unknown> } };
			expect(toolDescription.name).toBe("mcp__cli_local_search");
			expect(toolDescription.schema.properties).toHaveProperty("query");

			const admitted = await runMcpManage(state, { action: "request_tool", target: "mcp__cli_local_search" });
			expect(admitted).toContain('Admitted on-demand MCP tool "mcp__cli_local_search"');
			expect(state.session.getToolByName("mcp__cli_local_search")).toBeDefined();
			expect(state.session.getToolByName("mcp__cli_local_lint")).toBeUndefined();
			expect(state.session.getActiveToolNames()).toContain("mcp__cli_local_search");
			expect(state.session.getActiveToolNames()).not.toContain("mcp__cli_local_lint");

			const disabled = await runMcpManage(state, { action: "disable", target: "cli-local" });
			expect(disabled).toContain('Disabled MCP server "cli-local"');
			expect(state.manager.getConnectionStatus("cli-local")).toBe("disconnected");
			expect(state.session.getToolByName("mcp__cli_local_search")).toBeUndefined();

			const enabled = await runMcpManage(state, { action: "enable", target: "cli-local" });
			expect(enabled).toContain('Enabled MCP server "cli-local"');
			await state.manager.waitForPendingConnections();
			await state.session.refreshMCPTools(state.manager.getTools());
			expect(state.manager.getConnectionStatus("cli-local")).toBe("connected");
			// Reconnecting does not revive a prior admission.
			expect(state.session.getToolByName("mcp__cli_local_search")).toBeUndefined();
			expect(state.session.getToolByName("mcp__cli_local_lint")).toBeUndefined();

			const readmitted = await runMcpManage(state, { action: "request_tool", target: "mcp__cli_local_lint" });
			expect(readmitted).toContain('Admitted on-demand MCP tool "mcp__cli_local_lint"');
			expect(state.session.getToolByName("mcp__cli_local_lint")).toBeDefined();
			expect(state.session.getToolByName("mcp__cli_local_search")).toBeUndefined();

			const removed = await runMcpManage(state, { action: "remove", target: "cli-local", scope: "project" });
			expect(removed).toContain('Removed server "cli-local"');
			expect(state.manager.getConnectionStatus("cli-local")).toBe("disconnected");
			expect(state.session.getToolByName("mcp__cli_local_lint")).toBeUndefined();
			const afterRemove = await readMCPConfigFile(projectConfigPath);
			expect(afterRemove.mcpServers?.["cli-local"]).toBeUndefined();
		} finally {
			await state.manager.disconnectAll();
			await state.session.dispose();
			state.authStorage.close();
		}
	}, 30_000);

	it("agent installs a custom CLI/stdio MCP server live, exposes only admitted tools, and rolls back failures", async () => {
		setupDirs();
		const state = await startMcpSession();
		try {
			const installed = await runMcpManage(state, {
				action: "install",
				target: "agent-local",
				command: process.execPath,
				args: [FIXTURE_PATH],
				toolExposure: "on-demand",
				scope: "project",
			});
			expect(installed).toContain('Installed MCP server "agent-local"');
			await state.manager.waitForPendingConnections();
			await state.session.refreshMCPTools(state.manager.getTools());
			expect(state.manager.getConnectionStatus("agent-local")).toBe("connected");
			expect(
				state.manager
					.getTools()
					.map(tool => tool.name)
					.sort(),
			).toEqual(["mcp__agent_local_lint", "mcp__agent_local_search"]);
			expect(state.session.getToolByName("mcp__agent_local_search")).toBeUndefined();
			expect(state.session.getActiveToolNames().filter(name => name.startsWith("mcp__agent_local_"))).toEqual([]);

			// The CLI sees the agent-installed server in the shared project config.
			const cliList = await runCli(["mcp", "list", "--json", "--cwd", projectDir]);
			expect(cliList.exitCode, `cli mcp list failed:\n${cliList.stdout}\n${cliList.stderr}`).toBe(0);
			const cliPayload = JSON.parse(cliList.stdout) as {
				servers: Array<{ name: string; exposure: string; transport: string }>;
			};
			expect(cliPayload.servers).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ name: "agent-local", exposure: "on-demand", transport: "stdio" }),
				]),
			);

			const admitted = await runMcpManage(state, { action: "request_tool", target: "mcp__agent_local_search" });
			expect(admitted).toContain("mcp__agent_local_search");
			expect(state.session.getToolByName("mcp__agent_local_search")).toBeDefined();
			expect(state.session.getToolByName("mcp__agent_local_lint")).toBeUndefined();
			expect(state.session.systemPrompt.join("\n")).toContain("mcp__agent_local_search");
			expect(state.session.systemPrompt.join("\n")).not.toContain("mcp__agent_local_lint");

			// A failed connect rolls back only the broken entry, leaving siblings intact.
			await expect(
				runMcpManage(state, {
					action: "install",
					target: "broken",
					command: "zeta-definitely-not-a-real-mcp-command-xyz",
					scope: "project",
				}),
			).rejects.toThrow(/Failed to connect MCP server "broken".*rolled back/);
			const projectConfig = await readMCPConfigFile(path.join(projectDir, ".zeta", "mcp.json"));
			expect(projectConfig.mcpServers?.broken).toBeUndefined();
			expect(projectConfig.mcpServers?.["agent-local"]).toMatchObject({
				type: "stdio",
				command: process.execPath,
				toolExposure: "on-demand",
			});

			const disabled = await runMcpManage(state, { action: "disable", target: "agent-local" });
			expect(disabled).toContain('Disabled MCP server "agent-local"');
			expect(state.manager.getConnectionStatus("agent-local")).toBe("disconnected");
			expect(state.session.getToolByName("mcp__agent_local_search")).toBeUndefined();

			const removed = await runMcpManage(state, { action: "remove", target: "agent-local", scope: "project" });
			expect(removed).toContain('Removed server "agent-local"');
			const afterRemove = await readMCPConfigFile(path.join(projectDir, ".zeta", "mcp.json"));
			expect(afterRemove.mcpServers?.["agent-local"]).toBeUndefined();
			expect(state.session.getToolByName("mcp__agent_local_search")).toBeUndefined();
		} finally {
			await state.manager.disconnectAll();
			await state.session.dispose();
			state.authStorage.close();
		}
	}, 30_000);
});
