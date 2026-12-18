import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { AgentRegistry } from "../../src/registry/agent-registry";
import { WriterLeaseConflictError } from "../../src/utils/repo-lock";
import { acquireVibeWorkerWriterLease, vibeWorkerLeaseCwd } from "../../src/vibe/runtime";

const previousLockDir = process.env.PI_REPO_LOCK_DIR;
const previousWriterTimeout = process.env.PI_WRITER_LEASE_TIMEOUT_MS;
let root: string;
let repo: string;
let plain: string;
let baseRepo: string;
let engineerWorktree: string;
let worktreeOne: string;
let worktreeTwo: string;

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
	root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-vibe-writer-"));
	process.env.PI_REPO_LOCK_DIR = path.join(root, "locks");
	// A simultaneous second worker must surface its conflict in this test, not
	// wait out the 30-minute production lease timeout.
	process.env.PI_WRITER_LEASE_TIMEOUT_MS = "150";
	repo = path.join(root, "repo");
	plain = path.join(root, "plain");
	baseRepo = path.join(root, "team", "repos", "r");
	engineerWorktree = path.join(root, "team", "worktrees", "r", "pm", "alice", "home");
	worktreeOne = path.join(root, "worktrees", "worker-one");
	worktreeTwo = path.join(root, "worktrees", "worker-two");
	await gitInit(repo);
	await Bun.write(path.join(repo, "base.txt"), "base\n");
	await git(repo, ["add", "."]);
	await git(repo, ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-qm", "init"]);
	await git(repo, ["worktree", "add", "-q", "-b", "worker-one", worktreeOne, "HEAD"]);
	await git(repo, ["worktree", "add", "-q", "-b", "worker-two", worktreeTwo, "HEAD"]);
	await fs.mkdir(plain, { recursive: true });
	await fs.mkdir(path.join(root, "team", ".zeta"), { recursive: true });
	await Bun.write(
		path.join(root, "team", ".zeta", "team.json"),
		JSON.stringify({ schemaVersion: 1, kind: "team", teamId: "team-1", name: "Team" }),
	);
	await gitInit(baseRepo);
	await gitInit(engineerWorktree);
});

afterAll(async () => {
	if (previousLockDir === undefined) delete process.env.PI_REPO_LOCK_DIR;
	else process.env.PI_REPO_LOCK_DIR = previousLockDir;
	if (previousWriterTimeout === undefined) delete process.env.PI_WRITER_LEASE_TIMEOUT_MS;
	else process.env.PI_WRITER_LEASE_TIMEOUT_MS = previousWriterTimeout;
	await fs.rm(root, { recursive: true, force: true });
});

describe("vibe worker checkout isolation", () => {
	it("leases the shared checkout per worker turn and releases it", async () => {
		const first = await acquireVibeWorkerWriterLease(repo, "WorkerOne", "Main");
		expect(first).toBeDefined();
		expect(first?.checkoutRoot).toBe(repo);
		await first?.release();
		const second = await acquireVibeWorkerWriterLease(repo, "WorkerTwo", "Main");
		expect(second?.agentId).toBe("WorkerTwo");
		await second?.release();
	});

	it("leaves a non-repository working directory without a lease", async () => {
		expect(await acquireVibeWorkerWriterLease(plain, "Worker", "Main")).toBeUndefined();
	});

	it("refuses a Team canonical base repository before writing", async () => {
		await expect(acquireVibeWorkerWriterLease(baseRepo, "Worker", "Main")).rejects.toThrow(/not an agent workspace/i);
	});

	it("serializes two Vibe workers sharing one Team engineer worktree", async () => {
		const first = await acquireVibeWorkerWriterLease(engineerWorktree, "WorkerOne", "Main");
		expect(first?.checkoutRoot).toBe(engineerWorktree);
		// The second worker never writes: it cannot take the checkout while the
		// first holds it, and the refusal names the live holder.
		await expect(acquireVibeWorkerWriterLease(engineerWorktree, "WorkerTwo", "Main")).rejects.toBeInstanceOf(
			WriterLeaseConflictError,
		);
		await first?.release();
		const retry = await acquireVibeWorkerWriterLease(engineerWorktree, "WorkerTwo", "Main");
		expect(retry?.agentId).toBe("WorkerTwo");
		await retry?.release();
	});

	it("lets Vibe workers in separate linked worktrees hold concurrent leases", async () => {
		const first = await acquireVibeWorkerWriterLease(worktreeOne, "WorkerOne", "Main");
		const second = await acquireVibeWorkerWriterLease(worktreeTwo, "WorkerTwo", "Main");
		expect(first?.checkoutRoot).toBe(worktreeOne);
		expect(second?.checkoutRoot).toBe(worktreeTwo);
		await Promise.all([first?.release(), second?.release()]);
	});

	it("resolves the lease cwd from a live worker session before the director root", () => {
		const registry = AgentRegistry.global();
		const id = "VibeWorkerLeaseCwdTest";
		registry.register({
			id,
			displayName: id,
			kind: "sub",
			status: "running",
			session: { sessionManager: { getCwd: () => worktreeOne } } as never,
		});
		try {
			expect(vibeWorkerLeaseCwd(repo, id, repo)).toBe(worktreeOne);
		} finally {
			registry.unregister(id);
		}
	});
});
