import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { VERSION } from "@linxiraos/pi-utils";
import {
	acquireAutoUpdateWorkerLocks,
	executeAutoUpdateJob,
	runAutoUpdateWorker,
} from "@linxiraos/zeta/cli/auto-update";
import { readUpdateStatus, updateStatusPath } from "@linxiraos/zeta/cli/update-status";
import { capturePackageRestorePoint } from "@linxiraos/zeta/cli/update-restore-state";
import { isInstallLockHeld, tryAcquireInstallLock, UpdateBusyError } from "@linxiraos/zeta/cli/update-cli";

const dirs: string[] = [];
let previousStateDir: string | undefined;

beforeEach(() => {
	previousStateDir = process.env.ZETA_UPDATE_STATE_DIR;
});

afterEach(async () => {
	if (previousStateDir === undefined) delete process.env.ZETA_UPDATE_STATE_DIR;
	else process.env.ZETA_UPDATE_STATE_DIR = previousStateDir;
	await Promise.all(dirs.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true })));
});

async function stateDir(): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-worker-"));
	dirs.push(dir);
	process.env.ZETA_UPDATE_STATE_DIR = dir;
	return dir;
}

describe("install lock", () => {
	it("observes a held lock and refuses a second holder with the CLI text", async () => {
		const dir = await stateDir();
		expect(isInstallLockHeld(dir)).toBe(false);
		const lock = tryAcquireInstallLock(dir);
		expect(lock).not.toBeNull();
		expect(isInstallLockHeld(dir)).toBe(true);
		expect(tryAcquireInstallLock(dir)).toBeNull();
		const busy = new UpdateBusyError();
		expect(busy.message).toBe("Another zetacode update is already running; try again once it finishes.");
		lock?.release();
		expect(isInstallLockHeld(dir)).toBe(false);
	});
});

describe("worker lock pre-acquisition", () => {
	it("does not write a status or start a second installer while an update holds the install lock", async () => {
		const dir = await stateDir();
		const statusFile = path.join(dir, "auto-update.json");
		const previous = JSON.stringify({ schema: 2, job: "install", phase: "ready", version: "1.5.38", at: 5 });
		await Bun.write(statusFile, previous);

		const held = tryAcquireInstallLock(dir);
		expect(held).not.toBeNull();
		const locks = acquireAutoUpdateWorkerLocks({ statusFile, installStateDir: dir });
		expect(locks.kind).toBe("install-busy");
		// The worker never started: the other update's status is intact and the
		// status lock it did take was released for a later run.
		expect(await Bun.file(statusFile).text()).toBe(previous);
		expect(acquireAutoUpdateWorkerLocks({ statusFile, installStateDir: dir }).kind).toBe("install-busy");
		held?.release();
		const acquired = acquireAutoUpdateWorkerLocks({ statusFile, installStateDir: dir });
		expect(acquired.kind).toBe("acquired");
		if (acquired.kind === "acquired") {
			acquired.install.release();
			acquired.status.release();
		}
	});

	it("reports a busy status lock so a second worker exits without touching the file", async () => {
		const dir = await stateDir();
		const statusFile = path.join(dir, "auto-update.json");
		const first = acquireAutoUpdateWorkerLocks({ statusFile, installStateDir: dir });
		expect(first.kind).toBe("acquired");
		expect(await Bun.file(statusFile).exists()).toBe(false);
		const second = acquireAutoUpdateWorkerLocks({ statusFile, installStateDir: dir });
		expect(second.kind).toBe("status-busy");
		expect(await Bun.file(statusFile).exists()).toBe(false);
		if (first.kind === "acquired") {
			first.install.release();
			first.status.release();
		}
	});

	it("exits the worker entry without overwriting a previous status when busy", async () => {
		const dir = await stateDir();
		const statusFile = updateStatusPath();
		const previous = JSON.stringify({ schema: 2, job: "install", phase: "failed", version: "1.5.37", at: 5 });
		await Bun.write(statusFile, previous);
		const held = tryAcquireInstallLock(dir);
		const exit = spyOn(process, "exit").mockImplementation(((code?: number) => {
			throw new Error(`process.exit(${code})`);
		}) as typeof process.exit);
		try {
			await expect(runAutoUpdateWorker()).rejects.toThrow("process.exit(0)");
		} finally {
			exit.mockRestore();
			held?.release();
		}
		expect(await Bun.file(statusFile).text()).toBe(previous);
	});
});

