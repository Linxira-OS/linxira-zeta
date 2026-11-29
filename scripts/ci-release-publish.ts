#!/usr/bin/env bun
/**
 * Publish workspace packages.
 *
 * The default mode publishes public JS packages and the `@linxiraos/pi-natives`
 * core package. Generated native leaf packages are published separately with
 * `--native-leaf <tag>` from the release_binary matrix after that matrix entry
 * downloads the matching `.node` artifacts.
 *
 * Publish targets whose manifests are already publish-ready pack as-authored
 * through `publishAsIsNpmDirs` instead of the steps below, each from its own
 * ci.yml job: `--editor`, `--ide`,
 * `--main`, `--web-ui` (vendored distributions) and `--plugin <dir>` (official
 * plugins, see that function).
 *
 * For each public TypeScript package we:
 *   1. Emit `.d.ts` declarations into `dist/types/` so consumers get
 *      stable types regardless of their tsconfig `lib`.
 *   2. Rewrite `package.json` in place — every `types`/`exports[*].types`
 *      that points at `./src/*.ts(x)` is repointed to `./dist/types/*.d.ts`,
 *      `dist/types` (plus `dist/client` for `stats`) is added to `files`,
 *      and packages with a `publishBin` override get their `bin` swapped to
 *      the prepack bundle (coding-agent: `src/cli.ts` → `dist/cli.js`, both
 *      `zetacode` and `zeta`).
 *      Packages flagged `publishJs` (omptype) additionally emit transpiled
 *      per-module JS into `dist/js/` and get their runtime entries (`main`,
 *      `exports[*]` import paths) repointed there, with a `bun` condition
 *      keeping TS-source resolution for Bun consumers — so the published
 *      package runs on plain Node. The on-repo manifest keeps pointing at
 *      source so local dev and source installs (`bun link`,
 *      `install.sh --source`) work without a build.
 *   3. Pack with `bun pm pack` (resolves the `catalog:`/`workspace:`
 *      protocols npm cannot, and runs each package's `prepack` lifecycle),
 *      then publish the resolved tarball with `npm publish` — see
 *      `publishTargetJob` for why npm and not `bun publish`.
 *
 * Steps 1–2 run serially in dependency order: they rewrite manifests other
 * packages resolve through, and any failure there publishes nothing. Step 3
 * runs concurrently (`PUBLISH_CONCURRENCY`): packing starts immediately, but a
 * package publishes only after the workspace packages it depends on did; a
 * failed prerequisite blocks its dependents while unrelated packages still
 * publish. Output is printed per package and the process exits non-zero
 * listing the packages that failed or were blocked.
 *
 * Intended for CI. Mutates `package.json` in place — if you run this
 * locally, expect a dirty working tree and `git restore` after.
 */

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { $ } from "bun";
import { generateNpmPackages, SHIPPED_LEAF_TAGS } from "../packages/natives/scripts/gen-npm-packages.ts";
import { fixEmitExtensions } from "./fix-emit-extensions.ts";
import { assertPublishAllowed } from "./release-policy.ts";

export interface PublishPackage {
	dir: string;
	kind: "typescript" | "native";
	/** Extra build steps before manifest rewrite (e.g. esbuild bundles). */
	preBuild?: readonly (readonly string[])[];
	/** Extra entries to splice into `files`. */
	extraFiles?: readonly string[];
	/** Extra compiler invocations beyond `tsconfig.publish.json`. */
	extraTypeConfigs?: readonly string[];
	/**
	 * Also emit transpiled JS to `dist/js` (via `tsconfig.publish.js.json`)
	 * and repoint the published runtime entries there so the package runs on
	 * plain Node. Requires the package to be dependency-free of Bun APIs.
	 */
	publishJs?: boolean;
	/**
	 * `bin` map for the published manifest. The on-repo manifest points `bin`
	 * at TS source so source installs (`bun link`, `install.sh --source`) work
	 * without a build; publish swaps in the `prepack` bundle.
	 */
	publishBin?: Readonly<Record<string, string>>;
	/**
	 * Packages sharing a lock never run `bun pm pack` concurrently. Needed when
	 * one package's `prepack` rewrites files another package ships.
	 */
	packLock?: string;
}

type JsonValue = string | number | boolean | null | JsonObject | JsonValue[];
interface JsonObject {
	[key: string]: JsonValue;
}
interface PackageManifest {
	[key: string]: JsonValue | undefined;
	name?: string;
	version?: string;
	private?: boolean;
	license?: string;
	files?: JsonValue[];
	bin?: JsonObject;
	optionalDependencies?: JsonObject;
}

const repoRoot = path.join(import.meta.dir, "..");
const isDryRun = process.argv.includes("--dry-run");
const publishEditor = process.argv.slice(2).includes("--editor");
const publishIde = process.argv.slice(2).includes("--ide");
const publishMain = process.argv.slice(2).includes("--main");
// web-ui is a standalone npm-only project (not a Bun workspace package), so it
// packs/publishes through the vendored-dir path like main/termide. Its
// `.next` build is produced by the invoking CI job before this runs.
const publishWebUi = process.argv.slice(2).includes("--web-ui");
// Official plugins (`plugins/official/<id>/`) ship the TS source their host
// transpiles on load (`index.ts`, `install.mjs`, `crew/**`, `skills/**`);
// `--plugin <dir>` packs one as-authored through the same path as the vendored
// dirs rather than the workspace `packages` table — see `publishAsIsNpmDirs`.
const publishPluginDir = argValueFromArgs(process.argv.slice(2), "--plugin");
const MIT_LICENSE = "LICENSE";
const THIRD_PARTY_NOTICES = "THIRD-PARTY-NOTICES.txt";

