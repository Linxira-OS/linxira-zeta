import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { AsyncJobManager } from "../../src/async/job-manager";
import { Settings } from "../../src/config/settings";
import { AgentRegistry } from "../../src/registry/agent-registry";
import * as executorModule from "../../src/task/executor";
import type { ExecutorOptions } from "../../src/task/executor";
import type { SingleResult } from "../../src/task/task-details";
import { getBundledAgent } from "../../src/task/agents";
import type { ToolSession } from "../../src/tools";
import { VibeSessionRegistry } from "../../src/vibe/runtime";
import { writeTeamMarkerFileAtomic, type TeamCatalogMarker } from "../../src/team/catalog";
import { TeamLeaseManager } from "../../src/team/scope";

function docsCatalog(overrides: Partial<TeamCatalogMarker> = {}): TeamCatalogMarker {
	return {
		schemaVersion: 2,
		kind: "team",
		teamId: "linxira",
		name: "Linxira",
		projects: [
			{
				id: "handbook",
				name: "handbook",
				kind: "docs",
				root: "docs/handbook",
				modules: [{ id: "adr", paths: ["adr/**"] }],
			},
		],
		roles: [
			{
				id: "editor",
				purpose: "handbook editing",
				lifecycle: "resident",
				scopes: [{ projectId: "handbook", modules: ["adr"] }],
				write: true,
			},
		],
		policy: {
			defaultLifecycle: "ephemeral",
			maxResidents: 4,
			allowCrossProjectRead: true,
			requireModuleScope: true,
		},
		...overrides,
	};
}

function resultFor(options: ExecutorOptions, output: string): SingleResult {
	return {
		index: 0,
		id: options.id,
		agent: options.agent.name,
		agentSource: options.agent.source,
		task: options.task ?? "",
		exitCode: 0,
		output,
		stderr: "",
		truncated: false,
		durationMs: 1,
		tokens: 0,
		requests: 1,
	};
}

