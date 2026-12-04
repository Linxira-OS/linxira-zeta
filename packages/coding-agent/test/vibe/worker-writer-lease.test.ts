import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { acquireVibeWorkerWriterLease } from "../../src/vibe/runtime";

const previousLockDir = process.env.PI_REPO_LOCK_DIR;
let root: string;
let repo: string;
let plain: string;
let baseRepo: string;

async function gitInit(dir: string): Promise<void> {
	await fs.mkdir(dir, { recursive: true });
	await Bun.write(path.join(dir, ".keep"), "");
	const child = Bun.spawn(["git", "init", "-q", "-b", "main"], { cwd: dir, stdout: "ignore", stderr: "ignore" });
	await child.exited;
}

beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-vibe-writer-"));
	process.env.PI_REPO_LOCK_DIR = path.join(root, "locks");
	repo = path.join(root, "repo");
	plain = path.join(root, "plain");
	baseRepo = path.join(root, "team", "repos", "r");
	await gitInit(repo);
	await fs.mkdir(plain, { recursive: true });
	await fs.mkdir(path.join(root, "team", ".zeta"), { recursive: true });
	await Bun.write(
		path.join(root, "team", ".zeta", "team.json"),
		JSON.stringify({ schemaVersion: 1, kind: "team", teamId: "team-1", name: "Team" }),
	);
	await gitInit(baseRepo);
});

afterAll(async () => {
	if (previousLockDir === undefined) delete process.env.PI_REPO_LOCK_DIR;
	else process.env.PI_REPO_LOCK_DIR = previousLockDir;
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

	it("refuses a Team canonical base repository", async () => {
		await expect(acquireVibeWorkerWriterLease(baseRepo, "Worker", "Main")).rejects.toThrow(/base repository/i);
	});
});
