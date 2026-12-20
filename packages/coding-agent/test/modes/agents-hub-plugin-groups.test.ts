import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, removeWithRetries, setAgentDir } from "@linxiraos/pi-utils";
import { enableProvider } from "@linxiraos/zeta/capability";
import { clearCache as clearFsCache } from "@linxiraos/zeta/capability/fs";
import type { EffectiveExtensionRoots } from "@linxiraos/zeta/capability/types";
import { Settings } from "@linxiraos/zeta/config/settings";
import { clearAgentPluginRootCache } from "@linxiraos/zeta/discovery/agent-plugin-format";
import { clearClaudePluginRootsCache, injectPluginDirRoots } from "@linxiraos/zeta/discovery/helpers";
import { clearZetaExtensionCliRoots } from "@linxiraos/zeta/discovery/zeta-extension-roots";
import { createAgentsHubDeps } from "@linxiraos/zeta/modes/agents-hub-deps";
import { discoverAgents } from "@linxiraos/zeta/task/discovery";

const EMPTY_ROOTS: EffectiveExtensionRoots = {
	explicit: [],
	mode: "merge",
	configured: [],
	configuredLevel: "user",
};

describe("plugin agent group editing", () => {
	let tempRoot: string;
	let tempHome: string;
	let cwd: string;
	const originalAgentDir = process.env.ZETA_CODING_AGENT_DIR;

	beforeEach(async () => {
		tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-plugin-agent-groups-"));
		tempHome = path.join(tempRoot, "home");
		cwd = path.join(tempRoot, "project");
		await fs.mkdir(cwd, { recursive: true });
		await fs.mkdir(tempHome, { recursive: true });
		setAgentDir(path.join(tempRoot, "agent"));
		enableProvider("zeta-plugins");
		enableProvider("claude-plugins");
		clearZetaExtensionCliRoots();
		clearClaudePluginRootsCache();
		clearAgentPluginRootCache();
		clearFsCache();
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		clearZetaExtensionCliRoots();
		await injectPluginDirRoots(tempHome, []);
		clearClaudePluginRootsCache();
		clearAgentPluginRootCache();
		clearFsCache();
		if (originalAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
		else process.env.ZETA_CODING_AGENT_DIR = originalAgentDir;
		__resetDirsFromEnvForTests();
		await removeWithRetries(tempRoot);
	});

	test("writes a project override instead of editing an extension-package agent", async () => {
		const extensionRoot = path.join(tempRoot, "extension");
		const agentsDir = path.join(extensionRoot, "agents");
		await fs.mkdir(agentsDir, { recursive: true });
		const pluginAgentFile = path.join(agentsDir, "loom-verify-spec.md");
		const original = [
			"---",
			"name: loom-verify-spec",
			"display-name: 校验员",
			"description: Plugin-shipped verification agent.",
			"groups: ordinary:default",
			"read-summarize: false",
			"blocking: true",
			"structured: true",
			"prewalk: '@smol'",
			"advisor: openai/gpt-5",
			"autoloadSkills: [team-review-rubric]",
			"requires-host-grants: external.send",
			"output:",
			"  properties:",
			"    verdict:",
			"      type: string",
			"---",
			"",
			"Objective: verify the spec.",
			"",
		].join("\n");
		await fs.writeFile(pluginAgentFile, original);
		const roots: EffectiveExtensionRoots = { ...EMPTY_ROOTS, explicit: [extensionRoot] };

		const discovered = await discoverAgents(cwd, tempHome, roots);
		expect(discovered.agents.find(agent => agent.name === "loom-verify-spec")?.plugin).toBe(true);

		const deps = createAgentsHubDeps(cwd, Settings.isolated(), {} as never, () => roots);
		await deps.setAgentGroups!("loom-verify-spec", ["team:enhanced"]);

		expect(await fs.readFile(pluginAgentFile, "utf8")).toBe(original);
		const overridePath = path.join(cwd, ".zeta", "agents", "loom-verify-spec.md");
		const override = await fs.readFile(overridePath, "utf8");
		expect(override).toContain("name: loom-verify-spec");
		expect(override).toContain("team:enhanced");
		expect(override).toContain("read-summarize: false");
		expect(override).toContain("blocking: true");
		expect(override).toContain("structured: true");
		expect(override).toContain("prewalk:");
		expect(override).toContain("advisor:");
		expect(override).toContain("autoloadSkills:");
		expect(override).toContain("requires-host-grants:");
		expect(override).toContain("Objective: verify the spec.");
	});

	test("writes a project override instead of editing a --plugin-dir agent", async () => {
		const pluginDir = path.join(tempRoot, "my-plugin");
		const agentsDir = path.join(pluginDir, "agents");
		await fs.mkdir(agentsDir, { recursive: true });
		const pluginAgentFile = path.join(agentsDir, "plugin-dir-agent.md");
		const original = [
			"---",
			"name: plugin-dir-agent",
			"description: Agent shipped in a plugin directory.",
			"groups: ordinary:default",
			"read-summarize: false",
			"blocking: true",
			"---",
			"",
			"Objective: plugin-dir work.",
			"",
		].join("\n");
		await fs.writeFile(pluginAgentFile, original);
		await injectPluginDirRoots(tempHome, [pluginDir], cwd);
		vi.spyOn(os, "homedir").mockReturnValue(tempHome);

		const discovered = await discoverAgents(cwd, tempHome, EMPTY_ROOTS);
		expect(discovered.agents.find(agent => agent.name === "plugin-dir-agent")?.plugin).toBe(true);

		const deps = createAgentsHubDeps(cwd, Settings.isolated(), {} as never, () => EMPTY_ROOTS);
		await deps.setAgentGroups!("plugin-dir-agent", ["vibe:enhanced"]);

		expect(await fs.readFile(pluginAgentFile, "utf8")).toBe(original);
		const override = await fs.readFile(path.join(cwd, ".zeta", "agents", "plugin-dir-agent.md"), "utf8");
		expect(override).toContain("name: plugin-dir-agent");
		expect(override).toContain("vibe:enhanced");
		expect(override).toContain("read-summarize: false");
		expect(override).toContain("blocking: true");
	});
});
