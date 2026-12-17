import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import {
	BUILTIN_PLUGINS_DIR_ENV,
	BUILTIN_PLUGINS_EMBED_ENV,
	BUILTIN_PLUGINS_SEED_DIR_ENV,
	BUILTIN_PLUGINS_SOURCES_EMBED_ENV,
	builtinCatalogEntries,
	readBuiltinPluginManifests,
	resolveBuiltinPluginsDir,
} from "../src/extensibility/plugins/marketplace/builtin-catalog";
import { buildBuiltinSourcesPayload } from "../scripts/builtin-plugins";
import { scaffoldDevPlugin, validateDevPluginDirectory } from "../src/extensibility/plugins/dev/manifest";
import { DevPluginRuntime } from "../src/extensibility/plugins/dev/runtime";
import type { Extension, ExtensionRunner } from "../src/extensibility/extensions";
import type { ExtensionAPI } from "../src/extensibility/extensions/types";

const REPO_PLUGINS_DIR = path.resolve(import.meta.dir, "../../../plugins/examples");
const tempDirs: string[] = [];
const ENV_KEYS = [
	BUILTIN_PLUGINS_DIR_ENV,
	BUILTIN_PLUGINS_EMBED_ENV,
	BUILTIN_PLUGINS_SOURCES_EMBED_ENV,
	BUILTIN_PLUGINS_SEED_DIR_ENV,
] as const;
const savedEnv = new Map<string, string | undefined>();

function saveEnv(): void {
	for (const key of ENV_KEYS) savedEnv.set(key, process.env[key]);
}

function restoreEnv(): void {
	for (const key of ENV_KEYS) {
		const value = savedEnv.get(key);
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	savedEnv.clear();
}

function tempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	restoreEnv();
	for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("built-in plugin catalog", () => {
	test("discovers the bundled example from plugins/examples", () => {
		saveEnv();
		process.env[BUILTIN_PLUGINS_DIR_ENV] = REPO_PLUGINS_DIR;
		delete process.env[BUILTIN_PLUGINS_EMBED_ENV];
		delete process.env[BUILTIN_PLUGINS_SOURCES_EMBED_ENV];

		const manifests = readBuiltinPluginManifests();
		const example = manifests.find(manifest => manifest.id === "example-panel");
		expect(example).toBeDefined();
		expect(example?.version).toBe("1.0.0");
		expect(example?.dir).toBe(path.join(REPO_PLUGINS_DIR, "example-panel"));

		const entries = builtinCatalogEntries(manifests);
		const entry = entries.find(candidate => candidate.name === "example-panel");
		expect(entry?.source).toBe("./example-panel");
		expect(entry?.category).toBe("example");
	});

	test("seeds full source trees from the embedded payload without tests", () => {
		saveEnv();
		const seedDir = tempDir("zeta-builtin-seed-");
		const { payload, fileCount } = buildBuiltinSourcesPayload(REPO_PLUGINS_DIR);
		expect(fileCount).toBeGreaterThan(5);
		// The override wins over every source; drop it so the embedded payload seeds.
		delete process.env[BUILTIN_PLUGINS_DIR_ENV];
		delete process.env[BUILTIN_PLUGINS_EMBED_ENV];
		process.env[BUILTIN_PLUGINS_SOURCES_EMBED_ENV] = payload;
		process.env[BUILTIN_PLUGINS_SEED_DIR_ENV] = seedDir;

		expect(resolveBuiltinPluginsDir()).toBe(seedDir);
		expect(fs.existsSync(path.join(seedDir, "example-panel", "plugin.json"))).toBe(true);
		expect(fs.existsSync(path.join(seedDir, "example-panel", "index.ts"))).toBe(true);
		expect(fs.existsSync(path.join(seedDir, "example-panel", "pages", "index.html"))).toBe(true);
		expect(fs.existsSync(path.join(seedDir, "example-panel", "test", "example-panel.test.ts"))).toBe(false);
		const manifests = readBuiltinPluginManifests();
		expect(manifests.map(manifest => manifest.id)).toEqual(["example-panel"]);
	});
});

describe("agent-authored plugin scaffold", () => {
	test("registers a tool and a slash command that reloads with the session", async () => {
		const agentDir = tempDir("zeta-dev-agent-");
		const plugin = scaffoldDevPlugin(agentDir, "session-1", "self-improve", { description: "Add a tool" });
		expect(plugin.validation.ok).toBe(true);
		expect(validateDevPluginDirectory(agentDir, "session-1", "self-improve").ok).toBe(true);

		// The path is generated at runtime by scaffoldDevPlugin; this test exercises module loading.
		const module = (await import(`${pathToFileURL(path.join(plugin.root, "index.ts")).href}?t=${Date.now()}`)) as {
			default: (api: ExtensionAPI) => void;
		};
		const tools = new Map<string, unknown>();
		const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
		const notifications: string[] = [];
		const api = {
			typebox: { Type: { Object: (shape: unknown) => shape } },
			registerTool: (tool: { name: string }) => tools.set(tool.name, tool),
			registerCommand: (name: string, command: { handler: (args: string, ctx: unknown) => Promise<void> }) =>
				commands.set(name, command),
		} as unknown as ExtensionAPI;
		module.default(api);

		expect(tools.has("self_improve_hello")).toBe(true);
		const command = commands.get("self-improve");
		expect(command).toBeDefined();
		await command!.handler("extra", { ui: { notify: (text: string) => notifications.push(text) } });
		expect(notifications.join("\n")).toContain("/self-improve extra");
	});

	test("loads the command into the live runtime and notifies command pickers", async () => {
		const agentDir = tempDir("zeta-dev-runtime-");
		const added: Extension[] = [];
		const commands: string[][] = [];
		const runner = {
			getRuntime: () => undefined,
			addExtensions: async (extensions: readonly Extension[]) => {
				added.push(...extensions);
			},
			removeExtensions: (predicate: (extension: Extension) => boolean) => {
				const removed: Extension[] = [];
				for (let index = added.length - 1; index >= 0; index--) {
					if (!predicate(added[index]!)) continue;
					removed.push(...added.splice(index, 1));
				}
				return removed;
			},
			getRegisteredTool: () => undefined,
		} as unknown as ExtensionRunner;
		const runtime = new DevPluginRuntime({
			agentDir,
			sessionId: "session-1",
			cwd: process.cwd(),
			host: {
				getRunner: () => runner,
				uninstallTools: async () => {},
				hasTool: () => false,
				onCommandsChanged: () => commands.push([]),
			},
		});
		runtime.scaffold("self-improve");
		const result = await runtime.loadDev("self-improve");
		expect(result.plugin.commands).toEqual(["self-improve"]);
		expect(result.plugin.toolNames).toEqual(["self_improve_hello"]);
		expect(added.flatMap(extension => [...extension.commands.keys()])).toContain("self-improve");
		expect(commands.length).toBeGreaterThan(0);
	});
});
