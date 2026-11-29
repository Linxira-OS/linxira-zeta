import { afterEach, describe, expect, test } from "bun:test";
import * as os from "node:os";
import * as path from "node:path";
import { getConfigDirs } from "@linxiraos/zeta/config";
import { resolveClaudePaths } from "@linxiraos/zeta/config/claude-paths";
import { __resetDirsFromEnvForTests } from "@linxiraos/pi-utils";
import { restoreEnvValue } from "../helpers/settings-test-state";

describe("ZETA_CONFIG_DIR", () => {
	const original = new Map<string, string | undefined>(
		["ZETA_CONFIG_DIR", "ZETA_CODING_AGENT_DIR", "ZETA_PROFILE", "PI_PROFILE"].map(key => [key, process.env[key]]),
	);
	afterEach(() => {
		for (const [key, value] of original) restoreEnvValue(key, value);
		__resetDirsFromEnvForTests();
	});

	/** Applies directory env the way process startup does: set env, then rebuild the resolver. */
	function startWith(env: { ZETA_CONFIG_DIR?: string; ZETA_CODING_AGENT_DIR?: string }): void {
		restoreEnvValue("ZETA_CONFIG_DIR", env.ZETA_CONFIG_DIR);
		restoreEnvValue("ZETA_CODING_AGENT_DIR", env.ZETA_CODING_AGENT_DIR);
		restoreEnvValue("ZETA_PROFILE", undefined);
		restoreEnvValue("PI_PROFILE", undefined);
		__resetDirsFromEnvForTests();
	}

	test("getConfigDirs respects ZETA_CONFIG_DIR for user base", () => {
		startWith({ ZETA_CONFIG_DIR: ".config/omp" });
		const result = getConfigDirs("commands", { project: false });
		const expected = path.resolve(path.join(os.homedir(), ".config/omp", "agent", "commands"));
		expect(result[0]).toEqual({ path: expected, level: "user" });
	});

	// #18684: `zetacode agents unpack` writes to $ZETA_CODING_AGENT_DIR/agents; user agent
	// discovery and the agents hub must read and save under the same dir.
	test("getConfigDirs places the native user base at ZETA_CODING_AGENT_DIR", () => {
		const agentDir = path.resolve(os.tmpdir(), "omp-custom-agent-dir");
		startWith({ ZETA_CODING_AGENT_DIR: agentDir });
		const result = getConfigDirs("agents", { project: false });
		expect(result[0]).toEqual({ path: path.join(agentDir, "agents"), level: "user" });
	});
});

describe("CLAUDE_CONFIG_DIR", () => {
	const original = process.env.CLAUDE_CONFIG_DIR;
	afterEach(() => {
		if (original === undefined) {
			delete process.env.CLAUDE_CONFIG_DIR;
		} else {
			process.env.CLAUDE_CONFIG_DIR = original;
		}
	});

	test("relocates the Claude config dir and .claude.json together", () => {
		process.env.CLAUDE_CONFIG_DIR = "./fixtures/claude-home";
		const expectedRoot = path.resolve("./fixtures/claude-home");

		expect(resolveClaudePaths("/home/tester")).toEqual({
			configDir: expectedRoot,
			configFile: path.join(expectedRoot, ".claude.json"),
		});
	});

	test("keeps the legacy split paths when the override is unset", () => {
		delete process.env.CLAUDE_CONFIG_DIR;
		expect(resolveClaudePaths("/home/tester")).toEqual({
			configDir: path.join("/home/tester", ".claude"),
			configFile: path.join("/home/tester", ".claude.json"),
		});
	});
});
