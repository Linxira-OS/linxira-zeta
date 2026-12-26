import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as url from "node:url";
import type { MarketplacePluginEntry } from "@linxiraos/zeta/extensibility/plugins/marketplace";
import { resolvePluginSource, validatePluginSource } from "@linxiraos/zeta/extensibility/plugins/marketplace";
import { removeSyncWithRetries } from "@linxiraos/pi-utils";

// Fixture: a cloned marketplace with a single plugin at ./plugins/hello-plugin
const FIXTURE_DIR = path.resolve(import.meta.dir, "fixtures/valid-marketplace");

const GIT_ENV = {
	GIT_AUTHOR_NAME: "t",
	GIT_AUTHOR_EMAIL: "t@example.com",
	GIT_COMMITTER_NAME: "t",
	GIT_COMMITTER_EMAIL: "t@example.com",
	GIT_CONFIG_GLOBAL: "/dev/null",
	GIT_CONFIG_SYSTEM: "/dev/null",
} as const;

function gitRun(cwd: string, args: string[]): string {
	const env: Record<string, string | undefined> = { ...process.env, ...GIT_ENV };
	delete env.GIT_DIR;
	delete env.GIT_WORK_TREE;
	delete env.GIT_INDEX_FILE;
	delete env.GIT_OBJECT_DIRECTORY;
	delete env.GIT_ALTERNATE_OBJECT_DIRECTORIES;
	const result = Bun.spawnSync({
		cmd: ["git", ...args],
		cwd,
		env,
		stdout: "pipe",
		stderr: "pipe",
	});
	if (result.exitCode !== 0) {
		throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
	}
	return result.stdout.toString().trim();
}

// Helper — build a minimal MarketplacePluginEntry with the given source
function makeEntry(source: MarketplacePluginEntry["source"]): MarketplacePluginEntry {
	return { name: "hello-plugin", source };
}

