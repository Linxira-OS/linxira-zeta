import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Settings } from "../../src/config/settings";
import {
	availableRoleIds,
	globsOverlap,
	isTeamSlug,
	matchesTeamGlob,
	parseTeamCatalogMarker,
	parseTeamMarkerValue,
	readTeamMarkerFile,
	replaceProjectInCatalog,
	replaceRoleInCatalog,
	upgradeTeamCatalog,
	writeTeamMarkerFileAtomic,
	type TeamCatalogMarker,
} from "../../src/team/catalog";
import {
	assertTeamReadAllowed,
	assertTeamWriteAllowed,
	assertTeamWriteGlobAllowed,
	buildTeamWorkerScope,
	TeamLeaseConflictError,
	TeamLeaseManager,
	acquireRoleModuleLeases,
	isPathAllowedByTeamScope,
	resolveRoleProject,
} from "../../src/team/scope";
import {
	auditAndRevertTeamTurn,
	captureTeamWorkspaceSnapshot,
	prepareTeamWorkerWorkspace,
} from "../../src/team/workspace";
import { assertTeamCatalogRoleSpawnable } from "../../src/team/scope";
import { assertSpawnRole, createTeamTools, createVibeTools } from "../../src/tools/vibe";
import { TeamConfigTool } from "../../src/tools/team-config";
import { BUILTIN_ZETA_SLASH_COMMANDS } from "../../src/slash-commands/builtin-zeta";
import type { SlashCommandRuntime } from "../../src/slash-commands/types";
import { WriteTool } from "../../src/tools/write";
import { ReadTool } from "../../src/tools/read";
import { EditTool } from "../../src/edit/index";
import type { ToolSession } from "../../src/tools";
import { applyTeamConfigOperation, buildTeamStatusReport, handleTeamSubcommand } from "../../src/team/config-ops";
import { projectActiveTeamHub } from "../../src/vibe/team-hub-data";
import { activeTeamEntries } from "../../src/modes/view-model/overlays/active-team-hub";
import { AgentRegistry } from "../../src/registry/agent-registry";
import type { VibeWorkerView } from "../../src/vibe/runtime";
import type { TeamRoomSnapshot } from "../../src/vibe/team-rooms";

function sampleCatalog(): TeamCatalogMarker {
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
				id: "registry",
				purpose: "repository registry and governance metadata",
				lifecycle: "resident",
				scopes: [{ projectId: "zeta", modules: ["cli"] }],
				write: true,
			},
			{
				id: "integrator",
				purpose: "cross-project integration and release staging",
				lifecycle: "resident",
				scopes: [
					{ projectId: "zeta", modules: ["cli", "terminal"] },
					{ projectId: "handbook", modules: ["adr"] },
				],
				write: true,
			},
			{
				id: "legacy",
				purpose: "migrated worker without a project",
				lifecycle: "resident",
				scopes: [],
				write: false,
			},
		],
		policy: {
			defaultLifecycle: "ephemeral",
			maxResidents: 8,
			allowCrossProjectRead: true,
			requireModuleScope: true,
		},
	};
}

let scratch: string;

beforeAll(async () => {
	scratch = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-team-catalog-"));
});

afterAll(async () => {
	await fs.rm(scratch, { recursive: true, force: true });
});

async function writeCatalog(teamRoot: string, catalog: unknown): Promise<void> {
	await fs.mkdir(path.join(teamRoot, ".zeta"), { recursive: true });
	await fs.writeFile(path.join(teamRoot, ".zeta", "team.json"), `${JSON.stringify(catalog, null, "\t")}\n`, "utf8");
}

