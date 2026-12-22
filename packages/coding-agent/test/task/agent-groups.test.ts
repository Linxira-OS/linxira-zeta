import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { removeWithRetries } from "@linxiraos/pi-utils";
import { parseAgentFields } from "@linxiraos/zeta/discovery/helpers";
import {
	AGENT_GROUP_IDS,
	agentBelongsToGroup,
	agentDisplayName,
	agentGroupIds,
	agentGroupsOf,
	allAgentGroups,
	BUILTIN_AGENT_GROUPS,
	BUILTIN_GROUP_MEMBERS,
	BUILTIN_PRESET_LABELS,
	ENHANCED_PRESETS,
	findAgentGroup,
	groupDisplayLabel,
	JsonUserAgentGroupStore,
	ORDINARY_DEFAULT_PRESETS,
	presetDisplayName,
} from "@linxiraos/zeta/task/agent-groups";
import { clearBundledAgentsCache, getBundledAgent, loadBundledAgents, parseAgent } from "@linxiraos/zeta/task/agents";
import { discoverAgents } from "@linxiraos/zeta/task/discovery";
import { DEFAULT_AGENT_GROUP_ID, type AgentDefinition } from "@linxiraos/zeta/task/types";

const CHINESE_LABELS: Record<string, string> = {
	"product-manager": "产品经理",
	designer: "设计师",
	modeler: "三维建模师",
	architect: "架构师",
	engineer: "工程师",
	"qa-engineer": "测试工程师",
	"technical-writer": "文档编辑",
	"data-analyst": "数据分析师",
	"release-manager": "发布管理员",
	"external-liaison": "对外联络员",
	scout: "调研员",
	reviewer: "代码审查员",
	"security-reviewer": "安全审查员",
	sonic: "快速执行员",
	task: "通用执行员",
};

describe("agent metadata parsing", () => {
	test("parses displayName, multiple groups, and ownsTodo from frontmatter", () => {
		const fields = parseAgentFields({
			name: "custom-role",
			displayName: " 自定义角色 ",
			description: "desc",
			groups: "vibe:enhanced, team:enhanced",
			ownsTodo: true,
		});
		expect(fields?.displayName).toBe("自定义角色");
		expect(fields?.groups).toEqual(["vibe:enhanced", "team:enhanced"]);
		expect(fields?.ownsTodo).toBe(true);
	});

	test("accepts array/string metadata forms and deduplicates group ids", () => {
		expect(
			parseAgentFields({
				name: "role",
				description: "desc",
				groups: ["ordinary:default", "user:mine", "ordinary:default"],
				ownsTodo: "false",
			}),
		).toMatchObject({
			groups: ["ordinary:default", "user:mine"],
			ownsTodo: false,
		});
	});

	test("accepts direct kebab-case display-name and owns-todo keys", () => {
		const fields = parseAgentFields({
			name: "kebab-role",
			description: "desc",
			"display-name": "中文名称",
			"owns-todo": true,
			groups: "ordinary:default",
		});
		expect(fields?.displayName).toBe("中文名称");
		expect(fields?.ownsTodo).toBe(true);
	});

	test("backfills ordinary default group for legacy frontmatter", () => {
		const fields = parseAgentFields({ name: "legacy", description: "Legacy agent." });
		expect(fields?.groups).toEqual([DEFAULT_AGENT_GROUP_ID]);
		expect(fields?.displayName).toBeUndefined();
		expect(fields?.ownsTodo).toBeUndefined();
	});

	test("parseAgent carries kebab-case frontmatter into the definition", () => {
		const agent = parseAgent(
			"inline.md",
			[
				"---",
				"name: custom-writer",
				"display-name: 文档编辑",
				"description: Writes docs.",
				"groups: vibe:enhanced, team:enhanced",
				"owns-todo: true",
				"---",
				"Task contract body.",
			].join("\n"),
			"project",
		);
		expect(agent.displayName).toBe("文档编辑");
		expect(agent.groups).toEqual(["vibe:enhanced", "team:enhanced"]);
		expect(agent.ownsTodo).toBe(true);
	});
});

