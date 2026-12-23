/**
 * Git workspace post-turn audit regressions (D9):
 *
 * - a file that was already dirty before the turn and is modified again is
 *   detected by content hash; reverting restores only the turn's delta and
 *   preserves the pre-turn dirty bytes;
 * - a turn that commits an out-of-scope change is detected via HEAD diff and
 *   undone even though `git status` is clean afterwards.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { TeamCatalogMarker } from "../../src/team/catalog";
import { buildTeamWorkerScope } from "../../src/team/scope";
import { auditAndRevertTeamTurn, captureTeamWorkspaceSnapshot } from "../../src/team/workspace";

function catalog(): TeamCatalogMarker {
	return {
		schemaVersion: 2,
		kind: "team",
		teamId: "linxira",
		name: "Linxira",
		projects: [
			{
				id: "zeta",
				name: "zeta",
				kind: "git",
				root: "repos/zeta",
				modules: [
					{ id: "cli", paths: ["packages/coding-agent/**"] },
					{ id: "terminal", paths: ["terminal/**"] },
				],
			},
		],
		roles: [
			{
				id: "registry",
				purpose: "registry",
				lifecycle: "resident",
				scopes: [{ projectId: "zeta", modules: ["cli"] }],
				write: true,
			},
		],
		policy: {
			defaultLifecycle: "ephemeral",
			maxResidents: 4,
			allowCrossProjectRead: true,
			requireModuleScope: true,
		},
	};
}

async function git(dir: string, args: string[]): Promise<string> {
	const child = Bun.spawn(["git", ...args], { cwd: dir, stdout: "pipe", stderr: "pipe" });
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	if (code !== 0) throw new Error(`git ${args.join(" ")} failed: ${stderr || stdout}`);
	return stdout.trim();
}

describe("Team git workspace audit regressions", () => {
	let root: string;
	let teamRoot: string;
	let repoRoot: string;
	let scope: ReturnType<typeof buildTeamWorkerScope>;

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-team-git-audit-"));
		teamRoot = path.join(root, "team");
		repoRoot = path.join(teamRoot, "repos", "zeta");
		await fs.mkdir(path.join(repoRoot, "terminal"), { recursive: true });
		await fs.mkdir(path.join(repoRoot, "packages/coding-agent"), { recursive: true });
		await git(repoRoot, ["init", "-q", "-b", "main"]);
		await fs.writeFile(path.join(repoRoot, "terminal/leak.tsx"), "base\n", "utf8");
		await fs.writeFile(path.join(repoRoot, "packages/coding-agent/a.ts"), "export const a = 1;\n", "utf8");
		await git(repoRoot, ["add", "."]);
		await git(repoRoot, ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-qm", "init"]);
		const marker = catalog();
		const role = marker.roles.find(entry => entry.id === "registry")!;
		scope = buildTeamWorkerScope({
			teamRoot,
			catalog: marker,
			role,
			projectId: "zeta",
			workspaceRoot: repoRoot,
		});
	});

	afterEach(async () => {
		await fs.rm(root, { recursive: true, force: true });
	});

	test("D9 pre-dirty out-of-scope file modified again is detected and reverts only the turn delta", async () => {
		// Pre-turn dirty change outside the module (tracked, unstaged).
		const leak = path.join(repoRoot, "terminal/leak.tsx");
		await fs.writeFile(leak, "pre-turn dirty\n", "utf8");
		const before = await captureTeamWorkspaceSnapshot(scope);
		// Worker modifies the already-dirty file again: git status stays ` M`.
		await fs.writeFile(leak, "worker edit\n", "utf8");
		await fs.writeFile(path.join(repoRoot, "packages/coding-agent/a.ts"), "export const a = 2;\n", "utf8");
		const report = await auditAndRevertTeamTurn(scope, before);
		expect(report.violations).toEqual(["terminal/leak.tsx"]);
		expect(report.reverted).toEqual(["terminal/leak.tsx"]);
		expect(await fs.readFile(leak, "utf8")).toBe("pre-turn dirty\n");
		expect(await fs.readFile(path.join(repoRoot, "packages/coding-agent/a.ts"), "utf8")).toContain("a = 2");
	});

	test("D9 pre-dirty untracked out-of-scope file preserves pre-turn bytes", async () => {
		const leak = path.join(repoRoot, "terminal/untracked.txt");
		await fs.writeFile(leak, "pre-turn untracked\n", "utf8");
		const before = await captureTeamWorkspaceSnapshot(scope);
		await fs.writeFile(leak, "worker edit\n", "utf8");
		const report = await auditAndRevertTeamTurn(scope, before);
		expect(report.violations).toEqual(["terminal/untracked.txt"]);
		expect(report.reverted).toEqual(["terminal/untracked.txt"]);
		expect(await fs.readFile(leak, "utf8")).toBe("pre-turn untracked\n");
	});

	test("D9 out-of-scope change hidden by a commit is detected and reverted", async () => {
		const before = await captureTeamWorkspaceSnapshot(scope);
		const headBefore = await git(repoRoot, ["rev-parse", "HEAD"]);
		await fs.writeFile(path.join(repoRoot, "terminal/leak.tsx"), "committed leak\n", "utf8");
		await git(repoRoot, ["add", "terminal/leak.tsx"]);
		await git(repoRoot, ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-qm", "leak"]);
		expect(await git(repoRoot, ["status", "--porcelain"])).toBe("");
		const report = await auditAndRevertTeamTurn(scope, before);
		expect(report.violations).toEqual(["terminal/leak.tsx"]);
		expect(report.reverted).toEqual(["terminal/leak.tsx"]);
		expect((await fs.readFile(path.join(repoRoot, "terminal/leak.tsx"), "utf8")).replace(/\r\n/g, "\n")).toBe(
			"base\n",
		);
		expect(await git(repoRoot, ["rev-parse", "HEAD"])).toBe(headBefore);
	});
});
