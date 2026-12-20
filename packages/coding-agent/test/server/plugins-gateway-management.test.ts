/**
 * `/api/plugins` full plugin management: the new `plugin-install`,
 * `plugin-uninstall` and `plugin-upgrade` actions map to the real
 * PluginManager / MarketplaceManager stores, while the legacy extension
 * package actions over `settings.extensions` keep working.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, setAgentDir } from "@linxiraos/pi-utils";
import { handlePluginsPost } from "../../src/server/web-gateway/plugins";

const ENV_KEYS = ["HOME", "USERPROFILE", "ZETA_CONFIG_DIR", "ZETA_CODING_AGENT_DIR", "ZETA_TRASH_DIR"] as const;
const previous = new Map<string, string | undefined>();
let root = "";
let agentDir = "";
let projectDir = "";
let pluginDir = "";

beforeAll(() => {
	for (const key of ENV_KEYS) previous.set(key, process.env[key]);
	root = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-plugins-gateway-"));
	const home = path.join(root, "home");
	agentDir = path.join(root, "agent");
	projectDir = path.join(root, "project");
	pluginDir = path.join(root, "local-plugin");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(projectDir, { recursive: true });
	fs.mkdirSync(pluginDir, { recursive: true });
	process.env.HOME = home;
	process.env.USERPROFILE = home;
	delete process.env.ZETA_CONFIG_DIR;
	process.env.ZETA_CODING_AGENT_DIR = agentDir;
	process.env.ZETA_TRASH_DIR = path.join(root, "trash");
	setAgentDir(agentDir);
	__resetDirsFromEnvForTests();

	fs.mkdirSync(path.join(pluginDir, "src"), { recursive: true });
	fs.writeFileSync(
		path.join(pluginDir, "package.json"),
		JSON.stringify({
			name: "local-fixture",
			version: "1.2.3",
			zeta: { extensions: ["./src/extension.ts"] },
		}),
	);
	fs.writeFileSync(
		path.join(pluginDir, "plugin.json"),
		JSON.stringify({ id: "local-fixture", name: "Local Fixture" }),
	);
	fs.writeFileSync(path.join(pluginDir, "src", "extension.ts"), "export default {};\n");
});

beforeEach(() => {
	process.env.ZETA_CODING_AGENT_DIR = agentDir;
	__resetDirsFromEnvForTests();
});

afterAll(() => {
	for (const key of ENV_KEYS) {
		const value = previous.get(key);
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	__resetDirsFromEnvForTests();
	try {
		fs.rmSync(root, { recursive: true, force: true });
	} catch {
		// SQLite/lockfile handles can outlive the suite briefly on Windows.
	}
});

async function post(body: Record<string, unknown>): Promise<Response> {
	return await handlePluginsPost(
		new Request("http://127.0.0.1/api/plugins", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ cwd: projectDir, ...body }),
		}),
	);
}

/** Read a validated `{ error: string }` body without trusting its shape. */
async function errorText(response: Response): Promise<string> {
	const body: unknown = await response.json();
	if (body !== null && typeof body === "object" && "error" in body && typeof body.error === "string") {
		return body.error;
	}
	return "";
}

describe("/api/plugins plugin lifecycle actions", () => {
	test("validates install, uninstall and upgrade requests", async () => {
		const missingSource = await post({ action: "plugin-install" });
		expect(missingSource.status).toBe(400);
		expect(await missingSource.json()).toEqual({ error: "source required" });

		const badScope = await post({ action: "plugin-install", source: pluginDir, scope: "global" });
		expect(badScope.status).toBe(400);
		expect(await badScope.json()).toEqual({ error: 'scope must be "user" or "project"' });

		const projectLocal = await post({ action: "plugin-install", source: pluginDir, scope: "project" });
		expect(projectLocal.status).toBe(400);
		expect(await errorText(projectLocal)).toContain("only supported for marketplace installs");

		const unknownUninstall = await post({ action: "plugin-uninstall", id: "not-installed" });
		expect(unknownUninstall.status).toBe(400);
		expect(await errorText(unknownUninstall)).toContain("not installed");

		const unknownUpgrade = await post({ action: "plugin-upgrade", id: "not-installed" });
		expect(unknownUpgrade.status).toBe(400);
		expect(await errorText(unknownUpgrade)).toContain("not installed");
	});

	test("links a local plugin directory, toggles it, and uninstalls it", async () => {
		const install = await post({ action: "plugin-install", source: pluginDir });
		expect(install.status).toBe(200);
		const installed = (await install.json()) as {
			installed: Array<{ id: string; version: string; scope: string; sourceKind: string; enabled: boolean }>;
		};
		const row = installed.installed.find(plugin => plugin.id === "local-fixture");
		expect(row).toMatchObject({
			id: "local-fixture",
			version: "1.2.3",
			scope: "user",
			sourceKind: "link",
			enabled: true,
		});

		const disable = await post({ action: "disable", id: "local-fixture" });
		expect(disable.status).toBe(200);
		const disabled = (await disable.json()) as { installed: Array<{ id: string; enabled: boolean }> };
		expect(disabled.installed.find(plugin => plugin.id === "local-fixture")?.enabled).toBe(false);

		const enable = await post({ action: "enable", id: "local-fixture" });
		expect(enable.status).toBe(200);
		const enabled = (await enable.json()) as { installed: Array<{ id: string; enabled: boolean }> };
		expect(enabled.installed.find(plugin => plugin.id === "local-fixture")?.enabled).toBe(true);

		// A linked local plugin has nothing to re-resolve from a remote source.
		const upgrade = await post({ action: "plugin-upgrade", id: "local-fixture" });
		expect(upgrade.status).toBe(400);
		expect(await errorText(upgrade)).toContain("linked");

		const uninstall = await post({ action: "plugin-uninstall", id: "local-fixture" });
		expect(uninstall.status).toBe(200);
		const after = (await uninstall.json()) as { installed: Array<{ id: string }> };
		expect(after.installed.some(plugin => plugin.id === "local-fixture")).toBe(false);
	});

	test("keeps the legacy settings.extensions install/remove actions working", async () => {
		const install = await post({ action: "install", source: "/tmp/legacy-extension-package" });
		expect(install.status).toBe(200);
		const installed = (await install.json()) as {
			packages: Array<{ source: string; status: string }>;
		};
		expect(installed.packages.some(entry => entry.source === "/tmp/legacy-extension-package")).toBe(true);

		const remove = await post({ action: "remove", source: "/tmp/legacy-extension-package" });
		expect(remove.status).toBe(200);
		const removed = (await remove.json()) as { packages: Array<{ source: string }> };
		expect(removed.packages.some(entry => entry.source === "/tmp/legacy-extension-package")).toBe(false);
	});
});
