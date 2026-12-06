/**
 * Non-publishing contract for the macOS lane.
 *
 * `.github/workflows/macos-ci.yml` is the only place Zeta builds a native
 * addon or CLI on a real macOS host outside the release chain. It was restored
 * after the 2026-10-08 darwin build trim, so the easy future mistake is
 * copy-pasting a release leg (tag gate, Developer ID signing, notarization,
 * brew, npm/GitHub Release) back into it. The lane's trigger and permission
 * shape is the contract:
 *
 *   - only `push` to `main` for native/Bazel/Rust/desktop inputs and
 *     `workflow_dispatch`, never tags or docs-only pushes;
 *   - `contents: read`, no job-level write grant, no repository secrets;
 *   - no publish/release/sign/notarize/brew command in any step;
 *   - uploaded artifacts are lane-prefixed CI diagnostics.
 *
 * This test lives in the natives package so `bun test` in `packages/natives`
 * (the normal native bucket and the local Gitea mirror) collects it, and the
 * macOS lane runs it explicitly before uploading anything.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";

const ROOT = path.resolve(import.meta.dir, "../../..");
const FILE = ".github/workflows/macos-ci.yml";
const ALLOWED_RUNNERS: Record<string, true> = {
	"macos-15": true,
	"macos-15-intel": true,
};

interface Step {
	uses?: unknown;
	run?: unknown;
	with?: Record<string, unknown>;
	env?: Record<string, unknown>;
	[key: string]: unknown;
}

interface Job {
	"runs-on"?: unknown;
	permissions?: Record<string, unknown>;
	steps?: Step[];
	[key: string]: unknown;
}

interface Workflow {
	on?: Record<string, unknown>;
	permissions?: Record<string, unknown>;
	concurrency?: { group?: unknown };
	jobs?: Record<string, Job>;
}

const raw = readFileSync(path.join(ROOT, FILE), "utf8");
const workflow = parse(raw) as Workflow;
const jobs = workflow.jobs ?? {};
const jobIds = Object.keys(jobs);

/** Every scalar in an arbitrary YAML value, so `with:` maps are not skipped. */
function scalars(value: unknown): string[] {
	if (typeof value === "string") return [value];
	if (typeof value === "number" || typeof value === "boolean") return [String(value)];
	if (Array.isArray(value)) return value.flatMap(scalars);
	if (value && typeof value === "object") return Object.values(value).flatMap(scalars);
	return [];
}

const stepText = jobIds
	.flatMap(jobId => (jobs[jobId].steps ?? []).flatMap(step => [step.uses, step.run, step.with, step.env]))
	.flatMap(scalars)
	.join("\n");

