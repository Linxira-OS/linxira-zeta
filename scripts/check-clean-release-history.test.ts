import { afterEach, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkCleanReleaseHistory, REQUIRED_PATHS } from "./check-clean-release-history";

const OWNER_NAME = "BOHUYESHAN-APB";
const OWNER_EMAIL = "65199880+BOHUYESHAN-APB@users.noreply.github.com";
const tempDirs: string[] = [];

afterEach(() => {
	for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function git(repoDir: string, args: string[], env: Record<string, string> = {}): string {
	const result = spawnSync("git", args, {
		cwd: repoDir,
		encoding: "utf8",
		env: {
			...process.env,
			GIT_AUTHOR_NAME: OWNER_NAME,
			GIT_AUTHOR_EMAIL: OWNER_EMAIL,
			GIT_COMMITTER_NAME: OWNER_NAME,
			GIT_COMMITTER_EMAIL: OWNER_EMAIL,
			...env,
		},
	});
	if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
	return (result.stdout ?? "").trim();
}

function writeTree(repoDir: string): void {
	for (const path of REQUIRED_PATHS) {
		const target = join(repoDir, path);
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, "fixture\n");
	}
}

function commit(repoDir: string, message: string, authorEmail = OWNER_EMAIL): string {
	writeFileSync(join(repoDir, "note.txt"), `${message}\n`);
	git(repoDir, ["add", "--all"]);
	git(repoDir, ["-c", "commit.gpgsign=false", "commit", "-m", message], {
		GIT_AUTHOR_EMAIL: authorEmail,
		GIT_COMMITTER_EMAIL: OWNER_EMAIL,
	});
	return git(repoDir, ["rev-parse", "HEAD"]);
}

function makeRepo(): string {
	const dir = mkdtempSync(join(tmpdir(), "zeta-clean-history-"));
	tempDirs.push(dir);
	git(dir, ["init", "-q"]);
	writeTree(dir);
	commit(dir, "initial");
	commit(dir, "second");
	return dir;
}

describe("checkCleanReleaseHistory", () => {
	it("accepts an owner-only multi-commit history with required files", () => {
		const repoDir = makeRepo();
		const result = checkCleanReleaseHistory({ repoDir, upstreamBaseline: null, verifyRebuiltHistory: true });
		expect(result.problems).toEqual([]);
		expect(result.ok).toBe(true);
		expect(result.commitCount).toBe(2);
		expect(result.root).toBeString();
	});

	it("rejects a non-owner author or committer", () => {
		const repoDir = makeRepo();
		commit(repoDir, "external", "external@example.com");
		const result = checkCleanReleaseHistory({ repoDir, upstreamBaseline: null, verifyRebuiltHistory: true });
		expect(result.ok).toBe(false);
		expect(result.problems.join("\n")).toContain("external@example.com");
	});

	it("rejects a non-owner Co-Authored-By trailer", () => {
		const repoDir = makeRepo();
		commit(repoDir, "owner with helper", OWNER_EMAIL);
		const head = git(repoDir, ["rev-parse", "HEAD"]);
		git(repoDir, ["commit", "--amend", "-m", "owner with helper\n\nCo-Authored-By: Upstream <upstream@example.com>"]);
		expect(git(repoDir, ["rev-parse", "HEAD"])).not.toBe(head);
		const result = checkCleanReleaseHistory({ repoDir, upstreamBaseline: null, verifyRebuiltHistory: true });
		expect(result.ok).toBe(false);
		expect(result.problems.join("\n")).toContain("Co-Authored-By");
	});

	it("rejects a missing required file", () => {
		const repoDir = makeRepo();
		rmSync(join(repoDir, "LICENSE"));
		commit(repoDir, "drop license");
		const result = checkCleanReleaseHistory({ repoDir, upstreamBaseline: null, verifyRebuiltHistory: true });
		expect(result.ok).toBe(false);
		expect(result.problems.join("\n")).toContain("required file missing");
	});

	it("rejects an archived upstream baseline that is still an ancestor", () => {
		const repoDir = makeRepo();
		const baseline = git(repoDir, ["rev-list", "--max-parents=0", "HEAD"]);
		const result = checkCleanReleaseHistory({ repoDir, upstreamBaseline: baseline, verifyRebuiltHistory: true });
		expect(result.ok).toBe(false);
		expect(result.problems.join("\n")).toContain("upstream baseline");
	});
});
