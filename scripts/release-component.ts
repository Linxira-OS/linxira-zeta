#!/usr/bin/env bun

/**
 * Release one independent component line (zetaide or Zeta Terminal).
 *
 * The script owns the line-local commit, tag and atomic push:
 *   1. validate the explicit stable version (never infers one; 1.6.0 needs
 *      `--owner-confirmed-1.6.0`);
 *   2. refuse to reuse or move an existing component tag;
 *   3. run the line's own release-scope and version gates;
 *   4. for Terminal, bump `terminal/package*.json`; for zetaide, require the
 *      manifests and rebuilt payload to already be committed (the leaf
 *      binaries cannot be produced from a manifest bump);
 *   5. promote the line's CHANGELOG, commit `chore: bump <line> version to X`,
 *      wait for the source push run to be green, then tag
 *      `zetaide-vX.Y.Z` / `zeta-terminal-vX.Y.Z` and push.
 *
 * A tag-only push is a recovery/clean-tree path: the component workflow
 * triggers on the tag itself, unlike the Zetacode release which rides the main
 * branch push.
 *
 * Usage:
 *   bun scripts/release-component.ts zetaide 1.5.21 [--dry-run] [--watch] [--no-ci-wait]
 *   bun scripts/release-component.ts terminal 1.5.21 [--dry-run] [--watch] [--no-ci-wait]
 */

import { $ } from "bun";
import { compareVersions } from "../packages/utils/src/version";
import { checkComponentVersions } from "./check-component-versions";
import { finalizeChangelogsForRelease } from "./release-changelog";
import {
	COMPONENT_RELEASE_LINES,
	parseReleaseTag,
	RELEASE_LINES,
	type ReleaseLineId,
	tagForLine,
} from "./release-lines";
import { assertComponentTagAllowed } from "./release-policy";
import { checkReleaseScope, formatProblems } from "./release-scope";
import { waitForPushRunGreen } from "./release-v2";
import { validateExplicitVersion, watchCI } from "./release";
import { applyVersion } from "./set-version";

function git(args: readonly string[]) {
	return $`git -c core.fsmonitor=false -c core.untrackedCache=false -c fetch.pruneTags=false ${args}`;
}

async function latestComponentTag(line: ReleaseLineId): Promise<string | null> {
	const output = await git([
		"tag",
		"--list",
		`${RELEASE_LINES[line].tagPrefix}*`,
		"--sort=-*committerdate",
		"--format",
		"%(refname:short)",
	]).text();
	for (const tag of output.split(/\r?\n/)) {
		if (parseReleaseTag(tag)?.line === line) return tag;
	}
	return null;
}

async function readVersionSource(line: ReleaseLineId): Promise<string> {
	const manifest = (await Bun.file(RELEASE_LINES[line].versionSource).json()) as { version?: string };
	return manifest.version ?? "";
}

/** Paths this line's release commit may carry. Anything else is refused. */
function isLineOwnedPath(rel: string, line: ReleaseLineId): boolean {
	const entry = RELEASE_LINES[line];
	const exact = new Set<string>([
		entry.versionSource,
		...entry.manifests,
		...(entry.lockManifests ?? []),
		...(entry.payloads ?? []).flatMap(payload =>
			payload.stamp ? [payload.binary, payload.stamp] : [payload.binary],
		),
		...(entry.changelog ? [entry.changelog] : []),
	]);
	if (exact.has(rel)) return true;
	// zetaide prepared commits carry the whole vendored distribution tree.
	return line === "zetaide" && (rel.startsWith("editor/npm/") || rel.startsWith("termide/npm/"));
}

async function changedPaths(): Promise<string[]> {
	const output = [
		await git(["diff", "--name-only"]).text(),
		await git(["diff", "--cached", "--name-only"]).text(),
		await git(["ls-files", "--others", "--exclude-standard"]).text(),
	].join("\n");
	return [
		...new Set(
			output
				.split(/\r?\n/)
				.map(line => line.trim())
				.filter(Boolean),
		),
	];
}

