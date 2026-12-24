#!/usr/bin/env bun
/**
 * Clean release-history guard (ADR-0161).
 *
 * The default `main` branch is the owner-only clean history rebuilt before
 * 1.6.0. This guard fails if:
 * - the ref does not resolve to a commit;
 * - history has anything other than exactly one root commit;
 * - it is a single-commit import instead of the preserved Zeta commit line;
 * - any author or committer email differs from the owner email;
 * - any commit message carries a non-owner Co-Authored-By trailer;
 * - the archived upstream baseline is still an ancestor of the ref;
 * - a required license, notice or branch document is missing from the tree.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const DEFAULT_OWNER_EMAIL = "65199880+BOHUYESHAN-APB@users.noreply.github.com";
export const DEFAULT_UPSTREAM_BASELINE = "828ffec8b1250c7da95df78d6ce27857ae9a8df7";
export const REQUIRED_PATHS = [
	"BRANCHES.md",
	"LICENSE",
	"NOTICE",
	"THIRD-PARTY-NOTICES.txt",
	"terminal/LICENSE",
	"terminal/NOTICE",
	"termide/LICENSE",
	"termide/VENDOR.md",
] as const;

export interface CleanHistoryCheckOptions {
	repoDir?: string;
	ref?: string;
	ownerEmail?: string;
	/** Set to `null` to skip the upstream-baseline ancestry check. */
	upstreamBaseline?: string | null;
	expectedTree?: string;
	requiredPaths?: readonly string[];
	/**
	 * Enforce owner-only identity and upstream-free ancestry. Defaults to true
	 * only from the 2.0 line: ADR-0197 moves the ADR-0161 clean-history rebuild
	 * to the 2.0 gate, so 1.5.x releases keep the structural/path checks but do
	 * not fail on the predecessor history the rebuild will replace.
	 */
	enforceOwnerHistory?: boolean;
}

export interface CleanHistoryCheckResult {
	ok: boolean;
	problems: string[];
	commitCount: number;
	root?: string;
	tree?: string;
	emails: string[];
}

interface GitResult {
	status: number;
	stdout: string;
	stderr: string;
}

function git(repoDir: string, args: string[], allowFail = false): GitResult {
	try {
		const stdout = execFileSync("git", args, {
			cwd: repoDir,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
			maxBuffer: 64 * 1024 * 1024,
		});
		return { status: 0, stdout: stdout.trim(), stderr: "" };
	} catch (error) {
		const e = error as { status?: number; stdout?: string; stderr?: string };
		const result = {
			status: e.status ?? 1,
			stdout: (e.stdout ?? "").trim(),
			stderr: (e.stderr ?? "").trim(),
		};
		if (allowFail) return result;
		return result;
	}
}

/**
 * Whether this tree is on the 2.0 line. Unreadable/malformed metadata fails
 * closed so a broken release tree cannot silently skip the owner-only gate.
 */
function readsTwoPointOhLine(repoDir: string): boolean {
	try {
		const manifest = JSON.parse(readFileSync(resolve(repoDir, "packages/coding-agent/package.json"), "utf8")) as {
			version?: unknown;
		};
		const match = typeof manifest.version === "string" ? /^(\d+)\./.exec(manifest.version) : null;
		if (!match) return true;
		return Number.parseInt(match[1], 10) >= 2;
	} catch {
		return true;
	}
}

