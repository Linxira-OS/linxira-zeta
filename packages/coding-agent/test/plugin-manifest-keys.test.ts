import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { clearClaudePluginRootsCache } from "@linxiraos/zeta/discovery/helpers";
import { getEnabledPlugins } from "@linxiraos/zeta/extensibility/plugins/loader";
import { PLUGIN_MANIFEST_KEYS, readPluginManifest } from "@linxiraos/zeta/extensibility/plugins/types";
import { validateDevPluginDirectory } from "@linxiraos/zeta/extensibility/plugins/dev/manifest";
import { removeSyncWithRetries } from "@linxiraos/pi-utils";

const tempRoots: string[] = [];

afterEach(() => {
	clearClaudePluginRootsCache();
	for (const dir of tempRoots.splice(0)) removeSyncWithRetries(dir);
});

function tempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempRoots.push(dir);
	return dir;
}

describe("plugin manifest keys", () => {
	test("accepts zeta, zetacode, and pi with documented precedence", () => {
		expect([...PLUGIN_MANIFEST_KEYS]).toEqual(["zeta", "zetacode", "pi"]);
		const zeta = { version: "1.0.0", name: "zeta" };
		const zetacode = { version: "1.0.0", name: "zetacode" };
		const pi = { version: "1.0.0", name: "pi" };
		expect(readPluginManifest({ zetacode })).toEqual(zetacode);
		expect(readPluginManifest({ pi })).toEqual(pi);
		expect(readPluginManifest({ zeta, zetacode, pi })).toEqual(zeta);
		expect(readPluginManifest({ zetacode, pi })).toEqual(zetacode);
	});

	test("loader discovers a package that declares only the zetacode manifest key", async () => {
		const root = tempDir("zeta-manifest-key-");
		const home = path.join(root, "home");
		const cwd = path.join(root, "project");
		const pluginsDir = path.join(home, ".zeta", "plugins");
		const pluginDir = path.join(pluginsDir, "node_modules", "legacy-zeta-plugin");
		fs.mkdirSync(cwd, { recursive: true });
		fs.mkdirSync(pluginDir, { recursive: true });
		fs.writeFileSync(
			path.join(pluginDir, "package.json"),
			JSON.stringify({
				name: "legacy-zeta-plugin",
				version: "1.2.3",
				zetacode: { extensions: ["./index.ts"] },
			}),
		);
		fs.writeFileSync(path.join(pluginDir, "index.ts"), "export default function () {};\n");
		fs.writeFileSync(
			path.join(pluginsDir, "package.json"),
			JSON.stringify({ dependencies: { "legacy-zeta-plugin": "1.2.3" } }),
		);
		fs.writeFileSync(
			path.join(pluginsDir, "zeta-plugins.lock.json"),
			JSON.stringify({
				plugins: { "legacy-zeta-plugin": { version: "1.2.3", enabled: true, enabledFeatures: null } },
				settings: {},
			}),
		);

		const plugins = await getEnabledPlugins(cwd, { home });
		const plugin = plugins.find(candidate => candidate.name === "legacy-zeta-plugin");
		expect(plugin).toBeDefined();
		expect(plugin?.manifest.extensions).toEqual(["./index.ts"]);
	});

	test("dev plugin validation accepts the zetacode spelling", () => {
		const agentDir = tempDir("zeta-dev-manifest-key-");
		const pluginDir = path.join(agentDir, "plugins-dev", "session-1", "legacy");
		fs.mkdirSync(pluginDir, { recursive: true });
		fs.writeFileSync(path.join(pluginDir, "index.ts"), "export default function () {};\n");
		fs.writeFileSync(
			path.join(pluginDir, "package.json"),
			JSON.stringify({
				name: "zeta-dev-legacy",
				version: "0.0.0",
				zetacode: { version: "0.0.0", extensions: ["./index.ts"] },
			}),
		);
		expect(validateDevPluginDirectory(agentDir, "session-1", "legacy").ok).toBe(true);
	});
});