describe("Team catalog schema v2", () => {
	test("parses, validates and atomically writes a v2 marker", async () => {
		const marker = parseTeamCatalogMarker(sampleCatalog());
		expect(marker.schemaVersion).toBe(2);
		expect(marker.projects.map(project => project.id)).toEqual(["zeta", "handbook"]);
		expect(marker.roles.map(role => role.id)).toEqual(["registry", "integrator", "legacy"]);
		const teamRoot = path.join(scratch, "write-v2");
		await writeTeamMarkerFileAtomic(path.join(teamRoot, ".zeta", "team.json"), marker);
		const read = await readTeamMarkerFile(teamRoot);
		expect(read?.schemaVersion).toBe(2);
		expect(read).toEqual(marker);
		const entries = await fs.readdir(path.join(teamRoot, ".zeta"));
		expect(entries.filter(entry => entry.endsWith(".tmp"))).toEqual([]);
	});

	test("accepts a readable v1 marker and rejects unsupported versions", () => {
		const v1 = parseTeamMarkerValue({ schemaVersion: 1, kind: "team", teamId: "t", name: "Team" });
		expect(v1.schemaVersion).toBe(1);
		expect(() => parseTeamMarkerValue({ schemaVersion: 3, kind: "team", teamId: "t", name: "Team" })).toThrow(
			/Unsupported team marker schemaVersion/,
		);
	});

	test("rejects invalid slugs, kinds, unknown fields, overlapping modules and missing scopes", () => {
		expect(isTeamSlug("registry")).toBe(true);
		expect(isTeamSlug("Registry")).toBe(false);
		expect(isTeamSlug("docs-fix")).toBe(true);
		expect(globsOverlap("packages/coding-agent/**", "packages/coding-agent/team/**")).toBe(true);
		expect(globsOverlap("packages/coding-agent/**", "terminal/**")).toBe(false);
		expect(matchesTeamGlob("packages/coding-agent/src/a.ts", "packages/coding-agent/**")).toBe(true);
		expect(matchesTeamGlob("terminal/app.tsx", "packages/coding-agent/**")).toBe(false);

		const base = sampleCatalog();
		expect(() => parseTeamCatalogMarker({ ...base, projects: [{ ...base.projects[0]!, id: "Bad" }] })).toThrow(
			/expected slug/,
		);
		expect(() =>
			parseTeamCatalogMarker({
				...base,
				projects: [{ ...base.projects[0]!, kind: "svn" }],
			}),
		).toThrow(/kind/);
		expect(() => parseTeamCatalogMarker({ ...base, extra: true })).toThrow(/unknown field/);
		expect(() =>
			parseTeamCatalogMarker({
				...base,
				projects: [
					{
						...base.projects[0]!,
						modules: [
							{ id: "a", paths: ["packages/coding-agent/**"] },
							{ id: "b", paths: ["packages/coding-agent/team/**"] },
						],
					},
				],
			}),
		).toThrow(/overlap/);
		expect(() =>
			parseTeamCatalogMarker({
				...base,
				roles: [{ ...base.roles[0]!, scopes: [{ projectId: "zeta", modules: ["missing"] }] }],
			}),
		).toThrow(/no module "missing"/);
		expect(() =>
			parseTeamCatalogMarker({
				...base,
				roles: [{ ...base.roles[0]!, scopes: [{ projectId: "missing", modules: ["cli"] }] }],
			}),
		).toThrow(/unknown project "missing"/);
		expect(() =>
			parseTeamCatalogMarker({
				...base,
				roles: [{ ...base.roles[0]!, id: "worker", scopes: [] }],
			}),
		).toThrow(/at least one scope/);
	});

	test("policy defaults apply when omitted", () => {
		const base = sampleCatalog() as unknown as Record<string, unknown>;
		delete base.policy;
		const parsed = parseTeamCatalogMarker(base);
		expect(parsed.policy).toEqual({
			defaultLifecycle: "ephemeral",
			maxResidents: 8,
			allowCrossProjectRead: true,
			requireModuleScope: true,
		});
	});

	test("role.put enforces the integration-only root module rule", () => {
		const catalog = replaceProjectInCatalog(sampleCatalog(), {
			id: "mono",
			name: "mono",
			kind: "dir",
			root: "docs/mono",
			modules: [{ id: "root", paths: ["**"] }],
		});
		expect(() =>
			replaceRoleInCatalog(catalog, {
				id: "single",
				purpose: "single-project root writer",
				lifecycle: "ephemeral",
				scopes: [{ projectId: "mono", modules: ["root"] }],
				write: true,
			}),
		).toThrow(/only for an integration role/);
		const next = replaceRoleInCatalog(catalog, {
			id: "integrator-two",
			purpose: "spans projects",
			lifecycle: "resident",
			scopes: [
				{ projectId: "mono", modules: ["root"] },
				{ projectId: "handbook", modules: ["adr"] },
			],
			write: true,
		});
		expect(next.roles.some(role => role.id === "integrator-two")).toBe(true);
	});
});

describe("v1 to v2 idempotent upgrade", () => {
	test("seeds projects and roles from repos and worker identities; second call is a no-op", async () => {
		const teamRoot = path.join(scratch, "upgrade-team");
		await fs.mkdir(path.join(teamRoot, ".zeta"), { recursive: true });
		await fs.mkdir(path.join(teamRoot, "repos", "zeta"), { recursive: true });
		await fs.mkdir(path.join(teamRoot, "repos", "handbook"), { recursive: true });
		await fs.writeFile(
			path.join(teamRoot, ".zeta", "team.json"),
			`${JSON.stringify({ schemaVersion: 1, kind: "team", teamId: "linxira", name: "Linxira" })}\n`,
			"utf8",
		);
		const worktree = path.join(teamRoot, "worktrees", "zeta", "docs", "home");
		await fs.mkdir(worktree, { recursive: true });
		const first = await upgradeTeamCatalog(teamRoot, {
			workers: [{ role: "docs", cwd: worktree, lifecycle: "ephemeral" }, { role: "orphan" }],
		});
		expect(first.upgraded).toBe(true);
		expect(first.catalog.schemaVersion).toBe(2);
		expect(first.catalog.projects.map(project => project.id)).toEqual(["handbook", "zeta"]);
		expect(first.catalog.projects.find(project => project.id === "zeta")).toMatchObject({
			kind: "git",
			root: "repos/zeta",
			modules: [{ id: "root", paths: ["**"] }],
		});
		const docs = first.catalog.roles.find(role => role.id === "docs");
		expect(docs).toMatchObject({
			lifecycle: "ephemeral",
			scopes: [{ projectId: "zeta", modules: ["root"] }],
		});
		expect(first.catalog.roles.find(role => role.id === "legacy")).toMatchObject({ scopes: [], write: false });
		const bytes = await fs.readFile(path.join(teamRoot, ".zeta", "team.json"), "utf8");
		const second = await upgradeTeamCatalog(teamRoot, { workers: [{ role: "docs" }] });
		expect(second.upgraded).toBe(false);
		expect(await fs.readFile(path.join(teamRoot, ".zeta", "team.json"), "utf8")).toBe(bytes);
	});

	test("v1 remains readable and blocks new worker spawn with an upgrade hint", () => {
		const catalog = sampleCatalog();
		expect(availableRoleIds(catalog)).toEqual(["registry", "integrator", "legacy"]);
		expect(() =>
			assertSpawnRole("registry", undefined, {
				legacyTeamId: "linxira",
			}),
		).toThrow(/schema v1.*team\.upgrade|team\.upgrade/);
	});
});

