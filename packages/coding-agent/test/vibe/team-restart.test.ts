/**
 * Team/Vibe restart and terminal-cleanup regressions:
 *
 * - a spawn that never began a turn is tombstoned and its module lease released;
 * - turn-settlement persistence failure and scope suspension release module
 *   leases and retire stale room members with a truthful lease view;
 * - a failed spawn cancels its registered job, keeps the original error, and
 *   releases its lease even when the terminal tombstone write fails.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { AsyncJobManager } from "../../src/async/job-manager";
import { Settings } from "../../src/config/settings";
import { AgentRegistry } from "../../src/registry/agent-registry";
import { RoomService } from "../../src/rooms/service";
import { resetRoomRuntimeForTests } from "../../src/rooms/transport";
import { CURRENT_SESSION_VERSION } from "../../src/session/session-entries";
import { SessionManager } from "../../src/session/session-manager";
import { writeTeamMarkerFileAtomic, type TeamCatalogMarker } from "../../src/team/catalog";
import { TeamLeaseManager } from "../../src/team/scope";
import * as executorModule from "../../src/task/executor";
import type { ExecutorOptions } from "../../src/task/executor";
import type { SingleResult } from "../../src/task/task-details";
import type { ToolSession } from "../../src/tools";
import { VIBE_LIFECYCLE_CUSTOM_TYPE } from "../../src/vibe/lifecycle";
import { VibeSessionRegistry } from "../../src/vibe/runtime";
import { ensureTeam, isActiveTeamScope, snapshot as readTeamSnapshot } from "../../src/vibe/team-rooms";

function docsCatalog(): TeamCatalogMarker {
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
			},
		],
		policy: {
			defaultLifecycle: "ephemeral",
			maxResidents: 4,
			allowCrossProjectRead: true,
			requireModuleScope: true,
		},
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

interface ActiveScope {
	readonly ownerId: string;
	readonly parentSessionId: string;
	readonly parentSessionFile: string;
}

function lifecycleData(data: unknown): { action?: string; id?: string; reason?: string } | undefined {
	if (typeof data !== "object" || data === null) return undefined;
	return data as { action?: string; id?: string; reason?: string };
}

function lifecyclePayload(entry: { type: string; customType?: string; data?: unknown }):
	| {
			action?: string;
			id?: string;
			reason?: string;
	  }
	| undefined {
	if (entry.type !== "custom" || entry.customType !== VIBE_LIFECYCLE_CUSTOM_TYPE) return undefined;
	return lifecycleData(entry.data);
}

describe("Team/Vibe restart and terminal cleanup", () => {
	let root: string;
	let manager: AsyncJobManager;
	let sessionManager: SessionManager;
	let parent: ToolSession;
	let previousRoomsDb: string | undefined;

	beforeEach(async () => {
		AgentRegistry.resetGlobalForTests();
		VibeSessionRegistry.resetGlobalForTests();
		previousRoomsDb = process.env.ZETA_ROOMS_DB;
		root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-vibe-team-restart-"));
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
		sessionManager.appendMessage({
			role: "user",
			content: "seed",
			timestamp: Date.now(),
		});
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
		RoomService.resetGlobalForTests();
		resetRoomRuntimeForTests();
		if (previousRoomsDb === undefined) delete process.env.ZETA_ROOMS_DB;
		else process.env.ZETA_ROOMS_DB = previousRoomsDb;
		await fs.rm(root, { recursive: true, force: true });
	});

	async function docsFixture(): Promise<void> {
		await writeTeamMarkerFileAtomic(path.join(root, ".zeta", "team.json"), docsCatalog());
		await fs.mkdir(path.join(root, "docs/handbook/adr"), { recursive: true });
		await fs.writeFile(path.join(root, "docs/handbook/adr/001.md"), "original\n", "utf8");
	}

	function activeScope(): ActiveScope {
		const parentSessionFile = sessionManager.getSessionFile();
		if (!parentSessionFile) throw new Error("Expected parent session file");
		return {
			ownerId: "Main",
			parentSessionId: sessionManager.getSessionId(),
			parentSessionFile: path.resolve(parentSessionFile),
		};
	}

	function activateTeamScope(scope: ActiveScope): void {
		const registry = VibeSessionRegistry.global();
		registry.activateScope(scope, true, {
			getAgentId: () => scope.ownerId,
			getSessionId: () => scope.parentSessionId,
			getSessionFile: () => scope.parentSessionFile,
		});
		ensureTeam(scope, scope.parentSessionId);
	}

	test("rehydrate tombstones a zero-turn spawn and releases its module lease", async () => {
		await docsFixture();
		const scope = activeScope();
		const workerId = "editor-1";
		const childFile = path.join(scope.parentSessionFile.slice(0, -6), `${workerId}.jsonl`);
		await fs.mkdir(path.dirname(childFile), { recursive: true });
		await fs.writeFile(childFile, childSessionHeader(workerId, root), "utf8");
		const leaseManager = new TeamLeaseManager(root);
		const lease = await leaseManager.acquire({
			projectId: "handbook",
			moduleId: "adr",
			roleId: "editor",
			agentId: workerId,
			sessionId: scope.parentSessionId,
		});
		expect(await Bun.file(lease.file).exists()).toBe(true);
		sessionManager.appendCustomEntry(VIBE_LIFECYCLE_CUSTOM_TYPE, {
			version: 1,
			id: workerId,
			ownerId: scope.ownerId,
			parentSessionId: scope.parentSessionId,
			action: "spawn",
			cli: "fast",
			agent: "sonic",
			childSessionFile: `${workerId}.jsonl`,
			cwd: root,
			createdAt: Date.now(),
			identity: { role: "editor", generation: 1, lifecycle: "resident" },
		});
		await sessionManager.flush();

		const registry = VibeSessionRegistry.global();
		await expect(registry.rehydrate(parent)).resolves.toBe(0);

		const tombstone = sessionManager.getEntries().find(entry => {
			const payload = lifecyclePayload(entry);
			return payload?.action === "tombstone" && payload.id === workerId;
		});
		expect(tombstone).toBeDefined();
		expect(lifecyclePayload(tombstone!)).toMatchObject({ action: "tombstone", reason: "spawn-failed" });
		expect(await Bun.file(lease.file).exists()).toBe(false);
		expect(registry.view(scope)).toEqual([]);
	});

	test("rehydrate tombstones a zero-turn spawn whose child transcript never materialized", async () => {
		await docsFixture();
		const scope = activeScope();
		const workerId = "editor-2";
		const leaseManager = new TeamLeaseManager(root);
		const lease = await leaseManager.acquire({
			projectId: "handbook",
			moduleId: "adr",
			roleId: "editor",
			agentId: workerId,
			sessionId: scope.parentSessionId,
		});
		sessionManager.appendCustomEntry(VIBE_LIFECYCLE_CUSTOM_TYPE, {
			version: 1,
			id: workerId,
			ownerId: scope.ownerId,
			parentSessionId: scope.parentSessionId,
			action: "spawn",
			cli: "fast",
			agent: "sonic",
			childSessionFile: `${workerId}.jsonl`,
			cwd: root,
			createdAt: Date.now(),
			identity: { role: "editor", generation: 2, lifecycle: "resident" },
		});
		await sessionManager.flush();

		const registry = VibeSessionRegistry.global();
		await expect(registry.rehydrate(parent)).resolves.toBe(0);

		const tombstone = sessionManager.getEntries().find(entry => {
			const payload = lifecyclePayload(entry);
			return payload?.action === "tombstone" && payload.id === workerId;
		});
		expect(tombstone).toBeDefined();
		expect(lifecyclePayload(tombstone!)).toMatchObject({ action: "tombstone", reason: "spawn-failed" });
		expect(await Bun.file(lease.file).exists()).toBe(false);
	});

	test("a failed spawn cancels its job, releases its lease, and preserves the original error", async () => {
		await docsFixture();
		const scope = activeScope();
		activateTeamScope(scope);
		let aborted = false;
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			const waiter = Promise.withResolvers<void>();
			const onAbort = () => {
				aborted = true;
				waiter.reject(new Error("aborted"));
			};
			if (options.signal?.aborted) onAbort();
			else options.signal?.addEventListener("abort", onAbort, { once: true });
			await waiter.promise.catch(() => undefined);
			return resultFor(options, "never");
		});
		const originalAppend = sessionManager.appendCustomEntry.bind(sessionManager);
		vi.spyOn(sessionManager, "appendCustomEntry").mockImplementation((customType, data, ...rest) => {
			const payload = customType === VIBE_LIFECYCLE_CUSTOM_TYPE ? lifecycleData(data) : undefined;
			if (payload?.action === "tombstone" && payload.reason === "spawn-failed") {
				throw new Error("tombstone write failed");
			}
			return originalAppend(customType, data, ...rest);
		});
		const registry = VibeSessionRegistry.global();
		registry.setTeardownGraceForTesting(500);
		const syncSpy = vi.spyOn(registry, "syncTeamMembers").mockRejectedValueOnce(new Error("sync exploded"));

		await expect(registry.spawn(parent, { cli: "fast", role: "editor", prompt: "work" })).rejects.toThrow(
			"sync exploded",
		);

		expect(syncSpy).toHaveBeenCalled();
		expect(aborted).toBe(true);
		expect(manager.getRunningJobs()).toHaveLength(0);
		const leaseFile = new TeamLeaseManager(root).leaseFile("handbook", "adr");
		expect(await Bun.file(leaseFile).exists()).toBe(false);
		// The unpersisted tombstone leaves the dead record retryable by mode exit.
		const records = registry.view(scope);
		expect(records).toHaveLength(1);
		expect(records[0]).toMatchObject({
			state: "dead",
			lease: { status: "released" },
		});
	});

	test("turn-settled persistence failure releases leases and retires the room member", async () => {
		await docsFixture();
		const scope = activeScope();
		activateTeamScope(scope);
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options =>
			resultFor(options, "handbook updated"),
		);
		const originalAppend = sessionManager.appendCustomEntry.bind(sessionManager);
		let failedSettle = false;
		vi.spyOn(sessionManager, "appendCustomEntry").mockImplementation((customType, data, ...rest) => {
			const payload = customType === VIBE_LIFECYCLE_CUSTOM_TYPE ? lifecycleData(data) : undefined;
			if (!failedSettle && payload?.action === "turn-settled") {
				failedSettle = true;
				throw new Error("settle write failed");
			}
			return originalAppend(customType, data, ...rest);
		});
		const registry = VibeSessionRegistry.global();
		const spawned = await registry.spawn(parent, { cli: "fast", role: "editor", prompt: "work" });
		const job = manager.getJob(spawned.jobId);
		if (!job) throw new Error("missing job");
		await job.promise;

		const leaseFile = new TeamLeaseManager(root).leaseFile("handbook", "adr");
		expect(await Bun.file(leaseFile).exists()).toBe(false);
		const worker = registry.view(scope).find(entry => entry.id === spawned.id);
		expect(worker).toMatchObject({
			state: "dead",
			lease: { status: "released" },
		});
		expect(readTeamSnapshot(scope).team.members.map(member => member.agentId)).not.toContain(spawned.id);
		expect(readTeamSnapshot(scope).team.members.find(member => member.agentId === "Main")?.homeSessionId).toBe(
			scope.parentSessionId,
		);
	});

	test("suspendScope releases Team leases and retires room membership while a turn is in flight", async () => {
		await docsFixture();
		const scope = activeScope();
		activateTeamScope(scope);
		const started = Promise.withResolvers<void>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			started.resolve();
			const waiter = Promise.withResolvers<void>();
			const abort = () => waiter.reject(new Error("aborted"));
			if (options.signal?.aborted) abort();
			else options.signal?.addEventListener("abort", abort, { once: true });
			await waiter.promise.catch(() => undefined);
			return resultFor(options, "cancelled");
		});
		const registry = VibeSessionRegistry.global();
		registry.setTeardownGraceForTesting(500);
		const spawned = await registry.spawn(parent, { cli: "fast", role: "editor", prompt: "work" });
		await started.promise;
		const member = readTeamSnapshot(scope).team.members.find(entry => entry.agentId === spawned.id);
		expect(member?.homeSessionId).toBe(scope.parentSessionId);

		await expect(registry.suspendScope(scope, manager)).resolves.toBe(1);

		const leaseFile = new TeamLeaseManager(root).leaseFile("handbook", "adr");
		expect(await Bun.file(leaseFile).exists()).toBe(false);
		expect(manager.getRunningJobs()).toHaveLength(0);
		expect(registry.view(scope)).toEqual([]);
		expect(isActiveTeamScope(scope)).toBe(false);
		expect(readTeamSnapshot(scope).team.members.map(entry => entry.agentId)).not.toContain(spawned.id);
	});
});
