/**
 * User-facing CLI lifecycle for agent-authored dev plugins:
 * scaffold (agent side) -> promote/export -> dev list/discard/cleanup.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test, vi } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, removeWithRetries, setAgentDir } from "@linxiraos/pi-utils";
import { runPluginCommand } from "../src/cli/plugin-cli";
import { scaffoldDevPlugin } from "../src/extensibility/plugins/dev/manifest";
import Plugin from "../src/commands/plugin";
import type { CliConfig } from "@linxiraos/pi-utils/cli";

const CLI_CONFIG: CliConfig = { bin: "zetacode", version: "0.0.0-test", commands: new Map() };

let root = "";
let agentDir = "";
let previousAgentDir: string | undefined;
let output: string[];
let errors: string[];

beforeEach(() => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-plugin-dev-cli-"));
	agentDir = path.join(root, "agent");
	fs.mkdirSync(agentDir, { recursive: true });
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	process.env.ZETA_CODING_AGENT_DIR = agentDir;
	setAgentDir(agentDir);
	__resetDirsFromEnvForTests();
	output = [];
	errors = [];
	spyOn(console, "log").mockImplementation((...args: unknown[]) => {
		output.push(args.map(String).join(" "));
	});
	spyOn(console, "error").mockImplementation((...args: unknown[]) => {
		errors.push(args.map(String).join(" "));
	});
});

afterEach(async () => {
	vi.restoreAllMocks();
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	__resetDirsFromEnvForTests();
	await removeWithRetries(root);
});

function logged(): string {
	return output.join("\n");
}

function errored(): string {
	return errors.join("\n");
}

describe("plugin dev CLI actions", () => {
	test("Plugin command parses promote/dev/panel flags and targets", async () => {
		const command = new Plugin(["promote", "my-plugin", "--session", "s1", "--force"], CLI_CONFIG);
		const parsed = await command.parse(Plugin);
		expect(parsed.args.action).toBe("promote");
		expect(parsed.args.targets).toEqual(["my-plugin"]);
		expect(parsed.flags.session).toBe("s1");
		expect(parsed.flags.force).toBe(true);
	});

	test("promote copies to the dropped-in plugins root and refuses overwrite without --force", async () => {
		scaffoldDevPlugin(agentDir, "session-1", "my-plugin", { description: "dev" });

		await runPluginCommand({
			action: "promote",
			args: ["my-plugin"],
			flags: { session: "session-1", json: true },
		});
		const promoted = path.join(agentDir, "plugins", "my-plugin");
		expect(fs.existsSync(path.join(promoted, "package.json"))).toBe(true);
		expect(fs.existsSync(path.join(promoted, "plugin.json"))).toBe(true);
		expect(fs.existsSync(path.join(promoted, "index.ts"))).toBe(true);
		expect(JSON.parse(logged())).toMatchObject({
			promoted: "my-plugin",
			session: "session-1",
			restartRequired: true,
		});

		output.length = 0;
		const exit = spyOn(process, "exit").mockImplementation(() => {
			throw new Error("process.exit");
		});
		await expect(
			runPluginCommand({ action: "promote", args: ["my-plugin"], flags: { session: "session-1" } }),
		).rejects.toThrow("process.exit");
		expect(exit).toHaveBeenCalledWith(1);
		expect(errored()).toContain("--force");

		errors.length = 0;
		await runPluginCommand({
			action: "promote",
			args: ["my-plugin"],
			flags: { session: "session-1", force: true },
		});
		expect(errored()).not.toContain("Failed to promote");
	});

	test("export copies the validated tree and honors --force for an existing destination", async () => {
		scaffoldDevPlugin(agentDir, "session-1", "exported");
		const destination = path.join(root, "out", "exported");

		await runPluginCommand({
			action: "export",
			args: ["exported", destination],
			flags: { session: "session-1" },
		});
		expect(fs.existsSync(path.join(destination, "package.json"))).toBe(true);
		expect(logged()).toContain("Exported exported");

		const stale = path.join(destination, "stale.txt");
		fs.writeFileSync(stale, "stale");
		const exit = spyOn(process, "exit").mockImplementation(() => {
			throw new Error("process.exit");
		});
		await expect(
			runPluginCommand({ action: "export", args: ["exported", destination], flags: { session: "session-1" } }),
		).rejects.toThrow("process.exit");
		expect(exit).toHaveBeenCalledWith(1);
		expect(errored()).toContain("--force");

		errors.length = 0;
		await runPluginCommand({
			action: "export",
			args: ["exported", destination],
			flags: { session: "session-1", force: true },
		});
		expect(fs.existsSync(path.join(destination, "package.json"))).toBe(true);
		expect(fs.existsSync(stale)).toBe(false);
	});

	test("dev list, discard, and cleanup operate on the isolated dev root", async () => {
		scaffoldDevPlugin(agentDir, "session-1", "alpha");
		scaffoldDevPlugin(agentDir, "old-session", "beta");
		const oldDir = path.join(agentDir, "plugins-dev", "old-session");
		const aged = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
		fs.utimesSync(oldDir, aged, aged);

		await runPluginCommand({ action: "dev", args: ["list"], flags: { json: true } });
		const listed = JSON.parse(logged()) as { devPlugins: Array<{ session: string; name: string }> };
		expect(listed.devPlugins.map(row => `${row.session}/${row.name}`).sort()).toEqual([
			"old-session/beta",
			"session-1/alpha",
		]);

		output.length = 0;
		await runPluginCommand({ action: "dev", args: ["cleanup"], flags: { json: true } });
		expect(JSON.parse(logged())).toEqual({ removed: ["old-session"] });
		expect(fs.existsSync(oldDir)).toBe(false);
		expect(fs.existsSync(path.join(agentDir, "plugins-dev", "session-1", "alpha"))).toBe(true);

		output.length = 0;
		await runPluginCommand({ action: "dev", args: ["discard", "alpha"], flags: { json: true } });
		expect(JSON.parse(logged())).toEqual({ discarded: "alpha", session: "session-1" });
		expect(fs.existsSync(path.join(agentDir, "plugins-dev", "session-1", "alpha"))).toBe(false);
	});

	test("unique session lookup works without --session and ambiguous lookup asks for it", async () => {
		scaffoldDevPlugin(agentDir, "session-1", "unique");
		await runPluginCommand({ action: "promote", args: ["unique"], flags: {} });
		expect(fs.existsSync(path.join(agentDir, "plugins", "unique", "package.json"))).toBe(true);

		scaffoldDevPlugin(agentDir, "session-1", "dup");
		scaffoldDevPlugin(agentDir, "session-2", "dup");
		const exit = spyOn(process, "exit").mockImplementation(() => {
			throw new Error("process.exit");
		});
		await expect(runPluginCommand({ action: "promote", args: ["dup"], flags: {} })).rejects.toThrow("process.exit");
		expect(exit).toHaveBeenCalledWith(1);
		expect(errored()).toContain("--session");
	});
});
