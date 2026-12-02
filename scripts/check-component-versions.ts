#!/usr/bin/env bun

/**
 * Per-line version gate for the independent component releases.
 *
 * `zetaide` is not just a manifest bump: the npm launcher and its platform
 * leaves must all agree, the launcher's exact pins must move with them, and the
 * committed payload binaries must actually report the same product version.
 * The committed leaves were once stale by several releases (1.5.12 stamps and
 * 1.5.11 `--version` output next to 1.5.20 manifests); publishing that at a new
 * tag would ship a launcher whose binary announces the previous release.
 *
 * `terminal` has no payload binaries, but its package and lock root both name
 * the release zip, so both must equal the line version.
 *
 * The strict payload check is what `.github/workflows/zetaide-release.yml`
 * runs before it dispatches the npm publishes. `--manifests-only` exists for
 * local line inspection and for the pre-rebuild step; it is never a release
 * gate.
 *
 * Usage:
 *   bun scripts/check-component-versions.ts --line zetaide [--version X.Y.Z]
 *   bun scripts/check-component-versions.ts --line terminal [--version X.Y.Z]
 *   bun scripts/check-component-versions.ts --line zetaide --manifests-only
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { distributionPins, NPM_DISTRIBUTIONS } from "./npm-distributions";
import { type ReleaseLineId, RELEASE_LINES } from "./release-lines";

const DEFAULT_ROOT = path.join(import.meta.dir, "..");

export interface ComponentVersionProblem {
	code: string;
	message: string;
}

export interface ComponentVersionReport {
	line: ReleaseLineId;
	version: string;
	ok: boolean;
	problems: ComponentVersionProblem[];
}

export interface ComponentVersionOptions {
	root?: string;
	/** Expected version; defaults to the line's version-source manifest. */
	version?: string;
	/** Skip payload/stamp/build-source checks (local inspection only). */
	manifestsOnly?: boolean;
}

function readJson(root: string, rel: string): unknown {
	return JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
}

/**
 * Product version embedded by `termide/build.rs` as
 * `ZETA_DISPLAY_VERSION="<product> (termide <upstream>)"`. The binary keeps
 * the literal, so a byte-preserving scan reads it without executing a foreign
 * platform artifact (the Windows leaves are cross-built).
 */
function embeddedProductVersions(binary: Uint8Array): Set<string> {
	const text = new TextDecoder("latin1").decode(binary);
	const versions = new Set<string>();
	for (const match of text.matchAll(/(\d+\.\d+\.\d+) \(termide \d+\.\d+\.\d+\)/g)) versions.add(match[1]);
	return versions;
}

function sha256(bytes: Uint8Array): string {
	return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
}

