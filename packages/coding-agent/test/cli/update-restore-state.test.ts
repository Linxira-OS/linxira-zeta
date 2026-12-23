import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import {
	captureBinaryRestorePoint,
	capturePackageRestorePoint,
	clearRestorePoint,
	isRestorePayloadBasename,
	parseRestorePoint,
	readRestorePoint,
	readRestorePointSummary,
	recordCommandRestorePoint,
	recordUnsupportedRestorePoint,
	restorePointDir,
	stageRestorePayload,
	validateRestorePoint,
	type BinaryRestorePoint,
} from "../../src/cli/update-restore-state";

const dirs: string[] = [];

afterEach(async () => {
	await Promise.all(dirs.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true })));
});

async function restoreDir(): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-restore-state-"));
	dirs.push(dir);
	return dir;
}

const sha = (text: string) => Bun.SHA256.hash(text, "hex");

describe("restore point manifest validation", () => {
	const binary: BinaryRestorePoint = {
		schema: 1,
		kind: "binary",
		method: "binary",
		version: "1.5.38",
		capturedAt: 1,
		file: "zeta-1.5.38.bin",
		size: 12,
		sha256: sha("old binary"),
	};

	it("accepts each supported kind", () => {
		expect(validateRestorePoint(binary)).toEqual(binary);
		expect(
			validateRestorePoint({
				schema: 1,
				kind: "package",
				method: "bun",
				manager: "bun",
				version: "1.5.38",
				capturedAt: 1,
				packages: { pkg: "@linxiraos/zeta", natives: "@linxiraos/pi-natives" },
				nativeTag: "win32-x64",
				registry: "https://registry.npmjs.org",
			}),
		).toMatchObject({ kind: "package", manager: "bun" });
		expect(
			validateRestorePoint({
				schema: 1,
				kind: "command",
				method: "mise",
				version: "1.5.38",
				capturedAt: 1,
				command: "mise install --force github:can1357/oh-my-pi@1.5.38",
			}),
		).toMatchObject({ kind: "command" });
		expect(
			validateRestorePoint({
				schema: 1,
				kind: "unsupported",
				method: "brew",
				version: "1.5.38",
				capturedAt: 1,
				reason: "Homebrew does not pin previous formula revisions.",
			}),
		).toMatchObject({ kind: "unsupported" });
	});

	it("rejects a path traversal or non-basename payload", () => {
		for (const file of ["../escape", "dir/file", "dir\\file", "", ".", "..", "manifest.json", "a\0b"]) {
			expect(validateRestorePoint({ ...binary, file })).toBeUndefined();
		}
		expect(isRestorePayloadBasename("../escape")).toBe(false);
		expect(isRestorePayloadBasename("zeta-1.5.38.bin")).toBe(true);
	});

	it("rejects a bad digest, size, version, or missing schema", () => {
		expect(validateRestorePoint({ ...binary, sha256: sha("old binary").toUpperCase() })).toBeUndefined();
		expect(validateRestorePoint({ ...binary, sha256: "abc" })).toBeUndefined();
		expect(validateRestorePoint({ ...binary, size: 0 })).toBeUndefined();
		expect(validateRestorePoint({ ...binary, size: 1.5 })).toBeUndefined();
		expect(validateRestorePoint({ ...binary, version: "latest" })).toBeUndefined();
		expect(validateRestorePoint({ ...binary, schema: 2 })).toBeUndefined();
		expect(validateRestorePoint({ ...binary, capturedAt: -1 })).toBeUndefined();
	});

	it("rejects package fields that could become arbitrary installer arguments", () => {
		const pkg = {
			schema: 1,
			kind: "package",
			method: "npm",
			manager: "npm",
			version: "1.5.38",
			capturedAt: 1,
			packages: { pkg: "@linxiraos/zeta", natives: "@linxiraos/pi-natives" },
			nativeTag: "win32-x64",
			registry: "https://registry.npmjs.org",
		};
		expect(validateRestorePoint(pkg)).toMatchObject({ kind: "package" });
		expect(validateRestorePoint({ ...pkg, packages: { pkg: "@x/y --force", natives: "n" } })).toBeUndefined();
		expect(validateRestorePoint({ ...pkg, packages: { pkg: "../../evil", natives: "n" } })).toBeUndefined();
		expect(validateRestorePoint({ ...pkg, nativeTag: "--flag" })).toBeUndefined();
		expect(validateRestorePoint({ ...pkg, registry: "file:///etc/passwd" })).toBeUndefined();
		expect(validateRestorePoint({ ...pkg, registry: "https://user:pw@reg.test" })).toBeUndefined();
		expect(validateRestorePoint({ ...pkg, manager: "bun" })).toBeUndefined();
		expect(validateRestorePoint({ ...pkg, method: "brew" })).toBeUndefined();
	});

	it("rejects multi-line command/reason text", () => {
		expect(
			validateRestorePoint({
				schema: 1,
				kind: "command",
				method: "brew",
				version: "1.5.38",
				capturedAt: 1,
				command: "brew install x\nrm -rf /",
			}),
		).toBeUndefined();
	});

	it("parses JSON and tolerates garbage", () => {
		expect(parseRestorePoint(JSON.stringify(binary))).toEqual(binary);
		expect(parseRestorePoint("{not json")).toBeUndefined();
		expect(parseRestorePoint("null")).toBeUndefined();
	});
});

