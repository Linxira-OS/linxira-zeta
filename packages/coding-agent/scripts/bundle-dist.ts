#!/usr/bin/env bun

import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isEnoent } from "@linxiraos/pi-utils";
import { withFileLock } from "@linxiraos/pi-utils/file-lock";
import { buildDocsIndexPayload } from "./generate-docs-index";
import { buildOfficialSkillsPayload } from "./generate-official-skills-payload";
import { createJsonParsePlugin } from "./json-parse-plugin";
import { createLegacyPiVirtualModulePlugin } from "./legacy-pi-virtual-module";
import { buildBuiltinCatalogPayload, buildBuiltinSourcesPayload, writeBuiltinPluginsBundle } from "./builtin-plugins";
import { assertExpectedBuildCommit, resolveBuildCommit } from "./build-commit";
import { assertDistChunksComplete } from "./check-dist-chunks";

const packageDir = path.join(import.meta.dir, "..");
const defaultOutDir = path.join(packageDir, "dist");
const shebang = "#!/usr/bin/env bun\n";
// Remove old inline-viewer sidecars left in an existing output directory.
const obsoleteHtmlExportAssetPattern =
	/^(?:template-[^.]+\.(?:css|html|js)|tool-views\.generated-[^.]+\.js|(?:marked|highlight)\.min-[^.]+\.js)$/;
// Content-addressed JSON sidecars emitted by `createJsonParsePlugin`. A running
// bundle resolves them lazily from its own directory, so they may still be read
// long after the bundle that named them was replaced.
const jsonSidecarPattern = /\.json-[^/]+\.zst$/;
/** Partial builds stage here before an atomic promotion into the output directory. */
const stagingPrefix = ".staging-";
/**
 * Sidecars the promoted build does not emit are kept for this long: a process that
 * started from an older bundle can still lazily read them. They are small,
 * content-addressed, and distinct only when the source JSON changed.
 */
const defaultStaleSidecarGraceMs = 7 * 24 * 60 * 60 * 1000;
/** Leftover staging directories from a killed build are removed once clearly abandoned. */
const defaultStaleStagingGraceMs = 60 * 60 * 1000;

// Native / optional / platform-specific deps are loaded from installed files.
// `zeta-legacy-pi-modules` exists only in compiled binaries via the build plugin;
// the npm bundle never executes that bundled-modules branch.
const ALWAYS_EXTERNAL = [
	"@linxiraos/pi-natives",
	"@huggingface/transformers",
	"fastembed",
	"onnxruntime-node",
	"zeta-legacy-pi-modules",
];

/**
 * Embeds `@linxiraos/pi-natives/THIRD-PARTY-NOTICES.txt` even though the natives package is external. An external
 * text import would be hoisted to a top-level import of `dist/cli.js`, reading the installed addon's notices on every
 * launch instead of only for `zetacode --license`.
 */
const inlineNativeNoticesPlugin: Bun.BunPlugin = {
	name: "inline-native-notices",
	setup(build) {
		build.onResolve({ filter: /^@linxiraos\/pi-natives\/THIRD-PARTY-NOTICES\.txt$/ }, () => ({
			path: path.join(packageDir, "../natives/THIRD-PARTY-NOTICES.txt"),
		}));
	},
};

// Heavy, lazily-used third-party leaf deps. Each is a declared `dependency`, so the
// published package resolves it from node_modules at runtime; bundling only embeds a
// redundant copy that bloats dist/cli.js. NEVER add a patched dependency here — the
// bundle is where a root `patchedDependencies` patch is baked in, so an externalized
// import would load the unpatched npm package in users' installs (currently
// @ark/schema is patched, so it — and arktype, which pulls @ark/schema — stay
// bundled).
const RUNTIME_EXTERNAL = ["puppeteer-core", "@babel/parser"];

async function runCommand(command: string[]): Promise<void> {
	const proc = Bun.spawn(command, {
		cwd: packageDir,
		stdout: "inherit",
		stderr: "inherit",
	});
	const exitCode = await proc.exited;
	if (exitCode !== 0) throw new Error(`Command failed with exit code ${exitCode}: ${command.join(" ")}`);
}