describe("catalog role admission for spawn", () => {
	test("rejects unknown, retired, unscoped and duplicate roles with useful lists", () => {
		const catalog = sampleCatalog();
		expect(() => assertTeamCatalogRoleSpawnable(catalog, "registry-audit")).toThrow(
			/Available roles: registry, integrator, legacy/,
		);
		expect(() => assertTeamCatalogRoleSpawnable(catalog, "legacy")).toThrow(/no project\/module scope/);
		const retired = replaceRoleInCatalog(catalog, { id: "registry", retired: true, reason: "done" });
		expect(() => assertTeamCatalogRoleSpawnable(retired, "registry")).toThrow(/retired/);
		expect(typeof retired.roles.find(role => role.id === "registry")?.retiredAt).toBe("number");

		expect(() => assertSpawnRole("docs", { id: "docs-1", state: "idle" }, { catalog })).toThrow(
			/already belongs to docs-1/,
		);
		expect(() => assertSpawnRole("registry", undefined, { newGeneration: true, catalog })).not.toThrow();
		expect(() =>
			assertSpawnRole("registry", { id: "registry-1", state: "running" }, { newGeneration: true, catalog }),
		).toThrow(/live turn/);
		expect(() => assertSpawnRole("new-role", undefined, {})).not.toThrow();
	});
});

