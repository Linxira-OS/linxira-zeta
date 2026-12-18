#!/usr/bin/env bun
/**
 * Audit and retire local branches with an archived recovery bundle.
 *
 * Usage:
 *   bun scripts/branch-cleanup.ts                      # audit every local branch
 *   bun scripts/branch-cleanup.ts --older-than 30      # dry-run stale candidates
 *   bun scripts/branch-cleanup.ts --apply [--reason "..."] <branch>...
 *   bun scripts/branch-cleanup.ts --apply --older-than 30 [--reason "..."]
 *
 * `--apply` first bundles the unique commits of every selected branch into
 * `~/.zeta/parked-evidence/<date>/branch-cleanup/`, then moves each branch row
 * from `在册分支` to `已退役` in the branch registry and deletes the branch.
 * Branches matching `dev/*`, `park/*`, or `archive/*` need `--include-protected`.
 * A branch checked out in any worktree (including main) is always refused.
 */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..");
const REGISTRY = path.join(ROOT, "document", "agents", "workflow", "branch-registry.md");
const DAY = 86_400;
const PROTECTED = [/^dev\//, /^park\//, /^archive\//];

interface BranchInfo {
	name: string;
	sha: string;
	ageDays: number;
	/** Commits reachable from the branch tip but not from main; 0 means merged. */
	ahead: number;
	protected: boolean;
}

interface Options {
	apply: boolean;
	olderThan: number | undefined;
	includeProtected: boolean;
	reason: string | undefined;
	branches: string[];
}

function git(args: string[]): { status: number; stdout: string; stderr: string } {
	const result = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
	return {
		status: result.status ?? 1,
		stdout: result.stdout ?? "",
		stderr: result.stderr ?? "",
	};
}

function runGit(args: string[]): string {
	const result = git(args);
	if (result.status !== 0) {
		throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim() || `exit ${result.status}`}`);
	}
	return result.stdout.trim();
}

function parseOptions(argv: string[]): Options {
	const options: Options = {
		apply: false,
		olderThan: undefined,
		includeProtected: false,
		reason: undefined,
		branches: [],
	};
	for (let index = 0; index < argv.length; index++) {
		const arg = argv[index];
		if (arg === "--apply") {
			options.apply = true;
		} else if (arg === "--include-protected") {
			options.includeProtected = true;
		} else if (arg === "--reason") {
			const value = argv[++index];
			if (!value) throw new Error("--reason needs a value");
			options.reason = value;
		} else if (arg === "--older-than") {
			const value = Number(argv[++index]);
			if (!Number.isInteger(value) || value < 0) throw new Error("--older-than needs a non-negative integer");
			options.olderThan = value;
		} else if (arg === "--help" || arg === "-h") {
			console.log(
				"Usage: bun scripts/branch-cleanup.ts [--apply] [--older-than <days>] [--include-protected] [--reason <text>] [branch...]",
			);
			process.exit(0);
		} else if (arg.startsWith("-")) {
			throw new Error(`Unknown option: ${arg}`);
		} else {
			options.branches.push(arg);
		}
	}
	return options;
}

function listBranches(): BranchInfo[] {
	const raw = runGit([
		"for-each-ref",
		"--format=%(refname:short)%09%(objectname)%09%(committerdate:unix)",
		"refs/heads",
	]);
	const now = Math.floor(Date.now() / 1000);
	const branches: BranchInfo[] = [];
	for (const line of raw.split("\n")) {
		if (line.trim() === "") continue;
		const [name, sha, stamp] = line.split("\t");
		if (!name || !sha || !stamp) continue;
		const committedAt = Number(stamp);
		const ahead = Number(runGit(["rev-list", "--count", `main..${name}`]));
		branches.push({
			name,
			sha,
			ageDays: Math.floor((now - committedAt) / DAY),
			ahead,
			protected: PROTECTED.some(pattern => pattern.test(name)),
		});
	}
	return branches.sort((a, b) => a.name.localeCompare(b.name));
}

function checkedOutBranches(): Set<string> {
	const out = runGit(["worktree", "list", "--porcelain"]);
	const names = new Set<string>();
	for (const line of out.split("\n")) {
		const match = /^branch refs\/heads\/(.+)$/.exec(line.trim());
		if (match) names.add(match[1]);
	}
	return names;
}

function branchCell(line: string): string | undefined {
	const trimmed = line.trim();
	if (!trimmed.startsWith("|")) return undefined;
	const cells = trimmed.split("|");
	return /^`([^`]+)`/.exec((cells[1] ?? "").trim())?.[1];
}

function updateRegistry(retired: { branch: BranchInfo; reason: string }[], bundleDisplay: string | undefined): void {
	const text = fs.readFileSync(REGISTRY, "utf8");
	const lines = text.split(/\r?\n/);
	const liveStart = lines.findIndex(line => line.startsWith("## 在册分支"));
	const retiredStart = lines.findIndex(line => line.startsWith("## 已退役"));
	if (liveStart === -1 || retiredStart === -1 || retiredStart < liveStart) {
		throw new Error("branch registry is missing 在册分支 / 已退役 sections");
	}
	const names = new Set(retired.map(entry => entry.branch.name));
	const kept = lines.filter((line, index) => {
		if (index < liveStart || index >= retiredStart) return true;
		const name = branchCell(line);
		return name === undefined || !names.has(name);
	});

	const newRetiredStart = kept.findIndex(line => line.startsWith("## 已退役"));
	let sectionEnd = kept.findIndex((line, index) => index > newRetiredStart && line.startsWith("## "));
	if (sectionEnd === -1) sectionEnd = kept.length;
	let insertAt = newRetiredStart;
	for (let index = newRetiredStart; index < sectionEnd; index++) {
		if (kept[index]?.trim().startsWith("|")) insertAt = index + 1;
	}
	if (insertAt === newRetiredStart) {
		const headingEnd = newRetiredStart + 1;
		kept.splice(headingEnd, 0, "| 分支 | SHA | 退役日期 | 原因 |", "|---|---|---|---|");
		insertAt = headingEnd + 2;
	}
	const date = new Date().toISOString().slice(0, 10);
	const rows = retired.map(({ branch, reason }) => {
		const bundle = branch.ahead > 0 && bundleDisplay ? `；branch bundle \`${bundleDisplay}\`` : "";
		const safeReason = reason.replace(/\|/g, "\\|");
		return `| \`${branch.name}\` | \`${branch.sha}\` | ${date} | ${safeReason}${bundle} |`;
	});
	kept.splice(insertAt, 0, ...rows);
	fs.writeFileSync(REGISTRY, kept.join("\n"));
}

function printAudit(branches: BranchInfo[], olderThan: number | undefined): void {
	if (branches.length === 0) {
		console.log("branch-cleanup: no local branches besides main");
		return;
	}
	for (const branch of branches) {
		const status = branch.ahead === 0 ? "merged" : `unique(${branch.ahead})`;
		const protectedMark = branch.protected ? " protected" : "";
		const stale = olderThan !== undefined && branch.ageDays > olderThan ? " STALE" : "";
		console.log(`${branch.name}\t${branch.sha.slice(0, 10)}\t${branch.ageDays}d\t${status}${protectedMark}${stale}`);
	}
	console.log(`branch-cleanup: ${branches.length} local branch(es) besides main`);
}

function main(): void {
	const options = parseOptions(process.argv.slice(2));
	const all = listBranches();
	const byName = new Map(all.map(branch => [branch.name, branch]));

	if (!options.apply && options.branches.length === 0 && options.olderThan === undefined) {
		printAudit(all, undefined);
		return;
	}

	let selected: BranchInfo[];
	if (options.branches.length > 0) {
		selected = options.branches.map(name => {
			if (name === "main") throw new Error("main cannot be retired");
			const branch = byName.get(name);
			if (!branch) throw new Error(`local branch not found: ${name}`);
			return branch;
		});
	} else if (options.olderThan !== undefined) {
		const olderThan = options.olderThan;
		selected = all.filter(branch => branch.ageDays > olderThan);
	} else {
		throw new Error("--apply needs branch names or --older-than <days>");
	}

	const protectedSkipped = selected.filter(branch => branch.protected && !options.includeProtected);
	if (protectedSkipped.length > 0) {
		throw new Error(
			`refusing protected branch(es) without --include-protected: ${protectedSkipped.map(b => b.name).join(", ")}`,
		);
	}

	if (!options.apply) {
		for (const branch of selected) {
			const status = branch.ahead === 0 ? "merged" : `unique(${branch.ahead})`;
			console.log(`${branch.name}\t${branch.sha.slice(0, 10)}\t${branch.ageDays}d\t${status}\tWOULD RETIRE`);
		}
		console.log(`branch-cleanup: ${selected.length} selected (dry run; pass --apply to retire)`);
		return;
	}

	const checkedOut = checkedOutBranches();
	const blocked = selected.filter(branch => checkedOut.has(branch.name));
	if (blocked.length > 0) {
		throw new Error(`branch(es) checked out in a worktree: ${blocked.map(b => b.name).join(", ")}`);
	}

	const date = new Date().toISOString().slice(0, 10);
	const evidenceDir = path.join(os.homedir(), ".zeta", "parked-evidence", date, "branch-cleanup");
	let bundleDisplay: string | undefined;
	const withUnique = selected.filter(branch => branch.ahead > 0);
	if (withUnique.length > 0) {
		fs.mkdirSync(evidenceDir, { recursive: true });
		let bundlePath = path.join(evidenceDir, "branches.bundle");
		for (let suffix = 2; fs.existsSync(bundlePath); suffix++) {
			bundlePath = path.join(evidenceDir, `branches-${suffix}.bundle`);
		}
		runGit([
			"bundle",
			"create",
			bundlePath,
			...withUnique.map(branch => `refs/heads/${branch.name}`),
			"^refs/heads/main",
		]);
		bundleDisplay = bundlePath.replace(/\\/g, "/");
	}

	const retired: { branch: BranchInfo; reason: string }[] = [];
	const failures: string[] = [];
	for (const branch of selected) {
		const result = git(["branch", "-D", "--", branch.name]);
		if (result.status !== 0) {
			failures.push(`${branch.name}: ${result.stderr.trim() || `exit ${result.status}`}`);
			continue;
		}
		console.log(`retired ${branch.name} (${branch.sha.slice(0, 10)})`);
		retired.push({
			branch,
			reason:
				options.reason ?? (branch.ahead === 0 ? "已合入 main（ancestor 校验）" : "审计确认已被主线取代/不再需要"),
		});
	}
	if (retired.length > 0) updateRegistry(retired, bundleDisplay);
	if (bundleDisplay) console.log(`archived unique commits: ${bundleDisplay}`);
	if (failures.length > 0) {
		for (const failure of failures) console.error(`  ✗ ${failure}`);
		process.exit(1);
	}
	console.log(`branch-cleanup: retired ${retired.length} branch(es)`);
}

try {
	main();
} catch (error) {
	console.error(`branch-cleanup: ${error instanceof Error ? error.message : String(error)}`);
	process.exit(1);
}