async function ensureShebang(cliPath: string): Promise<void> {
	const text = await Bun.file(cliPath).text();
	if (text.startsWith(shebang)) return;
	const withoutExisting = text.startsWith("#!") ? text.slice(text.indexOf("\n") + 1) : text;
	await Bun.write(cliPath, shebang + withoutExisting);
}

function formatBytes(bytes: number): string {
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
	return `${(bytes / (1024 * 1024)).toFixed(2)}MB`;
}

/** Entries this script owns in `outDir`; everything else (e.g. the dev binary `dist/omp`) is foreign. */
function isOwnedBundleEntry(entry: string): boolean {
	return (
		entry === "cli.js" ||
		entry === "cli-standalone.js" ||
		entry === "docs-index.generated.txt" ||
		entry === "builtin-plugins" ||
		entry === "builtin-plugins.generated.json" ||
		// Retired pre-rename entries, pruned from an existing dist on the next build.
		entry === "official-plugins" ||
		entry === "official-plugins.generated.json" ||
		entry.endsWith(".node") ||
		entry.endsWith(".js.map") ||
		jsonSidecarPattern.test(entry) ||
		(entry.startsWith("CHANGELOG-") && entry.endsWith(".md")) ||
		obsoleteHtmlExportAssetPattern.test(entry)
	);
}

interface DirectoryEntry {
	name: string;
	isDirectory(): boolean;
}

async function readDirOrEmpty(dir: string): Promise<DirectoryEntry[]> {
	try {
		return await fs.readdir(dir, { withFileTypes: true });
	} catch (err) {
		if (isEnoent(err)) return [];
		throw err;
	}
}

/**
 * Installs one staged file at `to`, replacing any previous build's copy atomically.
 *
 * A rename onto an existing name is atomic on Windows and POSIX alike; the copy
 * fallback only covers filesystems that refuse it (or a cross-device staging dir).
 */
async function installStagedFile(from: string, to: string): Promise<void> {
	try {
		await fs.rename(from, to);
		return;
	} catch {
		// Fall through to copy-then-rename.
	}
	const temp = `${to}.${process.pid.toString(36)}-${Math.random().toString(36).slice(2, 8)}.tmp`;
	const backup = `${to}.${process.pid.toString(36)}-${Math.random().toString(36).slice(2, 8)}.bak`;
	await fs.copyFile(from, temp);
	let hadOld = false;
	try {
		await fs.rename(to, backup);
		hadOld = true;
	} catch (error) {
		if (!isEnoent(error)) throw error;
	}
	try {
		await fs.rename(temp, to);
	} catch (error) {
		// A failed replacement must leave the previous file in place.
		if (hadOld) await fs.rename(backup, to).catch(() => undefined);
		throw error;
	}
	if (hadOld) await fs.rm(backup, { force: true });
	await fs.rm(from, { force: true });
}

/** Merges a staged tree into `to`, then drops trees the new build no longer emits. */
async function installStagedDirectory(from: string, to: string): Promise<void> {
	await fs.mkdir(to, { recursive: true });
	const staged = new Set<string>();
	for (const entry of await fs.readdir(from, { withFileTypes: true })) {
		staged.add(entry.name);
		const source = path.join(from, entry.name);
		const target = path.join(to, entry.name);
		if (entry.isDirectory()) await installStagedDirectory(source, target);
		else await installStagedFile(source, target);
	}
	for (const entry of await readDirOrEmpty(to)) {
		// Dependencies installed beside a copied plugin tree are not bundle content.
		if (staged.has(entry.name) || entry.name === "node_modules") continue;
		await fs.rm(path.join(to, entry.name), { recursive: true, force: true });
	}
}

/** Removes staging directories left behind by a build that was killed before promoting. */
async function removeAbandonedStagingDirs(outDir: string): Promise<void> {
	const now = Date.now();
	for (const entry of await readDirOrEmpty(outDir)) {
		if (!entry.isDirectory() || !entry.name.startsWith(stagingPrefix)) continue;
		const staging = path.join(outDir, entry.name);
		let mtimeMs: number;
		try {
			mtimeMs = (await fs.stat(staging)).mtimeMs;
		} catch (err) {
			if (isEnoent(err)) continue;
			throw err;
		}
		if (now - mtimeMs < defaultStaleStagingGraceMs) continue;
		await fs.rm(staging, { recursive: true, force: true });
	}
}