/** Selects the legal payload contract for a publishable first-party package. */
function legalPayloadFiles(license: string | undefined): string[] {
	switch (license) {
		case "MIT":
			return [MIT_LICENSE, THIRD_PARTY_NOTICES];
		// The workbench suite (`@linxiraos/main` + its leaves) is AGPL: `main/`
		// is its own workspace with its own LICENSE, which the license map
		// enforces (document/release.md). Same payload shape as MIT: the
		// package's own LICENSE, plus the repository's third-party notices.
		case "AGPL-3.0-only":
			return [MIT_LICENSE, THIRD_PARTY_NOTICES];
		default:
			throw new Error(`Unsupported package license: ${license ?? "<missing>"}`);
	}
}

/**
 * Materialize the legal payload beside a package manifest before packing.
 * Package-local license/notice files win; missing files fall back to the
 * repository payload so generated and source packages follow one contract.
 */
async function stageLegalPayloads(
	pkgDir: string,
	license: string | undefined,
	write: boolean,
	sourceRoot = repoRoot,
): Promise<string[]> {
	const files = legalPayloadFiles(license);
	for (const file of files) {
		const destination = path.join(pkgDir, file);
		if (await Bun.file(destination).exists()) continue;
		const source = path.join(sourceRoot, file);
		if (!(await Bun.file(source).exists())) {
			throw new Error(`Missing legal payload ${file} for ${path.relative(repoRoot, pkgDir)}`);
		}
		if (write) await fs.copyFile(source, destination);
	}
	return files;
}

function nativeLeafTagFromArgs(argv: readonly string[]): string | null {
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--native-leaf") {
			const tag = argv[i + 1];
			if (!tag) throw new Error("--native-leaf requires a native target tag");
			return tag;
		}
		if (arg.startsWith("--native-leaf=")) return arg.slice("--native-leaf=".length);
	}
	return null;
}

/** Read a `--flag <value>` / `--flag=<value>` argument (repo-relative path). */
function argValueFromArgs(argv: readonly string[], flag: string): string | null {
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === flag) {
			const value = argv[i + 1];
			if (!value) throw new Error(`${flag} requires a directory argument`);
			return value;
		}
		if (arg.startsWith(`${flag}=`)) return arg.slice(flag.length + 1);
	}
	return null;
}

const nativeLeafTag = nativeLeafTagFromArgs(process.argv.slice(2));
/**
 * Choose npm's dist-tag from a package manifest version. Unknown prereleases
 * are rejected rather than accidentally publishing them on the stable channel.
 */
function npmDistTag(version: string): string {
	if (/^\d+\.\d+\.\d+-canary\./.test(version)) return "canary";
	if (/^\d+\.\d+\.\d+-/.test(version)) {
		throw new Error(`Unsupported prerelease version for npm publish: ${version}`);
	}
	return "latest";
}

/**
 * coding-agent's `prepack` (`gen:bundle` → stats `gen:stats`) deletes and
 * rebuilds `packages/stats/dist/client` and fills
 * `packages/stats/src/embedded-client.generated.txt` until it resets it; the
 * stats tarball ships both, so the two packs must not overlap.
 */
const STATS_CLIENT_LOCK = "stats-client";

export const packages: PublishPackage[] = [
	{ dir: "packages/utils", kind: "typescript" },
	{ dir: "packages/wire", kind: "typescript" },
	{ dir: "packages/omptype", kind: "typescript", publishJs: true },
	{ dir: "packages/catalog", kind: "typescript" },
	{ dir: "packages/channels", kind: "typescript" },
	{ dir: "packages/ai", kind: "typescript" },
	{ dir: "packages/natives", kind: "native" },
	{ dir: "packages/tui", kind: "typescript" },
	{ dir: "packages/mnemopi", kind: "typescript" },
	{ dir: "packages/snapcompact", kind: "typescript" },
	{
		dir: "packages/stats",
		kind: "typescript",
		preBuild: [["bun", "run", "build"]],
		extraFiles: ["dist/client"],
		extraTypeConfigs: ["tsconfig.publish.client.json"],
		packLock: STATS_CLIENT_LOCK,
	},
	{ dir: "packages/agent", kind: "typescript" },
	{
		dir: "packages/coding-agent",
		kind: "typescript",
		publishBin: { zetacode: "dist/cli.js", zeta: "dist/cli.js" },
		packLock: STATS_CLIENT_LOCK,
	},
];

function rewriteSrcToTypes(value: string): string {
	if (!value.startsWith("./src/")) return value;
	const rel = value.slice("./src/".length).replace(/\.tsx?$/, "");
	return `./dist/types/${rel}.d.ts`;
}

function rewriteSrcToJs(value: string): string {
	if (!value.startsWith("./src/")) return value;
	const rel = value.slice("./src/".length).replace(/\.tsx?$/, "");
	return `./dist/js/${rel}.js`;
}

