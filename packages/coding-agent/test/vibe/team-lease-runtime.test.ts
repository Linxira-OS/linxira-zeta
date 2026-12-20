/**
 * Runtime Team lease/audit regressions (D3, D6, D7, D8, D15, D16, D17):
 *
 * - a replacement generation is admitted after the old worker settles idle,
 *   with per-turn leases ensuring the old worker cannot write alongside it;
 * - active turns heartbeat their module lease and fail on token mismatch;
 * - rehydrate restores Team scope/persona/identity and releases stale leases;
 * - a failed/aborted turn still audits/reverts out-of-scope writes and reports
 *   the violation in its failure result;
 * - role.put narrowing/retirement is revalidated before a live worker's turn;
 * - spawn refuses base-repo and outside-binding cwds before mutating state.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { AsyncJobManager } from "../../src/async/job-manager";
import { Settings } from "../../src/config/settings";
import { AgentRegistry } from "../../src/registry/agent-registry";
import { CURRENT_SESSION_VERSION } from "../../src/session/session-entries";
import { extractSessionInit, SessionManager } from "../../src/session/session-manager";
import { readTeamAudit } from "../../src/team/audit";
import { writeTeamMarkerFileAtomic, type TeamCatalogMarker } from "../../src/team/catalog";
import { applyTeamConfigOperation } from "../../src/team/config-ops";
import { assertTeamWriteAllowed, buildTeamWorkerScope, TeamLeaseManager } from "../../src/team/scope";
import * as executorModule from "../../src/task/executor";
import type { ExecutorOptions } from "../../src/task/executor";
import type { SingleResult } from "../../src/task/task-details";
import type { ToolSession } from "../../src/tools";
import { VibeSessionRegistry } from "../../src/vibe/runtime";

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
				modules: [
					{ id: "adr", paths: ["adr/**"] },
					{ id: "notes", paths: ["notes/**"] },
				],
			},
		],
		roles: [
			{
				id: "editor",
				purpose: "handbook editing",
				lifecycle: "resident",
				scopes: [{ projectId: "handbook", modules: ["adr"] }],
				write: true,
			},
			{
				id: "editor2",
				purpose: "second handbook editor",
				lifecycle: "resident",
				scopes: [{ projectId: "handbook", modules: ["adr"] }],
				write: true,
			},
			{
				id: "viewer",
				purpose: "read-only reviewer",
				lifecycle: "resident",
				scopes: [{ projectId: "handbook", modules: ["adr"] }],
				write: false,
			},
		],
		policy: {
			defaultLifecycle: "ephemeral",
			maxResidents: 4,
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
			timestamp: "2026-12-19T00:00:00.000Z",
			cwd,
		}),
		JSON.stringify({
			type: "session_init",
			id: "si",
			parentId: null,
			timestamp: "2026-12-19T00:00:00.000Z",
			systemPrompt: "system",
			task: "work",
			tools: ["read"],
		}),
	].join("\n");
}

function createMockWorkerSession(): unknown {
	return {
		sessionManager: {
			getEntries: () => [],
			buildSessionContext: () => ({ mode: "none" }),
			getSessionFile: () => null,
		},
		getGoalModeState: () => undefined,
		getEnabledToolNames: () => [],
		settings: Settings.isolated({ "goal.enabled": false }),
		isStreaming: false,
	};
}

function makeEditorScope(teamRoot: string, modules: readonly string[]) {
	const catalog = docsCatalog({
		roles: docsCatalog().roles.map(role =>
			role.id === "editor" ? { ...role, scopes: [{ projectId: "handbook", modules: [...modules] }] } : role,
		),
	});
	const role = catalog.roles.find(entry => entry.id === "editor")!;
	return buildTeamWorkerScope({
		teamRoot,
		catalog,
		role,
		projectId: "handbook",
		workspaceRoot: path.join(teamRoot, "worktrees", "handbook", "editor", "home"),
	});
}

describe("Vibe Team lease and restart regressions", () => {
	let root: string;
	let manager: AsyncJobManager;
	let sessionManager: SessionManager;
	let parent: ToolSession;
	let previousStaleMs: string | undefined;

	beforeEach(async () => {
		AgentRegistry.resetGlobalForTests();
		VibeSessionRegistry.resetGlobalForTests();
		previousStaleMs = process.env.PI_TEAM_LEASE_STALE_MS;
		delete process.env.PI_TEAM_LEASE_STALE_MS;
		root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-vibe-team-lease-"));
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
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		await manager.dispose({ timeoutMs: 100 });
		await sessionManager.close().catch(() => undefined);
		VibeSessionRegistry.resetGlobalForTests();
		AgentRegistry.resetGlobalForTests();
		if (previousStaleMs === undefined) delete process.env.PI_TEAM_LEASE_STALE_MS;
		else process.env.PI_TEAM_LEASE_STALE_MS = previousStaleMs;
		await fs.rm(root, { recursive: true, force: true });
	});

	async function docsFixture(catalog = docsCatalog()): Promise<void> {
		await writeTeamMarkerFileAtomic(path.join(root, ".zeta", "team.json"), catalog);
		await fs.mkdir(path.join(root, "docs/handbook/adr"), { recursive: true });
		await fs.mkdir(path.join(root, "docs/handbook/notes"), { recursive: true });
		await fs.writeFile(path.join(root, "docs/handbook/adr/001.md"), "original\n", "utf8");
		await fs.mkdir(path.join(root, ".zeta", "personas"), { recursive: true });
		await fs.writeFile(
			path.join(root, ".zeta", "personas", "editor.json"),
			JSON.stringify({
				id: "editor",
				name: "Handbook Editor",
				purpose: "edits adr",
				instructions: "PERSONA_EDITOR_RULE",
			}),
			"utf8",
		);
	}

	function registerWorker(options: ExecutorOptions): void {
		const parentFile = sessionManager.getSessionFile();
		if (!parentFile) return;
		const sessionFile = path.resolve(parentFile.slice(0, -6), `${options.id}.jsonl`);
		if (AgentRegistry.global().get(options.id)) return;
		AgentRegistry.global().register({
			id: options.id,
			displayName: options.id,
			kind: "sub",
			parentId: "Main",
			status: "idle",
			session: createMockWorkerSession() as never,
			sessionFile,
		});
	}

	test("D3 newGeneration after idle succeeds and the old worker cannot write alongside it", async () => {
		await docsFixture();
		const gate1 = Promise.withResolvers<void>();
		const captured1 = Promise.withResolvers<ExecutorOptions>();
		const gate2 = Promise.withResolvers<void>();
		const captured2 = Promise.withResolvers<ExecutorOptions>();
		let calls = 0;
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			calls++;
			if (calls === 1) {
				captured1.resolve(options);
				await gate1.promise;
			} else {
				captured2.resolve(options);
				await gate2.promise;
			}
			registerWorker(options);
			return resultFor(options, "done");
		});
		const registry = VibeSessionRegistry.global();
		const first = await registry.spawn(parent, { cli: "fast", role: "editor", prompt: "first" });
		await captured1.promise;
		const leaseFile = new TeamLeaseManager(root).leaseFile("handbook", "adr");
		expect(await Bun.file(leaseFile).exists()).toBe(true);
		gate1.resolve();
		const firstJob = manager.getJob(first.jobId);
		if (!firstJob) throw new Error("missing first job");
		await firstJob.promise;
		expect(await Bun.file(leaseFile).exists()).toBe(false);
		const scope = {
			ownerId: "Main",
			parentSessionId: sessionManager.getSessionId(),
			parentSessionFile: sessionManager.getSessionFile() ?? null,
		};
		expect(registry.view(scope)[0]).toMatchObject({ state: "idle", lease: { status: "released" } });

		const second = await registry.spawn(parent, {
			cli: "fast",
			role: "editor",
			prompt: "replacement",
			newGeneration: true,
		});
		await captured2.promise;
		expect(second.id).not.toBe(first.id);
		expect(await Bun.file(leaseFile).exists()).toBe(true);

		const oldSend = await registry.send(parent, { session: first.id, message: "old worker turn" });
		if (oldSend.mode !== "turn" || !oldSend.jobId) throw new Error("expected old worker turn job");
		const oldJob = manager.getJob(oldSend.jobId);
		if (!oldJob) throw new Error("missing old job");
		await oldJob.promise;
		expect(oldJob.status).toBe("failed");
		expect(oldJob.errorText ?? "").toMatch(/already held|lease/i);
		expect(calls).toBe(2);

		gate2.resolve();
		const secondJob = manager.getJob(second.jobId);
		if (!secondJob) throw new Error("missing second job");
		await secondJob.promise;
		expect(await Bun.file(leaseFile).exists()).toBe(false);
	});

	test("D6 runtime heartbeat detects a stolen token and fails the active turn", async () => {
		await docsFixture();
		process.env.PI_TEAM_LEASE_STALE_MS = "15";
		const gate = Promise.withResolvers<void>();
		const aborted = Promise.withResolvers<void>();
		const captured = Promise.withResolvers<ExecutorOptions>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			captured.resolve(options);
			if (options.signal?.aborted) aborted.resolve();
			else options.signal?.addEventListener("abort", () => aborted.resolve(), { once: true });
			await Promise.race([gate.promise, aborted.promise]);
			registerWorker(options);
			return resultFor(options, "done");
		});
		const registry = VibeSessionRegistry.global();
		const first = await registry.spawn(parent, { cli: "fast", role: "editor", prompt: "running" });
		await captured.promise;
		const leaseManager = new TeamLeaseManager(root);
		const leaseFile = leaseManager.leaseFile("handbook", "adr");
		const before = JSON.parse(await fs.readFile(leaseFile, "utf8")) as { heartbeatAt: number; token: string };
		expect(before.token).toBeTypeOf("string");

		// A stolen token fails the active turn on the next heartbeat instead of
		// silently continuing without a lease.
		await leaseManager.createLeaseForTests({
			projectId: "handbook",
			moduleId: "adr",
			roleId: "editor",
			agentId: "stolen-owner",
			token: "stolen-token",
			pid: process.pid,
			host: os.hostname(),
			acquiredAt: Date.now(),
			heartbeatAt: Date.now(),
		});
		const firstJob = manager.getJob(first.jobId);
		if (!firstJob) throw new Error("missing first job");
		await firstJob.promise;
		expect(firstJob.status).toBe("failed");
		expect(firstJob.errorText ?? "").toMatch(/no longer held/);
		gate.resolve();
	});

	test("D7 rehydrate restores Team scope/persona/identity and persisted session_init carries the scope", async () => {
		await docsFixture();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			registerWorker(options);
			return resultFor(options, "first done");
		});
		const registry = VibeSessionRegistry.global();
		const spawned = await registry.spawn(parent, { cli: "fast", role: "editor", prompt: "work" });
		const firstJob = manager.getJob(spawned.jobId);
		if (!firstJob) throw new Error("missing job");
		await firstJob.promise;
		await sessionManager.flush();

		const spawnEntry = sessionManager.getEntries().find(entry => {
			if (entry.type !== "custom" || entry.customType !== "vibe-session-lifecycle") return false;
			const data = entry.data;
			return typeof data === "object" && data !== null && "action" in data && data.action === "spawn";
		});
		expect(spawnEntry).toBeDefined();
		if (!spawnEntry || spawnEntry.type !== "custom") throw new Error("missing spawn entry");
		const spawnData = spawnEntry.data as {
			id?: string;
			team?: { projectId?: string; roleId?: string; personaId?: string; identityPrompt?: string };
		};
		expect(spawnData.id).toBe(spawned.id);
		expect(spawnData.team).toMatchObject({ projectId: "handbook", roleId: "editor", personaId: "editor" });
		expect(String(spawnData.team?.identityPrompt ?? "")).toContain("PERSONA_EDITOR_RULE");

		// Simulate a restart: fresh registry, state only from the persisted journal.
		const parentFile = sessionManager.getSessionFile();
		if (!parentFile) throw new Error("missing parent session file");
		const childFile = path.resolve(parentFile.slice(0, -6), `${spawned.id}.jsonl`);
		await fs.mkdir(path.dirname(childFile), { recursive: true });
		await fs.writeFile(childFile, childSessionHeader(spawned.id, root), "utf8");
		VibeSessionRegistry.resetGlobalForTests();
		AgentRegistry.resetGlobalForTests();
		AgentRegistry.global().register({ id: "Main", displayName: "Main", kind: "main", status: "idle", session: null });
		AgentRegistry.global().register({
			id: spawned.id,
			displayName: spawned.id,
			kind: "sub",
			parentId: "Main",
			status: "parked",
			session: createMockWorkerSession() as never,
			sessionFile: childFile,
		});
		const restarted = VibeSessionRegistry.global();
		await expect(restarted.rehydrate(parent)).resolves.toBe(1);
		const scope = {
			ownerId: "Main",
			parentSessionId: sessionManager.getSessionId(),
			parentSessionFile: sessionManager.getSessionFile() ?? null,
		};
		const restored = restarted.view(scope).find(entry => entry.id === spawned.id);
		expect(restored).toMatchObject({
			projectId: "handbook",
			modules: ["adr"],
			personaId: "editor",
			lease: { status: "released" },
		});

		vi.spyOn(executorModule, "runSubagentFollowUpTurn").mockImplementation(async options => ({
			index: 0,
			id: options.id,
			agent: options.agent.name,
			agentSource: options.agent.source,
			task: options.message,
			exitCode: 0,
			output: "reloaded",
			stderr: "",
			truncated: false,
			durationMs: 1,
			tokens: 0,
			requests: 1,
		}));
		const sent = await restarted.send(parent, { session: spawned.id, message: "after reload" });
		if (sent.mode !== "turn" || !sent.jobId) throw new Error("expected reload turn");
		const sentJob = manager.getJob(sent.jobId);
		if (!sentJob) throw new Error("missing reload job");
		await sentJob.promise;
		expect(restarted.view(scope).find(entry => entry.id === spawned.id)?.modules).toEqual(["adr"]);

		// The persisted session_init contract carries teamWriteScope for cold revival.
		const init = {
			systemPrompt: ["system"],
			task: "work",
			tools: ["read"],
			teamWriteScope: {
				teamRoot: root,
				roleId: "editor",
				personaId: "editor",
				projectId: "handbook",
				projectKind: "docs" as const,
				projectRoot: path.join(root, "docs/handbook"),
				workspaceRoot: path.join(root, "worktrees/handbook/editor/home"),
				modules: ["adr"],
				paths: ["adr/**"],
				bindings: [],
				write: true,
				inPlace: false,
				lifecycle: "resident" as const,
				allowCrossProjectRead: true,
			},
		};
		sessionManager.appendSessionInit(init);
		expect(extractSessionInit(sessionManager.getEntries())?.teamWriteScope).toEqual(init.teamWriteScope);
		expect(() =>
			assertTeamWriteAllowed(
				{ cwd: init.teamWriteScope.workspaceRoot, teamWriteScope: init.teamWriteScope },
				path.join(init.teamWriteScope.workspaceRoot, "outside/leak.md"),
			),
		).toThrow(/outside role "editor" module scope/);
	});

	test("D8 failed executor turn still audits/reverts out-of-scope writes and reports the violation", async () => {
		await docsFixture();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			registerWorker(options);
			const leak = path.join(options.cwd, "outside", "leak.md");
			await fs.mkdir(path.dirname(leak), { recursive: true });
			await fs.writeFile(leak, "leak\n", "utf8");
			throw new Error("executor exploded");
		});
		const registry = VibeSessionRegistry.global();
		const spawned = await registry.spawn(parent, { cli: "fast", role: "editor", prompt: "work" });
		const job = manager.getJob(spawned.jobId);
		if (!job) throw new Error("missing job");
		await job.promise;
		expect(job.status).toBe("failed");
		const errorText = job.errorText ?? job.resultText ?? "";
		expect(errorText).toContain("executor exploded");
		expect(errorText).toContain("Lease violation");
		expect(errorText).toContain("outside/leak.md");
		const workspaceRoot = path.join(root, "worktrees", "handbook", "editor", "home");
		expect(await fs.stat(path.join(workspaceRoot, "outside/leak.md")).catch(() => undefined)).toBeUndefined();
		const scope = {
			ownerId: "Main",
			parentSessionId: sessionManager.getSessionId(),
			parentSessionFile: sessionManager.getSessionFile() ?? null,
		};
		expect(registry.view(scope)[0]?.violations).toEqual(["outside/leak.md"]);
		expect(await Bun.file(new TeamLeaseManager(root).leaseFile("handbook", "adr")).exists()).toBe(false);
	});

	test("D16 role.put narrowing/retirement revalidates a live worker on its next turn", async () => {
		await docsFixture();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			registerWorker(options);
			return resultFor(options, "done");
		});
		const registry = VibeSessionRegistry.global();
		const spawned = await registry.spawn(parent, { cli: "fast", role: "editor", prompt: "first" });
		const firstJob = manager.getJob(spawned.jobId);
		if (!firstJob) throw new Error("missing job");
		await firstJob.promise;

		// Narrow the role to notes only; the live worker's old adr scope must not persist.
		await applyTeamConfigOperation(root, "role.put", {
			role: {
				id: "editor",
				purpose: "handbook notes",
				lifecycle: "resident",
				scopes: [{ projectId: "handbook", modules: ["notes"] }],
				write: true,
			},
		});
		const captured = Promise.withResolvers<ExecutorOptions>();
		vi.spyOn(executorModule, "runSubagentFollowUpTurn").mockImplementation(async options => {
			captured.resolve({
				...(options as unknown as ExecutorOptions),
				cwd: root,
				agent: options.agent,
			});
			return {
				index: 0,
				id: options.id,
				agent: options.agent.name,
				agentSource: options.agent.source,
				task: options.message,
				exitCode: 0,
				output: "narrowed",
				stderr: "",
				truncated: false,
				durationMs: 1,
				tokens: 0,
				requests: 1,
			};
		});
		const sent = await registry.send(parent, { session: spawned.id, message: "next turn" });
		if (sent.mode !== "turn" || !sent.jobId) throw new Error("expected narrowed turn");
		const sentJob = manager.getJob(sent.jobId);
		if (!sentJob) throw new Error("missing narrowed job");
		await sentJob.promise;
		expect(sentJob.status).toBe("completed");
		await captured.promise;
		const workerScope = {
			ownerId: "Main",
			parentSessionId: sessionManager.getSessionId(),
			parentSessionFile: sessionManager.getSessionFile() ?? null,
		};
		expect(registry.view(workerScope).find(entry => entry.id === spawned.id)?.modules).toEqual(["notes"]);
		expect(
			readTeamAudit(root).some(
				record =>
					record.action === "worker.revalidate" &&
					record.outcome === "ok" &&
					Array.isArray(record.modules) &&
					record.modules.length === 1 &&
					record.modules[0] === "notes",
			),
		).toBe(true);
		const workspaceRoot = path.join(root, "worktrees", "handbook", "editor", "home");
		expect(() =>
			assertTeamWriteAllowed(
				{ cwd: workspaceRoot, teamWriteScope: makeEditorScope(root, ["notes"]) },
				path.join(workspaceRoot, "notes/new.md"),
			),
		).not.toThrow();

		await applyTeamConfigOperation(root, "role.put", {
			role: { id: "editor", retired: true, reason: "done" },
		});
		const retired = await registry.send(parent, { session: spawned.id, message: "retired turn" });
		if (retired.mode !== "turn" || !retired.jobId) throw new Error("expected retired turn");
		const retiredJob = manager.getJob(retired.jobId);
		if (!retiredJob) throw new Error("missing retired job");
		await retiredJob.promise;
		expect(retiredJob.status).toBe("failed");
		expect(retiredJob.errorText ?? "").toMatch(/retired/);
		const audit = readTeamAudit(root);
		expect(audit.some(record => record.action === "config.role.put" && record.outcome === "ok")).toBe(true);
		expect(
			audit.some(
				record =>
					record.action === "worker.revalidate" &&
					record.outcome === "error" &&
					String(record.error ?? "").includes("retired"),
			),
		).toBe(true);
		expect(audit.some(record => record.action === "generation.assign" && record.outcome === "ok")).toBe(true);
	});

	test("D18 Team workers in distinct modules run in parallel in one checkout while same module stays exclusive", async () => {
		const base = docsCatalog();
		const catalog = docsCatalog({
			projects: base.projects.map(project => ({ ...project, inPlace: true })),
			roles: [
				...base.roles,
				{
					id: "notes-editor",
					purpose: "handbook notes",
					lifecycle: "resident",
					scopes: [{ projectId: "handbook", modules: ["notes"] }],
					write: true,
				},
			],
		});
		await docsFixture(catalog);
		for (const id of ["notes-editor", "editor2"]) {
			await fs.writeFile(
				path.join(root, ".zeta", "personas", `${id}.json`),
				JSON.stringify({ id, name: id, purpose: "test", instructions: `PERSONA_${id}` }),
				"utf8",
			);
		}
		const started: string[] = [];
		const bothStarted = Promise.withResolvers<void>();
		const gate = Promise.withResolvers<void>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			started.push(options.id);
			if (started.length === 2) bothStarted.resolve();
			await gate.promise;
			registerWorker(options);
			return resultFor(options, "done");
		});
		const registry = VibeSessionRegistry.global();
		const first = await registry.spawn(parent, { cli: "fast", role: "editor", prompt: "edit adr" });
		const second = await registry.spawn(parent, { cli: "fast", role: "notes-editor", prompt: "edit notes" });
		const firstJob = manager.getJob(first.jobId);
		const secondJob = manager.getJob(second.jobId);
		if (!firstJob || !secondJob) throw new Error("missing parallel jobs");
		const outcome = await Promise.race([
			bothStarted.promise.then(() => "both"),
			firstJob.promise.then(
				() => "settled",
				() => "settled",
			),
			secondJob.promise.then(
				() => "settled",
				() => "settled",
			),
		]);
		expect(outcome).toBe("both");
		expect(started).toHaveLength(2);
		const leaseManager = new TeamLeaseManager(root);
		expect(await Bun.file(leaseManager.leaseFile("handbook", "adr")).exists()).toBe(true);
		expect(await Bun.file(leaseManager.leaseFile("handbook", "notes")).exists()).toBe(true);

		// A second worker for the same project/module is still refused while the
		// first holds that module lease.
		const conflict = await registry.spawn(parent, { cli: "fast", role: "editor2", prompt: "edit adr too" });
		const conflictJob = manager.getJob(conflict.jobId);
		if (!conflictJob) throw new Error("missing conflict job");
		await conflictJob.promise;
		expect(conflictJob.status).toBe("failed");
		expect(conflictJob.errorText ?? "").toMatch(/already held|lease/i);
		expect(started).toHaveLength(2);

		gate.resolve();
		await Promise.all([firstJob.promise, secondJob.promise]);
		expect(firstJob.status).toBe("completed");
		expect(secondJob.status).toBe("completed");
		expect(await Bun.file(leaseManager.leaseFile("handbook", "adr")).exists()).toBe(false);
		expect(await Bun.file(leaseManager.leaseFile("handbook", "notes")).exists()).toBe(false);
	});

	test("D17 spawn refuses base-repo and outside-binding cwds before record/lease mutation", async () => {
		await docsFixture();
		const baseRepo = path.join(root, "repos", "handbook");
		await fs.mkdir(baseRepo, { recursive: true });
		const outside = path.join(root, "outside-role");
		await fs.mkdir(outside, { recursive: true });
		const wrongRoleWorktree = path.join(root, "worktrees", "handbook", "someone-else", "home");
		await fs.mkdir(wrongRoleWorktree, { recursive: true });
		const registry = VibeSessionRegistry.global();
		const scope = {
			ownerId: "Main",
			parentSessionId: sessionManager.getSessionId(),
			parentSessionFile: sessionManager.getSessionFile() ?? null,
		};

		await expect(
			registry.spawn(parent, { cli: "fast", role: "editor", prompt: "base", cwd: baseRepo }),
		).rejects.toThrow(/base repository|not an agent workspace/i);
		await expect(
			registry.spawn(parent, { cli: "fast", role: "editor", prompt: "outside", cwd: outside }),
		).rejects.toThrow(/outside role "editor" project "handbook" binding/);
		await expect(
			registry.spawn(parent, { cli: "fast", role: "editor", prompt: "wrong-role", cwd: wrongRoleWorktree }),
		).rejects.toThrow(/outside role "editor" project "handbook" binding/);

		expect(registry.view(scope)).toEqual([]);
		expect(await new TeamLeaseManager(root).list()).toEqual([]);
		expect(manager.getRunningJobs()).toHaveLength(0);
	});
});
