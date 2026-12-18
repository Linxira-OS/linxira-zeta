#!/usr/bin/env bun
/**
 * Rebuild the default branch as an owner-only Zeta history (ADR-0161).
 *
 * The tool creates new commit objects only; it does not move refs or touch the
 * worktree. `--mapping-out` writes the old->new SHA map for audit.
 *
 * Algorithm:
 * 1. Create a single root import commit from the upstream baseline snapshot.
 * 2. Walk the predecessor range in topological order.
 * 3. Retain commits whose author is in the owner-confirmed Zeta identity set;
 *    preserve every retained commit's tree, message and dates, normalize its
 *    author/committer to the owner, and drop non-owner Co-Authored-By trailers.
 * 4. Excluded commits are not rewritten; their nearest retained ancestors (or
 *    the root snapshot) become the parents of retained descendants.
 * 5. Verify the rebuilt tip tree equals the source tree.
 *
 * The stream is imported by one `git fast-import` process, so thousands of
 * commits do not pay one subprocess spawn per commit.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const OWNER_NAME = "BOHUYESHAN-APB";
export const OWNER_EMAIL = "65199880+BOHUYESHAN-APB@users.noreply.github.com";
export const DEFAULT_RANGE_BASE = "v19.3.0";
export const DEFAULT_SNAPSHOT_BASE = "856d9375e08dfe79d5e7470e8b92840f1eae772a";

/**
 * Owner-confirmed Zeta identities in the predecessor range. Upstream/external
 * authors (the-snowpear, kenny0331, Pengjie Zhou, oliclice) are intentionally
 * absent and stay only in the archive branch.
 */
export const DEFAULT_ALLOWED_EMAILS = [
	"65199880+bohuyeshan-apb@users.noreply.github.com",
	"bohuyeshan@gmail.com",
	"bohuyeshan-apb@users.noreply.github.com",
	"etpau@users.noreply.github.com",
	"zeta@local",
	"agent@zeta.local",
	"zeta-bot@example.invalid",
	"bot@linxira.org",
	"omp@local",
	"omp@localhost",
	"agent@local",
	"dev@linxira-os.local",
	"dev@zeta.local",
	"noreply@example.com",
	"41898282+github-actions[bot]@users.noreply.github.com",
	"agent@localhost",
	"zwork@local",
	"dev@linxira.local",
	"bot@zeta.local",
	"agent@linxira.local",
	"zeta@linxira-os.github.io",
	"lifecycle@local",
	"p1@zeta.local",
	"fix@zeta.local",
	"dev@linxira.os",
	"admin@linxira.org",
	"context-ring@zeta.local",
] as const;

interface GitOutput {
	status: number;
	stdout: Buffer;
	stderr: string;
}

interface RawCommit {
	tree: string;
	authorEmail: string;
	authorDate: string;
	committerEmail: string;
	committerDate: string;
	message: string;
}

interface RevRow {
	sha: string;
	parents: string[];
}

export interface RebuildSummary {
	source: string;
	sourceTree: string;
	snapshotBase: string;
	snapshotTree: string;
	root: string;
	newHead: string;
	newTree: string;
	retainedCommits: number;
	excludedCommits: number;
	excludedAuthors: Record<string, number>;
}

function gitRaw(
	args: string[],
	options: { cwd?: string; input?: string | Buffer; env?: Record<string, string | undefined> } = {},
): GitOutput {
	const result = spawnSync("git", args, {
		cwd: options.cwd,
		input: options.input,
		env: options.env,
		maxBuffer: 512 * 1024 * 1024,
		encoding: null,
	});
	if (result.error) throw result.error;
	return {
		status: result.status ?? 1,
		stdout: Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.from(result.stdout ?? ""),
		stderr: Buffer.isBuffer(result.stderr) ? result.stderr.toString("utf8") : String(result.stderr ?? ""),
	};
}

function gitText(
	args: string[],
	options: {
		cwd?: string;
		input?: string | Buffer;
		env?: Record<string, string | undefined>;
		allowFail?: boolean;
	} = {},
): string {
	const result = gitRaw(args, options);
	if (result.status !== 0 && !options.allowFail) {
		throw new Error(`git ${args.join(" ")} failed (${result.status}): ${result.stderr.trim()}`);
	}
	return result.stdout.toString("utf8").trim();
}

function parseRawCommit(sha: string, body: Buffer): RawCommit {
	const text = body.toString("utf8");
	const split = text.indexOf("\n\n");
	const headers = split === -1 ? text : text.slice(0, split);
	const message = split === -1 ? "" : text.slice(split + 2);
	const tree = /^tree ([0-9a-f]{40})$/m.exec(headers)?.[1];
	const author = /^author (.+?) <([^>]+)> (\d+ [+-]\d{4})$/m.exec(headers);
	const committer = /^committer (.+?) <([^>]+)> (\d+ [+-]\d{4})$/m.exec(headers);
	if (!tree || !author || !committer) {
		throw new Error(`cannot parse commit ${sha}`);
	}
	return {
		tree,
		authorEmail: author[2].toLowerCase(),
		authorDate: author[3],
		committerEmail: committer[2].toLowerCase(),
		committerDate: committer[3],
		message,
	};
}