function rewriteExports(exports: JsonValue, publishJs: boolean): JsonValue {
	if (exports === null || typeof exports !== "object" || Array.isArray(exports)) return exports;
	const src = exports as JsonObject;
	const out: JsonObject = {};
	for (const key in src) {
		const val = src[key];
		if (publishJs && typeof val === "string" && val.startsWith("./src/")) {
			// String-form subpath (e.g. `"./*.js": "./src/*.ts"`): declarations
			// for TS, TS source for Bun, transpiled JS for everything else.
			out[key] = {
				types: rewriteSrcToTypes(val),
				bun: val,
				default: rewriteSrcToJs(val),
			};
			continue;
		}
		if (
			val !== null &&
			typeof val === "object" &&
			!Array.isArray(val) &&
			typeof (val as JsonObject).types === "string" &&
			((val as JsonObject).types as string).startsWith("./src/")
		) {
			const srcTypes = (val as JsonObject).types as string;
			if (publishJs) {
				// Condition order matters: `types` is TS-only, `bun` must win
				// over `default` for Bun consumers.
				out[key] = {
					types: rewriteSrcToTypes(srcTypes),
					bun: srcTypes,
					default: rewriteSrcToJs(srcTypes),
				};
			} else {
				const next: JsonObject = { ...(val as JsonObject) };
				next.types = rewriteSrcToTypes(srcTypes);
				out[key] = next;
			}
		} else {
			out[key] = val;
		}
	}
	return out;
}

/** Compute (and optionally write) the published manifest for a package. */
async function rewriteManifest(pkg: PublishPackage, write: boolean): Promise<PackageManifest> {
	const manifestPath = path.join(repoRoot, pkg.dir, "package.json");
	const manifest = (await Bun.file(manifestPath).json()) as PackageManifest;
	if (pkg.publishBin) manifest.bin = { ...pkg.publishBin };
	if (typeof manifest.types === "string" && manifest.types.startsWith("./src/")) {
		manifest.types = rewriteSrcToTypes(manifest.types);
	}
	if (pkg.publishJs && typeof manifest.main === "string") {
		manifest.main = rewriteSrcToJs(manifest.main);
	}
	if (manifest.exports !== undefined) manifest.exports = rewriteExports(manifest.exports, pkg.publishJs === true);
	const files = Array.isArray(manifest.files) ? [...manifest.files] : [];
	for (const legalFile of legalPayloadFiles(manifest.license)) {
		if (!files.includes(legalFile)) files.push(legalFile);
	}
	const hasDist = files.includes("dist");
	if (!hasDist && !files.includes("dist/types")) files.push("dist/types");
	if (pkg.publishJs && !hasDist && !files.includes("dist/js")) files.push("dist/js");
	for (const extra of pkg.extraFiles ?? []) {
		if (!hasDist && !files.includes(extra)) files.push(extra);
	}
	manifest.files = files;
	if (write) await Bun.write(manifestPath, `${JSON.stringify(manifest, null, "\t")}\n`);
	return manifest;
}

async function preparePackage(pkg: PublishPackage): Promise<PackageManifest> {
	const pkgDir = path.join(repoRoot, pkg.dir);
	for (const argv of pkg.preBuild ?? []) {
		await $`${argv}`.cwd(pkgDir);
	}
	await $`bun x tsc -p tsconfig.publish.json`.cwd(pkgDir);
	for (const cfg of pkg.extraTypeConfigs ?? []) {
		await $`bun x tsc -p ${cfg}`.cwd(pkgDir);
	}
	if (pkg.publishJs) {
		await $`bun x tsc -p tsconfig.publish.js.json`.cwd(pkgDir);
	}
	const sourceManifest = (await Bun.file(path.join(pkgDir, "package.json")).json()) as PackageManifest;
	await stageLegalPayloads(pkgDir, sourceManifest.license, !isDryRun);
	// Both emits run under `moduleResolution: "Bundler"`, so relative
	// specifiers land extensionless — unresolvable for a `nodenext` consumer
	// (types) and for Node ESM at runtime (js). Rewrite them to explicit `.js`.
	await fixEmitExtensions(path.join(pkgDir, "dist/types"), ".d.ts");
	if (pkg.publishJs) {
		await fixEmitExtensions(path.join(pkgDir, "dist/js"), ".js");
	}
	return rewriteManifest(pkg, !isDryRun);
}

/**
 * Apply only the published `bin` rewrite to a package's working-tree
 * manifest. Used by `scripts/install-tests/run-ci.sh` to pack the coding
 * agent with its published topology (bin → prepack bundle) without running
 * the type-emission steps; the caller backs up and restores the manifest.
 */
export async function applyPublishBin(pkgRelDir: string, write: boolean): Promise<PackageManifest> {
	const pkg = packages.find(entry => entry.dir === pkgRelDir);
	if (!pkg?.publishBin) throw new Error(`No publishBin override declared for ${pkgRelDir}`);
	const manifestPath = path.join(repoRoot, pkgRelDir, "package.json");
	const manifest = (await Bun.file(manifestPath).json()) as PackageManifest;
	manifest.bin = { ...pkg.publishBin };
	if (write) await Bun.write(manifestPath, `${JSON.stringify(manifest, null, "\t")}\n`);
	return manifest;
}

export function buildNativeOptionalDependencies(version: string): JsonObject {
	const optionalDependencies: JsonObject = {};
	// Only the leaves `release_native_leaves` publishes: a pin for a tag no job
	// ships makes `npm install` on that platform fail with ETARGET instead of
	// falling back to the embedded/loader path (the linux-arm64 bug: the
	// manifest advertised six leaves while two existed).
	for (const tag of SHIPPED_LEAF_TAGS) {
		optionalDependencies[`@linxiraos/pi-natives-${tag}`] = version;
	}
	return optionalDependencies;
}

