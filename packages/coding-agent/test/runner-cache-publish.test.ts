// Concurrent eval setup must publish one complete runner script: Windows can
// reject the second rename of the same byte-identical target with EPERM.
import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { publishStagedFile, stageRunnerScript } from "../src/eval/runner-cache";

const dirs: string[] = [];

function tempDir(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-runner-publish-"));
	dirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("runner staging publication", () => {
	it("reuses a byte-identical target already published by another eval", async () => {
		const target = path.join(tempDir(), "runner.py");
		await Bun.write(target, "print('ok')\n");

		await publishStagedFile(target, "print('ok')\n");
		expect(await Bun.file(target).text()).toBe("print('ok')\n");
	});

	it("does not overwrite a different target with a stale copy", async () => {
		const target = path.join(tempDir(), "runner.py");
		await Bun.write(target, "new version\n");

		await expect(publishStagedFile(target, "old version\n")).rejects.toThrow();
		expect(await Bun.file(target).text()).toBe("new version\n");
	});

	it("publishes one complete script when concurrent evals race", async () => {
		const dirName = `omp-runner-race-${crypto.randomUUID()}`;
		const script = `print(${JSON.stringify("x".repeat(64_000))})\n`;
		const paths = await Promise.all(Array.from({ length: 8 }, () => stageRunnerScript(dirName, "py", script)));
		expect(new Set(paths).size).toBe(1);
		expect(await Bun.file(paths[0]!).text()).toBe(script);
	});
});
