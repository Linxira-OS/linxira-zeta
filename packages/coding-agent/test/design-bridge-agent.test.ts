import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { AuthStorage } from "@linxiraos/pi-ai";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import { handleDesignCommand, readDesignMarker } from "@linxiraos/zeta/design";
import { createAgentSession } from "@linxiraos/zeta/sdk";
import type { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import type { SlashCommandRuntime } from "@linxiraos/zeta/slash-commands/types";
import { cfgToolsDisabled } from "@linxiraos/zeta/tools/settings";
import { isBuiltinAllowedByToolProfile } from "@linxiraos/zeta/tools/tool-policy";
import { removeSyncWithRetries, Snowflake } from "@linxiraos/pi-utils";

const FIXTURE_PATH = path.join(import.meta.dir, "fixtures", "design-mcp-fixture.ts");

const EMPTY_TREE = (rootPath: string) => ({
	rootPath,
	rendered: "",
	truncated: false,
	totalLines: 0,
	agentsMdFiles: [],
});

const resultText = (result: { content: ReadonlyArray<{ type: string; text?: string }> }): string =>
	result.content.flatMap(block => (block.type === "text" && block.text ? [block.text] : [])).join("\n");

function waitUntil(predicate: () => boolean, label: string, timeoutMs = 8_000): Promise<void> {
	const { promise, resolve, reject } = Promise.withResolvers<void>();
	const started = Date.now();
	const tick = () => {
		if (predicate()) {
			resolve();
			return;
		}
		if (Date.now() - started > timeoutMs) {
			reject(new Error(`timed out waiting for ${label}`));
			return;
		}
		setTimeout(tick, 10);
	};
	tick();
	return promise;
}

describe("design bridge agent management", () => {
	let authStorage: AuthStorage;
	let modelRegistry: ModelRegistry;
	const tempDirs: string[] = [];
	let session: AgentSession | undefined;

	beforeAll(async () => {
		const authDir = path.join(os.tmpdir(), `zeta-design-bridge-auth-${Snowflake.next()}`);
		fs.mkdirSync(authDir, { recursive: true });
		authStorage = await AuthStorage.create(path.join(authDir, "auth.db"));
		modelRegistry = new ModelRegistry(
			authStorage,
			path.join(os.tmpdir(), `zeta-design-bridge-models-${Snowflake.next()}.yml`),
		);
	});

	afterAll(() => {
		authStorage.close();
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		await session?.dispose();
		session = undefined;
		for (const dir of tempDirs.splice(0)) removeSyncWithRetries(dir);
	});

	async function makeCwd(): Promise<string> {
		const dir = path.join(os.tmpdir(), `zeta-design-bridge-${Snowflake.next()}`);
		fs.mkdirSync(dir, { recursive: true });
		tempDirs.push(dir);
		return dir;
	}

	async function startSession(cwd: string, settings = Settings.isolated()): Promise<AgentSession> {
		const created = await createAgentSession({
			cwd,
			agentDir: cwd,
			modelRegistry,
			sessionManager: SessionManager.inMemory(cwd),
			settings,
			model: getBundledModel("openai", "gpt-4o-mini"),
			disableExtensionDiscovery: true,
			enableMCP: false,
			enableLsp: false,
			skills: [],
			contextFiles: [],
			promptTemplates: [],
			slashCommands: [],
			rules: [],
			skipPythonPreflight: true,
			workspaceTree: EMPTY_TREE(cwd),
		});
		session = created.session;
		return created.session;
	}

	async function runMcpManage(live: AgentSession, params: Record<string, unknown>) {
		const tool = live.getToolByName("mcp_manage");
		if (!tool) throw new Error("mcp_manage not registered");
		const result = await tool.execute("mcp-manage-design", params as never);
		return { result, text: resultText(result) };
	}

	it("enables/disables the workspace bridge, preserves custom config, and reconciles the discoverable design tool", async () => {
		const cwd = await makeCwd();
		fs.mkdirSync(path.join(cwd, ".zeta"), { recursive: true });
		fs.writeFileSync(
			path.join(cwd, ".zeta", "design.yml"),
			[
				"enabled: false",
				"cli:",
				"  command: /custom/bin/od",
				"mcp:",
				"  command: /custom/bin/od-mcp",
				"  args:",
				"    - serve",
				"    - --stdio",
				"",
			].join("\n"),
		);
		// In-memory manager without an explicit cwd still follows the create-session workspace.
		const live = await startSession(cwd);

		const before = await runMcpManage(live, { action: "design_status" });
		const beforeStatus = JSON.parse(before.text) as {
			feature: string;
			enabled: boolean;
			level: string;
			markerPath: string;
			toolDisabledBySettings: boolean;
		};
		expect(beforeStatus).toMatchObject({
			feature: "design",
			enabled: false,
			level: "disabled",
			markerPath: path.join(cwd, ".zeta", "design.yml"),
			toolDisabledBySettings: false,
		});
		expect(live.getToolByName("design")).toBeUndefined();

		const enabled = await runMcpManage(live, { action: "design_enable" });
		expect(enabled.text).toContain("OpenDesign enabled for this workspace");
		expect(enabled.text).toContain("OpenDesign: cli-missing");
		const markerAfterEnable = await readDesignMarker(cwd);
		expect(markerAfterEnable.config).toEqual({
			enabled: true,
			cliCommand: "/custom/bin/od",
			mcpCommand: "/custom/bin/od-mcp",
			mcpArgs: ["serve", "--stdio"],
		});

		// Discoverable: mounted as a command (not top-level schema) when commands are active.
		expect(live.getToolByName("design")).toBeDefined();
		expect(live.getActiveToolNames()).not.toContain("design");
		expect(live.getMountedToolCommandNames()).toContain("design");
		expect(live.systemPrompt.join("\n")).toContain("design");
		// xd:// resolves the same enabled tool to its docs + schema on demand.
		const read = live.getToolByName("read");
		if (!read) throw new Error("read tool missing");
		const xdResult = await read.execute("read-design-schema", { path: "xd://design" });
		const xdText = resultText(xdResult as never);
		expect(xdText).toContain("# design");
		expect(xdText).toContain("mcp_tool");
		expect(xdText).toContain("type Args =");

		const disabled = await runMcpManage(live, { action: "design_disable" });
		expect(disabled.text).toContain("OpenDesign disabled for this workspace");
		const markerAfterDisable = await readDesignMarker(cwd);
		expect(markerAfterDisable.config).toEqual({
			enabled: false,
			cliCommand: "/custom/bin/od",
			mcpCommand: "/custom/bin/od-mcp",
			mcpArgs: ["serve", "--stdio"],
		});
		expect(live.getToolByName("design")).toBeUndefined();
		expect(live.getActiveToolNames()).not.toContain("design");
		expect(live.getMountedToolCommandNames()).not.toContain("design");
	});

	it("writes canonical od defaults when the marker is absent and validates broken markers", async () => {
		const cwd = await makeCwd();
		const live = await startSession(cwd);
		const enabled = await runMcpManage(live, { action: "design_enable" });
		expect(enabled.text).toContain("OpenDesign enabled for this workspace");
		expect((await readDesignMarker(cwd)).config).toEqual({
			enabled: true,
			cliCommand: "od",
			mcpCommand: "od",
			mcpArgs: ["mcp"],
		});

		const brokenCwd = await makeCwd();
		fs.mkdirSync(path.join(brokenCwd, ".zeta"), { recursive: true });
		fs.writeFileSync(path.join(brokenCwd, ".zeta", "design.yml"), "enabled: definitely-not-a-boolean\n");
		await live.dispose();
		session = undefined;
		const broken = await startSession(brokenCwd);
		await expect(runMcpManage(broken, { action: "design_enable" })).rejects.toThrow(/enabled must be a boolean/);
		expect(await fs.promises.readFile(path.join(brokenCwd, ".zeta", "design.yml"), "utf8")).toContain(
			"definitely-not-a-boolean",
		);
		expect(broken.getToolByName("design")).toBeUndefined();
	});

	it("keeps design discoverable under xd:// when commands are disabled and falls back top-level when both transports are off", async () => {
		const cwd = await makeCwd();
		fs.mkdirSync(path.join(cwd, ".zeta"), { recursive: true });
		fs.writeFileSync(path.join(cwd, ".zeta", "design.yml"), "enabled: true\n");

		const commandsOff = await startSession(cwd, Settings.isolated({ "tools.commands": false }));
		// With commands off, the discoverable design tool falls back to top-level and remains
		// reachable through read xd://design.
		expect(commandsOff.getToolByName("design")).toBeDefined();
		expect(commandsOff.getActiveToolNames()).toContain("design");
		const read = commandsOff.getToolByName("read");
		if (!read) throw new Error("read tool missing");
		const docs = await read.execute("read-design-xd", { path: "xd://design" });
		expect(resultText(docs as never)).toContain("Workspace-scoped OpenDesign bridge");

		await commandsOff.dispose();
		session = undefined;
		const bothOff = await startSession(cwd, Settings.isolated({ "tools.commands": false, "tools.xdev": false }));
		expect(bothOff.getToolByName("design")).toBeDefined();
		expect(bothOff.getActiveToolNames()).toContain("design");
		expect(bothOff.getMountedToolCommandNames()).not.toContain("design");
	});

	it("blocks design registration through tools.disabled and restores it live when cleared", async () => {
		const cwd = await makeCwd();
		fs.mkdirSync(path.join(cwd, ".zeta"), { recursive: true });
		fs.writeFileSync(path.join(cwd, ".zeta", "design.yml"), "enabled: true\n");
		const settings = Settings.isolated();
		cfgToolsDisabled.set(settings, ["design"]);
		const live = await startSession(cwd, settings);
		expect(live.getToolByName("design")).toBeUndefined();
		expect(live.getAllToolNames()).not.toContain("design");

		const enabled = await runMcpManage(live, { action: "design_enable" });
		expect(enabled.text).toContain("tools.disabled");
		const enabledDetails = enabled.result.details as {
			result?: { toolDisabledBySettings?: boolean };
		};
		expect(enabledDetails.result?.toolDisabledBySettings).toBe(true);
		expect(live.getToolByName("design")).toBeUndefined();

		cfgToolsDisabled.set(settings, []);
		await waitUntil(() => live.getToolByName("design") !== undefined, "design restored");
		expect(live.getToolByName("design")).toBeDefined();
		expect(live.getMountedToolCommandNames()).toContain("design");

		cfgToolsDisabled.set(settings, ["design"]);
		await waitUntil(() => live.getToolByName("design") === undefined, "design disabled");
		expect(live.getToolByName("design")).toBeUndefined();
	});

	it("keeps mcp_manage profile-exempt discoverable and removable via tools.disabled", async () => {
		const cwd = await makeCwd();
		const superMinimal = Settings.isolated({ "tools.profile": "super-minimal" });
		expect(isBuiltinAllowedByToolProfile("mcp_manage", superMinimal)).toBe(true);
		expect(isBuiltinAllowedByToolProfile("mcp_manage", Settings.isolated({ "tools.disabled": ["mcp_manage"] }))).toBe(
			false,
		);
		const settings = Settings.isolated();
		const live = await startSession(cwd, settings);
		expect(live.getToolByName("mcp_manage")).toBeDefined();
		expect(live.getActiveToolNames()).not.toContain("mcp_manage");
		expect(live.getMountedToolCommandNames()).toContain("mcp_manage");

		cfgToolsDisabled.set(settings, ["mcp_manage"]);
		await waitUntil(
			() =>
				live.getToolByName("mcp_manage") === undefined && !live.getMountedToolCommandNames().includes("mcp_manage"),
			"mcp_manage disabled",
		);
		expect(live.getToolByName("mcp_manage")).toBeUndefined();
		expect(live.getMountedToolCommandNames()).not.toContain("mcp_manage");

		cfgToolsDisabled.set(settings, []);
		await waitUntil(
			() =>
				live.getToolByName("mcp_manage") !== undefined && live.getMountedToolCommandNames().includes("mcp_manage"),
			"mcp_manage restored",
		);
		expect(live.getToolByName("mcp_manage")).toBeDefined();
		expect(live.getMountedToolCommandNames()).toContain("mcp_manage");
	});

	it("shares marker and reconcile behavior with the /design slash command", async () => {
		const cwd = await makeCwd();
		const reconcile = vi.fn(async () => {});
		const outputs: string[] = [];
		const runtime = {
			cwd,
			output: (text: string) => outputs.push(text),
			session: { reconcileBuiltinTools: reconcile },
		} as unknown as SlashCommandRuntime;

		await handleDesignCommand({ name: "design", args: "enable", text: "/design enable" }, runtime);
		expect((await readDesignMarker(cwd)).config.enabled).toBe(true);
		expect(reconcile).toHaveBeenCalledWith({ refreshPrompt: true });
		expect(outputs.join("\n")).toContain("OpenDesign enabled");

		await handleDesignCommand({ name: "design", args: "disable", text: "/design disable" }, runtime);
		expect((await readDesignMarker(cwd)).config.enabled).toBe(false);
		expect(reconcile).toHaveBeenCalledTimes(2);
		expect(outputs.join("\n")).toContain("OpenDesign disabled");
	});

	it("closes the cached OpenDesign MCP child and removes the design tool on disable", async () => {
		const cwd = await makeCwd();
		const startedDir = path.join(cwd, "design-child-started");
		const exitedDir = path.join(cwd, "design-child-exited");
		fs.mkdirSync(startedDir, { recursive: true });
		fs.mkdirSync(exitedDir, { recursive: true });
		fs.mkdirSync(path.join(cwd, ".zeta"), { recursive: true });
		fs.writeFileSync(
			path.join(cwd, ".zeta", "design.yml"),
			[
				"enabled: true",
				"mcp:",
				`  command: ${JSON.stringify(process.execPath)}`,
				"  args:",
				`    - ${JSON.stringify(FIXTURE_PATH)}`,
				`    - ${JSON.stringify(startedDir)}`,
				`    - ${JSON.stringify(exitedDir)}`,
				"",
			].join("\n"),
		);
		const live = await startSession(cwd);
		const design = live.getToolByName("design");
		if (!design) throw new Error("design tool missing");
		const call = await design.execute("design-mcp-call", {
			action: "mcp",
			mcp_tool: "search",
			arguments: { query: "landing" },
		});
		expect(resultText(call as never)).toContain("design-fixture:search");
		const livePids = () =>
			fs
				.readdirSync(startedDir)
				.filter(name => name.endsWith(".started"))
				.map(name => name.slice(0, -".started".length))
				.filter(pid => !fs.existsSync(path.join(exitedDir, `${pid}.exited`)));
		await waitUntil(() => livePids().length === 1, "one live design MCP child");
		const [livePid] = livePids();

		const disabled = await runMcpManage(live, { action: "design_disable" });
		expect(disabled.text).toContain("OpenDesign disabled");
		await waitUntil(
			() => livePid !== undefined && fs.existsSync(path.join(exitedDir, `${livePid}.exited`)),
			"design MCP child exit",
		);
		expect(live.getToolByName("design")).toBeUndefined();
	});
});
