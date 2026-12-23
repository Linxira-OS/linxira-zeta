import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { buildBunInstallArgs, buildNpmInstallArgs, type InstalledVersionVerification } from "../../src/cli/update-cli";
import { runRestoreCommand } from "../../src/cli/update-restore";
import {
	captureBinaryRestorePoint,
	capturePackageRestorePoint,
	readRestorePoint,
	recordCommandRestorePoint,
	recordUnsupportedRestorePoint,
	type BinaryRestorePoint,
	type RestorePoint,
} from "../../src/cli/update-restore-state";
import type { RestoreTarget } from "../../src/cli/update-cli";

const dirs: string[] = [];

afterEach(async () => {
	await Promise.all(dirs.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true })));
});

async function scratch(): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-restore-run-"));
	dirs.push(dir);
	return dir;
}

/** A fake launcher whose "reported version" is its file content. */
async function launcher(dir: string, version: string): Promise<string> {
	const file = path.join(dir, "zeta");
	await Bun.write(file, `launcher-${version}`);
	return file;
}

/** Verification stub reading the fake launcher's content as its version. */
function verifyFile(launcherPath: string) {
	return async (expected: string): Promise<InstalledVersionVerification> => {
		const actual = (await Bun.file(launcherPath).text()).replace("launcher-", "");
		return { ok: actual === expected, actual, path: launcherPath };
	};
}

function target(launcherPath: string, method: RestoreTarget["method"] = "binary"): RestoreTarget {
	return { method, path: launcherPath, previousVersion: "1.6.0" };
}

describe("binary restore", () => {
	it("restores the kept launcher, verifies the exact version, and rotates the point", async () => {
		const dir = await scratch();
		const restoreDir = path.join(dir, "restore");
		const launcherPath = await launcher(dir, "1.5.38");
		await captureBinaryRestorePoint({ backupPath: launcherPath, version: "1.5.38", dir: restoreDir });
		// The current install is the newer one being displaced.
		await Bun.write(launcherPath, "launcher-1.6.0");

		const progress: string[] = [];
		const outcome = await runRestoreCommand({
			restoreDir,
			resolveTarget: async () => target(launcherPath),
			verify: verifyFile(launcherPath),
			onProgress: update => progress.push(`${update.phase}:${update.version}`),
		});

		expect(outcome).toEqual({ kind: "restored", version: "1.5.38", previousVersion: "1.6.0" });
		expect(await Bun.file(launcherPath).text()).toBe("launcher-1.5.38");
		expect(progress[0]).toBe("verifying:1.5.38");
		expect(progress).toContain("installing:1.5.38");
		// The displaced 1.6.0 is now the single restore point.
		const rotated = (await readRestorePoint(restoreDir)) as BinaryRestorePoint;
		expect(rotated).toMatchObject({ kind: "binary", version: "1.6.0" });
		expect(await Bun.file(path.join(restoreDir, rotated.file)).text()).toBe("launcher-1.6.0");
	});

	it("refuses a tampered payload without touching the launcher", async () => {
		const dir = await scratch();
		const restoreDir = path.join(dir, "restore");
		const launcherPath = await launcher(dir, "1.6.0");
		await captureBinaryRestorePoint({ backupPath: launcherPath, version: "1.5.38", dir: restoreDir });
		const point = (await readRestorePoint(restoreDir)) as BinaryRestorePoint;
		await Bun.write(path.join(restoreDir, point.file), "launcher-9.9.9");

		await expect(
			runRestoreCommand({
				restoreDir,
				resolveTarget: async () => target(launcherPath),
				verify: verifyFile(launcherPath),
			}),
		).rejects.toThrow("does not match its recorded size");
		expect(await Bun.file(launcherPath).text()).toBe("launcher-1.6.0");
	});

	it("rolls back and keeps the point when the restored launcher fails verification", async () => {
		const dir = await scratch();
		const restoreDir = path.join(dir, "restore");
		const launcherPath = await launcher(dir, "1.5.38");
		await captureBinaryRestorePoint({ backupPath: launcherPath, version: "1.5.38", dir: restoreDir });
		await Bun.write(launcherPath, "launcher-1.6.0");

		await expect(
			runRestoreCommand({
				restoreDir,
				resolveTarget: async () => target(launcherPath),
				// The swap reports the old version: replaceBinaryForUpdate rolls back.
				verify: async () => ({ ok: false, actual: "1.6.0", path: launcherPath }),
			}),
		).rejects.toThrow("restored previous zetacode binary");
		expect(await Bun.file(launcherPath).text()).toBe("launcher-1.6.0");
		expect(await readRestorePoint(restoreDir)).toMatchObject({ kind: "binary", version: "1.5.38" });
	});

	it("refuses a binary point when the install is now manager-owned", async () => {
		const dir = await scratch();
		const restoreDir = path.join(dir, "restore");
		const launcherPath = await launcher(dir, "1.5.38");
		await captureBinaryRestorePoint({ backupPath: launcherPath, version: "1.5.38", dir: restoreDir });

		const outcome = await runRestoreCommand({
			restoreDir,
			resolveTarget: async () => target(launcherPath, "bun"),
			verify: async () => ({ ok: false }),
		});
		expect(outcome.kind).toBe("unsupported");
		if (outcome.kind === "unsupported") expect(outcome.reason).toContain("managed by bun");
	});
});

