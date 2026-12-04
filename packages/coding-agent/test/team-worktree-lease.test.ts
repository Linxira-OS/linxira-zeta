/**
 * Team launch ownership: a canonical (or linked) base repository never becomes
 * an agent cwd, and one live session owns each engineer/task worktree until it
 * exits. Read-only browsing (the Team Hub, doctor) opens no session and takes
 * no lease. Fixtures are real temporary directory trees; the lease uses the
 * same OS-file lock directory as the writer lease, isolated here by env.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { assertTeamLaunchAllowed, teamWorktreeRoot } from "../src/team/entry";
import { TeamLaunchRefusalError, TeamWorktreeSessionConflictError } from "../src/team/errors";
import {
	acquireTeamWorktreeLaunchLease,
	acquireTeamWorktreeLease,
	readTeamWorktreeLease,
	teamWorktreeLeasePath,
} from "../src/team/worktree-lease";

const TEAM_ID = "acme";
const previousLockDir = process.env.PI_REPO_LOCK_DIR;
let scratch: string;
let teamRoot: string;
let pmRoot: string;
let repoRoot: string;
let homeRoot: string;
let taskRoot: string;
let externalRepo: string;
let lockDir: string;
let deadPid: number;

async function writeJson(file: string, value: unknown): Promise<void> {
	await fs.mkdir(path.dirname(file), { recursive: true });
	await Bun.write(file, `${JSON.stringify(value, null, "\t")}\n`);
}

beforeAll(async () => {
	scratch = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-team-worktree-"));
	lockDir = path.join(scratch, "locks");
	process.env.PI_REPO_LOCK_DIR = lockDir;
	teamRoot = path.join(scratch, "acme-team");
	pmRoot = path.join(teamRoot, "pms", "core");
	repoRoot = path.join(teamRoot, "repos", "api");
	homeRoot = path.join(teamRoot, "worktrees", "api", "core", "alice", "home");
	taskRoot = path.join(teamRoot, "worktrees", "api", "core", "alice", "T-101");
	externalRepo = path.join(scratch, "external-api");
	deadPid = 2_147_483_647;

	for (const dir of [pmRoot, repoRoot, homeRoot, taskRoot, externalRepo]) {
		await fs.mkdir(dir, { recursive: true });
	}
	await writeJson(path.join(teamRoot, ".zeta", "team.json"), {
		schemaVersion: 1,
		kind: "team",
		teamId: TEAM_ID,
		name: "Acme",
	});
	await writeJson(path.join(pmRoot, ".zeta", "pm.json"), {
		schemaVersion: 1,
		kind: "pm",
		teamId: TEAM_ID,
		pmId: "core",
		name: "Core",
	});
	await writeJson(path.join(externalRepo, ".zeta", "team-member.json"), {
		schemaVersion: 1,
		kind: "team-member",
		teamId: TEAM_ID,
		repoName: "external-api",
		teamRoot,
	});
});

beforeEach(async () => {
	await fs.rm(lockDir, { recursive: true, force: true });
});

afterAll(async () => {
	if (previousLockDir === undefined) delete process.env.PI_REPO_LOCK_DIR;
	else process.env.PI_REPO_LOCK_DIR = previousLockDir;
	await fs.rm(scratch, { recursive: true, force: true });
});

describe("Team base-repo launch", () => {
	test("refuses the canonical base repository and any folder inside it", async () => {
		expect(() => assertTeamLaunchAllowed(repoRoot)).toThrow(TeamLaunchRefusalError);
		expect(() => assertTeamLaunchAllowed(path.join(repoRoot, "packages", "api"))).toThrow(/not an agent workspace/i);
		await expect(acquireTeamWorktreeLaunchLease(repoRoot)).rejects.toBeInstanceOf(TeamLaunchRefusalError);
	});

	test("refuses an externally linked base repository", async () => {
		expect(() => assertTeamLaunchAllowed(externalRepo)).toThrow(/linked Team base repository/i);
	});

	test("allows the Team root, PM workspace, and engineer/task worktrees", async () => {
		for (const dir of [teamRoot, pmRoot, homeRoot, taskRoot]) {
			expect(() => assertTeamLaunchAllowed(dir)).not.toThrow();
		}
	});

	test("does not lease read-only Hub/PM browsing directories", async () => {
		expect(await acquireTeamWorktreeLaunchLease(teamRoot)).toBeUndefined();
		expect(await acquireTeamWorktreeLaunchLease(pmRoot)).toBeUndefined();
		expect(await acquireTeamWorktreeLaunchLease(scratch)).toBeUndefined();
		expect(await readTeamWorktreeLease(teamRoot)).toBeUndefined();
	});
});

describe("Team worktree session ownership", () => {
	test("resolves a worktree root from a nested cwd", () => {
		expect(teamWorktreeRoot(path.join(taskRoot, "packages", "tui"))).toBe(teamWorktreeRoot(taskRoot));
		expect(teamWorktreeRoot(repoRoot)).toBeUndefined();
	});

	test("refuses a second live session and admits it after the owner releases", async () => {
		const first = await acquireTeamWorktreeLaunchLease(homeRoot);
		expect(first?.worktreeRoot).toBe(teamWorktreeRoot(homeRoot));
		await expect(acquireTeamWorktreeLaunchLease(homeRoot)).rejects.toBeInstanceOf(TeamWorktreeSessionConflictError);

		await first?.release();
		const second = await acquireTeamWorktreeLaunchLease(homeRoot);
		expect(second).toBeDefined();
		await second?.release();
	});

	test("release removes the owner file and is idempotent", async () => {
		const lease = await acquireTeamWorktreeLease(homeRoot);
		const file = teamWorktreeLeasePath(homeRoot);
		expect(await Bun.file(file).exists()).toBe(true);
		expect((await readTeamWorktreeLease(homeRoot))?.pid).toBe(process.pid);

		await lease.release();
		expect(await readTeamWorktreeLease(homeRoot)).toBeUndefined();
		expect(await Bun.file(file).exists()).toBe(false);
		await lease.release();
	});

	test("refuses a live session in another process and reclaims its lease after exit", async () => {
		const source = pathToFileURL(path.join(import.meta.dir, "../src/team/worktree-lease.ts")).href;
		// No timers: the child holds until its stdin closes, so the parent controls
		// exactly how long the owner is live.
		const script = `
			import { once } from "node:events";
			import { acquireTeamWorktreeLease } from ${JSON.stringify(source)};
			await acquireTeamWorktreeLease(${JSON.stringify(taskRoot)}, { label: "child session" });
			console.log("held");
			process.stdin.resume();
			await once(process.stdin, "end");
		`;
		const child = Bun.spawn([process.execPath, "-e", script], {
			env: { ...process.env, PI_REPO_LOCK_DIR: lockDir },
			stdin: "pipe",
			stdout: "pipe",
			stderr: "pipe",
		});
		const reader = child.stdout.getReader();
		const decoder = new TextDecoder();
		let output = "";
		while (!output.includes("held")) {
			const { value, done } = await reader.read();
			if (done) throw new Error(`child exited before leasing: ${await new Response(child.stderr).text()}`);
			output += decoder.decode(value, { stream: true });
		}
		await expect(acquireTeamWorktreeLease(taskRoot)).rejects.toBeInstanceOf(TeamWorktreeSessionConflictError);
		child.stdin.end();
		await child.exited;
		// The child exited without releasing; its dead PID makes the lease stale.
		const reclaimed = await acquireTeamWorktreeLease(taskRoot);
		expect((await readTeamWorktreeLease(taskRoot))?.pid).toBe(process.pid);
		await reclaimed.release();
	}, 15_000);

	test("reclaims a lease left by a dead process and releaseSync cleans up", async () => {
		const file = teamWorktreeLeasePath(taskRoot);
		await writeJson(file, {
			token: "dead-owner",
			pid: deadPid,
			host: os.hostname(),
			startedAt: Date.now() - 60_000,
			label: "crashed zetacode",
		});

		const lease = await acquireTeamWorktreeLease(taskRoot);
		expect((await readTeamWorktreeLease(taskRoot))?.pid).toBe(process.pid);
		lease.releaseSync();
		expect(await Bun.file(file).exists()).toBe(false);
	});
});
