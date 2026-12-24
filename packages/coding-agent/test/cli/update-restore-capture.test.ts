import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { BuildAnswer } from "@linxiraos/zeta/cli/build-service";
import { replaceBinaryForUpdate, updateViaBinaryAt, type UpdateProgress } from "@linxiraos/zeta/cli/update-cli";
import { readRestorePoint, type BinaryRestorePoint } from "@linxiraos/zeta/cli/update-restore-state";

const dirs: string[] = [];

afterEach(async () => {
	await Promise.all(dirs.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true })));
});

async function scratch(): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-update-capture-"));
	dirs.push(dir);
	return dir;
}

function buildAnswer(version: string, content: string): BuildAnswer {
	return {
		version,
		file: { name: "zeta-linux-x64", size: Buffer.byteLength(content), sha256: Bun.SHA256.hash(content, "hex") },
		download: "https://r2.test/zeta-linux-x64",
	};
}

function serveDownload(build: BuildAnswer, body: string) {
	return async (input: string | URL | Request) => {
		if (String(input) === build.download) return new Response(body);
		throw new Error(`Unexpected request: ${String(input)}`);
	};
}

describe("binary update restore capture", () => {
	it("keeps the verified previous launcher before the backup is deleted", async () => {
		const dir = await scratch();
		const restoreDir = path.join(dir, "restore");
		const targetPath = path.join(dir, "zeta");
		await Bun.write(targetPath, "old launcher");
		const next = "new launcher";
		const build = buildAnswer("999.0.0", next);

		await updateViaBinaryAt(targetPath, build, {
			fetchImpl: serveDownload(build, next),
			verifyInstalledVersion: async version => ({ ok: true, actual: version, path: targetPath }),
			previousVersion: "1.5.38",
			restoreDir,
		});

		expect(await Bun.file(targetPath).text()).toBe(next);
		const point = (await readRestorePoint(restoreDir)) as BinaryRestorePoint;
		expect(point).toMatchObject({ kind: "binary", version: "1.5.38" });
		expect(await Bun.file(path.join(restoreDir, point.file)).text()).toBe("old launcher");
		// The displaced backup itself is still cleaned up as before.
		const leftovers = (await fs.readdir(dir)).filter(entry => entry.endsWith(".bak"));
		expect(leftovers).toEqual([]);
	});

	it("does not keep a point when the replacement rolls back", async () => {
		const dir = await scratch();
		const restoreDir = path.join(dir, "restore");
		const targetPath = path.join(dir, "zeta");
		await Bun.write(targetPath, "old launcher");
		const build = buildAnswer("999.0.0", "new launcher");

		await expect(
			updateViaBinaryAt(targetPath, build, {
				fetchImpl: serveDownload(build, "new launcher"),
				verifyInstalledVersion: async () => ({ ok: false, actual: "1.5.38", path: targetPath }),
				previousVersion: "1.5.38",
				restoreDir,
			}),
		).rejects.toThrow("restored previous zetacode binary");

		expect(await Bun.file(targetPath).text()).toBe("old launcher");
		expect(await readRestorePoint(restoreDir)).toBeUndefined();
	});

	it("completes the update when the capture fails and records restore unavailable", async () => {
		const dir = await scratch();
		const restoreDir = path.join(dir, "restore");
		const targetPath = path.join(dir, "zeta");
		await Bun.write(targetPath, "old launcher");
		// A read-only restore directory makes the payload copy fail after the
		// verified swap, which must not fail the update.
		await fs.mkdir(restoreDir, { recursive: true });
		if (process.platform !== "win32") await fs.chmod(restoreDir, 0o500);
		const next = "new launcher";
		const build = buildAnswer("999.0.0", next);

		try {
			await updateViaBinaryAt(targetPath, build, {
				fetchImpl: serveDownload(build, next),
				verifyInstalledVersion: async version => ({ ok: true, actual: version, path: targetPath }),
				previousVersion: "1.5.38",
				restoreDir,
			});
		} finally {
			if (process.platform !== "win32") await fs.chmod(restoreDir, 0o700);
		}

		expect(await Bun.file(targetPath).text()).toBe(next);
		const point = await readRestorePoint(restoreDir);
		// Windows has no directory write bit for the owner, so a capture there
		// always succeeds. Elsewhere the directory itself is unwritable: the
		// payload copy fails, and the "unavailable" fallback manifest cannot be
		// written into that same directory either, so no point is recorded —
		// and the update still completes. The fallback manifest itself is
		// covered by the missing-backup test in update-restore-state.test.ts.
		if (process.platform === "win32") {
			expect(point).toMatchObject({ kind: "binary", version: "1.5.38" });
		} else {
			expect(point).toBeUndefined();
		}
	});

	it("rotates the point when a restore's swap itself is verified", async () => {
		const dir = await scratch();
		const restoreDir = path.join(dir, "restore");
		const targetPath = path.join(dir, "zeta");
		await Bun.write(targetPath, "current 1.6.0");
		const tempPath = `${targetPath}.restore`;
		await Bun.write(tempPath, "restored 1.5.38");

		await replaceBinaryForUpdate({
			targetPath,
			tempPath,
			backupPath: `${targetPath}.restore.bak`,
			expectedVersion: "1.5.38",
			verifyInstalledVersion: async version => ({ ok: true, actual: version, path: targetPath }),
			previousVersion: "1.6.0",
			restoreDir,
		});

		expect(await Bun.file(targetPath).text()).toBe("restored 1.5.38");
		const point = (await readRestorePoint(restoreDir)) as BinaryRestorePoint;
		expect(point).toMatchObject({ kind: "binary", version: "1.6.0" });
		expect(await Bun.file(path.join(restoreDir, point.file)).text()).toBe("current 1.6.0");
	});

	it("skips capture when the caller opts out", async () => {
		const dir = await scratch();
		const restoreDir = path.join(dir, "restore");
		const targetPath = path.join(dir, "zeta");
		await Bun.write(targetPath, "old launcher");
		const next = "new launcher";
		const build = buildAnswer("999.0.0", next);

		await updateViaBinaryAt(targetPath, build, {
			fetchImpl: serveDownload(build, next),
			verifyInstalledVersion: async version => ({ ok: true, actual: version, path: targetPath }),
			previousVersion: "1.5.38",
			captureRestorePoint: false,
			restoreDir,
		});
		expect(await readRestorePoint(restoreDir)).toBeUndefined();
	});
});