export interface PromoteStagedBundleOptions {
	/** How long sidecars the new build no longer emits stay available to already-running bundles. */
	staleSidecarGraceMs?: number;
}

/**
 * Atomically promotes a completely built bundle from `stagingDir` into `outDir`.
 *
 * Sidecars and data files are installed first and `cli.js` last, so every name a
 * `cli.js` can reference already exists when that `cli.js` first becomes visible.
 * Nothing is removed before the new set is complete, and content-addressed JSON
 * sidecars the new build does not emit are retained for `staleSidecarGraceMs`: a
 * process that loaded an older bundle still resolves them lazily from `outDir`.
 */
export async function promoteStagedBundle(
	stagingDir: string,
	outDir: string,
	options: PromoteStagedBundleOptions = {},
): Promise<void> {
	// Two builds must never interleave per-file promotion into one dist. The
	// lock lives beside the output, not inside it, so it is never packed.
	const lockName = `.${path.basename(outDir)}.promote`;
	await withFileLock(path.join(path.dirname(outDir), lockName), () =>
		promoteStagedBundleLocked(stagingDir, outDir, options),
	);
}

async function promoteStagedBundleLocked(
	stagingDir: string,
	outDir: string,
	options: PromoteStagedBundleOptions = {},
): Promise<void> {
	const staged = await fs.readdir(stagingDir);
	if (!staged.includes("cli.js")) {
		throw new Error(`Refusing to promote an incomplete bundle from ${stagingDir}: no cli.js was built`);
	}
	await removeAbandonedStagingDirs(outDir);
	await fs.mkdir(outDir, { recursive: true });
	for (const entry of [
		...staged.filter(name => name !== "cli.js" && name !== "cli-standalone.js"),
		"cli-standalone.js",
		"cli.js",
	]) {
		const source = path.join(stagingDir, entry);
		const target = path.join(outDir, entry);
		const stat = await fs.stat(source);
		if (stat.isDirectory()) await installStagedDirectory(source, target);
		else await installStagedFile(source, target);
	}
	const produced = new Set(staged);
	const sidecarGrace = options.staleSidecarGraceMs ?? defaultStaleSidecarGraceMs;
	const now = Date.now();
	for (const entry of await readDirOrEmpty(outDir)) {
		if (produced.has(entry.name) || !isOwnedBundleEntry(entry.name)) continue;
		const target = path.join(outDir, entry.name);
		if (jsonSidecarPattern.test(entry.name)) {
			let mtimeMs: number;
			try {
				mtimeMs = (await fs.stat(target)).mtimeMs;
			} catch (err) {
				if (isEnoent(err)) continue;
				throw err;
			}
			// A running bundle from an older build may still read this sidecar.
			if (now - mtimeMs <= sidecarGrace) continue;
		}
		// `builtin-plugins` is a directory; without `recursive` a second pack in
		// the same workspace dies with EISDIR.
		await fs.rm(target, { recursive: true, force: true });
	}
}