export function checkComponentVersions(
	lineId: ReleaseLineId,
	options: ComponentVersionOptions = {},
): ComponentVersionReport {
	const root = options.root ?? DEFAULT_ROOT;
	const line = RELEASE_LINES[lineId];
	const problems: ComponentVersionProblem[] = [];
	if (lineId === "zetacode") {
		return {
			line: lineId,
			version: options.version ?? "",
			ok: false,
			problems: [
				{
					code: "line-unsupported",
					message: "zetacode uses scripts/check-version-consistency.ts; this gate covers zetaide and terminal",
				},
			],
		};
	}

	let expected = options.version;
	if (!expected) {
		try {
			const source: unknown = readJson(root, line.versionSource);
			if (
				typeof source === "object" &&
				source !== null &&
				"version" in source &&
				typeof source.version === "string"
			) {
				expected = source.version;
			}
		} catch {
			problems.push({ code: "manifest-unreadable", message: `${line.versionSource}: unreadable` });
		}
	}
	if (!expected) {
		problems.push({ code: "version-missing", message: `${line.versionSource}: no version` });
	}

	for (const rel of line.manifests) {
		try {
			const manifest = readJson(root, rel) as { version?: string };
			if (manifest.version !== expected) {
				problems.push({
					code: "manifest-version",
					message: `${rel}: ${manifest.version ?? "(none)"} != ${expected}`,
				});
			}
		} catch {
			problems.push({ code: "manifest-unreadable", message: `${rel}: unreadable` });
		}
	}

	for (const rel of line.lockManifests ?? []) {
		try {
			const manifest = readJson(root, rel) as {
				version?: string;
				packages?: Record<string, { version?: string }>;
			};
			if (manifest.version !== expected) {
				problems.push({
					code: "lock-version",
					message: `${rel}: ${manifest.version ?? "(none)"} != ${expected}`,
				});
			}
			const rootPackage = manifest.packages?.[""];
			if (rootPackage && rootPackage.version !== expected) {
				problems.push({
					code: "lock-root-version",
					message: `${rel} packages[""]: ${rootPackage.version ?? "(none)"} != ${expected}`,
				});
			}
		} catch {
			problems.push({ code: "lock-unreadable", message: `${rel}: unreadable` });
		}
	}

	if (line.npmDistributionLine) {
		for (const dist of NPM_DISTRIBUTIONS) {
			if (dist.line !== line.npmDistributionLine || dist.paused) continue;
			const parentRel = `${dist.dir}/package.json`;
			let parent: { optionalDependencies?: Record<string, string> };
			try {
				parent = readJson(root, parentRel) as { optionalDependencies?: Record<string, string> };
			} catch {
				problems.push({ code: "manifest-unreadable", message: `${parentRel}: unreadable` });
				continue;
			}
			for (const pin of distributionPins(dist)) {
				if (parent.optionalDependencies?.[pin.name] !== expected) {
					problems.push({
						code: "pin-version",
						message: `${parentRel} optionalDependencies ${pin.name}: ${
							parent.optionalDependencies?.[pin.name] ?? "(missing)"
						} != ${expected}`,
					});
				}
			}
		}
	}

	if (options.manifestsOnly) {
		return { line: lineId, version: expected, ok: problems.length === 0, problems };
	}

	for (const payload of line.payloads ?? []) {
		const binaryPath = path.join(root, payload.binary);
		if (!fs.existsSync(binaryPath)) {
			problems.push({ code: "payload-missing", message: `${payload.binary}: missing` });
			continue;
		}
		const bytes = new Uint8Array(fs.readFileSync(binaryPath));
		const versions = embeddedProductVersions(bytes);
		if (versions.size === 0) {
			problems.push({
				code: "payload-version-unreadable",
				message: `${payload.binary}: no "<version> (termide <version>)" string found`,
			});
		}
		for (const version of versions) {
			if (version !== expected) {
				problems.push({
					code: "payload-version",
					message: `${payload.binary}: payload reports ${version}, manifests say ${expected}`,
				});
			}
		}
		if (!payload.stamp) continue;
		const stampPath = path.join(root, payload.stamp);
		if (!fs.existsSync(stampPath)) {
			problems.push({ code: "payload-stamp-missing", message: `${payload.stamp}: missing` });
			continue;
		}
		let stamp: { version?: string; sha256?: string };
		try {
			stamp = readJson(root, payload.stamp) as { version?: string; sha256?: string };
		} catch {
			problems.push({ code: "payload-stamp-unreadable", message: `${payload.stamp}: unreadable` });
			continue;
		}
		if (stamp.version !== expected) {
			problems.push({
				code: "payload-stamp-version",
				message: `${payload.stamp}: ${stamp.version ?? "(none)"} != ${expected}`,
			});
		}
		const digest = sha256(bytes);
		if (stamp.sha256 !== digest) {
			problems.push({
				code: "payload-stamp-sha256",
				message: `${payload.stamp}: sha256 ${stamp.sha256 ?? "(none)"} != binary ${digest}`,
			});
		}
	}

	// The committed payloads must be rebuilt from the zetaide manifest, not
	// from the Zetacode package version. Without this source link a rebuilt
	// 1.5.21 leaf would still announce the runtime's version.
	if (lineId === "zetaide") {
		const buildScript = path.join(root, "termide/build.rs");
		if (!fs.existsSync(buildScript)) {
			problems.push({ code: "version-source-missing", message: "termide/build.rs: missing" });
		} else {
			const source = fs.readFileSync(buildScript, "utf8");
			if (!source.includes("termide/npm/ide/package.json")) {
				problems.push({
					code: "version-source",
					message: "termide/build.rs: ZETA_DISPLAY_VERSION does not read termide/npm/ide/package.json",
				});
			}
			if (!source.includes("termide/npm/ide/package.json") || !source.includes("rerun-if-changed")) {
				problems.push({
					code: "version-source-rerun",
					message: "termide/build.rs: missing rerun-if-changed for the zetaide manifest",
				});
			}
		}
	}

	return { line: lineId, version: expected, ok: problems.length === 0, problems };
}

function argValue(args: readonly string[], flag: string): string | null {
	const withEquals = args.find(arg => arg.startsWith(`${flag}=`));
	if (withEquals) return withEquals.slice(flag.length + 1);
	const index = args.indexOf(flag);
	return index === -1 ? null : (args[index + 1] ?? null);
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const lineId = argValue(args, "--line") as ReleaseLineId | null;
	if (!lineId || !(lineId in RELEASE_LINES)) {
		console.error(
			"usage: bun scripts/check-component-versions.ts --line <zetaide|terminal> [--version X.Y.Z] [--manifests-only]",
		);
		process.exit(2);
	}
	const report = checkComponentVersions(lineId, {
		version: argValue(args, "--version") ?? undefined,
		manifestsOnly: args.includes("--manifests-only"),
	});
	if (!report.ok) {
		console.error(`${RELEASE_LINES[lineId].displayName} component version check FAILED:`);
		for (const problem of report.problems) console.error(`  - [${problem.code}] ${problem.message}`);
		process.exit(1);
	}
	console.log(
		`${RELEASE_LINES[lineId].displayName} ${report.version} component versions OK` +
			(args.includes("--manifests-only") ? " (manifests only; payload gate not run)" : " (manifests + payload)"),
	);
}
