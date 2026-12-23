import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import type { Model } from "@linxiraos/pi-catalog/types";
import { AsyncJobManager } from "../../src/async/job-manager";
import { Settings } from "../../src/config/settings";
import { AgentRegistry } from "../../src/registry/agent-registry";
import { RoomService } from "../../src/rooms/service";
import { resetRoomRuntimeForTests } from "../../src/rooms/transport";
import { CURRENT_SESSION_VERSION } from "../../src/session/session-entries";
import { SessionManager } from "../../src/session/session-manager";
import {
	readTeamCatalog,
	writeTeamMarkerFileAtomic,
	replaceRoleInCatalog,
	type TeamCatalogMarker,
} from "../../src/team/catalog";
import { handleTeamSubcommand } from "../../src/team/config-ops";
import { createPersona, readPersona } from "../../src/team/personas";
import { installTeacherTemplate } from "../../src/team/templates";
import { PersonaManageTool } from "../../src/tools/persona-manage";
import { configureWorkerSession, spawnWorkerSession } from "../../src/team/worker-service";
import * as executorModule from "../../src/task/executor";
import type { ExecutorOptions } from "../../src/task/executor";
import type { SingleResult } from "../../src/task/task-details";
import type { ToolSession } from "../../src/tools";
import { VibeConfigureTool, VibeSpawnTool } from "../../src/tools/vibe";
import { VIBE_LIFECYCLE_CUSTOM_TYPE } from "../../src/vibe/lifecycle";
import { VibeSessionRegistry } from "../../src/vibe/runtime";
import type { ConfiguredThinkingLevel } from "../../src/utils/render-utils";

function docsCatalog(overrides: Partial<TeamCatalogMarker> = {}): TeamCatalogMarker {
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
				model: "role/editor-model",
				thinking: "low",
			},
			{
				id: "explicit",
				purpose: "explicit model role",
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
		...overrides,
	};
}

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

function childSessionHeader(id: string, cwd: string): string {
	return [
		JSON.stringify({
			type: "session",
			version: CURRENT_SESSION_VERSION,
			id,
			timestamp: "2026-12-21T00:00:00.000Z",
			cwd,
		}),
		JSON.stringify({
			type: "session_init",
			id: "si",
			parentId: null,
			timestamp: "2026-12-21T00:00:00.000Z",
			systemPrompt: "system",
			task: "work",
			tools: ["read"],
		}),
	].join("\n");
}

function lifecycleEntries(manager: SessionManager): Array<Record<string, unknown>> {
	const entries: Array<Record<string, unknown>> = [];
	for (const entry of manager.getEntries()) {
		if (entry.type !== "custom" || entry.customType !== VIBE_LIFECYCLE_CUSTOM_TYPE) continue;
		if (typeof entry.data === "object" && entry.data !== null) entries.push(entry.data as Record<string, unknown>);
	}
	return entries;
}

