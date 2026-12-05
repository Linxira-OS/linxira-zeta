import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { removeWithRetries } from "@linxiraos/pi-utils";
import { clearArtifactCache, getArtifactCacheStats } from "@linxiraos/zeta/debug/report-bundle";

const DAY_MS = 24 * 60 * 60 * 1000;
let cleanupRoot: string | undefined;

afterEach(async () => {
	if (cleanupRoot) {
		await removeWithRetries(cleanupRoot);
		cleanupRoot = undefined;
	}
});

async function writeFile(filePath: string, content: string): Promise<void> {
	await fs.mkdir(path.dirname(filePath), { recursive: true });
	await Bun.write(filePath, content);
}

describe("artifact cache cleanup", () => {
	it("removes only old saved spills and reports exactly what it removed", async () => {
		cleanupRoot = await fs.mkdtemp(path.join(os.tmpdir(), "omp-artifact-cache-"));
		const sessionsDir = path.join(cleanupRoot, "sessions");
		const projectDir = path.join(sessionsDir, "--C--project--");
		const sessionDir = path.join(projectDir, "2026-01-01T00-00-00_OLDSESSION");
		const localDir = path.join(sessionDir, "local");

		const oldSpillContent = "x".repeat(32);
		const oldSpill = path.join(localDir, "7.log");
		const recentSpill = path.join(localDir, "8.log");
		await writeFile(oldSpill, oldSpillContent);
		await writeFile(recentSpill, "recent\n");

		const sidecars = new Map([
			[path.join(sessionDir, "draft.txt"), "draft"],
			[path.join(sessionDir, ".draft-only-session"), ""],
			[path.join(sessionDir, "btw-history", "x.json"), '{"x":1}'],
			[path.join(sessionDir, "sub.jsonl"), '{"type":"session"}\n'],
			[path.join(sessionDir, "plans", "step.md"), "plan"],
			[path.join(sessionDir, "unknown.sidecar"), "unknown"],
			// A spill-looking name outside the `local://` root is not a saved spill.
			[path.join(sessionDir, "5.log"), "not a local spill"],
			[path.join(localDir, "PLAN.md"), "plan"],
			[path.join(localDir, "tool.log"), "model file"],
			[path.join(localDir, "7.bash.log"), "shaped original"],
			[path.join(localDir, "nested", "9.log"), "nested"],
		]);
		for (const [filePath, content] of sidecars) await writeFile(filePath, content);

		const old = new Date(Date.now() - 60 * DAY_MS);
		for (const filePath of [oldSpill, ...sidecars.keys()]) await fs.utimes(filePath, old, old);
		// The whole sessions tree is old; cleanup must not key off directory age.
		for (const dirPath of [
			sessionsDir,
			projectDir,
			sessionDir,
			localDir,
			path.join(sessionDir, "btw-history"),
			path.join(sessionDir, "plans"),
			path.join(localDir, "nested"),
		]) {
			await fs.utimes(dirPath, old, old);
		}

		const spillStat = await fs.stat(oldSpill);
		const stats = await getArtifactCacheStats(sessionsDir, 30);
		expect(stats.count).toBe(1);
		expect(stats.totalSize).toBe(Buffer.byteLength(oldSpillContent));
		expect(stats.oldestDate?.getTime()).toBe(spillStat.mtime.getTime());

		const result = await clearArtifactCache(sessionsDir, 30);
		expect(result.removed).toBe(stats.count);

		expect(await Bun.file(oldSpill).exists()).toBe(false);
		expect(await Bun.file(recentSpill).text()).toBe("recent\n");
		for (const [filePath, content] of sidecars) {
			expect(await Bun.file(filePath).text()).toBe(content);
		}
		expect((await fs.stat(projectDir)).isDirectory()).toBe(true);
		expect((await fs.stat(sessionDir)).isDirectory()).toBe(true);
		expect((await fs.stat(localDir)).isDirectory()).toBe(true);
		expect(await getArtifactCacheStats(sessionsDir, 30)).toEqual({
			count: 0,
			totalSize: 0,
			oldestDate: null,
		});
	});

	it("treats a session directory directly under the sessions root as a session, not a container", async () => {
		cleanupRoot = await fs.mkdtemp(path.join(os.tmpdir(), "omp-artifact-cache-"));
		const sessionsDir = path.join(cleanupRoot, "sessions");
		const sessionDir = path.join(sessionsDir, "2026-01-01T00-00-00_LEGACY");
		const oldSpill = path.join(sessionDir, "local", "0.log");
		const sidecar = path.join(sessionDir, "btw-history", "x.json");
		await writeFile(oldSpill, "old spill\n");
		await writeFile(sidecar, '{"x":1}');

		const old = new Date(Date.now() - 60 * DAY_MS);
		for (const filePath of [oldSpill, sidecar]) await fs.utimes(filePath, old, old);
		for (const dirPath of [sessionsDir, sessionDir, path.join(sessionDir, "local"), path.dirname(sidecar)]) {
			await fs.utimes(dirPath, old, old);
		}

		const stats = await getArtifactCacheStats(sessionsDir, 30);
		const result = await clearArtifactCache(sessionsDir, 30);
		expect(stats.count).toBe(1);
		expect(result.removed).toBe(stats.count);
		expect(await Bun.file(oldSpill).exists()).toBe(false);
		expect(await Bun.file(sidecar).text()).toBe('{"x":1}');
		expect((await fs.stat(sessionDir)).isDirectory()).toBe(true);
	});
});