describe("restore point storage", () => {
	it("captures the previous launcher as the one point and retains a single payload", async () => {
		const dir = await restoreDir();
		const backup = path.join(dir, "zeta.1700000000000.1.bak");
		await Bun.write(backup, "old binary");

		const summary = await captureBinaryRestorePoint({ backupPath: backup, version: "1.5.38", dir });
		expect(summary).toEqual({ available: true, version: "1.5.38", method: "binary" });

		const point = await readRestorePoint(dir);
		expect(point).toMatchObject({
			kind: "binary",
			version: "1.5.38",
			size: 10,
			sha256: sha("old binary"),
		});
		expect((point as BinaryRestorePoint).file).toMatch(/^zeta-1\.5\.38\.(bin|exe)$/);
		expect((await fs.readdir(dir)).sort()).toEqual(["manifest.json", (point as BinaryRestorePoint).file].sort());

		// A newer capture replaces the payload rather than accumulating points.
		const nextBackup = path.join(dir, "zeta.1800000000000.2.bak");
		await Bun.write(nextBackup, "newer old binary");
		await captureBinaryRestorePoint({ backupPath: nextBackup, version: "1.5.39", dir });
		const entries = await fs.readdir(dir);
		const payloads = entries.filter(entry => entry !== "manifest.json");
		expect(payloads).toHaveLength(1);
		expect(payloads[0]).toBe(((await readRestorePoint(dir)) as BinaryRestorePoint).file);
		expect((await readRestorePoint(dir))?.version).toBe("1.5.39");
	});

	it("marks restore unavailable when the previous launcher cannot be copied", async () => {
		const dir = await restoreDir();
		const summary = await captureBinaryRestorePoint({
			backupPath: path.join(dir, "missing.bak"),
			version: "1.5.38",
			dir,
		});
		expect(summary?.available).toBe(false);
		expect(summary?.reason).toContain("Could not keep the previous launcher");
		const point = await readRestorePoint(dir);
		expect(point).toMatchObject({ kind: "unsupported", method: "binary", version: "1.5.38" });
	});

	it("records the exact bun/npm tuple and does not clear a valid point on invalid input", async () => {
		const dir = await restoreDir();
		const summary = await capturePackageRestorePoint({
			manager: "npm",
			version: "1.5.38",
			packages: { pkg: "@linxiraos/zeta", natives: "@linxiraos/pi-natives" },
			nativeTag: "linux-x64",
			registry: "https://registry.npmjs.org",
			dir,
		});
		expect(summary).toEqual({ available: true, version: "1.5.38", method: "npm" });
		expect(await readRestorePoint(dir)).toMatchObject({
			kind: "package",
			manager: "npm",
			packages: { pkg: "@linxiraos/zeta", natives: "@linxiraos/pi-natives" },
			registry: "https://registry.npmjs.org",
		});

		expect(
			await capturePackageRestorePoint({
				manager: "bun",
				version: "not-semver",
				packages: { pkg: "@linxiraos/zeta", natives: "@linxiraos/pi-natives" },
				nativeTag: "linux-x64",
				registry: "https://registry.npmjs.org",
				dir,
			}),
		).toBeUndefined();
		expect(await readRestorePoint(dir)).toMatchObject({ kind: "package", manager: "npm" });
	});

	it("records command and unsupported managers explicitly", async () => {
		const dir = await restoreDir();
		await recordCommandRestorePoint({
			method: "mise",
			version: "1.5.38",
			command: "mise install --force github:can1357/oh-my-pi@1.5.38",
			dir,
		});
		expect(await readRestorePointSummary(dir)).toMatchObject({ available: false, version: "1.5.38", method: "mise" });

		await recordUnsupportedRestorePoint({
			method: "brew",
			version: "1.5.38",
			reason: "Homebrew does not pin previous formula revisions.",
			command: "brew install can1357/tap/zeta",
			dir,
		});
		expect(await readRestorePointSummary(dir)).toMatchObject({
			available: false,
			method: "brew",
			command: "brew install can1357/tap/zeta",
		});
	});

	it("reads a malformed manifest as no point instead of throwing", async () => {
		const dir = await restoreDir();
		await Bun.write(path.join(dir, "manifest.json"), "{broken");
		expect(await readRestorePoint(dir)).toBeUndefined();
		await Bun.write(path.join(dir, "manifest.json"), JSON.stringify({ schema: 1, kind: "binary", version: "x" }));
		expect(await readRestorePoint(dir)).toBeUndefined();
	});

	it("clears the manifest and payloads", async () => {
		const dir = await restoreDir();
		const backup = path.join(dir, "zeta.bak");
		await Bun.write(backup, "old binary");
		await captureBinaryRestorePoint({ backupPath: backup, version: "1.5.38", dir });
		await clearRestorePoint(dir);
		expect(await fs.readdir(dir)).toEqual([]);
		expect(await readRestorePoint(dir)).toBeUndefined();
	});
});