/** Prepares the native core manifest and legal payloads for publication. */
export async function prepareNativeCorePackage(pkgDir: string, write: boolean): Promise<PackageManifest> {
	const manifestPath = path.join(pkgDir, "package.json");
	const manifest = (await Bun.file(manifestPath).json()) as PackageManifest;
	if (typeof manifest.version !== "string") throw new Error(`Missing version in ${manifestPath}`);
	const legalFiles = await stageLegalPayloads(pkgDir, manifest.license, write);
	manifest.optionalDependencies = buildNativeOptionalDependencies(manifest.version);
	manifest.files = [
		"native/index.js",
		"native/index.d.ts",
		"native/clipboard.js",
		"native/clipboard.d.ts",
		"native/desktop.js",
		"native/desktop.d.ts",
		"native/desktop-adapter.js",
		"native/desktop-adapter.d.ts",
		"native/version-sentinel.js",
		"native/version-sentinel.d.ts",
		"native/loader-state.js",
		"native/loader-state.d.ts",
		"native/file-poll.js",
		"native/file-poll.d.ts",
		"native/path.js",
		"native/path.d.ts",
		"native/sqlite-locks.js",
		"native/sqlite-locks.d.ts",
		"native/vcs.js",
		"native/vcs.d.ts",
		"native/embedded-addon.js",
		"README.md",
		...legalFiles,
	];
	if (write) await Bun.write(manifestPath, `${JSON.stringify(manifest, null, "\t")}\n`);
	return manifest;
}

/**
 * Pack with `bun pm pack`, then publish the resolved tarball with `npm publish`.
 *
 * `bun pm pack` builds the tarball because it resolves the `catalog:` and
 * `workspace:` protocols (npm would ship them verbatim, producing
 * uninstallable manifests) and runs the `prepack` lifecycle, baking generated
 * sources (e.g. coding-agent's docs index) into the tarball.
 *
 * The tarball is handed to `npm publish` — not `bun publish` — because only the
 * npm CLI performs the OIDC trusted-publishing token exchange; `bun publish`
 * has no OIDC support (oven-sh/bun#22423). In CI with `id-token: write` granted
 * and `NODE_AUTH_TOKEN` set, npm tries OIDC per package and silently falls back
 * to the configured token when the package has no matching trusted publisher —
 * which also covers a package's first-ever publish. npm auto-enables provenance
 * only on the OIDC path, so we never pass `--provenance` (it would hard-fail the
 * token fallback).
 */
export interface PackedTarball {
	name: string;
	version: string;
	path: string;
}

/** Read the package identity npm will publish from the packed archive. */
export async function inspectPackedTarball(tarballPath: string): Promise<PackedTarball> {
	const extracted = await $`tar -xOzf ${tarballPath} package/package.json`.quiet().nothrow();
	if (extracted.exitCode !== 0) {
		throw new Error(`Could not read packed manifest from ${tarballPath}: ${extracted.stderr.toString().trim()}`);
	}
	const manifest = JSON.parse(extracted.stdout.toString()) as PackageManifest;
	if (typeof manifest.name !== "string" || typeof manifest.version !== "string") {
		throw new Error(`Packed manifest is missing name/version: ${tarballPath}`);
	}
	return { name: manifest.name, version: manifest.version, path: tarballPath };
}

/** Collects one package's output so concurrent publishes print as whole blocks. */
export type PublishLog = (line: string) => void;

/** Runs `fn` exclusively among callers sharing `key`; unkeyed callers never wait. */
export type KeyedMutex = <T>(key: string | undefined, fn: () => Promise<T>) => Promise<T>;

function createKeyedMutex(): KeyedMutex {
	const tails = new Map<string, Promise<void>>();
	return async (key, fn) => {
		if (key === undefined) return fn();
		const previous = tails.get(key) ?? Promise.resolve();
		const { promise: released, resolve: release } = Promise.withResolvers<void>();
		tails.set(key, released);
		await previous;
		try {
			return await fn();
		} finally {
			release();
		}
	};
}

/** A prepared package whose manifest is final and whose tarball can be packed. */
interface PublishTarget {
	dir: string;
	name: string;
	version: string;
	packLock?: string;
	/** Workspace packages this one depends on; it publishes only after they did. */
	dependsOn?: readonly string[];
}

/**
 * One package as a two-phase publish job: `pack` builds the tarball (safe to
 * run before prerequisites publish), `publish` pushes it to npm, and `discard`
 * drops the tarball when a prerequisite failed and nothing is published.
 */
