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
 * - Team entry classifies the PM-free base/worker worktree layout.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import { Database } from "bun:sqlite";
import * as fs from "node:fs/promises";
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
import { TEAM_MODE_CONTEXT_MESSAGE_TYPE } from "../src/session/messages";
import { SessionManager } from "../src/session/session-manager";
import { resolveTeamEntry } from "../src/team/entry";
import { createTools, type ToolSession } from "../src/tools";
import { cfgBoardEnabled, cfgTrackingEnabled } from "../src/tools/settings";
import { createTeamTools, createVibeTools } from "../src/tools/vibe";
import { initTheme } from "../src/ui/theme/service";
import { EventBus } from "../src/utils/event-bus";
import { VibeSessionRegistry } from "../src/vibe/runtime";
import { isActiveTeamScope, snapshot as readTeamSnapshot } from "../src/vibe/team-rooms";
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
		VibeSessionRegistry.resetGlobalForTests();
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
		VibeSessionRegistry.resetGlobalForTests();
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

	function journalTeam(manager: SessionManager): void {
		manager.appendModeChange("team", { previousTools: PREVIOUS_TOOLS });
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

	function currentTeamScope(session: AgentSession) {
		const manager = session.sessionManager;
		const parentSessionFile = manager.getSessionFile();
		if (!parentSessionFile) throw new Error("Expected a Team parent session file");
		return { ownerId: "Main", parentSessionId: manager.getSessionId(), parentSessionFile };
	}

	function appendTeamContext(session: AgentSession): void {
		session.agent.state.messages.push({
			role: "custom",
			customType: TEAM_MODE_CONTEXT_MESSAGE_TYPE,
			content: [{ type: "text", text: "team directive" }],
			display: false,
			timestamp: Date.now(),
		} as never);
	}

	function hasTeamContext(session: AgentSession): boolean {
		return session.agent.state.messages.some(
			message => message.role === "custom" && message.customType === TEAM_MODE_CONTEXT_MESSAGE_TYPE,
		);
	}

	it("journals the applied main identity layers with the team mode change", async () => {
		const marker = path.join(tempDir.path(), ".zeta", "team.json");
		await Bun.write(marker, JSON.stringify({ schemaVersion: 1, kind: "team", teamId: "journal", name: "Journal" }));
		try {
			harness = await startHarness(await makeManager());
			expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
			const entry = harness.session.sessionManager
				.getEntries()
				.findLast(candidate => candidate.type === "mode_change" && candidate.mode === "team");
			const data =
				entry?.type === "mode_change"
					? (entry.data as { identity?: { applied?: string; layers?: unknown[] } } | undefined)
					: undefined;
			// Layers come from the isolated test agent dir; the scope layer always applies.
			expect(data?.identity?.applied).toContain("assignment-scope@sha256:");
			expect(data?.identity?.layers).toHaveLength(5);
		} finally {
			await fs.rm(path.join(tempDir.path(), ".zeta"), { recursive: true, force: true });
		}
	});

	it("keeps a team transcript without identity metadata readable", async () => {
		const manager = await makeManager();
		// A transcript written before layer metadata existed.
		journalTeam(manager);
		await manager.flush();
		harness = await startHarness(manager);
		const entry = manager.getEntries().find(candidate => candidate.type === "mode_change");
		expect((entry?.data as { identity?: unknown } | undefined)?.identity).toBeUndefined();
		expect(harness.session.getTeamModeState()).toEqual({ enabled: true });
		expect(manager.buildSessionContext().mode).toBe("team");
	});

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

	it("exits Team mode after a committed compaction rotates the transcript segment", async () => {
		harness = await startHarness(await makeManager());
		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		harness.session.sessionManager.appendMessage({
			role: "assistant",
			content: [{ type: "text", text: "team work" }],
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
		await harness.session.flushToDisk();
		const before = harness.session.sessionManager.getSessionFile();
		const beforeScope = currentTeamScope(harness.session);
		const segmented = harness.session.sessionManager.segmentAfterCompaction();
		expect(segmented).toBeDefined();
		expect(segmented).not.toBe(before);

		expect(await harness.mode.handleTeamModeCommand(false)).toBe(true);
		expect(harness.session.getTeamModeState()).toBeUndefined();
		expect(harness.mode.teamModeEnabled).toBe(false);
		expect(harness.session.sessionManager.buildSessionContext().mode).toBe("none");
		expect(harness.session.getEnabledToolNames()).not.toContain("vibe_spawn");
		expect(harness.session.getActiveToolNames()).not.toContain("vibe_spawn");
		expect(harness.session.getAllToolNames()).not.toContain("team_config");
		expect(harness.session.getEnabledToolNames()).not.toContain("team_config");
		expect(cfgTrackingEnabled.get(settings)).toBe(false);
		expect(cfgBoardEnabled.get(settings)).toBe(false);
		expect(isActiveTeamScope(beforeScope)).toBe(false);
	});

	it("persists worker tombstones after segment rotation and exits Team mode", async () => {
		const manager = await makeManager();
		harness = await startHarness(manager);
		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		harness.session.sessionManager.appendMessage({
			role: "assistant",
			content: [{ type: "text", text: "team worker work" }],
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
		await harness.session.flushToDisk();
		const parentFile = harness.session.sessionManager.getSessionFile();
		if (!parentFile) throw new Error("Expected parent session file");
		const parentSessionId = harness.session.sessionManager.getSessionId();
		const workerDir = parentFile.slice(0, -6);
		await Bun.write(path.join(workerDir, ".probe"), "");
		const childManager = SessionManager.create(tempDir.path(), workerDir);
		const childFile = childManager.getSessionFile();
		if (!childFile) throw new Error("Expected child session file");
		await childManager.ensureOnDisk();
		await childManager.close();
		const workerId = path.basename(childFile, ".jsonl");
		const registry = VibeSessionRegistry.global();
		registry.registerRecordForTests({
			id: workerId,
			ownerId: "Main",
			parentSessionId,
			parentSessionFile: parentFile,
			childSessionFile: childFile,
			state: "running",
		});
		const before = manager.getSessionFile();
		const segmented = manager.segmentAfterCompaction();
		expect(segmented).toBeDefined();
		expect(segmented).not.toBe(before);

		expect(await harness.mode.handleTeamModeCommand(false)).toBe(true);
		expect(harness.session.getTeamModeState()).toBeUndefined();
		expect(manager.buildSessionContext().mode).toBe("none");
		const workers = registry.view({ ownerId: "Main", parentSessionId, parentSessionFile: parentFile });
		expect(workers.find(worker => worker.id === workerId)?.state).toBe("dead");
		const tombstone = manager.getEntries().find(entry => {
			if (entry.type !== "custom" || entry.customType !== "vibe-session-lifecycle") return false;
			const data = entry.data as { action?: string; id?: string; reason?: string } | undefined;
			return data?.action === "tombstone" && data.id === workerId && data.reason === "mode-exit";
		});
		expect(tombstone).toBeDefined();
	});

	it("exits Team mode when worker teardown fails, reports the error, and allows re-entry", async () => {
		harness = await startHarness(await makeManager());
		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		const scope = currentTeamScope(harness.session);
		expect(isActiveTeamScope(scope)).toBe(true);
		expect(cfgTrackingEnabled.get(settings)).toBe(true);
		expect(cfgBoardEnabled.get(settings)).toBe(true);
		appendTeamContext(harness.session);
		const registry = VibeSessionRegistry.global();
		const killAll = vi.spyOn(registry, "killAll").mockRejectedValueOnce(new Error("tombstone write failed"));
		const error = vi.spyOn(harness.mode, "showError");
		expect(await harness.mode.handleTeamModeCommand(false)).toBe(false);
		expect(error).toHaveBeenCalledWith(expect.stringContaining("tombstone write failed"));
		expect(harness.session.getTeamModeState()).toBeUndefined();
		expect(harness.mode.teamModeEnabled).toBe(false);
		expect(harness.session.getEnabledToolNames()).not.toContain("vibe_spawn");
		expect(harness.session.getActiveToolNames()).not.toContain("vibe_spawn");
		expect(harness.session.getEnabledToolNames()).not.toContain("team_config");
		expect(harness.session.getAllToolNames()).not.toContain("team_config");
		expect(hasTeamContext(harness.session)).toBe(false);
		expect(harness.session.sessionManager.buildSessionContext().mode).toBe("none");
		expect(isActiveTeamScope(scope)).toBe(false);
		expect(cfgTrackingEnabled.get(settings)).toBe(false);
		expect(cfgBoardEnabled.get(settings)).toBe(false);
		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		expect(harness.session.getTeamModeState()).toEqual({ enabled: true });
		expect(killAll).toHaveBeenCalledTimes(1);
	});

	it("exits Team mode when aborting the active turn fails, then allows re-entry", async () => {
		harness = await startHarness(await makeManager());
		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		const scope = currentTeamScope(harness.session);
		expect(isActiveTeamScope(scope)).toBe(true);
		expect(cfgTrackingEnabled.get(settings)).toBe(true);
		expect(cfgBoardEnabled.get(settings)).toBe(true);
		appendTeamContext(harness.session);
		harness.session.agent.state.isStreaming = true;
		const abort = vi.spyOn(harness.session, "abort").mockRejectedValueOnce(new Error("abort failed"));
		const error = vi.spyOn(harness.mode, "showError");

		expect(await harness.mode.handleTeamModeCommand(false)).toBe(false);

		expect(abort).toHaveBeenCalledTimes(1);
		expect(error).toHaveBeenCalledWith(expect.stringContaining("abort failed"));
		expect(harness.session.getTeamModeState()).toBeUndefined();
		expect(harness.mode.teamModeEnabled).toBe(false);
		expect(harness.session.getEnabledToolNames()).not.toContain("vibe_spawn");
		expect(harness.session.getActiveToolNames()).not.toContain("vibe_spawn");
		expect(harness.session.getEnabledToolNames()).not.toContain("team_config");
		expect(harness.session.getAllToolNames()).not.toContain("team_config");
		expect(hasTeamContext(harness.session)).toBe(false);
		expect(harness.session.sessionManager.buildSessionContext().mode).toBe("none");
		expect(isActiveTeamScope(scope)).toBe(false);
		expect(cfgTrackingEnabled.get(settings)).toBe(false);
		expect(cfgBoardEnabled.get(settings)).toBe(false);

		harness.session.agent.state.isStreaming = false;
		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		expect(harness.session.getTeamModeState()).toEqual({ enabled: true });
	});

	it("exits Team mode through the backend mode_exit path when aborting fails", async () => {
		harness = await startHarness(await makeManager());
		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		const scope = currentTeamScope(harness.session);
		harness.session.agent.state.isStreaming = true;
		vi.spyOn(harness.session, "abort").mockRejectedValueOnce(new Error("backend abort failed"));

		await expect(harness.session.exitMode("team")).rejects.toThrow("backend abort failed");
		expect(harness.session.getTeamModeState()).toBeUndefined();
		expect(harness.session.getEnabledToolNames()).not.toContain("vibe_spawn");
		expect(harness.session.getActiveToolNames()).not.toContain("vibe_spawn");
		expect(harness.session.sessionManager.buildSessionContext().mode).toBe("none");
		expect(isActiveTeamScope(scope)).toBe(false);
	});

	it("exits Team mode when restoring the pre-Team toolset fails, removing Team tools", async () => {
		harness = await startHarness(await makeManager());
		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		const scope = currentTeamScope(harness.session);
		const restore = vi
			.spyOn(harness.session, "deactivateTeamTools")
			.mockRejectedValueOnce(new Error("tool restore failed"));
		const error = vi.spyOn(harness.mode, "showError");

		expect(await harness.mode.handleTeamModeCommand(false)).toBe(false);

		expect(restore).toHaveBeenCalledTimes(1);
		expect(error).toHaveBeenCalledWith(expect.stringContaining("tool restore failed"));
		expect(harness.session.getTeamModeState()).toBeUndefined();
		expect(harness.mode.teamModeEnabled).toBe(false);
		expect(harness.session.getEnabledToolNames()).not.toContain("vibe_spawn");
		expect(harness.session.getActiveToolNames()).not.toContain("vibe_spawn");
		expect(harness.session.getEnabledToolNames()).not.toContain("team_config");
		expect(harness.session.getAllToolNames()).not.toContain("team_config");
		expect(harness.session.sessionManager.buildSessionContext().mode).toBe("none");
		expect(isActiveTeamScope(scope)).toBe(false);
		expect(cfgTrackingEnabled.get(settings)).toBe(false);
		expect(cfgBoardEnabled.get(settings)).toBe(false);
		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
	});

	it("retries worker teardown on re-entry after scope persistence fails", async () => {
		harness = await startHarness(await makeManager());
		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		const scope = currentTeamScope(harness.session);
		const manager = harness.session.sessionManager;
		const atomic = vi
			.spyOn(manager, "appendEntriesAtomically")
			.mockRejectedValueOnce(new Error("tombstone write failed"));
		const registry = VibeSessionRegistry.global();
		const killAll = vi.spyOn(registry, "killAll");
		const error = vi.spyOn(harness.mode, "showError");

		expect(await harness.mode.handleTeamModeCommand(false)).toBe(false);

		expect(atomic).toHaveBeenCalled();
		expect(error).toHaveBeenCalledWith(expect.stringContaining("tombstone write failed"));
		expect(harness.session.getTeamModeState()).toBeUndefined();
		expect(harness.session.getEnabledToolNames()).not.toContain("vibe_spawn");
		expect(harness.session.getActiveToolNames()).not.toContain("vibe_spawn");
		expect(harness.session.sessionManager.buildSessionContext().mode).toBe("none");
		expect(isActiveTeamScope(scope)).toBe(false);
		expect(cfgTrackingEnabled.get(settings)).toBe(false);
		expect(cfgBoardEnabled.get(settings)).toBe(false);
		expect(registry.hasFailedModeExit(scope)).toBe(true);

		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		expect(harness.session.getTeamModeState()).toEqual({ enabled: true });
		expect(killAll).toHaveBeenCalledTimes(2);
		expect(registry.hasFailedModeExit(scope)).toBe(false);
	});

	it("retries a failed Team exit after a segment rotation instead of leaking the worker", async () => {
		harness = await startHarness(await makeManager());
		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		const manager = harness.session.sessionManager;
		const parentFile = manager.getSessionFile();
		if (!parentFile) throw new Error("Expected a Team parent session file");
		const parentSessionId = manager.getSessionId();
		const workerDir = parentFile.slice(0, -6);
		await Bun.write(path.join(workerDir, ".probe"), "");
		const childManager = SessionManager.create(tempDir.path(), workerDir);
		const childFile = childManager.getSessionFile();
		if (!childFile) throw new Error("Expected a worker session file");
		await childManager.ensureOnDisk();
		await childManager.close();
		const workerId = path.basename(childFile, ".jsonl");
		const registry = VibeSessionRegistry.global();
		registry.registerRecordForTests({
			id: workerId,
			ownerId: "Main",
			parentSessionId,
			parentSessionFile: parentFile,
			childSessionFile: childFile,
			state: "running",
		});
		const scope = { ownerId: "Main", parentSessionId, parentSessionFile: parentFile };

		vi.spyOn(manager, "appendEntriesAtomically").mockRejectedValueOnce(new Error("tombstone write failed"));
		expect(await harness.mode.handleTeamModeCommand(false)).toBe(false);
		expect(harness.session.getTeamModeState()).toBeUndefined();
		expect(registry.hasFailedModeExit(scope)).toBe(true);
		expect(registry.view(scope).find(worker => worker.id === workerId)?.state).toBe("running");

		// A compaction after the failed exit rotates the transcript; the failed
		// teardown is anchored to the conversation, not to the mutable file, so
		// re-entry must still retry it against the new segment.
		const rotated = manager.segmentAfterCompaction();
		expect(rotated).toBeDefined();
		expect(rotated).not.toBe(parentFile);

		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		expect(harness.session.getTeamModeState()).toEqual({ enabled: true });
		expect(registry.hasFailedModeExit(scope)).toBe(false);
		expect(registry.view(scope).find(worker => worker.id === workerId)?.state).toBe("dead");
		const tombstone = manager.getEntries().find(entry => {
			if (entry.type !== "custom" || entry.customType !== "vibe-session-lifecycle") return false;
			const data = entry.data as { action?: string; id?: string; reason?: string } | undefined;
			return data?.action === "tombstone" && data.id === workerId && data.reason === "mode-exit";
		});
		expect(tombstone).toBeDefined();
		expect(await harness.mode.handleTeamModeCommand(false)).toBe(true);
		expect(manager.buildSessionContext().mode).toBe("none");
	});

	it("defers compaction segment rotation until Team mode exits and rotates afterwards", async () => {
		const manager = await makeManager();
		journalTeam(manager);
		for (let index = 0; index < 3; index++) {
			manager.appendMessage({
				role: "user",
				content: [{ type: "text", text: `team follow-up ${index}` }],
				timestamp: Date.now() + index * 2,
			});
			manager.appendMessage({
				role: "assistant",
				content: [{ type: "text", text: `team answer ${index}` }],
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
				timestamp: Date.now() + index * 2 + 1,
			});
		}
		await manager.flush();
		const extensionRunner = {
			hasHandlers: (type: string) => type === "session_before_compact",
			emit: async (event: { type: string; preparation?: { firstKeptEntryId?: string; tokensBefore?: number } }) => {
				if (event.type !== "session_before_compact" || !event.preparation) return undefined;
				return {
					compaction: {
						summary: "compacted during Team",
						firstKeptEntryId: event.preparation.firstKeptEntryId,
						tokensBefore: event.preparation.tokensBefore,
					},
				};
			},
			emitBeforeAgentStart: async () => undefined,
		};
		const model = getBundledModel("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected claude-sonnet-4-5 in the bundled model catalog");
		const compactionSettings = Settings.isolated({ "compaction.keepRecentTokens": 1 });
		const toolSession: ToolSession = {
			cwd: tempDir.path(),
			hasUI: false,
			getSessionFile: () => manager.getSessionFile() ?? null,
			getSessionSpawns: () => "*",
			settings: compactionSettings,
		};
		const tools = await createTools(toolSession, ["read", "edit", "write", "bash", "todo", "tracking_update"]);
		const session = new AgentSession({
			agent: new Agent({ initialState: { model, systemPrompt: ["Test"], tools } }),
			sessionManager: manager,
			settings: compactionSettings,
			modelRegistry,
			toolRegistry: new Map(tools.map(tool => [tool.name, tool])),
			builtInToolNames: tools.map(tool => tool.name),
			createVibeTools: () => createVibeTools(toolSession),
			createTeamTools: () => createTeamTools(toolSession),
			extensionRunner: extensionRunner as never,
		});
		session.subscribe(() => {});
		try {
			await session.enterTeamMode();
			expect(session.getTeamModeState()).toEqual({ enabled: true });
			const before = manager.getSessionFile();
			expect(before).toBeDefined();
			await session.compact();
			expect(manager.getSessionFile()).toBe(before);

			await session.exitTeamMode();
			expect(session.getTeamModeState()).toBeUndefined();
			expect(manager.getSessionFile()).not.toBe(before);
			expect(manager.buildSessionContext().mode).toBe("none");
		} finally {
			await session.dispose();
		}
	});

	it("rotates the deferred segment after a failed Team exit and retries the teardown on re-entry", async () => {
		const manager = await makeManager();
		journalTeam(manager);
		for (let index = 0; index < 3; index++) {
			manager.appendMessage({
				role: "user",
				content: [{ type: "text", text: `team failed-exit ${index}` }],
				timestamp: Date.now() + index * 2,
			});
			manager.appendMessage({
				role: "assistant",
				content: [{ type: "text", text: `team failed-exit answer ${index}` }],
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
				timestamp: Date.now() + index * 2 + 1,
			});
		}
		await manager.flush();
		const extensionRunner = {
			hasHandlers: (type: string) => type === "session_before_compact",
			emit: async (event: { type: string; preparation?: { firstKeptEntryId?: string; tokensBefore?: number } }) => {
				if (event.type !== "session_before_compact" || !event.preparation) return undefined;
				return {
					compaction: {
						summary: "compacted before failed Team exit",
						firstKeptEntryId: event.preparation.firstKeptEntryId,
						tokensBefore: event.preparation.tokensBefore,
					},
				};
			},
			emitBeforeAgentStart: async () => undefined,
		};
		const model = getBundledModel("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected claude-sonnet-4-5 in the bundled model catalog");
		const compactionSettings = Settings.isolated({ "compaction.keepRecentTokens": 1 });
		const toolSession: ToolSession = {
			cwd: tempDir.path(),
			hasUI: false,
			getSessionFile: () => manager.getSessionFile() ?? null,
			getSessionSpawns: () => "*",
			settings: compactionSettings,
		};
		const tools = await createTools(toolSession, ["read", "edit", "write", "bash", "todo", "tracking_update"]);
		const session = new AgentSession({
			agent: new Agent({ initialState: { model, systemPrompt: ["Test"], tools } }),
			sessionManager: manager,
			settings: compactionSettings,
			modelRegistry,
			toolRegistry: new Map(tools.map(tool => [tool.name, tool])),
			builtInToolNames: tools.map(tool => tool.name),
			createVibeTools: () => createVibeTools(toolSession),
			createTeamTools: () => createTeamTools(toolSession),
			extensionRunner: extensionRunner as never,
		});
		session.subscribe(() => {});
		try {
			await session.enterTeamMode();
			expect(session.getTeamModeState()).toEqual({ enabled: true });
			const before = manager.getSessionFile();
			if (!before) throw new Error("Expected a Team parent session file");
			const parentSessionId = manager.getSessionId();
			const workerDir = before.slice(0, -6);
			await Bun.write(path.join(workerDir, ".probe"), "");
			const childManager = SessionManager.create(tempDir.path(), workerDir);
			const childFile = childManager.getSessionFile();
			if (!childFile) throw new Error("Expected a worker session file");
			await childManager.ensureOnDisk();
			await childManager.close();
			const workerId = path.basename(childFile, ".jsonl");
			const registry = VibeSessionRegistry.global();
			registry.registerRecordForTests({
				id: workerId,
				ownerId: "Main",
				parentSessionId,
				parentSessionFile: before,
				childSessionFile: childFile,
				state: "running",
			});
			const scope = { ownerId: "Main", parentSessionId, parentSessionFile: before };

			await session.compact();
			expect(manager.getSessionFile()).toBe(before);
			vi.spyOn(manager, "appendEntriesAtomically").mockRejectedValueOnce(new Error("tombstone write failed"));
			await expect(session.exitTeamMode()).rejects.toThrow("tombstone write failed");

			expect(session.getTeamModeState()).toBeUndefined();
			const rotated = manager.getSessionFile();
			expect(rotated).not.toBe(before);
			expect(manager.buildSessionContext().mode).toBe("none");
			expect(registry.hasFailedModeExit(scope)).toBe(true);

			await session.enterTeamMode();
			expect(session.getTeamModeState()).toEqual({ enabled: true });
			expect(registry.hasFailedModeExit(scope)).toBe(false);
			expect(registry.view(scope).find(worker => worker.id === workerId)?.state).toBe("dead");
			const tombstone = manager.getEntries().find(entry => {
				if (entry.type !== "custom" || entry.customType !== "vibe-session-lifecycle") return false;
				const data = entry.data as { action?: string; id?: string; reason?: string } | undefined;
				return data?.action === "tombstone" && data.id === workerId && data.reason === "mode-exit";
			});
			expect(tombstone).toBeDefined();
			await session.exitTeamMode();
			expect(manager.buildSessionContext().mode).toBe("none");
		} finally {
			await session.dispose();
		}
	});

	it("persists one mode_change none per Team exit", async () => {
		harness = await startHarness(await makeManager());
		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		const manager = harness.session.sessionManager;
		const countNone = () =>
			manager.getEntries().filter(entry => entry.type === "mode_change" && entry.mode === "none").length;
		const before = countNone();
		expect(await harness.mode.handleTeamModeCommand(false)).toBe(true);
		expect(harness.session.getTeamModeState()).toBeUndefined();
		expect(countNone() - before).toBe(1);
	});

	it("exits Vibe mode after a committed compaction rotates the transcript segment", async () => {
		harness = await startHarness(await makeManager());
		await harness.mode.handleVibeModeCommand();
		expect(harness.mode.vibeModeEnabled).toBe(true);
		harness.session.sessionManager.appendMessage({
			role: "assistant",
			content: [{ type: "text", text: "vibe work" }],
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
		await harness.session.flushToDisk();
		const before = harness.session.sessionManager.getSessionFile();
		const segmented = harness.session.sessionManager.segmentAfterCompaction();
		expect(segmented).toBeDefined();
		expect(segmented).not.toBe(before);

		await expect(harness.mode.handleVibeModeCommand()).resolves.toBe(false);
		expect(harness.mode.vibeModeEnabled).toBe(false);
		expect(harness.session.getVibeModeState()).toBeUndefined();
		expect(harness.session.sessionManager.buildSessionContext().mode).toBe("none");
	});

	it("tombstones a Vibe worker after a segment rotation and writes one mode exit", async () => {
		harness = await startHarness(await makeManager());
		await harness.mode.handleVibeModeCommand();
		expect(harness.mode.vibeModeEnabled).toBe(true);
		const manager = harness.session.sessionManager;
		const parentFile = manager.getSessionFile();
		if (!parentFile) throw new Error("Expected a Vibe parent session file");
		const parentSessionId = manager.getSessionId();
		const workerDir = parentFile.slice(0, -6);
		await Bun.write(path.join(workerDir, ".probe"), "");
		const childManager = SessionManager.create(tempDir.path(), workerDir);
		const childFile = childManager.getSessionFile();
		if (!childFile) throw new Error("Expected a worker session file");
		await childManager.ensureOnDisk();
		await childManager.close();
		const workerId = path.basename(childFile, ".jsonl");
		const registry = VibeSessionRegistry.global();
		registry.registerRecordForTests({
			id: workerId,
			ownerId: "Main",
			parentSessionId,
			parentSessionFile: parentFile,
			childSessionFile: childFile,
			state: "running",
		});
		manager.appendMessage({
			role: "assistant",
			content: [{ type: "text", text: "vibe worker work" }],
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
		await harness.session.flushToDisk();
		const before = manager.getSessionFile();
		expect(manager.segmentAfterCompaction()).not.toBe(before);
		const noneBefore = manager
			.getEntries()
			.filter(entry => entry.type === "mode_change" && entry.mode === "none").length;

		await expect(harness.mode.handleVibeModeCommand()).resolves.toBe(false);
		expect(harness.session.getVibeModeState()).toBeUndefined();
		expect(harness.session.getEnabledToolNames()).not.toContain("vibe_spawn");
		expect(manager.buildSessionContext().mode).toBe("none");
		expect(
			registry
				.view({ ownerId: "Main", parentSessionId, parentSessionFile: parentFile })
				.find(worker => worker.id === workerId)?.state,
		).toBe("dead");
		const tombstones = manager.getEntries().filter(entry => {
			if (entry.type !== "custom" || entry.customType !== "vibe-session-lifecycle") return false;
			const data = entry.data as { action?: string; id?: string; reason?: string } | undefined;
			return data?.action === "tombstone" && data.id === workerId && data.reason === "mode-exit";
		});
		expect(tombstones).toHaveLength(1);
		expect(
			manager.getEntries().filter(entry => entry.type === "mode_change" && entry.mode === "none").length -
				noneBefore,
		).toBe(1);
	});

	it("re-anchors Team mode after a whole-session fork so /team off persists on the new session", async () => {
		harness = await startHarness(await makeManager());
		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		harness.session.sessionManager.appendMessage({
			role: "user",
			content: "keep collaborating",
			timestamp: Date.now(),
		});
		await harness.session.flushToDisk();
		const originalId = harness.session.sessionManager.getSessionId();
		const originalFile = harness.session.sessionManager.getSessionFile();
		const forked = await harness.session.fork();
		expect(forked).toBe(true);
		expect(harness.session.sessionManager.getSessionId()).not.toBe(originalId);
		expect(harness.session.sessionManager.getSessionFile()).not.toBe(originalFile);
		// The forked transcript carries `mode_change: team`; Team mode must be
		// re-anchored to its new owner scope instead of keeping the source scope.
		expect(harness.session.getTeamModeState()).toEqual({ enabled: true });
		expect(harness.mode.teamModeEnabled).toBe(true);

		expect(await harness.mode.handleTeamModeCommand(false)).toBe(true);
		expect(harness.session.getTeamModeState()).toBeUndefined();
		expect(harness.mode.teamModeEnabled).toBe(false);
		expect(harness.session.sessionManager.buildSessionContext().mode).toBe("none");
	});

	it("refuses relocating a Team-mode session while keeping /team off working", async () => {
		harness = await startHarness(await makeManager());
		const targetDir = path.join(tempDir.path(), "moved-team");
		await Bun.write(path.join(targetDir, "marker.txt"), "target");
		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		const sessionFile = harness.session.sessionManager.getSessionFile();
		const warning = vi.spyOn(harness.mode, "showWarning");

		await expect(harness.session.moveSession(targetDir)).rejects.toThrow(
			"Cannot move the session while Team mode is active. Exit Team mode first.",
		);
		await harness.mode.handleMoveCommand(targetDir);
		expect(warning).toHaveBeenCalledWith("Exit Team mode first.");
		expect(harness.session.sessionManager.getSessionFile()).toBe(sessionFile);

		expect(await harness.mode.handleTeamModeCommand(false)).toBe(true);
		expect(harness.session.getTeamModeState()).toBeUndefined();
	});

	it("refuses new/drop/fork while Team mode is active and keeps /clear working", async () => {
		harness = await startHarness(await makeManager());
		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		harness.session.sessionManager.appendMessage({
			role: "user",
			content: "team context",
			timestamp: Date.now(),
		});
		await harness.session.flushToDisk();
		const sessionFile = harness.session.sessionManager.getSessionFile();
		const sessionId = harness.session.sessionManager.getSessionId();
		const warning = vi.spyOn(harness.mode, "showWarning");

		await expect(harness.session.newSession()).rejects.toThrow("Exit Team mode first");
		await expect(harness.session.newSession({ drop: true })).rejects.toThrow("Exit Team mode first");
		await expect(harness.session.moveSession(path.join(tempDir.path(), "other-project"))).rejects.toThrow(
			"Exit Team mode first",
		);
		expect(harness.session.sessionManager.getSessionFile()).toBe(sessionFile);
		expect(harness.session.sessionManager.getSessionId()).toBe(sessionId);
		expect(harness.session.getTeamModeState()).toEqual({ enabled: true });

		await expect(harness.mode.handleClearCommand()).resolves.toBeUndefined();
		await expect(harness.mode.handleNewCommand()).resolves.toBeUndefined();
		await expect(harness.mode.handleForkCommand()).resolves.toBeUndefined();
		await expect(harness.mode.handleDeleteCommand(true)).resolves.toBeUndefined();
		await expect(harness.mode.handleMoveCommand(path.join(tempDir.path(), "other-project"))).resolves.toBeUndefined();
		expect(warning).toHaveBeenCalledTimes(5);
		expect(warning).toHaveBeenCalledWith("Exit Team mode first.");
		expect(harness.session.getTeamModeState()).toEqual({ enabled: true });
		expect(harness.session.sessionManager.getSessionFile()).toBe(sessionFile);

		warning.mockClear();
		await harness.mode.handleResetContextCommand();
		expect(warning).not.toHaveBeenCalled();
		expect(harness.session.getTeamModeState()).toEqual({ enabled: true });
	});

	it("retires the departed Team scope when a fork re-anchors Team mode", async () => {
		harness = await startHarness(await makeManager());
		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		harness.session.sessionManager.appendMessage({
			role: "user",
			content: "keep collaborating",
			timestamp: Date.now(),
		});
		await harness.session.flushToDisk();
		const manager = harness.session.sessionManager;
		const parentSessionFile = manager.getSessionFile();
		if (!parentSessionFile) throw new Error("Expected parent session file");
		const scope = {
			ownerId: "Main",
			parentSessionId: manager.getSessionId(),
			parentSessionFile,
		};
		const registry = VibeSessionRegistry.global();
		registry.registerRecordForTests({
			id: "forked-out-worker",
			ownerId: "Main",
			parentSessionId: scope.parentSessionId,
			parentSessionFile,
			state: "running",
		});
		await registry.syncTeamMembers(scope);
		expect(readTeamSnapshot(scope).team.members.map(member => member.agentId)).toContain("forked-out-worker");
		expect(isActiveTeamScope(scope)).toBe(true);

		expect(await harness.session.fork()).toBe(true);
		expect(harness.session.getTeamModeState()).toEqual({ enabled: true });
		const retired = registry.view(scope).find(worker => worker.id === "forked-out-worker");
		expect(retired).toMatchObject({ id: "forked-out-worker", state: "dead" });
		expect(isActiveTeamScope(scope)).toBe(false);
		expect(await harness.mode.handleTeamModeCommand(false)).toBe(true);
		expect(harness.session.sessionManager.buildSessionContext().mode).toBe("none");
	});

	it("exits Team mode and retires room admission when the session is disposed", async () => {
		harness = await startHarness(await makeManager());
		expect(await harness.mode.handleTeamModeCommand(true)).toBe(true);
		harness.session.sessionManager.appendMessage({
			role: "user",
			content: "team before dispose",
			timestamp: Date.now(),
		});
		await harness.session.flushToDisk();
		const manager = harness.session.sessionManager;
		const parentSessionFile = manager.getSessionFile();
		if (!parentSessionFile) throw new Error("Expected parent session file");
		const scope = {
			ownerId: "Main",
			parentSessionId: manager.getSessionId(),
			parentSessionFile,
		};
		expect(isActiveTeamScope(scope)).toBe(true);

		await harness.session.dispose();

		expect(harness.session.getTeamModeState()).toBeUndefined();
		expect(isActiveTeamScope(scope)).toBe(false);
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

	it("renders the attached backend's live Team", async () => {
		harness = await startHarness(await makeManager());
		const snapshot = { teamKey: "backend-team", label: "Backend Team", ownerId: "Main", agents: [], rooms: [] };
		const backend = attachedBackend({ active: true, snapshot });
		attachBackend(harness.mode, backend);
		harness.mode.teamModeEnabled = true;
		harness.mode.showTeamHub();
		await settleHub();

		expect(backend.readTeamHub).toHaveBeenCalledTimes(1);
		expect(teamOverlayRole(harness.mode)).toBe("zeta.team.workspace");
		expect(harness.mode.shell.overlays.open()).toBe(true);
	});

	it("reports an inactive attached backend instead of opening a local Team", async () => {
		harness = await startHarness(await makeManager());
		const backend = attachedBackend({ active: false, reason: "not-in-team-mode" });
		const warning = vi.spyOn(harness.mode, "showWarning");
		attachBackend(harness.mode, backend);
		harness.mode.showTeamHub();
		await settleHub();

		expect(backend.readTeamHub).toHaveBeenCalledTimes(1);
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("attached backend session is not in Team mode"));
		expect(harness.mode.shell.overlays.open()).toBe(false);
		expect(teamOverlayRole(harness.mode)).toBeUndefined();
	});

	it("reports an unavailable backend hub", async () => {
		harness = await startHarness(await makeManager());
		const backend = attachedBackend(undefined, new Error("Unknown command type: get_team_hub"));
		const warning = vi.spyOn(harness.mode, "showWarning");
		attachBackend(harness.mode, backend);
		harness.mode.showTeamHub();
		await settleHub();

		expect(warning).toHaveBeenCalledWith(expect.stringContaining("Could not read the attached backend Team Hub"));
		expect(harness.mode.shell.overlays.open()).toBe(false);
		expect(teamOverlayRole(harness.mode)).toBeUndefined();
	});
});

describe("PM-free Team entry policy", () => {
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

	it("classifies the PM-free worktree layout without a PM level", async () => {
		const root = await writeTeamRoot();
		expect(await resolveTeamEntry(root)).toMatchObject({ kind: "team-root", teamId: "linxira" });

		const base = path.join(root, "repos", "api");
		await Bun.write(path.join(base, "tracked.txt"), "base");
		expect(await resolveTeamEntry(base)).toMatchObject({ kind: "base-repo", repoName: "api" });

		const worktree = path.join(root, "worktrees", "api", "eng", "home");
		await Bun.write(path.join(worktree, "tracked.txt"), "home");
		expect(await resolveTeamEntry(worktree)).toMatchObject({
			kind: "worker-worktree",
			repoName: "api",
			workerName: "eng",
			worktreeKind: "home",
			worktreeRoot: worktree,
		});

		const legacyPm = path.join(root, "pms", "ada");
		await Bun.write(path.join(legacyPm, "todo.md"), "legacy");
		expect(await resolveTeamEntry(legacyPm)).toMatchObject({ kind: "unmarked-team-subdir", teamId: "linxira" });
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
