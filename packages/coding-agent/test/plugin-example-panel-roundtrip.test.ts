/**
 * Example plugin roundtrip through the normal plugin path.
 *
 * Copies `plugins/examples/example-panel` into a temp project plugins root with
 * a real package manifest/lockfile, then exercises:
 * - declarative panel data reads (list, form, chart, html) with the panel gate
 *   force-enabled via PI_FORCE_PLUGIN_PANELS=1,
 * - plugin page inventory + asset serving and path-traversal refusal,
 * - agent session discovery registering the plugin's tool and slash command.
 *
 * Temp HOME / agent dirs only; no user files or network.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, setAgentDir } from "@linxiraos/pi-utils";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings, resetSettingsForTest } from "@linxiraos/zeta/config/settings";
import { getSessionSlashCommands } from "../src/extensibility/extensions/get-commands-handler";
import { readPanelData } from "../src/extensibility/plugins/panels";
import { clearCache as clearCapabilityFsCache } from "../src/capability/fs";
import { clearClaudePluginRootsCache } from "../src/discovery/helpers";
import { createAgentSession } from "../src/sdk";
import { handlePluginAssetGet, handlePluginViewGet, listPluginPages } from "../src/server/web-gateway/assets";
import { SessionManager } from "../src/session/session-manager";
import { createInMemoryAuthStorage } from "./helpers/agent-session-setup";

const SOURCE_PLUGIN = path.resolve(import.meta.dir, "../../../plugins/examples/example-panel");
const ENV_KEYS = [
	"HOME",
	"USERPROFILE",
	"ZETA_CONFIG_DIR",
	"ZETA_CODING_AGENT_DIR",
	"ZETA_TRASH_DIR",
	"ZETA_BUILTIN_PLUGINS_DIR",
	"ZETA_BUILTIN_PLUGINS_EMBED",
	"ZETA_BUILTIN_PLUGINS_SOURCES_EMBED",
	"ZETA_BUILTIN_PLUGINS_SEED_DIR",
	"PI_FORCE_PLUGIN_PANELS",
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
let pluginsDir = "";
let pluginRoot = "";

function resetPluginCaches(): void {
	clearClaudePluginRootsCache();
	clearCapabilityFsCache();
}

beforeAll(() => {
	for (const key of ENV_KEYS) previousEnv.set(key, process.env[key]);
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-example-panel-roundtrip-"));
	home = path.join(tempRoot, "home");
	agentDir = path.join(tempRoot, "agent");
	projectDir = path.join(tempRoot, "project");
	pluginsDir = path.join(projectDir, ".zeta", "plugins");
	pluginRoot = path.join(pluginsDir, "node_modules", "example-panel");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(agentDir, { recursive: true });
	fs.mkdirSync(projectDir, { recursive: true });
	fs.mkdirSync(path.dirname(pluginRoot), { recursive: true });
	fs.cpSync(SOURCE_PLUGIN, pluginRoot, { recursive: true });

	process.env.HOME = home;
	process.env.USERPROFILE = home;
	delete process.env.ZETA_CONFIG_DIR;
	process.env.ZETA_CODING_AGENT_DIR = agentDir;
	process.env.ZETA_TRASH_DIR = path.join(tempRoot, "trash");
	process.env.ZETA_BUILTIN_PLUGINS_DIR = path.join(tempRoot, "no-builtin-plugins");
	delete process.env.ZETA_BUILTIN_PLUGINS_EMBED;
	delete process.env.ZETA_BUILTIN_PLUGINS_SOURCES_EMBED;
	delete process.env.ZETA_BUILTIN_PLUGINS_SEED_DIR;
	process.env.PI_FORCE_PLUGIN_PANELS = "1";
	for (const key of ["XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME", "XDG_CONFIG_HOME"]) {
		delete process.env[key];
	}
	setAgentDir(agentDir);
	__resetDirsFromEnvForTests();
	resetSettingsForTest();
	resetPluginCaches();

	fs.writeFileSync(
		path.join(pluginsDir, "package.json"),
		JSON.stringify({ dependencies: { "example-panel": "1.0.0" } }, null, 2),
	);
	fs.writeFileSync(
		path.join(pluginsDir, "zeta-plugins.lock.json"),
		JSON.stringify(
			{
				plugins: {
					"example-panel": { version: "1.0.0", enabled: true, enabledFeatures: null },
				},
				settings: {},
			},
			null,
			2,
		),
	);
});

afterAll(() => {
	resetPluginCaches();
	resetSettingsForTest();
	for (const key of ENV_KEYS) {
		const value = previousEnv.get(key);
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	__resetDirsFromEnvForTests();
	try {
		fs.rmSync(tempRoot, { recursive: true, force: true });
	} catch {
		// A loaded plugin module can hold a file handle briefly on Windows.
	}
});

describe("example-panel plugin roundtrip", () => {
	test("readPanelData fills the list, form, chart, and html panels", async () => {
		const tasks = await readPanelData(pluginRoot, "tasks", { cwd: projectDir, env: process.env });
		expect(tasks).toMatchObject({ plugin: "example-panel", panel: "tasks", kind: "list" });
		const rows = (tasks.data as { rows: Array<Record<string, unknown>> }).rows;
		expect(rows.length).toBeGreaterThan(0);
		expect(rows[0]).toMatchObject({
			id: expect.any(String),
			title: expect.any(String),
			owner: expect.any(String),
			state: expect.any(String),
		});

		const settings = await readPanelData(pluginRoot, "settings", { cwd: projectDir, env: process.env });
		expect(settings).toMatchObject({ plugin: "example-panel", panel: "settings", kind: "form" });
		const fields = (settings.data as { fields: Array<{ key: string; value: string }> }).fields;
		expect(fields.map(field => field.key)).toEqual(["dataFile", "taskCount", "locales", "panelSource"]);
		expect(fields.find(field => field.key === "dataFile")?.value).toBe("data/tasks.json");
		expect(fields.find(field => field.key === "panelSource")?.value).toBe("example_panel_data");

		const throughput = await readPanelData(pluginRoot, "throughput", { cwd: projectDir, env: process.env });
		expect(throughput).toMatchObject({ plugin: "example-panel", panel: "throughput", kind: "chart" });
		const points = (throughput.data as { points: Array<{ label: string; value: number }> }).points;
		expect(points.map(point => point.label)).toEqual(["todo", "doing", "done"]);
		expect(points.reduce((sum, point) => sum + point.value, 0)).toBe(rows.length);

		const guide = await readPanelData(pluginRoot, "guide", { cwd: projectDir, env: process.env });
		expect(guide).toMatchObject({
			plugin: "example-panel",
			panel: "guide",
			kind: "html",
			data: { entry: "pages/index.html" },
		});
	});

	test("page inventory and asset host serve the example page and refuse escapes", async () => {
		const pages = await listPluginPages(projectDir);
		const example = pages.find(group => group.id === "example-panel");
		expect(example).toBeDefined();
		expect(example?.name).toBe("Example Panel");
		expect(example?.pages).toEqual([
			{
				id: "guide",
				title: "Guide",
				entry: "pages/index.html",
				url: expect.stringContaining("/api/plugin-assets/example-panel/pages/index.html"),
			},
		]);

		const withCwd = (pathname: string) =>
			new Request(`http://127.0.0.1${pathname}?cwd=${encodeURIComponent(projectDir)}`);
		const page = await handlePluginAssetGet(
			withCwd("/api/plugin-assets/example-panel/pages/index.html"),
			"example-panel",
			"pages/index.html",
		);
		expect(page.status).toBe(200);
		expect(page.headers.get("content-type") ?? "").toContain("text/html");
		expect(await page.text()).toContain("Example Panel · web-ui page");

		const viewPage = await handlePluginViewGet(
			withCwd("/plugins/view/example-panel/pages/index.html"),
			"example-panel",
			"pages/index.html",
		);
		expect(viewPage.status).toBe(200);
		expect(await viewPage.text()).toContain("data/tasks.json");

		const data = await handlePluginAssetGet(
			withCwd("/api/plugin-assets/example-panel/data/tasks.json"),
			"example-panel",
			"data/tasks.json",
		);
		expect(data.status).toBe(200);
		expect(data.headers.get("content-type") ?? "").toContain("application/json");
		expect((await data.json()) as { tasks: unknown[] }).toMatchObject({ tasks: expect.any(Array) });

		for (const rawPath of [
			"../plugin.json",
			"../../package.json",
			"pages/../../plugin.json",
			"%2e%2e/plugin.json",
			"pages/%2e%2e/%2e%2e/plugin.json",
			"pages%2f..%2fplugin.json",
			"../data/tasks.json",
		]) {
			const refused = await handlePluginAssetGet(
				withCwd(`/api/plugin-assets/example-panel/${rawPath}`),
				"example-panel",
				rawPath,
			);
			expect(refused.status).toBe(400);
			expect(await refused.json()).toEqual({ error: "Invalid asset path" });
		}

		const disallowed = await handlePluginAssetGet(
			withCwd("/api/plugin-assets/example-panel/index.ts"),
			"example-panel",
			"index.ts",
		);
		expect(disallowed.status).toBe(404);
	});

	test("createAgentSession discovery loads the example tool and slash command", async () => {
		resetPluginCaches();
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
			settings: Settings.isolated({ "compaction.enabled": false }),
			enableMCP: false,
			enableLsp: false,
			skipPythonPreflight: true,
			skills: [],
			contextFiles: [],
			promptTemplates: [],
			slashCommands: [],
			rules: [],
			workspaceTree: { rootPath: projectDir, rendered: "", truncated: false, totalLines: 0, agentsMdFiles: [] },
		});
		try {
			expect(session.getToolByName("example_panel_data")).toBeDefined();
			expect(session.getAllToolNames()).toContain("example_panel_data");
			const commands = getSessionSlashCommands(session);
			expect(commands).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						name: "example-panel",
						source: "extension",
						description: "Print the example plugin's task counts",
					}),
				]),
			);

			// The slash command runs through the live extension command path and
			// does not start a model turn.
			await expect(session.prompt("/example-panel")).resolves.toBe(false);
		} finally {
			await session.dispose().catch(() => undefined);
			authStorage.close();
		}
	}, 30_000);
});
