import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils/temp";
import { assertDistChunksComplete, checkDistChunks, formatDistChunksError } from "../src/cli/dist-chunks";

const SCRIPT = path.join(import.meta.dir, "..", "scripts", "check-dist-chunks.ts");

async function writeEntry(dist: string, name: string, body: string): Promise<void> {
	await Bun.write(path.join(dist, name), body);
}

describe("split bundle chunk completeness", () => {
	it("accepts entry chunks whose referenced chunks all exist", async () => {
		using dir = TempDir.createSync("@zeta-dist-chunks-ok-");
		const dist = dir.join("dist");
		await Bun.write(path.join(dist, "chunks", "supervisor-1a2b3c4d.js"), "export const value = 1;\n");
		await Bun.write(path.join(dist, "chunks", "side-effect-9f8e7d6c.js"), "console.log('side effect');\n");
		await writeEntry(
			dist,
			"cli.js",
			'import { value } from "./chunks/supervisor-1a2b3c4d.js";\nimport "./chunks/side-effect-9f8e7d6c.js";\nconsole.log(value);\n',
		);
		await writeEntry(dist, "cli-standalone.js", 'import { value } from "./chunks/supervisor-1a2b3c4d.js";\n');

		const check = await checkDistChunks(dist);
		expect(check.missingEntries).toEqual([]);
		expect(check.missing).toEqual([]);
		expect(check.checkedFiles).toEqual([
			"cli.js",
			"cli-standalone.js",
			"chunks/side-effect-9f8e7d6c.js",
			"chunks/supervisor-1a2b3c4d.js",
		]);
	});

	it("names the referencing entry and the expected path when a chunk is missing", async () => {
		using dir = TempDir.createSync("@zeta-dist-chunks-missing-");
		const dist = dir.join("dist");
		await writeEntry(dist, "cli.js", 'import { value } from "./chunks/supervisor-1a2b3c4d.js";\n');
		await writeEntry(dist, "cli-standalone.js", "console.log('standalone');\n");

		const check = await checkDistChunks(dist);
		const expectedPath = path.join(dist, "chunks", "supervisor-1a2b3c4d.js");
		expect(check.missing).toEqual([
			{ specifier: "./chunks/supervisor-1a2b3c4d.js", referencedBy: "cli.js", expectedPath },
		]);
		const diagnostic = formatDistChunksError(check);
		expect(diagnostic).toContain('cli.js references "./chunks/supervisor-1a2b3c4d.js"');
		expect(diagnostic).toContain(expectedPath);
		await expect(assertDistChunksComplete(dist)).rejects.toThrow(/supervisor-1a2b3c4d\.js/);
	});

	it("groups a chunk referenced by many files into one diagnostic line", () => {
		const expectedPath = path.join("dist", "chunks", "cli-3cbndp7g.js");
		const missing = Array.from({ length: 5 }, (_, index) => ({
			specifier: "./cli-3cbndp7g.js",
			referencedBy: `chunks/c${index}.js`,
			expectedPath,
		}));
		const diagnostic = formatDistChunksError({
			distDir: "dist",
			entryFiles: [],
			missingEntries: [],
			checkedFiles: [],
			missing,
		});
		expect(diagnostic).toContain("referenced by chunks/c0.js, chunks/c1.js, chunks/c2.js (+2 more)");
	});

	it("follows chunk-to-chunk references inside dist/chunks", async () => {
		using dir = TempDir.createSync("@zeta-dist-chunks-sibling-");
		const dist = dir.join("dist");
		await Bun.write(
			path.join(dist, "chunks", "entry-1a2b3c4d.js"),
			'export { value } from "./shared-5e6f7a8b.js";\n',
		);
		await writeEntry(dist, "cli.js", 'import { value } from "./chunks/entry-1a2b3c4d.js";\n');
		await writeEntry(dist, "cli-standalone.js", "console.log('standalone');\n");

		const check = await checkDistChunks(dist);
		expect(check.missing).toEqual([
			{
				specifier: "./shared-5e6f7a8b.js",
				referencedBy: "chunks/entry-1a2b3c4d.js",
				expectedPath: path.join(dist, "chunks", "shared-5e6f7a8b.js"),
			},
		]);
	});

	it("ignores relative JS imports that are not split chunks", async () => {
		using dir = TempDir.createSync("@zeta-dist-chunks-ignore-");
		const dist = dir.join("dist");
		await writeEntry(dist, "cli.js", 'import { value } from "./not-a-chunk.js";\n');
		await writeEntry(dist, "cli-standalone.js", "console.log('standalone');\n");

		const check = await checkDistChunks(dist);
		expect(check.missing).toEqual([]);
	});

	it("recognises the references Bun emits for a split build", async () => {
		using dir = TempDir.createSync("@zeta-dist-chunks-bun-");
		const source = dir.join("src");
		const dist = dir.join("dist");
		await Bun.write(
			path.join(source, "shared.ts"),
			"export function shared(value: number): number { return value + 1; }\n",
		);
		await Bun.write(path.join(source, "one.ts"), 'import { shared } from "./shared";\nconsole.log(shared(1));\n');
		await Bun.write(path.join(source, "two.ts"), 'import { shared } from "./shared";\nconsole.log(shared(2));\n');

		const result = await Bun.build({
			entrypoints: [path.join(source, "one.ts"), path.join(source, "two.ts")],
			outdir: dist,
			target: "bun",
			splitting: true,
			naming: { chunk: "chunks/[name]-[hash].[ext]" },
		});
		expect(result.success).toBe(true);
		const entries = ["one.js", "two.js"];
		const complete = await checkDistChunks(dist, { entryFiles: entries });
		expect(complete.missing).toEqual([]);
		expect(complete.checkedFiles.some(file => file.startsWith("chunks/"))).toBe(true);

		const chunksDir = path.join(dist, "chunks");
		for (const chunk of await fs.readdir(chunksDir)) await fs.rm(path.join(chunksDir, chunk));
		const incomplete = await checkDistChunks(dist, { entryFiles: entries });
		expect(incomplete.missing.length).toBeGreaterThan(0);
		expect(incomplete.missing[0].specifier).toMatch(/^\.\/chunks\/.+-[0-9A-Za-z]+\.js$/);
	});

	it("makes the standalone check script fail on a partial dist and pass when complete", async () => {
		using dir = TempDir.createSync("@zeta-dist-chunks-script-");
		const dist = dir.join("dist");
		await Bun.write(path.join(dist, "chunks", "supervisor-1a2b3c4d.js"), "export const value = 1;\n");
		await writeEntry(dist, "cli.js", 'import { value } from "./chunks/supervisor-1a2b3c4d.js";\n');
		await writeEntry(dist, "cli-standalone.js", "console.log('standalone');\n");

		const passing = Bun.spawnSync([process.execPath, SCRIPT, dist], { stdout: "pipe", stderr: "pipe" });
		expect(passing.exitCode, passing.stderr.toString()).toBe(0);

		await fs.rm(path.join(dist, "chunks"), { recursive: true, force: true });
		const failing = Bun.spawnSync([process.execPath, SCRIPT, dist], { stdout: "pipe", stderr: "pipe" });
		expect(failing.exitCode).toBe(1);
		expect(failing.stderr.toString()).toContain("Incomplete CLI bundle");
	});
});
