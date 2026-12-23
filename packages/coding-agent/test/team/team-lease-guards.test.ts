/**
 * Team lease/guard/audit regressions (D4, D5, D6, D13, D14, D15, D16):
 *
 * - read-only roles never take write leases or fall back to all project modules;
 * - concurrent acquire and compare-and-delete release are atomic;
 * - token mismatch / reclaimed leases fail loudly instead of silently no-oping;
 * - relative read/write guards resolve against the worker session cwd;
 * - handler and remote writes cannot bypass the module write guard;
 * - role.put narrow/retire is revalidated by the guard;
 * - config, lease and failure decisions land in the durable append-only audit.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Settings } from "../../src/config/settings";
import { EditTool } from "../../src/edit";
import { InternalUrlRouter } from "../../src/internal-urls/router";
import * as vaultProtocol from "../../src/internal-urls/vault-protocol";
import { VaultProtocolHandler } from "../../src/internal-urls/vault-protocol";
import { appendTeamAudit, readTeamAudit, teamAuditPath } from "../../src/team/audit";
import { writeTeamMarkerFileAtomic, type TeamCatalogMarker } from "../../src/team/catalog";
import { applyTeamConfigOperation } from "../../src/team/config-ops";
import {
	acquireRoleModuleLeases,
	assertTeamReadAllowed,
	assertTeamWriteAllowed,
	buildTeamWorkerScope,
	revalidateTeamWorkerScope,
	TeamLeaseConflictError,
	TeamLeaseLostError,
	TeamLeaseManager,
} from "../../src/team/scope";
import type { ToolSession } from "../../src/tools";
import { WriteTool } from "../../src/tools/write";

function sampleCatalog(overrides: Partial<TeamCatalogMarker> = {}): TeamCatalogMarker {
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
				purpose: "coding agent registry",
				lifecycle: "resident",
				scopes: [{ projectId: "zeta", modules: ["cli"] }],
				write: true,
			},
			{
				id: "viewer",
				purpose: "read-only reviewer",
				lifecycle: "resident",
				scopes: [{ projectId: "zeta", modules: ["terminal"] }],
				write: false,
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

describe("Team lease, guard and audit regressions", () => {
	let scratch: string;

	beforeEach(async () => {
		scratch = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-team-lease-guard-"));
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		VaultProtocolHandler.resetForTests();
		InternalUrlRouter.resetForTests();
		await fs.rm(scratch, { recursive: true, force: true });
	});

	test("D4 read-only role takes no write lease and never falls back to all project modules", async () => {
		const teamRoot = path.join(scratch, "team");
		const base = sampleCatalog();
		const catalog = sampleCatalog({
			policy: { ...base.policy, requireModuleScope: false },
			roles: base.roles.map(role =>
				role.id === "viewer" ? { ...role, scopes: [{ projectId: "zeta", modules: [] }] } : role,
			),
		});
		await writeTeamMarkerFileAtomic(path.join(teamRoot, ".zeta", "team.json"), catalog);
		const manager = new TeamLeaseManager(teamRoot);
		const viewerLeases = await acquireRoleModuleLeases(manager, catalog, "viewer", { agentId: "viewer-1" });
		expect(viewerLeases).toEqual([]);
		expect(await manager.list()).toEqual([]);

		// The write role can still acquire its own module lease.
		const registryLeases = await acquireRoleModuleLeases(manager, catalog, "registry", { agentId: "registry-1" });
		expect(registryLeases.map(lease => `${lease.projectId}/${lease.moduleId}`)).toEqual(["zeta/cli"]);
		await Promise.all(registryLeases.map(lease => lease.release()));

		const workspaceRoot = path.join(teamRoot, "worktrees", "zeta", "viewer", "home");
		const role = catalog.roles.find(entry => entry.id === "viewer")!;
		const scope = buildTeamWorkerScope({ teamRoot, catalog, role, projectId: "zeta", workspaceRoot });
		expect(() =>
			assertTeamWriteAllowed(
				{ cwd: workspaceRoot, teamWriteScope: scope },
				path.join(workspaceRoot, "packages/coding-agent/a.ts"),
			),
		).toThrow(/read-only/);
	});

	test("D5 concurrent acquire yields one writer and release cannot delete a newer owner", async () => {
		const teamRoot = path.join(scratch, "team");
		const manager = new TeamLeaseManager(teamRoot);
		const attempts = await Promise.allSettled(
			Array.from({ length: 8 }, (_, index) =>
				new TeamLeaseManager(teamRoot).acquire({
					projectId: "zeta",
					moduleId: "cli",
					roleId: "registry",
					agentId: `worker-${index}`,
					now: 1_000,
				}),
			),
		);
		const fulfilled = attempts.filter(result => result.status === "fulfilled");
		const rejected = attempts.filter(result => result.status === "rejected");
		expect(fulfilled).toHaveLength(1);
		expect(rejected).toHaveLength(7);
		for (const failure of rejected) expect(failure.reason).toBeInstanceOf(TeamLeaseConflictError);
		const winner = fulfilled[0]!;
		if (winner.status !== "fulfilled") throw new Error("unreachable");
		expect(await manager.list()).toHaveLength(1);

		// Simulate a newer owner with a different token occupying the lease file.
		await manager.createLeaseForTests({
			projectId: "zeta",
			moduleId: "cli",
			roleId: "registry",
			agentId: "newer-owner",
			token: "newer-token",
			pid: process.pid,
			host: os.hostname(),
			acquiredAt: 2_000,
			heartbeatAt: 2_000,
		});
		await expect(winner.value.release()).rejects.toBeInstanceOf(TeamLeaseLostError);
		const entries = await manager.list();
		expect(entries).toHaveLength(1);
		expect(entries[0]).toMatchObject({ agentId: "newer-owner", token: "newer-token" });
	});

	test("D5 parallel stale steal leaves exactly one winner", async () => {
		const teamRoot = path.join(scratch, "team");
		const manager = new TeamLeaseManager(teamRoot, { staleMs: 100 });
		await manager.createLeaseForTests({
			projectId: "zeta",
			moduleId: "cli",
			roleId: "registry",
			agentId: "dead-owner",
			token: "stale-token",
			pid: 999_999,
			host: os.hostname(),
			acquiredAt: 1,
			heartbeatAt: 1,
		});
		const attempts = await Promise.allSettled(
			Array.from({ length: 6 }, (_, index) =>
				new TeamLeaseManager(teamRoot, { staleMs: 100 }).acquire({
					projectId: "zeta",
					moduleId: "cli",
					roleId: "registry",
					agentId: `contender-${index}`,
					now: 10_000,
				}),
			),
		);
		expect(attempts.filter(result => result.status === "fulfilled")).toHaveLength(1);
		expect(await manager.list()).toHaveLength(1);
	});

	test("D6 stale-token heartbeat/release fail loudly instead of silently no-oping", async () => {
		const teamRoot = path.join(scratch, "team");
		const manager = new TeamLeaseManager(teamRoot, { staleMs: 100 });
		const first = await manager.acquire({
			projectId: "zeta",
			moduleId: "cli",
			roleId: "registry",
			agentId: "old-worker",
			now: 1_000,
		});
		const second = await manager.acquire({
			projectId: "zeta",
			moduleId: "cli",
			roleId: "registry",
			agentId: "new-worker",
			now: 2_000,
		});
		expect(second.token).not.toBe(first.token);
		await expect(first.heartbeat()).rejects.toBeInstanceOf(TeamLeaseLostError);
		await expect(first.release()).rejects.toBeInstanceOf(TeamLeaseLostError);
		expect((await manager.list(2_000)).map(entry => entry.agentId)).toEqual(["new-worker"]);
		await expect(second.heartbeat()).resolves.toBeUndefined();
		await expect(second.release()).resolves.toBeUndefined();
	});

	test("D13 relative read/write guards resolve against the worker session cwd", async () => {
		const teamRoot = path.join(scratch, "team");
		const catalog = sampleCatalog({
			policy: { ...sampleCatalog().policy, allowCrossProjectRead: false },
		});
		const workspaceRoot = path.join(teamRoot, "worktrees", "zeta", "registry", "home");
		await fs.mkdir(path.join(workspaceRoot, "packages/coding-agent"), { recursive: true });
		await fs.mkdir(path.join(teamRoot, "docs/handbook/adr"), { recursive: true });
		await fs.writeFile(path.join(teamRoot, "docs/handbook/adr/001.md"), "adr\n", "utf8");
		await fs.writeFile(path.join(workspaceRoot, "packages/coding-agent/a.ts"), "a\n", "utf8");
		const role = catalog.roles.find(entry => entry.id === "registry")!;
		const scope = buildTeamWorkerScope({ teamRoot, catalog, role, projectId: "zeta", workspaceRoot });
		const session = { cwd: workspaceRoot, teamWriteScope: scope };
		expect(() =>
			assertTeamReadAllowed(session, path.join("..", "..", "..", "..", "docs/handbook/adr/001.md")),
		).toThrow(/allowCrossProjectRead is false/);
		expect(() => assertTeamWriteAllowed(session, "packages/coding-agent/new.ts")).not.toThrow();
		expect(() => assertTeamWriteAllowed(session, "terminal/app.tsx")).toThrow(/outside role "registry" module scope/);
	});

	test("D14 handler and remote writes are refused outside the worker's module scope", async () => {
		const teamRoot = path.join(scratch, "team");
		const catalog = sampleCatalog();
		await writeTeamMarkerFileAtomic(path.join(teamRoot, ".zeta", "team.json"), catalog);
		const workspaceRoot = path.join(teamRoot, "worktrees", "zeta", "registry", "home");
		await fs.mkdir(path.join(workspaceRoot, "packages/coding-agent"), { recursive: true });
		const role = catalog.roles.find(entry => entry.id === "registry")!;
		const scope = buildTeamWorkerScope({ teamRoot, catalog, role, projectId: "zeta", workspaceRoot });
		const session: ToolSession = {
			cwd: workspaceRoot,
			hasUI: false,
			settings: Settings.isolated({ "edit.enforceSeenLines": false }),
			getSessionFile: () => null,
			getSessionSpawns: () => "*",
			enableLsp: false,
			teamWriteScope: scope,
		};
		const write = new WriteTool(session);

		// ssh:// is a handler write with no local backing file.
		await expect(write.execute("ssh", { path: "ssh://example.invalid/tmp/out.txt", content: "x" })).rejects.toThrow(
			/Team write lease denied/,
		);
		// proc:// stdin is a handler write with no local backing file.
		await expect(write.execute("proc", { path: "proc://some-job/stdin", content: "x" })).rejects.toThrow(
			/Team write lease denied/,
		);

		// vault:// resolves to a backing file outside the worker workspace.
		const vaultRoot = path.join(scratch, "vault");
		await fs.mkdir(vaultRoot, { recursive: true });
		vi.spyOn(vaultProtocol, "isVaultEnabled").mockReturnValue(true);
		VaultProtocolHandler.setVaultDirectoryForTests({ Work: vaultRoot });
		await expect(write.execute("vault", { path: "vault://Work/note.md", content: "x" })).rejects.toThrow(
			/Team write lease denied/,
		);
		await expect(fs.stat(path.join(vaultRoot, "note.md")).catch(() => undefined)).resolves.toBeUndefined();

		// Remote edit resolves a remote mirror fetch; the guard denies before fetching.
		const edit = new EditTool(session, "replace");
		const edited = await edit.execute("edit-ssh", {
			path: "ssh://example.invalid/tmp/remote.txt",
			old_string: "old",
			new_string: "new",
		});
		expect(edited.isError).toBe(true);
		expect(JSON.stringify(edited.content)).toContain("Team write lease denied");
	});

	test("D15 audit records config/lease success and failure; ledger failures are tolerated", async () => {
		const teamRoot = path.join(scratch, "team");
		await fs.mkdir(path.join(teamRoot, ".zeta"), { recursive: true });
		await writeTeamMarkerFileAtomic(path.join(teamRoot, ".zeta", "team.json"), {
			schemaVersion: 1,
			kind: "team",
			teamId: "linxira",
			name: "Linxira",
		});
		await fs.mkdir(path.join(teamRoot, "repos", "zeta"), { recursive: true });
		await applyTeamConfigOperation(teamRoot, "team.upgrade", { context: { cwd: teamRoot } });
		await applyTeamConfigOperation(teamRoot, "project.put", {
			project: {
				id: "handbook",
				name: "handbook",
				kind: "docs",
				root: "docs/handbook",
				modules: [{ id: "adr", paths: ["adr/**"] }],
			},
		});
		await applyTeamConfigOperation(teamRoot, "role.put", {
			role: {
				id: "editor",
				purpose: "handbook editing",
				lifecycle: "resident",
				scopes: [{ projectId: "handbook", modules: ["adr"] }],
				write: true,
			},
		});
		await expect(applyTeamConfigOperation(teamRoot, "role.put", { role: { id: "bad" } })).rejects.toThrow();

		const manager = new TeamLeaseManager(teamRoot);
		const lease = await manager.acquire({
			projectId: "handbook",
			moduleId: "adr",
			roleId: "editor",
			agentId: "editor-1",
		});
		await expect(
			manager.acquire({ projectId: "handbook", moduleId: "adr", roleId: "editor", agentId: "editor-2" }),
		).rejects.toBeInstanceOf(TeamLeaseConflictError);
		await lease.heartbeat();
		await lease.release();

		const actions = readTeamAudit(teamRoot).map(record => `${record.action}:${record.outcome}`);
		expect(actions).toContain("config.team.upgrade:ok");
		expect(actions).toContain("config.project.put:ok");
		expect(actions).toContain("config.role.put:ok");
		expect(actions).toContain("config.role.put:error");
		expect(actions).toContain("lease.acquire:ok");
		expect(actions).toContain("lease.acquire:error");
		expect(actions).toContain("lease.heartbeat:ok");
		expect(actions).toContain("lease.release:ok");

		// If the ledger path cannot be written, operations still succeed.
		const tolerantRoot = path.join(scratch, "tolerant-team");
		await writeTeamMarkerFileAtomic(path.join(tolerantRoot, ".zeta", "team.json"), sampleCatalog());
		await fs.mkdir(teamAuditPath(tolerantRoot), { recursive: true });
		await fs.mkdir(path.join(tolerantRoot, "repos/zeta"), { recursive: true });
		expect(appendTeamAudit(tolerantRoot, { action: "probe", outcome: "ok" })).toBe(false);
		await expect(
			applyTeamConfigOperation(tolerantRoot, "role.put", {
				role: {
					id: "tolerant",
					purpose: "tolerant ledger",
					lifecycle: "ephemeral",
					scopes: [{ projectId: "zeta", modules: ["terminal"] }],
					write: true,
				},
			}),
		).resolves.toMatchObject({ ok: true, changed: true });
	});

	test("D16 role.put narrowing and retirement revalidate a live worker scope", async () => {
		const teamRoot = path.join(scratch, "team");
		const catalog = sampleCatalog();
		await writeTeamMarkerFileAtomic(path.join(teamRoot, ".zeta", "team.json"), catalog);
		const workspaceRoot = path.join(teamRoot, "worktrees", "zeta", "registry", "home");
		const role = catalog.roles.find(entry => entry.id === "registry")!;
		const scope = buildTeamWorkerScope({ teamRoot, catalog, role, projectId: "zeta", workspaceRoot });
		const session = { cwd: workspaceRoot, teamWriteScope: scope };
		expect(() =>
			assertTeamWriteAllowed(session, path.join(workspaceRoot, "packages/coding-agent/a.ts")),
		).not.toThrow();
		expect(() => assertTeamWriteAllowed(session, path.join(workspaceRoot, "terminal/app.tsx"))).toThrow();

		await applyTeamConfigOperation(teamRoot, "role.put", {
			role: {
				id: "registry",
				purpose: "coding agent terminal only",
				lifecycle: "resident",
				scopes: [{ projectId: "zeta", modules: ["terminal"] }],
				write: true,
			},
		});
		expect(revalidateTeamWorkerScope(scope).modules).toEqual(["terminal"]);
		expect(() => assertTeamWriteAllowed(session, path.join(workspaceRoot, "packages/coding-agent/a.ts"))).toThrow(
			/outside role "registry" module scope/,
		);
		expect(() => assertTeamWriteAllowed(session, path.join(workspaceRoot, "terminal/app.tsx"))).not.toThrow();

		await applyTeamConfigOperation(teamRoot, "role.put", {
			role: { id: "registry", retired: true, reason: "done" },
		});
		expect(() => assertTeamWriteAllowed(session, path.join(workspaceRoot, "terminal/app.tsx"))).toThrow(/retired/);
	});
});
