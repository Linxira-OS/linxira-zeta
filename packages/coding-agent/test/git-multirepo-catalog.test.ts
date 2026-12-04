import { afterEach, describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { GitModel } from "../src/cli/git-tui/state";
import {
	chooseGitTarget,
	formatGitTargetRow,
	GitCatalogCache,
	type GitTarget,
	gitTargetKindLabel,
	loadGitCommitPage,
	loadGitTargetRows,
	loadGitTargetSummary,
	loadTeamGitCatalog,
	resolveGitTargets,
	resolveTeamGitTargets,
} from "../src/team/git-catalog";
import { engineerRowId, pmRowId, TeamDb, worktreeRowId } from "../src/team/db";
import { writeTeamMarker } from "../src/team/paths";

let tempRoot = "";

afterEach(() => {
	if (tempRoot) fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
	tempRoot = "";
});

function workspace(name: string): string {
	tempRoot = tempRoot || fs.mkdtempSync(path.join(os.tmpdir(), "zeta-git-catalog-"));
	const dir = path.join(tempRoot, name);
	fs.mkdirSync(dir, { recursive: true });
	return dir;
}

function git(cwd: string, ...args: string[]): string {
	return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function makeRepo(dir: string, files: Record<string, string> = { "tracked.txt": "one\n" }): string {
	fs.mkdirSync(dir, { recursive: true });
	execFileSync("git", ["init", "-b", "main", dir], { stdio: "ignore" });
	git(dir, "config", "user.email", "test@example.invalid");
	git(dir, "config", "user.name", "Test");
	for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text, "utf8");
	git(dir, "add", "-A");
	git(dir, "commit", "-m", "initial");
	return dir;
}

function targetFor(checkoutPath: string): GitTarget {
	return { path: checkoutPath, name: path.basename(checkoutPath), kind: "checkout", readOnly: false };
}

describe("resolveGitTargets", () => {
	it("finds one direct child repository from a non-git workspace", async () => {
		const root = workspace("one-child");
		const repo = makeRepo(path.join(root, "only"));

		const discovery = await resolveGitTargets({ cwd: root });

		expect(discovery.source).toBe("child-repos");
		expect(discovery.team).toBeNull();
		expect(discovery.targets).toEqual([{ path: repo, name: "only", kind: "checkout", readOnly: false }]);
	});

	it("lists multiple direct child repositories in name order", async () => {
		const root = workspace("many-children");
		makeRepo(path.join(root, "beta"));
		makeRepo(path.join(root, "alpha"));

		const discovery = await resolveGitTargets({ cwd: root });

		expect(discovery.source).toBe("child-repos");
		expect(discovery.targets.map(target => target.name)).toEqual(["alpha", "beta"]);
		expect(discovery.truncated).toBe(false);
	});

	it("caps the candidate list and reports truncation", async () => {
		const root = workspace("capped");
		makeRepo(path.join(root, "alpha"));
		makeRepo(path.join(root, "beta"));
		makeRepo(path.join(root, "gamma"));

		const discovery = await resolveGitTargets({ cwd: root, maxTargets: 2 });

		expect(discovery.targets).toHaveLength(2);
		expect(discovery.truncated).toBe(true);
	});

	it("discovers a grouped checkout one level down but not a deeper one", async () => {
		const root = workspace("nested");
		makeRepo(path.join(root, "group", "inner"));
		makeRepo(path.join(root, "group", "deep", "inner2"));

		const discovery = await resolveGitTargets({ cwd: root });

		expect(discovery.source).toBe("child-repos");
		expect(discovery.targets.map(target => target.name)).toEqual(["group/inner"]);
	});

	it("reports a submodule-style direct child as an explicit submodule row", async () => {
		const root = workspace("submodule-workspace");
		const checkout = path.join(root, "sub");
		const gitDir = path.join(tempRoot!, "store", "modules", "sub");
		fs.mkdirSync(path.dirname(gitDir), { recursive: true });
		fs.mkdirSync(checkout, { recursive: true });
		execFileSync("git", ["init", "-b", "main", `--separate-git-dir=${gitDir}`, checkout], { stdio: "ignore" });
		git(checkout, "config", "user.email", "test@example.invalid");
		git(checkout, "config", "user.name", "Test");
		fs.writeFileSync(path.join(checkout, "tracked.txt"), "one\n", "utf8");
		git(checkout, "add", "-A");
		git(checkout, "commit", "-m", "initial");

		const discovery = await resolveGitTargets({ cwd: root });

		expect(discovery.targets).toHaveLength(1);
		expect(discovery.targets[0]?.submodule).toBe(true);
		expect(gitTargetKindLabel(discovery.targets[0]!)).toBe("submodule");
	});
});

describe("Team workspace catalog", () => {
	async function teamFixture(): Promise<{ teamRoot: string; base: string; worktree: string; dbPath: string }> {
		const teamRoot = workspace("team");
		fs.mkdirSync(path.join(teamRoot, ".zeta"), { recursive: true });
		await writeTeamMarker(teamRoot, { schemaVersion: 1, kind: "team", teamId: "team-1", name: "Acme" });
		const base = makeRepo(path.join(teamRoot, "repos", "api"));
		const worktree = path.join(teamRoot, "worktrees", "api", "pm", "eng", "home");
		fs.mkdirSync(path.dirname(worktree), { recursive: true });
		execFileSync("git", ["-C", base, "worktree", "add", "-b", "feature", worktree, "HEAD"], { stdio: "ignore" });
		const dbPath = path.join(tempRoot!, "team.db");
		const db = new TeamDb(dbPath);
		try {
			db.insertTeam({ id: "team-1", name: "Acme", rootPath: teamRoot, createdAt: 1 });
			db.insertRepo({
				id: "team-1:api",
				teamId: "team-1",
				name: "api",
				basePath: base,
				remoteUrl: null,
				defaultBranch: "main",
				createdAt: 1,
			});
			db.insertPm({
				id: pmRowId("team-1", "pm"),
				teamId: "team-1",
				name: "pm",
				workspacePath: path.join(teamRoot, "pms", "pm"),
				createdAt: 1,
			});
			db.insertEngineer({
				id: engineerRowId("team-1", "pm", "eng"),
				teamId: "team-1",
				pmId: pmRowId("team-1", "pm"),
				name: "eng",
				execution: "normal",
				createdAt: 1,
			});
			db.insertWorktree({
				id: worktreeRowId("team-1", "api", "pm", "eng", "home", "home"),
				teamId: "team-1",
				repoId: "team-1:api",
				pmId: pmRowId("team-1", "pm"),
				engineerId: engineerRowId("team-1", "pm", "eng"),
				kind: "home",
				name: "home",
				path: worktree,
				branch: "feature",
				baseBranch: "main",
				createdAt: 1,
			});
		} finally {
			db.close();
		}
		return { teamRoot, base, worktree, dbPath };
	}

	it("enumerates Team base repositories and worktrees", async () => {
		const fixture = await teamFixture();

		const discovery = await resolveGitTargets({ cwd: fixture.teamRoot, teamDbPath: fixture.dbPath });

		expect(discovery.source).toBe("team");
		expect(discovery.team?.teamId).toBe("team-1");
		expect(discovery.targets.map(target => target.kind)).toEqual(["base", "worktree"]);
		const base = discovery.targets[0]!;
		const worktree = discovery.targets[1]!;
		expect(base).toMatchObject({ name: "api", path: fixture.base, readOnly: true });
		expect(worktree).toMatchObject({
			name: "api/pm/eng/home",
			path: fixture.worktree,
			readOnly: false,
			branchHint: "feature",
		});
	});

	it("classifies a checkout opened inside the Team as its base or worktree", async () => {
		const fixture = await teamFixture();

		const base = await resolveGitTargets({ cwd: fixture.base, teamDbPath: fixture.dbPath });
		const worktree = await resolveGitTargets({ cwd: fixture.worktree, teamDbPath: fixture.dbPath });

		expect(base.source).toBe("repository");
		expect(base.targets[0]).toMatchObject({ kind: "base", readOnly: true });
		expect(worktree.source).toBe("repository");
		expect(worktree.targets[0]).toMatchObject({ kind: "worktree", readOnly: false, branchHint: "feature" });
	});

	it("summarizes worktree rows and formats every picker fact", async () => {
		const fixture = await teamFixture();
		const discovery = await resolveGitTargets({ cwd: fixture.teamRoot, teamDbPath: fixture.dbPath });
		const rows = await loadGitTargetRows(discovery.targets, { cache: new GitCatalogCache() });
		const base = rows.find(row => row.kind === "base")!;
		const worktree = rows.find(row => row.kind === "worktree")!;

		expect(base).toMatchObject({
			branch: "main",
			staged: 0,
			unstaged: 0,
			untracked: 0,
			headSubject: "initial",
			error: null,
		});
		expect(base.headSha).toBeTruthy();
		expect(worktree.branch).toBe("feature");
		expect(worktree.headSubject).toBe("initial");

		const baseText = formatGitTargetRow(base);
		expect(baseText.label).toContain("api");
		expect(baseText.label).toContain("base");
		expect(baseText.label).toContain("read-only");
		expect(baseText.label).toContain("0 staged");
		expect(baseText.description).toContain(base.headShortSha!);
		expect(baseText.description).toContain("initial");
		const worktreeText = formatGitTargetRow(worktree);
		expect(worktreeText.label).toContain("worktree");
		expect(worktreeText.label).toContain("feature");
		expect(worktreeText.label).not.toContain("read-only");
	});

	it("rejects mutations against a base repository", async () => {
		const fixture = await teamFixture();
		const model = new GitModel(fixture.base, { readOnly: true });

		await expect(model.stage()).rejects.toThrow(/read-only/i);
		await expect(model.unstage()).rejects.toThrow(/read-only/i);
		await expect(model.commit("message")).rejects.toThrow(/read-only/i);
		await expect(model.applyPatch("")).rejects.toThrow(/read-only/i);
	});

	it("lists every Team checkout even when cwd is inside a base repository", async () => {
		const fixture = await teamFixture();

		const discovery = await resolveTeamGitTargets({ cwd: fixture.base, teamDbPath: fixture.dbPath });

		expect(discovery.source).toBe("team");
		expect(discovery.team?.teamId).toBe("team-1");
		expect(discovery.targets.map(target => target.kind)).toEqual(["base", "worktree"]);
		expect(discovery.targets.map(target => target.path)).toEqual([fixture.base, fixture.worktree]);
	});

	it("caps the workspace catalog and summarizes the returned rows", async () => {
		const fixture = await teamFixture();

		const capped = await loadTeamGitCatalog({
			cwd: fixture.teamRoot,
			teamDbPath: fixture.dbPath,
			maxTargets: 1,
			cache: new GitCatalogCache(),
		});
		expect(capped.rows).toHaveLength(1);
		expect(capped.rows[0]).toMatchObject({ kind: "base", readOnly: true });
		expect(capped.truncated).toBe(true);

		const full = await loadTeamGitCatalog({
			cwd: fixture.teamRoot,
			teamDbPath: fixture.dbPath,
			cache: new GitCatalogCache(),
		});
		expect(full.rows.map(row => row.kind)).toEqual(["base", "worktree"]);
		expect(full.rows.every(row => row.headSubject === "initial")).toBe(true);
	});

	it("does not fall back to arbitrary child folders outside a Team", async () => {
		const root = workspace("no-team-catalog");
		makeRepo(path.join(root, "child"));

		const discovery = await resolveTeamGitTargets({ cwd: root });

		expect(discovery.source).toBe("none");
		expect(discovery.team).toBeNull();
		expect(discovery.targets).toEqual([]);
	});
});

describe("catalog summaries and caching", () => {
	it("reads branch, status counts, HEAD and the latest subject", async () => {
		const root = workspace("summary");
		const repo = makeRepo(path.join(root, "repo"));
		fs.writeFileSync(path.join(repo, "tracked.txt"), "changed\n", "utf8");
		fs.writeFileSync(path.join(repo, "staged.txt"), "staged\n", "utf8");
		git(repo, "add", "staged.txt");
		fs.writeFileSync(path.join(repo, "untracked.txt"), "untracked\n", "utf8");

		const row = await loadGitTargetSummary(targetFor(repo), { cache: new GitCatalogCache() });

		expect(row).toMatchObject({ branch: "main", staged: 1, unstaged: 1, untracked: 1, error: null });
		expect(row.headSubject).toBe("initial");
		expect(row.ahead).toBeNull();
		expect(row.behind).toBeNull();
		const text = formatGitTargetRow(row);
		expect(text.label).toContain("1 staged");
		expect(text.label).toContain("1 unstaged");
		expect(text.label).toContain("1 untracked");
		expect(text.description).toContain(row.headShortSha!);
	});

	it("reuses a summary until its TTL expires", async () => {
		const root = workspace("cache");
		const repo = makeRepo(path.join(root, "repo"));
		let now = 0;
		const cache = new GitCatalogCache({ ttlMs: 1_000, now: () => now });

		const first = await loadGitTargetSummary(targetFor(repo), { cache });
		expect(first.headSubject).toBe("initial");
		git(repo, "commit", "--allow-empty", "-m", "second");

		const cached = await loadGitTargetSummary(targetFor(repo), { cache });
		expect(cached.headSubject).toBe("initial");

		now = 1_001;
		const refreshed = await loadGitTargetSummary(targetFor(repo), { cache });
		expect(refreshed.headSubject).toBe("second");
	});

	it("loads recent commits a page at a time", async () => {
		const root = workspace("commits");
		const repo = makeRepo(path.join(root, "repo"));
		git(repo, "commit", "--allow-empty", "-m", "second");
		git(repo, "commit", "--allow-empty", "-m", "third");
		const cache = new GitCatalogCache();

		const first = await loadGitCommitPage(repo, { offset: 0, limit: 2, cache });
		expect(first.commits.map(commit => commit.subject)).toEqual(["third", "second"]);
		expect(first.hasMore).toBe(true);

		const second = await loadGitCommitPage(repo, { offset: 2, limit: 2, cache });
		expect(second.commits.map(commit => commit.subject)).toEqual(["initial"]);
		expect(second.hasMore).toBe(false);
	});
});

describe("chooseGitTarget", () => {
	it("opens a lone target directly and asks the picker only for several", async () => {
		const only = { path: "only" };
		let asked = 0;
		const direct = await chooseGitTarget([only], async () => {
			asked++;
			return null;
		});
		expect(direct).toBe(only);
		expect(asked).toBe(0);

		const many = [{ path: "alpha" }, { path: "beta" }];
		const picked = await chooseGitTarget(many, async targets => {
			asked++;
			return targets[1] ?? null;
		});
		expect(picked).toBe(many[1]);
		expect(asked).toBe(1);
		expect(await chooseGitTarget([], async () => null)).toBeNull();
	});
});
