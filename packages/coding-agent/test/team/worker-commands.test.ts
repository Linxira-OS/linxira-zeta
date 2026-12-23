import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { AsyncJobManager } from "../../src/async/job-manager";
import { Settings } from "../../src/config/settings";
import { AgentRegistry } from "../../src/registry/agent-registry";
import { RoomService } from "../../src/rooms/service";
import { resetRoomRuntimeForTests } from "../../src/rooms/transport";
import { SessionManager } from "../../src/session/session-manager";
import type { AgentSession } from "../../src/session/agent-session";
import { BUILTIN_ZETA_SLASH_COMMANDS } from "../../src/slash-commands/builtin-zeta";
import type { SlashCommandRuntime } from "../../src/slash-commands/types";
import { buildTeamWorkerScope, assertTeamWriteInScope } from "../../src/team/scope";
import { writeTeamMarkerFileAtomic, type TeamCatalogMarker } from "../../src/team/catalog";
import { installTeacherTemplate } from "../../src/team/templates";
import { handleTeamSubcommand } from "../../src/team/config-ops";
import {
	parseTeamConfigureArgs,
	parseTeamSpawnArgs,
	runTeamSpawnCommand,
	TEAM_CONFIGURE_USAGE,
	TEAM_SPAWN_USAGE,
} from "../../src/team/worker-service";
import {
	createAgentSessionWorkerControls,
	presentActiveTeamWorkspaceFromSession,
} from "../../src/modes/controllers/active-team-workspace";
import { createInteractiveModeContext } from "../helpers/interactive-mode-context";
import * as executorModule from "../../src/task/executor";
import type { ExecutorOptions } from "../../src/task/executor";
import type { SingleResult } from "../../src/task/task-details";
import { VibeSessionRegistry, type VibeWorkerView } from "../../src/vibe/runtime";
import { projectActiveTeamHub } from "../../src/vibe/team-hub-data";
import { activeTeamEntries } from "../../src/modes/view-model/overlays/active-team-hub";
import {
	ensureTeam,
	history,
	listTeamSnapshots,
	post,
	reply,
	syncMembers,
	type TeamRoomOwner,
	type TeamRoomSnapshot,
} from "../../src/vibe/team-rooms";
import { teamOps } from "../../src/server/pages-host/ops/team";
import { workspaceIdFor } from "../../src/server/pages-host/ops/workspace-id";
import type { ConfiguredThinkingLevel } from "../../src/utils/render-utils";

function resultFor(options: ExecutorOptions, output: string): SingleResult {
	return {
		index: 0,
		id: options.id,
		agent: options.agent.name,
		agentSource: options.agent.source,
		task: options.task ?? "",
		exitCode: 0,
		output,
		stderr: "",
		truncated: false,
		durationMs: 1,
		tokens: 0,
		requests: 1,
	};
}

function modelCatalog(): TeamCatalogMarker {
	return {
		schemaVersion: 2,
		kind: "team",
		teamId: "linxira",
		name: "Linxira",
		projects: [
			{
				id: "handbook",
				name: "handbook",
				kind: "docs",
				root: "docs/handbook",
				modules: [{ id: "adr", paths: ["adr/**"] }],
			},
		],
		roles: [
			{
				id: "editor",
				purpose: "handbook editing",
				lifecycle: "resident",
				scopes: [{ projectId: "handbook", modules: ["adr"] }],
				write: true,
				model: "anthropic/claude-sonnet-4-5",
				thinking: "high",
			},
			{
				id: "explicit",
				purpose: "explicit worker",
				lifecycle: "resident",
				scopes: [{ projectId: "handbook", modules: ["adr"] }],
				write: true,
			},
		],
		policy: {
			defaultLifecycle: "ephemeral",
			maxResidents: 8,
			allowCrossProjectRead: true,
			requireModuleScope: true,
		},
	};
}