describe("Team catalog runtime spawn", () => {
	let root: string;
	let manager: AsyncJobManager;
	let parent: ToolSession;

	beforeEach(async () => {
		AgentRegistry.resetGlobalForTests();
		VibeSessionRegistry.resetGlobalForTests();
		root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-team-runtime-"));
		manager = new AsyncJobManager({ onJobComplete: () => {} });
		parent = {
			cwd: root,
			settings: Settings.isolated({ "task.enableLsp": false }),
			asyncJobManager: manager,
			getAgentId: () => "Main",
			getSessionId: () => "parent-1",
			getSessionFile: () => null,
			getArtifactsDir: () => null,
			taskDepth: 0,
			enableLsp: false,
		} as unknown as ToolSession;
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		await manager.dispose({ timeoutMs: 100 });
		VibeSessionRegistry.resetGlobalForTests();
		AgentRegistry.resetGlobalForTests();
		await fs.rm(root, { recursive: true, force: true });
	});

	async function docsFixture(catalog = docsCatalog()): Promise<string> {
		await writeTeamMarkerFileAtomic(path.join(root, ".zeta", "team.json"), catalog);
		await fs.mkdir(path.join(root, "docs/handbook/adr"), { recursive: true });
		await fs.writeFile(path.join(root, "docs/handbook/adr/001.md"), "original\n", "utf8");
		return root;
	}

	test("docs project spawns without git, copies a workspace, applies worker identity and holds leases", async () => {
		await docsFixture();
		await fs.writeFile(path.join(root, ".zeta", "team-profile.md"), "TEAM_PROFILE_RULE\n", "utf8");
		await fs.mkdir(path.join(root, ".zeta", "personas"), { recursive: true });
		await fs.writeFile(
			path.join(root, ".zeta", "personas", "editor.json"),
			JSON.stringify({
				id: "editor",
				name: "Handbook Editor",
				purpose: "edits adr",
				instructions: "PERSONA_EDITOR_RULE",
			}),
			"utf8",
		);
		await fs.writeFile(
			path.join(root, ".zeta", "personas", "main.json"),
			JSON.stringify({ id: "main", instructions: "MAIN_PRIVATE_SECRET" }),
			"utf8",
		);
		await fs.writeFile(path.join(root, "AGENTS.md"), "TEAM_ROOT_FORBIDDEN_RULE\n", "utf8");
		await fs.writeFile(path.join(root, "docs/handbook/AGENTS.md"), "REPO_AGENTS_RULE\n", "utf8");

		const gate = Promise.withResolvers<void>();
		const captured = Promise.withResolvers<ExecutorOptions>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			captured.resolve(options);
			await gate.promise;
			return resultFor(options, "handbook updated");
		});
		const registry = VibeSessionRegistry.global();
		const spawned = await registry.spawn(parent, {
			cli: "fast",
			role: "editor",
			prompt: "Update adr/001.md",
		});
		const options = await captured.promise;
		const workspaceRoot = path.join(root, "worktrees", "handbook", "editor", "home");
		expect(options.cwd).toBe(workspaceRoot);
		expect(await fs.readFile(path.join(workspaceRoot, "adr/001.md"), "utf8")).toBe("original\n");
		expect(await fs.stat(path.join(workspaceRoot, ".git")).catch(() => undefined)).toBeUndefined();
		expect(options.teamWriteScope).toMatchObject({
			projectId: "handbook",
			projectKind: "docs",
			roleId: "editor",
			write: true,
		});
		expect(options.noContextFiles).toBe(true);
		expect(options.contextFiles).toEqual([]);
		const context = options.context ?? "";
		expect(context).toContain("TEAM_PROFILE_RULE");
		expect(context).toContain("PERSONA_EDITOR_RULE");
		expect(context).toContain("REPO_AGENTS_RULE");
		expect(context).toContain("Update adr/001.md");
		expect(context).toContain("assignment-scope");
		expect(context).not.toContain("MAIN_PRIVATE_SECRET");
		expect(context).not.toContain("TEAM_ROOT_FORBIDDEN_RULE");
		expect(context).not.toContain("Main");

		const leaseFile = new TeamLeaseManager(root).leaseFile("handbook", "adr");
		expect(await Bun.file(leaseFile).exists()).toBe(true);
		const view = registry.view({ ownerId: "Main", parentSessionId: "parent-1", parentSessionFile: null });
		expect(view[0]).toMatchObject({
			id: spawned.id,
			projectId: "handbook",
			modules: ["adr"],
			lease: { projectId: "handbook", modules: ["adr"], status: "held" },
		});

		// Simulate shell writes: one in-scope change and one out-of-scope leak.
		await fs.writeFile(path.join(workspaceRoot, "adr/001.md"), "changed by worker\n", "utf8");
		await fs.mkdir(path.join(workspaceRoot, "outside"), { recursive: true });
		await fs.writeFile(path.join(workspaceRoot, "outside/leak.md"), "leak\n", "utf8");
		gate.resolve();
		const job = manager.getJob(spawned.jobId);
		if (!job) throw new Error("missing job");
		await job.promise;
		expect(job.status, job.errorText ?? job.resultText).toBe("completed");
		expect(job.resultText).toContain("Lease violation");
		expect(job.resultText).toContain("outside/leak.md");
		expect(await fs.stat(path.join(workspaceRoot, "outside/leak.md")).catch(() => undefined)).toBeUndefined();
		expect(await fs.readFile(path.join(workspaceRoot, "adr/001.md"), "utf8")).toBe("changed by worker\n");
		const after = registry.view({ ownerId: "Main", parentSessionId: "parent-1", parentSessionFile: null });
		expect(after[0]).toMatchObject({
			violations: ["outside/leak.md"],
			lastSummary: "handbook updated",
		});
		const screens = registry.screens(parent);
		expect(screens[0]).toMatchObject({
			role: "editor",
			lifecycle: "resident",
			projectId: "handbook",
			modules: ["adr"],
			lastSummary: "handbook updated",
			violations: ["outside/leak.md"],
		});
		expect(screens[0]?.lease).toContain("handbook/adr");
	});

	test("spawn failure after job registration cancels the job and releases its module lease", async () => {
		await docsFixture();
		let aborted = false;
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			const waiter = Promise.withResolvers<void>();
			const onAbort = () => {
				aborted = true;
				waiter.reject(new Error("aborted"));
			};
			if (options.signal?.aborted) onAbort();
			else options.signal?.addEventListener("abort", onAbort, { once: true });
			await waiter.promise.catch(() => undefined);
			return resultFor(options, "never");
		});
		const registry = VibeSessionRegistry.global();
		registry.setTeardownGraceForTesting(100);
		// The roster sync is the post-registration step that fails the spawn.
		vi.spyOn(registry, "syncTeamMembers").mockRejectedValue(new Error("sync exploded"));

		await expect(registry.spawn(parent, { cli: "fast", role: "editor", prompt: "work" })).rejects.toThrow(
			"sync exploded",
		);

		expect(aborted).toBe(true);
		expect(manager.getRunningJobs()).toHaveLength(0);
		const leaseFile = new TeamLeaseManager(root).leaseFile("handbook", "adr");
		expect(await Bun.file(leaseFile).exists()).toBe(false);
		expect(registry.view({ ownerId: "Main", parentSessionId: "parent-1", parentSessionFile: null })).toEqual([]);
	});

	test("v1 team, unknown role, unscoped role and duplicate role are refused; resident cap enforced", async () => {
		await fs.mkdir(path.join(root, ".zeta"), { recursive: true });
		await fs.writeFile(
			path.join(root, ".zeta", "team.json"),
			JSON.stringify({ schemaVersion: 1, kind: "team", teamId: "linxira", name: "Linxira" }),
			"utf8",
		);
		const registry = VibeSessionRegistry.global();
		await expect(registry.spawn(parent, { cli: "fast", role: "editor", prompt: "work" })).rejects.toThrow(
			/team\.upgrade/,
		);

		await docsFixture(
			docsCatalog({
				roles: [
					...docsCatalog().roles,
					{
						id: "legacy",
						purpose: "migrated worker",
						lifecycle: "resident",
						scopes: [],
						write: false,
					},
					{
						id: "reviewer",
						purpose: "reviewer",
						lifecycle: "resident",
						scopes: [{ projectId: "handbook", modules: ["adr"] }],
						write: true,
					},
				],
				policy: { ...docsCatalog().policy, maxResidents: 1 },
			}),
		);
		await expect(registry.spawn(parent, { cli: "fast", role: "mystery", prompt: "work" })).rejects.toThrow(
			/Available roles: editor, legacy, reviewer/,
		);
		await expect(registry.spawn(parent, { cli: "fast", role: "legacy", prompt: "work" })).rejects.toThrow(
			/no project\/module scope/,
		);

		const gate = Promise.withResolvers<void>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			await gate.promise;
			return resultFor(options, "done");
		});
		const first = await registry.spawn(parent, { cli: "fast", role: "editor", prompt: "work" });
		// Resident cap (1) blocks a second resident role before any lease is taken.
		await expect(registry.spawn(parent, { cli: "fast", role: "reviewer", prompt: "more" })).rejects.toThrow(
			/resident cap reached/,
		);
		await expect(registry.spawn(parent, { cli: "fast", role: "editor", prompt: "more" })).rejects.toThrow(
			/already belongs to/,
		);
		await expect(
			registry.spawn(parent, { cli: "fast", role: "editor", prompt: "more", newGeneration: true }),
		).rejects.toThrow(/live turn/);
		gate.resolve();
		const job = manager.getJob(first.jobId);
		if (!job) throw new Error("missing job");
		await job.promise;
	});

	test("a catalog role matching a bundled preset spawns with that preset's contract and declared grants", async () => {
		await docsFixture(
			docsCatalog({
				roles: [
					{
						id: "release-manager",
						purpose: "release readiness checks",
						lifecycle: "ephemeral",
						scopes: [{ projectId: "handbook", modules: ["adr"] }],
						write: false,
					},
				],
			}),
		);
		const captured = Promise.withResolvers<ExecutorOptions>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			captured.resolve(options);
			return resultFor(options, "ready");
		});

		const registry = VibeSessionRegistry.global();
		const spawned = await registry.spawn(parent, { cli: "fast", role: "release-manager", prompt: "check release" });
		const options = await captured.promise;

		// ADR-0147: the role runs the release-manager contract, not the generic
		// `sonic` tier its `cli: "fast"` would otherwise select.
		expect(options.agent.name).toBe("release-manager");
		expect(options.agent.requiredHostGrants).toEqual(["release.push", "release.tag", "release.publish"]);
		expect(options.agent.tools).not.toContain("github");
		expect(options.agent.tools).not.toContain("channel_send");
		// ADR-0128 keeps write authority: read-only role, read-only lease scope.
		expect(options.teamWriteScope).toMatchObject({ roleId: "release-manager", write: false });
		// The parent forwarded no Host grants, so nothing is granted implicitly.
		expect(options.hostGrants).toBeUndefined();

		const job = manager.getJob(spawned.jobId);
		if (!job) throw new Error("missing job");
		await job.promise;
	});

	test("a preset-backed role inherits the parent's explicit Host grants only", async () => {
		await docsFixture(
			docsCatalog({
				roles: [
					{
						id: "external-liaison",
						purpose: "external intake",
						lifecycle: "ephemeral",
						scopes: [{ projectId: "handbook", modules: ["adr"] }],
						write: false,
					},
				],
			}),
		);
		const captured = Promise.withResolvers<ExecutorOptions>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			captured.resolve(options);
			return resultFor(options, "triage");
		});

		const granted: ToolSession = {
			...parent,
			hostGrants: ["external.listen"],
		} as ToolSession;
		const registry = VibeSessionRegistry.global();
		const spawned = await registry.spawn(granted, { cli: "fast", role: "external-liaison", prompt: "listen" });
		const options = await captured.promise;

		expect(options.agent.name).toBe("external-liaison");
		// Only the listen grant was supplied; send stays ungranted.
		expect(options.hostGrants).toEqual(["external.listen"]);
		expect(options.agent.requiredHostGrants).toEqual(["external.listen", "external.send"]);

		const job = manager.getJob(spawned.jobId);
		if (!job) throw new Error("missing job");
		await job.promise;
	});

	test("a project-defined role keeps the CLI tier agent", async () => {
		await docsFixture();
		const captured = Promise.withResolvers<ExecutorOptions>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			captured.resolve(options);
			return resultFor(options, "ok");
		});
		const registry = VibeSessionRegistry.global();
		const spawned = await registry.spawn(parent, { cli: "fast", role: "editor", prompt: "work" });
		const options = await captured.promise;
		// No bundled preset named `editor`: the fast tier (`sonic`) still applies.
		expect(options.agent.name).toBe("sonic");
		const job = manager.getJob(spawned.jobId);
		if (!job) throw new Error("missing job");
		await job.promise;
	});

	test("a preset without its own thinking level still inherits the CLI tier effort", async () => {
		await docsFixture(
			docsCatalog({
				roles: [
					{
						id: "architect",
						purpose: "architecture review",
						lifecycle: "ephemeral",
						scopes: [{ projectId: "handbook", modules: ["adr"] }],
						write: false,
					},
				],
			}),
		);
		const captured = Promise.withResolvers<ExecutorOptions>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			captured.resolve(options);
			return resultFor(options, "plan");
		});
		const registry = VibeSessionRegistry.global();
		const spawned = await registry.spawn(parent, { cli: "fast", role: "architect", prompt: "review" });
		const options = await captured.promise;
		expect(options.agent.name).toBe("architect");
		// architect declares no thinking-level, so `sonic`'s effort still applies.
		expect(options.agent.thinkingLevel).toBeUndefined();
		expect(options.thinkingLevel).toBe(getBundledAgent("sonic")?.thinkingLevel);
		const job = manager.getJob(spawned.jobId);
		if (!job) throw new Error("missing job");
		await job.promise;
	});
});
