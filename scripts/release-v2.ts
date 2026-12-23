#!/usr/bin/env bun
import { $, Glob } from "bun";
import { compareVersions } from "../packages/utils/src/version.ts";
import { runChangelogFixer } from "./fix-changelogs";
/**
 * Release script v2 for Zeta — explicit-manifest bump, single fixed-subject
 * commit, atomic tag push.
 *
 * Usage:
 *   bun scripts/release-v2.ts <version>              Full release (preflight, bump, changelog, check, commit, tag, push)
 *   bun scripts/release-v2.ts <version> --watch      Release, then watch CI
 *   bun scripts/release-v2.ts watch                  Watch CI for current commit
 *
 * Example: bun scripts/release-v2.ts 1.0.8
 *
 * v2 (runtime lockstep line): every published @linxiraos/* *runtime* package
 * rides the release version (see ALL_PACKAGES below — core packages plus the
 * native leaves natives/omptype/wire all become `X.Y.Z`). The root catalog
 * (CATALOG_KEYS) and the Cargo.toml workspace version follow in lock-step
 * (the natives line rides a stable build-version stamp, never a per-release
 * name), so npm installs never mix version lines (the 1.0.6/1.0.7 releases
 * shipped natives@1.0.2/1.0.4 while zeta rode 1.0.6/1.0.7, and `zeta update`
 * failed with ETARGET because it pinned every package to the release
 * version). zetaide (`@linxiraos/ide*`, `@linxiraos/editor*`) and Zeta
 * Terminal ride their own lines; desktop/ is frozen. The commit subject is
 * fixed (`chore: bump version to X.Y.Z`) so CI's release-run concurrency group
 * and selectLatestZetaTag both match.
 */
import { generateNixBunDeps, normalizeLockfileVersion } from "./gen-nix-bun";
import { extractSectionBody, finalizeChangelogsForRelease } from "./release-changelog";
import { selectLatestZetaTag, validateExplicitVersion, watchCI } from "./release";
import { assertTagAllowed, INTERNAL_BUILD_MARKER, internalBuildTagMessage } from "./release-policy";
import { checkReleaseScope, formatProblems, isVerifiedCiConclusion } from "./release-scope";
import type { PublishPolicyDecision } from "./release-policy";
import { assertVersionSelectable, RUNTIME_CATALOG_KEYS, RUNTIME_PACKAGE_DIRS } from "./release-lines";

// The runtime lockstep group is defined once in scripts/release-lines.ts.
// `set-version.ts` and `check-version-consistency.ts` read the same list.
// zetaide (editor/ide npm + binaries) and Terminal ride their own lines and
// are deliberately absent here; desktop/ is frozen and absent too.
const ALL_PACKAGES = RUNTIME_PACKAGE_DIRS;

// Root catalog key → package dir mapping. Exactly these keys may carry a
// `@linxiraos/*` workspace dependency; any other count is a drift error.
const CATALOG_KEYS = RUNTIME_CATALOG_KEYS;

function git(args: readonly string[]) {
	return $`git -c core.fsmonitor=false -c core.untrackedCache=false -c fetch.pruneTags=false ${args}`;
}

/** Read root package.json's workspaces.catalog `@linxiraos/*` entries. */
async function readCatalog(): Promise<Record<string, string>> {
	const rootPkg = await Bun.file("package.json").json();
	const catalog = rootPkg.workspaces?.catalog;
	if (!catalog || typeof catalog !== "object") throw new Error("root package.json has no workspaces.catalog");
	const linxiraos = Object.fromEntries(Object.entries(catalog).filter(([key]) => key.startsWith("@linxiraos/")));
	if (Object.keys(linxiraos).length !== CATALOG_KEYS.length) {
		throw new Error(
			`Expected exactly ${CATALOG_KEYS.length} @linxiraos/* catalog keys, found ${Object.keys(linxiraos).length}: ${Object.keys(linxiraos).join(", ")}`,
		);
	}
	return linxiraos;
}

/**
 * Rewrite all root catalog keys to `version`. Never touches any other key.
 * Rewrites via structured JSON edit so indentation/order survive; the catalog
 * block is reformatted to 2-space like the rest of the file.
 */
