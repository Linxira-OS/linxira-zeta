/**
 * Version-line consistency check for the Zetacode runtime line.
 *
 * Zetacode rides ONE version line across its own surfaces: the 14 @linxiraos/*
 * runtime packages (13 workspace packages + the `pi-messenger` official plugin,
 * which follows the line even though it lives outside packages/), the root
 * workspaces.catalog keys, the Rust workspace version, the pi-natives
 * build-version mechanism, and the README version badge. Any drift is a
 * release-blocking bug (the 1.0.6/1.0.7 era shipped natives at 1.0.2/1.0.4 and
 * broke `zeta update` with ETARGET).
 *
 * It deliberately does NOT check desktop/ (frozen), terminal/ (independent
 * Zeta Terminal line) or the zetaide npm distributions (independent zetaide
 * line). Those have their own gates:
 *   - desktop: out of every release line; check-package-linkage keeps its
 *     internal linkage row consistent;
 *   - zetaide: scripts/check-component-versions.ts --line zetaide;
 *   - Terminal: scripts/check-component-versions.ts --line terminal.
 *
 * Usage:
 *   bun scripts/check-version-consistency.ts
 *
 * Exits non-zero listing every drifted surface. Package/catalog lists come from
 * scripts/release-lines.ts so this gate, set-version.ts and release-v2.ts
 * cannot drift apart.
 *
 */

import { Glob } from "bun";
import * as fs from "node:fs";
import * as path from "node:path";
import { workspaceMemberManifests } from "./cargo-workspace-lock";
import { distributionPins, NPM_DISTRIBUTIONS, NPM_MANIFEST_GLOB } from "./npm-distributions";
import { RUNTIME_CATALOG_KEYS, RUNTIME_PACKAGE_DIRS } from "./release-lines";

const root = path.resolve(import.meta.dir, "..");

/**
 * Root workspace members whose version rides the single Zeta line, so
 * `Cargo.lock` must pin them the same way `Cargo.toml` does. Enumerated from
 * the workspace manifest and each member's own `version.workspace = true`
 * flag — a hand-maintained subset missed six members after a version bump.
 * Vendored crates (`crates/vendor/**`) are left alone: they keep their own
 * upstream version, and `brush-core` rides 0.5.0 while we ride 1.1.x.
 */
function rustWorkspaceMembers(): string[] {
	const workspaceManifest = fs.readFileSync(path.join(root, "Cargo.toml"), "utf8");
	return workspaceMemberManifests(workspaceManifest, "").filter(manifest => {
		const manifestPath = path.join(root, manifest);
		return (
			fs.existsSync(manifestPath) &&
			/^\s*version\.workspace\s*=\s*true$/m.test(fs.readFileSync(manifestPath, "utf8"))
		);
	});
}

// The runtime lockstep group is defined once in scripts/release-lines.ts.
// `set-version.ts`, `release-v2.ts` and this gate all read the same list.
const ALL_PACKAGES = RUNTIME_PACKAGE_DIRS;

// Root catalog keys for the same runtime group.
const CATALOG_KEYS: ReadonlyArray<string> = RUNTIME_CATALOG_KEYS.map(entry => entry.key);

const problems: string[] = [];

function readVersion(file: string): string {
	try {
		const pkg = JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
		return pkg.version as string;
	} catch {
		problems.push(`${file}: unreadable`);
		return "";
	}
}

