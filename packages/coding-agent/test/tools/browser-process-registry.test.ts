import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { getDaemonRuntimeDir } from "@linxiraos/pi-utils";
import { Process, ProcessStatus } from "@linxiraos/pi-natives";
import {
	browserProcessMatches,
	browserProcessRegistryDir,
	collectBrowserProcessRecords,
	registerBrowserProcess,
	resetBrowserProcessRegistryForTest,
	sweepBrowserJanitor,
	terminateOwnedBrowserProcesses,
} from "@linxiraos/zeta/tools/browser/process-registry";

const cleanupDirs: string[] = [];
const cleanupPids: number[] = [];

async function deadPid(): Promise<number> {
	const proc = Bun.spawn([process.execPath, "-e", ""], { stdout: "ignore", stderr: "ignore" });
	await proc.exited;
	return proc.pid;
}

function liveSleeper(): { pid: number; kill: () => void } {
	const proc = Bun.spawn([process.execPath, "-e", "await Bun.sleep(30_000)"], {
		stdin: "ignore",
		stdout: "ignore",
		stderr: "ignore",
	});
	cleanupPids.push(proc.pid);
	return {
		pid: proc.pid,
		kill: () => {
			try {
				proc.kill("SIGKILL");
			} catch {}
		},
	};
}

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

async function waitForDead(pid: number, what: string): Promise<void> {
	for (let i = 0; i < 400; i++) {
		if (!alive(pid)) return;
		await Bun.sleep(10);
	}
	throw new Error(`Timed out waiting for ${what} (pid ${pid}) to die`);
}

function makeProject(): string {
	const projectDir = path.join(os.tmpdir(), `omp-browser-proc-test-${crypto.randomUUID()}`);
	cleanupDirs.push(getDaemonRuntimeDir(projectDir));
	return projectDir;
}

afterEach(async () => {
	resetBrowserProcessRegistryForTest();
	for (const pid of cleanupPids.splice(0)) {
		try {
			process.kill(pid, "SIGKILL");
		} catch {}
	}
	for (const dir of cleanupDirs.splice(0)) {
		await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
	}
});

describe("browser process registry — durable records", () => {
	it("writes an atomic per-process JSON record with ownership metadata", async () => {
		const projectDir = makeProject();
		const sleeper = liveSleeper();
		const expectedStart = Process.fromPid(sleeper.pid)?.startTime() ?? null;

		await registerBrowserProcess({
			pid: sleeper.pid,
			kind: "spawned-app",
			executable: "/opt/fake/chrome",
			profileDir: "/tmp/omp-chrome-profile-fake",
			projectDir,
			ownerSessionId: "session-1",
			daemonName: "zeta.browser.headless",
		});

		const file = path.join(browserProcessRegistryDir(projectDir), `${sleeper.pid}.json`);
		const record = (await Bun.file(file).json()) as Record<string, unknown>;
		expect(record).toMatchObject({
			pid: sleeper.pid,
			kind: "spawned-app",
			executable: "/opt/fake/chrome",
			profileDir: "/tmp/omp-chrome-profile-fake",
			projectDir,
			ownerPid: process.pid,
			ownerSessionId: "session-1",
			daemonName: "zeta.browser.headless",
		});
		expect(record.startTime).toBe(expectedStart);
		expect(typeof record.updatedAt).toBe("number");
		expect(browserProcessMatches(record as never)).toBe(true);

		const collected = await collectBrowserProcessRecords({ projectDir });
		expect(collected).toHaveLength(1);
		expect(collected[0]?.pid).toBe(sleeper.pid);
	});

	it("tolerates corrupt and torn record files without throwing or acting on them", async () => {
		const projectDir = makeProject();
		const dir = browserProcessRegistryDir(projectDir);
		await fs.mkdir(dir, { recursive: true });
		await Bun.write(path.join(dir, "111.json"), "{not-json");
		await Bun.write(path.join(dir, "222.json"), JSON.stringify({ pid: "not-a-number" }));
		await Bun.write(path.join(dir, "333.json"), JSON.stringify({ pid: 333, startTime: 1, kind: "process-local" }));
		const collected = await collectBrowserProcessRecords({ projectDir });
		expect(collected).toEqual([]);

		const result = await sweepBrowserJanitor({
			projectDir,
			tempDirs: [],
			isOwnerAlive: () => false,
		});
		expect(result).toEqual({ killed: 0, removedRecords: 0, removedProfiles: 0 });
	});
});