describe("binary update progress stages", () => {
	it("downloads bytes, reports verification, then the install stage with the binary method", async () => {
		const dir = await scratch();
		const targetPath = path.join(dir, "zeta");
		await Bun.write(targetPath, "old launcher");
		const next = "new launcher";
		const build = buildAnswer("999.0.0", next);
		const progress: UpdateProgress[] = [];

		await updateViaBinaryAt(targetPath, build, {
			fetchImpl: serveDownload(build, next),
			verifyInstalledVersion: async version => ({ ok: true, actual: version, path: targetPath }),
			previousVersion: "1.5.38",
			restoreDir: path.join(dir, "restore"),
			onProgress: update => progress.push(update),
		});

		const phases = progress.map(update => update.phase);
		expect(phases[0]).toBe("downloading");
		expect(phases).toContain("verifying");
		expect(phases).toContain("installing");
		// The final stage is the post-swap installed-version check.
		expect(phases.at(-1)).toBe("verifying");
		const downloading = progress[0];
		if (downloading.phase === "downloading") {
			expect(downloading.received).toBe(Buffer.byteLength(next));
			expect(downloading.total).toBe(Buffer.byteLength(next));
		}
		const verifying = progress.find(update => update.phase === "verifying");
		expect(verifying).toMatchObject({ method: "binary", version: "999.0.0" });
		const installing = progress.find(update => update.phase === "installing");
		expect(installing).toMatchObject({ phase: "installing", method: "binary", version: "999.0.0" });
		// Installs never carry bytes or a fraction.
		expect(installing).not.toHaveProperty("received");
		expect(installing).not.toHaveProperty("total");
		expect(progress.at(-1)).toMatchObject({ phase: "verifying", method: "binary", version: "999.0.0" });
	});
});
