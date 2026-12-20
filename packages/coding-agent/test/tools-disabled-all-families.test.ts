import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { type } from "@linxiraos/zeta-schema";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { Settings } from "@linxiraos/zeta/config/settings";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import type { CustomTool, ExtensionFactory } from "@linxiraos/zeta/sdk";
import { createAgentSession } from "@linxiraos/zeta/sdk";
import { MCPManager } from "@linxiraos/zeta/mcp/manager";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { cfgToolsDisabled } from "@linxiraos/zeta/tools/settings";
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

function waitUntil(predicate: () => boolean, label: string, timeoutMs = 8_000): Promise<void> {
	const { promise, resolve, reject } = Promise.withResolvers<void>();
	const start = Date.now();
	const tick = () => {
		if (predicate()) {
			resolve();
			return;
		}
		if (Date.now() - start > timeoutMs) {
			reject(new Error(`timed out waiting for ${label}`));
			return;
		}
		// Integration: tool registrations/shutdown can span multiple microtasks.
		setTimeout(tick, 10);
	};
	tick();
	return promise;
}

describe("tools.disabled is absolute across tool families", () => {
	let tempDir = "";
	let manager: MCPManager | undefined;
	let modelRegistry: ModelRegistry;
	let authStorage: ReturnType<typeof createInMemoryAuthStorage>;

	beforeAll(() => {
		authStorage = createInMemoryAuthStorage();
		modelRegistry = new ModelRegistry(
			authStorage,
			path.join(os.tmpdir(), `pi-tools-disabled-models-${Snowflake.next()}.yml`),
		);
	});

	afterAll(() => {
		authStorage.close();
	});

	beforeEach(() => {
		tempDir = path.join(os.tmpdir(), `pi-tools-disabled-${Snowflake.next()}`);
		fs.mkdirSync(path.join(tempDir, ".zeta"), { recursive: true });
	});

	afterEach(async () => {
		if (manager) {
			await manager.disconnectAll();
			manager = undefined;
		}
		if (tempDir && fs.existsSync(tempDir)) removeSyncWithRetries(tempDir);
	});

	async function connectMcp(toolExposure: "all" | "on-demand" = "all"): Promise<MCPManager> {
		const created = new MCPManager(tempDir);
		manager = created;
		await created.connectServers(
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
		await created.waitForStartup(0);
		expect(created.getConnectionStatus(SERVER)).toBe("connected");
		return created;
	}

	function settingsWithDisabled(disabled: string[], extra: Record<string, unknown> = {}): Settings {
		const settings = Settings.isolated(extra);
		if (disabled.length > 0) cfgToolsDisabled.set(settings, disabled);
		return settings;
	}

	async function startSession(
		settings: Settings,
		options: {
			customTools?: CustomTool[];
			extensions?: ExtensionFactory[];
			mcpManager?: MCPManager;
			toolNames?: string[];
		} = {},
	) {
		const { session } = await createAgentSession({
			cwd: tempDir,
			agentDir: tempDir,
			modelRegistry,
			sessionManager: SessionManager.inMemory(),
			settings,
			model: getBundledModel("openai", "gpt-4o-mini"),
			disableExtensionDiscovery: true,
			enableLsp: false,
			enableMCP: Boolean(options.mcpManager),
			...(options.mcpManager ? { mcpManager: options.mcpManager, mcpTools: options.mcpManager.getTools() } : {}),
			...(options.customTools ? { customTools: options.customTools } : {}),
			...(options.extensions ? { extensions: options.extensions } : {}),
			...(options.toolNames ? { toolNames: options.toolNames } : {}),
			skills: [],
			contextFiles: [],
			promptTemplates: [],
			slashCommands: [],
			rules: [],
			skipPythonPreflight: true,
			preloadExtensions: false,
			workspaceTree: EMPTY_TREE(tempDir),
		} as never);
		return session;
	}

	it("removes and restores live MCP tools and refuses disabled admission", async () => {
		const mcp = await connectMcp("all");
		const settings = settingsWithDisabled([LINT_TOOL]);
		const session = await startSession(settings, { mcpManager: mcp });
		try {
			expect(session.getAllToolNames()).toContain(SEARCH_TOOL);
			expect(session.getToolByName(LINT_TOOL)).toBeUndefined();
			expect(session.getActiveToolNames()).not.toContain(LINT_TOOL);
			expect(session.systemPrompt.join("\n")).not.toContain(LINT_TOOL);
			expect(session.systemPrompt.join("\n")).toContain(SEARCH_TOOL);

			cfgToolsDisabled.set(settings, []);
			await waitUntil(() => session.getToolByName(LINT_TOOL) !== undefined, "lint restored");
			expect(session.getToolByName(LINT_TOOL)).toBeDefined();

			cfgToolsDisabled.set(settings, [SEARCH_TOOL]);
			await waitUntil(
				() =>
					session.getToolByName(SEARCH_TOOL) === undefined &&
					!session.systemPrompt.join("\n").includes(SEARCH_TOOL),
				"search disabled",
			);
			expect(session.getToolByName(SEARCH_TOOL)).toBeUndefined();
			expect(session.getActiveToolNames()).not.toContain(SEARCH_TOOL);
			expect(session.systemPrompt.join("\n")).not.toContain(SEARCH_TOOL);
			expect(session.getToolByName(LINT_TOOL)).toBeDefined();
			const refused = await session.enableToolByName(SEARCH_TOOL);
			expect(refused.enabled).toBe(false);
			expect(refused.reason).toContain("tools.disabled");

			cfgToolsDisabled.set(settings, []);
			await waitUntil(() => session.getToolByName(SEARCH_TOOL) !== undefined, "search restored");
			expect(await session.enableToolByName(SEARCH_TOOL)).toEqual({ enabled: true });
		} finally {
			await session.dispose();
		}
	});

	it("refuses to admit a disabled on-demand tool and admits it after the setting clears", async () => {
		const mcp = await connectMcp("on-demand");
		const settings = settingsWithDisabled([SEARCH_TOOL], { "tools.commands": false });
		const session = await startSession(settings, { mcpManager: mcp });
		try {
			const mcpManage = session.getToolByName("mcp_manage");
			expect(mcpManage).toBeDefined();
			await expect(
				mcpManage!.execute("manage-disabled", { action: "request_tool", target: SEARCH_TOOL } as never),
			).rejects.toThrow(/tools\.disabled/);
			expect(session.getToolByName(SEARCH_TOOL)).toBeUndefined();
			expect(session.enableToolByName(SEARCH_TOOL)).resolves.toMatchObject({ enabled: false });

			cfgToolsDisabled.set(settings, []);
			await Bun.sleep(20);
			expect(await session.enableToolByName(SEARCH_TOOL)).toEqual({ enabled: true });
			expect(session.getToolByName(SEARCH_TOOL)).toBeDefined();
			expect(session.getToolByName(LINT_TOOL)).toBeUndefined();
		} finally {
			await session.dispose();
		}
	});

	it("applies to SDK custom tools at startup and across live setting changes", async () => {
		const customTool: CustomTool = {
			name: "sdk_custom",
			label: "SDK Custom",
			description: "SDK custom tool",
			parameters: type({}),
			async execute() {
				return { content: [{ type: "text", text: "ok" }] };
			},
		};
		const settings = settingsWithDisabled(["sdk_custom"]);
		const session = await startSession(settings, { customTools: [customTool] });
		try {
			expect(session.getToolByName("sdk_custom")).toBeUndefined();
			expect(session.getActiveToolNames()).not.toContain("sdk_custom");
			expect(await session.enableToolByName("sdk_custom")).toMatchObject({ enabled: false });

			cfgToolsDisabled.set(settings, []);
			await waitUntil(() => session.getToolByName("sdk_custom") !== undefined, "sdk custom restored");
			expect(session.getEnabledToolNames()).toContain("sdk_custom");

			cfgToolsDisabled.set(settings, ["sdk_custom"]);
			await waitUntil(() => session.getToolByName("sdk_custom") === undefined, "sdk custom disabled");
			expect(session.getToolByName("sdk_custom")).toBeUndefined();
			expect(session.getEnabledToolNames()).not.toContain("sdk_custom");
		} finally {
			await session.dispose();
		}
	});

	it("applies to late extension registrations and restores them live", async () => {
		let registerLate: (() => void) | undefined;
		const extension: ExtensionFactory = pi => {
			registerLate = () => {
				pi.registerTool({
					name: "late_ext_tool",
					label: "Late Extension Tool",
					description: "Registered after session start",
					parameters: type({}),
					async execute() {
						return { content: [{ type: "text", text: "late" }] };
					},
				});
			};
		};
		const settings = settingsWithDisabled(["late_ext_tool"]);
		const session = await startSession(settings, { extensions: [extension] });
		try {
			expect(registerLate).toBeDefined();
			registerLate!();
			// Give the extension runner's tool-registered listener a turn to run.
			await Bun.sleep(10);
			expect(session.getToolByName("late_ext_tool")).toBeUndefined();
			expect(session.getAllToolNames()).not.toContain("late_ext_tool");

			cfgToolsDisabled.set(settings, []);
			await waitUntil(() => session.getToolByName("late_ext_tool") !== undefined, "late extension restored");
			expect(session.getToolByName("late_ext_tool")).toBeDefined();
			expect(session.getEnabledToolNames()).toContain("late_ext_tool");

			cfgToolsDisabled.set(settings, ["late_ext_tool"]);
			await waitUntil(() => session.getToolByName("late_ext_tool") === undefined, "late extension disabled");
			expect(session.getToolByName("late_ext_tool")).toBeUndefined();
			expect(session.getEnabledToolNames()).not.toContain("late_ext_tool");
		} finally {
			await session.dispose();
		}
	});

	it("applies to the design bridge registration", async () => {
		await Bun.write(
			path.join(tempDir, ".zeta", "design.yml"),
			"enabled: true\ncli:\n  command: od\nmcp:\n  command: od\n  args:\n    - mcp\n",
		);
		const settings = settingsWithDisabled(["design"]);
		const session = await startSession(settings);
		try {
			expect(session.getToolByName("design")).toBeUndefined();
			expect(session.getAllToolNames()).not.toContain("design");

			cfgToolsDisabled.set(settings, []);
			await waitUntil(() => session.getToolByName("design") !== undefined, "design restored");
			expect(session.getToolByName("design")).toBeDefined();

			cfgToolsDisabled.set(settings, ["design"]);
			await waitUntil(() => session.getToolByName("design") === undefined, "design disabled");
			expect(session.getToolByName("design")).toBeUndefined();
		} finally {
			await session.dispose();
		}
	});
});
