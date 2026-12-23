/**
 * `zetacode plugins panel <plugin> <panel>`: resolves the plugin root, honors
 * the workbench gate / PI_FORCE_PLUGIN_PANELS, and renders JSON details from
 * the plugin's data tool.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test, vi } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, setAgentDir } from "@linxiraos/pi-utils";
import { runPluginCommand } from "../src/cli/plugin-cli";

const ENV_KEYS = [
	"HOME",
	"USERPROFILE",
	"ZETA_CONFIG_DIR",
	"ZETA_CODING_AGENT_DIR",
	"PI_FORCE_PLUGIN_PANELS",
	"ZETA_WORKBENCH",
	"TERM_PROGRAM",
] as const;
const previous = new Map<string, string | undefined>();
let root = "";
let output: string[];
let errors: string[];

beforeAll(() => {
	for (const key of ENV_KEYS) previous.set(key, process.env[key]);
	root = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-plugin-panel-cli-"));
	const home = path.join(root, "home");
	const agentDir = path.join(root, "agent");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(path.join(agentDir, "plugins"), { recursive: true });
	process.env.HOME = home;
	process.env.USERPROFILE = home;
	delete process.env.ZETA_CONFIG_DIR;
	process.env.ZETA_CODING_AGENT_DIR = agentDir;
	const fixture = path.resolve(import.meta.dir, "../../../plugins/examples/example-panel");
	fs.cpSync(fixture, path.join(agentDir, "plugins", "example-panel"), { recursive: true });
	setAgentDir(agentDir);
	__resetDirsFromEnvForTests();
});

beforeEach(() => {
	output = [];
	errors = [];
	spyOn(console, "log").mockImplementation((...args: unknown[]) => {
		output.push(args.map(String).join(" "));
	});
	spyOn(console, "error").mockImplementation((...args: unknown[]) => {
		errors.push(args.map(String).join(" "));
	});
	delete process.env.PI_FORCE_PLUGIN_PANELS;
	delete process.env.ZETA_WORKBENCH;
	delete process.env.TERM_PROGRAM;
});

afterEach(() => {
	vi.restoreAllMocks();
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
		// A loaded plugin module can hold a file handle briefly on Windows.
	}
});

describe("plugins panel CLI", () => {
	test("refuses outside the workbench gate with the force-switch hint", async () => {
		const exit = spyOn(process, "exit").mockImplementation(() => {
			throw new Error("process.exit");
		});
		await expect(
			runPluginCommand({ action: "panel", args: ["example-panel", "tasks"], flags: { json: true } }),
		).rejects.toThrow("process.exit");
		expect(exit).toHaveBeenCalledWith(1);
		expect(errors.join("\n")).toContain("PI_FORCE_PLUGIN_PANELS");
	});

	test("PI_FORCE_PLUGIN_PANELS exposes fixture rows/details as JSON", async () => {
		process.env.PI_FORCE_PLUGIN_PANELS = "1";
		await runPluginCommand({
			action: "panel",
			args: ["example-panel", "tasks"],
			flags: { json: true },
		});
		const result = JSON.parse(output.join("\n")) as {
			plugin: string;
			panel: string;
			kind: string;
			data: { rows: Array<Record<string, unknown>> };
		};
		expect(result).toMatchObject({ plugin: "example-panel", panel: "tasks", kind: "list" });
		expect(Array.isArray(result.data.rows)).toBe(true);
		expect(result.data.rows.length).toBeGreaterThan(0);
		expect(result.data.rows[0]).toHaveProperty("id");
		expect(result.data.rows[0]).toHaveProperty("state");
	});

	test("ZETA_WORKBENCH=1 is enough and html panels return their entry", async () => {
		process.env.ZETA_WORKBENCH = "1";
		await runPluginCommand({
			action: "panel",
			args: ["example-panel", "guide"],
			flags: { json: true },
		});
		const result = JSON.parse(output.join("\n")) as {
			panel: string;
			kind: string;
			data: { entry: string };
		};
		expect(result).toMatchObject({ panel: "guide", kind: "html", data: { entry: "pages/index.html" } });
	});
});