describe("macOS CI lane stays non-publishing", () => {
	test("parses and has a job on a supported GitHub-hosted macOS runner", () => {
		expect(jobIds.length).toBeGreaterThan(0);
		for (const jobId of jobIds) {
			expect(jobId).not.toMatch(/release|publish/i);
			const runner = jobs[jobId]["runs-on"];
			expect(typeof runner).toBe("string");
			expect(ALLOWED_RUNNERS[runner as string]).toBe(true);
		}
	});

	test("triggers only on main native-input pushes and workflow_dispatch", () => {
		const triggers = workflow.on ?? {};
		expect(Object.keys(triggers).sort()).toEqual(["push", "workflow_dispatch"]);

		const push = triggers.push as { branches?: unknown; tags?: unknown; paths?: unknown } | undefined;
		expect(push).toBeDefined();
		expect(push?.branches).toEqual(["main"]);
		expect(push).not.toHaveProperty("tags");

		const paths = (push?.paths ?? []) as string[];
		for (const required of ["crates/**", "bazel/**", "packages/natives/**", ".github/workflows/macos-ci.yml"]) {
			expect(paths).toContain(required);
		}
		for (const forbidden of paths) {
			// The lane is for code, not a docs/prose typo. A docs-only push must
			// not spend a macOS runner minute.
			expect(forbidden).not.toMatch(/^(?:docs|document)\//);
			expect(forbidden).not.toMatch(/(?:^|\/)README(?:\.md)?$/);
			expect(forbidden).not.toMatch(/\.md$/);
		}
	});

	test("grants read-only repository access and uses no secrets", () => {
		expect(workflow.permissions).toEqual({ contents: "read" });
		for (const jobId of jobIds) {
			const jobPermissions = jobs[jobId].permissions;
			if (jobPermissions === undefined) continue;
			for (const [scope, level] of Object.entries(jobPermissions)) {
				expect(level).not.toBe("write");
				expect(scope).not.toBe("write-all");
			}
		}
		expect(raw).not.toMatch(
			/^\s*(?:contents|packages|id-token|actions|pull-requests|deployments|security-events|statuses):\s*write\s*$/m,
		);
		expect(raw).not.toContain("write-all");
		expect(stepText).not.toMatch(/\bsecrets\./);
	});

	test("has no publish, release, signing, notarization, or brew command", () => {
		const forbidden: Array<[RegExp, string]> = [
			[/\bnpm\s+publish\b/, "npm publish"],
			[/\bbun\s+publish\b/, "bun publish"],
			[/\byarn\s+publish\b/, "yarn publish"],
			[/\bgh\s+release\b/, "gh release"],
			[/softprops\/action-gh-release/, "GitHub Release action"],
			[/actions\/(?:upload|create)-release/, "GitHub Release action"],
			[/scripts\/ci-macos-sign\.sh/, "Developer ID signing script"],
			[/\b(?:codesign|notarytool|notary-submit|stapler)\b/, "codesign/notarization"],
			[/APPLE_(?:CERTIFICATE|API_KEY|API_ISSUER)/, "Apple signing secrets"],
			[/\bbrew\s+(?:install|tap|upgrade|reinstall)\b/, "Homebrew"],
			[/\bSHIPPED_CLI_ASSETS\b/, "release asset table"],
			[/\brefs\/tags\b/, "tag trigger"],
			[/\bwrite-all\b/, "write-all permission"],
		];
		for (const [pattern, label] of forbidden) {
			expect(stepText, label).not.toMatch(pattern);
		}
		expect(stepText).not.toMatch(/\b(?:contents|packages|id-token|actions):\s*write\b/);
	});

	test("keeps the lane's build, smoke, and test entry points, with CI-prefixed artifacts only", () => {
		expect(typeof workflow.concurrency?.group).toBe("string");
		expect(String(workflow.concurrency?.group)).toStartWith("macos-ci-");

		const uses = jobIds.flatMap(jobId => (jobs[jobId].steps ?? []).flatMap(step => scalars(step.uses)));
		expect(uses).toContain("./.github/actions/bun-install");
		expect(uses).toContain("./.github/actions/bazel-natives");
		expect(stepText).toContain("bun-runtime-smoke.ts");
		expect(stepText).toContain("ci:release:build-binaries");
		expect(stepText).toContain("check-release-artifact.ts");

		// The macOS image is not a guaranteed bazelisk source; the lane must
		// install a pinned, checksummed one before the Bazel action runs.
		const steps = jobIds.flatMap(jobId => jobs[jobId].steps ?? []);
		const setupIndex = steps.findIndex(step => scalars(step.run).join("\n").includes("bazelisk-darwin"));
		const buildIndex = steps.findIndex(step => scalars(step.uses).includes("./.github/actions/bazel-natives"));
		expect(setupIndex).toBeGreaterThanOrEqual(0);
		expect(buildIndex).toBeGreaterThan(setupIndex);
		const setup = steps[setupIndex];
		const setupRun = scalars(setup.run).join("\n");
		expect(String(setup.env?.BAZELISK_VERSION)).toMatch(/^v\d+\.\d+\.\d+$/);
		expect(setupRun).toContain("shasum -a 256 -c");
		expect(setupRun).toContain("https://github.com/bazelbuild/bazelisk/releases/download/");
		expect(setupRun).toContain("GITHUB_PATH");
		expect((setupRun.match(/\b[0-9a-f]{64}\b/g) ?? []).length).toBeGreaterThanOrEqual(2);

		const uploads = jobIds
			.flatMap(jobId => jobs[jobId].steps ?? [])
			.filter(step => scalars(step.uses).some(usesValue => usesValue.startsWith("actions/upload-artifact")));
		for (const upload of uploads) {
			const name = upload.with?.name;
			expect(typeof name).toBe("string");
			expect(name as string).toStartWith("macos-ci-");
		}
	});
});
