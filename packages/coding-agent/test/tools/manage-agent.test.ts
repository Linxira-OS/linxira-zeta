import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { AgentToolContext } from "@linxiraos/pi-agent-core";
import { Effort } from "@linxiraos/pi-ai";
import { Settings } from "@linxiraos/zeta/config/settings";
import type {
	ExtensionFormDialogResult,
	ExtensionUIContext,
	ExtensionUISelectItem,
} from "@linxiraos/zeta/extensibility/extensions";
import { setAgentDir, __resetDirsFromEnvForTests, removeWithRetries } from "@linxiraos/pi-utils";
import { JsonUserAgentGroupStore, USER_AGENT_GROUP_FILE } from "@linxiraos/zeta/task/agent-groups";
import { parseAgent } from "@linxiraos/zeta/task/agents";
import { cfgTaskDisabledAgents } from "@linxiraos/zeta/task/settings";
import { resolveBuiltinToolPlan, type ToolSession } from "@linxiraos/zeta/tools";
import { ManageAgentTool } from "@linxiraos/zeta/tools/manage-agent";
import { BUILTIN_TOOL_NAMES } from "@linxiraos/zeta/tools/builtin-names";

const PRESET_PARAMS = {
	action: "create_preset" as const,
	name: "release-notes-writer",
	displayName: "发布说明编辑",
	description: "Drafts release notes from merged changes.",
	systemPrompt: "Objective: write release notes.\nDeliverable: a concise changelog.",
	tools: ["read", "grep", "glob"],
	groups: ["vibe:enhanced", "team:enhanced"],
	ownsTodo: true,
	scope: "project" as const,
};

function session(overrides: Partial<ToolSession> = {}): ToolSession {
	return {
		cwd: overrides.cwd ?? process.cwd(),
		hasUI: true,
		getSessionFile: () => null,
		getSessionSpawns: () => "*",
		settings: Settings.isolated(),
		...overrides,
	};
}

function uiContext(options: {
	formDialog?: (html: string) => Promise<ExtensionFormDialogResult | undefined>;
	confirm?: (title: string, message: string) => Promise<boolean>;
	hasUI?: boolean;
}): AgentToolContext {
	const select = async (_title: string, _options: ExtensionUISelectItem[]) => undefined;
	const ui: ExtensionUIContext = {
		select,
		confirm: options.confirm ?? (async () => false),
		input: async () => undefined,
		editor: async () => undefined,
		notify: () => {},
		onTerminalInput: () => () => {},
		setStatus: () => {},
		setWorkingMessage: () => {},
		setWidget: () => {},
		setFooter: () => {},
		setHeader: () => {},
		setTitle: () => {},
		custom: async () => undefined,
		...(options.formDialog ? { formDialog: async (html: string) => options.formDialog!(html) } : {}),
	} as unknown as ExtensionUIContext;
	return { hasUI: options.hasUI ?? true, ui, abort: () => {} } as unknown as AgentToolContext;
}

describe("ManageAgentTool registration and gating", () => {
	test("is registered as a built-in tool", () => {
		expect(BUILTIN_TOOL_NAMES).toContain("manage_agent");
		expect(BUILTIN_TOOL_NAMES).toContain("manage_skill");
	});

	test("is exposed only to main sessions with a UI", () => {
		expect(ManageAgentTool.createIf(session())).toBeInstanceOf(ManageAgentTool);
		expect(ManageAgentTool.createIf(session({ taskDepth: 1 }))).toBeNull();
		expect(ManageAgentTool.createIf(session({ hasUI: false }))).toBeNull();
		expect(ManageAgentTool.createIf(session({ canPromptUser: false }))).toBeNull();
	});

	test("is hidden and refused in plan mode before confirmation or writes", async () => {
		const planState = { enabled: true, planFilePath: "local://PLAN.md" };
		const planSession = session({
			cwd: process.cwd(),
			hasUI: true,
			skipPythonPreflight: true,
			getPlanModeState: () => planState,
		});
		expect(ManageAgentTool.createIf(planSession)).toBeNull();
		const plan = await resolveBuiltinToolPlan(planSession);
		expect(plan.isAllowed("manage_agent")).toBe(false);
		expect(plan.names).not.toContain("manage_agent");

		const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-manage-agent-plan-"));
		try {
			const formDialog = vi.fn(async () => ({ data: { confirm: "yes", scope: "project" } }));
			const tool = new ManageAgentTool({ ...planSession, cwd });
			await expect(
				tool.execute("c1", PRESET_PARAMS, undefined, undefined, uiContext({ formDialog })),
			).rejects.toThrow(/plan mode/i);
			await expect(
				tool.execute(
					"c2",
					{ action: "create_group", groupId: "frontend", label: "前端小组", parentId: "team", scope: "project" },
					undefined,
					undefined,
					uiContext({ formDialog }),
				),
			).rejects.toThrow(/plan mode/i);
			expect(formDialog).not.toHaveBeenCalled();
			await expect(fs.stat(path.join(cwd, ".zeta", "agents", "release-notes-writer.md"))).rejects.toThrow();
			await expect(fs.stat(path.join(cwd, ".zeta", USER_AGENT_GROUP_FILE))).rejects.toThrow();
		} finally {
			await removeWithRetries(cwd);
		}
	});
});