/** Builds the npm CLI bundle into `outDir`; release scripts use the package `dist` directory by default. */
export async function bundleDist(outDir: string = defaultOutDir): Promise<void> {
	const cliPath = path.join(outDir, "cli.js");
	const buildCommit = resolveBuildCommit(path.join(packageDir, "..", ".."));
	// Fail before a release publishes a bundle built from a different tree.
	assertExpectedBuildCommit(buildCommit);
	const start = Bun.nanoseconds();
	// Build a complete bundle beside the live one and swap it in at the end: a
	// running TUI/backend keeps resolving its own sidecars while this runs, and a
	// failed build leaves the previous dist untouched.
	const stagingDir = path.join(
		outDir,
		`${stagingPrefix}${process.pid.toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
	);
	const stagedCliPath = path.join(stagingDir, "cli.js");
	const stagedStandalonePath = path.join(stagingDir, "cli-standalone.js");
	await fs.mkdir(stagingDir, { recursive: true });
	try {
		// The npm bundle ships no stats dashboard sources, so embed the dashboard
		// archive the same way compiled binaries do (scripts/build-binary.ts). Reset
		// afterwards to keep the checked-in placeholder empty.
		await runCommand(["bun", "--cwd=../stats", "run", "gen:stats"]);
		// One payload for both consumers: inlined into dist/cli.js via `--define` for
		// the bundled CLI entrypoint, and written to dist/docs-index.generated.txt so
		// SDK consumers importing `@linxiraos/zeta/*` (TypeScript source, no
		// build-time embed) can still resolve zeta:// docs (see src/internal-urls/docs-index.ts).
		try {
			const docsPayload = await buildDocsIndexPayload();
			const builtinCatalog = buildBuiltinCatalogPayload();
			const builtinSources = buildBuiltinSourcesPayload();
			// Build in-process: the docs embed payload is far larger than Linux's
			// 128KiB per-argv-string cap, so it can never be passed as a CLI
			// `--define` (posix_spawn fails with E2BIG).
			const output = await Bun.build({
				entrypoints: [path.join(packageDir, "src/cli.ts"), path.join(packageDir, "src/cli-standalone.ts")],
				outdir: stagingDir,
				target: "bun",
				// Two entrypoints share the 26 MB CLI graph; without splitting
				// the npm tarball would carry it twice.
				splitting: true,
				naming: { chunk: "chunks/[name]-[hash].[ext]" },
				plugins: [createJsonParsePlugin(), await createLegacyPiVirtualModulePlugin(), inlineNativeNoticesPlugin],
				external: [...ALWAYS_EXTERNAL, ...RUNTIME_EXTERNAL],
				define: {
					"process.env.PI_BUNDLED": JSON.stringify("true"),
					"process.env.ZETA_BUILD_COMMIT": JSON.stringify(buildCommit),
					"process.env.PI_DOCS_EMBED": JSON.stringify(docsPayload.payload),
					"process.env.ZETA_OFFICIAL_SKILLS_EMBED": JSON.stringify(
						JSON.stringify((await buildOfficialSkillsPayload()).files),
					),
					"process.env.ZETA_BUILTIN_PLUGINS_EMBED": JSON.stringify(builtinCatalog.payload),
					"process.env.ZETA_BUILTIN_PLUGINS_SOURCES_EMBED": JSON.stringify(builtinSources.payload),
				},
				minify: {
					whitespace: true,
					syntax: true,
					identifiers: true,
					keepNames: true,
				},
				throw: false,
			});
			if (!output.success) {
				throw new Error(`CLI bundle failed:\n${output.logs.map(log => log.message).join("\n")}`);
			}
			await ensureShebang(stagedCliPath);
			await ensureShebang(stagedStandalonePath);
			await Bun.write(path.join(stagingDir, "docs-index.generated.txt"), docsPayload.payload);
			// The built-in plugin sources ship inside the package so an npm install can
			// materialize the built-in catalog offline; the defines above are what a
			// build without this directory still reads.
			await writeBuiltinPluginsBundle(stagingDir);
		} finally {
			await runCommand(["bun", "--cwd=../stats", "run", "gen:stats:reset"]);
		}
		// A split bundle is only usable when every chunk its entry points import
		// was emitted. A partial dist must never replace the live one: the
		// launcher would fail at startup with `Cannot find module
		// './<name>-<hash>.js'` until another update repaired the tree.
		await assertDistChunksComplete(stagingDir);
		// The staged bundle is complete and self-consistent here; only now may it
		// replace anything a running process can still read. A `prepack` run freezes
		// this directory into a tarball, so it drops retained sidecars of older
		// builds instead of shipping them.
		await promoteStagedBundle(
			stagingDir,
			outDir,
			process.env.npm_lifecycle_event === "prepack" ? { staleSidecarGraceMs: 0 } : {},
		);
	} finally {
		await fs.rm(stagingDir, { recursive: true, force: true });
	}
	const stat = await fs.stat(cliPath);
	const elapsedMs = (Bun.nanoseconds() - start) / 1_000_000;
	process.stdout.write(
		`Bundled coding-agent CLI to ${cliPath} (${formatBytes(stat.size)}) in ${elapsedMs.toFixed(0)}ms\n`,
	);
}

if (import.meta.main) await bundleDist();