function makeModelRegistry() {
	const sonnet = getBundledModel("anthropic", "claude-sonnet-4-5");
	const opus = getBundledModel("anthropic", "claude-opus-4-6");
	return {
		getAvailable: () => [sonnet, opus].filter(Boolean),
		hasConfiguredAuth: () => true,
		authStorage: {},
	};
}

function mockMainSession(options: {
	agentId: string;
	sessionManager: SessionManager;
	settings: Settings;
	asyncJobManager: AsyncJobManager;
	teamMode?: boolean;
}): AgentSession {
	const session = {
		getAgentId: () => options.agentId,
		getTeamModeState: () => (options.teamMode === false ? undefined : { enabled: true }),
		getVibeModeState: () => undefined,
		sessionManager: options.sessionManager,
		settings: options.settings,
		modelRegistry: makeModelRegistry(),
		asyncJobManager: options.asyncJobManager,
		costGate: undefined,
		model: undefined,
		getSessionAgents: () => [],
		serviceTierByFamily: {},
		getPromptCacheKeyForModel: () => undefined,
		getPlanModeState: () => undefined,
		getGoalModeState: () => undefined,
		getHindsightSessionState: () => undefined,
		getMnemopiSessionState: () => undefined,
		promptTemplates: [],
		skills: [],
		preparedExtensions: undefined,
		extensionPaths: undefined,
		isDisposed: false,
	};
	return session as unknown as AgentSession;
}