describe("ManageAgentTool execution", () => {
	let tempRoot: string;
	let cwd: string;
	let originalAgentDir: string | undefined;

	beforeEach(async () => {
		originalAgentDir = process.env.ZETA_CODING_AGENT_DIR;
		tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-manage-agent-"));
		cwd = path.join(tempRoot, "project");
		await fs.mkdir(cwd, { recursive: true });
		setAgentDir(path.join(tempRoot, "agent"));
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		if (originalAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
		else process.env.ZETA_CODING_AGENT_DIR = originalAgentDir;
		__resetDirsFromEnvForTests();
		await removeWithRetries(tempRoot);
	});

	test("rejects worker/nested sessions before any UI or write", async () => {
		const formDialog = vi.fn(async () => ({ data: { confirm: "yes", scope: "project" } }));
		const tool = new ManageAgentTool(session({ cwd, taskDepth: 1 }));
		await expect(tool.execute("c1", PRESET_PARAMS, undefined, undefined, uiContext({ formDialog }))).rejects.toThrow(
			"Worker/subagent sessions cannot create persistent agent presets or groups.",
		);
		expect(formDialog).not.toHaveBeenCalled();
	});

	test("refuses safely without a UI and writes nothing", async () => {
		const tool = new ManageAgentTool(session({ cwd }));
		const result = await tool.execute("c1", PRESET_PARAMS);
		expect(result.isError).toBe(true);
		expect(result.details).toMatchObject({ action: "create_preset", created: false, reason: "no-ui" });
		await expect(fs.stat(path.join(cwd, ".zeta", "agents", "release-notes-writer.md"))).rejects.toThrow();
	});

	test("waits for explicit form confirmation; cancellation writes nothing", async () => {
		const formDialog = vi.fn(async (html: string) => {
			expect(html).toContain("发布说明编辑");
			expect(html).toContain("release-notes-writer");
			return { data: { confirm: "no", scope: "project" } } as ExtensionFormDialogResult;
		});
		const result = await new ManageAgentTool(session({ cwd })).execute(
			"c1",
			PRESET_PARAMS,
			undefined,
			undefined,
			uiContext({ formDialog }),
		);
		expect(formDialog).toHaveBeenCalledTimes(1);
		expect(result.details).toMatchObject({ created: false, cancelled: true });
		await expect(fs.stat(path.join(cwd, ".zeta", "agents", "release-notes-writer.md"))).rejects.toThrow();
	});

	test("confirmed form writes project preset with generated frontmatter and refreshes discovery", async () => {
		const formDialog = vi.fn(async () => ({ data: { confirm: "yes", scope: "project" } }));
		const result = await new ManageAgentTool(session({ cwd })).execute(
			"c1",
			PRESET_PARAMS,
			undefined,
			undefined,
			uiContext({ formDialog }),
		);
		expect(result.details).toMatchObject({
			action: "create_preset",
			created: true,
			name: "release-notes-writer",
			scope: "project",
		});
		const filePath = path.join(cwd, ".zeta", "agents", "release-notes-writer.md");
		const content = await fs.readFile(filePath, "utf8");
		expect(content).toContain("display-name:");
		expect(content).toContain("发布说明编辑");
		expect(content).toContain("owns-todo: true");
		const parsed = parseAgent(filePath, content, "project");
		expect(parsed.displayName).toBe("发布说明编辑");
		expect(parsed.groups).toEqual(["vibe:enhanced", "team:enhanced"]);
		expect(parsed.ownsTodo).toBe(true);
		expect(parsed.tools).toEqual(["read", "grep", "glob", "todo"]);
	});

	test("supports user scope and confirm fallback when formDialog is unavailable", async () => {
		const confirm = vi.fn(async () => true);
		const result = await new ManageAgentTool(session({ cwd })).execute(
			"c1",
			{ ...PRESET_PARAMS, scope: "user" },
			undefined,
			undefined,
			uiContext({ confirm }),
		);
		expect(confirm).toHaveBeenCalledTimes(1);
		expect(result.details).toMatchObject({ created: true, scope: "user" });
		const filePath = path.join(tempRoot, "agent", "agents", "release-notes-writer.md");
		await expect(fs.stat(filePath)).resolves.toBeDefined();
	});

	test("rejects identity-style prompts before confirmation", async () => {
		const formDialog = vi.fn(async () => ({ data: { confirm: "yes" } }));
		await expect(
			new ManageAgentTool(session({ cwd })).execute(
				"c1",
				{ ...PRESET_PARAMS, systemPrompt: "You are a senior release notes writer." },
				undefined,
				undefined,
				uiContext({ formDialog }),
			),
		).rejects.toThrow("task contract");
		expect(formDialog).not.toHaveBeenCalled();
	});

	test("validates slug, Chinese display label, tools, and groups", async () => {
		const tool = new ManageAgentTool(session({ cwd }));
		const ctx = uiContext({ formDialog: async () => ({ data: { confirm: "yes" } }) });
		await expect(
			tool.execute("c1", { ...PRESET_PARAMS, name: "Bad Name" }, undefined, undefined, ctx),
		).rejects.toThrow("lowercase kebab-case");
		await expect(
			tool.execute("c1", { ...PRESET_PARAMS, displayName: "English Label" }, undefined, undefined, ctx),
		).rejects.toThrow("Chinese");
		await expect(tool.execute("c1", { ...PRESET_PARAMS, tools: [] }, undefined, undefined, ctx)).rejects.toThrow(
			"at least one",
		);
		await expect(
			tool.execute("c1", { ...PRESET_PARAMS, groups: ["nope"] }, undefined, undefined, ctx),
		).rejects.toThrow("Unknown group id");
	});

	test("round-trips model, thinkingLevel, spawns, and output through confirmation and saved preset", async () => {
		const formDialog = vi.fn(async (html: string) => {
			expect(html).toContain("@task");
			expect(html).toContain("high");
			expect(html).toContain("scout");
			expect(html).toContain("verdict");
			return { data: { confirm: "yes", scope: "project" } } as ExtensionFormDialogResult;
		});
		const params = {
			...PRESET_PARAMS,
			name: "model-aware",
			model: ["@slow", "@task"],
			thinkingLevel: "high",
			spawns: ["scout", "task"],
			output: { properties: { verdict: { type: "string" } } },
		};
		const result = await new ManageAgentTool(session({ cwd })).execute(
			"c1",
			params,
			undefined,
			undefined,
			uiContext({ formDialog }),
		);
		expect(result.details).toMatchObject({ action: "create_preset", created: true, name: "model-aware" });
		const filePath = path.join(cwd, ".zeta", "agents", "model-aware.md");
		const content = await fs.readFile(filePath, "utf8");
		expect(content).toContain("model:");
		expect(content).toContain("thinking-level:");
		expect(content).toContain("spawns:");
		expect(content).toContain("output:");
		const parsed = parseAgent(filePath, content, "project");
		expect(parsed.model).toEqual(["@slow", "@task"]);
		expect(parsed.thinkingLevel).toBe(Effort.High);
		expect(parsed.spawns).toEqual(["scout", "task"]);
		expect(parsed.output).toEqual({ properties: { verdict: { type: "string" } } });
	});

	test("validates spawns wildcard, empty array, and known agent names", async () => {
		const formDialog = vi.fn(async () => ({ data: { confirm: "yes", scope: "project" } }));
		const tool = new ManageAgentTool(session({ cwd }));
		const ctx = uiContext({ formDialog });

		await expect(
			tool.execute("c1", { ...PRESET_PARAMS, name: "spawn-any", spawns: "*" }, undefined, undefined, ctx),
		).resolves.toMatchObject({ details: { created: true } });
		const anyFile = path.join(cwd, ".zeta", "agents", "spawn-any.md");
		expect(parseAgent(anyFile, await fs.readFile(anyFile, "utf8"), "project").spawns).toBe("*");

		await expect(
			tool.execute("c2", { ...PRESET_PARAMS, name: "spawn-none", spawns: [] }, undefined, undefined, ctx),
		).resolves.toMatchObject({ details: { created: true } });
		const noneFile = path.join(cwd, ".zeta", "agents", "spawn-none.md");
		const noneContent = await fs.readFile(noneFile, "utf8");
		expect(noneContent).toContain("spawns: []");
		expect(parseAgent(noneFile, noneContent, "project").spawns).toEqual([]);

		await expect(
			tool.execute(
				"c3",
				{ ...PRESET_PARAMS, name: "spawn-bad", spawns: ["not-an-agent"] },
				undefined,
				undefined,
				ctx,
			),
		).rejects.toThrow(/Unknown spawn agent/);
		await expect(fs.stat(path.join(cwd, ".zeta", "agents", "spawn-bad.md"))).rejects.toThrow();
		await expect(
			tool.execute("c4", { ...PRESET_PARAMS, name: "bad-think", thinkingLevel: "turbo" }, undefined, undefined, ctx),
		).rejects.toThrow(/thinkingLevel/);
	});

	test("create_group persists through JsonUserAgentGroupStore after confirmation", async () => {
		const formDialog = vi.fn(async () => ({ data: { confirm: "yes", scope: "project" } }));
		const result = await new ManageAgentTool(session({ cwd })).execute(
			"c1",
			{
				action: "create_group",
				groupId: "frontend",
				label: "前端小组",
				parentId: "team",
				scope: "project",
			},
			undefined,
			undefined,
			uiContext({ formDialog }),
		);
		expect(result.details).toMatchObject({
			action: "create_group",
			created: true,
			groupId: "user:frontend",
			scope: "project",
		});
		const store = new JsonUserAgentGroupStore(path.join(cwd, ".zeta", USER_AGENT_GROUP_FILE));
		expect(await store.load()).toEqual([
			{ id: "user:frontend", label: "前端小组", mode: "team", parentId: "team", builtin: false },
		]);
	});

	test("set_enabled toggles designer without clobbering other disabledAgents members", async () => {
		const settings = Settings.isolated({ "task.disabledAgents": ["reviewer"] });
		const tool = new ManageAgentTool(session({ cwd, settings }));
		const formDialog = vi.fn(async (html: string) => {
			expect(html).toContain("designer");
			expect(html).toContain("Disable");
			return { data: { confirm: "yes" } } as ExtensionFormDialogResult;
		});
		const disabled = await tool.execute(
			"c1",
			{ action: "set_enabled", name: "designer", enabled: false },
			undefined,
			undefined,
			uiContext({ formDialog }),
		);
		expect(disabled.details).toMatchObject({
			action: "set_enabled",
			changed: true,
			name: "designer",
			enabled: false,
		});
		expect(cfgTaskDisabledAgents.get(settings)).toEqual(expect.arrayContaining(["reviewer", "designer"]));

		const cancelled = await tool.execute(
			"c2",
			{ action: "set_enabled", name: "designer", enabled: true },
			undefined,
			undefined,
			uiContext({ formDialog: async () => ({ data: { confirm: "no" } }) as ExtensionFormDialogResult }),
		);
		expect(cancelled.details).toMatchObject({ action: "set_enabled", cancelled: true });
		expect(cfgTaskDisabledAgents.get(settings)).toContain("designer");

		const formEnable = vi.fn(async () => ({ data: { confirm: "yes" } }) as ExtensionFormDialogResult);
		const enabled = await tool.execute(
			"c3",
			{ action: "set_enabled", name: "designer", enabled: true },
			undefined,
			undefined,
			uiContext({ formDialog: formEnable }),
		);
		expect(enabled.details).toMatchObject({
			action: "set_enabled",
			changed: true,
			name: "designer",
			enabled: true,
		});
		expect(cfgTaskDisabledAgents.get(settings)).toContain("reviewer");
		expect(cfgTaskDisabledAgents.get(settings)).not.toContain("designer");

		// The persisted/global list keeps unrelated members when other entries came from settings writes.
		const globalSettings = Settings.isolated();
		cfgTaskDisabledAgents.set(globalSettings, ["reviewer"]);
		const globalTool = new ManageAgentTool(session({ cwd, settings: globalSettings }));
		await globalTool.execute(
			"c4",
			{ action: "set_enabled", name: "designer", enabled: false },
			undefined,
			undefined,
			uiContext({ formDialog: formEnable }),
		);
		expect(cfgTaskDisabledAgents.get(globalSettings)).toEqual(expect.arrayContaining(["reviewer", "designer"]));

		const noUi = await tool.execute("c5", { action: "set_enabled", name: "designer", enabled: false });
		expect(noUi.isError).toBe(true);
		expect(noUi.details).toMatchObject({ action: "set_enabled", created: false, reason: "no-ui" });
	});

	test("set_group validates discovery and updates bundled, project, and user group memberships", async () => {
		const customFile = path.join(cwd, ".zeta", "agents", "custom-preset.md");
		await fs.mkdir(path.dirname(customFile), { recursive: true });
		await fs.writeFile(
			customFile,
			[
				"---",
				"name: custom-preset",
				"description: Custom preset",
				"groups: ordinary:default",
				"tools: read",
				"---",
				"",
				"# Task contract",
				"",
				"Objective: keep me.",
				"",
			].join("\n"),
		);
		const tool = new ManageAgentTool(session({ cwd }));
		const formDialog = vi.fn(async () => ({ data: { confirm: "yes" } }) as ExtensionFormDialogResult);
		const ctx = uiContext({ formDialog });

		await expect(
			tool.execute(
				"c0",
				{ action: "set_group", name: "missing-agent", groups: ["ordinary:default"] },
				undefined,
				undefined,
				ctx,
			),
		).rejects.toThrow(/Unknown agent preset/);
		await expect(
			tool.execute(
				"c1",
				{ action: "set_group", name: "designer", groups: ["user:missing"] },
				undefined,
				undefined,
				ctx,
			),
		).rejects.toThrow(/Unknown group id/);
		await expect(
			tool.execute("c2", { action: "set_group", name: "designer", groups: [] }, undefined, undefined, ctx),
		).rejects.toThrow(/at least one group/);
		expect(formDialog).not.toHaveBeenCalled();

		const bundled = await tool.execute(
			"c3",
			{ action: "set_group", name: "designer", groups: ["ordinary:default"] },
			undefined,
			undefined,
			ctx,
		);
		expect(bundled.details).toMatchObject({
			action: "set_group",
			changed: true,
			name: "designer",
			groups: ["ordinary:default"],
		});
		const overridePath = path.join(cwd, ".zeta", "agents", "designer.md");
		const override = await fs.readFile(overridePath, "utf8");
		const parsedOverride = parseAgent(overridePath, override, "project");
		expect(parsedOverride.groups).toEqual(["ordinary:default"]);
		expect(parsedOverride.systemPrompt).toContain("Task contract");

		const added = await tool.execute(
			"c4",
			{ action: "set_group", name: "designer", group: "vibe:enhanced" },
			undefined,
			undefined,
			ctx,
		);
		expect(added.details).toMatchObject({ groups: ["ordinary:default", "vibe:enhanced"] });
		const removed = await tool.execute(
			"c5",
			{ action: "set_group", name: "designer", group: "ordinary:default", member: false },
			undefined,
			undefined,
			ctx,
		);
		expect(removed.details).toMatchObject({ groups: ["vibe:enhanced"] });

		const edited = await tool.execute(
			"c6",
			{ action: "set_group", name: "custom-preset", groups: ["team:enhanced"] },
			undefined,
			undefined,
			ctx,
		);
		expect(edited.details).toMatchObject({
			action: "set_group",
			name: "custom-preset",
			groups: ["team:enhanced"],
			path: customFile,
		});
		const editedText = await fs.readFile(customFile, "utf8");
		expect(editedText).toContain("Objective: keep me.");
		expect(parseAgent(customFile, editedText, "project").groups).toEqual(["team:enhanced"]);

		const group = await tool.execute(
			"c7",
			{ action: "create_group", groupId: "frontend", label: "前端小组", parentId: "team", scope: "project" },
			undefined,
			undefined,
			ctx,
		);
		expect(group.details).toMatchObject({ action: "create_group", created: true, groupId: "user:frontend" });
		const userGroup = await tool.execute(
			"c8",
			{ action: "set_group", name: "custom-preset", groups: ["user:frontend"] },
			undefined,
			undefined,
			ctx,
		);
		expect(userGroup.details).toMatchObject({ action: "set_group", groups: ["user:frontend"] });
		expect(parseAgent(customFile, await fs.readFile(customFile, "utf8"), "project").groups).toEqual([
			"user:frontend",
		]);
	});
});
