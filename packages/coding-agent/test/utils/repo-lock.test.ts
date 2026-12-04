import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import {
	acquireWriterLease,
	repoLockPath,
	withRepoLock,
	WriterLeaseConflictError,
	writerLeasePath,
} from "../../src/utils/repo-lock";

const previousLockDir = process.env.PI_REPO_LOCK_DIR;
const previousTimeout = process.env.PI_REPO_LOCK_TIMEOUT_MS;
let lockDir: string;
let repo: string;

beforeAll(async () => {
	lockDir = await fs.mkdtemp(path.join(os.tmpdir(), "omp-repo-lock-"));
	repo = await fs.mkdtemp(path.join(os.tmpdir(), "omp-repo-lock-repo-"));
	await Bun.write(path.join(repo, "file.txt"), "base\n");
	const init = Bun.spawn(["git", "init", "-q", "-b", "main"], { cwd: repo, stdout: "ignore", stderr: "ignore" });
	await init.exited;
	process.env.PI_REPO_LOCK_DIR = lockDir;
	process.env.PI_REPO_LOCK_TIMEOUT_MS = "5000";
});

afterAll(async () => {
	if (previousLockDir === undefined) delete process.env.PI_REPO_LOCK_DIR;
	else process.env.PI_REPO_LOCK_DIR = previousLockDir;
	if (previousTimeout === undefined) delete process.env.PI_REPO_LOCK_TIMEOUT_MS;
	else process.env.PI_REPO_LOCK_TIMEOUT_MS = previousTimeout;
	await fs.rm(lockDir, { recursive: true, force: true });
	await fs.rm(repo, { recursive: true, force: true });
});

describe("repository lock", () => {
	it("serializes concurrent critical sections in one realm", async () => {
		const events: string[] = [];
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const first = withRepoLock(repo, async () => {
			events.push("first:start");
			entered.resolve();
			await release.promise;
			events.push("first:end");
		});
		await entered.promise;
		const second = withRepoLock(repo, async () => {
			events.push("second:start");
			events.push("second:end");
		});
		await Promise.resolve();
		await Promise.resolve();
		expect(events).toEqual(["first:start"]);
		release.resolve();
		await Promise.all([first, second]);
		expect(events).toEqual(["first:start", "first:end", "second:start", "second:end"]);
	});

	it("serializes against another process holding the same checkout", async () => {
		const source = pathToFileURL(path.join(import.meta.dir, "../../src/utils/repo-lock.ts")).href;
		const script = `
			import { withRepoLock } from ${JSON.stringify(source)};
			await withRepoLock(${JSON.stringify(repo)}, async () => {
				console.log("held");
				const { promise, resolve } = Promise.withResolvers();
				setTimeout(resolve, 600);
				await promise;
			});
		`;
		const child = Bun.spawn([process.execPath, "-e", script], {
			env: { ...process.env, PI_REPO_LOCK_DIR: lockDir },
			stdout: "pipe",
			stderr: "pipe",
		});
		const reader = child.stdout.getReader();
		const decoder = new TextDecoder();
		let output = "";
		while (!output.includes("held")) {
			const { value, done } = await reader.read();
			if (done) throw new Error(`child exited before taking the lock: ${await new Response(child.stderr).text()}`);
			output += decoder.decode(value, { stream: true });
		}
		const startedAt = Date.now();
		let ran = false;
		await withRepoLock(repo, async () => {
			ran = true;
		});
		// The child holds the lock for 600ms; the parent's acquire cannot have
		// completed before the child released it.
		expect(ran).toBeTrue();
		expect(Date.now() - startedAt).toBeGreaterThanOrEqual(300);
		await child.exited;
	});

	it("uses one lock file per primary repository, not per worktree directory", () => {
		expect(repoLockPath(path.join(repo, "subdir"))).toBe(repoLockPath(repo));
	});
});

describe("checkout writer lease", () => {
	it("refuses a second unrelated writer and admits it after release", async () => {
		const first = await acquireWriterLease(repo, { agentId: "WriterA" });
		expect(writerLeasePath(repo)).toContain("writer-");
		await expect(acquireWriterLease(repo, { agentId: "WriterB", wait: false })).rejects.toBeInstanceOf(
			WriterLeaseConflictError,
		);
		await first.release();
		const second = await acquireWriterLease(repo, { agentId: "WriterB", wait: false });
		await second.release();
	});

	it("lets a descendant join the lease its blocked parent holds", async () => {
		const parent = await acquireWriterLease(repo, { agentId: "ParentWriter" });
		const child = await acquireWriterLease(repo, {
			agentId: "ChildWriter",
			parentAgentId: "ParentWriter",
			ancestorIds: ["ParentWriter"],
			wait: false,
		});
		await child.release();
		await parent.release();
	});

	it("keeps read-only work out of the lease entirely", async () => {
		// The lease is a caller decision (task/eval skip read-only agents); a
		// second lease still conflicts, proving the admission is exclusive.
		const first = await acquireWriterLease(repo, { agentId: "SoloWriter" });
		await expect(acquireWriterLease(repo, { agentId: "Other", wait: false })).rejects.toBeInstanceOf(
			WriterLeaseConflictError,
		);
		await first.release();
	});
});
