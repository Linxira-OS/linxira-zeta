import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils/temp";
import { promoteStagedBundle } from "../scripts/bundle-dist";
import { createJsonParsePlugin } from "../scripts/json-parse-plugin";

// The entry waits for a stdin release before importing the asset module: a static
// import would evaluate it at startup and hide the deferred sidecar read.
const entrySource = [
	'process.stderr.write("ready\\n");',
	'if (!process.argv.includes("--no-wait")) {',
	"\tconst decoder = new TextDecoder();",
	"\tfor await (const chunk of Bun.stdin.stream()) {",
	'\t\tif (decoder.decode(chunk, { stream: true }).includes("go")) break;',
	"\t}",
	"}",
	'const data = (await import("./lazy.ts")).default;',
	"console.log(JSON.stringify({ text: data.text }));",
].join("\n");

/**
 * Builds a miniature CLI bundle into `stagingDir`. Its entry waits for a stdin
 * release before importing the module that reads the large JSON asset, so the
 * sidecar read happens after startup — the load order a real bundle has.
 */
async function buildStagedBundle(stagingDir: string, payload: { text: string }): Promise<string[]> {
	const source = `${stagingDir}-src`;
	await Bun.write(path.join(source, "data.json"), JSON.stringify(payload));
	await Bun.write(path.join(source, "lazy.ts"), 'import data from "./data.json";\nexport default data;\n');
	await Bun.write(path.join(source, "cli.ts"), entrySource);
	const result = await Bun.build({
		entrypoints: [path.join(source, "cli.ts")],
		outdir: stagingDir,
		target: "bun",
		plugins: [createJsonParsePlugin(0)],
	});
	if (!result.success) throw new AggregateError(result.logs, "staged bundle build failed");
	// The real release builds both published entries; promotion requires both.
	await Bun.write(path.join(stagingDir, "cli-standalone.js"), await Bun.file(path.join(stagingDir, "cli.js")).text());
	return (await fs.readdir(stagingDir)).filter(name => name.endsWith(".zst"));
}