async function updateCatalog(version: string): Promise<void> {
	const rootPkg = await Bun.file("package.json").json();
	const catalog = rootPkg.workspaces.catalog;

	for (const { key } of CATALOG_KEYS) {
		if (!(key in catalog)) throw new Error(`Missing catalog key ${key}`);
		catalog[key] = version;
	}
	// Exact-count check (no other @linxiraos/* key may exist).
	const linxiraosCount = Object.keys(catalog).filter((k: string) => k.startsWith("@linxiraos/")).length;
	if (linxiraosCount !== CATALOG_KEYS.length) {
		throw new Error(`Catalog has ${linxiraosCount} @linxiraos/* keys, expected exactly ${CATALOG_KEYS.length}`);
	}

	await Bun.write("package.json", `${JSON.stringify(rootPkg, null, 2)}\n`);
}

/** Verify bun.lock resolves all @linxiraos/* packages to the catalog versions. */
async function verifyLockfile(catalog: Record<string, string>): Promise<void> {
	const lock = Bun.JSON5.parse(await Bun.file("bun.lock").text());
	const pkgs = lock.workspaces ?? lock.packages ?? lock;
	const packageDirs = CATALOG_KEYS.map(({ key, pkg }) => ({ dir: `packages/${pkg}`, key }));
	for (const { dir, key } of packageDirs) {
		const entry = pkgs[dir];
		if (!entry) throw new Error(`bun.lock missing entry for ${dir}`);
		if (entry.version !== catalog[key]) {
			throw new Error(`bun.lock ${dir} version ${entry.version} != catalog ${key} ${catalog[key]}`);
		}
	}
	console.log(`  bun.lock: ${CATALOG_KEYS.length} @linxiraos/* entries match catalog`);
}

/**
 * Pre-commit consistency gate. Every failure aborts the release before
 * anything reaches git history.
 */
async function assertConsistency(version: string): Promise<void> {
	const problems: string[] = [];

	for (const pkg of ALL_PACKAGES) {
		const pkgJson = await Bun.file(`${pkg}/package.json`).json();
		if (pkgJson.version !== version) problems.push(`${pkg}: ${pkgJson.version} != ${version}`);
	}
	// desktop/ is frozen and terminal/, editor/ and termide/npm/ide ride the
	// independent zetaide/Terminal lines. They are deliberately absent from
	// this gate: a Zetacode release no longer claims their version.

	const catalog = await readCatalog();
	for (const { key } of CATALOG_KEYS) {
		if (catalog[key] !== version) problems.push(`catalog ${key}: ${catalog[key]} != ${version}`);
	}

	const cargoToml = await Bun.file("Cargo.toml").text();
	const cargoVersion = cargoToml.match(/^\s*version = "([^"]+)"/m)?.[1];
	if (cargoVersion !== version) problems.push(`Cargo.toml workspace: ${cargoVersion} != ${version}`);

	// v18.3.3+ mechanism: no per-release sentinel name — verify the stamp
	// mechanism symbols instead (same list as the Step-2c check below).
	for (const [file, needle] of [
		["crates/natives/src/lib.rs", "pub fn pi_natives_build_version()"],
		["packages/natives/native/index.js", "__piNativesBuildVersion"],
		["packages/natives/native/index.d.ts", "__piNativesBuildVersion"],
	]) {
		const content = await Bun.file(file).text();
		if (!content.includes(needle)) {
			problems.push(`${file}: missing pi-natives version-stamp symbol "${needle}"`);
		}
	}

	const tagExists = (
		await git(["rev-parse", "--verify", "--quiet", `refs/tags/v${version}`])
			.nothrow()
			.text()
	).trim();
	if (tagExists) problems.push(`tag v${version} already exists`);

	if (problems.length > 0) {
		console.error("Consistency check failed:");
		for (const p of problems) console.error(`  - ${p}`);
		process.exit(1);
	}
	console.log(
		`  Consistency: ${ALL_PACKAGES.length} runtime packages + catalog/Cargo/natives-stamp OK, tag absent (desktop frozen; zetaide/Terminal excluded)`,
	);
}

/**
 * Pre-tag log gate — refuse to release while any package CHANGELOG carries an
 * upstream OMP version section ([15.x]–[18.x]), any package [Unreleased] is
 * empty, or UPDATE-LOG's Unreleased section is empty. See AGENTS.md "Release
 * log completeness (pre-tag gate)".
 */
/**
 * CI-wait constants for the source-commit push run. The workflow is dual-mode:
 * a run whose HEAD carries the release tag SKIPS the test-type jobs, so the
 * tests must be proven green on the identical source SHA before the tag is
 * pushed. The bump commit only rewrites versions/CHANGELOG, so the pre-bump
 * source commit's green run proves the code the release actually ships — the
 * full suite does not need to re-run on the bump commit.
 */