describe("Team module leases and write scope", () => {
	test("one writer per project/module; integration role holds two leases and stale leases are reclaimable", async () => {
		const teamRoot = path.join(scratch, "lease-team");
		const catalog = sampleCatalog();
		await writeCatalog(teamRoot, catalog);
		const manager = new TeamLeaseManager(teamRoot, { staleMs: 1000 });
		const leases = await acquireRoleModuleLeases(manager, catalog, "integrator", {
			agentId: "integrator-1",
			sessionId: "parent-1",
			now: 10_000,
		});
		expect(leases.map(lease => `${lease.projectId}/${lease.moduleId}`).sort()).toEqual([
			"handbook/adr",
			"zeta/cli",
			"zeta/terminal",
		]);
		await expect(
			acquireRoleModuleLeases(manager, catalog, "registry", { agentId: "registry-1", now: 10_000 }),
		).rejects.toBeInstanceOf(TeamLeaseConflictError);
		const listed = await manager.list(10_500);
		expect(listed.every(entry => !entry.stale)).toBe(true);
		const stale = await manager.list(20_000);
		expect(stale.every(entry => entry.stale)).toBe(true);
		const reclaimed = await manager.reclaimStale(20_000);
		expect(reclaimed).toHaveLength(3);
		const after = await acquireRoleModuleLeases(manager, catalog, "registry", {
			agentId: "registry-1",
			now: 20_100,
		});
		expect(after.map(lease => `${lease.projectId}/${lease.moduleId}`)).toEqual(["zeta/cli"]);
		await Promise.all(after.map(lease => lease.release()));
	});

	test("write guard hard-denies outside module paths and outside the workspace", () => {
		const teamRoot = path.join(scratch, "scope-team");
		const workspaceRoot = path.join(teamRoot, "worktrees", "zeta", "registry", "home");
		const catalog = sampleCatalog();
		const role = catalog.roles.find(entry => entry.id === "registry")!;
		const scope = buildTeamWorkerScope({
			teamRoot,
			catalog,
			role,
			projectId: "zeta",
			workspaceRoot,
		});
		expect(isPathAllowedByTeamScope(scope, path.join(workspaceRoot, "packages/coding-agent/src/a.ts"))).toBe(true);
		expect(isPathAllowedByTeamScope(scope, path.join(workspaceRoot, "terminal/app.tsx"))).toBe(false);
		expect(isPathAllowedByTeamScope(scope, path.join(teamRoot, ".zeta/team.json"))).toBe(false);
		expect(() =>
			assertTeamWriteAllowed(
				{ cwd: workspaceRoot, teamWriteScope: scope },
				path.join(workspaceRoot, "terminal/app.tsx"),
			),
		).toThrow(/outside role "registry" module scope/);
		expect(() =>
			assertTeamWriteAllowed(
				{ cwd: workspaceRoot, teamWriteScope: scope },
				path.join(teamRoot, "repos/zeta/README.md"),
			),
		).toThrow(/outside the role's project workspace/);
		const readOnly = buildTeamWorkerScope({
			teamRoot,
			catalog,
			role: { ...role, id: "viewer", write: false },
			projectId: "zeta",
			workspaceRoot,
		});
		expect(() =>
			assertTeamWriteAllowed(
				{ cwd: workspaceRoot, teamWriteScope: readOnly },
				path.join(workspaceRoot, "packages/coding-agent/a.ts"),
			),
		).toThrow(/read-only/);
	});

	test("read policy allows cross-project reads by default and denies them when policy disables it", async () => {
		const teamRoot = path.join(scratch, "read-policy-team");
		const workspaceRoot = path.join(teamRoot, "worktrees", "zeta", "registry", "home");
		const catalog = sampleCatalog();
		const role = catalog.roles.find(entry => entry.id === "registry")!;
		const scope = buildTeamWorkerScope({ teamRoot, catalog, role, projectId: "zeta", workspaceRoot });
		expect(() =>
			assertTeamReadAllowed(
				{ cwd: workspaceRoot, teamWriteScope: scope },
				path.join(teamRoot, "docs/handbook/adr/001.md"),
			),
		).not.toThrow();
		const closedCatalog: TeamCatalogMarker = {
			...catalog,
			policy: { ...catalog.policy, allowCrossProjectRead: false },
		};
		const closedScope = buildTeamWorkerScope({
			teamRoot,
			catalog: closedCatalog,
			role,
			projectId: "zeta",
			workspaceRoot,
		});
		expect(() =>
			assertTeamReadAllowed(
				{ cwd: workspaceRoot, teamWriteScope: closedScope },
				path.join(workspaceRoot, "packages/coding-agent/a.ts"),
			),
		).not.toThrow();
		expect(() =>
			assertTeamReadAllowed(
				{ cwd: workspaceRoot, teamWriteScope: closedScope },
				path.join(teamRoot, "docs/handbook/adr/001.md"),
			),
		).toThrow(/allowCrossProjectRead is false/);
		const otherFile = path.join(teamRoot, "docs/handbook/adr/001.md");
		await fs.mkdir(path.dirname(otherFile), { recursive: true });
		await fs.writeFile(otherFile, "other project\n", "utf8");
		await fs.mkdir(path.join(workspaceRoot, "packages/coding-agent"), { recursive: true });
		await fs.writeFile(path.join(workspaceRoot, "packages/coding-agent/a.ts"), "owned\n", "utf8");
		const readSession: ToolSession = {
			cwd: workspaceRoot,
			hasUI: false,
			settings: Settings.isolated(),
			getSessionFile: () => null,
			getSessionSpawns: () => "*",
			teamWriteScope: closedScope,
		};
		const read = new ReadTool(readSession);
		await expect(read.execute("r1", { path: otherFile })).rejects.toThrow(/Team read policy denied/);
		const own = await read.execute("r2", { path: path.join(workspaceRoot, "packages/coding-agent/a.ts") });
		expect(JSON.stringify(own.content)).toContain("owned");
	});

	test("write and edit tools reject out-of-scope files while allowing module writes", async () => {
		const teamRoot = path.join(scratch, "tool-guard-team");
		const workspaceRoot = path.join(teamRoot, "worktrees", "zeta", "registry", "home");
		await fs.mkdir(path.join(workspaceRoot, "packages/coding-agent"), { recursive: true });
		await fs.mkdir(path.join(workspaceRoot, "terminal"), { recursive: true });
		await fs.writeFile(path.join(workspaceRoot, "packages/coding-agent/a.ts"), "export const a = 1;\n", "utf8");
		await fs.writeFile(path.join(workspaceRoot, "terminal/app.tsx"), "export const app = 1;\n", "utf8");
		const catalog = sampleCatalog();
		const role = catalog.roles.find(entry => entry.id === "registry")!;
		const scope = buildTeamWorkerScope({ teamRoot, catalog, role, projectId: "zeta", workspaceRoot });
		const session: ToolSession = {
			cwd: workspaceRoot,
			hasUI: false,
			settings: Settings.isolated(),
			getSessionFile: () => null,
			getSessionSpawns: () => "*",
			teamWriteScope: scope,
		};
		const write = new WriteTool(session);
		await expect(write.execute("w1", { path: "terminal/app.tsx", content: "hacked\n" })).rejects.toThrow(
			/Team write lease denied/,
		);
		const allowed = await write.execute("w2", {
			path: "packages/coding-agent/b.ts",
			content: "export const b = 2;\n",
		});
		expect(allowed.content[0]).toMatchObject({ type: "text" });
		expect(await fs.readFile(path.join(workspaceRoot, "packages/coding-agent/b.ts"), "utf8")).toContain("b = 2");

		const edit = new EditTool(session, "replace");
		const denied = await edit.execute("e1", {
			path: path.join(workspaceRoot, "terminal/app.tsx"),
			old_string: "app = 1",
			new_string: "app = 2",
		});
		expect(denied.isError).toBe(true);
		expect(JSON.stringify(denied.content)).toContain("Team write lease denied");
		expect(await fs.readFile(path.join(workspaceRoot, "terminal/app.tsx"), "utf8")).toContain("app = 1");
		const editOk = await edit.execute("e2", {
			path: path.join(workspaceRoot, "packages/coding-agent/a.ts"),
			old_string: "a = 1",
			new_string: "a = 3",
		});
		expect(editOk.isError).not.toBe(true);
		expect(await fs.readFile(path.join(workspaceRoot, "packages/coding-agent/a.ts"), "utf8")).toContain("a = 3");
		expect(() => assertTeamWriteGlobAllowed(session, path.join(workspaceRoot, "terminal/*.tsx"))).toThrow(
			/Team write lease denied/,
		);
	});
});

describe("non-Git workspace adapter and shell post-turn audit", () => {
	test("dir/docs project copies on first spawn without git and audits out-of-scope shell changes", async () => {
		const teamRoot = path.join(scratch, "docs-team");
		const catalog: TeamCatalogMarker = {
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
					purpose: "handbook editor",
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
		};
		await writeCatalog(teamRoot, catalog);
		await fs.mkdir(path.join(teamRoot, "docs/handbook/adr"), { recursive: true });
		await fs.writeFile(path.join(teamRoot, "docs/handbook/adr/001.md"), "original\n", "utf8");
		const workspace = await prepareTeamWorkerWorkspace({
			teamRoot,
			catalog,
			role: catalog.roles[0]!,
			projectId: "handbook",
		});
		expect(workspace.projectKind).toBe("docs");
		expect(workspace.created).toBe(true);
		expect(await fs.readFile(path.join(workspace.workspaceRoot, "adr/001.md"), "utf8")).toBe("original\n");
		expect(await fs.stat(path.join(workspace.workspaceRoot, ".git")).catch(() => undefined)).toBeUndefined();
		const role = catalog.roles[0]!;
		const scope = buildTeamWorkerScope({
			teamRoot,
			catalog,
			role,
			projectId: "handbook",
			workspaceRoot: workspace.workspaceRoot,
		});
		const before = await captureTeamWorkspaceSnapshot(scope);
		// Simulate shell writes: one in-scope edit and one out-of-scope file.
		await fs.writeFile(path.join(workspace.workspaceRoot, "adr/001.md"), "edited\n", "utf8");
		await fs.mkdir(path.join(workspace.workspaceRoot, "outside"), { recursive: true });
		await fs.writeFile(path.join(workspace.workspaceRoot, "outside/leak.md"), "leak\n", "utf8");
		const report = await auditAndRevertTeamTurn(scope, before);
		expect(report.violations).toEqual(["outside/leak.md"]);
		expect(report.reverted).toEqual(["outside/leak.md"]);
		expect(
			await fs.stat(path.join(workspace.workspaceRoot, "outside/leak.md")).catch(() => undefined),
		).toBeUndefined();
		expect(await fs.readFile(path.join(workspace.workspaceRoot, "adr/001.md"), "utf8")).toBe("edited\n");
	});
});

describe("git workspace shell audit", () => {
	test("git shell changes outside module paths are reported and reverted", async () => {
		const teamRoot = path.join(scratch, "git-team");
		const repoRoot = path.join(teamRoot, "repos", "zeta");
		await fs.mkdir(repoRoot, { recursive: true });
		await fs.writeFile(path.join(repoRoot, "base.txt"), "base\n", "utf8");
		const git = async (args: string[]) => {
			const child = Bun.spawn(["git", ...args], { cwd: repoRoot, stdout: "ignore", stderr: "ignore" });
			await child.exited;
		};
		await git(["init", "-q", "-b", "main"]);
		await git(["add", "."]);
		await git(["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-qm", "init"]);
		const catalog = sampleCatalog();
		const role = catalog.roles.find(entry => entry.id === "registry")!;
		const scope = buildTeamWorkerScope({
			teamRoot,
			catalog,
			role,
			projectId: "zeta",
			workspaceRoot: repoRoot,
		});
		const before = await captureTeamWorkspaceSnapshot(scope);
		await fs.mkdir(path.join(repoRoot, "packages/coding-agent"), { recursive: true });
		await fs.writeFile(path.join(repoRoot, "packages/coding-agent/a.ts"), "export const a = 1;\n", "utf8");
		await fs.mkdir(path.join(repoRoot, "terminal"), { recursive: true });
		await fs.writeFile(path.join(repoRoot, "terminal/leak.tsx"), "leak\n", "utf8");
		const report = await auditAndRevertTeamTurn(scope, before);
		expect(report.violations).toEqual(["terminal/leak.tsx"]);
		expect(report.reverted).toEqual(["terminal/leak.tsx"]);
		expect(await fs.stat(path.join(repoRoot, "terminal/leak.tsx")).catch(() => undefined)).toBeUndefined();
		expect(await fs.readFile(path.join(repoRoot, "packages/coding-agent/a.ts"), "utf8")).toContain("a = 1");
	});
});

describe("team_config operations, retirement and observability", () => {
	test("lead-only team_config rejects worker sessions and performs atomic catalog ops", async () => {
		const teamRoot = path.join(scratch, "config-team");
		await writeCatalog(teamRoot, { schemaVersion: 1, kind: "team", teamId: "linxira", name: "Linxira" });
		await fs.mkdir(path.join(teamRoot, "repos", "zeta"), { recursive: true });
		const upgraded = await applyTeamConfigOperation(teamRoot, "team.upgrade", {
			context: { cwd: teamRoot },
		});
		expect(upgraded.changed).toBe(true);
		const projectResult = await applyTeamConfigOperation(teamRoot, "project.put", {
			project: {
				id: "handbook",
				name: "handbook",
				kind: "docs",
				root: "docs/handbook",
				modules: [{ id: "adr", paths: ["adr/**"] }],
			},
		});
		expect(projectResult.changed).toBe(true);
		const roleResult = await applyTeamConfigOperation(teamRoot, "role.put", {
			role: {
				id: "editor",
				purpose: "handbook editing",
				lifecycle: "ephemeral",
				scopes: [{ projectId: "handbook", modules: ["adr"] }],
				write: true,
			},
		});
		expect(roleResult.changed).toBe(true);
		const listed = await applyTeamConfigOperation(teamRoot, "role.list");
		expect(String(listed.text)).toContain("editor");
		const retired = await applyTeamConfigOperation(teamRoot, "role.put", {
			role: { id: "editor", retired: true, reason: "done" },
		});
		expect(retired.text).toContain("Retired role");
		const roles = (await readTeamMarkerFile(teamRoot)) as TeamCatalogMarker;
		expect(typeof roles.roles.find(role => role.id === "editor")?.retiredAt).toBe("number");

		const before = await fs.readFile(path.join(teamRoot, ".zeta", "team.json"), "utf8");
		await expect(
			applyTeamConfigOperation(teamRoot, "project.put", {
				project: {
					id: "bad",
					name: "bad",
					kind: "git",
					root: "repos/bad",
					modules: [
						{ id: "a", paths: ["src/**"] },
						{ id: "b", paths: ["src/nested/**"] },
					],
				},
			}),
		).rejects.toThrow(/overlap/);
		expect(await fs.readFile(path.join(teamRoot, ".zeta", "team.json"), "utf8")).toBe(before);

		const command = await handleTeamSubcommand(["project", "list"], { cwd: teamRoot });
		expect(command?.ok).toBe(true);
		expect(command?.text).toContain("handbook");
		const roleCommand = await handleTeamSubcommand(["role", "list"], { cwd: teamRoot });
		expect(roleCommand?.text).toContain("retired");
		const upgradeCommand = await handleTeamSubcommand(["upgrade"], { cwd: teamRoot });
		expect(upgradeCommand?.text).toContain("already schema v2");
	});

	test("team_config tool is lead-only and present only in Team tools", async () => {
		const session: ToolSession = {
			cwd: scratch,
			hasUI: false,
			settings: Settings.isolated(),
			getSessionFile: () => null,
			getSessionSpawns: () => "*",
			taskDepth: 1,
		};
		expect(createVibeTools(session).some(tool => tool.name === "team_config")).toBe(false);
		expect(createTeamTools(session).some(tool => tool.name === "team_config")).toBe(true);
		await expect(new TeamConfigTool(session).execute("t1", { op: "project.list" })).rejects.toThrow(/lead\/owner/);

		const teamRoot = path.join(scratch, "tool-team");
		await writeCatalog(teamRoot, sampleCatalog());
		const leadSession: ToolSession = {
			cwd: teamRoot,
			hasUI: false,
			settings: Settings.isolated(),
			getSessionFile: () => null,
			getSessionSpawns: () => "*",
			taskDepth: 0,
		};
		const tool = new TeamConfigTool(leadSession);
		const listed = await tool.execute("t2", { op: "project.list" });
		expect(listed.content[0]).toMatchObject({ type: "text" });
		expect(JSON.stringify(listed.content)).toContain("handbook");
		const put = await tool.execute("t3", {
			op: "role.put",
			role: {
				id: "writer",
				purpose: "writes notes",
				lifecycle: "ephemeral",
				scopes: [{ projectId: "handbook", modules: ["adr"] }],
				write: true,
			},
		});
		expect(JSON.stringify(put.content)).toContain("Saved role");
		expect(JSON.stringify(await readTeamMarkerFile(teamRoot))).toContain("writer");

		const teamCommand = BUILTIN_ZETA_SLASH_COMMANDS.find(command => command.name === "team");
		if (!teamCommand?.handle) throw new Error("team slash command handler missing");
		const output: string[] = [];
		const runtime = {
			cwd: teamRoot,
			session: { getAgentId: () => "Main" },
			sessionManager: { getSessionId: () => "s1", getSessionFile: () => null, getCwd: () => teamRoot },
			settings: Settings.isolated(),
			output: async (text: string) => {
				output.push(text);
			},
		} as unknown as SlashCommandRuntime;
		const result = await (teamCommand.handle as Function)(
			{ name: "team", args: "role list", text: "/team role list" },
			runtime,
		);
		expect(result).toMatchObject({ consumed: true });
		expect(output.join("\n")).toContain("writer");
	});

	test("Hub, vibe_list rows and team status show project/module/lease/lifecycle/summary and retired history", async () => {
		const teamRoot = path.join(scratch, "status-team");
		const catalog: TeamCatalogMarker = {
			...sampleCatalog(),
			policy: { ...sampleCatalog().policy, maxResidents: 1 },
		};
		await writeCatalog(teamRoot, catalog);
		const retiredCatalog = replaceRoleInCatalog(catalog, { id: "registry", retired: true });
		await writeTeamMarkerFileAtomic(path.join(teamRoot, ".zeta", "team.json"), retiredCatalog);
		const scopeRoot = path.join(teamRoot, "worktrees", "zeta", "registry", "home");
		await fs.mkdir(path.join(scopeRoot, "packages/coding-agent"), { recursive: true });
		const workers: VibeWorkerView[] = [
			{
				id: "registry-1",
				identity: { role: "registry", generation: 2, lifecycle: "resident" },
				cli: "fast",
				state: "idle",
				createdAt: 1,
				lastActivityAt: 2,
				turns: 1,
				queued: 0,
				projectId: "zeta",
				modules: ["cli"],
				lease: { projectId: "zeta", modules: ["cli"], status: "held" },
				lastSummary: "tests pass",
				violations: ["terminal/app.tsx"],
			},
			{
				id: "ghost-1",
				identity: { role: "missing-role", generation: 1, lifecycle: "ephemeral" },
				cli: "fast",
				state: "idle",
				createdAt: 3,
				lastActivityAt: 4,
				turns: 0,
				queued: 0,
			},
		];
		const registry = new AgentRegistry();
		registry.register({ id: "Main", displayName: "Main", kind: "main", status: "idle", session: null });
		const at = new Date(0).toISOString();
		const rooms: TeamRoomSnapshot = {
			teamKey: "team-key",
			ownerScope: { ownerId: "Main", parentSessionId: "p", parentSessionFile: "/tmp/p.jsonl" },
			owner: { agentId: "Main", role: "owner", label: "Main" },
			team: {
				room: "team",
				roomId: "team_room",
				name: "Team",
				createdAt: at,
				updatedAt: at,
				events: [],
				lastSeq: 0,
				unreadBy: {},
				members: [
					{ agentId: "Main", role: "owner", label: "Main" },
					{ agentId: "registry-1", role: "worker", label: "registry-1" },
				],
			},
			mains: {
				room: "mains",
				roomId: "mains_room",
				name: "Mains",
				createdAt: at,
				updatedAt: at,
				events: [],
				lastSeq: 0,
				unreadBy: {},
				members: [],
			},
		};
		const hub = projectActiveTeamHub(rooms, workers, registry);
		const registryRow = hub.agents.find(agent => agent.id === "registry-1")!;
		expect(registryRow).toMatchObject({
			projectId: "zeta",
			modules: ["cli"],
			lease: { projectId: "zeta", modules: ["cli"], status: "held" },
			lifecycle: "resident",
			generation: 2,
			lastSummary: "tests pass",
		});
		const entries = activeTeamEntries(hub, "", [], 0);
		const row = entries.find(entry => entry.id === "agent:registry-1")!;
		expect(row.annotation).toContain("zeta");
		expect(row.annotation).toContain("cli");
		expect(row.annotation).toContain("lease");
		expect(row.annotation).toContain("resident");
		expect(row.annotation).toContain("tests pass");

		const status = await buildTeamStatusReport({ cwd: teamRoot, workers });
		expect(status.data.schemaVersion).toBe(2);
		expect(status.data.retiredRoles).toBe(1);
		expect(status.data.unboundWorkers).toEqual(["ghost-1"]);
		expect(status.data.outOfScopeChanges).toEqual([{ workerId: "registry-1", paths: ["terminal/app.tsx"] }]);
		expect(status.text).toContain("resident cap");
		expect(status.text).toContain("Unbound workers");
		// Retired role stays in the catalog tombstone: historical worker facts remain addressable.
		expect(typeof retiredCatalog.roles.find(entry => entry.id === "registry")?.retiredAt).toBe("number");
	});

	test("multi-project integration role can resolve its project from cwd and read across projects", () => {
		const catalog = sampleCatalog();
		const integrator = catalog.roles.find(role => role.id === "integrator")!;
		expect(catalog.policy.allowCrossProjectRead).toBe(true);
		expect(
			resolveRoleProject(catalog, integrator, {
				teamRoot: "/tmp/team",
				cwd: "docs/handbook",
			})?.id,
		).toBe("handbook");
		expect(resolveRoleProject(catalog, integrator, { teamRoot: "/tmp/team" })?.id).toBe("zeta");
	});
});

describe("ADR-0128 acceptance regressions", () => {
	test("an omitted role lifecycle falls back to policy.defaultLifecycle", () => {
		const base = sampleCatalog();
		const parsed = parseTeamCatalogMarker({
			...base,
			roles: base.roles.map(role => {
				const { lifecycle: _lifecycle, ...rest } = role;
				return rest;
			}),
			policy: { ...base.policy, defaultLifecycle: "ephemeral" },
		});
		expect(parsed.roles.map(role => role.lifecycle)).toEqual(["ephemeral", "ephemeral", "ephemeral"]);
		expect(() =>
			replaceRoleInCatalog(
				{ ...base, policy: { ...base.policy, defaultLifecycle: "ephemeral" } },
				{
					id: "reviewer",
					purpose: "reviews cli changes",
					scopes: [{ projectId: "zeta", modules: ["cli"] }],
					write: true,
				},
			),
		).not.toThrow();
	});

	test("a copy-on-write workspace never rolls back through the project source", async () => {
		const teamRoot = path.join(scratch, "cow-team");
		const catalog = sampleCatalog();
		const projectRoot = path.join(teamRoot, "docs/handbook");
		await fs.mkdir(path.join(projectRoot, "adr"), { recursive: true });
		await fs.writeFile(path.join(projectRoot, "adr/001.md"), "source\n", "utf8");
		const role = catalog.roles.find(entry => entry.id === "integrator")!;
		// A worker bound to the project root itself has no isolated copy.
		const scope = buildTeamWorkerScope({
			teamRoot,
			catalog: { ...catalog, projects: catalog.projects.map(project => ({ ...project, inPlace: true })) },
			role,
			projectId: "handbook",
			workspaceRoot: projectRoot,
		});
		const before = await captureTeamWorkspaceSnapshot(scope);
		await fs.mkdir(path.join(projectRoot, "outside"), { recursive: true });
		await fs.writeFile(path.join(projectRoot, "outside/leak.md"), "leak\n", "utf8");
		const report = await auditAndRevertTeamTurn(scope, before);
		expect(report.violations).toEqual(["outside/leak.md"]);
		// In place: reported, never deleted from the only copy.
		expect(report.unreverted).toEqual(["outside/leak.md"]);
		expect(await fs.readFile(path.join(projectRoot, "outside/leak.md"), "utf8")).toBe("leak\n");
	});

	test("concurrent catalog writes serialize instead of losing an update", async () => {
		const teamRoot = path.join(scratch, "lock-team");
		await writeCatalog(teamRoot, sampleCatalog());
		const [left, right] = await Promise.all([
			applyTeamConfigOperation(teamRoot, "project.put", {
				project: {
					id: "alpha",
					name: "alpha",
					kind: "dir",
					root: "docs/alpha",
					modules: [{ id: "src", paths: ["**"] }],
				},
			}),
			applyTeamConfigOperation(teamRoot, "project.put", {
				project: {
					id: "beta",
					name: "beta",
					kind: "dir",
					root: "docs/beta",
					modules: [{ id: "src", paths: ["**"] }],
				},
			}),
		]);
		expect(left.changed && right.changed).toBe(true);
		const marker = (await readTeamMarkerFile(teamRoot)) as TeamCatalogMarker;
		expect(marker.projects.map(project => project.id)).toContain("alpha");
		expect(marker.projects.map(project => project.id)).toContain("beta");
	});

	test("/team status keeps out-of-scope changes after the in-memory record is gone", async () => {
		const teamRoot = path.join(scratch, "durable-status-team");
		await writeCatalog(teamRoot, sampleCatalog());
		const { appendTeamAudit } = await import("../../src/team/audit");
		appendTeamAudit(teamRoot, {
			action: "worker.violation",
			outcome: "error",
			agentId: "registry-9",
			roleId: "registry",
			violations: ["terminal/leak.tsx"],
			reverted: ["terminal/leak.tsx"],
			unreverted: [],
		});
		const status = await buildTeamStatusReport({ cwd: teamRoot, workers: [] });
		expect(status.data.outOfScopeChanges).toEqual([{ workerId: "registry-9", paths: ["terminal/leak.tsx"] }]);
		expect(status.text).toContain("terminal/leak.tsx");
	});
});