describe("built-in groups and labels", () => {
	test("exposes localized labels for every reusable capability preset", () => {
		for (const [slug, label] of Object.entries(CHINESE_LABELS)) {
			expect(BUILTIN_PRESET_LABELS[slug]).toBe(label);
			expect(presetDisplayName(slug)).toBe(label);
		}
		expect(presetDisplayName("custom", "自定义")).toBe("自定义");
		expect(presetDisplayName("unknown")).toBe("unknown");
	});

	test("defines first- and second-level built-in groups with stable ids", () => {
		const byId = new Map(BUILTIN_AGENT_GROUPS.map(group => [group.id, group]));
		expect(byId.get(AGENT_GROUP_IDS.ordinary)?.label).toBe("普通子代理");
		expect(byId.get(AGENT_GROUP_IDS.vibe)?.label).toBe("Vibe");
		expect(byId.get(AGENT_GROUP_IDS.team)?.label).toBe("Team");
		expect(byId.get(AGENT_GROUP_IDS.user)?.label).toBe("用户自定义");
		expect(byId.get(AGENT_GROUP_IDS.ordinaryDefault)?.parentId).toBe(AGENT_GROUP_IDS.ordinary);
		expect(byId.get(AGENT_GROUP_IDS.vibeDefault)?.label).toBe("默认");
		expect(byId.get(AGENT_GROUP_IDS.teamDefault)?.label).toBe("默认");
		expect(byId.get(AGENT_GROUP_IDS.vibeEnhanced)?.label).toBe("增强团队");
		expect(byId.get(AGENT_GROUP_IDS.teamEnhanced)?.label).toBe("增强团队");
		expect(byId.get(AGENT_GROUP_IDS.vibeEnhanced)?.optIn).toBe(true);
		expect(byId.get(AGENT_GROUP_IDS.teamEnhanced)?.optIn).toBe(true);
		expect(byId.get(AGENT_GROUP_IDS.vibeDefault)?.optIn).toBeUndefined();
		expect(groupDisplayLabel(AGENT_GROUP_IDS.vibeDefault)).toBe("Vibe / 默认");
		expect(groupDisplayLabel(AGENT_GROUP_IDS.teamEnhanced)).toBe("Team / 增强团队");
		expect(groupDisplayLabel("missing:group")).toBe("missing:group");
	});

	test("mode defaults are copies of ordinary defaults; enhanced groups stay opt-in", () => {
		const ordinaryIds = ORDINARY_DEFAULT_PRESETS;
		for (const groupId of [
			AGENT_GROUP_IDS.ordinaryDefault,
			AGENT_GROUP_IDS.vibeDefault,
			AGENT_GROUP_IDS.teamDefault,
		]) {
			const members = BUILTIN_GROUP_MEMBERS.filter(member => member.groupId === groupId).map(m => m.preset);
			expect(members).toEqual([...ordinaryIds]);
		}
		const vibeCopies = BUILTIN_GROUP_MEMBERS.filter(member => member.groupId === AGENT_GROUP_IDS.vibeDefault);
		expect(vibeCopies.every(member => member.copyOf === member.preset)).toBe(true);
		for (const groupId of [AGENT_GROUP_IDS.vibeEnhanced, AGENT_GROUP_IDS.teamEnhanced]) {
			const members = BUILTIN_GROUP_MEMBERS.filter(member => member.groupId === groupId).map(m => m.preset);
			expect(members).toEqual([...ENHANCED_PRESETS]);
		}
		const defaultMembers = new Set(
			BUILTIN_GROUP_MEMBERS.filter(member => member.groupId === AGENT_GROUP_IDS.vibeDefault).map(m => m.preset),
		);
		for (const enhanced of ENHANCED_PRESETS) expect(defaultMembers.has(enhanced)).toBe(false);
	});

	test("membership is many-to-many and parent groups aggregate descendants", () => {
		const scout = { name: "scout", groups: [AGENT_GROUP_IDS.ordinaryDefault] };
		expect(agentBelongsToGroup(scout, AGENT_GROUP_IDS.ordinaryDefault)).toBe(true);
		expect(agentBelongsToGroup(scout, AGENT_GROUP_IDS.vibeDefault)).toBe(true);
		expect(agentBelongsToGroup(scout, AGENT_GROUP_IDS.teamDefault)).toBe(true);
		expect(agentBelongsToGroup(scout, AGENT_GROUP_IDS.vibe)).toBe(true);
		expect(agentBelongsToGroup(scout, AGENT_GROUP_IDS.vibeEnhanced)).toBe(false);

		const pm = { name: "product-manager", groups: [AGENT_GROUP_IDS.vibeEnhanced, AGENT_GROUP_IDS.teamEnhanced] };
		expect(agentGroupsOf(pm).filter(id => id.endsWith(":enhanced"))).toEqual([
			AGENT_GROUP_IDS.vibeEnhanced,
			AGENT_GROUP_IDS.teamEnhanced,
		]);
		expect(agentBelongsToGroup(pm, AGENT_GROUP_IDS.vibe)).toBe(true);
		expect(agentBelongsToGroup(pm, AGENT_GROUP_IDS.teamEnhanced)).toBe(true);
		expect(agentBelongsToGroup(pm, AGENT_GROUP_IDS.vibeDefault)).toBe(false);

		const custom = { name: "custom", groups: ["user:my-team"] };
		const userGroup = {
			id: "user:my-team",
			label: "我的小组",
			mode: "vibe" as const,
			parentId: "vibe",
			builtin: false,
		};
		const catalog = allAgentGroups([userGroup]);
		expect(agentBelongsToGroup(custom, "user:my-team", catalog)).toBe(true);
		expect(agentBelongsToGroup(custom, AGENT_GROUP_IDS.user, catalog)).toBe(true);
		expect(agentBelongsToGroup(custom, AGENT_GROUP_IDS.vibe, catalog)).toBe(true);
		expect(agentBelongsToGroup(custom, AGENT_GROUP_IDS.ordinaryDefault, catalog)).toBe(false);
		expect(agentBelongsToGroup({ name: "legacy" }, AGENT_GROUP_IDS.ordinaryDefault, catalog)).toBe(true);
	});

	test("agent display name prefers explicit labels and falls back to built-in Chinese labels", () => {
		expect(agentDisplayName({ name: "scout" })).toBe("调研员");
		expect(agentDisplayName({ name: "scout", displayName: "探索者" })).toBe("探索者");
		expect(agentDisplayName({ name: "custom" })).toBe("custom");
		expect(agentGroupIds({})).toEqual([DEFAULT_AGENT_GROUP_ID]);
	});

	test("allAgentGroups appends user groups and never overrides built-in ids", async () => {
		const merged = allAgentGroups([
			{ id: "user:mine", label: "我的", mode: "vibe", parentId: "vibe", builtin: false },
			{ id: AGENT_GROUP_IDS.vibe, label: "shadow", mode: "vibe", builtin: false },
		]);
		expect(findAgentGroup("user:mine", merged)?.label).toBe("我的");
		expect(findAgentGroup(AGENT_GROUP_IDS.vibe, merged)?.label).toBe("Vibe");
	});
});