const CI_WAIT_POLL_MS = 60_000;
const CI_WAIT_TIMEOUT_MS = 90 * 60_000;
const CI_WAIT_MAX_POLL_FAILURES = 5;
const GH_QUERY_TIMEOUT_MS = 45_000;

interface GhRunProgress {
	status?: string;
	conclusion?: string | null;
	jobs?: Array<{ status?: string; conclusion?: string | null }>;
}

/** Run `gh` with a hard timeout, returning undefined for a missing/failed/empty response. */
async function ghJson<T>(args: string[]): Promise<T | undefined> {
	const proc = Bun.spawn(["gh", ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
	const timer = setTimeout(() => proc.kill(), GH_QUERY_TIMEOUT_MS);
	const [exitCode, stdout] = await Promise.all([proc.exited, new Response(proc.stdout).text()]);
	clearTimeout(timer);
	if (exitCode !== 0) return undefined;
	try {
		return JSON.parse(stdout) as T;
	} catch {
		return undefined;
	}
}

/**
 * A compact progress line for the release log. The full run URL and per-job
 * state stay on GitHub; a release needs only "still running" versus terminal.
 */
export function formatRunProgress(run: GhRunProgress): string {
	const jobs = run.jobs ?? [];
	const completed = jobs.filter(job => job.status === "completed").length;
	const failed = jobs.filter(job => job.conclusion === "failure" || job.conclusion === "timed_out").length;
	const counts = jobs.length > 0 ? ` (${completed}/${jobs.length} jobs${failed > 0 ? `, ${failed} failed` : ""})` : "";
	return `${run.status ?? "unknown"}${counts}`;
}

/**
 * Locate the push-event CI run for `sha` (`gh run list` by headSha + event).
 * Returns the run database id, or null while the run has not registered yet
 * or when GitHub's API is temporarily unavailable.
 */
async function findPushRunId(sha: string): Promise<string | null> {
	const runs = await ghJson<Array<{ databaseId: number }>>([
		"run",
		"list",
		"--commit",
		sha,
		"--event",
		"push",
		"--workflow",
		"ci.yml",
		"--limit",
		"5",
		"--json",
		"databaseId",
	]);
	return runs !== undefined && runs.length > 0 ? String(runs[0].databaseId) : null;
}

/**
 * Wait (poll ≥60 s, max 90 min) for `sha`'s push run to finish. Polls
 * `gh run view` with a per-call timeout instead of `gh run watch`: a hung
 * watch or an intermittent GitHub 502 must not leave the release waiting
 * forever, and only a completed `success` count as green.
 */
export async function waitForPushRunGreen(
	sha: string,
	what: string,
	opts: { pollMs?: number; timeoutMs?: number; maxFailures?: number } = {},
): Promise<boolean> {
	const pollMs = opts.pollMs ?? CI_WAIT_POLL_MS;
	const timeoutMs = opts.timeoutMs ?? CI_WAIT_TIMEOUT_MS;
	const maxFailures = opts.maxFailures ?? CI_WAIT_MAX_POLL_FAILURES;
	console.log(`Waiting for CI on ${what} ${sha} (poll ${pollMs / 1000}s, max ${timeoutMs / 60_000}min)...`);
	const deadline = Date.now() + timeoutMs;
	let failures = 0;

	let runId: string | null = null;
	while (runId === null) {
		if (Date.now() > deadline) {
			console.error(
				`Timed out waiting for a push run on ${what} ${sha} to register on GitHub. ` +
					"Refusing to tag on an unverified source commit.",
			);
			return false;
		}
		runId = await findPushRunId(sha);
		if (runId === null) {
			if (++failures > maxFailures) {
				console.error(
					`GitHub did not return a push run for ${what} ${sha} after ${maxFailures} consecutive failures. ` +
						"Treating the source commit as unverified.",
				);
				return false;
			}
			await Bun.sleep(pollMs);
		}
	}

	// `gh run view` needs the URL for the link anyway; resolve once here:
	const origin = (await git(["remote", "get-url", "origin"]).text())
		.trim()
		.replace(/^git@github\.com:/, "https://github.com/")
		.replace(/\.git$/, "");
	console.log(`  Run: ${origin}/actions/runs/${runId}`);
	failures = 0;
	let lastLine = "";
	while (Date.now() < deadline) {
		const run = await ghJson<GhRunProgress>(["run", "view", runId, "--json", "status,conclusion,jobs"]);
		if (run === undefined) {
			if (++failures > maxFailures) {
				console.error(
					`GitHub did not return status for run ${runId} after ${maxFailures} consecutive failures. ` +
						"Treating the source commit as unverified.",
				);
				return false;
			}
			console.error(`  GitHub API unavailable (${failures}/${maxFailures}); retrying.`);
			await Bun.sleep(pollMs);
			continue;
		}
		failures = 0;
		const line = formatRunProgress(run);
		if (line !== lastLine) {
			console.log(`  Run ${runId}: ${line}`);
			lastLine = line;
		}
		if (run.status === "completed") {
			if (!isVerifiedCiConclusion(run.conclusion)) {
				console.error(
					`Push run ${runId} on ${what} ${sha} ended ${run.status}/${run.conclusion ?? "unknown"}; ` +
						"only a completed success proves the source commit (cancelled/skipped do not count).",
				);
				return false;
			}
			return true;
		}
		await Bun.sleep(pollMs);
	}

	console.error(
		`Timed out after ${timeoutMs / 60_000} minutes waiting for run ${runId} on ${what} ${sha}. ` +
			"Treating the source commit as unverified.",
	);
	return false;
}

async function assertReleaseLogs(): Promise<void> {
	const problems: string[] = [];

	for (const pkg of ALL_PACKAGES) {
		const changelogPath = `${pkg}/CHANGELOG.md`;
		const content = await Bun.file(changelogPath).text();
		const upstreamMatch = content.match(/^## \[1[5-8]\./m);
		if (upstreamMatch) {
			problems.push(`${changelogPath}: upstream OMP version section ${upstreamMatch[0].trim()}`);
		}
		const unreleasedBody = extractSectionBody(content, "## [Unreleased]");
		if (unreleasedBody === undefined) {
			problems.push(`${changelogPath}: missing [Unreleased] section`);
		} else if (!unreleasedBody.trim()) {
			problems.push(`${changelogPath}: [Unreleased] is empty — add user-visible entries`);
		}
	}

	const updateLog = await Bun.file("UPDATE-LOG.md").text();
	const updateLogBody = extractSectionBody(updateLog, "## 下一版本（Unreleased）");
	if (updateLogBody === undefined || !updateLogBody.trim()) {
		problems.push("UPDATE-LOG.md: ## 下一版本（Unreleased） is empty — add the release entry + sync baseline");
	}

	if (problems.length > 0) {
		console.error("Error: release log preflight failed:");
		for (const p of problems) console.error(`  - ${p}`);
		process.exit(1);
	}
	console.log("  Log gate: no upstream OMP sections, all [Unreleased] non-empty, UPDATE-LOG updated");
}

async function cmdRelease(
	versionArg: string,
	watch: boolean,
	noCiWait: boolean,
	resume = false,
	ownerConfirmed16 = false,
): Promise<void> {
	console.log("\n=== Release v2 ===\n");

	// Step 0: pre-tag log gate — see assertReleaseLogs above. A resumed run
	// starts with the target version's changelog section already materialized
	// by the interrupted attempt, so [Unreleased] may be empty while the
	// package version is already the target.
	if (!resume) await assertReleaseLogs();

	// Step 1: strict explicit-version guard (bump keywords and prereleases rejected).
	const version = validateExplicitVersion(versionArg);
	if (version === null) {
		console.error(
			`Error: Invalid version "${versionArg}". Expected a semver like 1.0.6 or v1.0.6 (prereleases such as 1.0.6-rc.1 are not supported; pass an explicit version, bump keywords are not accepted).`,
		);
		process.exit(1);
	}
	// 1.6.0 is reserved for explicit manual owner confirmation. This script
	// never infers a version, but the reserved release still needs a recorded
	// owner decision rather than a routine patch bump landing on it.
	try {
		assertVersionSelectable(version, { ownerConfirmed: ownerConfirmed16 });
	} catch (err) {
		console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
		process.exit(1);
	}

	// Historical code-only tags remain distinct from normal public releases (ADR 0072).
	let policy: PublishPolicyDecision;
	try {
		policy = assertTagAllowed(version);
	} catch (err) {
		console.error(err instanceof Error ? err.message : String(err));
		process.exit(1);
	}
	const internalBuild = policy.channel === "internal-build";
	if (internalBuild) {
		console.log(
			`  Freeze policy: internal build tag (${INTERNAL_BUILD_MARKER}) — no npm publish, no release assets.\n`,
		);
	} else {
		console.log(`  Public release: ${policy.reason}\n`);
	}

	// Step 1c: mechanical release scope (REQ-021). A public release needs every
	// shipped REQ at VERIFIED/RELEASED with independent evidence, every deferred
	// row approved with a re-entry trigger, and its contract ADRs Accepted and
	// indexed. Internal 1.5.x tags only run the cheap structural pass — they
	// publish nothing, so no release scope applies.
	const scope = checkReleaseScope(version, { structuralOnly: internalBuild });
	if (!scope.ok) {
		console.error(`Error: release scope gate failed for ${version}:`);
		console.error(formatProblems(scope));
		process.exit(1);
	}
	console.log(
		internalBuild
			? "  Release scope: structural checks only (code-only internal tag)."
			: `  Release scope: ${scope.requirements.length} REQ(s), ${scope.adrs.length} ADR(s) verified.`,
	);

	// Step 1d: a PUBLIC release must not pack a stale local dist — otherwise a
	// bundle built from another commit could be published as this tag
	// (REQ-036). Code-only 1.5.x tags publish nothing, so a pre-existing dist
	// is not a release input and must not falsely block the tag.
	if (!internalBuild && (await Bun.file("packages/coding-agent/dist/cli.js").exists())) {
		const artifact = await $`bun scripts/check-release-artifact.ts --staged`.nothrow();
		if (artifact.exitCode !== 0) {
			console.error("Error: the staged coding-agent dist is not built from this commit (REQ-036).");
			process.exit(1);
		}
	}

	// Step 0: pre-flight.
	console.log("Pre-flight checks...");
	const branch = (await git(["branch", "--show-current"]).text()).trim();
	if (branch !== "main") {
		console.error(`Error: Must be on main branch (currently on '${branch}')`);
		process.exit(1);
	}
	const status = (await git(["status", "--porcelain"]).text()).trim();
	if (status) {
		if (!resume) {
			console.error("Error: Uncommitted changes detected. Commit or stash first.");
			console.error(status);
			process.exit(1);
		}
		console.log("  Resume: keeping the interrupted release's version/changelog/binary state.");
	}
	// The commit the release is cut from (pre-bump main HEAD). Its push run is
	// the test evidence for the code the release ships — the bump commit only
	// rewrites versions/CHANGELOG, so re-running the full suite on it is waste.
	const startSha = (await git(["rev-parse", "HEAD"]).text()).trim();
	const latestTag =
		selectLatestZetaTag(
			(
				await git([
					"tag",
					"--list",
					// 'Latest' must mean the most recent release in time, not the
					// highest version segment: retired 3.x/9.x lines sort above
					// the live 1.1.x line under version sort. Sort by the tag's
					// commit date (descending) so the newest real release wins.
					"--sort=-*committerdate",
					"--format",
					"%(refname:short)%00%(subject)%00%(*subject)",
					"v*",
				]).text()
			).trim(),
		) ?? "";
	if (!latestTag) {
		console.error("Error: No Zeta release tag found.");
		process.exit(1);
	}
	if (compareVersions(version, latestTag) <= 0) {
		console.error(`Error: Version ${version} must be greater than latest tag ${latestTag}`);
		process.exit(1);
	}
	console.log(`  Version ${version} > ${latestTag}\n`);

	// Step 2: bump all published packages to the release version.
	console.log(`Updating ${ALL_PACKAGES.length} packages to ${version}…`);
	for (const pkg of ALL_PACKAGES) {
		const pkgPath = `${pkg}/package.json`;
		await $`sd '"version": "[^"]+"' ${`"version": "${version}"`} ${pkgPath}`;
	}
	// Step 2b: Cargo workspace version follows the release version. The
	// version lives under `[workspace.package]` (indented per standard Cargo
	// formatting), so allow leading whitespace.
	console.log(`Updating Cargo.toml workspace to ${version}...`);
	await $`sd '^ *version = "[^"]+"' ${`version = "${version}"`} Cargo.toml`;
	// Step 2c: pi-natives version sentinel follows the release version
	// (js_name in lib.rs plus the committed bindings in index.js/index.d.ts;
	// gen-enums.ts regenerates the same names on the next napi build). The
	// loader derives the expected sentinel from package.json at runtime, so
	// the Rust symbol must move in lock-step or loaded .node files from other
	// releases are rejected at validateLoadedBindings.
	// v18.3.3+ mechanism: the per-release __piNativesVX_Y_Z sentinel export
	// is gone — the addon carries a single __piNativesBuildVersion whose
	// value is stamped post-link (scripts/stamp-native-version.ts) from
	// package.json#version. Bumping the line therefore needs no source edit;
	// verify the mechanism symbols instead (mirror of
	// check-version-consistency.ts).
	console.log("Verifying pi-natives version-stamp mechanism symbols...");
	const mechanismChecks: Array<[string, string]> = [
		["crates/natives/src/lib.rs", "pub fn pi_natives_build_version()"],
		["packages/natives/native/index.js", "__piNativesBuildVersion"],
		["packages/natives/native/index.d.ts", "__piNativesBuildVersion"],
	];
	for (const [file, needle] of mechanismChecks) {
		const content = await Bun.file(file).text();
		if (!content.includes(needle)) {
			console.error(`Error: pi-natives version-stamp mechanism missing "${needle}" in ${file}.`);
			process.exit(1);
		}
	}
	// Step 2d: Cargo.lock workspace members (pi-*) carry the release version
	// too — keep them in lock-step so `cargo deny --locked` (CI Lint job)
	// doesn't fail with "cannot update the lock file" after the Cargo.toml
	// bump (Cargo.toml at the new version vs a stale Cargo.lock).
	const cargoLock = await Bun.file("Cargo.lock").text();
	const updatedLock = cargoLock.replace(/^(name = "(?:pi|omp)-[^"]+"\r?\n\s*version = ")[^"]+/gm, `$1${version}`);
	await Bun.write("Cargo.lock", updatedLock);
	console.log(`  Cargo.lock: pi-*/omp-* workspace members -> ${version}`);

	// Step 2d-bis: MODULE.bazel.lock caches the crate_universe (@crates)
	// extension result, keyed by Cargo.toml/Cargo.lock hashes - so every
	// release bump invalidates it, and a stale lock fails the `Check
	// MODULE.bazel.lock freshness` job, which release_gate depends on. Refresh
	// it here when bazel is available; without bazel on PATH, say so loudly
	// instead of shipping a known-stale lock (the failing CI job uploads a
	// refreshed lockfile as an artifact - harvest it, commit, re-tag).
	const bazel = process.env.ZETA_SKIP_BAZEL_LOCK === "1" ? undefined : (Bun.which("bazelisk") ?? Bun.which("bazel"));
	if (bazel) {
		console.log("Refreshing MODULE.bazel.lock for the bumped Cargo inputs...");
		await $`bun scripts/gen-bazel-lock.ts`;
		await $`git add MODULE.bazel.lock`;
	} else {
		console.warn("WARNING: bazel/bazelisk not on PATH - MODULE.bazel.lock left as is.");
		console.warn('         If the release run fails "Check MODULE.bazel.lock freshness", harvest the');
		console.warn("         refreshed lockfile from that job's uploaded artifact, commit it, then re-tag.");
	}

	// Step 2e: bazel-face crate versions — the hand-written crates/*/BUILD.bazel
	// rust targets carry a `version` attr printed in bazel logs and cache keys;
	// check-version-consistency.ts fails the release while they lag the line.
	console.log("Updating crates/*/BUILD.bazel bazel-face versions...");
	// Match files, not directories: Bun's Glob does not return directory
	// entries for `crates/*`, so Array.fromAsync(...scan) is both non-portable
	// and empty on Bun 1.4. Match each BUILD.bazel directly instead.
	for await (const buildFile of new Glob("crates/*/BUILD.bazel").scan({ cwd: "." })) {
		const text = await Bun.file(buildFile).text();
		const next = text.replace(/^([ \t]+version = ")[^"]+(")/gm, `$1${version}$2`);
		if (next !== text) await Bun.write(buildFile, next);
	}

	// zetaide (editor/npm/editor*, termide/npm/ide*) and Terminal
	// (terminal/package*.json) ride their own lines and are never bumped here.
	// desktop/ is frozen: no manifest, lockfile or package-linkage row moves.
	// Their gates live in scripts/check-component-versions.ts and
	// scripts/release-component.ts.

	// Step 4: root catalog explicit mapping (workspace deps resolve to the
	// release version — without this, catalog stays on the old version and
	// `bun install` fails resolving `@linxiraos/*@catalog:` against npm).
	console.log("Updating root catalog...");
	await updateCatalog(version);
	await readCatalog(); // re-validates catalog key count
	console.log(`  Root catalog: ${CATALOG_KEYS.length} keys -> ${version}`);

	// Step 4b: README shields.io version badge stays in lock-step with the
	// release (see scripts/set-version.ts — keep both replacements identical).
	console.log("Updating README version badge...");
	await $`sd 'badge/zeta-[0-9.]+-' ${`badge/zeta-${version}-`} README.md`;
	console.log(`  README badge: zeta-${version}`);
	await $`bun scripts/check-release-docs.ts --version=${version}`;

	// Step 5: regenerate lockfile and verify. The install runs with the
	// canonical npmjs registry — a local mirror override (e.g. ~/.npmrc
	// registry=npmmirror.com) would otherwise leak mirror URLs into the
	// committed lockfile and break the flake's bun2nix diff (v1.1.10 sync).
	console.log("Regenerating lockfile (registry pinned to npmjs.org)...");
	await $`rm -f bun.lock`.env({ ...process.env, npm_config_registry: "https://registry.npmjs.org/" });
	await $`bun install`.env({ ...process.env, npm_config_registry: "https://registry.npmjs.org/" });
	// bun 1.4+ writes lockfileVersion 2, but bun2nix (the flake's bun.lock
	// consumer) hard-requires v1 — and Bun's v1→v2 change adds parse-time
	// strictness only, never content. Restamp so the flake check stays green.
	const lockPath = "bun.lock";
	const restamped = normalizeLockfileVersion(await Bun.file(lockPath).text());
	const registryLeak = [...restamped.matchAll(/registry\.[a-z0-9.-]+/g)]
		.map(m => m[0])
		.filter(host => host !== "registry.npmjs.org");
	if (registryLeak.length > 0) {
		console.error(
			`Error: regenerated bun.lock carries non-canonical registry hosts: ${[...new Set(registryLeak)].join(", ")}`,
		);
		process.exit(1);
	}
	await Bun.write(lockPath, restamped);
	await $`git add bun.lock`;
	await verifyLockfile(await readCatalog());
	// The flake's bun-lock check regenerates nix/bun.nix from bun.lock with
	// the pinned bun2nix and diffs — a stale file (dependency set or format)
	// fails the tag run. Regenerate here so the bump commit always carries a
	// matching nix/bun.nix.
	console.log("Regenerating nix/bun.nix from bun.lock...");
	await generateNixBunDeps();
	await $`git add nix/bun.nix`;
	console.log();

	// Step 6: changelogs for all published packages.
	console.log(`Updating CHANGELOGs (${ALL_PACKAGES.length} packages)...`);
	const fixResult = await runChangelogFixer({});
	for (const fixed of fixResult.changedFiles) {
		console.log(
			`  Fixed ${fixed.path}: ${fixed.promotedItems} promoted, ${fixed.mergedDuplicateHeadings} duplicate heading(s) merged, ${fixed.removedEmptyHeadings} empty heading(s) removed`,
		);
	}
	await finalizeChangelogsForRelease(
		version,
		ALL_PACKAGES.map(pkg => `${pkg}/CHANGELOG.md`),
	);
	console.log();

	// Step 7: pre-commit consistency gate.
	console.log("Verifying consistency before commit...");
	await assertConsistency(version);
	// The release manifest gate above covers the runtime packages, catalog and
	// Cargo. Check the remaining Zetacode surfaces — crate BUILD.bazel versions,
	// Cargo.lock, natives stamp and the README badge — with the same script CI
	// runs.
	await $`bun scripts/check-version-consistency.ts`;

	// Step 8: full checks. `bun run check` also runs check:rs (Rust
	// tests/clippy), which is environment-blocked on hosts without an MSVC
	// linker/SDK (see document/upstream-sync.md); the pushed commit triggers CI
	// which runs the full gate on Linux runners. Run the TS gate locally.
	console.log("Running checks (check:ts locally; check:rs via CI)...");
	await $`bun run check:ts`;
	console.log();

	// Step 9: single commit, fixed subject. Internal builds carry the code-only
	// marker in the body; the subject stays fixed so the release-run
	// concurrency group still matches `chore: bump version to X.Y.Z`.
	console.log("Committing...");
	await git(["add", "."]);
	if (internalBuild) {
		await git([
			"commit",
			"-m",
			`chore: bump version to ${version}`,
			"-m",
			`Internal-Build: ${INTERNAL_BUILD_MARKER}`,
		]);
	} else {
		await git(["commit", "-m", `chore: bump version to ${version}`]);
	}
	console.log();

	// Step 10: verify the release SOURCE commit's push run is green, then push
	// the branch and tag atomically. The bump commit only changes
	// versions/CHANGELOG, so the pre-bump commit's green push run is the test
	// evidence for the shipped code — waiting for the bump commit's own push
	// run would re-run the whole suite on identical source (waste). Dual-mode
	// CI skips the test-type jobs on the tagged release run, so this
	// verification is what that skip relies on. The atomic push lands
	// branch+tag together (the tag rides the branch push, which is what
	// triggers the release run; a tag-only push would not trigger anything).
	// Because the tag rides the bump commit, the branch push's HEAD carries the
	// `chore: bump version to …` subject, so the run lands in the no-cancel
	// `release-<sha>` concurrency group — a later main push cannot cancel it.
	const sha = (await git(["rev-parse", "HEAD"]).text()).trim();
	const tagRef = `v${version}`;
	if (noCiWait) {
		console.log("--no-ci-wait: skipping the source-commit push-run check.");
	} else {
		const ok = await waitForPushRunGreen(startSha, "release source commit");
		console.log();
		if (!ok) {
			console.error(`Aborting: the release source commit ${startSha} has no green push run.`);
			console.error("Not tagging an unverified source commit. Re-run once its run is green, or pass");
			console.error(`--no-ci-wait to skip the check if you have verified it another way:`);
			console.error(`  bun scripts/release-v2.ts ${versionArg} --no-ci-wait`);
			process.exit(1);
		}
	}
	console.log("Tagging and pushing branch + tag atomically...");
	if (internalBuild) {
		// Annotated tag is mandatory for an internal build: it is the only
		// release note this version gets (no GitHub Release assets are made).
		await git(["tag", "-f", "-a", tagRef, "-m", internalBuildTagMessage(version)]);
	} else {
		await git(["tag", "-f", tagRef]);
	}
	await git([
		"-c",
		"http.lowSpeedLimit=0",
		"-c",
		"http.lowSpeedTime=999",
		"push",
		"--atomic",
		"origin",
		"refs/heads/main:refs/heads/main",
		`${sha}:refs/tags/${tagRef}`,
	]);
	console.log();
	console.log(`Tag ${tagRef} is on ${sha.slice(0, 12)} (branch + tag pushed atomically).`);
	if (internalBuild) {
		console.log(`Internal build tag: ${INTERNAL_BUILD_MARKER}`);
		console.log("CI builds/packages/tests only; no npm publish and no GitHub Release assets for this version.");
	} else {
		console.log(
			"The branch push carries the tag, so it IS the release run (tests skipped, straight to build+publish).",
		);
	}
	if (watch) {
		console.log("\nWatching CI...");
		const success = await watchCI();
		if (success) {
			console.log(internalBuild ? `=== Tagged internal build v${version} ===` : `=== Released v${version} ===`);
		} else {
			console.log("\nTo retry after fixing (repeat until CI passes):");
			console.log(`  git commit -m "chore: bump version to ${version}" -m "<what was fixed>"`);
			console.log(
				internalBuild ? `  git tag -f -a v${version} -m "${INTERNAL_BUILD_MARKER}"` : `  git tag -f v${version}`,
			);
			console.log(
				`  git push --atomic origin refs/heads/main:refs/heads/main "+$(git rev-parse HEAD):refs/tags/v${version}"`,
			);
			console.log("  bun scripts/release-v2.ts watch");
			process.exit(1);
		}
	}
}

if (import.meta.main) {
	const args = process.argv.slice(2);

	if (args[0] === "watch") {
		await watchCI();
		process.exit(0);
	}

	if (!args[0]) {
		console.error("Usage:");
		console.error("  bun scripts/release-v2.ts <version> [--watch] [--no-ci-wait]   Full release");
		console.error("  bun scripts/release-v2.ts <version> --resume [--watch]        Resume an interrupted bump");
		console.error("  bun scripts/release-v2.ts watch                 Watch CI for current commit");
		console.error("");
		console.error("  --resume      Keep the interrupted release's version/changelog state");
		console.error("                instead of requiring a clean worktree; use after a");
		console.error("                build/check failure before the bump commit was made.");
		console.error("  --no-ci-wait  Skip verifying that the release source commit's");
		console.error("                push run is green before pushing branch+tag atomically.");
		console.error("                (Escape hatch; the default verifies the source commit.)");
		console.error("  --owner-confirmed-1.6.0");
		console.error("                Required for 1.6.0, which is reserved for explicit");
		console.error("                manual owner confirmation (never auto-selected).");
		process.exit(1);
	}

	await cmdRelease(
		args[0],
		args.includes("--watch"),
		args.includes("--no-ci-wait"),
		args.includes("--resume"),
		args.includes("--owner-confirmed-1.6.0"),
	);
}