function publishTargetJob(target: PublishTarget, packLocks: KeyedMutex): PublishJob {
	const { dir, name, version } = target;
	let packDir: string | undefined;
	let packed: PackedTarball | undefined;
	const discard = async (): Promise<void> => {
		if (packDir) await fs.rm(packDir, { recursive: true, force: true });
		packDir = undefined;
	};
	return {
		name,
		dependsOn: target.dependsOn,
		async pack(log) {
			if (isDryRun) {
				log(
					`DRY RUN bun pm pack && npm publish --access public --tag ${npmDistTag(version)} (${path.relative(repoRoot, dir)})`,
				);
				return;
			}
			log(`Packing ${name}…`);
			packDir = await fs.mkdtemp(path.join(os.tmpdir(), "omp-pack-"));
			const destination = packDir;
			// The tarball lands in a private temp dir, so the lock only needs to cover packing.
			const result = await packLocks(target.packLock, () =>
				$`bun pm pack --quiet --destination ${destination}`.cwd(dir).quiet().nothrow(),
			);
			const packOutput = `${result.stdout.toString()}${result.stderr.toString()}`.trim();
			if (result.exitCode !== 0) {
				if (packOutput) log(packOutput);
				await discard();
				throw new Error(`bun pm pack exited with ${result.exitCode}`);
			}
			const tarball = (await fs.readdir(destination)).find(entry => entry.endsWith(".tgz"));
			if (!tarball) {
				await discard();
				throw new Error(`bun pm pack produced no tarball for ${name} (${path.relative(repoRoot, dir)})`);
			}
			packed = await inspectPackedTarball(path.join(destination, tarball));
		},
		async publish(log) {
			if (isDryRun) return;
			if (!packed) throw new Error(`${name} was not packed`);
			try {
				const tag = npmDistTag(packed.version);
				// Preflight the exact packed version so reruns skip deterministically.
				// Fail open on lookup errors; only a confirmed published version may skip publishing.
				const preflight = await $`npm view ${`${packed.name}@${packed.version}`} version`.quiet().nothrow();
				if (preflight.exitCode === 0 && preflight.stdout.toString().trim()) {
					log(`Skipping ${packed.name} (version already published)`);
					return;
				}
				log(`Publishing ${packed.name}…`);
				const result = await $`npm publish ${packed.path} --access public --tag ${tag}`.quiet().nothrow();
				const output = `${result.stdout.toString()}${result.stderr.toString()}`.trim();
				if (output) log(output);
				if (result.exitCode !== 0) {
					// A concurrent publisher may win after the preflight.
					if (isVersionAlreadyPublished(output)) {
						log(`Skipping ${packed.name} (version already published)`);
						return;
					}
					throw new Error(`npm publish exited with ${result.exitCode}`);
				}
			} finally {
				await discard();
			}
		},
		discard,
	};
}

/**
 * npm's existing-version machine codes across supported CLI generations, plus
 * npm 11's registry-precheck prose when it emits no machine code.
 */
export function isVersionAlreadyPublished(output: string): boolean {
	return (
		/npm (?:error|err!) code (E409|EPUBLISHCONFLICT)\b/i.test(output) ||
		/you cannot publish over (?:the )?previously published versions?\b/i.test(output)
	);
}

interface PublishJob {
	name: string;
	/** Names of jobs that must publish successfully first; unknown names are ignored. */
	dependsOn?: readonly string[];
	/** Optional work that may run before prerequisites publish (packing). */
	pack?(log: PublishLog): Promise<void>;
	publish(log: PublishLog): Promise<void>;
	/** Called instead of `publish` when a prerequisite failed. */
	discard?(): Promise<void>;
}

/** FIFO counting semaphore: at most `limit` sections run at once. */
function createSemaphore(limit: number): <T>(fn: () => Promise<T>) => Promise<T> {
	let active = 0;
	const waiting: Array<() => void> = [];
	return async fn => {
		if (active >= limit) {
			const { promise, resolve } = Promise.withResolvers<void>();
			waiting.push(resolve);
			await promise;
		} else {
			active++;
		}
		try {
			return await fn();
		} finally {
			const next = waiting.shift();
			if (next) next();
			else active--;
		}
	};
}

function assertAcyclic(jobs: readonly PublishJob[]): void {
	const byName = new Map(jobs.map(job => [job.name, job]));
	const state = new Map<string, "visiting" | "done">();
	const visit = (name: string, chain: string[]): void => {
		const seen = state.get(name);
		if (seen === "done") return;
		if (seen === "visiting") throw new Error(`publish dependency cycle: ${[...chain, name].join(" -> ")}`);
		state.set(name, "visiting");
		for (const dep of byName.get(name)?.dependsOn ?? []) if (byName.has(dep)) visit(dep, [...chain, name]);
		state.set(name, "done");
	};
	for (const job of jobs) visit(job.name, []);
}

/**
 * Run every job concurrently with at most `concurrency` pack/publish sections
 * in flight. A job publishes only after each `dependsOn` job published; if a
 * prerequisite failed, the dependent is discarded and reported failed rather
 * than published against a version that does not exist. Unrelated siblings of
 * a failure still run. Waiting on prerequisites holds no slot, so the declared
 * order does not need to be topological. Each job's output is buffered and
 * written as one block when it settles. Returns failed job names in input order.
 */
async function runPublishJobs(
	jobs: readonly PublishJob[],
	concurrency: number,
	write: (block: string) => void = block => process.stdout.write(block),
): Promise<string[]> {
	assertAcyclic(jobs);
	const slot = createSemaphore(Math.max(1, concurrency));
	const settled = new Map(jobs.map(job => [job.name, Promise.withResolvers<boolean>()]));
	const failed = new Set<PublishJob>();
	const runJob = async (job: PublishJob): Promise<void> => {
		const lines: string[] = [];
		const log: PublishLog = line => lines.push(line);
		let ok = false;
		try {
			const { pack } = job;
			if (pack) await slot(() => pack(log));
			const prerequisites = (job.dependsOn ?? []).filter(dep => dep !== job.name && settled.has(dep));
			const outcomes = await Promise.all(prerequisites.map(dep => settled.get(dep)!.promise));
			const blocked = prerequisites.filter((_, index) => !outcomes[index]);
			if (blocked.length > 0) {
				await job.discard?.();
				throw new Error(`not published: prerequisite ${blocked.join(", ")} failed`);
			}
			await slot(() => job.publish(log));
			ok = true;
		} catch (err) {
			failed.add(job);
			lines.push(`FAILED ${job.name}: ${err instanceof Error ? err.message : String(err)}`);
		}
		write(`── ${job.name} ──\n${lines.map(line => `${line}\n`).join("")}`);
		settled.get(job.name)!.resolve(ok);
	};
	await Promise.all(jobs.map(runJob));
	return jobs.filter(job => failed.has(job)).map(job => job.name);
}

