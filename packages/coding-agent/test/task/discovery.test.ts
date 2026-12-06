import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { disableProvider, enableProvider } from "@linxiraos/zeta/capability";
import { clearCache as clearFsCache } from "@linxiraos/zeta/capability/fs";
import { clearAgentPluginRootCache } from "@linxiraos/zeta/discovery/agent-plugin-format";
import { clearClaudePluginRootsCache, injectPluginDirRoots } from "@linxiraos/zeta/discovery/helpers";
import {
	clearZetaExtensionCliRoots,
	injectZetaExtensionCliRoots,
} from "@linxiraos/zeta/discovery/zeta-extension-roots";
import * as agentParser from "@linxiraos/zeta/task/agents";
import { discoverAgents } from "@linxiraos/zeta/task/discovery";
import { createAgentFileCache } from "@linxiraos/zeta/task/discovery-cache";
import { removeWithRetries } from "@linxiraos/pi-utils";

const ZETA_AGENT_MD = [
	"---",
	"name: zeta-test-agent",
	"description: Zeta-native test agent.",
	"---",
	"You are an Zeta task agent.",
].join("\n");

const ZETA_PLUGIN_AGENT_MD = [
	"---",
	"name: loom-verify-spec",
	"description: Plugin-shipped verification agent.",
	"---",
	"You verify the loom spec.",
].join("\n");

const CLAUDE_AGENT_MD = [
	"---",
	"name: cc-test-agent",
	"description: Test Claude Code agent.",
	"tools: Read, Grep, Glob, Bash",
	"model: sonnet",
	"color: purple",
	"---",
	"You are a Claude Code custom subagent.",
].join("\n");

async function writeZetaPluginAgent(home: string): Promise<void> {
	const userPluginsRoot = path.join(home, ".zeta", "plugins");
	const pluginRoot = path.join(userPluginsRoot, "node_modules", "loom");
	await fs.mkdir(path.join(pluginRoot, "agents"), { recursive: true });
	await fs.writeFile(
		path.join(pluginRoot, "package.json"),
		JSON.stringify({ name: "loom", version: "1.0.0", zeta: { version: "1.0.0" } }),
	);
	await fs.writeFile(
		path.join(userPluginsRoot, "package.json"),
		JSON.stringify({
			name: "zeta-plugins-root",
			version: "0.0.0",
			dependencies: { loom: "1.0.0" },
		}),
	);
	await fs.writeFile(path.join(pluginRoot, "agents", "loom-verify-spec.md"), ZETA_PLUGIN_AGENT_MD);
}

function agentMd(name: string, model: string, tools?: string): string {
	const lines = ["---", `name: ${name}`, `description: ${name} probe.`, `model: ${model}`];
	if (tools) lines.push(`tools: ${tools}`);
	lines.push("---", `body ${name}`);
	return lines.join("\n");
}

// Register an zeta-installed marketplace plugin via the Zeta plugin registry
// (`~/.zeta/plugins/installed_plugins.json`), the path listClaudePluginRoots
// reads as origin "zeta" — distinct from the node_modules path above. `manifest`
// controls the declared plugin dialect: `.zeta-plugin/plugin.json` (Zeta-native),
// `.claude-plugin/plugin.json` (Claude Code), `both` (Zeta wins by precedence),
// or `none` (bare directory).
async function writeZetaMarketplacePlugin(
	home: string,
	options: {
		agentName: string;
		model: string;
		manifest: "zeta" | "claude" | "both" | "none";
		tools?: string;
	},
): Promise<void> {
	const pluginRoot = path.join(home, "marketplace-cache", options.agentName);
	await fs.mkdir(path.join(pluginRoot, "agents"), { recursive: true });
	await fs.writeFile(
		path.join(pluginRoot, "agents", `${options.agentName}.md`),
		agentMd(options.agentName, options.model, options.tools),
	);

	const wantsZeta = options.manifest === "zeta" || options.manifest === "both";
	const wantsClaude = options.manifest === "claude" || options.manifest === "both";
	if (wantsZeta) {
		await fs.mkdir(path.join(pluginRoot, ".zeta-plugin"), { recursive: true });
		await fs.writeFile(
			path.join(pluginRoot, ".zeta-plugin", "plugin.json"),
			JSON.stringify({ name: options.agentName }),
		);
	}
	if (wantsClaude) {
		await fs.mkdir(path.join(pluginRoot, ".claude-plugin"), { recursive: true });
		await fs.writeFile(
			path.join(pluginRoot, ".claude-plugin", "plugin.json"),
			JSON.stringify({ name: options.agentName }),
		);
	}

	const registryDir = path.join(home, ".zeta", "plugins");
	await fs.mkdir(registryDir, { recursive: true });
	await fs.writeFile(
		path.join(registryDir, "installed_plugins.json"),
		JSON.stringify({
			version: 1,
			plugins: {
				[`${options.agentName}@my-marketplace`]: [
					{ installPath: pluginRoot, version: "1.0.0", scope: "user", enabled: true },
				],
			},
		}),
	);
}

