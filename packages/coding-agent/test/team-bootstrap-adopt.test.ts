import { afterEach, describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { applyTeamBootstrap, planTeamBootstrap, rollbackBootstrapRun } from "../src/team/bootstrap";
import { diagnoseTeam } from "../src/team/doctor";

let tempRoot = "";

afterEach(() => {
	if (tempRoot) fs.rmSync(tempRoot, { recursive: true, force: true });
	tempRoot = "";
});

function gitCheckout(dir: string): void {
	fs.mkdirSync(dir, { recursive: true });
	execFileSync("git", ["init", "-b", "main", dir], { stdio: "ignore" });
	execFileSync("git", ["-C", dir, "config", "user.email", "test@example.invalid"], { stdio: "ignore" });
	execFileSync("git", ["-C", dir, "config", "user.name", "Test"], { stdio: "ignore" });
	execFileSync("git", ["-C", dir, "commit", "--allow-empty", "-m", "initial"], { stdio: "ignore" });
	execFileSync("git", ["-C", dir, "remote", "add", "origin", "https://github.com/acme/example.git"], {
		stdio: "ignore",
	});
}

describe("team bootstrap adoption", () => {
	it("refuses an existing multi-checkout root without adoption", async () => {
		tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-team-adopt-"));
		const root = path.join(tempRoot, "workspace");
		gitCheckout(path.join(root, "api"));
		const plan = await planTeamBootstrap(
			{ name: "acme", root, pms: [{ name: "core" }] },
			{ dbPath: path.join(tempRoot, "team.db") },
		);
		expect(plan.preflight.ok).toBe(false);
		expect(plan.preflight.errors.some(error => error.includes("root.nested-git"))).toBe(true);
	});

	it("links direct child and repos/ checkouts in place when adoption is requested", async () => {
		tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-team-adopt-"));
		const root = path.join(tempRoot, "workspace");
		gitCheckout(path.join(root, "api"));
		gitCheckout(path.join(root, "repos", "worker"));
		fs.mkdirSync(path.join(root, "docs"), { recursive: true });

		const plan = await planTeamBootstrap(
			{ name: "acme", root, pms: [{ name: "core" }], adoptExisting: true },
			{ dbPath: path.join(tempRoot, "team.db") },
		);

		expect(plan.preflight.ok).toBe(true);
		const repos = plan.input.repos ?? [];
		expect(repos.map(repo => repo.name).sort()).toEqual(["api", "worker"]);
		expect(repos.every(repo => repo.adopted === true && repo.link !== undefined)).toBe(true);
		expect(plan.steps.filter(step => step.kind === "add-repo-link")).toHaveLength(2);
		expect(plan.preflight.checks.find(check => check.id === "root.nested-git")?.ok).toBe(true);
	});

	it("applies adoption without moving the existing checkouts", async () => {
		tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-team-adopt-"));
		const root = path.join(tempRoot, "workspace");
		const api = path.join(root, "api");
		gitCheckout(api);
		const worker = path.join(root, "repos", "worker");
		gitCheckout(worker);
		const dbPath = path.join(tempRoot, "team.db");
		const plan = await planTeamBootstrap(
			{ name: "acme", root, pms: [{ name: "core" }], adoptExisting: true },
			{ dbPath },
		);
		const result = await applyTeamBootstrap(plan, { dbPath });
		expect(result.run.status).toBe("done");
		expect(fs.existsSync(path.join(api, ".git"))).toBe(true);
		expect(fs.existsSync(path.join(api, ".zeta", "team-member.json"))).toBe(true);
		expect(fs.existsSync(path.join(worker, ".zeta", "team-member.json"))).toBe(true);

		const report = await diagnoseTeam({ teamRoot: root, dbPath });
		expect(report.ok).toBe(true);

		const rollback = await rollbackBootstrapRun(result.run.runId, { dbPath });
		expect(rollback.errors).toEqual([]);
		expect(fs.existsSync(path.join(api, ".git"))).toBe(true);
		expect(fs.existsSync(path.join(api, ".zeta", "team-member.json"))).toBe(false);
		expect(fs.existsSync(path.join(worker, ".git"))).toBe(true);
	});
});