describe("resolvePluginSource", () => {
	let tmpDir: string;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-src-res-test-"));
	});

	afterEach(() => {
		removeSyncWithRetries(tmpDir);
	});

	it("resolves relative source to absolute plugin directory", async () => {
		const entry = makeEntry("./plugins/hello-plugin");
		const resolved = await resolvePluginSource(entry, {
			marketplaceClonePath: FIXTURE_DIR,
			tmpDir,
		});
		expect(resolved.dir).toBe(path.resolve(FIXTURE_DIR, "plugins/hello-plugin"));
		expect(resolved.tempCloneRoot).toBeUndefined();
	});

	it("validates relative sources without mutating or cloning", async () => {
		await expect(
			validatePluginSource(makeEntry("./plugins/hello-plugin"), { marketplaceClonePath: FIXTURE_DIR }),
		).resolves.toBe(path.resolve(FIXTURE_DIR, "plugins/hello-plugin"));
	});

	it("rejects unsupported npm sources during validation", async () => {
		await expect(validatePluginSource(makeEntry({ source: "npm", package: "hello-plugin" }), {})).rejects.toThrow(
			/npm plugin sources are not yet supported/,
		);
	});

	it("rejects git-subdir traversal during validation", async () => {
		await expect(
			validatePluginSource(makeEntry({ source: "git-subdir", url: "owner/repo", path: "../../escape" }), {}),
		).rejects.toThrow(/escapes the cloned repository/);
	});

	it("allows git-subdir parent segments that remain contained", async () => {
		await expect(
			validatePluginSource(
				makeEntry({ source: "git-subdir", url: "owner/repo", path: "packages/../plugins/foo" }),
				{},
			),
		).resolves.toBeUndefined();
	});

	it("throws when source string would escape marketplace root", async () => {
		// "../../escape" does not start with "./" — hits the non-relative guard
		const entry = makeEntry("../../escape");
		await expect(resolvePluginSource(entry, { marketplaceClonePath: FIXTURE_DIR, tmpDir })).rejects.toThrow();
	});

	it("throws when relative source would escape via path traversal (./../../escape)", async () => {
		// Starts with "./" but resolves outside marketplace root
		const entry = makeEntry("./../../escape");
		await expect(resolvePluginSource(entry, { marketplaceClonePath: FIXTURE_DIR, tmpDir })).rejects.toThrow(
			/outside marketplace root/,
		);
	});

	it("throws when marketplaceClonePath is missing for relative source", async () => {
		const entry = makeEntry("./plugins/hello-plugin");
		await expect(resolvePluginSource(entry, { tmpDir })).rejects.toThrow(/marketplaceClonePath/);
	});

	it("resolves bare names under catalogMetadata.pluginRoot and ./ sources from the marketplace root", async () => {
		const expected = path.resolve(FIXTURE_DIR, "plugins/hello-plugin");
		const resolve = (source: string, pluginRoot: string) =>
			resolvePluginSource(makeEntry(source), {
				marketplaceClonePath: FIXTURE_DIR,
				catalogMetadata: { pluginRoot },
				tmpDir,
			});
		expect((await resolve("hello-plugin", "./plugins")).dir).toBe(expected);
		expect((await resolve("./plugins/hello-plugin", "./plugins")).dir).toBe(expected);
		const legacy = await resolve("./hello-plugin", "plugins");
		expect(legacy.dir).toBe(expected);
	});

	it("prefers a ./ source that exists from the marketplace root over the same path under pluginRoot", async () => {
		const root = path.join(tmpDir, "marketplace");
		fs.mkdirSync(path.join(root, "tools"), { recursive: true });
		fs.mkdirSync(path.join(root, "plugins", "tools"), { recursive: true });
		const resolved = await validatePluginSource(makeEntry("./tools"), {
			marketplaceClonePath: root,
			catalogMetadata: { pluginRoot: "./plugins" },
		});
		expect(resolved).toBe(path.join(root, "tools"));
	});

	it("falls back to pluginRoot when a file shadows the ./ path's first segment", async () => {
		const root = path.join(tmpDir, "marketplace");
		fs.mkdirSync(path.join(root, "plugins", "team", "plugin"), { recursive: true });
		fs.writeFileSync(path.join(root, "team"), "");
		const resolved = await validatePluginSource(makeEntry("./team/plugin"), {
			marketplaceClonePath: root,
			catalogMetadata: { pluginRoot: "plugins" },
		});
		expect(resolved).toBe(path.join(root, "plugins", "team", "plugin"));
	});

	it("does not fall back to pluginRoot when the primary probe fails with a filesystem error", async () => {
		const root = path.join(tmpDir, "marketplace");
		fs.mkdirSync(path.join(root, "plugins", "loop"), { recursive: true });
		try {
			fs.symlinkSync("loop", path.join(root, "loop"), "dir");
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "EPERM" || (err as NodeJS.ErrnoException).code === "EACCES")
				return;
			throw err;
		}
		await expect(
			validatePluginSource(makeEntry("./loop"), {
				marketplaceClonePath: root,
				catalogMetadata: { pluginRoot: "plugins" },
			}),
		).rejects.toMatchObject({ code: "ELOOP" });
	});

	it("falls back to pluginRoot when the marketplace is reached through a symlink", async () => {
		const real = path.join(tmpDir, "real");
		fs.mkdirSync(path.join(real, "plugins", "foo"), { recursive: true });
		const link = path.join(tmpDir, "link");
		try {
			fs.symlinkSync(real, link, "dir");
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "EPERM" || (err as NodeJS.ErrnoException).code === "EACCES")
				return;
			throw err;
		}
		const resolved = await validatePluginSource(makeEntry("./foo"), {
			marketplaceClonePath: link,
			catalogMetadata: { pluginRoot: "plugins" },
		});
		expect(resolved).toBe(path.join(link, "plugins", "foo"));
	});

	it("throws when resolved directory does not exist", async () => {
		const entry = makeEntry("./plugins/nonexistent-plugin");
		await expect(resolvePluginSource(entry, { marketplaceClonePath: FIXTURE_DIR, tmpDir })).rejects.toThrow(
			/does not exist/,
		);
	});
});