/** Bounded so concurrent `bun pm pack` prepack builds do not starve the runner. */
const PUBLISH_CONCURRENCY = 6;

async function publishNativeLeafPackage(tag: string): Promise<string[]> {
	if (!SHIPPED_LEAF_TAGS.includes(tag)) {
		throw new Error(
			`Native leaf tag "${tag}" is not shipped — release_native_leaves publishes ${SHIPPED_LEAF_TAGS.join(", ")}. ` +
				"Publishing a leaf the core manifest does not pin leaves an orphan package on npm.",
		);
	}
	const pkg = packages.find(candidate => candidate.kind === "native");
	if (!pkg) throw new Error("No native package configured");
	const pkgDir = path.join(repoRoot, pkg.dir);
	const coreManifest = (await Bun.file(path.join(pkgDir, "package.json")).json()) as PackageManifest;
	if (typeof coreManifest.version !== "string") throw new Error(`Missing version in ${pkg.dir}/package.json`);
	await stageLegalPayloads(pkgDir, coreManifest.license ?? "MIT", !isDryRun);
	const leaves = await generateNpmPackages({
		packageDir: pkgDir,
		dryRun: isDryRun,
		version: coreManifest.version,
		tags: [tag],
	});
	const leaf = leaves[0];
	if (!leaf) throw new Error(`No native leaf generated for ${tag}`);
	const target: PublishTarget = {
		dir: leaf.dir,
		name: leaf.manifest.name,
		version: leaf.manifest.version,
	};
	return runPublishJobs([publishTargetJob(target, createKeyedMutex())], 1);
}

const LINUX_STANDALONE_PAYLOADS: Readonly<Record<string, string>> = {
	"@linxiraos/editor-linux-x64": "bin/termide-editor-linux-x64",
	"@linxiraos/ide-linux-x64": "bin/termide-linux-x64",
};

/** Stage legal files and retain them in an existing package allowlist. */
export async function prepareStandalonePackage(pkgDir: string, write: boolean): Promise<PackageManifest> {
	const manifestPath = path.join(pkgDir, "package.json");
	const manifest = (await Bun.file(manifestPath).json()) as PackageManifest;
	const legalFiles = await stageLegalPayloads(pkgDir, manifest.license ?? "MIT", write);
	const files = manifest.files;
	if (Array.isArray(files) && legalFiles.some(file => !files.includes(file))) {
		manifest.files = [...new Set([...files, ...legalFiles])];
		if (write) await Bun.write(manifestPath, `${JSON.stringify(manifest, null, "\t")}\n`);
	}
	// These Linux payloads are spawned directly. Set the archive mode even
	// when the artifact was committed from a filesystem without Unix modes.
	const executable = LINUX_STANDALONE_PAYLOADS[manifest.name ?? ""];
	if (write && process.platform === "linux" && executable) {
		await fs.chmod(path.join(pkgDir, executable), 0o755);
	}
	return manifest;
}

/**
 * Publish directories whose manifests are already publish-ready, packed
 * as-authored (platform leaves first, then the launcher package that pins them
 * via optionalDependencies). Two callers:
 *
 *   - Vendored distributions (termide/, web-ui/, main/) — not Bun
 *     workspace packages; only the legal payloads need staging before
 *     pack+publish. web-ui has no platform leaves and no `prepack` — its
 *     `.next` build is produced by the invoking CI job
 *     (`release_web_ui_packages` in ci.yml) before this path is called.
 *   - Official plugins (`plugins/official/pi-messenger`) — a workspace-shaped
 *     directory that deliberately ships TS source (`index.ts` entry, `bin` →
 *     `install.mjs`, `crew/**`, `skills/**`) for the host loader to transpile.
 *     The workspace `packages` table's `typescript` kind cannot express that
 *     shape: it runs a declaration emit whose output this package cannot
 *     consume (its sources use `allowImportingTsExtensions`, so the emitted
 *     `.d.ts` keep `.ts` specifiers no consumer can resolve) and rewrites
 *     `main`/`exports`/`types` the plugin's `pi.extensions` and `bin` do not
 *     point at. Driven by the `release_plugin_packages` job in ci.yml.
 *
 * Neither caller may own a dedicated workflow file (npm binds a trusted
 * publisher to the workflow FILE that publishes; only root workflows run), so
 * both route through `ci.yml` jobs into this one pack+publish path.
 */
async function publishAsIsNpmDirs(dirs: readonly string[]): Promise<string[]> {
	const targets: PublishTarget[] = [];
	for (const dir of dirs) {
		const pkgDir = path.join(repoRoot, dir);
		const manifest = await prepareStandalonePackage(pkgDir, !isDryRun);
		if (typeof manifest.version !== "string") throw new Error(`Missing version in ${dir}/package.json`);
		targets.push({
			dir: pkgDir,
			name: manifest.name ?? path.basename(dir),
			version: manifest.version,
		});
	}
	return runPublishJobs(
		targets.map(target => publishTargetJob(target, createKeyedMutex())),
		1,
	);
}

/**
 * The `--editor` payload: the built-in editor's npm distribution — the
 * launcher package plus the platform leaves it pins. Leaves first, then the
 * launcher that resolves them.
 */
const EDITOR_NPM_DIRS = ["editor/npm/editor-windows-x64", "editor/npm/editor-linux-x64", "editor/npm/editor"];