describe("Team worker commands, pages ops, teacher and graph version", () => {
	let root: string;
	let workspaceA: string;
	let workspaceB: string;
	let manager: AsyncJobManager;
	let sessionManager: SessionManager;
	let previousRoomsDb: string | undefined;
	let sequence = 0;
	const registered: string[] = [];

	beforeEach(async () => {
		sequence += 1;
		AgentRegistry.resetGlobalForTests();
		VibeSessionRegistry.resetGlobalForTests();
		previousRoomsDb = process.env.ZETA_ROOMS_DB;
		root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-team-worker-commands-"));
		workspaceA = path.join(root, "ws-a");
		workspaceB = path.join(root, "ws-b");
		await fs.mkdir(workspaceA, { recursive: true });
		await fs.mkdir(workspaceB, { recursive: true });
		process.env.ZETA_ROOMS_DB = path.join(root, "rooms.db");
		RoomService.resetGlobalForTests();
		resetRoomRuntimeForTests();
		manager = new AsyncJobManager({ onJobComplete: () => {} });
		sessionManager = SessionManager.create(workspaceA, path.join(root, "sessions"));
		sessionManager.appendMessage({ role: "user", content: "seed", timestamp: Date.now() });
		await sessionManager.ensureOnDisk();
		await sessionManager.flush();
		await fs.mkdir(path.join(workspaceA, "docs/handbook/adr"), { recursive: true });
		await fs.writeFile(path.join(workspaceA, "docs/handbook/adr/001.md"), "original\n", "utf8");
		await writeTeamMarkerFileAtomic(path.join(workspaceA, ".zeta", "team.json"), modelCatalog());
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		await manager.dispose({ timeoutMs: 100 });
		await sessionManager.close().catch(() => undefined);
		for (const id of registered.splice(0)) AgentRegistry.global().unregister(id);
		VibeSessionRegistry.resetGlobalForTests();
		AgentRegistry.resetGlobalForTests();
		RoomService.resetGlobalForTests();
		resetRoomRuntimeForTests();
		if (previousRoomsDb === undefined) delete process.env.ZETA_ROOMS_DB;
		else process.env.ZETA_ROOMS_DB = previousRoomsDb;
		await fs.rm(root, { recursive: true, force: true });
	});

	function registerMain(id: string, session: AgentSession | null, status: "idle" | "aborted" = "idle"): TeamRoomOwner {
		AgentRegistry.global().register({
			id,
			displayName: id,
			kind: "main",
			status,
			session: session as never,
			sessionFile: session?.sessionManager.getSessionFile() ?? null,
		});
		registered.push(id);
		const scope: TeamRoomOwner = {
			ownerId: id,
			parentSessionId: session?.sessionManager.getSessionId() ?? `session-${id}-${sequence}`,
			parentSessionFile: session?.sessionManager.getSessionFile() ?? null,
		};
		ensureTeam(scope);
		return scope;
	}

	test("parses /team spawn flags and refuses Team mode off", async () => {
		const parsed = parseTeamSpawnArgs([
			"Editor",
			"--lifecycle",
			"resident",
			"--persona",
			"teacher",
			"--model",
			"anthropic/claude-opus-4-6",
			"--thinking",
			"high",
			"--name",
			"ed",
			"--prompt",
			"do",
			"the",
			"work",
		]);
		expect(parsed).toEqual({
			role: "editor",
			lifecycle: "resident",
			persona: "teacher",
			model: "anthropic/claude-opus-4-6",
			thinking: "high",
			name: "ed",
			prompt: "do the work",
		});
		expect(() => parseTeamSpawnArgs([])).toThrow(TEAM_SPAWN_USAGE);
		expect(() => parseTeamSpawnArgs(["editor", "--lifecycle", "forever"])).toThrow(/lifecycle/);
		expect(() => parseTeamSpawnArgs(["editor", "--unknown"])).toThrow(/Unknown option/);
		expect(() => parseTeamSpawnArgs(["editor", "--thinking", "bogus"])).toThrow(/Invalid thinking/);
		expect(parseTeamConfigureArgs(["--model", "anthropic/claude-opus-4-6", "--thinking", "high"])).toEqual({
			model: "anthropic/claude-opus-4-6",
			thinking: "high",
		});
		expect(parseTeamConfigureArgs(["--thinking", "low"])).toEqual({ thinking: "low" });
		expect(() => parseTeamConfigureArgs([])).toThrow(TEAM_CONFIGURE_USAGE);
		expect(() => parseTeamConfigureArgs(["explicit"])).toThrow(/Unexpected argument/);
		expect(() => parseTeamConfigureArgs(["--model"])).toThrow(/requires a value/);
		expect(() => parseTeamConfigureArgs(["--thinking", "bogus"])).toThrow(/Invalid thinking/);

		const offSession = mockMainSession({
			agentId: "Main",
			sessionManager,
			settings: Settings.isolated({ "task.enableLsp": false }),
			asyncJobManager: manager,
			teamMode: false,
		});
		const refused = await runTeamSpawnCommand(offSession, ["editor"]);
		expect(refused.ok).toBe(false);
		expect(refused.text).toContain("Enter Team mode first");
	});

	test("TUI /team spawn dispatches through the shared spawn service as a first-level worker", async () => {
		const mainId = `MainA-${sequence}`;
		const mainSession = mockMainSession({
			agentId: mainId,
			sessionManager,
			settings: Settings.isolated({ "task.enableLsp": false }),
			asyncJobManager: manager,
		});
		const owner = registerMain(mainId, mainSession);
		const scope = {
			ownerId: owner.ownerId,
			parentSessionId: owner.parentSessionId,
			parentSessionFile: owner.parentSessionFile,
		};
		VibeSessionRegistry.global().activateScope(scope, true, {
			getAgentId: () => mainId,
			getSessionId: () => owner.parentSessionId,
			getSessionFile: () => owner.parentSessionFile,
		});
		const captured: ExecutorOptions[] = [];
		const gate = Promise.withResolvers<void>();
		const started = Promise.withResolvers<void>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			captured.push(options);
			started.resolve();
			await gate.promise;
			return resultFor(options, "tui ready");
		});
		const teamCommand = BUILTIN_ZETA_SLASH_COMMANDS.find(command => command.name === "team");
		expect(teamCommand?.subcommands?.map(sub => sub.name)).toEqual(expect.arrayContaining(["spawn", "teacher"]));
		if (!teamCommand?.handle) throw new Error("team slash command handler missing");
		const output: string[] = [];
		const runtime = {
			cwd: workspaceA,
			session: mainSession,
			sessionManager,
			settings: mainSession.settings,
			output: async (text: string) => {
				output.push(text);
			},
		} as unknown as SlashCommandRuntime;
		const result = await (teamCommand.handle as Function)(
			{
				name: "team",
				args: "spawn explicit --lifecycle ephemeral --model anthropic/claude-opus-4-6 --thinking high --name tui-worker --prompt check the build",
				text: "/team spawn explicit --lifecycle ephemeral --model anthropic/claude-opus-4-6 --thinking high --name tui-worker --prompt check the build",
			},
			runtime,
		);
		expect(result).toMatchObject({ consumed: true });
		expect(output.join("\n")).toContain("Spawned good first-level worker");
		const workers = VibeSessionRegistry.global().view(scope);
		const worker = workers.find(candidate => candidate.id === "tui-worker");
		expect(worker).toMatchObject({
			identity: { role: "explicit", lifecycle: "ephemeral" },
			model: "anthropic/claude-opus-4-6",
			thinking: "high",
		});
		await started.promise;
		expect(captured.find(options => options.id === "tui-worker")?.thinkingLevel).toBe(
			"high" as ConfiguredThinkingLevel,
		);
		gate.resolve();
		for (const job of manager.getRunningJobs()) await job.promise;
	});

	test("pages team.worker.spawn/configure enforce owner/workspace/session scope and project fields", async () => {
		const mainId = `MainA-${sequence}`;
		const mainSession = mockMainSession({
			agentId: mainId,
			sessionManager,
			settings: Settings.isolated({ "task.enableLsp": false }),
			asyncJobManager: manager,
		});
		const owner = registerMain(mainId, mainSession);
		const scope = {
			ownerId: owner.ownerId,
			parentSessionId: owner.parentSessionId,
			parentSessionFile: owner.parentSessionFile,
		};
		const vibe = VibeSessionRegistry.global();
		vibe.activateScope(scope, true, {
			getAgentId: () => mainId,
			getSessionId: () => owner.parentSessionId,
			getSessionFile: () => owner.parentSessionFile,
		});
		const workspaceIdA = workspaceIdFor(workspaceA);
		const context = {
			selection: { workspaceId: workspaceIdA, sessionId: owner.parentSessionId as never, closed: false },
		} as never;
		const captured: ExecutorOptions[] = [];
		const gate = Promise.withResolvers<void>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			captured.push(options);
			await gate.promise;
			return resultFor(options, "page ready");
		});
		const spawn = teamOps.commands?.["team.worker.spawn"];
		const configure = teamOps.commands?.["team.worker.configure"];
		if (!spawn || !configure) throw new Error("team worker commands are not registered");

		await expect(spawn({ role: "editor" }, {} as never)).rejects.toThrow(/workspaceId or sessionId is required/);
		await expect(spawn({ role: "editor", workspaceId: workspaceIdFor(workspaceB) }, context)).rejects.toThrow(
			/does not belong to this conversation context/,
		);

		const spawned = (await spawn(
			{
				role: "editor",
				prompt: "page work",
				model: "anthropic/claude-opus-4-6",
				thinking: "max",
				workspaceId: workspaceIdA,
				sessionId: owner.parentSessionId as never,
			},
			context,
		)) as {
			workerId: string;
			jobId: string;
			role: string;
			cli: string;
			lifecycle?: string;
			model?: string;
			thinking?: string;
		};
		expect(spawned).toMatchObject({
			role: "editor",
			cli: "good",
			lifecycle: "resident",
			model: "anthropic/claude-opus-4-6",
			thinking: "max",
		});
		expect(vibe.view(scope).find(worker => worker.id === spawned.workerId)).toBeDefined();
		const teamSnapshot = listTeamSnapshots().find(team => team.ownerScope.ownerId === mainId);
		expect(teamSnapshot?.team.members.map(member => member.agentId)).toContain(spawned.workerId);

		const configured = (await configure(
			{
				workerId: spawned.workerId,
				model: "anthropic/claude-sonnet-4-5",
				thinking: "low",
				workspaceId: workspaceIdA,
				sessionId: owner.parentSessionId as never,
			},
			context,
		)) as { workerId: string; model?: string; thinking?: string; liveUpdated: boolean };
		expect(configured).toMatchObject({
			workerId: spawned.workerId,
			model: "anthropic/claude-sonnet-4-5",
			thinking: "low",
			liveUpdated: false,
		});
		expect(vibe.view(scope).find(worker => worker.id === spawned.workerId)).toMatchObject({
			model: "anthropic/claude-sonnet-4-5",
			thinking: "low",
		});

		await expect(
			configure(
				{
					workerId: "not-a-worker",
					thinking: "low",
					workspaceId: workspaceIdA,
					sessionId: owner.parentSessionId as never,
				},
				context,
			),
		).rejects.toThrow(/Unknown vibe session/);
		gate.resolve();
		for (const job of manager.getRunningJobs()) await job.promise;
	});

	test("TUI Team Hub worker controls reuse the shared spawn/configure service and teacher template", async () => {
		const mainId = `MainW-${sequence}`;
		const mainSession = mockMainSession({
			agentId: mainId,
			sessionManager,
			settings: Settings.isolated({ "task.enableLsp": false }),
			asyncJobManager: manager,
		});
		const owner = registerMain(mainId, mainSession);
		const scope = {
			ownerId: owner.ownerId,
			parentSessionId: owner.parentSessionId,
			parentSessionFile: owner.parentSessionFile,
		};
		VibeSessionRegistry.global().activateScope(scope, true, {
			getAgentId: () => mainId,
			getSessionId: () => owner.parentSessionId,
			getSessionFile: () => owner.parentSessionFile,
		});
		const gate = Promise.withResolvers<void>();
		const captured: ExecutorOptions[] = [];
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			captured.push(options);
			await gate.promise;
			return resultFor(options, "tui hub ready");
		});
		let presentation: ReturnType<typeof presentActiveTeamWorkspaceFromSession> | undefined;
		try {
			const controls = createAgentSessionWorkerControls(mainSession);
			// Quick teacher spawn auto-installs the bundled teacher role/persona first.
			const teacher = await controls.spawnWorker("teacher --model anthropic/claude-opus-4-6 --thinking high");
			expect(teacher).toMatchObject({
				role: "teacher",
				lifecycle: "resident",
				personaId: "teacher",
				model: "anthropic/claude-opus-4-6",
				thinking: "high",
			});
			const teacherWorker = VibeSessionRegistry.global()
				.view(scope)
				.find(worker => worker.id === teacher.id);
			expect(teacherWorker?.identity).toMatchObject({ role: "teacher", lifecycle: "resident" });

			const configured = await controls.configureWorker(
				teacher.id,
				"--model anthropic/claude-sonnet-4-5 --thinking low",
			);
			expect(configured).toMatchObject({
				id: teacher.id,
				model: "anthropic/claude-sonnet-4-5",
				thinking: "low",
				liveUpdated: false,
			});
			expect(
				VibeSessionRegistry.global()
					.view(scope)
					.find(worker => worker.id === teacher.id),
			).toMatchObject({
				model: "anthropic/claude-sonnet-4-5",
				thinking: "low",
			});
			await expect(controls.configureWorker(teacher.id, "bogus")).rejects.toThrow(/Unexpected argument/);
			await expect(controls.spawnWorker("explicit --thinking bogus")).rejects.toThrow(/Invalid thinking/);

			const offSession = mockMainSession({
				agentId: mainId,
				sessionManager,
				settings: Settings.isolated({ "task.enableLsp": false }),
				asyncJobManager: manager,
				teamMode: false,
			});
			await expect(createAgentSessionWorkerControls(offSession).spawnWorker("explicit")).rejects.toThrow(
				/Enter Team mode first/,
			);

			const ctx = createInteractiveModeContext();
			presentation = presentActiveTeamWorkspaceFromSession(
				{ shell: ctx.shell, focusAgentSession: ctx.focusAgentSession },
				mainSession,
			);
			await presentation.ready;
			expect(presentation.model.spawnBlockedReason()).toBeUndefined();
			expect(presentation.model.beginSpawnWorker("explicit --model anthropic/claude-opus-4-6 --thinking high")).toBe(
				true,
			);
			expect(await presentation.model.submitAction()).toBe(true);
			expect(presentation.model.notice).toContain("Spawned first-level worker");
			expect(presentation.model.actionOpen).toBe(false);
			const spawnedWorker = VibeSessionRegistry.global()
				.view(scope)
				.find(worker => worker.identity.role === "explicit");
			expect(spawnedWorker).toBeDefined();
			const spawnedId = spawnedWorker!.id;

			presentation.model.select(`agent:${spawnedId}`);
			expect(presentation.model.beginConfigureWorker()).toBe(true);
			presentation.model.setActionDraft("--thinking low");
			expect(await presentation.model.submitAction()).toBe(true);
			expect(presentation.model.notice).toContain("Configured");
			expect(
				VibeSessionRegistry.global()
					.view(scope)
					.find(worker => worker.id === spawnedId),
			).toMatchObject({
				thinking: "low",
			});
		} finally {
			presentation?.handle.close();
			gate.resolve();
			for (const job of manager.getRunningJobs()) await job.promise;
		}
	});

	test("teacher template is read-only and Team room replies route back to the asker", async () => {
		const mainId = `MainT-${sequence}`;
		const workerId = `WorkerT-${sequence}`;
		const teacherId = `TeacherT-${sequence}`;
		const received = new Map<string, string[]>();
		const directSession = (id: string) => ({
			deliverIrcMessage: async (message: { body: string }) => {
				const list = received.get(id) ?? [];
				list.push(message.body);
				received.set(id, list);
				return "injected";
			},
			isStreaming: false,
		});
		AgentRegistry.global().register({
			id: mainId,
			displayName: mainId,
			kind: "main",
			status: "aborted",
			session: null,
		});
		registered.push(mainId);
		AgentRegistry.global().register({
			id: workerId,
			displayName: "Asker",
			kind: "sub",
			parentId: mainId,
			status: "idle",
			session: directSession(workerId) as never,
			sessionFile: path.join(root, "workers", `${workerId}.jsonl`),
		});
		registered.push(workerId);
		AgentRegistry.global().register({
			id: teacherId,
			displayName: "Teacher",
			kind: "sub",
			parentId: mainId,
			status: "idle",
			session: directSession(teacherId) as never,
			sessionFile: path.join(root, "workers", `${teacherId}.jsonl`),
		});
		registered.push(teacherId);
		const owner: TeamRoomOwner = {
			ownerId: mainId,
			parentSessionId: `parent-${sequence}`,
			parentSessionFile: path.join(root, `parent-${sequence}.jsonl`),
		};
		ensureTeam(owner);
		syncMembers(owner, [
			{ id: workerId, parentId: mainId, role: "worker", label: "Asker" },
			{ id: teacherId, parentId: mainId, role: "teacher", label: "Teacher" },
		]);
		await writeTeamMarkerFileAtomic(path.join(root, ".zeta", "team.json"), modelCatalog());

		const installed = await installTeacherTemplate(root, {
			actor: "Main",
			model: "anthropic/claude-opus-4-6",
			thinking: "high",
		});
		const teacherScope = buildTeamWorkerScope({
			teamRoot: root,
			catalog: installed.catalog,
			role: installed.role,
			projectId: "handbook",
			workspaceRoot: path.join(root, "worktrees", "handbook", "teacher", "home"),
		});
		expect(teacherScope.write).toBe(false);
		expect(() => assertTeamWriteInScope(teacherScope, path.join(teacherScope.workspaceRoot, "adr/001.md"))).toThrow(
			/read-only/,
		);

		const question = await post(owner, workerId, "@teacher what does ADR-0184 say?");
		expect(question.event.seq).toBe(1);
		expect(question.event.metadata).toEqual({ targets: [teacherId] });
		expect(received.get(teacherId)?.[0]).toContain(`Trigger #1 from Asker (agent:${workerId})`);
		expect(received.get(teacherId)?.[0]).toContain("local_room_reply");

		const answer = await reply(owner, teacherId, "It records Team worker controls.", question.event.seq);
		expect(answer.event.metadata).toEqual({ targets: [workerId] });
		expect(answer.deliveries.map(item => item.agentId)).toEqual([workerId]);
		expect(received.get(workerId)?.length).toBeGreaterThan(0);

		const mainQuestion = await post(owner, mainId, "@teacher does the teacher edit files?");
		const mainAnswer = await reply(owner, teacherId, "No — the role is read-only.", mainQuestion.event.seq);
		expect(mainAnswer.event.metadata).toEqual({ targets: [mainId] });
		expect(history(owner).events.at(-1)?.mentions).toEqual([]);
	});

	test("Team Hub rows project personaId/model/thinking into the TUI annotations", () => {
		const mainId = `MainH-${sequence}`;
		const workerId = `WorkerH-${sequence}`;
		const registry = new AgentRegistry();
		registry.register({ id: mainId, displayName: "Main", kind: "main", status: "idle", session: null });
		registry.register({
			id: workerId,
			displayName: "Teacher Worker",
			kind: "sub",
			parentId: mainId,
			status: "idle",
			session: null,
			sessionFile: `/tmp/${workerId}.jsonl`,
		});
		const at = new Date(0).toISOString();
		const scope: TeamRoomOwner = {
			ownerId: mainId,
			parentSessionId: `hub-${sequence}`,
			parentSessionFile: `/tmp/hub-${sequence}.jsonl`,
		};
		const worker: VibeWorkerView = {
			id: workerId,
			identity: { role: "teacher", generation: 1, lifecycle: "resident" },
			cli: "good",
			state: "idle",
			createdAt: 1,
			lastActivityAt: 2,
			turns: 1,
			queued: 0,
			model: "anthropic/claude-opus-4-6",
			thinking: "high",
			personaId: "teacher",
		};
		const rooms: TeamRoomSnapshot = {
			teamKey: `team-${sequence}`,
			ownerScope: scope,
			owner: { agentId: mainId, role: "owner", label: "Main" },
			team: {
				room: "team",
				roomId: `team_room_${sequence}`,
				name: "Team",
				createdAt: at,
				updatedAt: at,
				events: [],
				lastSeq: 0,
				unreadBy: {},
				members: [
					{ agentId: mainId, role: "owner", label: "Main" },
					{ agentId: workerId, role: "worker", label: "Teacher Worker", moduleRole: "teacher" },
				],
			},
			mains: {
				room: "mains",
				roomId: `mains_room_${sequence}`,
				name: "Mains",
				createdAt: at,
				updatedAt: at,
				events: [],
				lastSeq: 0,
				unreadBy: {},
				members: [],
			},
		};
		const snapshot = projectActiveTeamHub(rooms, [worker], registry);
		const row = snapshot.agents.find(agent => agent.id === workerId);
		expect(row).toMatchObject({
			role: "teacher",
			personaId: "teacher",
			model: "anthropic/claude-opus-4-6",
			thinking: "high",
		});
		const entries = activeTeamEntries(snapshot);
		const entry = entries.find(candidate => candidate.id === `agent:${workerId}`);
		expect(entry?.annotation).toContain("persona:teacher");
		expect(entry?.annotation).toContain("anthropic/claude-opus-4-6");
		expect(entry?.annotation).toContain("thinking:high");
	});

	test("team.graph.get version invalidates on membership and worker model/persona changes", async () => {
		const mainId = `MainG-${sequence}`;
		const sessionId = `session-g-${sequence}`;
		const sessionFile = path.join(root, "sessions", `${sessionId}.jsonl`);
		await fs.mkdir(path.dirname(sessionFile), { recursive: true });
		await fs.writeFile(
			sessionFile,
			`${JSON.stringify({ type: "session", version: 3, id: sessionId, cwd: workspaceA })}\n`,
			"utf8",
		);
		AgentRegistry.global().register({
			id: mainId,
			displayName: mainId,
			kind: "main",
			status: "idle",
			session: null,
		});
		registered.push(mainId);
		const owner: TeamRoomOwner = { ownerId: mainId, parentSessionId: sessionId, parentSessionFile: sessionFile };
		ensureTeam(owner);
		const workspaceId = workspaceIdFor(workspaceA);
		const context = { selection: { workspaceId, sessionId, closed: false } } as never;
		const query = teamOps.queries?.["team.graph.get"];
		if (!query) throw new Error("team.graph.get is not registered");

		const first = await query({}, context);
		expect(first.unchanged).toBeUndefined();
		const unchanged = await query({ sinceVersion: first.version }, context);
		expect(unchanged).toMatchObject({ unchanged: true, version: first.version });

		const workerId = `worker-g-${sequence}`;
		syncMembers(owner, [{ id: workerId, parentId: mainId, role: "editor", generation: 1, lifecycle: "resident" }]);
		const membershipChanged = await query({ sinceVersion: first.version }, context);
		expect(membershipChanged.unchanged).toBeUndefined();
		expect(membershipChanged.version).not.toBe(first.version);
		expect(membershipChanged.nodes.some(node => node.kind === "subagent" && node.agentId === workerId)).toBe(true);

		VibeSessionRegistry.global().registerRecordForTests({
			id: workerId,
			ownerId: mainId,
			parentSessionId: sessionId,
			parentSessionFile: sessionFile,
			state: "idle",
			role: "editor",
			generation: 1,
			lifecycle: "resident",
			model: "anthropic/claude-sonnet-4-5",
			thinking: "high",
			personaId: "editor",
		});
		const workerChanged = await query({ sinceVersion: membershipChanged.version }, context);
		expect(workerChanged.unchanged).toBeUndefined();
		const workerNode = workerChanged.nodes.find(node => node.kind === "subagent" && node.agentId === workerId);
		expect(workerNode?.kind === "subagent" ? workerNode.worker : undefined).toMatchObject({
			role: "editor",
			generation: 1,
			lifecycle: "resident",
			model: "anthropic/claude-sonnet-4-5",
			thinking: "high",
			personaId: "editor",
		});

		const configureToolSession = {
			cwd: workspaceA,
			settings: Settings.isolated(),
			asyncJobManager: manager,
			getAgentId: () => mainId,
			getSessionId: () => sessionId,
			getSessionFile: () => sessionFile,
			taskDepth: 0,
		} as never;
		await VibeSessionRegistry.global().configure(configureToolSession, {
			session: workerId,
			model: "anthropic/claude-opus-4-6",
			thinking: "max",
		});
		const configChanged = await query({ sinceVersion: workerChanged.version }, context);
		expect(configChanged.unchanged).toBeUndefined();
		const updatedNode = configChanged.nodes.find(node => node.kind === "subagent" && node.agentId === workerId);
		expect(updatedNode?.kind === "subagent" ? updatedNode.worker : undefined).toMatchObject({
			model: "anthropic/claude-opus-4-6",
			thinking: "max",
			personaId: "editor",
		});
		expect(await handleTeamSubcommand(["role", "list"], { cwd: workspaceA })).toMatchObject({ ok: true });
	});
});