describe("worker install job", () => {
	it("records checking, forwards progress, and ends in a verified ready status", async () => {
		const dir = await stateDir();
		const statusFile = path.join(dir, "auto-update.json");
		const seen: string[] = [];
		const final = await executeAutoUpdateJob({
			job: "install",
			statusFile,
			target: "1.6.0",
			runInstall: async onProgress => {
				seen.push((await readUpdateStatus(statusFile))?.phase ?? "none");
				onProgress({
					phase: "downloading",
					version: "1.6.0",
					received: 500,
					total: 1_000,
					method: "binary",
					detail: "Downloading…",
				});
				onProgress({ phase: "installing", version: "1.6.0", method: "binary", detail: "Replacing zeta…" });
				return { kind: "installed", version: "1.6.0" };
			},
			verify: async version => ({ ok: true, actual: version, path: "/usr/bin/zeta" }),
			readRestoreSummary: async () => ({ available: true, version: "1.5.38", method: "binary" }),
		});
		expect(seen).toEqual(["checking"]);
		expect(final).toMatchObject({
			phase: "ready",
			version: "1.6.0",
			previousVersion: VERSION,
			restore: { available: true, version: "1.5.38", method: "binary" },
		});
		expect(await readUpdateStatus(statusFile)).toMatchObject({
			schema: 2,
			job: "install",
			phase: "ready",
			target: "1.6.0",
		});
	});

	it("records a failed run with the installer error", async () => {
		const dir = await stateDir();
		const statusFile = path.join(dir, "auto-update.json");
		const final = await executeAutoUpdateJob({
			job: "install",
			statusFile,
			target: "1.6.0",
			runInstall: async () => {
				throw new UpdateBusyError();
			},
		});
		expect(final).toMatchObject({
			phase: "failed",
			error: "Another zetacode update is already running; try again once it finishes.",
		});
		expect(await readUpdateStatus(statusFile)).toMatchObject({ phase: "failed" });
	});
});

describe("worker restore job", () => {
	it("reports restoring then ready for the exact restored version and keeps the manifest version as the target", async () => {
		const dir = await stateDir();
		const statusFile = path.join(dir, "auto-update.json");
		const restoreDir = path.join(dir, "restore");
		await capturePackageRestorePoint({
			manager: "bun",
			version: "1.5.38",
			packages: { pkg: "@linxiraos/zeta", natives: "@linxiraos/pi-natives" },
			nativeTag: "linux-x64",
			registry: "https://registry.npmjs.org",
			dir: restoreDir,
		});
		const phases: string[] = [];
		const final = await executeAutoUpdateJob({
			job: "restore",
			statusFile,
			restoreDir,
			runRestore: async () => {
				phases.push((await readUpdateStatus(statusFile))?.phase ?? "none");
				return { kind: "restored", version: "1.5.38", previousVersion: "1.6.0" };
			},
			verify: async version => ({ ok: true, actual: version, path: "/usr/bin/zeta" }),
		});
		expect(phases).toEqual(["restoring"]);
		expect(final).toMatchObject({
			phase: "ready",
			version: "1.5.38",
			previousVersion: "1.6.0",
			method: "bun",
			restore: { available: true, version: "1.5.38", method: "bun" },
		});
		expect(await readUpdateStatus(statusFile)).toMatchObject({ schema: 2, job: "restore", phase: "ready" });
	});

	it("reports an unsupported point as a failed restore with its reason", async () => {
		const dir = await stateDir();
		const statusFile = path.join(dir, "auto-update.json");
		const restoreDir = path.join(dir, "restore");
		await fs.mkdir(restoreDir, { recursive: true });
		await Bun.write(
			path.join(restoreDir, "manifest.json"),
			JSON.stringify({
				schema: 1,
				kind: "unsupported",
				method: "brew",
				version: "1.5.38",
				capturedAt: 1,
				reason: "Homebrew does not pin previous formula revisions.",
			}),
		);
		const final = await executeAutoUpdateJob({
			job: "restore",
			statusFile,
			restoreDir,
			runRestore: async () => ({
				kind: "unsupported",
				reason: "Homebrew does not pin previous formula revisions.",
			}),
		});
		expect(final.phase).toBe("failed");
		if (final.phase === "failed") expect(final.error).toContain("Homebrew");
	});

	it("fails when no point is kept", async () => {
		const dir = await stateDir();
		const statusFile = path.join(dir, "auto-update.json");
		const final = await executeAutoUpdateJob({
			job: "restore",
			statusFile,
			restoreDir: path.join(dir, "absent"),
		});
		expect(final).toEqual({ phase: "failed", error: "No restore point is kept." });
	});
});
