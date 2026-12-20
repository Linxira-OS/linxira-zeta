import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { repoLockPath, withRepoLock } from "../../src/utils/repo-lock";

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

async function writeStaleLock(): Promise<void> {
	const child = Bun.spawn([process.execPath, "-e", "process.exit(0)"]);
	await child.exited;
	const owner = {
		token: `dead-${Date.now()}`,
		pid: child.pid,
		host: os.hostname(),
		at: Date.now() - 60_000,
	};
	await fs.mkdir(lockDir, { recursive: true });
	await fs.writeFile(repoLockPath(repo), `${JSON.stringify(owner)}\n`, "utf8");
}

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

	it("reclaims a stale dead-process lock and releases cleanly", async () => {
		await writeStaleLock();
		let ran = false;
		await withRepoLock(repo, async () => {
			ran = true;
		});
		expect(ran).toBeTrue();
		expect(await Bun.file(repoLockPath(repo)).exists()).toBeFalse();
	});

	it("serializes concurrent stealers of one stale lock", async () => {
		await writeStaleLock();
		let active = 0;
		let peak = 0;
		await Promise.all(
			Array.from({ length: 8 }, () =>
				withRepoLock(repo, async () => {
					active++;
					peak = Math.max(peak, active);
					await Promise.resolve();
					active--;
				}),
			),
		);
		expect(peak).toBe(1);
		expect(await Bun.file(repoLockPath(repo)).exists()).toBeFalse();
	});
});
