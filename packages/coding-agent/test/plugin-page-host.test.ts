/**
 * Plugin page host: `/api/plugin-pages` inventory plus both asset URLs
 * (`/api/plugin-assets/...` and the documented `/plugins/view/...`) must serve
 * the same allowlisted package file with containment.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, setAgentDir } from "@linxiraos/pi-utils";
import { listPluginPages } from "../src/server/web-gateway/assets";
import { webGatewayFetch } from "../src/server/web-gateway";
import { classifyRequest } from "../src/server/zeta-server";

const ENV_KEYS = ["HOME", "USERPROFILE", "ZETA_CONFIG_DIR", "ZETA_CODING_AGENT_DIR", "ZETA_TRASH_DIR"] as const;
const previous = new Map<string, string | undefined>();
let root = "";
let agentDir = "";
let projectDir = "";

beforeAll(() => {
	for (const key of ENV_KEYS) previous.set(key, process.env[key]);
	root = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-plugin-page-host-"));
	const home = path.join(root, "home");
	agentDir = path.join(root, "agent");
	projectDir = path.join(root, "project");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(projectDir, { recursive: true });
	process.env.HOME = home;
	process.env.USERPROFILE = home;
	delete process.env.ZETA_CONFIG_DIR;
	process.env.ZETA_CODING_AGENT_DIR = agentDir;
	process.env.ZETA_TRASH_DIR = path.join(root, "trash");
	setAgentDir(agentDir);
	__resetDirsFromEnvForTests();

	const pluginDir = path.join(agentDir, "plugins", "page-fixture");
	fs.mkdirSync(path.join(pluginDir, "pages"), { recursive: true });
	fs.mkdirSync(path.join(pluginDir, "data"), { recursive: true });
	fs.writeFileSync(
		path.join(pluginDir, "plugin.json"),
		JSON.stringify({
			id: "page-fixture",
			name: "Page Fixture",
			ui: {
				panels: [{ id: "guide", title: "Guide", kind: "html", entry: "pages/index.html" }],
			},
		}),
	);
	fs.writeFileSync(path.join(pluginDir, "package.json"), JSON.stringify({ name: "page-fixture", version: "1.0.0" }));
	fs.writeFileSync(
		path.join(pluginDir, "pages", "index.html"),
		"<!doctype html><html><body>fixture page</body></html>",
	);
	fs.writeFileSync(path.join(pluginDir, "pages", "sibling.css"), "body{color:red}");
	fs.writeFileSync(path.join(pluginDir, "data", "tasks.json"), JSON.stringify({ tasks: [] }));
	fs.writeFileSync(path.join(pluginDir, "secret.txt"), "not served");
});

beforeEach(() => {
	// Ensure the gateway uses the isolated agent directory for every request.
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
	fs.rmSync(root, { recursive: true, force: true });
});

function gatewayRequest(pathname: string, init?: RequestInit): Promise<Response> {
	return webGatewayFetch(new Request(`http://127.0.0.1${pathname}`, init), "127.0.0.1");
}

describe("plugin page host", () => {
	test("inventory and both asset URLs serve the declared page and sibling assets", async () => {
		const pages = await listPluginPages(projectDir);
		expect(pages).toEqual([
			{
				id: "page-fixture",
				name: "Page Fixture",
				pages: [
					{
						id: "guide",
						title: "Guide",
						entry: "pages/index.html",
						url: expect.stringContaining("/api/plugin-assets/page-fixture/pages/index.html"),
					},
				],
			},
		]);

		const view = await gatewayRequest("/plugins/view/page-fixture/pages/index.html");
		expect(view.status).toBe(200);
		expect(view.headers.get("content-type")).toContain("text/html");
		expect(await view.text()).toContain("fixture page");

		const asset = await gatewayRequest("/api/plugin-assets/page-fixture/pages/index.html?cwd=unused");
		expect(asset.status).toBe(200);
		expect(await asset.text()).toContain("fixture page");

		const sibling = await gatewayRequest("/plugins/view/page-fixture/pages/sibling.css");
		expect(sibling.status).toBe(200);
		expect(await sibling.text()).toContain("color:red");

		const data = await gatewayRequest("/api/plugin-assets/page-fixture/data/tasks.json");
		expect(data.status).toBe(200);
		expect(await data.json()).toEqual({ tasks: [] });
	});

	test("both routes reject escapes, disallowed extensions, missing plugins, and non-GET methods", async () => {
		expect((await gatewayRequest("/plugins/view/page-fixture/secret.txt")).status).toBe(404);
		expect((await gatewayRequest("/api/plugin-assets/page-fixture/secret.txt")).status).toBe(404);
		expect((await gatewayRequest("/plugins/view/page-fixture/..%2Fsecret.txt")).status).toBeLessThan(500);
		expect((await gatewayRequest("/plugins/view/page-fixture/../secret.txt")).status).toBe(404);
		expect((await gatewayRequest("/api/plugin-assets/missing/pages/index.html")).status).toBe(404);
		expect((await gatewayRequest("/plugins/view/missing/pages/index.html")).status).toBe(404);
		expect((await gatewayRequest("/plugins/view/page-fixture/pages/index.html", { method: "POST" })).status).toBe(
			405,
		);
		expect(
			(await gatewayRequest("/api/plugin-assets/page-fixture/pages/index.html", { method: "POST" })).status,
		).toBe(405);
	});

	test("main serve routing sends /plugins/view to the gateway", () => {
		expect(
			classifyRequest(new Request("http://127.0.0.1/plugins/view/page-fixture/pages/index.html"), true, true),
		).toEqual({
			type: "gateway",
		});
		expect(
			classifyRequest(new Request("http://127.0.0.1/plugins/view/page-fixture/pages/index.html"), false, true),
		).toEqual({
			type: "unavailable",
		});
	});
});