describe("restore payload staging", () => {
	it("copies and verifies a payload, then rejects a tampered one", async () => {
		const dir = await restoreDir();
		const backup = path.join(dir, "zeta.bak");
		await Bun.write(backup, "old binary");
		await captureBinaryRestorePoint({ backupPath: backup, version: "1.5.38", dir });
		const point = (await readRestorePoint(dir)) as BinaryRestorePoint;
		const staged = path.join(dir, "stage.bin");

		await stageRestorePayload(point, staged, dir);
		expect(await Bun.file(staged).text()).toBe("old binary");

		await Bun.write(path.join(dir, point.file), "tampered!!!!");
		const rejected = path.join(dir, "stage2.bin");
		await expect(stageRestorePayload(point, rejected, dir)).rejects.toThrow("does not match its recorded size");
		expect(await Bun.file(rejected).exists()).toBe(false);
	});

	it("rejects a payload that is missing or not a plain file", async () => {
		const dir = await restoreDir();
		const point: BinaryRestorePoint = {
			schema: 1,
			kind: "binary",
			method: "binary",
			version: "1.5.38",
			capturedAt: 1,
			file: "absent.bin",
			size: 1,
			sha256: sha("x"),
		};
		await expect(stageRestorePayload(point, path.join(dir, "out"), dir)).rejects.toThrow("is missing");
	});

	it("never resolves a payload outside the restore directory", async () => {
		const dir = await restoreDir();
		const other = await restoreDir();
		const point: BinaryRestorePoint = {
			schema: 1,
			kind: "binary",
			method: "binary",
			version: "1.5.38",
			capturedAt: 1,
			file: "payload.bin",
			size: 1,
			sha256: sha("x"),
		};
		// Manifest validation rejects a traversal name before staging can use it.
		expect(validateRestorePoint({ ...point, file: "../payload.bin" })).toBeUndefined();
		await expect(
			stageRestorePayload({ ...point, file: "../payload.bin" } as BinaryRestorePoint, path.join(other, "o"), dir),
		).rejects.toThrow("Invalid restore point payload");
	});
});

describe("restore point location", () => {
	it("lives under the update state directory", () => {
		const previous = process.env.ZETA_UPDATE_STATE_DIR;
		process.env.ZETA_UPDATE_STATE_DIR = path.join(os.tmpdir(), "zeta-restore-dir-check");
		try {
			expect(restorePointDir()).toBe(path.join(path.resolve(os.tmpdir(), "zeta-restore-dir-check"), "restore"));
		} finally {
			if (previous === undefined) delete process.env.ZETA_UPDATE_STATE_DIR;
			else process.env.ZETA_UPDATE_STATE_DIR = previous;
		}
	});
});