function main(): void {
	const versions = new Map<string, string>();
	for (const pkg of ALL_PACKAGES) {
		versions.set(pkg, readVersion(`${pkg}/package.json`));
	}

	const distinct = new Set(versions.values()).size;
	if (distinct !== 1) {
		const baseline = versions.get(ALL_PACKAGES[0]) ?? "";
		for (const [pkg, v] of versions) {
			if (v !== baseline) problems.push(`${pkg}: ${v} != ${baseline}`);
		}
	}

	const expected = versions.get(ALL_PACKAGES[0]) ?? "";

	// Root workspaces.catalog — exactly the 14 @linxiraos/* keys, all at the line version.
	const rootPkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
	const catalog = rootPkg.workspaces?.catalog ?? {};
	const catalogKeys = Object.keys(catalog).filter(k => k.startsWith("@linxiraos/"));
	if (catalogKeys.length !== CATALOG_KEYS.length) {
		problems.push(
			`workspaces.catalog: ${catalogKeys.length} @linxiraos/* keys, expected ${CATALOG_KEYS.length}: ${catalogKeys.join(", ")}`,
		);
	}
	for (const key of CATALOG_KEYS) {
		if (catalog[key] !== expected) problems.push(`workspaces.catalog ${key}: ${catalog[key]} != ${expected}`);
	}

	// Rust workspace version.
	const cargoToml = fs.readFileSync(path.join(root, "Cargo.toml"), "utf8");
	const cargoVersion = cargoToml.match(/^\s*version = "([^"]+)"/m)?.[1];
	if (cargoVersion !== expected) problems.push(`Cargo.toml workspace: ${cargoVersion} != ${expected}`);

	// Bazel-face crate versions: the hand-written crates/*/BUILD.bazel targets
	// carry a `version` attr printed in bazel logs/cache keys; a stale one is
	// the ghost-version bug (pi_natives v17.1.5 next to a 1.1.x release).
	const cratesDir = path.join(root, "crates");
	if (fs.existsSync(cratesDir)) {
		for (const dir of fs.readdirSync(cratesDir)) {
			const buildFile = path.join(cratesDir, dir, "BUILD.bazel");
			if (!fs.existsSync(buildFile)) continue;
			const content = fs.readFileSync(buildFile, "utf8");
			for (const m of content.matchAll(/^ {4}version = "([^"]+)"/gm)) {
				if (m[1] !== expected) problems.push(`crates/${dir}/BUILD.bazel: ${m[1]} != ${expected}`);
			}
		}
	}

	// pi-natives build-version mechanism (v18.3.3 upstream): the per-release
	// __piNativesVX_Y_Z sentinel name is gone — the addon now exposes a single
	// `__piNativesBuildVersion()` whose VALUE is stamped into the .node after
	// linking (scripts/stamp-native-version.ts) and compared against
	// package.json#version by the loader. The check therefore pins the
	// mechanism symbols, not a version-derived name.
	const mechanism: Array<[string, string]> = [
		["crates/natives/src/lib.rs", "pub fn pi_natives_build_version()"],
		["packages/natives/native/index.js", "__piNativesBuildVersion"],
		["packages/natives/native/index.d.ts", "__piNativesBuildVersion"],
	];
	for (const [file, needle] of mechanism) {
		const content = fs.readFileSync(path.join(root, file), "utf8");
		if (!content.includes(needle)) problems.push(`${file}: missing ${needle} (natives build-version mechanism)`);
	}

	// Cargo.lock workspace members. A merge that takes the lock wholesale brings
	// upstream's version line with it, and `cargo metadata --locked` then refuses
	// to run — which takes `cargo deny --locked --offline` down before it reaches
	// the license check. Nothing above catches it: this file verifies manifests,
	// catalog keys, Cargo.toml and the README badge, and never read the lock.
	// Members come from the manifests, not a `pi-*` pattern, so vendored crates
	// riding their own line (brush-core) are left alone.
	const lockPath = path.join(root, "Cargo.lock");
	if (fs.existsSync(lockPath)) {
		const lock = fs.readFileSync(lockPath, "utf8");
		const lockLines = lock.split(/\r?\n/);
		for (const manifest of rustWorkspaceMembers()) {
			const manifestPath = path.join(root, manifest);
			if (!fs.existsSync(manifestPath)) continue;
			const name = /^name\s*=\s*"([^"]+)"/m.exec(fs.readFileSync(manifestPath, "utf8"))?.[1];
			if (!name) continue;
			for (let i = 0; i < lockLines.length; i++) {
				if (lockLines[i] !== `name = "${name}"`) continue;
				const pinned = /^version = "([^"]+)"$/.exec(lockLines[i + 1] ?? "")?.[1];
				if (pinned && pinned !== expected) {
					problems.push(`Cargo.lock: ${name} pinned at ${pinned}, expected ${expected}`);
				}
				break;
			}
		}
	}

	// desktop/ is frozen: it is deliberately not compared to the Zetacode
	// version any more. Its private manifest and package-linkage row stay at
	// their last value; `check-package-linkage.ts` keeps those two internally
	// consistent without making the frozen tree part of a release line.
	//
	// zetaide's vendored npm distributions (editor/ + termide/) and the
	// Terminal Electron manifests ride their own lines. Their version gates are
	// `scripts/check-component-versions.ts`; this checker only keeps the
	// registry complete so a new @linxiraos pin cannot escape a component gate.
	const registeredPins: Record<string, ReadonlySet<string>> = {};
	for (const dist of NPM_DISTRIBUTIONS) {
		const parentRel = `${dist.dir}/package.json`;
		registeredPins[parentRel] = new Set(distributionPins(dist).map(pin => pin.name));
	}

	// Discovery half: every @linxiraos/* optionalDependency inside the vendored
	// npm tree must belong to a registered distribution, so a new launcher (or
	// a new leaf) cannot silently escape the bump and this check.
	// `Glob#ignore` does not prune nested `node_modules` here, and a sibling
	// worktree checked out under a dot dir (`.worktrees/`) or under `temp/`
	// (this repo's worktree home per AGENTS.md) would otherwise be scanned too —
	// filter all four out explicitly, or a local run reports the copies in
	// `temp/<topic>/main/npm/...` or `retired/zetawork/npm/...` as unregistered
	// distributions.
	const npmManifests = [...new Glob(NPM_MANIFEST_GLOB).scanSync({ cwd: root })]
		.map(rel => rel.replaceAll("\\", "/"))
		.filter(
			rel =>
				!rel
					.split("/")
					.some(
						segment =>
							segment.startsWith(".") ||
							segment === "node_modules" ||
							segment === "temp" ||
							segment === "retired",
					),
		);

	for (const manifestRel of npmManifests) {
		let manifest: { optionalDependencies?: Record<string, string> };
		try {
			manifest = JSON.parse(fs.readFileSync(path.join(root, manifestRel), "utf8"));
		} catch {
			problems.push(`${manifestRel}: unreadable`);
			continue;
		}
		const pins = Object.keys(manifest.optionalDependencies ?? {}).filter(key => key.startsWith("@linxiraos/"));
		if (pins.length === 0) continue;
		const registered = registeredPins[manifestRel];
		if (!registered) {
			problems.push(
				`${manifestRel}: unregistered @linxiraos/* optionalDependencies (${pins.join(", ")}) — add the distribution to scripts/npm-distributions.ts`,
			);
			continue;
		}
		for (const pin of pins) {
			if (!registered.has(pin)) {
				problems.push(`${manifestRel}: unregistered pin ${pin} — add it to scripts/npm-distributions.ts`);
			}
		}
	}

	// README badge: the product front door carries the release version
	// (img.shields.io `badge/zeta-<version>`); a merge that resets it to an
	// upstream number or forgets the bump must fail here, not in the log only.
	const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
	const badge = readme.match(/badge\/zeta-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)-/);
	if (!badge) {
		problems.push("README.md: no zeta version badge (badge/zeta-<version> shield) found");
	} else if (badge[1] !== expected) {
		problems.push(`README.md badge: ${badge[1]} != ${expected}`);
	}

	// upstream OMP version sections ([15.x]–[18.x]) — and has an
	// [Unreleased] header (the release preflight enforces non-empty bodies).
	for (const pkg of ALL_PACKAGES) {
		const changelog = fs.readFileSync(path.join(root, `${pkg}/CHANGELOG.md`), "utf8");
		const upstream = changelog.match(/^## \[1[5-8]\./m);
		if (upstream) problems.push(`${pkg}/CHANGELOG.md: upstream OMP section ${upstream[0].trim()}`);
		if (!changelog.includes("## [Unreleased]")) {
			problems.push(`${pkg}/CHANGELOG.md: missing [Unreleased] header`);
		}
	}

	if (problems.length > 0) {
		console.error(`Version line drift (expected ${expected}):`);
		for (const p of problems) console.error(`  - ${p}`);
		process.exit(1);
	}
	console.log(
		`Zetacode version line consistent at ${expected}: ${ALL_PACKAGES.length} packages + ${CATALOG_KEYS.length} catalog keys + Cargo + natives stamp + README badge + crates/*/BUILD.bazel + Cargo.lock members (verified); desktop frozen, zetaide/Terminal checked by their own gates`,
	);
}

main();