function usage(): never {
	console.error(
		"usage: bun scripts/release-component.ts <zetaide|terminal> <version> [--dry-run] [--watch] [--no-ci-wait] [--owner-confirmed-1.6.0]",
	);
	process.exit(2);
}

async function main(): Promise<void> {
	const args = process.argv.slice(2);
	const lineArg = args[0] as ReleaseLineId | undefined;
	const versionArg = args[1];
	if (
		!lineArg ||
		!versionArg ||
		!COMPONENT_RELEASE_LINES.includes(lineArg as (typeof COMPONENT_RELEASE_LINES)[number])
	) {
		usage();
	}
	const line = lineArg;
	const dryRun = args.includes("--dry-run");
	const watch = args.includes("--watch");
	const noCiWait = args.includes("--no-ci-wait");
	const ownerConfirmed = args.includes("--owner-confirmed-1.6.0");

	const version = validateExplicitVersion(versionArg);
	if (version === null) {
		console.error(
			`error: invalid version "${versionArg}" (expected explicit X.Y.Z; prereleases are not component releases)`,
		);
		process.exit(1);
	}
	try {
		assertComponentTagAllowed(version, { ownerConfirmed });
	} catch (err) {
		console.error(`error: ${err instanceof Error ? err.message : String(err)}`);
		process.exit(1);
	}

	const tag = tagForLine(line, version);
	const latest = await latestComponentTag(line);
	if (latest) {
		const latestVersion = parseReleaseTag(latest)?.version ?? "";
		if (compareVersions(version, latestVersion) <= 0) {
			console.error(
				`error: ${RELEASE_LINES[line].displayName} ${version} must be greater than the latest component tag ${latest} (${latestVersion})`,
			);
			process.exit(1);
		}
	}

	const existingTag = (
		await git(["rev-parse", "--verify", "--quiet", `refs/tags/${tag}`])
			.nothrow()
			.text()
	).trim();
	if (existingTag) {
		console.error(`error: tag ${tag} already exists; published component tags are immutable`);
		process.exit(1);
	}

	const branch = (await git(["branch", "--show-current"]).text()).trim();
	if (branch !== "main" && !dryRun) {
		console.error(`error: must be on main (currently '${branch}')`);
		process.exit(1);
	}
	// A prepared component tree is expected to be dirty: set-version writes the
	// manifests, the payload rebuild replaces the leaf binaries, and this script
	// turns both into the fixed-subject bump commit. Refuse anything outside the
	// line's own surface so an unrelated edit cannot ride along.
	const dirty = await changedPaths();
	const foreign = dirty.filter(rel => !isLineOwnedPath(rel, line));
	if (foreign.length > 0 && !dryRun) {
		console.error("error: worktree carries changes outside this release line:");
		for (const rel of foreign) console.error(`  - ${rel}`);
		console.error("Commit or stash them before preparing this component release.");
		process.exit(1);
	}
	if (foreign.length > 0) {
		console.log(`[dry-run] ignoring ${foreign.length} changed path(s) outside the ${line} line`);
	}

	// Component scope is independent: a Zetacode entry never satisfies this.
	const scope = checkReleaseScope(version, { line });
	if (!scope.ok) {
		console.error(`error: ${RELEASE_LINES[line].displayName} ${version} release scope failed:`);
		console.error(formatProblems(scope));
		console.error(
			`Add componentReleases["${RELEASE_LINES[line].scopeKey}"]["${version}"] to release-scope.json ` +
				"with the line's own verified REQs/ADRs and approved deferrals.",
		);
		process.exit(1);
	}

	const current = await readVersionSource(line);
	if (current !== version) {
		if (dryRun) {
			console.log(`[dry-run] would bump ${line} manifests ${current} -> ${version}`);
		} else {
			applyVersion(line, version);
		}
	}

	// Strict gate: manifests, exact pins, embedded payload version and stamps.
	const component = checkComponentVersions(line, {
		version,
		// The dry run cannot validate a bump it did not write; the strict gate
		// still runs when the tree already carries the target version.
		manifestsOnly: dryRun && current !== version,
	});
	if (!component.ok) {
		console.error(`error: ${RELEASE_LINES[line].displayName} ${version} component gate failed:`);
		for (const problem of component.problems) console.error(`  - [${problem.code}] ${problem.message}`);
		if (component.problems.some(problem => problem.code.startsWith("payload-"))) {
			console.error(
				"Rebuild and replace the leaf payloads at this version before releasing " +
					"(termide/VENDOR.md recipe), then re-run this command.",
			);
		}
		process.exit(1);
	}

	const changelog = RELEASE_LINES[line].changelog;
	const changelogExists = changelog !== undefined && (await Bun.file(changelog).exists());
	if (dryRun) {
		console.log(`[dry-run] ${RELEASE_LINES[line].displayName} ${version} preflight OK`);
		console.log(`  tag: ${tag}`);
		console.log(`  latest component tag: ${latest ?? "(none)"}`);
		console.log(`  scope: ${scope.requirements.length} REQ(s), ${scope.adrs.length} ADR(s)`);
		console.log(`  changelog: ${changelogExists ? changelog : "(none; generated release notes)"}`);
		console.log("  nothing written; no tag or push");
		process.exit(0);
	}

	const startSha = (await git(["rev-parse", "HEAD"]).text()).trim();

	if (changelogExists) {
		await finalizeChangelogsForRelease(version, [changelog]);
	}

	// Stage only this line's surfaces. A component release must never sweep an
	// unrelated worktree edit into its bump commit.
	const linePaths = new Set<string>([
		...Object.values(RELEASE_LINES[line].manifests ?? []),
		...(RELEASE_LINES[line].lockManifests ?? []),
		...(RELEASE_LINES[line].payloads ?? []).flatMap(payload =>
			payload.stamp ? [payload.binary, payload.stamp] : [payload.binary],
		),
		...(line === "zetaide" ? ["editor/npm", "termide/npm"] : []),
		...(changelogExists ? [changelog] : []),
	]);
	await git(["add", "--", ...linePaths]);

	const staged = (await git(["diff", "--cached", "--name-only"]).text()).trim();
	let commitSha = startSha;
	if (staged) {
		// The subject deliberately does not start with `chore: bump version to `
		// so the Zetacode release detector ignores this commit.
		await git(["commit", "-m", `chore: bump ${line} version to ${version}`]);
		commitSha = (await git(["rev-parse", "HEAD"]).text()).trim();
	}

	if (noCiWait) {
		console.log("--no-ci-wait: skipping the source-commit push-run check.");
	} else {
		const ok = await waitForPushRunGreen(startSha, `${line} source commit`);
		if (!ok) {
			console.error(`Aborting: ${line} source commit ${startSha} has no green push run.`);
			console.error("Not tagging an unverified source commit. Re-run once its run is green, or pass --no-ci-wait.");
			process.exit(1);
		}
	}

	await git(["tag", tag]);
	if (commitSha === startSha) {
		// The prepared line commit is already on main; a tag-only push is the
		// normal clean-tree path for component releases (the workflow triggers
		// on the tag ref).
		await git(["push", "origin", `refs/tags/${tag}`]);
	} else {
		await git([
			"-c",
			"http.lowSpeedLimit=0",
			"-c",
			"http.lowSpeedTime=999",
			"push",
			"--atomic",
			"origin",
			"refs/heads/main:refs/heads/main",
			`${commitSha}:refs/tags/${tag}`,
		]);
	}
	console.log(`Tag ${tag} is on ${commitSha.slice(0, 12)}.`);

	if (watch) {
		const success = await watchCI();
		if (!success) process.exit(1);
	}
}

if (import.meta.main) await main();