describe("discoverAgents", () => {
	let tempHome: string;
	let projectDir: string;

	beforeEach(async () => {
		tempHome = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-task-agent-discovery-"));
		projectDir = path.join(tempHome, "project");
		await fs.mkdir(projectDir, { recursive: true });
	});

	afterEach(async () => {
		enableProvider("zeta-plugins");
		clearZetaExtensionCliRoots();
		await injectPluginDirRoots(tempHome, []);
		clearClaudePluginRootsCache();
		clearAgentPluginRootCache();
		clearFsCache();
		await removeWithRetries(tempHome);
	});

	test("loads Zeta agents but skips Claude Code custom agents", async () => {
		await fs.mkdir(path.join(projectDir, ".zeta", "agents"), { recursive: true });
		await fs.writeFile(path.join(projectDir, ".zeta", "agents", "zeta-test-agent.md"), ZETA_AGENT_MD);

		await fs.mkdir(path.join(tempHome, ".claude", "agents"), { recursive: true });
		await fs.writeFile(path.join(tempHome, ".claude", "agents", "user-cc-test-agent.md"), CLAUDE_AGENT_MD);
		await fs.mkdir(path.join(projectDir, ".claude", "agents"), { recursive: true });
		await fs.writeFile(path.join(projectDir, ".claude", "agents", "project-cc-test-agent.md"), CLAUDE_AGENT_MD);

		const { agents, projectAgentsDir } = await discoverAgents(projectDir, tempHome);
		const names = agents.map(agent => agent.name);

		expect(names).toContain("zeta-test-agent");
		expect(names).not.toContain("cc-test-agent");
		expect(projectAgentsDir).toBe(path.join(projectDir, ".zeta", "agents"));
	});

	test("reuses a persisted parse, but reparses a same-size edit with a restored mtime", async () => {
		const file = path.join(projectDir, "probe.md");
		const snapshot = path.join(tempHome, "cache", "agents.bin");
		const mtime = new Date("2024-01-01T00:00:00Z");
		await fs.writeFile(file, ZETA_AGENT_MD);
		await fs.utimes(file, mtime, mtime);

		const cold = createAgentFileCache(snapshot);
		const original = await cold.load(file, "project");
		await cold.save();

		const parse = spyOn(agentParser, "parseAgent");
		try {
			const warm = createAgentFileCache(snapshot);
			expect(await warm.load(file, "project")).toEqual(original);
			expect(parse).not.toHaveBeenCalled();

			// Mirror an editor that writes a temp file and renames it over the
			// original. The inode/ctime change must invalidate the cache even though
			// the content has the same size and the mtime is restored.
			const replacement = `${file}.edit`;
			await fs.writeFile(replacement, ZETA_AGENT_MD.replace("You are", "You use"));
			await fs.utimes(replacement, mtime, mtime);
			await fs.rename(replacement, file);
			const edited = createAgentFileCache(snapshot);
			expect((await edited.load(file, "project"))?.systemPrompt).toBe("You use an Zeta task agent.");
			expect(parse).toHaveBeenCalledTimes(1);

			await fs.writeFile(snapshot, "not a cache");
			const corrupt = createAgentFileCache(snapshot);
			expect((await corrupt.load(file, "project"))?.systemPrompt).toBe("You use an Zeta task agent.");
			expect(parse).toHaveBeenCalledTimes(2);
		} finally {
			parse.mockRestore();
		}
	});

	test("rescans additions and removals and promotes the next definition of the same name", async () => {
		const dir = path.join(projectDir, ".zeta", "agents");
		const first = path.join(dir, "01-primary.md");
		await fs.mkdir(dir, { recursive: true });
		await fs.writeFile(first, ZETA_AGENT_MD);
		await fs.writeFile(path.join(dir, "02-fallback.md"), ZETA_AGENT_MD.replace("You are", "You were"));

		const before = await discoverAgents(projectDir, tempHome);
		expect(before.agents.find(agent => agent.name === "zeta-test-agent")?.filePath).toBe(first);

		await fs.unlink(first);
		await fs.writeFile(path.join(dir, "03-new.md"), ZETA_AGENT_MD.replace("zeta-test-agent", "zeta-new-agent"));
		const after = await discoverAgents(projectDir, tempHome);
		expect(after.agents.find(agent => agent.name === "zeta-test-agent")?.systemPrompt).toBe(
			"You were an Zeta task agent.",
		);
		expect(after.agents.some(agent => agent.name === "zeta-new-agent")).toBe(true);
	});

	test("loads agents from Zeta npm plugins under <home>/.zeta/plugins/node_modules", async () => {
		await writeZetaPluginAgent(tempHome);

		const { agents } = await discoverAgents(projectDir, tempHome);
		const names = agents.map(agent => agent.name);

		expect(names).toContain("loom-verify-spec");
	});

	test("excludes Zeta npm plugin agents when zeta-plugins is disabled", async () => {
		await writeZetaPluginAgent(tempHome);
		disableProvider("zeta-plugins");

		const { agents } = await discoverAgents(projectDir, tempHome);
		const names = agents.map(agent => agent.name);

		expect(names).not.toContain("loom-verify-spec");
	});

	test("CLI extension agents win over project `extensions:` settings on dedup", async () => {
		// listZetaExtensionRoots returns roots in source-precedence order
		// (CLI > project settings > user settings > installed plugins). Agents
		// must honor that order so the `task` surface dedups identically to
		// the skills/hooks/tools surface in discovery/zeta-plugins.ts.
		const cliExt = path.join(tempHome, "cli-ext");
		const projectExt = path.join(tempHome, "project-ext");
		await fs.mkdir(path.join(cliExt, "agents"), { recursive: true });
		await fs.mkdir(path.join(projectExt, "agents"), { recursive: true });
		await fs.writeFile(
			path.join(cliExt, "agents", "collide.md"),
			["---", "name: collide", "description: from-cli", "---", "cli body"].join("\n"),
		);
		await fs.writeFile(
			path.join(projectExt, "agents", "collide.md"),
			["---", "name: collide", "description: from-project-settings", "---", "project body"].join("\n"),
		);

		await fs.mkdir(path.join(projectDir, ".zeta"), { recursive: true });
		await fs.writeFile(path.join(projectDir, ".zeta", "settings.json"), JSON.stringify({ extensions: [projectExt] }));
		injectZetaExtensionCliRoots([cliExt], tempHome, projectDir);

		const { agents } = await discoverAgents(projectDir, tempHome);
		const collide = agents.find(agent => agent.name === "collide");

		expect(collide).toBeDefined();
		expect(collide?.description).toBe("from-cli");
		expect(collide?.filePath).toBe(path.join(cliExt, "agents", "collide.md"));
	});

	test("explicit-only CLI roots expose only explicitly named package agents", async () => {
		const staleExt = path.join(tempHome, "stale-ext");
		const explicitExt = path.join(tempHome, "explicit-ext");
		const settingsExt = path.join(tempHome, "settings-ext");
		for (const [root, name] of [
			[staleExt, "stale-agent"],
			[explicitExt, "explicit-agent"],
			[settingsExt, "settings-agent"],
		] as const) {
			await fs.mkdir(path.join(root, "agents"), { recursive: true });
			await fs.writeFile(
				path.join(root, "agents", `${name}.md`),
				["---", `name: ${name}`, `description: ${name}`, "---", `${name} body`].join("\n"),
			);
		}
		await fs.mkdir(path.join(projectDir, ".zeta"), { recursive: true });
		await fs.writeFile(
			path.join(projectDir, ".zeta", "settings.json"),
			JSON.stringify({ extensions: [settingsExt] }),
		);
		await writeZetaPluginAgent(tempHome);

		injectZetaExtensionCliRoots([staleExt], tempHome, projectDir);
		injectZetaExtensionCliRoots([explicitExt], tempHome, projectDir, {
			mode: "explicit-only",
			replace: true,
		});

		const { agents } = await discoverAgents(projectDir, tempHome);
		const names = agents.map(agent => agent.name);

		expect(names).toContain("explicit-agent");
		expect(names).not.toEqual(expect.arrayContaining(["stale-agent", "settings-agent", "loom-verify-spec"]));
	});

	test("discovers agents from a user-scope --plugin-dir root (#11151)", async () => {
		// `--plugin-dir` roots ride the shared plugin registry as user-scope, origin
		// "plugin-dir" entries; user-scope roots must not be dropped.
		const pluginDir = path.join(tempHome, "my-plugin");
		await fs.mkdir(path.join(pluginDir, "agents"), { recursive: true });
		await fs.writeFile(
			path.join(pluginDir, "agents", "plugin-dir-agent.md"),
			["---", "name: plugin-dir-agent", "description: agent shipped in a --plugin-dir plugin.", "---", "body"].join(
				"\n",
			),
		);
		await injectPluginDirRoots(tempHome, [pluginDir], projectDir);

		const { agents } = await discoverAgents(projectDir, tempHome);
		const names = agents.map(agent => agent.name);

		expect(names).toContain("plugin-dir-agent");
	});

	test("honors model frontmatter of Zeta-native zeta-installed marketplace plugin agents (#12028)", async () => {
		// zeta-installed marketplace plugins ride the shared plugin registry as
		// origin "zeta" roots. An Zeta-native package (no Claude manifest) uses Zeta
		// model selectors, so `model:` must survive discovery.
		enableProvider("claude-plugins");
		await writeZetaMarketplacePlugin(tempHome, {
			agentName: "zeta-probe",
			model: '["@advisor", "@smol"]',
			manifest: "none",
		});

		const { agents } = await discoverAgents(projectDir, tempHome);
		const agent = agents.find(candidate => candidate.name === "zeta-probe");

		expect(agent).toBeDefined();
		expect(agent?.model).toEqual(["@advisor", "@smol"]);
	});

	test("drops model frontmatter of a Claude-format plugin installed via the Zeta registry (#12031 review)", async () => {
		// origin "zeta" but a `.claude-plugin` package: its `model: sonnet` is a
		// Claude alias, not an Zeta selector, so it must still be stripped.
		enableProvider("claude-plugins");
		await writeZetaMarketplacePlugin(tempHome, {
			agentName: "claude-probe",
			model: "sonnet",
			manifest: "claude",
		});

		const { agents } = await discoverAgents(projectDir, tempHome);
		const agent = agents.find(candidate => candidate.name === "claude-probe");

		expect(agent).toBeDefined();
		expect(agent?.model).toBeUndefined();
	});

	test("honors model frontmatter when a plugin declares both Zeta and Claude manifests (#12031 review)", async () => {
		// `.zeta-plugin/plugin.json` wins over a sibling `.claude-plugin/plugin.json`,
		// mirroring the MCP-config precedence, so Zeta selectors survive.
		enableProvider("claude-plugins");
		await writeZetaMarketplacePlugin(tempHome, {
			agentName: "hybrid-probe",
			model: '["@advisor", "@smol"]',
			manifest: "both",
		});

		const { agents } = await discoverAgents(projectDir, tempHome);
		const agent = agents.find(candidate => candidate.name === "hybrid-probe");

		expect(agent).toBeDefined();
		expect(agent?.model).toEqual(["@advisor", "@smol"]);
	});

	test("translates Claude-dialect plugin agent tools into Zeta built-ins with inferred spawns", async () => {
		// A `.claude-plugin` package lists Claude Code tool names. They must be
		// translated (and deduplicated) instead of silently shrinking the
		// allowlist, and `Agent` must still infer unrestricted spawns.
		enableProvider("claude-plugins");
		await writeZetaMarketplacePlugin(tempHome, {
			agentName: "claude-tools-probe",
			model: "sonnet",
			manifest: "claude",
			tools: "Read, WebFetch, TodoWrite, AskUserQuestion, MultiEdit, Agent",
		});

		const { agents } = await discoverAgents(projectDir, tempHome);
		const agent = agents.find(candidate => candidate.name === "claude-tools-probe");

		expect(agent?.tools).toEqual(["read", "todo", "ask", "edit", "task"]);
		expect(agent?.spawns).toBe("*");
		expect(agent?.model).toBeUndefined();
	});

	test("leaves Claude Code tool names untouched on an Zeta-native plugin agent", async () => {
		// Same frontmatter under `.zeta-plugin/plugin.json`: Zeta-native agents use
		// Zeta names, so only legacy-alias normalization applies.
		enableProvider("claude-plugins");
		await writeZetaMarketplacePlugin(tempHome, {
			agentName: "zeta-tools-probe",
			model: '["@advisor"]',
			manifest: "zeta",
			tools: "Read, WebFetch, TodoWrite, AskUserQuestion, MultiEdit, Agent",
		});

		const { agents } = await discoverAgents(projectDir, tempHome);
		const agent = agents.find(candidate => candidate.name === "zeta-tools-probe");

		expect(agent?.tools).toEqual(["read", "WebFetch", "TodoWrite", "AskUserQuestion", "MultiEdit", "Agent"]);
		expect(agent?.spawns).toBeUndefined();
		expect(agent?.model).toEqual(["@advisor"]);
	});
});