describe("Team worker model/thinking controls", () => {
	let root: string;
	let manager: AsyncJobManager;
	let sessionManager: SessionManager;
	let parent: ToolSession;
	let previousRoomsDb: string | undefined;
	const spawnedIds: string[] = [];

	beforeEach(async () => {
		AgentRegistry.resetGlobalForTests();
		VibeSessionRegistry.resetGlobalForTests();
		previousRoomsDb = process.env.ZETA_ROOMS_DB;
		root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-team-worker-controls-"));
		process.env.ZETA_ROOMS_DB = path.join(root, "rooms.db");
		RoomService.resetGlobalForTests();
		resetRoomRuntimeForTests();
		AgentRegistry.global().register({
			id: "Main",
			displayName: "Main",
			kind: "main",
			status: "idle",
			session: null,
		});
		manager = new AsyncJobManager({ onJobComplete: () => {} });
		sessionManager = SessionManager.create(root, path.join(root, "sessions"));
		sessionManager.appendMessage({ role: "user", content: "seed", timestamp: Date.now() });
		await sessionManager.ensureOnDisk();
		await sessionManager.flush();
		parent = {
			cwd: root,
			settings: Settings.isolated({ "task.enableLsp": false }),
			asyncJobManager: manager,
			getAgentId: () => "Main",
			getSessionId: () => sessionManager.getSessionId(),
			getSessionFile: () => sessionManager.getSessionFile() ?? null,
			getArtifactsDir: () => null,
			sessionManager,
			taskDepth: 0,
			enableLsp: false,
		} as unknown as ToolSession;
		await fs.mkdir(path.join(root, "docs/handbook/adr"), { recursive: true });
		await fs.writeFile(path.join(root, "docs/handbook/adr/001.md"), "original\n", "utf8");
		await writeTeamMarkerFileAtomic(path.join(root, ".zeta", "team.json"), docsCatalog());
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		await manager.dispose({ timeoutMs: 100 });
		await sessionManager.close().catch(() => undefined);
		VibeSessionRegistry.resetGlobalForTests();
		AgentRegistry.resetGlobalForTests();
		RoomService.resetGlobalForTests();
		resetRoomRuntimeForTests();
		if (previousRoomsDb === undefined) delete process.env.ZETA_ROOMS_DB;
		else process.env.ZETA_ROOMS_DB = previousRoomsDb;
		await fs.rm(root, { recursive: true, force: true });
	});

	test("role catalog accepts optional model/thinking with validation and v2 backward compatibility", () => {
		const withoutTuning: TeamCatalogMarker = {
			...docsCatalog(),
			roles: docsCatalog().roles.map(role => ({
				id: role.id,
				purpose: role.purpose,
				lifecycle: role.lifecycle,
				scopes: role.scopes,
				write: role.write,
			})),
		};
		expect(withoutTuning.roles[0]).not.toHaveProperty("model");
		const parsed = replaceRoleInCatalog(withoutTuning, {
			id: "tuned",
			purpose: "tuned worker",
			lifecycle: "resident",
			scopes: [{ projectId: "handbook", modules: ["adr"] }],
			write: false,
			model: "  anthropic/claude-opus-4-6  ",
			thinking: "med",
		});
		const role = parsed.roles.find(entry => entry.id === "tuned");
		expect(role).toMatchObject({ model: "anthropic/claude-opus-4-6", thinking: "medium" });
		expect(() =>
			replaceRoleInCatalog(withoutTuning, {
				id: "bad-thinking",
				purpose: "bad",
				lifecycle: "resident",
				scopes: [{ projectId: "handbook", modules: ["adr"] }],
				write: false,
				thinking: "bogus",
			}),
		).toThrow(/Invalid role\.put\.role\.thinking/);
		expect(() =>
			replaceRoleInCatalog(withoutTuning, {
				id: "bad-model",
				purpose: "bad",
				lifecycle: "resident",
				scopes: [{ projectId: "handbook", modules: ["adr"] }],
				write: false,
				model: "   ",
			}),
		).toThrow(/Invalid role\.put\.role\.model/);
	});

	test("persona model/thinking validation and the bundled teacher template", async () => {
		expect(() =>
			createPersona({
				teamRoot: root,
				id: "bogus-persona",
				instructions: "x",
				thinking: "not-a-level",
				actor: "Main",
			}),
		).toThrow(/thinking/i);
		const created = createPersona({
			teamRoot: root,
			id: "engineer",
			instructions: "Implement and verify.",
			model: "anthropic/claude-sonnet-4-5",
			thinking: "high",
			actor: "Main",
		});
		expect(created.identity).toMatchObject({ model: "anthropic/claude-sonnet-4-5", thinking: "high" });

		// A single-project root module (`**`) is valid for the read-only teacher.
		const teacherCatalog: TeamCatalogMarker = {
			...docsCatalog(),
			projects: [
				{
					id: "handbook",
					name: "handbook",
					kind: "docs",
					root: "docs/handbook",
					modules: [{ id: "root", paths: ["**"] }],
				},
			],
			roles: [],
		};
		await writeTeamMarkerFileAtomic(path.join(root, ".zeta", "team.json"), teacherCatalog);
		const command = await handleTeamSubcommand(
			["teacher", "--model", "anthropic/claude-opus-4-6", "--thinking", "high"],
			{ cwd: root },
		);
		expect(command).toMatchObject({ ok: true });
		expect(command?.text).toContain("Teacher template ready");
		const installedRole = (await readTeamCatalog(root))?.catalog?.roles.find(role => role.id === "teacher");
		expect(installedRole).toMatchObject({
			id: "teacher",
			lifecycle: "resident",
			write: false,
			model: "anthropic/claude-opus-4-6",
			thinking: "high",
		});
		expect(installedRole?.scopes).toEqual([{ projectId: "handbook", modules: ["root"] }]);
		expect(readPersona(root, "teacher")).toMatchObject({
			id: "teacher",
			role: "teacher",
			enabled: true,
			identity: { model: "anthropic/claude-opus-4-6", thinking: "high" },
		});
		expect(readPersona(root, "teacher")?.identity.instructions).toContain("read-only");
		const second = await installTeacherTemplate(root, { actor: "Main" });
		expect(second.roleChanged).toBe(false);
		expect(second.personaChanged).toBe(false);
		const rolePut = await handleTeamSubcommand(
			[
				"role",
				"put",
				JSON.stringify({
					template: "teacher",
					model: "anthropic/claude-opus-4-6",
					thinking: "low",
				}),
			],
			{ cwd: root },
		);
		expect(rolePut).toMatchObject({ ok: true });
		expect((await readTeamCatalog(root))?.catalog?.roles.find(role => role.id === "teacher")).toMatchObject({
			model: "anthropic/claude-opus-4-6",
			thinking: "low",
		});

		// persona_manage can create the bundled teacher persona template directly.
		const personaRoot = path.join(root, "persona-template-team");
		await writeTeamMarkerFileAtomic(path.join(personaRoot, ".zeta", "team.json"), {
			schemaVersion: 1,
			kind: "team",
			teamId: "persona-t",
			name: "Persona Team",
		});
		const personaTool = PersonaManageTool.createIf({
			cwd: personaRoot,
			hasUI: false,
			getSessionFile: () => null,
			getSessionSpawns: () => "*",
			settings: Settings.isolated(),
			taskDepth: 0,
			getAgentId: () => "Main",
		} as never);
		if (!personaTool) throw new Error("persona_manage missing");
		const createdTemplate = await personaTool.execute("p1", { action: "create", template: "teacher" });
		expect(createdTemplate.details?.persona).toMatchObject({
			id: "teacher",
			role: "teacher",
		});
		expect(readPersona(personaRoot, "teacher")?.identity.instructions).toContain("read-only");
	});

	test("spawn precedence is explicit args > persona > role > CLI default and spawn metadata persists", async () => {
		createPersona({
			teamRoot: root,
			id: "editor",
			role: "editor",
			instructions: "EDITOR_PERSONA_RULE",
			model: "anthropic/claude-sonnet-4-5",
			thinking: "high",
			actor: "Main",
		});
		const captured = new Map<string, ExecutorOptions>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			captured.set(options.id, options);
			return resultFor(options, "done");
		});
		const registry = VibeSessionRegistry.global();

		const editor = await registry.spawn(parent, { cli: "good", role: "editor", prompt: "edit" });
		const editorJob = manager.getJob(editor.jobId);
		if (!editorJob) throw new Error("missing editor job");
		await editorJob.promise;
		expect(captured.get(editor.id)?.modelOverride).toBe("anthropic/claude-sonnet-4-5");
		expect(captured.get(editor.id)?.thinkingLevel).toBe("high" as ConfiguredThinkingLevel);

		const spawnTool = new VibeSpawnTool(parent);
		const explicit = await spawnTool.execute("spawn-1", {
			cli: "good",
			role: "explicit",
			prompt: "explicit work",
			model: "anthropic/claude-opus-4-6",
			thinking: "max",
		});
		const explicitId = explicit.details?.spawned?.id;
		if (!explicitId) throw new Error("missing explicit worker id");
		spawnedIds.push(explicitId);
		const explicitJob = manager.getJob(explicit.details?.spawned?.jobId ?? "");
		if (!explicitJob) throw new Error("missing explicit job");
		await explicitJob.promise;
		expect(captured.get(explicitId)?.modelOverride).toBe("anthropic/claude-opus-4-6");
		expect(captured.get(explicitId)?.thinkingLevel).toBe("max" as ConfiguredThinkingLevel);

		const spawnEntry = lifecycleEntries(sessionManager).find(
			entry => entry.action === "spawn" && entry.id === editor.id,
		);
		expect(spawnEntry).toMatchObject({
			model: "anthropic/claude-sonnet-4-5",
			thinking: "high",
			team: { roleId: "editor", personaId: "editor" },
		});
		const explicitEntry = lifecycleEntries(sessionManager).find(
			entry => entry.action === "spawn" && entry.id === explicitId,
		);
		expect(explicitEntry).toMatchObject({ model: "anthropic/claude-opus-4-6", thinking: "max" });
	});

	test("role model/thinking applies when no persona exists", async () => {
		const captured = Promise.withResolvers<ExecutorOptions>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			captured.resolve(options);
			return resultFor(options, "done");
		});
		const outcome = await spawnWorkerSession(parent, {
			cli: "fast",
			role: "editor",
			prompt: "role defaults",
			persona: "missing-persona",
		});
		const options = await captured.promise;
		expect(options.modelOverride).toBe("role/editor-model");
		expect(options.thinkingLevel).toBe("low" as ConfiguredThinkingLevel);
		const job = manager.getJob(outcome.jobId);
		if (!job) throw new Error("missing role job");
		await job.promise;
	});

	test("modelAgents.worker is an effective default below explicit args/persona/role", async () => {
		const configuredParent = {
			...parent,
			settings: Settings.isolated({
				"task.enableLsp": false,
				modelAgents: { worker: { model: "anthropic/claude-opus-4-6", thinkingLevel: "high" } },
			}),
		} as ToolSession;
		const captured = Promise.withResolvers<ExecutorOptions>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			captured.resolve(options);
			return resultFor(options, "done");
		});
		const outcome = await spawnWorkerSession(configuredParent, {
			cli: "fast",
			role: "explicit",
			prompt: "configured default",
		});
		const options = await captured.promise;
		expect(options.modelOverride).toBe("anthropic/claude-opus-4-6");
		expect(options.thinkingLevel).toBe("high" as ConfiguredThinkingLevel);
		const job = manager.getJob(outcome.jobId);
		if (!job) throw new Error("missing modelAgents job");
		await job.promise;
	});

	test("rehydrate restores persisted override and falls back to persona model/thinking for legacy spawns", async () => {
		createPersona({
			teamRoot: root,
			id: "editor",
			role: "editor",
			instructions: "LEGACY_PERSONA_RULE",
			model: "anthropic/claude-sonnet-4-5",
			thinking: "high",
			actor: "Main",
		});
		const parentFile = sessionManager.getSessionFile();
		if (!parentFile) throw new Error("missing parent file");
		const scope = {
			ownerId: "Main",
			parentSessionId: sessionManager.getSessionId(),
			parentSessionFile: parentFile,
		};
		const childDir = parentFile.slice(0, -6);
		await fs.mkdir(childDir, { recursive: true });
		for (const [id, model, thinking] of [
			["editor-1", "anthropic/claude-opus-4-6", "max"],
			["editor-2", undefined, undefined],
		] as const) {
			const childFile = path.join(childDir, `${id}.jsonl`);
			await fs.writeFile(childFile, childSessionHeader(id, root), "utf8");
			sessionManager.appendCustomEntry(VIBE_LIFECYCLE_CUSTOM_TYPE, {
				version: 1,
				id,
				ownerId: "Main",
				parentSessionId: scope.parentSessionId,
				action: "spawn",
				cli: "fast",
				agent: "sonic",
				childSessionFile: `${id}.jsonl`,
				cwd: root,
				createdAt: Date.now(),
				identity: { role: "editor", generation: id === "editor-1" ? 1 : 2, lifecycle: "resident" },
				...(model ? { model } : {}),
				...(thinking ? { thinking } : {}),
				team: {
					teamRoot: root,
					projectId: "handbook",
					roleId: "editor",
					personaId: "editor",
				},
			});
			sessionManager.appendCustomEntry(VIBE_LIFECYCLE_CUSTOM_TYPE, {
				version: 1,
				id,
				ownerId: "Main",
				parentSessionId: scope.parentSessionId,
				action: "turn-started",
				turn: 1,
			});
			sessionManager.appendCustomEntry(VIBE_LIFECYCLE_CUSTOM_TYPE, {
				version: 1,
				id,
				ownerId: "Main",
				parentSessionId: scope.parentSessionId,
				action: "turn-settled",
				turn: 1,
				accepted: true,
			});
		}
		await sessionManager.flush();
		VibeSessionRegistry.resetGlobalForTests();
		AgentRegistry.resetGlobalForTests();
		AgentRegistry.global().register({ id: "Main", displayName: "Main", kind: "main", status: "idle", session: null });
		const restarted = VibeSessionRegistry.global();
		await expect(restarted.rehydrate(parent)).resolves.toBe(2);
		const views = restarted.view(scope);
		expect(views.find(worker => worker.id === "editor-1")).toMatchObject({
			model: "anthropic/claude-opus-4-6",
			thinking: "max",
			personaId: "editor",
		});
		expect(views.find(worker => worker.id === "editor-2")).toMatchObject({
			model: "anthropic/claude-sonnet-4-5",
			thinking: "high",
			personaId: "editor",
		});
	});

	test("configure updates the live local child session, persists, replays on rehydrate, and next generation inherits", async () => {
		const parentFile = sessionManager.getSessionFile();
		if (!parentFile) throw new Error("missing parent file");
		const sonnet = getBundledModel("anthropic", "claude-sonnet-4-5");
		const opus = getBundledModel("anthropic", "claude-opus-4-6");
		if (!sonnet || !opus) throw new Error("missing bundled anthropic models");
		const liveSettings = Settings.isolated({ "task.enableLsp": false });
		const modelRegistry = {
			getAvailable: () => [sonnet, opus],
			hasConfiguredAuth: () => true,
			authStorage: {},
		};
		let liveModel: Model = sonnet;
		let liveThinking = "medium" as ConfiguredThinkingLevel;
		const liveSession = {
			settings: liveSettings,
			modelRegistry,
			get model() {
				return liveModel;
			},
			configuredThinkingLevel: () => liveThinking,
			setModelTemporary: async (model: Model, thinking?: ConfiguredThinkingLevel) => {
				liveModel = model;
				if (thinking !== undefined) liveThinking = thinking;
			},
			setThinkingLevel: (level: ConfiguredThinkingLevel) => {
				liveThinking = level;
			},
			getGoalModeState: () => undefined,
		};
		const captured: ExecutorOptions[] = [];
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			captured.push(options);
			const childFile = path.resolve(parentFile.slice(0, -6), `${options.id}.jsonl`);
			await fs.mkdir(path.dirname(childFile), { recursive: true });
			await fs.writeFile(childFile, childSessionHeader(options.id, root), "utf8");
			AgentRegistry.global().register({
				id: options.id,
				displayName: options.id,
				kind: "sub",
				parentId: "Main",
				status: "idle",
				session: liveSession as never,
				sessionFile: childFile,
			});
			return resultFor(options, "ready");
		});
		const registry = VibeSessionRegistry.global();
		const spawned = await registry.spawn(parent, { cli: "good", role: "explicit", prompt: "work" });
		const job = manager.getJob(spawned.jobId);
		if (!job) throw new Error("missing job");
		await job.promise;

		const configureTool = new VibeConfigureTool(parent);
		const configured = await configureTool.execute("configure-1", {
			session: spawned.id,
			model: "anthropic/claude-opus-4-6",
			thinking: "high",
		});
		expect(configured.details?.configured).toMatchObject({
			id: spawned.id,
			model: "anthropic/claude-opus-4-6",
			thinking: "high",
			liveUpdated: true,
		});
		expect(liveModel.id).toBe(opus.id);
		expect(liveThinking).toBe("high" as ConfiguredThinkingLevel);
		const scope = {
			ownerId: "Main",
			parentSessionId: sessionManager.getSessionId(),
			parentSessionFile: parentFile,
		};
		expect(registry.view(scope).find(worker => worker.id === spawned.id)).toMatchObject({
			model: "anthropic/claude-opus-4-6",
			thinking: "high",
		});
		const configureEntry = lifecycleEntries(sessionManager).find(
			entry => entry.action === "configure" && entry.id === spawned.id,
		);
		expect(configureEntry).toMatchObject({ model: "anthropic/claude-opus-4-6", thinking: "high" });

		// Thinking-only configure keeps the model and persists the new level.
		const thinkingOnly = await configureWorkerSession(parent, { session: spawned.id, thinking: "low" });
		expect(thinkingOnly).toMatchObject({ model: "anthropic/claude-opus-4-6", thinking: "low", liveUpdated: true });
		expect(liveThinking).toBe("low" as ConfiguredThinkingLevel);

		// Another owner/session scope cannot configure this worker.
		const otherParent = {
			...parent,
			getSessionId: () => "other-parent-session",
			getSessionFile: () => null,
		} as ToolSession;
		await expect(configureWorkerSession(otherParent, { session: spawned.id, thinking: "high" })).rejects.toThrow(
			/Unknown vibe session/,
		);

		// Restart replay restores the configured override from the configure event.
		VibeSessionRegistry.resetGlobalForTests();
		AgentRegistry.resetGlobalForTests();
		AgentRegistry.global().register({ id: "Main", displayName: "Main", kind: "main", status: "idle", session: null });
		const childFile = path.resolve(parentFile.slice(0, -6), `${spawned.id}.jsonl`);
		AgentRegistry.global().register({
			id: spawned.id,
			displayName: spawned.id,
			kind: "sub",
			parentId: "Main",
			status: "parked",
			session: null,
			sessionFile: childFile,
		});
		const restarted = VibeSessionRegistry.global();
		await expect(restarted.rehydrate(parent)).resolves.toBe(1);
		expect(restarted.view(scope).find(worker => worker.id === spawned.id)).toMatchObject({
			model: "anthropic/claude-opus-4-6",
			thinking: "low",
		});

		// The next generation of the same role inherits the configured override.
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			captured.push(options);
			return resultFor(options, "next");
		});
		const next = await restarted.spawn(parent, {
			cli: "good",
			role: "explicit",
			prompt: "next generation",
			newGeneration: true,
		});
		const nextJob = manager.getJob(next.jobId);
		if (!nextJob) throw new Error("missing next job");
		await nextJob.promise;
		const nextOptions = captured.find(options => options.id === next.id);
		expect(nextOptions?.modelOverride).toBe("anthropic/claude-opus-4-6");
		expect(nextOptions?.thinkingLevel).toBe("low" as ConfiguredThinkingLevel);
	});
});