describe("package restore", () => {
	const RELEASE = {
		packages: { pkg: "@linxiraos/zeta", natives: "@linxiraos/pi-natives" },
		nativeTag: "linux-x64",
		registry: "https://registry.npmjs.org",
	};

	async function packagePoint(restoreDir: string, manager: "bun" | "npm"): Promise<void> {
		await capturePackageRestorePoint({
			manager,
			version: "1.5.38",
			packages: RELEASE.packages,
			nativeTag: RELEASE.nativeTag,
			registry: RELEASE.registry,
			dir: restoreDir,
		});
	}

	it("reinstalls the exact pinned bun tuple and rotates the point", async () => {
		const dir = await scratch();
		const restoreDir = path.join(dir, "restore");
		await packagePoint(restoreDir, "bun");
		const calls: { argv: string[]; env: Record<string, string | undefined> }[] = [];

		const outcome = await runRestoreCommand({
			restoreDir,
			resolveTarget: async () => ({ method: "bun", path: "/usr/bin/zeta", previousVersion: "1.6.0" }),
			verify: async version => ({ ok: true, actual: version, path: "/usr/bin/zeta" }),
			install: async (argv, env) => {
				calls.push({ argv, env });
				return 0;
			},
		});

		expect(outcome).toEqual({ kind: "restored", version: "1.5.38", previousVersion: "1.6.0" });
		const expected = buildBunInstallArgs("1.5.38", RELEASE.nativeTag, RELEASE.packages, {
			registry: RELEASE.registry,
		});
		expect(calls).toHaveLength(1);
		expect(calls[0]?.argv).toEqual(["bun", ...expected]);
		// The displaced manager install becomes the new point.
		expect((await readRestorePoint(restoreDir)) as RestorePoint).toMatchObject({
			kind: "package",
			manager: "bun",
			version: "1.6.0",
		});
	});

	it("reinstalls the exact pinned npm tuple with the release-age overlay", async () => {
		const dir = await scratch();
		const restoreDir = path.join(dir, "restore");
		await packagePoint(restoreDir, "npm");
		const calls: { argv: string[]; env: Record<string, string | undefined> }[] = [];

		await runRestoreCommand({
			restoreDir,
			resolveTarget: async () => ({ method: "npm", path: "/usr/bin/zeta", previousVersion: "1.6.0" }),
			verify: async version => ({ ok: true, actual: version, path: "/usr/bin/zeta" }),
			install: async (argv, env) => {
				calls.push({ argv, env });
				return 0;
			},
		});

		const expected = buildNpmInstallArgs("1.5.38", RELEASE.nativeTag, RELEASE.packages, {
			registry: RELEASE.registry,
		});
		expect(calls[0]?.argv).toEqual(["npm", ...expected]);
		expect(calls[0]?.env.npm_config_min_release_age).toBe("0");
	});

	it("fails the restore when the manager exits non-zero or the launcher reports another version", async () => {
		const dir = await scratch();
		const restoreDir = path.join(dir, "restore");
		await packagePoint(restoreDir, "bun");

		await expect(
			runRestoreCommand({
				restoreDir,
				resolveTarget: async () => ({ method: "bun", previousVersion: "1.6.0" }),
				install: async () => 7,
			}),
		).rejects.toThrow("bun restore failed with exit code 7");

		await expect(
			runRestoreCommand({
				restoreDir,
				resolveTarget: async () => ({ method: "bun", previousVersion: "1.6.0" }),
				install: async () => 0,
				verify: async () => ({ ok: false, actual: "1.6.0", path: "/usr/bin/zeta" }),
			}),
		).rejects.toThrow("reports 1.6.0 instead of 1.5.38");
		// The point survives a failed restore.
		expect(await readRestorePoint(restoreDir)).toMatchObject({ kind: "package", version: "1.5.38" });
	});

	it("refuses a package point after the install changed owner", async () => {
		const dir = await scratch();
		const restoreDir = path.join(dir, "restore");
		await packagePoint(restoreDir, "npm");
		const outcome = await runRestoreCommand({
			restoreDir,
			resolveTarget: async () => ({ method: "binary", path: "/usr/bin/zeta", previousVersion: "1.6.0" }),
			install: async () => {
				throw new Error("must not run");
			},
		});
		expect(outcome.kind).toBe("unsupported");
	});
});

describe("unsupported restore points", () => {
	it("reports an explicit command point instead of running it", async () => {
		const dir = await scratch();
		const restoreDir = path.join(dir, "restore");
		await recordCommandRestorePoint({
			method: "mise",
			version: "1.5.38",
			command: "mise install --force github:can1357/oh-my-pi@1.5.38",
			dir: restoreDir,
		});
		const outcome = await runRestoreCommand({
			restoreDir,
			resolveTarget: async () => ({ method: "mise", previousVersion: "1.6.0" }),
			install: async () => {
				throw new Error("must not run");
			},
		});
		expect(outcome.kind).toBe("unsupported");
		if (outcome.kind === "unsupported") expect(outcome.reason).toContain("mise install --force");
	});

	it("reports the recorded unsupported reason", async () => {
		const dir = await scratch();
		const restoreDir = path.join(dir, "restore");
		await recordUnsupportedRestorePoint({
			method: "brew",
			version: "1.5.38",
			reason: "Homebrew does not pin previous formula revisions.",
			dir: restoreDir,
		});
		expect(await runRestoreCommand({ restoreDir })).toEqual({
			kind: "unsupported",
			reason: "Homebrew does not pin previous formula revisions.",
		});
	});

	it("reports no kept point when nothing was recorded or the manifest was edited", async () => {
		const dir = await scratch();
		const restoreDir = path.join(dir, "restore");
		expect(await runRestoreCommand({ restoreDir })).toEqual({
			kind: "unsupported",
			reason: "No restore point is kept.",
		});
		await fs.mkdir(restoreDir, { recursive: true });
		await Bun.write(path.join(restoreDir, "manifest.json"), JSON.stringify({ schema: 1, kind: "binary" }));
		expect(await runRestoreCommand({ restoreDir })).toEqual({
			kind: "unsupported",
			reason: "No restore point is kept.",
		});
	});
});