describe("browser process janitor — dead owner vs live owner and borrowed endpoints", () => {
	it("kills a dead owner's verified process and removes its record and temp profile", async () => {
		const projectDir = makeProject();
		const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "omp-browser-janitor-"));
		cleanupDirs.push(tempRoot);
		const profileDir = path.join(tempRoot, "omp-chrome-profile-dead-owner");
		await fs.mkdir(profileDir, { recursive: true });
		await Bun.write(path.join(profileDir, "DevToolsActivePort"), "9222\n/devtools/browser/x\n");
		const sleeper = liveSleeper();
		const owner = await deadPid();
		await registerBrowserProcess({
			pid: sleeper.pid,
			kind: "process-local",
			executable: process.execPath,
			profileDir,
			projectDir,
			ownerPid: owner,
			ownerSessionId: "dead-session",
		});

		const result = await sweepBrowserJanitor({ projectDir, tempDirs: [tempRoot] });

		expect(result.killed).toBe(1);
		expect(result.removedRecords).toBe(1);
		expect(result.removedProfiles).toBe(1);
		await waitForDead(sleeper.pid, "dead-owner browser");
		expect(await Bun.file(path.join(browserProcessRegistryDir(projectDir), `${sleeper.pid}.json`)).exists()).toBe(
			false,
		);
		expect(await Bun.file(path.join(profileDir, "DevToolsActivePort")).exists()).toBe(false);
	});

	it("skips a live owner and keeps its process and record", async () => {
		const projectDir = makeProject();
		const sleeper = liveSleeper();
		await registerBrowserProcess({
			pid: sleeper.pid,
			kind: "spawned-app",
			executable: path.basename(process.execPath),
			projectDir,
			ownerPid: process.pid,
		});
		const result = await sweepBrowserJanitor({ projectDir, tempDirs: [], isOwnerAlive: id => id === process.pid });
		expect(result).toEqual({ killed: 0, removedRecords: 0, removedProfiles: 0 });
		expect(alive(sleeper.pid)).toBe(true);
		expect(await Bun.file(path.join(browserProcessRegistryDir(projectDir), `${sleeper.pid}.json`)).exists()).toBe(
			true,
		);
	});

	it("never kills when the recorded start time does not match (pid reuse guard)", async () => {
		const projectDir = makeProject();
		const sleeper = liveSleeper();
		const actual = Process.fromPid(sleeper.pid)?.startTime() ?? null;
		expect(actual).not.toBeNull();
		const owner = await deadPid();
		await registerBrowserProcess({
			pid: sleeper.pid,
			startTime: (actual ?? 0) - 10_000,
			kind: "process-local",
			executable: process.execPath,
			projectDir,
			ownerPid: owner,
		});

		const result = await sweepBrowserJanitor({ projectDir, tempDirs: [] });

		expect(result.killed).toBe(0);
		expect(result.removedRecords).toBe(1);
		expect(alive(sleeper.pid)).toBe(true);
		expect(Process.fromPid(sleeper.pid)?.status()).toBe(ProcessStatus.Running);
	});

	it("does not touch borrowed processes with no record", async () => {
		const projectDir = makeProject();
		const borrowed = liveSleeper();
		const result = await sweepBrowserJanitor({ projectDir, tempDirs: [] });
		expect(result.killed).toBe(0);
		expect(alive(borrowed.pid)).toBe(true);
	});

	it("never kills a shared-daemon record by owner death", async () => {
		const projectDir = makeProject();
		const sleeper = liveSleeper();
		const owner = await deadPid();
		await registerBrowserProcess({
			pid: sleeper.pid,
			kind: "shared-daemon",
			executable: process.execPath,
			projectDir,
			ownerPid: owner,
			daemonName: "zeta.browser.headless",
		});
		const result = await sweepBrowserJanitor({ projectDir, tempDirs: [] });
		expect(result.killed).toBe(0);
		expect(alive(sleeper.pid)).toBe(true);
		expect(await Bun.file(path.join(browserProcessRegistryDir(projectDir), `${sleeper.pid}.json`)).exists()).toBe(
			true,
		);
	});

	it("force-terminates only the target session's owned records", async () => {
		const projectDir = makeProject();
		const mine = liveSleeper();
		const other = liveSleeper();
		await registerBrowserProcess({
			pid: mine.pid,
			kind: "spawned-app",
			executable: process.execPath,
			projectDir,
			ownerSessionId: "session-mine",
		});
		await registerBrowserProcess({
			pid: other.pid,
			kind: "spawned-app",
			executable: process.execPath,
			projectDir,
			ownerSessionId: "session-other",
		});

		expect(await terminateOwnedBrowserProcesses("session-mine", { projectDir, tempDirs: [] })).toBe(1);

		await waitForDead(mine.pid, "session-owned browser");
		expect(alive(other.pid)).toBe(true);
		expect(await Bun.file(path.join(browserProcessRegistryDir(projectDir), `${mine.pid}.json`)).exists()).toBe(false);
		expect(await Bun.file(path.join(browserProcessRegistryDir(projectDir), `${other.pid}.json`)).exists()).toBe(true);
	});
});