/** Structural check used by both the CLI and unit tests. */
export function checkCleanReleaseHistory(options: CleanHistoryCheckOptions = {}): CleanHistoryCheckResult {
	const repoDir = resolve(options.repoDir ?? process.cwd());
	const ref = options.ref ?? "HEAD";
	const enforceOwnerHistory = options.enforceOwnerHistory ?? readsTwoPointOhLine(repoDir);
	const ownerEmail = (options.ownerEmail ?? DEFAULT_OWNER_EMAIL).toLowerCase();
	const upstreamBaseline =
		options.upstreamBaseline === undefined ? DEFAULT_UPSTREAM_BASELINE : options.upstreamBaseline;
	const requiredPaths = options.requiredPaths ?? REQUIRED_PATHS;
	const problems: string[] = [];
	const emails = new Set<string>();

	const resolved = git(repoDir, ["rev-parse", "--verify", `${ref}^{commit}`], true);
	if (resolved.status !== 0) {
		return { ok: false, problems: [`${ref} does not resolve to a commit`], commitCount: 0, emails: [] };
	}

	const roots = git(repoDir, ["rev-list", "--max-parents=0", ref], true)
		.stdout.split(/\r?\n/)
		.map(line => line.trim())
		.filter(Boolean);
	if (roots.length !== 1) problems.push(`expected exactly 1 root commit, found ${roots.length}`);

	const countText = git(repoDir, ["rev-list", "--count", ref], true).stdout;
	const commitCount = Number.parseInt(countText, 10);
	if (!Number.isFinite(commitCount) || commitCount < 2) {
		problems.push("clean release history must preserve Zeta commits, not a single import commit");
	}

	const identity = git(repoDir, ["log", "--format=%ae%n%ce", ref], true).stdout;
	for (const line of identity.split(/\r?\n/)) {
		const email = line.trim().toLowerCase();
		if (email) emails.add(email);
	}
	const badEmails = [...emails].filter(email => email !== ownerEmail).sort();
	if (enforceOwnerHistory && badEmails.length > 0) {
		problems.push(
			`non-owner author/committer emails: ${badEmails.slice(0, 10).join(", ")}${
				badEmails.length > 10 ? ` (+${badEmails.length - 10} more)` : ""
			}`,
		);
	}

	const messages = git(repoDir, ["log", "--format=%B", ref], true).stdout;
	const coauthorPattern = /^\s*co-authored-by:\s*(.*?)\s*<([^>]+)>\s*$/gim;
	const badCoauthors = new Set<string>();
	for (const match of messages.matchAll(coauthorPattern)) {
		const email = match[2].trim().toLowerCase();
		if (email && email !== ownerEmail) badCoauthors.add(email);
	}
	if (enforceOwnerHistory && badCoauthors.size > 0) {
		problems.push(`non-owner Co-Authored-By trailers: ${[...badCoauthors].sort().join(", ")}`);
	}

	if (enforceOwnerHistory && upstreamBaseline) {
		const exists = git(repoDir, ["cat-file", "-e", `${upstreamBaseline}^{commit}`], true);
		if (exists.status === 0) {
			const ancestor = git(repoDir, ["merge-base", "--is-ancestor", upstreamBaseline, ref], true);
			if (ancestor.status === 0) {
				problems.push(`upstream baseline ${upstreamBaseline.slice(0, 12)} is still an ancestor of ${ref}`);
			} else if (ancestor.status !== 1) {
				problems.push(`could not test upstream baseline ancestry (git exit ${ancestor.status})`);
			}
		}
	}

	for (const path of requiredPaths) {
		const exists = git(repoDir, ["cat-file", "-e", `${ref}:${path}`], true);
		if (exists.status !== 0) problems.push(`required file missing from ${ref}: ${path}`);
	}

	const tree = git(repoDir, ["rev-parse", `${ref}^{tree}`], true).stdout;
	if (options.expectedTree && tree !== options.expectedTree) {
		problems.push(`tree mismatch: ${tree} != expected ${options.expectedTree}`);
	}

	return {
		ok: problems.length === 0,
		problems,
		commitCount: Number.isFinite(commitCount) ? commitCount : 0,
		root: roots[0],
		tree,
		emails: [...emails].sort(),
	};
}

function argValue(args: string[], flag: string): string | undefined {
	const index = args.indexOf(flag);
	if (index === -1) return undefined;
	const value = args[index + 1];
	return value && !value.startsWith("--") ? value : undefined;
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const ownerEmail = argValue(args, "--owner-email") ?? DEFAULT_OWNER_EMAIL;
	const upstreamBaseline = args.includes("--no-upstream-check")
		? null
		: (argValue(args, "--upstream-baseline") ?? DEFAULT_UPSTREAM_BASELINE);
	const result = checkCleanReleaseHistory({
		ref: argValue(args, "--ref"),
		ownerEmail,
		upstreamBaseline,
		expectedTree: argValue(args, "--expect-tree"),
	});
	const enforceOwnerHistory = readsTwoPointOhLine(process.cwd());
	if (!result.ok) {
		console.error(`Clean release history guard failed${enforceOwnerHistory ? "" : " (1.5 line, advisory)"}:`);
		for (const problem of result.problems) console.error(`  - ${problem}`);
		process.exit(1);
	}
	console.log(
		`Clean release history guard: ${enforceOwnerHistory ? "clean" : "advisory (ADR-0197 moves the rebuild to 2.0)"} (${result.commitCount} commits, root ${
			result.root?.slice(0, 12) ?? "none"
		}, tree ${result.tree?.slice(0, 12) ?? "none"}, owner ${ownerEmail})`,
	);
}
