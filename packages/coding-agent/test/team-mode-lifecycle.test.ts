/**
 * Team mode lifecycle contracts:
 *
 * - a session journaled `team` enters Team mode on cold resume and on
 *   `/resume` into that session, reusing the persisted pre-Team toolset;
 * - the interactive reconciler (which replaces the agent-session fallback)
 *   is the restore point, and restoring never opens the Team Hub;
 * - `/team on` does not open any overlay, while `/team` and `/team hub` open
 *   the active Team workspace once the mode is on;
 * - `/team off` closes that workspace;
 * - Plan/Goal/Vibe cannot be entered while Team mode is on;
 * - a bare launch resolver only auto-opens the Hub at a Team root/PM workspace
 *   and only without an explicit session choice.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { TempDir } from "@linxiraos/pi-utils";
import { ModelRegistry } from "../src/config/model-registry";
import { resetSettingsForTest, Settings } from "../src/config/settings";
import { InteractiveMode } from "../src/modes/interactive-mode";
import { AgentRegistry, type AgentRef } from "../src/registry/agent-registry";
import { AgentSession } from "../src/session/agent-session";
import { AuthStorage, SqliteAuthCredentialStore } from "../src/session/auth-storage";
import { SessionManager } from "../src/session/session-manager";
import { resolveTeamHubLaunch } from "../src/team/entry";
import { TeamDb } from "../src/team/db";
import { createTools, type ToolSession } from "../src/tools";
import { createTeamTools, createVibeTools } from "../src/tools/vibe";
import { initTheme } from "../src/ui/theme/service";
import { EventBus } from "../src/utils/event-bus";
import { createModeTerminal, type ModeTerminal } from "./helpers/mode-terminal";
import { backendAttachTeamMode } from "../src/backend/attach-commands";

const PREVIOUS_TOOLS = ["read", "edit", "bash"];

interface Harness {
	readonly session: AgentSession;
	readonly mode: InteractiveMode;
	readonly terminal: ModeTerminal;
	dispose(): Promise<void>;
}

describe("Team mode lifecycle", () => {
	let tempDir: TempDir;
	let authStorage: AuthStorage;
	let modelRegistry: ModelRegistry;
	let settings: Settings;
	let harness: Harness | undefined;
	let agentRef: AgentRef;
	const previousMain = AgentRegistry.global().get("Main");

	beforeAll(async () => {
		initTheme();
		tempDir = TempDir.createSync("@pi-team-lifecycle-");
		authStorage = new AuthStorage(new SqliteAuthCredentialStore(new Database(":memory:")));
		modelRegistry = new ModelRegistry(authStorage, path.join(tempDir.path(), "models.yml"));
		agentRef = AgentRegistry.global().register({
			id: "Main",
			displayName: "Main",
			kind: "main",
			status: "idle",
			session: null,
		});
	});

	beforeEach(async () => {
		resetSettingsForTest();
		await Settings.init({ inMemory: true, cwd: tempDir.path() });
		settings = Settings.isolated({});
		// `switchSession` only adopts a target model with configured credentials;
		// this lifecycle test never calls one.
		vi.spyOn(modelRegistry, "hasConfiguredAuth").mockReturnValue(true);
	});

	afterEach(async () => {
		await harness?.dispose();
		harness = undefined;
		vi.restoreAllMocks();
		resetSettingsForTest();
	});

	afterAll(() => {
		if (previousMain) AgentRegistry.global().register(previousMain);
		else AgentRegistry.global().unregister(agentRef.id, agentRef);
		authStorage.close();
		tempDir.removeSync();
	});

	async function makeManager(): Promise<SessionManager> {
		const sessionDir = path.join(tempDir.path(), "sessions");
		return SessionManager.create(tempDir.path(), sessionDir);
	}

	async function startHarness(manager: SessionManager, init = true): Promise<Harness> {
		const model = getBundledModel("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected claude-sonnet-4-5 in the bundled model catalog");
		const toolSession: ToolSession = {
			cwd: tempDir.path(),
			hasUI: false,
			getSessionFile: () => manager.getSessionFile() ?? null,
			getSessionSpawns: () => "*",
			settings,
		};
		const tools = await createTools(toolSession, ["read", "edit", "write", "bash", "todo", "tracking_update"]);
		const toolRegistry = new Map(tools.map(tool => [tool.name, tool]));
		const agent = new Agent({
			initialState: { model, systemPrompt: ["Test"], tools },
		});
		const session = new AgentSession({
			agent,
			sessionManager: manager,
			settings,
			modelRegistry,
			toolRegistry,
			builtInToolNames: tools.map(tool => tool.name),
			createVibeTools: () => createVibeTools(toolSession),
			createTeamTools: () => createTeamTools(toolSession),
		});
		// AgentSession persists through its subscription.
		session.subscribe(() => {});
		const terminal = createModeTerminal({ columns: 120, rows: 40 });
		const mode = new InteractiveMode(
			session,
			"test",
			undefined,
			undefined,
			undefined,
			new EventBus(),
			terminal.frame,
		);
		if (init) await mode.init({ suppressWelcomeIntro: true });
		return {
			session,
			mode,
			terminal,
			async dispose() {
				mode.stop();
				await session.dispose();
				terminal.dispose();
			},
		};
	}

	function teamOverlayRole(mode: InteractiveMode): string | undefined {
		for (const node of mode.shell.surface.layer()) {
			const props: unknown = node.props();
			if (props === null || typeof props !== "object" || !("page" in props)) continue;
			const page: unknown = props.page;
			if (page !== null && typeof page === "object" && "role" in page && typeof page.role === "string") {
				return page.role;
			}
		}
		return undefined;
	}

	function journalMode(manager: SessionManager, mode: string): void {
		manager.appendModeChange(mode, { previousTools: PREVIOUS_TOOLS });
		manager.appendMessage({
			role: "user",
			content: [{ type: "text", text: "continue the team" }],
			timestamp: Date.now(),
		});
		// A brand-new SessionManager writes nothing until an assistant turn exists.
		manager.appendMessage({
			role: "assistant",
			content: [{ type: "text", text: "Team ready" }],
			api: "anthropic-messages",
			provider: "anthropic",
			model: "claude-sonnet-4-5",
			usage: {
				input: 1,
				output: 1,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 2,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "stop",
			timestamp: Date.now(),
		});
	}

	function journalTeam(manager: SessionManager): void {
		journalMode(manager, "team");
	}

	it("restores Team mode on cold resume from the persisted journal entry", async () => {
		const manager = await makeManager();
		journalTeam(manager);
		await manager.flush();
		harness = await startHarness(manager);

		expect(harness.session.getTeamModeState()).toEqual({ enabled: true });
		expect(harness.mode.teamModeEnabled).toBe(true);
		expect(harness.session.getEnabledToolNames()).toContain("vibe_spawn");
		// Cold resume keeps the coding transcript; it must not open the Hub.
		expect(teamOverlayRole(harness.mode)).toBeUndefined();
		expect(harness.session.sessionManager.buildSessionContext().mode).toBe("team");
	});

	it("does not restore the retired Lead mode from a legacy lead journal entry", async () => {
		const manager = await makeManager();
		journalMode(manager, "lead");
		await manager.flush();
		harness = await startHarness(manager);

		expect(harness.session.getPlanModeState()).toBeUndefined();
		expect(harness.session.getVibeModeState()).toBeUndefined();
		expect(harness.session.getGoalModeState()).toBeUndefined();
		expect(harness.session.getTeamModeState()).toBeUndefined();
		expect(harness.mode.planModeEnabled).toBe(false);
		expect(harness.mode.vibeModeEnabled).toBe(false);
		expect(harness.mode.teamModeEnabled).toBe(false);
		const tools = new Set(harness.session.getEnabledToolNames());
		for (const name of ["room_read", "room_post", "secretary", "engineer_skills"]) {
			expect(tools.has(name)).toBe(false);
		}
	});

	it("restores Team mode, tools and journal when switching into a Team session", async () => {
		const sourceManager = await makeManager();
		harness = await startHarness(sourceManager);
		const targetManager = await makeManager();
		journalTeam(targetManager);
		await targetManager.flush();
		const targetPath = targetManager.getSessionFile();
		expect(targetPath).toBeDefined();
		expect(targetManager.buildSessionContext().mode).toBe("team");

		await harness.mode.handleResumeSession(targetPath!);

		expect(harness.session.getTeamModeState()).toEqual({ enabled: true });
		expect(harness.session.getEnabledToolNames()).toContain("vibe_spawn");
		expect(harness.session.sessionManager.getSessionFile()).toBe(targetPath);
		// Explicit resume keeps the coding page: no Team Hub/workspace overlay.
		expect(teamOverlayRole(harness.mode)).toBeUndefined();
		// The restore reuses the persisted pre-Team snapshot, not Team's live set.
		await harness.mode.handleTeamModeCommand(false);
		const restored = new Set(harness.session.getEnabledToolNames());
		for (const name of PREVIOUS_TOOLS) expect(restored.has(name)).toBe(true);
		expect(restored.has("vibe_spawn")).toBe(false);
	});

	it("does not open an overlay on /team on, opens the active workspace on /team and /team hub, and closes it on /team off", async () => {
		harness = await startHarness(await makeManager());
		expect(teamOverlayRole(harness.mode)).toBeUndefined();

		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		expect(harness.mode.teamModeEnabled).toBe(true);
		expect(teamOverlayRole(harness.mode)).toBeUndefined();

		harness.mode.showTeamWorkspace();
		expect(teamOverlayRole(harness.mode)).toBe("zeta.team.workspace");

		// `/team hub` while Team mode is on targets the same live workspace and
		// must not fall back to the legacy database Hub.
		harness.mode.showTeamHub();
		expect(teamOverlayRole(harness.mode)).toBe("zeta.team.workspace");

		expect(await harness.mode.handleTeamModeCommand(false)).toBe(true);
		expect(teamOverlayRole(harness.mode)).toBeUndefined();
	});

	it("refuses Plan, Vibe and Goal entry while Team mode is on", async () => {
		harness = await startHarness(await makeManager());
		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		const warning = vi.spyOn(harness.mode, "showWarning");

		expect(await harness.mode.handlePlanModeCommand()).toBe(false);
		expect(harness.mode.planModeEnabled).toBe(false);
		expect(harness.session.getPlanModeState()).toBeUndefined();

		expect(await harness.mode.handleVibeModeCommand()).toBe(false);
		expect(harness.mode.vibeModeEnabled).toBe(false);
		expect(harness.session.getVibeModeState()).toBeUndefined();

		expect(await harness.mode.handleGoalModeCommand("ship it")).toBe(false);
		expect(harness.mode.goalModeEnabled).toBe(false);

		expect(harness.session.getTeamModeState()).toEqual({ enabled: true });
		expect(warning).toHaveBeenCalledWith("Exit Team mode first.");
	});

	function attachBackend(mode: InteractiveMode, backend: unknown): void {
		Object.assign(mode, { backendAttach: backend });
	}

	function attachedBackend(result: unknown, failure?: Error) {
		return {
			readTeamHub: vi.fn(async () => {
				if (failure) throw failure;
				return result;
			}),
			postTeamRoom: vi.fn(async () => ({ seq: 1 })),
		};
	}

	async function settleHub(): Promise<void> {
		for (let index = 0; index < 100; index += 1) await Promise.resolve();
	}

	/** Put a real legacy Team row behind a marker so a silent local fallback would find it. */
	function writeLocalTeam(cwd: string): { dbPath: string; restore(): void } {
		const markerDir = path.join(cwd, ".zeta");
		fs.mkdirSync(markerDir, { recursive: true });
		fs.writeFileSync(
			path.join(markerDir, "team.json"),
			JSON.stringify({ schemaVersion: 1, kind: "team", teamId: "local-team", name: "Local Team" }),
		);
		const dbPath = path.join(cwd, `legacy-team-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
		const db = new TeamDb(dbPath);
		try {
			db.insertTeam({ id: "local-team", name: "Local Team", rootPath: cwd, createdAt: Date.now() });
		} finally {
			db.close();
		}
		const previous = process.env.ZETA_TEAM_DB;
		process.env.ZETA_TEAM_DB = dbPath;
		return {
			dbPath,
			restore() {
				if (previous === undefined) delete process.env.ZETA_TEAM_DB;
				else process.env.ZETA_TEAM_DB = previous;
				fs.rmSync(markerDir, { recursive: true, force: true });
				fs.rmSync(dbPath, { force: true });
			},
		};
	}

	it("renders the attached backend's live Team instead of a local Team database", async () => {
		harness = await startHarness(await makeManager());
		const local = writeLocalTeam(harness.session.sessionManager.getCwd());
		const snapshot = { teamKey: "backend-team", label: "Backend Team", ownerId: "Main", agents: [], rooms: [] };
		const backend = attachedBackend({ active: true, snapshot });
		try {
			attachBackend(harness.mode, backend);
			harness.mode.teamModeEnabled = true;
			harness.mode.showTeamHub();
			await settleHub();

			expect(backend.readTeamHub).toHaveBeenCalledTimes(1);
			expect(teamOverlayRole(harness.mode)).toBe("zeta.team.workspace");
			expect(harness.mode.shell.overlays.open()).toBe(true);
		} finally {
			local.restore();
		}
	});

	it("refuses the local Team database when the attached backend has no Team", async () => {
		harness = await startHarness(await makeManager());
		const local = writeLocalTeam(harness.session.sessionManager.getCwd());
		const backend = attachedBackend({ active: false, reason: "not-in-team-mode" });
		const warning = vi.spyOn(harness.mode, "showWarning");
		try {
			attachBackend(harness.mode, backend);
			harness.mode.showTeamHub();
			await settleHub();

			expect(backend.readTeamHub).toHaveBeenCalledTimes(1);
			expect(warning).toHaveBeenCalledWith(
				expect.stringContaining("local Super Team database is not this backend's active Team"),
			);
			expect(harness.mode.shell.overlays.open()).toBe(false);
			expect(teamOverlayRole(harness.mode)).toBeUndefined();
		} finally {
			local.restore();
		}
	});

	it("reports an unavailable backend hub instead of showing local Team data", async () => {
		harness = await startHarness(await makeManager());
		const local = writeLocalTeam(harness.session.sessionManager.getCwd());
		const backend = attachedBackend(undefined, new Error("Unknown command type: get_team_hub"));
		const warning = vi.spyOn(harness.mode, "showWarning");
		try {
			attachBackend(harness.mode, backend);
			harness.mode.showTeamHub();
			await settleHub();

			expect(warning).toHaveBeenCalledWith(expect.stringContaining("Could not read the attached backend Team Hub"));
			expect(harness.mode.shell.overlays.open()).toBe(false);
			expect(teamOverlayRole(harness.mode)).toBeUndefined();
		} finally {
			local.restore();
		}
	});
});

describe("bare Team Hub launch policy", () => {
	let dir: TempDir;

	beforeAll(() => {
		dir = TempDir.createSync("@pi-team-entry-");
	});

	afterAll(() => {
		dir.removeSync();
	});

	async function writeTeamRoot(): Promise<string> {
		const root = path.join(dir.path(), "team");
		await Bun.write(
			path.join(root, ".zeta", "team.json"),
			JSON.stringify({ schemaVersion: 1, kind: "team", teamId: "linxira", name: "Linxira" }),
		);
		return root;
	}

	it("opens the Hub only for a bare interactive launch at a Team root", async () => {
		const root = await writeTeamRoot();
		expect(
			await resolveTeamHubLaunch({ interactive: true, explicitSession: false, backend: false, cwd: root }),
		).toMatchObject({ kind: "team-root", teamId: "linxira" });
		expect(
			await resolveTeamHubLaunch({ interactive: true, explicitSession: true, backend: false, cwd: root }),
		).toBeUndefined();
		expect(
			await resolveTeamHubLaunch({ interactive: true, explicitSession: false, backend: true, cwd: root }),
		).toBeUndefined();
		expect(
			await resolveTeamHubLaunch({ interactive: false, explicitSession: false, backend: false, cwd: root }),
		).toBeUndefined();
	});

	it("opens the Hub at a PM workspace, but not in an ordinary child directory", async () => {
		const root = await writeTeamRoot();
		const pmRoot = path.join(root, "pms", "ada");
		await Bun.write(
			path.join(pmRoot, ".zeta", "pm.json"),
			JSON.stringify({ schemaVersion: 1, kind: "pm", teamId: "linxira", pmId: "ada", name: "Ada" }),
		);
		expect(
			await resolveTeamHubLaunch({ interactive: true, explicitSession: false, backend: false, cwd: pmRoot }),
		).toMatchObject({ kind: "pm-root", pmId: "ada" });

		const ordinary = path.join(root, "notes");
		await Bun.write(path.join(ordinary, "todo.md"), "notes");
		expect(
			await resolveTeamHubLaunch({ interactive: true, explicitSession: false, backend: false, cwd: ordinary }),
		).toBeUndefined();
	});
});

describe("attach Team mode routing", () => {
	it("routes /team and /team on|off to the backend and keeps hub browsing local", () => {
		expect(backendAttachTeamMode("/team")).toBe("enter");
		expect(backendAttachTeamMode("/team on")).toBe("enter");
		expect(backendAttachTeamMode("/team off")).toBe("exit");
		expect(backendAttachTeamMode("/team hub")).toBeUndefined();
		expect(backendAttachTeamMode("/plan")).toBeUndefined();
	});
});