describe("browser process janitor — orphan profiles", () => {
	it("removes old unrecorded omp-chrome-profile directories but never user profiles", async () => {
		const projectDir = makeProject();
		const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "omp-browser-profile-scan-"));
		cleanupDirs.push(tempRoot);
		const oldProfile = path.join(tempRoot, "omp-chrome-profile-old");
		const userProfile = path.join(tempRoot, "user-chrome-profile");
		await fs.mkdir(oldProfile, { recursive: true });
		await fs.mkdir(userProfile, { recursive: true });
		await Bun.write(path.join(oldProfile, "DevToolsActivePort"), "1\n/x\n");
		await Bun.write(path.join(userProfile, "Preferences"), "{}");
		const old = new Date(Date.now() - 120_000);
		await fs.utimes(oldProfile, old, old);

		const result = await sweepBrowserJanitor({
			projectDir,
			tempDirs: [tempRoot],
			profileGraceMs: 60_000,
		});

		expect(result.removedProfiles).toBe(1);
		expect(await Bun.file(oldProfile).exists()).toBe(false);
		expect(await Bun.file(path.join(userProfile, "Preferences")).exists()).toBe(true);
	});

	it("keeps a temporary profile referenced by a live process", async () => {
		const projectDir = makeProject();
		const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "omp-browser-profile-live-"));
		cleanupDirs.push(tempRoot);
		const profileDir = path.join(tempRoot, "omp-chrome-profile-live");
		await fs.mkdir(profileDir, { recursive: true });
		await Bun.write(path.join(profileDir, "Preferences"), "{}");
		const old = new Date(Date.now() - 120_000);
		await fs.utimes(profileDir, old, old);
		const sleeper = liveSleeper();
		await registerBrowserProcess({
			pid: sleeper.pid,
			kind: "process-local",
			executable: process.execPath,
			profileDir,
			projectDir,
			ownerPid: process.pid,
		});

		const result = await sweepBrowserJanitor({ projectDir, tempDirs: [tempRoot], profileGraceMs: 0 });

		expect(result.removedProfiles).toBe(0);
		expect(await Bun.file(path.join(profileDir, "Preferences")).exists()).toBe(true);
	});
});