describe("bundled capability presets", () => {
	beforeEach(() => clearBundledAgentsCache());

	test("ships all fifteen presets with Chinese labels and group memberships", () => {
		const agents = loadBundledAgents();
		for (const slug of Object.keys(CHINESE_LABELS)) {
			const agent = getBundledAgent(slug);
			expect(agent, slug).toBeDefined();
			expect(agent?.displayName).toBe(CHINESE_LABELS[slug]);
		}
		for (const slug of ORDINARY_DEFAULT_PRESETS) {
			expect(getBundledAgent(slug)?.groups).toContain(AGENT_GROUP_IDS.ordinaryDefault);
		}
		for (const slug of ENHANCED_PRESETS) {
			const agent = getBundledAgent(slug);
			expect(agent?.groups).toEqual([AGENT_GROUP_IDS.vibeEnhanced, AGENT_GROUP_IDS.teamEnhanced]);
			expect(agent?.ownsTodo).toBe(true);
		}
		expect(agents.length).toBeGreaterThanOrEqual(Object.keys(CHINESE_LABELS).length);
	});

	test("bundled prompts are task contracts without identity claims", () => {
		for (const agent of loadBundledAgents()) {
			expect(agent.systemPrompt, `${agent.name} identity claim`).not.toMatch(/\byou are\b/i);
		}
		for (const slug of ENHANCED_PRESETS) {
			const prompt = getBundledAgent(slug)?.systemPrompt ?? "";
			for (const section of [
				"Objective",
				"Inputs",
				"Allowed tools",
				"Deliverable",
				"Acceptance criteria",
				"Constraints",
				"Hand-off",
			]) {
				expect(prompt, `${slug} missing ${section}`).toContain(section);
			}
		}
	});

	test("release-manager has no remote publish permission by default and external-liaison stays listen-only", () => {
		const release = getBundledAgent("release-manager");
		expect(release?.tools).not.toContain("github");
		expect(release?.tools).not.toContain("gitlab");
		expect(release?.tools).not.toContain("channel_send");
		expect(release?.requiredHostGrants).toEqual(["release.push", "release.tag", "release.publish"]);
		expect(release?.systemPrompt).toContain("no push/tag/publish action is performed by default");

		const liaison = getBundledAgent("external-liaison");
		expect(liaison?.tools).not.toContain("channel_send");
		expect(liaison?.tools).not.toContain("workspace_run");
		expect(liaison?.tools).not.toContain("im_control");
		expect(liaison?.requiredHostGrants).toEqual(["external.listen", "external.send"]);
		expect(liaison?.systemPrompt).toContain("Default mode is listen-only");
		expect(liaison?.systemPrompt).toContain("prompt text never grants itself permissions");
	});

	test("modeler targets Sculta CLI/MCP and the opt-in preset without worker installs or GPL copying", () => {
		const modeler = getBundledAgent("modeler");
		expect(modeler?.tools).toEqual(["read", "write", "edit", "glob", "grep", "bash", "todo"]);
		expect(modeler?.spawns).toEqual([]);
		expect(modeler?.groups).toEqual([AGENT_GROUP_IDS.vibeEnhanced, AGENT_GROUP_IDS.teamEnhanced]);
		expect(modeler?.ownsTodo).toBe(true);

		const prompt = modeler?.systemPrompt ?? "";
		for (const token of [
			"sculta",
			"sculta-mcp",
			"mcp.presets.sculta",
			"mcp__sculta_*",
			"mcp_manage",
			"sculta-3d@0.4.7",
			"WT=ok NM=0",
			"lint/inspect",
			"boolean_approximate: false",
			"units",
			".glb",
			".step",
			".3mf",
			".stl",
			".obj",
			".svg",
			".png",
			"workspace",
			"never fabricate",
			"Never auto-run installers",
			"curl",
			"irm | iex",
			"npx -y",
			"GPL-3.0/GPL-3.0-or-later",
			"AGENTS/SKILL",
		]) {
			expect(prompt, `modeler missing ${token}`).toContain(token);
		}
	});
});