/**
 * The executable each editor leaf must carry before it may be published. The
 * binaries are built and committed in `termide/` before the tag (see
 * termide/VENDOR.md's rebuild recipe); the leaves ship them as-authored.
 */
const EDITOR_LEAF_PAYLOADS: Readonly<Record<string, string>> = {
	"editor/npm/editor-windows-x64": "bin/termide-editor.exe",
	"editor/npm/editor-linux-x64": "bin/termide-editor-linux-x64",
};

/**
 * `--editor` entry point.
 *
 * Two guards, deliberately different:
 *  - a **missing directory** means this tree does not carry the payload at
 *    all (an older branch, or a checkout from before the built-in editor took
 *    the name over): print what is missing and publish nothing, so a
 *    `--dry-run` and a partial checkout stay usable;
 *  - a directory that exists but has no **executable** is a half-built
 *    release, not a reserved one: publishing it would ship a leaf with an
 *    empty `bin/`, so that is reported as a failed publish, with the exact
 *    build-and-copy command.
 */
async function publishEditorDirs(): Promise<string[]> {
	const missing: string[] = [];
	const unbuilt: string[] = [];
	for (const dir of EDITOR_NPM_DIRS) {
		if (!(await Bun.file(path.join(repoRoot, dir, "package.json")).exists())) {
			missing.push(dir);
			continue;
		}
		const payload = EDITOR_LEAF_PAYLOADS[dir];
		if (payload && !(await Bun.file(path.join(repoRoot, dir, payload)).exists())) {
			unbuilt.push(`${dir}/${payload}`);
		}
	}
	if (missing.length > 0) {
		console.log(
			`Editor payload absent (${missing.join(", ")}) — nothing to publish. The @linxiraos/editor distribution is the built-in editor's; its leaves carry the committed termide-editor binary.`,
		);
		return [];
	}
	if (unbuilt.length > 0) {
		console.error(
			`EDITOR PAYLOAD NOT BUILT: ${unbuilt.join(", ")}.\n` +
				"Build and commit it before publishing: `cargo build --release --locked -p termide --bin termide-editor` " +
				"in termide/ (the Windows asset adds `--target x86_64-pc-windows-gnu`), then copy the binary into the " +
				"leaf's bin/ — see termide/VENDOR.md's rebuild recipe. Publishing an empty leaf would ship a broken " +
				"@linxiraos/editor.",
		);
		return ["editor/npm (payload binary missing)"];
	}
	return publishAsIsNpmDirs(EDITOR_NPM_DIRS);
}

/**
 * The `--main` payload: the zeta workbench's npm distribution — the launcher
 * package plus the platform leaves it pins, leaves first.
 */
const MAIN_NPM_DIRS = ["main/npm/main-windows-x64", "main/npm/main-linux-x64", "main/npm/main"];

/**
 * The companion products the workbench launcher installs beside itself,
 * pinned in the same `optionalDependencies` block as the platform leaves.
 * `@linxiraos/main` is the binary `zetawork`; these two are `zetacode` and
 * `zetaide`, so one install yields the whole suite and the GUI never has to
 * reach for a separate global install.
 *
 * They are **not published here**: each has its own trusted-publisher
 * workflow (`release_npm` → @linxiraos/zeta, `release_ide_packages` →
 * @linxiraos/ide), and `release_main_packages` is ordered after both in
 * ci.yml (`scripts/check-workbench-bundles.ts` holds that edge). What this
 * leg must guarantee is that the tree it is about to publish actually carries
 * them at the launcher's version — a launcher whose pins point at packages
 * this tree does not carry installs with two silently missing commands,
 * because optionalDependencies never fail an install.
 */
const MAIN_COMPANIONS: ReadonlyArray<{
	dir: string;
	name: string;
	bins: readonly string[];
}> = [
	{
		dir: "packages/coding-agent",
		name: "@linxiraos/zeta",
		bins: ["zetacode", "zeta"],
	},
	{ dir: "termide/npm/ide", name: "@linxiraos/ide", bins: ["zetaide"] },
];

/** Refuse a `--main` publish whose launcher cannot honour its companion pins. */
async function assertMainCompanions(): Promise<{
	version: string;
	dirs: string[];
}> {
	const launcherRel = "main/npm/main/package.json";
	const launcher = (await Bun.file(path.join(repoRoot, launcherRel)).json()) as PackageManifest;
	if (typeof launcher.version !== "string") throw new Error(`Missing version in ${launcherRel}`);
	const problems: string[] = [];
	for (const companion of MAIN_COMPANIONS) {
		const rel = `${companion.dir}/package.json`;
		if (!(await Bun.file(path.join(repoRoot, rel)).exists())) {
			problems.push(`${rel}: missing — the workbench's ${companion.name} companion is not in this tree`);
			continue;
		}
		const manifest = (await Bun.file(path.join(repoRoot, rel)).json()) as PackageManifest;
		if (manifest.version !== launcher.version) {
			problems.push(`${rel}: ${manifest.version} != ${launcher.version} (launcher version)`);
		}
		if (launcher.optionalDependencies?.[companion.name] !== launcher.version) {
			problems.push(
				`${launcherRel}: optionalDependencies ${companion.name} is ${launcher.optionalDependencies?.[companion.name]}, expected ${launcher.version}`,
			);
		}
		for (const bin of companion.bins) {
			if (typeof manifest.bin?.[bin] !== "string") {
				problems.push(`${rel}: bin.${bin} is missing — installs would carry no ${bin} command`);
			}
		}
	}
	if (problems.length > 0) {
		throw new Error(
			`Workbench companion payload is not release-ready:\n  - ${problems.join("\n  - ")}\n` +
				"The workbench installs zetacode and zetaide as same-line companions; publishing a launcher whose pins this tree cannot honour ships two missing commands.",
		);
	}
	return {
		version: launcher.version,
		dirs: [...new Set(MAIN_COMPANIONS.map(companion => companion.dir))],
	};
}

