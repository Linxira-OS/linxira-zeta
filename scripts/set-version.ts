#!/usr/bin/env bun

/**
 * Version bump for one product release line.
 *
 *   zetacode (default)  runtime packages, Cargo workspace, catalog, README
 *   zetaide             @linxiraos/ide* + @linxiraos/editor* (launcher, leaves, pins)
 *   terminal            terminal/package.json + terminal/package-lock.json
 *
 * The lines are independent: a zetaide or Terminal bump never touches the
 * Zetacode runtime, and a Zetacode bump never touches zetaide/Terminal npm or
 * Electron manifests. `desktop/` is frozen and is not part of any line.
 *
 * It deliberately does NOT touch CHANGELOGs, commit, tag, or push — that is
 * `scripts/release-v2.ts` (Zetacode) or `scripts/release-component.ts`
 * (zetaide/Terminal). Use this when you need the version line moved (e.g. a
 * local test build or the payload rebuild flow) without running a release.
 *
 * Usage:
 *   bun scripts/set-version.ts <version> [--line zetacode|zetaide|terminal] [--dry-run]
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { distributionPins, NPM_DISTRIBUTIONS } from "./npm-distributions";
import { RUNTIME_CATALOG_KEYS, RUNTIME_PACKAGE_DIRS, type ReleaseLineId, RELEASE_LINES } from "./release-lines";

const DEFAULT_ROOT = path.join(import.meta.dir, "..");
const SEMVER =
	/^\d+\.\d+\.\d+(-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?$/;

export interface ApplyVersionOptions {
	dryRun?: boolean;
	/** Repository root; tests point this at a fixture tree. */
	root?: string;
}

export interface ApplyVersionResult {
	version: string;
	line: ReleaseLineId;
	changed: string[];
	unchanged: string[];
}

function fail(msg: string): never {
	console.error(`error: ${msg}`);
	process.exit(1);
}

function readJson(root: string, rel: string): unknown {
	return JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
}