describe("persistent user group catalog seam", () => {
	let tempDir: string;
	beforeEach(async () => {
		tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-agent-groups-"));
	});
	afterEach(async () => {
		await removeWithRetries(tempDir);
	});

	test("loads empty when missing and round-trips user groups", async () => {
		const store = new JsonUserAgentGroupStore(path.join(tempDir, "agent-groups.json"));
		expect(await store.load()).toEqual([]);
		const group = {
			id: "user:frontend",
			label: "前端小组",
			mode: "team" as const,
			parentId: "team",
			builtin: false,
		};
		await store.save([group]);
		expect(await store.load()).toEqual([group]);
	});

	test("rejects built-in ids and invalid parents instead of faking persistence", async () => {
		const store = new JsonUserAgentGroupStore(path.join(tempDir, "agent-groups.json"));
		await expect(
			store.save([{ id: AGENT_GROUP_IDS.vibe, label: "伪造", mode: "vibe", parentId: "vibe", builtin: false }]),
		).rejects.toThrow("Built-in agent group is immutable");
		await expect(
			store.save([{ id: "user:bad", label: "坏", mode: "ordinary", parentId: "nowhere", builtin: false }]),
		).rejects.toThrow("Invalid user agent group parent");
	});
});

describe("agent discovery metadata", () => {
	let tempHome: string;
	let projectDir: string;

	beforeEach(async () => {
		tempHome = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-agent-groups-discovery-"));
		projectDir = path.join(tempHome, "project");
		await fs.mkdir(projectDir, { recursive: true });
	});

	afterEach(async () => {
		await removeWithRetries(tempHome);
	});

	test("discovers displayName, multiple groups, ownsTodo, and legacy defaults", async () => {
		const dir = path.join(projectDir, ".zeta", "agents");
		await fs.mkdir(dir, { recursive: true });
		await fs.writeFile(
			path.join(dir, "legacy-agent.md"),
			["---", "name: legacy-agent", "description: Legacy agent.", "---", "Legacy body."].join("\n"),
		);
		await fs.writeFile(
			path.join(dir, "custom-agent.md"),
			[
				"---",
				"name: custom-agent",
				"display-name: 自定义助手",
				"description: Custom agent.",
				"groups: vibe:enhanced, user:mine",
				"owns-todo: true",
				"---",
				"Custom body.",
			].join("\n"),
		);

		const { agents } = await discoverAgents(projectDir, tempHome);
		const legacy = agents.find(agent => agent.name === "legacy-agent");
		const custom = agents.find(agent => agent.name === "custom-agent");
		expect(legacy?.groups).toEqual([DEFAULT_AGENT_GROUP_ID]);
		expect(legacy?.displayName).toBeUndefined();
		expect(custom?.displayName).toBe("自定义助手");
		expect(custom?.groups).toEqual(["vibe:enhanced", "user:mine"]);
		expect(custom?.ownsTodo).toBe(true);
		for (const [slug, label] of Object.entries(CHINESE_LABELS)) {
			const bundled = agents.find(agent => agent.name === slug) as AgentDefinition | undefined;
			expect(bundled, `bundled ${slug} missing`).toBeDefined();
			expect(bundled?.displayName, `bundled ${slug} label`).toBe(label);
			expect(bundled?.groups?.length, `bundled ${slug} groups`).toBeGreaterThan(0);
		}
	});
});
