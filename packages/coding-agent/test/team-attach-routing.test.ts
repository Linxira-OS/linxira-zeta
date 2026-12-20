/**
 * `/team attach` / takeover / source-transcript routing contracts (ADR 0123):
 *
 * - attached sessions resolve the stored owner scope, room membership and Hub;
 * - lifecycle/tombstone entries write to the source transcript that owns the
 *   workers, never to the transcript that attached;
 * - takeover displaces the old lead without letting its exit kill the new
 *   owner's workers, leave its rooms, or duplicate tombstones;
 * - `/team off` leaves an inactive owner marker so a later attach still finds
 *   the durable team key;
 * - attached forks keep the stored scope and clean up on exit.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import { Database } from "bun:sqlite";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { TempDir } from "@linxiraos/pi-utils";
import { backendAttachTeamAttach, backendAttachTeamMode } from "../src/backend/attach-commands";
import { postImMessageToTeamRoom } from "../src/channels/session-router";
import { ModelRegistry } from "../src/config/model-registry";
import { resetSettingsForTest, Settings } from "../src/config/settings";
import { InteractiveMode } from "../src/modes/interactive-mode";
import { AgentRegistry, type AgentRef } from "../src/registry/agent-registry";
import { RoomService } from "../src/rooms/service";
import { resetRoomRuntimeForTests } from "../src/rooms/transport";
import { readBackendTeamHub, type TeamHubSession } from "../src/server/web-gateway/team-hub";
import { AgentSession } from "../src/session/agent-session";
import { AuthStorage, SqliteAuthCredentialStore } from "../src/session/auth-storage";
import { SessionManager } from "../src/session/session-manager";
import { createTools, type ToolSession } from "../src/tools";
import { LocalRoomPostTool } from "../src/tools/local-rooms";
import { createTeamTools, createVibeTools } from "../src/tools/vibe";
import { initTheme } from "../src/ui/theme/service";
import { EventBus } from "../src/utils/event-bus";
import { type VibeOwnerScope, VibeSessionRegistry } from "../src/vibe/runtime";
import {
	ensureTeam,
	history,
	isActiveTeamScope,
	listTeamSnapshots,
	snapshot as readTeamSnapshot,
	teamKeyForScope,
} from "../src/vibe/team-rooms";
import { createModeTerminal, type ModeTerminal } from "./helpers/mode-terminal";

const PREVIOUS_TOOLS = ["read", "edit", "bash"];
const WORKER_FILE = "vibe-session-lifecycle";

interface Harness {
	readonly session: AgentSession;
	readonly mode: InteractiveMode;
	readonly terminal: ModeTerminal;
	dispose(): Promise<void>;
}

interface LifecycleData {
	action?: string;
	id?: string;
	reason?: string;
	parentSessionId?: string;
	ownerId?: string;
}

describe("Team attach source routing", () => {
	let tempDir: TempDir;
	let authStorage: AuthStorage;
	let modelRegistry: ModelRegistry;
	let settings: Settings;
	let harness: Harness | undefined;
	let agentRef: AgentRef;
	let previousRoomsDb: string | undefined;
	let testIndex = 0;
	const previousMain = AgentRegistry.global().get("Main");

	beforeAll(async () => {
		initTheme();
		tempDir = TempDir.createSync("@pi-team-attach-routing-");
		previousRoomsDb = process.env.ZETA_ROOMS_DB;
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
		testIndex += 1;
		process.env.ZETA_ROOMS_DB = path.join(tempDir.path(), `rooms-${testIndex}.db`);
		RoomService.resetGlobalForTests();
		resetRoomRuntimeForTests();
		VibeSessionRegistry.resetGlobalForTests();
		AgentRegistry.global().detachSession("Main");
		resetSettingsForTest();
		await Settings.init({ inMemory: true, cwd: tempDir.path() });
		settings = Settings.isolated({});
		vi.spyOn(modelRegistry, "hasConfiguredAuth").mockReturnValue(true);
	});

	afterEach(async () => {
		await harness?.dispose();
		harness = undefined;
		vi.restoreAllMocks();
		resetSettingsForTest();
		RoomService.resetGlobalForTests();
		resetRoomRuntimeForTests();
		VibeSessionRegistry.resetGlobalForTests();
	});

	afterAll(() => {
		if (previousMain) AgentRegistry.global().register(previousMain);
		else AgentRegistry.global().unregister(agentRef.id, agentRef);
		if (previousRoomsDb === undefined) delete process.env.ZETA_ROOMS_DB;
		else process.env.ZETA_ROOMS_DB = previousRoomsDb;
		authStorage.close();
		tempDir.removeSync();
	});

	async function makeManager(): Promise<SessionManager> {
		return SessionManager.create(tempDir.path(), path.join(tempDir.path(), "sessions"));
	}

	async function createSourceTeam(): Promise<{
		manager: SessionManager;
		file: string;
		scope: VibeOwnerScope;
		teamKey: string;
	}> {
		const manager = await makeManager();
		manager.appendModeChange("team", { previousTools: PREVIOUS_TOOLS });
		manager.appendMessage({
			role: "assistant",
			content: [{ type: "text", text: "Team source" }],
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
		await manager.flush();
		const file = manager.getSessionFile();
		if (!file) throw new Error("Expected source session file");
		const scope: VibeOwnerScope = {
			ownerId: "Main",
			parentSessionId: manager.getSessionId(),
			parentSessionFile: file,
		};
		ensureTeam(scope);
		return { manager, file, scope, teamKey: teamKeyForScope(scope) };
	}

	async function registerWorker(scope: VibeOwnerScope): Promise<string> {
		if (!scope.parentSessionFile) throw new Error("Expected file-backed Team scope");
		const workerDir = scope.parentSessionFile.slice(0, -6);
		await Bun.write(path.join(workerDir, ".probe"), "");
		const childManager = SessionManager.create(tempDir.path(), workerDir);
		const childFile = childManager.getSessionFile();
		if (!childFile) throw new Error("Expected child session file");
		await childManager.ensureOnDisk();
		await childManager.close();
		const workerId = path.basename(childFile, ".jsonl");
		VibeSessionRegistry.global().registerRecordForTests({
			id: workerId,
			ownerId: scope.ownerId,
			parentSessionId: scope.parentSessionId,
			parentSessionFile: scope.parentSessionFile,
			childSessionFile: childFile,
			state: "running",
		});
		return workerId;
	}

	async function sourceLifecycle(file: string): Promise<LifecycleData[]> {
		const manager = await SessionManager.open(file, undefined, undefined, { throwIfMissing: true });
		try {
			return manager.getEntries().flatMap(entry => {
				if (entry.type !== "custom" || entry.customType !== WORKER_FILE) return [];
				return [entry.data as LifecycleData];
			});
		} finally {
			await manager.close();
		}
	}

	async function sourceMode(file: string): Promise<string> {
		const manager = await SessionManager.open(file, undefined, undefined, { throwIfMissing: true });
		try {
			return manager.buildSessionContext().mode;
		} finally {
			await manager.close();
		}
	}

	async function attachedLifecycle(manager: SessionManager): Promise<LifecycleData[]> {
		return manager.getEntries().flatMap(entry => {
			if (entry.type !== "custom" || entry.customType !== WORKER_FILE) return [];
			return [entry.data as LifecycleData];
		});
	}

	async function startHarness(manager: SessionManager): Promise<Harness> {
		const model = getBundledModel("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected claude-sonnet-4-5 in the bundled model catalog");
		const toolSession: ToolSession = {
			cwd: tempDir.path(),
			hasUI: false,
			getAgentId: () => "Main",
			getSessionId: () => manager.getSessionId(),
			getSessionFile: () => manager.getSessionFile() ?? null,
			getSessionSpawns: () => "*",
			settings,
		};
		const tools = await createTools(toolSession, ["read", "edit", "write", "bash", "todo", "tracking_update"]);
		const toolRegistry = new Map(tools.map(tool => [tool.name, tool]));
		const agent = new Agent({ initialState: { model, systemPrompt: ["Test"], tools } });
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
		await mode.init({ suppressWelcomeIntro: true });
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

	it("writes attached lifecycle records to the source transcript and exposes the attached owner in Hub/rooms", async () => {
		const source = await createSourceTeam();
		const workerId = await registerWorker(source.scope);
		const attachedManager = await makeManager();
		harness = await startHarness(attachedManager);

		expect(await harness.mode.handleTeamAttachCommand(source.teamKey, false)).toBe(true);
		expect(harness.session.getTeamModeState()).toEqual({ enabled: true });
		expect(readTeamSnapshot(source.scope).team.members.find(member => member.agentId === "Main")?.homeSessionId).toBe(
			attachedManager.getSessionId(),
		);

		const ref = AgentRegistry.global().get("Main");
		expect(ref).toBeDefined();
		AgentRegistry.global().attachSession("Main", harness.session, attachedManager.getSessionFile() ?? null, ref);
		const hub = readBackendTeamHub(harness.session as unknown as TeamHubSession);
		expect(hub.active).toBe(true);
		if (!hub.active) throw new Error(`expected active attached Team, got ${hub.reason}`);
		expect(hub.snapshot.ownerId).toBe("Main");
		expect(hub.snapshot.agents.find(agent => agent.id === "Main")?.status).not.toBe("offline");
		expect(hub.snapshot.rooms.find(room => room.room === "team")?.members.map(member => member.agentId)).toContain(
			workerId,
		);

		// Owner room tools resolve the stored Team scope for the attached session.
		const postTool = new LocalRoomPostTool({
			cwd: tempDir.path(),
			hasUI: false,
			getAgentId: () => "Main",
			getSessionId: () => attachedManager.getSessionId(),
			getSessionFile: () => attachedManager.getSessionFile() ?? null,
			sessionManager: attachedManager,
			settings,
		} as unknown as ToolSession);
		await postTool.execute("call", {
			roomId: readTeamSnapshot(source.scope).team.roomId,
			body: "attached owner post",
		});
		expect(history(source.scope).events.at(-1)?.body).toBe("attached owner post");

		// Explicit kill while attached persists once to the source transcript.
		const attachedTool = {
			cwd: tempDir.path(),
			hasUI: false,
			getAgentId: () => "Main",
			getSessionId: () => attachedManager.getSessionId(),
			getSessionFile: () => attachedManager.getSessionFile() ?? null,
			sessionManager: attachedManager,
			settings,
		} as unknown as ToolSession;
		await VibeSessionRegistry.global().kill(attachedTool, workerId);
		const afterKill = await sourceLifecycle(source.file);
		expect(
			afterKill.filter(
				event => event.action === "tombstone" && event.id === workerId && event.reason === "explicit-kill",
			),
		).toHaveLength(1);
		expect(await attachedLifecycle(attachedManager)).toEqual([]);

		expect(await harness.mode.handleTeamModeCommand(false)).toBe(true);
		expect(await sourceMode(source.file)).toBe("none");
		expect(
			(await sourceLifecycle(source.file)).filter(event => event.action === "tombstone" && event.id === workerId),
		).toHaveLength(1);
	});

	it("records a worker spawned through an attached session on the source transcript", async () => {
		const source = await createSourceTeam();
		const attachedManager = await makeManager();
		harness = await startHarness(attachedManager);
		expect(await harness.mode.handleTeamAttachCommand(source.teamKey, false)).toBe(true);

		const toolSession = {
			cwd: tempDir.path(),
			hasUI: false,
			getAgentId: () => "Main",
			getSessionId: () => attachedManager.getSessionId(),
			getSessionFile: () => attachedManager.getSessionFile() ?? null,
			getArtifactsDir: () => attachedManager.getArtifactsDir?.() ?? null,
			sessionManager: attachedManager,
			settings,
			asyncJobManager: {
				register: () => "attached-spawn-job",
			},
		} as unknown as ToolSession;
		const spawned = await VibeSessionRegistry.global().spawn(toolSession, {
			cli: "fast",
			role: "worker",
			prompt: "attached worker assignment",
		});

		const sourceEvents = await sourceLifecycle(source.file);
		const spawns = sourceEvents.filter(
			event =>
				event.action === "spawn" &&
				event.id === spawned.id &&
				event.parentSessionId === source.scope.parentSessionId,
		);
		expect(spawns).toHaveLength(1);
		expect(await attachedLifecycle(attachedManager)).toEqual([]);
		expect(
			VibeSessionRegistry.global()
				.view(source.scope)
				.some(worker => worker.id === spawned.id),
		).toBe(true);
	});

	it("routes mode-exit tombstones to the source transcript exactly once", async () => {
		const source = await createSourceTeam();
		const workerId = await registerWorker(source.scope);
		const attachedManager = await makeManager();
		harness = await startHarness(attachedManager);

		expect(await harness.mode.handleTeamAttachCommand(source.teamKey, false)).toBe(true);
		expect(await harness.mode.handleTeamModeCommand(false)).toBe(true);

		const sourceEvents = await sourceLifecycle(source.file);
		expect(
			sourceEvents.filter(
				event => event.action === "tombstone" && event.id === workerId && event.reason === "mode-exit",
			),
		).toHaveLength(1);
		expect(await attachedLifecycle(attachedManager)).toEqual([]);
		expect(await sourceMode(source.file)).toBe("none");
		expect(
			VibeSessionRegistry.global()
				.view(source.scope)
				.find(worker => worker.id === workerId)?.state,
		).toBe("dead");
		expect(isActiveTeamScope(source.scope)).toBe(false);
	});

	it("displaces the old lead on takeover without letting its exit kill the new owner's Team", async () => {
		const sourceManager = await makeManager();
		const first = await startHarness(sourceManager);
		expect(await first.mode.handleTeamModeCommand(true)).toBe(true);
		sourceManager.appendMessage({
			role: "assistant",
			content: [{ type: "text", text: "team lead" }],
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
		await first.session.flushToDisk();
		const sourceFile = sourceManager.getSessionFile();
		if (!sourceFile) throw new Error("Expected source session file");
		const scope: VibeOwnerScope = {
			ownerId: "Main",
			parentSessionId: sourceManager.getSessionId(),
			parentSessionFile: sourceFile,
		};
		const teamKey = teamKeyForScope(scope);
		const workerId = await registerWorker(scope);

		const secondManager = await makeManager();
		harness = await startHarness(secondManager);
		expect(await harness.mode.handleTeamAttachCommand(teamKey, true)).toBe(true);
		expect(VibeSessionRegistry.global().activeTeamHolder(scope)).toBe(secondManager.getSessionId());
		expect(readTeamSnapshot(scope).team.members.find(member => member.agentId === "Main")?.homeSessionId).toBe(
			secondManager.getSessionId(),
		);

		// The displaced lead exits locally only: workers stay alive and rooms stay admitted.
		expect(await first.mode.handleTeamModeCommand(false)).toBe(true);
		expect(
			VibeSessionRegistry.global()
				.view(scope)
				.find(worker => worker.id === workerId)?.state,
		).toBe("running");
		expect(isActiveTeamScope(scope)).toBe(true);
		expect(readTeamSnapshot(scope).team.members.find(member => member.agentId === "Main")?.homeSessionId).toBe(
			secondManager.getSessionId(),
		);
		expect(await sourceLifecycle(sourceFile)).toEqual([]);

		expect(await harness.mode.handleTeamModeCommand(false)).toBe(true);
		const sourceEvents = await sourceLifecycle(sourceFile);
		expect(
			sourceEvents.filter(
				event => event.action === "tombstone" && event.id === workerId && event.reason === "mode-exit",
			),
		).toHaveLength(1);
		expect(await sourceMode(sourceFile)).toBe("none");
		expect(isActiveTeamScope(scope)).toBe(false);
		await first.dispose();
	});

	it("keeps the durable Team key attachable after /team off", async () => {
		const source = await createSourceTeam();
		const firstManager = await makeManager();
		harness = await startHarness(firstManager);
		expect(await harness.mode.handleTeamAttachCommand(source.teamKey, false)).toBe(true);
		expect(await harness.mode.handleTeamModeCommand(false)).toBe(true);
		expect(listTeamSnapshots().some(team => team.teamKey === source.teamKey)).toBe(false);
		expect(listTeamSnapshots({ includeInactive: true }).some(team => team.teamKey === source.teamKey)).toBe(true);
		await harness.dispose();
		harness = undefined;

		const secondManager = await makeManager();
		harness = await startHarness(secondManager);
		expect(await harness.mode.handleTeamAttachCommand(source.teamKey, false)).toBe(true);
		expect(isActiveTeamScope(source.scope)).toBe(true);
		expect(readTeamSnapshot(source.scope).team.members.find(member => member.agentId === "Main")?.homeSessionId).toBe(
			secondManager.getSessionId(),
		);
		expect(await harness.mode.handleTeamModeCommand(false)).toBe(true);
	});

	it("keeps an attached fork bound to the stored scope and exits through the source transcript", async () => {
		const source = await createSourceTeam();
		const workerId = await registerWorker(source.scope);
		const attachedManager = await makeManager();
		harness = await startHarness(attachedManager);
		expect(await harness.mode.handleTeamAttachCommand(source.teamKey, false)).toBe(true);

		const originalAttachedId = attachedManager.getSessionId();
		expect(await harness.session.fork()).toBe(true);
		const forkedManager = harness.session.sessionManager;
		expect(forkedManager.getSessionId()).not.toBe(originalAttachedId);
		expect(harness.session.getTeamModeState()).toEqual({ enabled: true });
		expect(
			VibeSessionRegistry.global().ownerScope({
				getAgentId: () => "Main",
				getSessionId: () => forkedManager.getSessionId(),
				getSessionFile: () => forkedManager.getSessionFile() ?? null,
			}),
		).toEqual(source.scope);
		expect(readTeamSnapshot(source.scope).team.members.find(member => member.agentId === "Main")?.homeSessionId).toBe(
			forkedManager.getSessionId(),
		);

		expect(await harness.mode.handleTeamModeCommand(false)).toBe(true);
		const sourceEvents = await sourceLifecycle(source.file);
		expect(
			sourceEvents.filter(
				event => event.action === "tombstone" && event.id === workerId && event.reason === "mode-exit",
			),
		).toHaveLength(1);
		expect(await attachedLifecycle(forkedManager)).toEqual([]);
		expect(
			VibeSessionRegistry.global().ownerScope({
				getAgentId: () => "Main",
				getSessionId: () => forkedManager.getSessionId(),
				getSessionFile: () => forkedManager.getSessionFile() ?? null,
			}).parentSessionId,
		).toBe(forkedManager.getSessionId());
	});

	it("restores the attached scope after switching away and resuming the attached transcript", async () => {
		const source = await createSourceTeam();
		const workerId = await registerWorker(source.scope);
		const attachedManager = await makeManager();
		harness = await startHarness(attachedManager);
		expect(await harness.mode.handleTeamAttachCommand(source.teamKey, false)).toBe(true);
		harness.session.sessionManager.appendMessage({
			role: "assistant",
			content: [{ type: "text", text: "attached session" }],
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
		const attachedPath = attachedManager.getSessionFile();
		if (!attachedPath) throw new Error("Expected attached session file");

		const otherManager = await makeManager();
		otherManager.appendMessage({
			role: "assistant",
			content: [{ type: "text", text: "other session" }],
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
		await otherManager.flush();
		const otherPath = otherManager.getSessionFile();
		if (!otherPath) throw new Error("Expected other session file");
		await otherManager.close();

		await harness.mode.handleResumeSession(otherPath);
		expect(harness.session.getTeamModeState()).toBeUndefined();
		expect(isActiveTeamScope(source.scope)).toBe(true);

		await harness.mode.handleResumeSession(attachedPath);
		expect(harness.session.getTeamModeState()).toEqual({ enabled: true });
		expect(
			VibeSessionRegistry.global().ownerScope({
				getAgentId: () => "Main",
				getSessionId: () => attachedManager.getSessionId(),
				getSessionFile: () => attachedManager.getSessionFile() ?? null,
			}),
		).toEqual(source.scope);

		expect(await harness.mode.handleTeamModeCommand(false)).toBe(true);
		const sourceEvents = await sourceLifecycle(source.file);
		expect(
			sourceEvents.filter(
				event => event.action === "tombstone" && event.id === workerId && event.reason === "mode-exit",
			),
		).toHaveLength(1);
	});

	it("routes an attached room-bound main through the stored Team scope", async () => {
		const source = await createSourceTeam();
		const attachedId = "attached-im-session";
		const attachedFile = path.join(tempDir.path(), "attached-im.jsonl");
		const registry = VibeSessionRegistry.global();
		registry.bindOwnerScope(
			{ getAgentId: () => "Main", getSessionId: () => attachedId, getSessionFile: () => attachedFile },
			source.scope,
		);
		registry.activateScope(source.scope, true, {
			getAgentId: () => "Main",
			getSessionId: () => attachedId,
			getSessionFile: () => attachedFile,
		});
		const result = await postImMessageToTeamRoom({
			binding: {
				id: `b_${"e".repeat(16)}`,
				instanceId: "tg",
				platform: "telegram",
				chatId: "attached-chat",
				agentProfileId: "default",
				sessionId: "conversation-attached",
				target: { kind: "workspace", workspace: "main" },
				room: "team",
				role: "answer",
				createdAt: "2026-12-04T00:00:00.000Z",
			},
			session: {
				getAgentId: () => "Main",
				getTeamModeState: () => ({ enabled: true }),
				sessionManager: {
					getSessionId: () => attachedId,
					getSessionFile: () => attachedFile,
				},
			},
			platform: "telegram",
			channelId: "tg",
			peer: "attached-chat",
			body: "attached im ingress",
			context: { messageId: "m-attached" },
		});
		expect(result.ok).toBe(true);
		expect(history(source.scope).events.at(-1)?.body).toBe("attached im ingress");
	});

	it("forwards attached /team attach to the backend instead of the replica", () => {
		expect(backendAttachTeamMode("/team attach key --takeover")).toBeUndefined();
		expect(backendAttachTeamAttach("/team attach key")).toEqual({ teamKey: "key", takeover: false });
		expect(backendAttachTeamAttach("/team attach key --takeover")).toEqual({ teamKey: "key", takeover: true });
		expect(backendAttachTeamAttach("/team hub")).toBeUndefined();
		expect(backendAttachTeamAttach("/plan")).toBeUndefined();
	});
});
