import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { AgentToolContext } from "@linxiraos/pi-agent-core";
import { Settings } from "@linxiraos/zeta/config/settings";
import type {
	ExtensionFormDialogResult,
	ExtensionUIContext,
	ExtensionUISelectItem,
} from "@linxiraos/zeta/extensibility/extensions";
import { setAgentDir, __resetDirsFromEnvForTests, removeWithRetries } from "@linxiraos/pi-utils";
import { JsonUserAgentGroupStore, USER_AGENT_GROUP_FILE } from "@linxiraos/zeta/task/agent-groups";
import { parseAgent } from "@linxiraos/zeta/task/agents";
import type { ToolSession } from "@linxiraos/zeta/tools";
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
});