describe("dist bundle promotion", () => {
	it("keeps a loaded process alive when a rebuild changes its JSON sidecars", async () => {
		using dir = TempDir.createSync("@zeta-dist-race-");
		const dist = dir.join("dist");
		const firstStaging = dir.join("stage-1");
		const [oldSidecar] = await buildStagedBundle(firstStaging, { text: "v1" });
		expect(oldSidecar).toBeDefined();
		await promoteStagedBundle(firstStaging, dist);

		// A process loads the bundle and defers the module that reads the sidecar.
		const child = Bun.spawn([process.execPath, path.join(dist, "cli.js")], {
			stdin: "pipe",
			stdout: "pipe",
			stderr: "pipe",
		});
		const decoder = new TextDecoder();
		let stderr = "";
		const stderrReader = child.stderr.getReader();
		while (!stderr.includes("ready")) {
			const chunk = await stderrReader.read();
			if (chunk.done) throw new Error(`bundle exited before it was ready: ${stderr}`);
			stderr += decoder.decode(chunk.value, { stream: true });
		}

		// The update installs a complete new dist while that process runs.
		const secondStaging = dir.join("stage-2");
		const [newSidecar] = await buildStagedBundle(secondStaging, { text: "v2-changed" });
		expect(newSidecar).not.toBe(oldSidecar!);
		await promoteStagedBundle(secondStaging, dist);
		expect(await Bun.file(path.join(dist, newSidecar!)).exists()).toBe(true);
		expect(await Bun.file(path.join(dist, oldSidecar!)).exists()).toBe(true);

		// Releasing the loaded process exercises the deferred read of its own sidecar.
		await child.stdin.write("go\n");
		await child.stdin.end();
		while (!(await stderrReader.read()).done);
		const [stdout, exitCode] = await Promise.all([new Response(child.stdout).text(), child.exited]);
		expect(exitCode, stderr).toBe(0);
		expect(JSON.parse(stdout)).toEqual({ text: "v1" });
	}, 60_000);

	it("refuses an incomplete staging directory and leaves the live dist untouched", async () => {
		using dir = TempDir.createSync("@zeta-dist-partial-");
		const dist = dir.join("dist");
		const liveStaging = dir.join("stage-live");
		await buildStagedBundle(liveStaging, { text: "live" });
		await promoteStagedBundle(liveStaging, dist);
		const before = (await fs.readdir(dist)).sort();
		const liveCli = await Bun.file(path.join(dist, "cli.js")).text();

		// A build that died after emitting an asset but before writing the entry point.
		const partial = dir.join("stage-partial");
		await Bun.write(path.join(partial, "data.json-partial.zst"), "truncated");
		await expect(promoteStagedBundle(partial, dist)).rejects.toThrow(/no cli\.js/);

		expect((await fs.readdir(dist)).sort()).toEqual(before);
		expect(await Bun.file(path.join(dist, "cli.js")).text()).toBe(liveCli);
	}, 60_000);

	it("retains sidecars the new bundle does not emit until the grace window passes", async () => {
		using dir = TempDir.createSync("@zeta-dist-retain-");
		const dist = dir.join("dist");
		const staging = dir.join("stage-1");
		const [oldSidecar] = await buildStagedBundle(staging, { text: "old" });
		await promoteStagedBundle(staging, dist);

		// Fresh sidecar of an older bundle: a running process may still need it.
		const second = dir.join("stage-2");
		await buildStagedBundle(second, { text: "new" });
		await promoteStagedBundle(second, dist);
		expect(await Bun.file(path.join(dist, oldSidecar!)).exists()).toBe(true);

		// Past the grace window the orphan is reclaimed, while the current set stays.
		const third = dir.join("stage-3");
		const [currentSidecar] = await buildStagedBundle(third, { text: "newer" });
		await promoteStagedBundle(third, dist, { staleSidecarGraceMs: 0 });
		expect(await Bun.file(path.join(dist, oldSidecar!)).exists()).toBe(false);
		expect(await Bun.file(path.join(dist, currentSidecar!)).exists()).toBe(true);

		// Default grace: only an orphan older than the window is deleted.
		const fourth = dir.join("stage-4");
		await buildStagedBundle(fourth, { text: "newest" });
		const stale = path.join(dist, "orphan.json-abc.zst");
		await Bun.write(stale, "expired");
		await fs.utimes(stale, new Date(0), new Date(0));
		await promoteStagedBundle(fourth, dist);
		expect(await Bun.file(stale).exists()).toBe(false);
	}, 60_000);

	it("drops obsolete viewer assets but keeps foreign build outputs", async () => {
		using dir = TempDir.createSync("@zeta-dist-prune-");
		const dist = dir.join("dist");
		await Bun.write(path.join(dist, "template-stale.css"), "obsolete viewer asset");
		await Bun.write(path.join(dist, "CHANGELOG-0.0.1.md"), "old changelog");
		await Bun.write(path.join(dist, "omp"), "dev binary");

		const staging = dir.join("stage");
		await buildStagedBundle(staging, { text: "fresh" });
		await Bun.write(path.join(staging, "docs-index.generated.txt"), "fresh docs");
		await promoteStagedBundle(staging, dist);

		const entries = await fs.readdir(dist);
		expect(entries).not.toContain("template-stale.css");
		expect(entries).not.toContain("CHANGELOG-0.0.1.md");
		expect(entries).toContain("omp");
		expect(await Bun.file(path.join(dist, "docs-index.generated.txt")).text()).toBe("fresh docs");
	}, 60_000);

	it("merges staged plugin trees, pruning trees the new build dropped", async () => {
		using dir = TempDir.createSync("@zeta-dist-plugins-");
		const dist = dir.join("dist");
		await Bun.write(path.join(dist, "official-plugins", "kept", "plugin.json"), "old body");
		await Bun.write(path.join(dist, "official-plugins", "dropped", "plugin.json"), "removed upstream");
		await Bun.write(path.join(dist, "official-plugins", "kept", "node_modules", "dep.js"), "installed at runtime");

		const staging = dir.join("stage");
		await buildStagedBundle(staging, { text: "plugins" });
		await Bun.write(path.join(staging, "official-plugins", "kept", "plugin.json"), "new body");
		await Bun.write(path.join(staging, "official-plugins", "added", "plugin.json"), "new plugin");
		await promoteStagedBundle(staging, dist);

		const plugins = path.join(dist, "official-plugins");
		expect(await Bun.file(path.join(plugins, "kept", "plugin.json")).text()).toBe("new body");
		expect(await Bun.file(path.join(plugins, "added", "plugin.json")).text()).toBe("new plugin");
		expect(await Bun.file(path.join(plugins, "dropped", "plugin.json")).exists()).toBe(false);
		expect(await Bun.file(path.join(plugins, "kept", "node_modules", "dep.js")).exists()).toBe(true);
	}, 60_000);

	it("reclaims abandoned staging directories but not a concurrent build's", async () => {
		using dir = TempDir.createSync("@zeta-dist-staging-");
		const dist = dir.join("dist");
		const abandoned = path.join(dist, ".staging-abandoned");
		const concurrent = path.join(dist, ".staging-concurrent");
		await Bun.write(path.join(abandoned, "cli.js"), "half-written");
		await Bun.write(path.join(concurrent, "cli.js"), "in progress");
		await fs.utimes(abandoned, new Date(0), new Date(0));

		const staging = dir.join("stage");
		await buildStagedBundle(staging, { text: "staging" });
		await promoteStagedBundle(staging, dist);

		expect(await Bun.file(path.join(abandoned, "cli.js")).exists()).toBe(false);
		expect(await Bun.file(path.join(concurrent, "cli.js")).exists()).toBe(true);
	}, 60_000);
});
