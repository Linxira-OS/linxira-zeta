/**
 * The board is a Team-mode / explicit opt-in built-in: a default session does
 * not expose it, `--tools board` and `board.enabled` do, and Team mode adds it
 * while active and removes it on exit.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import { createAgentSession, discoverAuthStorage } from "@linxiraos/zeta/sdk";
import type { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { removeSyncWithRetries, Snowflake } from "@linxiraos/pi-utils";
import { BUILTIN_TOOL_HELP } from "../../src/tools/builtin-names";
import { resolveBuiltinToolPlan, type ToolSession } from "../../src/tools/registry";

const BASE_SESSION = (): ToolSession => ({
	cwd: process.cwd(),
	hasUI: false,
	getSessionFile: () => null,
	getSessionSpawns: () => "*",
	settings: Settings.isolated(),
	skipPythonPreflight: true,
});

describe("board tool default", () => {
	test("is declared off and absent from an ordinary session plan", async () => {
		expect(BUILTIN_TOOL_HELP.board.defaultState).toBe("off");
		const plan = await resolveBuiltinToolPlan(BASE_SESSION());
		expect(plan.isAllowed("board")).toBe(false);
		expect(plan.names).not.toContain("board");
	});

	test("an explicit --tools board request builds it without the setting", async () => {
		const plan = await resolveBuiltinToolPlan(BASE_SESSION(), ["board"]);
		expect(plan.isAllowed("board")).toBe(true);
		expect(plan.names).toContain("board");
	});

	test("board.enabled exposes it to an ordinary session", async () => {
		const session = { ...BASE_SESSION(), settings: Settings.isolated({ "board.enabled": true }) };
		const plan = await resolveBuiltinToolPlan(session);
		expect(plan.names).toContain("board");
	});

	test("tools.disabled stays absolute for an explicit request", async () => {
		const session = { ...BASE_SESSION(), settings: Settings.isolated({ "tools.disabled": ["board"] }) };
		const plan = await resolveBuiltinToolPlan(session, ["board"]);
		expect(plan.isAllowed("board")).toBe(false);
		expect(plan.names).not.toContain("board");
	});
});

describe("board tool Team activation", () => {
	let authDir: string;
	let modelRegistry: ModelRegistry;
	let session: AgentSession | undefined;
	const tempDirs: string[] = [];

	beforeEach(async () => {
		authDir = path.join(os.tmpdir(), `pi-board-gating-auth-${Snowflake.next()}`);
		fs.mkdirSync(authDir, { recursive: true });
		modelRegistry = new ModelRegistry(await discoverAuthStorage(authDir));
	});

	afterEach(async () => {
		await session?.dispose();
		session = undefined;
		for (const dir of tempDirs.splice(0)) removeSyncWithRetries(dir);
		modelRegistry.authStorage.close();
		removeSyncWithRetries(authDir);
	});

	async function start(settings: Settings): Promise<AgentSession> {
		const cwd = path.join(os.tmpdir(), `pi-board-gating-${Snowflake.next()}`);
		tempDirs.push(cwd);
		fs.mkdirSync(cwd, { recursive: true });
		const created = await createAgentSession({
			cwd,
			agentDir: cwd,
			modelRegistry,
			sessionManager: SessionManager.inMemory(),
			settings,
			model: getBundledModel("openai", "gpt-4o-mini"),
			disableExtensionDiscovery: true,
			skills: [],
			contextFiles: [],
			promptTemplates: [],
			slashCommands: [],
			enableMCP: false,
			enableLsp: false,
			rules: [],
			workspaceTree: {
				rootPath: cwd,
				rendered: "board-gating-tree-marker/",
				truncated: false,
				totalLines: 1,
				agentsMdFiles: [],
			},
		});
		session = created.session;
		return created.session;
	}

	test("entering Team mode activates board and exit restores the previous set", async () => {
		const live = await start(Settings.isolated());
		expect(live.getEnabledToolNames()).not.toContain("board");

		await live.enterTeamMode();
		expect(live.getEnabledToolNames()).toContain("board");
		expect(live.getActiveToolNames()).toContain("board");

		await live.exitTeamMode();
		expect(live.getEnabledToolNames()).not.toContain("board");
		expect(live.getActiveToolNames()).not.toContain("board");
	});

	test("xd://enable registers and activates board in an ordinary session", async () => {
		const live = await start(Settings.isolated());
		const outcome = await live.enableToolByName("board");
		expect(outcome.enabled).toBe(true);
		expect(live.getEnabledToolNames()).toContain("board");
		expect(live.getToolByName("board")?.name).toBe("board");
	});
});