// A marketplace `sha` is an exact-commit pin. Git resolves `git checkout <rev>`
// through ref names first, so a branch (or tag) that happens to be named like
// the pinned 40-hex SHA can shadow the commit. The resolver must end at the
// requested commit or refuse the clone — never silently install the branch.
describe("pinned sha", () => {
	let root: string;
	let upstreamUrl: string;
	let pinnedSha: string;
	let tipSha: string;

	beforeAll(() => {
		root = fs.mkdtempSync(path.join(os.tmpdir(), "omp-src-pin-test-"));
		const upstream = path.join(root, "upstream");
		fs.mkdirSync(upstream, { recursive: true });
		upstreamUrl = url.pathToFileURL(upstream).href;

		gitRun(upstream, ["init", "-q", "-b", "main"]);
		gitRun(upstream, ["commit", "-q", "--allow-empty", "-m", "first"]);
		pinnedSha = gitRun(upstream, ["rev-parse", "HEAD"]);
		gitRun(upstream, ["commit", "-q", "--allow-empty", "-m", "second"]);
		tipSha = gitRun(upstream, ["rev-parse", "HEAD"]);
		// Branch and tag named like the pinned SHA, pointing at another commit,
		// and the remote default so a clone checks the branch out before the
		// pin applies.
		gitRun(upstream, ["branch", pinnedSha, tipSha]);
		gitRun(upstream, ["tag", pinnedSha, tipSha]);
		gitRun(upstream, ["symbolic-ref", "HEAD", `refs/heads/${pinnedSha}`]);
	});

	afterAll(() => {
		removeSyncWithRetries(root);
	});

	it("checks out the pinned commit when the default branch is named like it", async () => {
		const scratch = path.join(root, "scratch-collision");
		const entry = makeEntry({ source: "url", url: upstreamUrl, sha: pinnedSha });
		let dir: string | undefined;
		try {
			({ dir } = await resolvePluginSource(entry, { tmpDir: scratch }));
		} catch (err) {
			// The clone layer may refuse instead of correcting; it must never
			// hand back the branch tip.
			expect(String(err)).toMatch(/does not match pinned commit|failed to checkout SHA/);
			if (fs.existsSync(scratch)) expect(fs.readdirSync(scratch)).toEqual([]);
			return;
		}
		expect(gitRun(dir, ["rev-parse", "HEAD"])).toBe(pinnedSha);
		// Detached HEAD: `git symbolic-ref` fails instead of naming the branch.
		expect(() => gitRun(dir, ["symbolic-ref", "-q", "HEAD"])).toThrow();
	});

	it("accepts a pinned commit that matches the checked-out HEAD", async () => {
		const scratch = path.join(root, "scratch-normal");
		const entry = makeEntry({ source: "url", url: upstreamUrl, sha: tipSha });
		const { dir } = await resolvePluginSource(entry, { tmpDir: scratch });
		expect(gitRun(dir, ["rev-parse", "HEAD"])).toBe(tipSha);
	});

	it("rejects abbreviated and non-hex sha values before cloning", async () => {
		const scratch = path.join(root, "scratch-invalid-sha");
		const missingRepo = url.pathToFileURL(path.join(root, "missing-repo")).href;
		for (const sha of ["abc1234", "0".repeat(39), "g".repeat(40), `${pinnedSha}0`]) {
			await expect(
				resolvePluginSource(makeEntry({ source: "url", url: missingRepo, sha }), { tmpDir: scratch }),
			).rejects.toThrow(/full 40- or 64-character commit SHA/);
		}
		expect(fs.existsSync(scratch)).toBe(false);
	});

	it("rejects abbreviated sha values during validation", async () => {
		for (const source of [
			{ source: "url" as const, url: "https://example.invalid/repo.git", sha: "abc1234" },
			{ source: "github" as const, repo: "owner/repo", sha: pinnedSha.slice(0, 12) },
			{ source: "git-subdir" as const, url: "owner/repo", path: "plugins/foo", sha: "not-hex" },
		]) {
			await expect(validatePluginSource(makeEntry(source), {})).rejects.toThrow(
				/full 40- or 64-character commit SHA/,
			);
		}
	});

	it("accepts a full commit sha during validation", async () => {
		await expect(
			validatePluginSource(makeEntry({ source: "github", repo: "owner/repo", sha: pinnedSha.toUpperCase() }), {}),
		).resolves.toBeUndefined();
	});
});
