import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { type } from "@linxiraos/zeta-schema";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { parseArgs, validateGoalStartup } from "@linxiraos/zeta/cli/args";
import { scanPrepaintArgv } from "@linxiraos/zeta/cli/prepaint";
import { extractProfileFlags } from "@linxiraos/zeta/cli/profile-bootstrap";
import { CliUsageError } from "@linxiraos/zeta/cli/usage-error";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import { buildSessionOptions } from "@linxiraos/zeta/main";
import { type CustomTool, createAgentSession, type ExtensionFactory } from "@linxiraos/zeta/sdk";
import type { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import type { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { TempDir } from "@linxiraos/pi-utils";
import { createInMemoryAuthStorage } from "./helpers/agent-session-setup";

function fixtureTool(name: string): CustomTool {
	return {
		name,
		label: name,
		description: `Fixture tool ${name}.`,
		parameters: type({}),
		async execute() {
			return { content: [{ type: "text", text: name }] };
		},
	};
}

const extensionTool: ExtensionFactory = pi => {
	pi.registerTool({
		name: "ext_tool",
		label: "ext_tool",
		description: "Extension fixture tool.",
		parameters: type({}),
		async execute() {
			return { content: [{ type: "text", text: "ext_tool" }] };
		},
	});
};

describe("--safe-mode", () => {
	let tempDir: TempDir;
	let authStorage: AuthStorage;
	const sessions: AgentSession[] = [];

	beforeAll(async () => {
		tempDir = await TempDir.create("@cli-safe-mode-");
		authStorage = createInMemoryAuthStorage();
	});

	afterAll(async () => {
		await Promise.all(sessions.map(session => session.dispose()));
		authStorage.close();
		await tempDir.remove();
	});

	it("defaults to the four Pi-style tools and disables ambient startup features", async () => {
		const settings = Settings.isolated({
			"autolearn.enabled": true,
			"memory.backend": "mnemopi",
			"mnemopi.noEmbeddings": true,
			"mnemopi.llmMode": "none",
			"dev.autoqa": true,
		});
		const modelRegistry = new ModelRegistry(authStorage, tempDir.join("models.yml"));
		const sessionManager = SessionManager.inMemory(tempDir.path());
		const options = await buildSessionOptions(
			parseArgs(["--safe-mode"]),
			[],
			sessionManager,
			modelRegistry,
			settings,
		);

		expect(options.toolNames?.toSorted()).toEqual(["bash", "edit", "read", "write"]);
		expect(options.restrictToolNames).toBe(true);
		expect(options.disableExtensionDiscovery).toBe(true);
		expect(options.enableLsp).toBe(false);
		expect(options.skills).toEqual([]);
		expect(options.rules).toEqual([]);
		expect(options.noContextFiles).toBe(true);

		const { session } = await createAgentSession({
			...options,
			cwd: tempDir.path(),
			agentDir: tempDir.path(),
			authStorage,
			modelRegistry,
			sessionManager,
			settings,
			model: getBundledModel("openai", "gpt-4o-mini"),
			skipPythonPreflight: true,
			extensions: [extensionTool],
			customTools: [fixtureTool("sdk_tool")],
			mcpTools: [fixtureTool("mcp__fixture_ping")],
		});
		sessions.push(session);

		expect(session.getEnabledToolNames().toSorted()).toEqual(["bash", "edit", "read", "write"]);
		const prompt = session.systemPrompt.join("\n");
		expect(prompt).not.toContain("manage_skill");
		expect(prompt).not.toContain("long-term memory");
		expect(prompt).not.toContain("report_issue");
	});

	it("lets --tools replace the default four with another built-in list", async () => {
		const settings = Settings.isolated();
		const modelRegistry = new ModelRegistry(authStorage, tempDir.join("models.yml"));
		const options = await buildSessionOptions(
			parseArgs(["--safe-mode", "--tools", "read,bash"]),
			[],
			SessionManager.inMemory(),
			modelRegistry,
			settings,
		);

		expect(options.toolNames?.toSorted()).toEqual(["bash", "read"]);
		expect(options.restrictToolNames).toBe(true);
		expect(options.disableExtensionDiscovery).toBe(true);
	});

	it("rejects plugin/extension flags and goal mode", () => {
		expect(() => parseArgs(["--safe-mode", "-e", "./ext.ts"])).toThrow(CliUsageError);
		expect(() => parseArgs(["--safe-mode", "--hook", "./hook.ts"])).toThrow(CliUsageError);
		expect(() => parseArgs(["--safe-mode", "--trusted-extension", "/opt/ext.ts"])).toThrow(CliUsageError);
		expect(() => parseArgs(["--safe-mode", "--plugin-dir", "./plugins"])).toThrow(CliUsageError);
		expect(() => validateGoalStartup(parseArgs(["--goal", "x", "--safe-mode"]), true)).toThrow("--safe-mode");
	});

	it("stays a valueless launch flag for profile bootstrap and prepaint", () => {
		expect(extractProfileFlags(["--safe-mode", "--profile", "work"])).toEqual({
			argv: ["--safe-mode"],
			profile: "work",
			aliasName: undefined,
		});
		expect(scanPrepaintArgv(["--safe-mode"]).safe).toBe(true);
	});
});