function readCommits(cwd: string, shas: string[]): Map<string, RawCommit> {
	const result = gitRaw(["cat-file", "--batch"], { cwd, input: `${shas.join("\n")}\n` });
	if (result.status !== 0) throw new Error(`git cat-file --batch failed: ${result.stderr}`);
	const commits = new Map<string, RawCommit>();
	let offset = 0;
	for (const sha of shas) {
		const newline = result.stdout.indexOf(0x0a, offset);
		if (newline === -1) throw new Error(`truncated cat-file output at ${sha}`);
		const header = result.stdout.subarray(offset, newline).toString("utf8");
		offset = newline + 1;
		const [actualSha, type, sizeText] = header.split(" ");
		if (actualSha !== sha || type !== "commit") throw new Error(`unexpected cat-file header: ${header}`);
		const size = Number.parseInt(sizeText ?? "", 10);
		if (!Number.isFinite(size)) throw new Error(`invalid cat-file size: ${header}`);
		const body = result.stdout.subarray(offset, offset + size);
		offset += size;
		if (result.stdout[offset] === 0x0a) offset += 1;
		commits.set(sha, parseRawCommit(sha, body));
	}
	return commits;
}

function sanitizeMessage(message: string, ownerEmail: string): string {
	const owner = ownerEmail.toLowerCase();
	const lines = message.split("\n").filter(line => {
		const match = /^\s*co-authored-by:\s*(.*?)\s*<([^>]+)>\s*$/i.exec(line);
		if (!match) return true;
		return match[2].trim().toLowerCase() === owner;
	});
	const cleaned = lines.join("\n");
	return cleaned.endsWith("\n") ? cleaned : `${cleaned}\n`;
}

function fastImportCommit(
	parts: string[],
	mark: number,
	tree: string,
	parents: number[],
	message: string,
	authorDate: string,
	committerDate: string,
	ownerName: string,
	ownerEmail: string,
): void {
	parts.push(`commit refs/zeta-clean/import\n`);
	parts.push(`mark :${mark}\n`);
	parts.push(`author ${ownerName} <${ownerEmail}> ${authorDate}\n`);
	parts.push(`committer ${ownerName} <${ownerEmail}> ${committerDate}\n`);
	parts.push(`data ${Buffer.byteLength(message, "utf8")}\n${message}`);
	if (parents.length > 0) parts.push(`from :${parents[0]}\n`);
	for (const parent of parents.slice(1)) parts.push(`merge :${parent}\n`);
	parts.push(`M 040000 ${tree} ""\n`);
}

function argValue(args: string[], flag: string): string | undefined {
	const index = args.indexOf(flag);
	if (index === -1) return undefined;
	const value = args[index + 1];
	return value && !value.startsWith("--") ? value : undefined;
}

