import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { type } from "@linxiraos/zeta-schema";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { Settings } from "@linxiraos/zeta/config/settings";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import type { CustomTool } from "@linxiraos/zeta/sdk";
import { createAgentSession } from "@linxiraos/zeta/sdk";
import { MCPManager } from "@linxiraos/zeta/mcp/manager";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { removeSyncWithRetries, Snowflake } from "@linxiraos/pi-utils";
import { createInMemoryAuthStorage } from "./helpers/agent-session-setup";

const FIXTURE_PATH = path.join(import.meta.dir, "fixtures", "on-demand-mcp.ts");
const SERVER = "stylekit";
const SEARCH_TOOL = "mcp__stylekit_search";
const LINT_TOOL = "mcp__stylekit_lint";

const EMPTY_TREE = (rootPath: string) => ({
	rootPath,
	rendered: "",
	truncated: false,
	totalLines: 0,
	agentsMdFiles: [],
});

describe("on-demand MCP tool exposure", () => {
	let tempDir = "";
	let manager: MCPManager;
	let modelRegistry: ModelRegistry;
	let authStorage: ReturnType<typeof createInMemoryAuthStorage>;

	beforeAll(() => {
		authStorage = createInMemoryAuthStorage();
		modelRegistry = new ModelRegistry(
			authStorage,
			path.join(os.tmpdir(), `pi-mcp-on-demand-models-${Snowflake.next()}.yml`),
		);
	});

	afterAll(() => {
		authStorage.close();
	});

	beforeEach(async () => {
		tempDir = path.join(os.tmpdir(), `pi-mcp-on-demand-${Snowflake.next()}`);
		fs.mkdirSync(tempDir, { recursive: true });
		manager = new MCPManager(tempDir);
	});

	afterEach(async () => {
		await manager.disconnectAll();
		if (tempDir && fs.existsSync(tempDir)) removeSyncWithRetries(tempDir);
	});

	async function connectFixture(toolExposure: "all" | "on-demand" = "on-demand"): Promise<void> {
		await manager.connectServers(
			{
				[SERVER]: {
					type: "stdio",
					command: process.execPath,
					args: [FIXTURE_PATH],
					toolExposure,
				},
			},
			{
				[SERVER]: {
					provider: "native",
					providerName: "Zeta",
					path: path.join(tempDir, ".zeta", "mcp.json"),
					level: "user",
				},
			},
		);
		await manager.waitForStartup(0);
		await manager.waitForPendingConnections();
		expect(manager.getConnectionStatus(SERVER)).toBe("connected");
		expect(
			manager
				.getTools()
				.map(tool => tool.name)
				.sort(),
		).toEqual([LINT_TOOL, SEARCH_TOOL]);
	}

	async function startSession(settings = Settings.isolated({})) {
		const { session } = await createAgentSession({
			cwd: tempDir,
			agentDir: tempDir,
			modelRegistry,
			sessionManager: SessionManager.inMemory(),
			settings,
			model: getBundledModel("openai", "gpt-4o-mini"),
			disableExtensionDiscovery: true,
			enableLsp: false,
			enableMCP: true,
			mcpManager: manager,
			mcpTools: manager.getTools(),
			skills: [],
			contextFiles: [],
			promptTemplates: [],
			slashCommands: [],
			rules: [],
			skipPythonPreflight: true,
			workspaceTree: EMPTY_TREE(tempDir),
		});
		return session;
	}

	async function runMcpManage(session: Awaited<ReturnType<typeof startSession>>, params: Record<string, unknown>) {
		const tool = session.getToolByName("mcp_manage");
		if (!tool) throw new Error("mcp_manage not registered");
		const result = await tool.execute("mcp-manage-test", params as never);
		const text = result.content.flatMap(block => (block.type === "text" ? [block.text] : [])).join("");
		return { result, text };
	}

	it("connects and caches definitions without registering, activating, or prompting until admitted", async () => {
		await connectFixture();
		const session = await startSession(Settings.isolated({ "tools.commands": false, "tools.xdev": false }));
		try {
			// Nothing from the on-demand server enters the registry, active set,
			// prompt inventory, mounted commands, or xd:// listing.
			expect(session.getAllToolNames().filter(name => name.startsWith("mcp__stylekit_"))).toEqual([]);
			expect(session.getActiveToolNames().filter(name => name.startsWith("mcp__stylekit_"))).toEqual([]);
			expect(session.getEnabledToolNames().filter(name => name.startsWith("mcp__stylekit_"))).toEqual([]);
			expect(session.getMountedXdevToolNames()).toEqual([]);
			expect(session.getMountedToolCommandNames().filter(name => name.startsWith("mcp__stylekit_"))).toEqual([]);
			const prompt = session.systemPrompt.join("\n");
			expect(prompt).not.toContain("mcp__stylekit_");
			expect(prompt).not.toContain("fixture records");

			// `mcp_manage list` reports server/count only, never tool names/schemas.
			const list = await runMcpManage(session, { action: "list" });
			expect(list.text).not.toContain("mcp__stylekit_");
			expect(list.text).not.toContain("search");
			expect(list.text).not.toContain("inputSchema");
			const payload = JSON.parse(list.text) as Array<{
				name: string;
				toolCount: number;
				exposure: string;
			}>;
			expect(payload).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						name: SERVER,
						toolCount: 2,
						exposure: "on-demand",
					}),
				]),
			);

			// Describe one server: summaries only, no schemas; describe one tool: one schema.
			const serverDesc = await runMcpManage(session, { action: "describe", target: SERVER });
			expect(serverDesc.text).not.toContain("inputSchema");
			expect(serverDesc.text).not.toContain('"schema"');
			const serverPayload = JSON.parse(serverDesc.text) as {
				tools: Array<{ name: string; description: string }>;
			};
			expect(serverPayload.tools.map(tool => tool.name).sort()).toEqual([LINT_TOOL, SEARCH_TOOL]);
			expect(serverPayload.tools.every(tool => !("schema" in tool))).toBe(true);

			const toolDesc = await runMcpManage(session, { action: "describe", target: SEARCH_TOOL });
			const toolPayload = JSON.parse(toolDesc.text) as {
				name: string;
				schema: { properties?: Record<string, unknown> };
			};
			expect(toolPayload.name).toBe(SEARCH_TOOL);
			expect(toolPayload.schema.properties).toHaveProperty("query");
			expect(toolDesc.text).not.toContain(LINT_TOOL);

			// request_tool admits exactly one exact tool for this session.
			const admittedResult = await runMcpManage(session, { action: "request_tool", target: SEARCH_TOOL });
			expect(admittedResult.text).toContain(`Admitted on-demand MCP tool "${SEARCH_TOOL}"`);
			expect(session.getToolByName(SEARCH_TOOL)).toBeDefined();
			expect(session.getToolByName(LINT_TOOL)).toBeUndefined();
			expect(session.getActiveToolNames()).toContain(SEARCH_TOOL);
			expect(session.getActiveToolNames()).not.toContain(LINT_TOOL);
			expect(session.systemPrompt.join("\n")).toContain(SEARCH_TOOL);
			expect(session.systemPrompt.join("\n")).not.toContain(LINT_TOOL);

			// A manager refresh preserves the admission and the implementation.
			await session.refreshMCPTools(manager.getTools());
			expect(session.getToolByName(SEARCH_TOOL)).toBeDefined();
			expect(session.getToolByName(LINT_TOOL)).toBeUndefined();
			expect(session.getActiveToolNames()).toContain(SEARCH_TOOL);

			// A tool added by list_changed stays unadmitted.
			const newTool: CustomTool = {
				name: "mcp__stylekit_new",
				label: "stylekit/new",
				description: "Newly added tool",
				parameters: type({}),
				mcpServerName: SERVER,
				mcpToolName: "new",
				mcpToolExposure: "on-demand",
				async execute() {
					return { content: [{ type: "text", text: "new" }] };
				},
			};
			await session.refreshMCPTools([...manager.getTools(), newTool]);
			expect(session.getToolByName("mcp__stylekit_new")).toBeUndefined();
			expect(session.getActiveToolNames()).not.toContain("mcp__stylekit_new");
			expect(session.systemPrompt.join("\n")).not.toContain("mcp__stylekit_new");
			expect(session.getToolByName(SEARCH_TOOL)).toBeDefined();

			// Disabling the server clears admissions; reconnecting does not revive them.
			await manager.disconnectServer(SERVER);
			await session.refreshMCPTools(manager.getTools());
			expect(session.getToolByName(SEARCH_TOOL)).toBeUndefined();
			await connectFixture();
			await session.refreshMCPTools(manager.getTools());
			expect(session.getToolByName(SEARCH_TOOL)).toBeUndefined();
			expect(session.getToolByName(LINT_TOOL)).toBeUndefined();
			// Existing xd:// / runtime enable path admits the exact tool again.
			expect(await session.enableToolByName(LINT_TOOL)).toEqual({ enabled: true });
			expect(session.getToolByName(LINT_TOOL)).toBeDefined();
			expect(session.getToolByName(SEARCH_TOOL)).toBeUndefined();
		} finally {
			await session.dispose();
		}
	});

	it("keeps unadmitted on-demand tools out of top-level schemas even with commands/xdev disabled", async () => {
		await connectFixture();
		const session = await startSession(Settings.isolated({ "tools.commands": false, "tools.xdev": false }));
		try {
			expect(session.getActiveToolNames()).not.toContain(SEARCH_TOOL);
			expect(session.getActiveToolNames()).not.toContain(LINT_TOOL);
			expect(session.systemPrompt.join("\n")).not.toContain("mcp__stylekit_");
			const result = await runMcpManage(session, { action: "request_tool", target: LINT_TOOL });
			expect(result.text).toContain(LINT_TOOL);
			expect(session.getActiveToolNames()).toContain(LINT_TOOL);
			expect(session.getActiveToolNames()).not.toContain(SEARCH_TOOL);
			expect(session.systemPrompt.join("\n")).toContain(LINT_TOOL);
			expect(session.systemPrompt.join("\n")).not.toContain(SEARCH_TOOL);
		} finally {
			await session.dispose();
		}
	});

	it("lists an admitted on-demand tool through the discoverable presentation by default", async () => {
		await connectFixture();
		const session = await startSession();
		try {
			const prompt = session.systemPrompt.join("\n");
			expect(prompt).not.toContain("mcp__stylekit_");
			const result = await runMcpManage(session, { action: "request_tool", target: SEARCH_TOOL });
			expect(result.text).toContain(SEARCH_TOOL);
			const enabled = session.getEnabledToolNames();
			expect(enabled).toContain(SEARCH_TOOL);
			expect(enabled).not.toContain(LINT_TOOL);
			expect(session.systemPrompt.join("\n")).toContain(SEARCH_TOOL);
			expect(session.systemPrompt.join("\n")).not.toContain(LINT_TOOL);
		} finally {
			await session.dispose();
		}
	});
});
