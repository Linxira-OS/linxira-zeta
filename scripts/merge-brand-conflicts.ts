#!/usr/bin/env bun
/**
 * Resolve only brand/package-scope conflicts in an in-progress git merge.
 *
 * A conflict is auto-resolvable when normalizing the Zeta side back to the
 * upstream vocabulary makes it byte-identical to the merge base. In that case
 * the Zeta side changed only names, not behavior; take the upstream side and
 * re-apply the Zeta names. Every other conflict is left untouched.
 *
 * Usage:
 *   bun scripts/merge-brand-conflicts.ts --dry
 *   bun scripts/merge-brand-conflicts.ts
 */
import { $ } from "bun";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

type Pair = readonly [upstream: string, zeta: string];

/** Longest/most-specific first; `@linxiraos` is the fallback scope. */
const PAIRS: readonly Pair[] = [
	["@oh-my-pi/pi-utils", "@linxiraos/pi-utils"],
	["@oh-my-pi/pi-tui", "@linxiraos/pi-tui"],
	["@oh-my-pi/pi-wire", "@linxiraos/pi-wire"],
	["@oh-my-pi/pi-ai", "@linxiraos/pi-ai"],
	["@oh-my-pi/pi-agent-core", "@linxiraos/pi-agent-core"],
	["@oh-my-pi/pi-catalog", "@linxiraos/pi-catalog"],
	["@oh-my-pi/pi-natives", "@linxiraos/pi-natives"],
	["@oh-my-pi/pi-mnemopi", "@linxiraos/pi-mnemopi"],
	["@oh-my-pi/pi-stats", "@linxiraos/pi-stats"],
	["@oh-my-pi/pi-channels", "@linxiraos/pi-channels"],
	["@oh-my-pi/pi-messenger", "@linxiraos/pi-messenger"],
	["@oh-my-pi/omptype", "@linxiraos/zeta-schema"],
	["@oh-my-pi/snapcompact", "@linxiraos/zeta-compact"],
	["@oh-my-pi/omp", "@linxiraos/zeta"],
	["@oh-my-pi", "@linxiraos"],
	[".omp", ".zeta"],
	["omp://", "zeta://"],
	["OMP_", "ZETA_"],
];

const WORD_OMP = /\bomp\b/g;

function normalize(text: string): string {
	let out = text;
	for (const [upstream, zeta] of PAIRS) out = out.replaceAll(zeta, upstream);
	return out;
}

function denormalize(text: string): string {
	let out = text;
	for (const [upstream, zeta] of PAIRS) out = out.replaceAll(upstream, zeta);
	// Only the command word, never a substring of a normal identifier or prose word.
	return out.replace(WORD_OMP, "zetacode");
}

async function show(stage: 1 | 2 | 3, file: string): Promise<string | undefined> {
	const result = await $`git show ${`:${stage}:${file}`}`.quiet().nothrow();
	return result.exitCode === 0 ? result.text() : undefined;
}

/**
 * Normalized three-way merge for a conflict that is not brand-only at the
 * whole-file level. Normalize the Zeta side and base before merge-file, then
 * restore the Zeta spelling in a clean result. A non-zero exit is a real
 * semantic conflict and is deliberately left to the operator.
 */
async function normalizedMerge(file: string, base: string, ours: string, theirs: string): Promise<string | undefined> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-merge-"));
	try {
		const [basePath, oursPath, theirsPath] = [
			path.join(dir, "base"),
			path.join(dir, "ours"),
			path.join(dir, "theirs"),
		];
		await Promise.all([
			fs.writeFile(basePath, normalize(base)),
			fs.writeFile(oursPath, normalize(ours)),
			fs.writeFile(theirsPath, theirs),
		]);
		const result = await $`git merge-file -p ${oursPath} ${basePath} ${theirsPath}`.quiet().nothrow();
		return result.exitCode === 0 ? denormalize(result.text()) : undefined;
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
}

async function main(): Promise<void> {
	const dry = process.argv.includes("--dry");
	const listed = await $`git diff --name-only --diff-filter=U -z`.quiet().nothrow();
	if (listed.exitCode !== 0) throw new Error("not inside a conflicted merge");
	const paths = listed.text().split("\0").filter(Boolean);
	const resolved: string[] = [];
	const merged: string[] = [];
	const remaining: string[] = [];

	for (const path of paths) {
		const [base, ours, theirs] = await Promise.all([show(1, path), show(2, path), show(3, path)]);
		if (ours === undefined || theirs === undefined) {
			remaining.push(path);
			continue;
		}
		if (normalize(ours) !== base) {
			if (dry) {
				const probe = await normalizedMerge(path, base, ours, theirs);
				if (probe !== undefined) merged.push(path);
				else remaining.push(path);
				continue;
			}
			const probe = await normalizedMerge(path, base, ours, theirs);
			if (probe !== undefined) {
				await Bun.write(path, probe);
				await $`git add -- ${path}`;
				merged.push(path);
			} else {
				remaining.push(path);
			}
			continue;
		}
		if (dry) {
			resolved.push(path);
			continue;
		}
		const checkout = await $`git checkout --theirs -- ${path}`.quiet().nothrow();
		if (checkout.exitCode !== 0) {
			remaining.push(path);
			continue;
		}
		const file = Bun.file(path);
		if (!(await file.exists())) {
			remaining.push(path);
			continue;
		}
		await Bun.write(path, denormalize(await file.text()));
		await $`git add -- ${path}`;
		resolved.push(path);
	}

	console.log(`brand-only: ${resolved.length}${dry ? " (dry run)" : ""}`);
	for (const path of resolved) console.log(`  ${path}`);
	console.log(`normalized 3-way: ${merged.length}${dry ? " (dry run)" : ""}`);
	for (const path of merged) console.log(`  ${path}`);
	console.log(`remaining: ${remaining.length}`);
	for (const path of remaining) console.log(`  ! ${path}`);
}

await main();