/** `--main` entry point: verify the companion payload, then publish leaves + launcher. */
async function publishMainDirs(): Promise<string[]> {
	const { version, dirs } = await assertMainCompanions();
	console.log(`Workbench companions verified at ${version}: ${dirs.join(", ")}`);
	return publishAsIsNpmDirs(MAIN_NPM_DIRS);
}

async function prepareNativePackage(pkg: PublishPackage): Promise<PackageManifest> {
	const manifest = await prepareNativeCorePackage(path.join(repoRoot, pkg.dir), !isDryRun);
	if (isDryRun) {
		console.log(`DRY RUN native core manifest rewrite (${pkg.dir})`);
		console.log(
			JSON.stringify(
				{
					optionalDependencies: manifest.optionalDependencies,
					files: manifest.files,
				},
				null,
				"\t",
			),
		);
	}
	return manifest;
}

/** Workspace dependency names a published manifest declares. */
function workspaceDependencies(manifest: PackageManifest): string[] {
	const names = new Set<string>();
	for (const field of ["dependencies", "optionalDependencies", "peerDependencies"] as const) {
		const deps = manifest[field];
		if (deps && typeof deps === "object" && !Array.isArray(deps)) {
			for (const name of Object.keys(deps)) names.add(name);
		}
	}
	return [...names];
}

/**
 * Prepare every package serially in declared order — manifest rewrites change
 * what later packages' type emits resolve — then pack and publish
 * concurrently, each package only after the workspace packages it depends on
 * published. Any prepare failure publishes nothing: an unprepared package's
 * dependents would otherwise ship against a missing version. Returns the
 * failed package names/dirs.
 */
async function publishWorkspacePackages(): Promise<string[]> {
	const failed: string[] = [];
	const prepared: {
		target: PublishTarget;
		prepack: boolean;
		manifest: PackageManifest;
	}[] = [];
	for (const pkg of packages) {
		try {
			const manifest = pkg.kind === "native" ? await prepareNativePackage(pkg) : await preparePackage(pkg);
			const name = manifest.name ?? path.basename(pkg.dir);
			const version = manifest.version;
			if (typeof version !== "string") throw new Error(`Missing version in ${pkg.dir}/package.json`);
			if (manifest.private) {
				console.log(`Skipping ${name} (private)`);
				continue;
			}
			prepared.push({
				target: {
					dir: path.join(repoRoot, pkg.dir),
					name,
					version,
					packLock: pkg.packLock,
				},
				prepack: typeof (manifest.scripts as JsonObject | undefined)?.prepack === "string",
				manifest,
			});
		} catch (err) {
			console.error(`FAILED preparing ${pkg.dir}: ${err instanceof Error ? err.message : String(err)}`);
			failed.push(pkg.dir);
		}
	}
	if (failed.length > 0) {
		console.error("Publishing nothing: every package must prepare before any publishes.");
		return failed;
	}
	const publishing = new Set(prepared.map(({ target }) => target.name));
	for (const entry of prepared) {
		entry.target.dependsOn = workspaceDependencies(entry.manifest).filter(name => publishing.has(name));
	}
	// Packages with a prepack build (coding-agent's CLI bundle) dominate wall time; start them first.
	const ordered = prepared.toSorted((a, b) => Number(b.prepack) - Number(a.prepack));
	const packLocks = createKeyedMutex();
	return runPublishJobs(
		ordered.map(({ target }) => publishTargetJob(target, packLocks)),
		PUBLISH_CONCURRENCY,
	);
}

if (import.meta.main) {
	// Require a publishable version for every entry point. Dry runs never publish.
	if (!isDryRun) {
		const manifestDir = publishEditor
			? "editor/npm/editor"
			: publishIde
				? "termide/npm/ide"
				: publishMain
					? "main/npm/main"
					: publishWebUi
						? "web-ui"
						: publishPluginDir
							? publishPluginDir
							: nativeLeafTag
								? "packages/natives"
								: "packages/coding-agent";
		const manifest = (await Bun.file(path.join(repoRoot, manifestDir, "package.json")).json()) as PackageManifest;
		if (typeof manifest.version !== "string") {
			console.error(`No version in ${manifestDir}/package.json. Refusing to publish.`);
			process.exit(1);
		}
		try {
			assertPublishAllowed(manifest.version);
		} catch (err) {
			console.error(err instanceof Error ? err.message : String(err));
			process.exit(1);
		}
	}
	const failed = nativeLeafTag
		? await publishNativeLeafPackage(nativeLeafTag)
		: publishEditor
			? await publishEditorDirs()
			: publishIde
				? await publishAsIsNpmDirs(["termide/npm/ide-windows-x64", "termide/npm/ide-linux-x64", "termide/npm/ide"])
				: publishMain
					? await publishMainDirs()
					: publishWebUi
						? await publishAsIsNpmDirs(["web-ui"])
						: publishPluginDir
							? await publishAsIsNpmDirs([publishPluginDir])
							: await publishWorkspacePackages();
	if (failed.length > 0) {
		console.error(`Failed to publish ${failed.length} package(s): ${failed.join(", ")}`);
		process.exit(1);
	}
}