export function rebuildCleanReleaseHistory(
	options: {
		cwd?: string;
		source?: string;
		rangeBase?: string;
		snapshotBase?: string;
		ownerName?: string;
		ownerEmail?: string;
		mappingOut?: string;
	} = {},
): RebuildSummary {
	const cwd = resolve(options.cwd ?? process.cwd());
	const sourceRef = options.source ?? "HEAD";
	const rangeBase = options.rangeBase ?? DEFAULT_RANGE_BASE;
	const snapshotBase = options.snapshotBase ?? DEFAULT_SNAPSHOT_BASE;
	const ownerName = options.ownerName ?? OWNER_NAME;
	const ownerEmail = options.ownerEmail ?? OWNER_EMAIL;
	const allowed = new Set<string>(DEFAULT_ALLOWED_EMAILS);

	const source = gitText(["rev-parse", "--verify", `${sourceRef}^{commit}`], { cwd });
	const sourceTree = gitText(["rev-parse", `${source}^{tree}`], { cwd });
	const snapshotTree = gitText(["rev-parse", `${snapshotBase}^{tree}`], { cwd });
	const baseAncestor = gitRaw(["merge-base", "--is-ancestor", snapshotBase, source], { cwd });
	if (baseAncestor.status !== 0) {
		throw new Error(`snapshot base ${snapshotBase} is not an ancestor of ${source}`);
	}

	const rows: RevRow[] = gitText(["rev-list", "--topo-order", "--reverse", "--parents", `${rangeBase}..${source}`], {
		cwd,
	})
		.split(/\r?\n/)
		.filter(Boolean)
		.map(line => {
			const [sha, ...parents] = line.split(" ");
			return { sha, parents };
		});
	if (rows.length === 0) throw new Error(`range ${rangeBase}..${source} is empty`);

	const raws = readCommits(
		cwd,
		rows.map(row => row.sha),
	);
	const parts: string[] = [];
	const rootAuthorDate = `${gitText(["show", "-s", "--format=%ct", snapshotBase], { cwd })} +0000`;
	const rootMessage = [
		"chore: establish owner-only clean release history",
		"",
		`Root snapshot of upstream commit ${snapshotBase} for Zeta's clean release`,
		"(ADR-0161). Upstream copyright and license notices remain in LICENSE,",
		"NOTICE, THIRD-PARTY-NOTICES.txt and the vendored license files. The",
		"complete predecessor history is preserved on archive/upstream-pre-2.0.",
		"",
	].join("\n");
	fastImportCommit(parts, 1, snapshotTree, [], rootMessage, rootAuthorDate, rootAuthorDate, ownerName, ownerEmail);

	const effective = new Map<string, number[]>();
	const mappingMarks: Record<string, number> = {};
	const excludedAuthors: Record<string, number> = {};
	let retainedCommits = 0;
	let excludedCommits = 0;
	let nextMark = 2;
	let newHeadMark: number | undefined;

	for (const row of rows) {
		const raw = raws.get(row.sha);
		if (!raw) throw new Error(`missing parsed commit ${row.sha}`);
		const nearest: number[] = [];
		const seen = new Set<number>();
		for (const parent of row.parents) {
			for (const mapped of effective.get(parent) ?? []) {
				if (!seen.has(mapped)) {
					seen.add(mapped);
					nearest.push(mapped);
				}
			}
		}
		if (allowed.has(raw.authorEmail)) {
			let parents = nearest;
			if (parents.length === 0) {
				parents = [1];
			} else if (parents.length > 1) {
				parents = parents.filter(parent => parent !== 1);
			}
			const mark = nextMark++;
			fastImportCommit(
				parts,
				mark,
				raw.tree,
				parents,
				sanitizeMessage(raw.message, ownerEmail),
				raw.authorDate,
				raw.committerDate,
				ownerName,
				ownerEmail,
			);
			effective.set(row.sha, [mark]);
			mappingMarks[row.sha] = mark;
			retainedCommits += 1;
			if (row.sha === source) newHeadMark = mark;
		} else {
			effective.set(row.sha, nearest);
			excludedCommits += 1;
			excludedAuthors[raw.authorEmail] = (excludedAuthors[raw.authorEmail] ?? 0) + 1;
		}
	}

	if (newHeadMark === undefined) {
		throw new Error(`source commit ${source} was not retained; check the identity allowlist`);
	}

	const tempDir = mkdtempSync(join(tmpdir(), "zeta-clean-history-"));
	const marksPath = join(tempDir, "marks.txt");
	const tempRef = "refs/zeta-clean/import";
	const exportedMarks = new Map<number, string>();
	let newHead = "";
	let rootSha = "";
	try {
		const result = gitRaw(["fast-import", "--quiet", `--export-marks=${marksPath}`], {
			cwd,
			input: Buffer.from(parts.join(""), "utf8"),
		});
		if (result.status !== 0) throw new Error(`git fast-import failed: ${result.stderr.trim()}`);

		for (const line of readFileSync(marksPath, "utf8").split(/\r?\n/)) {
			const match = /^:(\d+) ([0-9a-f]{40})$/.exec(line.trim());
			if (match) exportedMarks.set(Number.parseInt(match[1], 10), match[2]);
		}
		const root = exportedMarks.get(1);
		const head = exportedMarks.get(newHeadMark);
		if (!root || !head) throw new Error("fast-import did not export the root/head marks");
		rootSha = root;
		newHead = head;

		const newTree = gitText(["rev-parse", `${newHead}^{tree}`], { cwd });
		if (newTree !== sourceTree) {
			throw new Error(`rebuilt tree mismatch: ${newTree} != ${sourceTree}`);
		}
	} finally {
		rmSync(tempDir, { recursive: true, force: true });
		gitRaw(["update-ref", "-d", tempRef], { cwd });
	}

	const summary: RebuildSummary = {
		source,
		sourceTree,
		snapshotBase,
		snapshotTree,
		root: rootSha,
		newHead,
		newTree: sourceTree,
		retainedCommits,
		excludedCommits,
		excludedAuthors,
	};
	if (options.mappingOut) {
		const mapping: Record<string, string> = {};
		for (const [oldSha, mark] of Object.entries(mappingMarks)) {
			const newSha = exportedMarks.get(mark);
			if (newSha) mapping[oldSha] = newSha;
		}
		writeFileSync(
			resolve(cwd, options.mappingOut),
			JSON.stringify({ ...summary, commits: mapping }, null, 2),
			"utf8",
		);
	}
	return summary;
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const summary = rebuildCleanReleaseHistory({
		source: argValue(args, "--source"),
		rangeBase: argValue(args, "--range-base"),
		snapshotBase: argValue(args, "--snapshot-base"),
		ownerName: argValue(args, "--owner-name"),
		ownerEmail: argValue(args, "--owner-email"),
		mappingOut: argValue(args, "--mapping-out"),
	});
	console.log(JSON.stringify(summary, null, 2));
}
