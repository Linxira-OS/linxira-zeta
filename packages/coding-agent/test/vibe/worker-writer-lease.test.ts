import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { AsyncJobManager } from "../../src/async/job-manager";
import { Settings } from "../../src/config/settings";
import { AgentRegistry } from "../../src/registry/agent-registry";
import * as executorModule from "../../src/task/executor";
import type { ToolSession } from "../../src/tools";
import { resolveVibeWorkerTurnCwd, VibeSessionRegistry } from "../../src/vibe/runtime";

const previousLockDir = process.env.PI_REPO_LOCK_DIR;
let root: string;
let repo: string;
let baseRepo: string;
let liveWorkerCwd: string;

async function gitInit(dir: string): Promise<void> {
	await fs.mkdir(dir, { recursive: true });
	await Bun.write(path.join(dir, ".keep"), "");
	await git(dir, ["init", "-q", "-b", "main"]);
}

async function git(dir: string, args: string[]): Promise<void> {
	const child = Bun.spawn(["git", ...args], { cwd: dir, stdout: "ignore", stderr: "ignore" });
	await child.exited;
}

beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-vibe-worker-concurrency-"));
	process.env.PI_REPO_LOCK_DIR = path.join(root, "locks");
	repo = path.join(root, "repo");
	baseRepo = path.join(root, "team", "repos", "r");
	liveWorkerCwd = path.join(root, "worktrees", "worker-one");
	await gitInit(repo);
	await gitInit(baseRepo);
	await fs.mkdir(path.join(root, "team", ".zeta"), { recursive: true });
	await Bun.write(
		path.join(root, "team", ".zeta", "team.json"),
		JSON.stringify({ schemaVersion: 1, kind: "team", teamId: "team-1", name: "Team" }),
	);
});

afterEach(() => {
	vi.restoreAllMocks();
	VibeSessionRegistry.resetGlobalForTests();
	AgentRegistry.resetGlobalForTests();
});

afterAll(async () => {
	if (previousLockDir === undefined) delete process.env.PI_REPO_LOCK_DIR;
	else process.env.PI_REPO_LOCK_DIR = previousLockDir;
	await fs.rm(root, { recursive: true, force: true });
});

function resultFor(options: executorModule.ExecutorOptions, output: string) {
	return {
		index: options.index,
		id: options.id,
		agent: options.agent.name,
		agentSource: options.agent.source,
		task: options.task,
		exitCode: 0,
		output,
		stderr: "",
		truncated: false,
		durationMs: 1,
		tokens: 0,
		requests: 0,
	};
}

function parentSession(manager: AsyncJobManager): ToolSession {
	return {
		cwd: root,
		settings: Settings.isolated(),
		asyncJobManager: manager,
		getAgentId: () => "Main",
		getSessionId: () => "vibe-parallel-parent",
		getSessionFile: () => null,
		getArtifactsDir: () => null,
		taskDepth: 0,
		enableLsp: false,
	} as unknown as ToolSession;
}

describe("Vibe worker checkout concurrency", () => {
	it("runs two Vibe workers sharing one checkout concurrently", async () => {
		const manager = new AsyncJobManager({ onJobComplete: () => {} });
		const parent = parentSession(manager);
		const started: Array<{ id: string; cwd: string }> = [];
		const bothStarted = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			started.push({ id: options.id, cwd: options.cwd });
			if (started.length === 2) bothStarted.resolve();
			await release.promise;
			return resultFor(options, "done");
		});
		const registry = VibeSessionRegistry.global();
		const jobIds: string[] = [];
		try {
			const first = await registry.spawn(parent, {
				cli: "fast",
				role: "worker-one",
				prompt: "write in the shared checkout",
				cwd: repo,
			});
			const second = await registry.spawn(parent, {
				cli: "fast",
				role: "worker-two",
				prompt: "also write in the shared checkout",
				cwd: repo,
			});
			jobIds.push(first.jobId, second.jobId);
			const jobs = jobIds.map(jobId => manager.getJob(jobId)?.promise).filter(Boolean) as Promise<unknown>[];
			const outcome = await Promise.race([
				bothStarted.promise.then(() => "both"),
				...jobs.map(job =>
					job.then(
						() => "settled",
						() => "settled",
					),
				),
			]);
			expect(outcome).toBe("both");
			expect(started).toHaveLength(2);
			expect(started.map(entry => entry.cwd)).toEqual([repo, repo]);
			release.resolve();
			await Promise.all(jobs);
			expect(manager.getJob(jobIds[0]!)?.status).toBe("completed");
			expect(manager.getJob(jobIds[1]!)?.status).toBe("completed");
		} finally {
			release.resolve();
			await Promise.allSettled(jobIds.map(jobId => manager.getJob(jobId)?.promise ?? Promise.resolve()));
			await manager.dispose({ timeoutMs: 100 });
		}
	});

	it("refuses a Team canonical base repository before spawning a worker", async () => {
		const manager = new AsyncJobManager({ onJobComplete: () => {} });
		const parent = parentSession(manager);
		const run = vi.spyOn(executorModule, "runSubprocess");
		try {
			await expect(
				VibeSessionRegistry.global().spawn(parent, {
					cli: "fast",
					role: "worker-base",
					prompt: "write in base repository",
					cwd: baseRepo,
				}),
			).rejects.toThrow(/not an agent workspace/i);
			expect(run).not.toHaveBeenCalled();
			expect(manager.getRunningJobs()).toHaveLength(0);
		} finally {
			await manager.dispose({ timeoutMs: 100 });
		}
	});

	it("resolves the worker turn cwd from a live session before the recorded spawn cwd", () => {
		const registry = AgentRegistry.global();
		const id = "VibeWorkerTurnCwdTest";
		registry.register({
			id,
			displayName: id,
			kind: "sub",
			status: "running",
			session: { sessionManager: { getCwd: () => liveWorkerCwd } } as never,
		});
		try {
			expect(resolveVibeWorkerTurnCwd(repo, id, repo)).toBe(liveWorkerCwd);
			expect(resolveVibeWorkerTurnCwd(repo, "MissingWorker", repo)).toBe(repo);
		} finally {
			registry.unregister(id);
		}
	});
});