function writeJson(root: string, rel: string, data: unknown, dryRun: boolean): void {
	if (dryRun) return;
	// Preserve the file's existing indentation and line endings: the
	// manifests are tab-indented (npm distributions) or four-space indented
	// (Terminal) with CRLF on Windows checkouts, and a blanket rewrite shows
	// up as a whole-file diff in every release commit.
	const abs = path.join(root, rel);
	const original = fs.readFileSync(abs, "utf8");
	const crlf = original.includes("\r\n");
	const indent = /^\{\r?\n([ \t]+)"/.exec(original)?.[1] ?? "\t";
	const text = JSON.stringify(data, null, indent);
	fs.writeFileSync(abs, crlf ? `${text.replace(/\n/g, "\r\n")}\r\n` : `${text}\n`);
}

function replaceInFile(root: string, rel: string, pattern: RegExp, replacement: string, dryRun: boolean): boolean {
	const file = path.join(root, rel);
	const text = fs.readFileSync(file, "utf8");
	const next = text.replace(pattern, replacement);
	if (next !== text && !dryRun) {
		fs.writeFileSync(file, next);
	}
	return next !== text;
}

function assertVersion(version: string, line: ReleaseLineId): void {
	if (!SEMVER.test(version)) {
		fail(`Invalid version "${version}". Expected semver like 1.5.21 or 1.5.21-rc.1.`);
	}
	// Component releases are stable-only for the first cutover. A prerelease
	// would need an explicit npm dist-tag policy (`next`, never `latest`).
	if (line !== "zetacode" && version.includes("-")) {
		fail(
			`${RELEASE_LINES[line].displayName} releases are stable-only right now; ` +
				`"${version}" needs an explicit owner policy and npm dist-tag handling.`,
		);
	}
}

/**
 * Apply one line's version bump. Exported so `scripts/release-component.ts`
 * and focused tests use the exact same writer as the CLI.
 */
export function applyVersion(
	lineId: ReleaseLineId,
	versionArg: string,
	options: ApplyVersionOptions = {},
): ApplyVersionResult {
	const root = options.root ?? DEFAULT_ROOT;
	const dryRun = options.dryRun ?? false;
	const line = RELEASE_LINES[lineId];
	if (!line) fail(`unknown release line "${lineId}" (expected zetacode|zetaide|terminal)`);

	const version = versionArg.replace(/^v/, "");
	assertVersion(version, lineId);

	const changed: string[] = [];
	const unchanged: string[] = [];

	// Fail before writing anything when a registry and the tree disagree: a
	// renamed or removed leaf would otherwise half-apply the bump.
	if (lineId === "zetaide") {
		for (const dist of NPM_DISTRIBUTIONS) {
			if (dist.line !== line.npmDistributionLine || dist.paused) continue;
			const parentRel = `${dist.dir}/package.json`;
			const parent = readJson(root, parentRel) as { optionalDependencies?: Record<string, string> };
			for (const pin of distributionPins(dist)) {
				if (!parent.optionalDependencies?.[pin.name]) {
					fail(`${parentRel}: ${pin.name} is not pinned in optionalDependencies`);
				}
				if (!fs.existsSync(path.join(root, `${pin.dir}/package.json`))) {
					fail(`${pin.dir}/package.json: missing (registered as a pin of ${dist.dir})`);
				}
			}
		}
	}

	// Bump one manifest's version, plus any leaf pins it carries. Pins are
	// rewritten even when the version already matches: a stale pin next to a
	// correct version is exactly the drift the component gate catches.
	const bumpManifest = (rel: string, pins: readonly string[] = []): void => {
		const manifest = readJson(root, rel) as { version?: string; optionalDependencies?: Record<string, string> };
		let touched = manifest.version !== version;
		manifest.version = version;
		for (const pin of pins) {
			if (!manifest.optionalDependencies?.[pin]) {
				fail(`${rel}: ${pin} is not pinned in optionalDependencies`);
			}
			if (manifest.optionalDependencies[pin] !== version) {
				manifest.optionalDependencies[pin] = version;
				touched = true;
			}
		}
		if (!touched) {
			unchanged.push(rel);
			return;
		}
		writeJson(root, rel, manifest, dryRun);
		changed.push(rel);
	};

	if (lineId === "zetacode") {
		// 1. Runtime package versions.
		for (const pkg of RUNTIME_PACKAGE_DIRS) {
			const rel = `${pkg}/package.json`;
			const manifest = readJson(root, rel) as { version?: string };
			if (manifest.version === version) {
				unchanged.push(rel);
				continue;
			}
			manifest.version = version;
			writeJson(root, rel, manifest, dryRun);
			changed.push(rel);
		}

		// 2. Cargo workspace version.
		const cargoRel = "Cargo.toml";
		if (replaceInFile(root, cargoRel, /^version = "[^"]+"/m, `version = "${version}"`, dryRun)) {
			changed.push(cargoRel);
		} else {
			unchanged.push(cargoRel);
		}

		// 2b. Cargo.lock workspace members. Cargo does not rewrite local
		// member versions from Cargo.toml alone, and the release consistency
		// gate reads the lock.
		const cargoLockRel = "Cargo.lock";
		if (fs.existsSync(path.join(root, cargoLockRel))) {
			const lock = fs.readFileSync(path.join(root, cargoLockRel), "utf8");
			const nextLock = lock.replace(/(name = "omp-[^"]+"\r?\nversion = ")[^"]+(")/g, `$1${version}$2`);
			if (nextLock !== lock) {
				if (!dryRun) fs.writeFileSync(path.join(root, cargoLockRel), nextLock);
				changed.push(cargoLockRel);
			} else {
				unchanged.push(cargoLockRel);
			}
		}

		// 3. Root catalog @linxiraos keys.
		const rootPkgRel = "package.json";
		const rootPkg = readJson(root, rootPkgRel) as {
			workspaces?: { catalog?: Record<string, string> };
		};
		const catalog = rootPkg.workspaces?.catalog;
		if (!catalog) fail("Root package.json has no workspaces.catalog");
		let catalogTouched = false;
		for (const { key } of RUNTIME_CATALOG_KEYS) {
			if (!(key in catalog)) {
				console.warn(`  (warn) catalog key ${key} missing — skipped`);
				continue;
			}
			if (catalog[key] !== version) {
				catalog[key] = version;
				catalogTouched = true;
				changed.push(`workspaces.catalog.${key}`);
			} else {
				unchanged.push(`workspaces.catalog.${key}`);
			}
		}
		if (catalogTouched) writeJson(root, rootPkgRel, rootPkg, dryRun);

		// 4. Bazel-face crate versions.
		const cratesDir = path.join(root, "crates");
		if (fs.existsSync(cratesDir)) {
			for (const dir of fs.readdirSync(cratesDir)) {
				const file = path.join(cratesDir, dir, "BUILD.bazel");
				if (!fs.existsSync(file)) continue;
				const text = fs.readFileSync(file, "utf8");
				const next = text.replace(/^([ \t]+version = ")[^"]+(")/gm, `$1${version}$2`);
				if (next !== text) {
					if (!dryRun) fs.writeFileSync(file, next);
					changed.push(`crates/${dir}/BUILD.bazel`);
				} else {
					unchanged.push(`crates/${dir}/BUILD.bazel`);
				}
			}
		}

		// 5. README version badge.
		const readmeRel = "README.md";
		if (
			replaceInFile(
				root,
				readmeRel,
				/badge\/zeta-\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?-/,
				`badge/zeta-${version}-`,
				dryRun,
			)
		) {
			changed.push(readmeRel);
		} else {
			unchanged.push(readmeRel);
		}
	} else if (lineId === "zetaide") {
		for (const dist of NPM_DISTRIBUTIONS) {
			if (dist.line !== line.npmDistributionLine || dist.paused) continue;
			bumpManifest(
				`${dist.dir}/package.json`,
				distributionPins(dist).map(pin => pin.name),
			);
			for (const leaf of dist.leaves) bumpManifest(`${leaf.dir}/package.json`);
		}
	} else {
		// Terminal is an independent Electron/npm toolchain, not a root
		// workspace. Its package version names the release zip and app.
		const manifests = [...line.manifests, ...(line.lockManifests ?? [])];
		for (const rel of manifests) {
			const manifest = readJson(root, rel) as {
				version?: string;
				packages?: Record<string, { version?: string }>;
			};
			let touched = false;
			if (manifest.version !== version) {
				manifest.version = version;
				touched = true;
			}
			const rootManifest = manifest.packages?.[""];
			if (rootManifest && rootManifest.version !== version) {
				rootManifest.version = version;
				touched = true;
			}
			if (touched) {
				writeJson(root, rel, manifest, dryRun);
				changed.push(rel);
			} else {
				unchanged.push(rel);
			}
		}
	}

	return { version, line: lineId, changed, unchanged };
}

async function main(): Promise<void> {
	const args = process.argv.slice(2);
	const versionArg = args.find(
		arg => !arg.startsWith("--") && arg !== "zetacode" && arg !== "zetaide" && arg !== "terminal",
	);
	if (!versionArg) {
		console.error("Usage: bun scripts/set-version.ts <version> [--line zetacode|zetaide|terminal] [--dry-run]");
		process.exit(1);
	}
	const lineIndex = args.indexOf("--line");
	const lineValue =
		args.find(arg => arg.startsWith("--line="))?.split("=", 2)[1] ?? (lineIndex === -1 ? null : args[lineIndex + 1]);
	const lineId = (lineValue ?? "zetacode") as ReleaseLineId;
	if (!(lineId in RELEASE_LINES)) {
		console.error(`error: unknown release line "${lineValue}" (expected zetacode|zetaide|terminal)`);
		process.exit(1);
	}
	const dryRun = args.includes("--dry-run");
	const result = applyVersion(lineId, versionArg, { dryRun });

	console.log(
		`${dryRun ? "[dry-run] " : ""}Version ${result.version} applied to ${RELEASE_LINES[lineId].displayName}:`,
	);
	console.log(`  changed (${result.changed.length}):`);
	for (const rel of result.changed) console.log(`    ${rel}`);
	console.log(`  already at ${result.version} (${result.unchanged.length}):`);
	for (const rel of result.unchanged.slice(0, 10)) console.log(`    ${rel}`);
	if (result.unchanged.length > 10) console.log(`    … and ${result.unchanged.length - 10} more`);
	console.log();
	if (dryRun) {
		console.log("Dry run — nothing written.");
	} else if (lineId === "zetacode") {
		console.log("Next: regenerate the lockfile (bun install), then run the full release:");
		console.log("  bun scripts/release-v2.ts <version>");
	} else {
		console.log("Next: rebuild/commit the payload where the line has one, then run the component release:");
		console.log(`  bun scripts/check-component-versions.ts --line ${lineId}`);
		console.log(`  bun scripts/release-component.ts ${lineId} <version>`);
	}
}

if (import.meta.main) await main();
