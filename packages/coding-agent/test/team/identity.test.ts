import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager } from "../../src/session/session-manager";
import {
	buildTeamMainIdentitySection,
	loadTeamIdentity,
	parseTeamIdentityRecord,
	readTeamIdentityHistory,
	recordTeamIdentity,
	replayTeamIdentityRecord,
} from "../../src/team/identity";

let root: string;
let agentDir: string;
let teamRoot: string;
let workspaceRoot: string;
let repoRoot: string;

async function writeText(file: string, text: string): Promise<void> {
	await fs.mkdir(path.dirname(file), { recursive: true });
	await fs.writeFile(file, text, "utf8");
}

async function writeMarker(): Promise<void> {
	await writeText(
		path.join(teamRoot, ".zeta", "team.json"),
		`${JSON.stringify({ schemaVersion: 1, kind: "team", teamId: "linxira", name: "Linxira" }, null, "\t")}\n`,
	);
}

beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-team-identity-"));
	agentDir = path.join(root, "agent-dir");
	teamRoot = path.join(root, "team");
	workspaceRoot = path.join(teamRoot, "worktrees", "zeta", "registry", "home");
	repoRoot = path.join(teamRoot, "repos", "zeta");
	await writeMarker();
	await writeText(path.join(agentDir, "AGENTS.md"), "GLOBAL_USER_RULE\n");
	// The Team root must never provide identity instructions, even if a file exists.
	await writeText(path.join(teamRoot, "AGENTS.md"), "TEAM_ROOT_FORBIDDEN\n");
	await writeText(path.join(teamRoot, ".zeta", "team-profile.md"), "TEAM_PROFILE_ALL\n");
	await writeText(path.join(repoRoot, "AGENTS.md"), "REPO_ZETA_RULE\n");
	await writeText(path.join(workspaceRoot, "AGENTS.md"), "WORKSPACE_REPO_RULE\n");
	await writeText(
		path.join(teamRoot, ".zeta", "personas", "registry.json"),
		JSON.stringify({
			id: "registry",
			name: "Registry Keeper",
			purpose: "keeps registry metadata",
			instructions: "WORKER_PERSONA_RULE",
			model: "openai/gpt-5",
			skills: ["adr"],
		}),
	);
	await writeText(
		path.join(teamRoot, ".zeta", "personas", "main.json"),
		JSON.stringify({
			id: "main",
			name: "Team Lead",
			purpose: "coordinates the team",
			instructions: "MAIN_PERSONA_RULE",
		}),
	);
});

afterAll(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

describe("ADR-0092 five-layer team identity assembly", () => {
	test("worker assembles global -> repo -> team profile -> persona -> assignment and never main's persona", () => {
		const assembly = loadTeamIdentity({
			teamRoot,
			cwd: workspaceRoot,
			workspaceRoot,
			role: "worker",
			roleId: "registry",
			personaId: "registry",
			assignment: "Fix registry index",
			projectId: "zeta",
			modules: ["cli"],
			lifecycle: "resident",
			sessionId: "worker-session",
			agentDir,
		});
		expect(assembly.layers.map(layer => layer.id)).toEqual([
			"global-instructions",
			"repo-instructions",
			"team-profile",
			"persona:registry",
			"assignment-scope",
		]);
		expect(assembly.applied.map(layer => layer.kind)).toEqual([
			"global-instructions",
			"repo-instructions",
			"team-profile",
			"persona-role-pack",
			"assignment-scope",
		]);
		for (const layer of assembly.applied) expect(layer.revision).toMatch(/^sha256:[0-9a-f]{64}$/);
		const prompt = assembly.prompt;
		expect(prompt).toContain("GLOBAL_USER_RULE");
		expect(prompt).toContain("WORKSPACE_REPO_RULE");
		expect(prompt).toContain("TEAM_PROFILE_ALL");
		expect(prompt).toContain("WORKER_PERSONA_RULE");
		expect(prompt).toContain("Fix registry index");
		expect(prompt).toContain("Project: zeta");
		expect(prompt).toContain("Modules: cli");
		expect(prompt).not.toContain("MAIN_PERSONA_RULE");
		expect(prompt).not.toContain("TEAM_ROOT_FORBIDDEN");
		// Layer order in the rendered prompt follows the five-layer contract.
		const order = [
			prompt.indexOf("GLOBAL_USER_RULE"),
			prompt.indexOf("WORKSPACE_REPO_RULE"),
			prompt.indexOf("TEAM_PROFILE_ALL"),
			prompt.indexOf("WORKER_PERSONA_RULE"),
			prompt.indexOf("Fix registry index"),
		];
		expect([...order].sort((a, b) => a - b)).toEqual(order);
	});

	test("main gets its own persona and repo rules but not worker persona or Team-root AGENTS.md", () => {
		const atRoot = loadTeamIdentity({
			teamRoot,
			cwd: teamRoot,
			workspaceRoot: teamRoot,
			role: "main",
			sessionId: "main-session",
			agentDir,
		});
		expect(atRoot.prompt).toContain("GLOBAL_USER_RULE");
		expect(atRoot.prompt).toContain("TEAM_PROFILE_ALL");
		expect(atRoot.prompt).toContain("MAIN_PERSONA_RULE");
		expect(atRoot.prompt).toContain("Scope: main");
		expect(atRoot.prompt).not.toContain("WORKER_PERSONA_RULE");
		expect(atRoot.prompt).not.toContain("TEAM_ROOT_FORBIDDEN");
		expect(atRoot.prompt).not.toContain("WORKSPACE_REPO_RULE");
		expect(atRoot.layers.find(layer => layer.id === "repo-instructions")?.applied).toBe(false);

		const inRepo = loadTeamIdentity({
			teamRoot,
			cwd: repoRoot,
			workspaceRoot: repoRoot,
			role: "main",
			agentDir,
		});
		expect(inRepo.prompt).toContain("REPO_ZETA_RULE");
		expect(inRepo.prompt).not.toContain("TEAM_ROOT_FORBIDDEN");
		expect(inRepo.prompt).not.toContain("WORKER_PERSONA_RULE");
	});

	test("role filtering isolates team-profile appliesTo and persona appliesTo; workers cannot load main persona", async () => {
		await writeText(
			path.join(teamRoot, ".zeta", "team-profile.md"),
			"---\nappliesTo: main\n---\nPROFILE_MAIN_ONLY\n",
		);
		try {
			const main = loadTeamIdentity({
				teamRoot,
				cwd: teamRoot,
				workspaceRoot: teamRoot,
				role: "main",
				agentDir,
				record: false,
			});
			const worker = loadTeamIdentity({
				teamRoot,
				cwd: workspaceRoot,
				workspaceRoot,
				role: "worker",
				roleId: "registry",
				agentDir,
				record: false,
			});
			expect(main.prompt).toContain("PROFILE_MAIN_ONLY");
			expect(worker.prompt).not.toContain("PROFILE_MAIN_ONLY");

			await writeText(
				path.join(teamRoot, ".zeta", "team-profile.md"),
				"---\nappliesTo: worker\nroles: [registry]\n---\nPROFILE_WORKER_REGISTRY\n",
			);
			const main2 = loadTeamIdentity({
				teamRoot,
				cwd: teamRoot,
				workspaceRoot: teamRoot,
				role: "main",
				agentDir,
				record: false,
			});
			const worker2 = loadTeamIdentity({
				teamRoot,
				cwd: workspaceRoot,
				workspaceRoot,
				role: "worker",
				roleId: "registry",
				agentDir,
				record: false,
			});
			const otherWorker = loadTeamIdentity({
				teamRoot,
				cwd: workspaceRoot,
				workspaceRoot,
				role: "worker",
				roleId: "other",
				agentDir,
				record: false,
			});
			expect(main2.prompt).not.toContain("PROFILE_WORKER_REGISTRY");
			expect(worker2.prompt).toContain("PROFILE_WORKER_REGISTRY");
			expect(otherWorker.prompt).not.toContain("PROFILE_WORKER_REGISTRY");

			const workerAsMainPersona = loadTeamIdentity({
				teamRoot,
				cwd: workspaceRoot,
				workspaceRoot,
				role: "worker",
				roleId: "registry",
				personaId: "main",
				agentDir,
				record: false,
			});
			expect(workerAsMainPersona.prompt).not.toContain("MAIN_PERSONA_RULE");
			expect(workerAsMainPersona.warnings.join(" ")).toContain("cannot load the main persona");
		} finally {
			await writeText(path.join(teamRoot, ".zeta", "team-profile.md"), "TEAM_PROFILE_ALL\n");
		}
	});

	test("records applied layer ids/revisions and replays the exact old prompt after versions change", async () => {
		await writeText(
			path.join(teamRoot, ".zeta", "personas", "registry.json"),
			JSON.stringify({ id: "registry", instructions: "PERSONA_VERSION_ONE" }),
		);
		const v1 = loadTeamIdentity({
			teamRoot,
			cwd: workspaceRoot,
			workspaceRoot,
			role: "worker",
			roleId: "registry",
			personaId: "registry",
			assignment: "Task v1",
			sessionId: "version-session",
			agentDir,
		});
		const historyV1 = readTeamIdentityHistory(teamRoot);
		const recordV1 = historyV1.findLast(record => record.sessionId === "version-session");
		expect(recordV1).toBeDefined();
		expect(recordV1?.applied).toContain("global-instructions@sha256:");
		expect(recordV1?.applied).toContain("repo-instructions@sha256:");
		expect(recordV1?.applied).toContain("team-profile@sha256:");
		expect(recordV1?.applied).toContain("assignment-scope@sha256:");
		const personaV1 = v1.layers.find(layer => layer.id === "persona:registry")!;
		const hex = /^sha256:([0-9a-f]{64})$/.exec(personaV1.revision)![1]!;
		expect(await Bun.file(path.join(teamRoot, ".zeta", "team", "identity", "layers", `${hex}.txt`)).exists()).toBe(
			true,
		);
		const promptV1 = v1.prompt;

		// Update the persona and repository rules; old records must still replay v1.
		await writeText(
			path.join(teamRoot, ".zeta", "personas", "registry.json"),
			JSON.stringify({ id: "registry", instructions: "PERSONA_VERSION_TWO" }),
		);
		await writeText(path.join(workspaceRoot, "AGENTS.md"), "WORKSPACE_REPO_RULE_V2\n");
		const v2 = loadTeamIdentity({
			teamRoot,
			cwd: workspaceRoot,
			workspaceRoot,
			role: "worker",
			roleId: "registry",
			personaId: "registry",
			assignment: "Task v2",
			agentDir,
		});
		expect(v2.prompt).toContain("PERSONA_VERSION_TWO");
		expect(v2.prompt).toContain("WORKSPACE_REPO_RULE_V2");
		expect(v2.prompt).not.toBe(promptV1);
		expect(v2.layers.find(layer => layer.id === "persona:registry")?.revision).not.toBe(personaV1.revision);

		const replayed = replayTeamIdentityRecord(teamRoot, recordV1!);
		expect(replayed.prompt).toBe(promptV1);
		expect(replayed.prompt).toContain("PERSONA_VERSION_ONE");
		expect(replayed.prompt).not.toContain("PERSONA_VERSION_TWO");
		expect(replayed.applied).toEqual(v1.applied);

		// Restore v1 files for later tests.
		await writeText(
			path.join(teamRoot, ".zeta", "personas", "registry.json"),
			JSON.stringify({
				id: "registry",
				name: "Registry Keeper",
				purpose: "keeps registry metadata",
				instructions: "WORKER_PERSONA_RULE",
				model: "openai/gpt-5",
				skills: ["adr"],
			}),
		);
		await writeText(path.join(workspaceRoot, "AGENTS.md"), "WORKSPACE_REPO_RULE\n");

		// Explicit record/replay API and malformed/old metadata tolerance.
		const direct = recordTeamIdentity(
			teamRoot,
			{
				...loadTeamIdentity({
					teamRoot,
					cwd: workspaceRoot,
					workspaceRoot,
					role: "worker",
					roleId: "registry",
					agentDir,
					record: false,
				}),
			},
			{ sessionId: "audit-session" },
		);
		expect(parseTeamIdentityRecord(direct)?.sessionId).toBe("audit-session");
		expect(parseTeamIdentityRecord({ role: "custom", customType: "team-mode-context" })).toBeUndefined();
		expect(parseTeamIdentityRecord(undefined)).toBeUndefined();
		expect(readTeamIdentityHistory(path.join(root, "no-history-team"))).toEqual([]);
	});

	test("main Team directive helper builds a metadata section and old teams without identity files still assemble", async () => {
		const section = buildTeamMainIdentitySection(teamRoot, "main-session", { agentDir });
		expect(section).toBeDefined();
		expect(section?.content).toContain("MAIN_PERSONA_RULE");
		expect(section?.metadata.applied).toContain("global-instructions@sha256:");
		expect(section?.metadata.layers.map(layer => layer.id)).toEqual([
			"global-instructions",
			"repo-instructions",
			"team-profile",
			"persona:main",
			"assignment-scope",
		]);
		expect(buildTeamMainIdentitySection(path.join(root, "outside-team"), undefined, { agentDir })).toBeUndefined();

		const bareTeam = path.join(root, "bare-team");
		await writeText(
			path.join(bareTeam, ".zeta", "team.json"),
			JSON.stringify({ schemaVersion: 1, kind: "team", teamId: "legacy", name: "Legacy" }),
		);
		const assembly = loadTeamIdentity({
			teamRoot: bareTeam,
			cwd: bareTeam,
			workspaceRoot: bareTeam,
			role: "main",
			agentDir: path.join(root, "empty-agent-dir"),
			record: false,
		});
		expect(assembly.prompt).toContain("Scope: main");
		expect(assembly.prompt).not.toContain("TEAM_ROOT_FORBIDDEN");
		expect(assembly.layers.find(layer => layer.id === "persona-role-pack")?.applied).toBe(false);
		expect(await fs.stat(path.join(bareTeam, "AGENTS.md")).catch(() => undefined)).toBeUndefined();

		// An old session transcript with no identity layer metadata stays readable.
		const sessionDir = path.join(root, "legacy-sessions");
		const manager = await SessionManager.create(teamRoot, sessionDir);
		manager.appendModeChange("team", { previousTools: ["read", "edit"] });
		manager.appendMessage({ role: "user", content: "legacy team session", timestamp: 1 });
		manager.appendMessage({
			role: "assistant",
			content: [{ type: "text", text: "Legacy team ready" }],
			api: "anthropic-messages",
			provider: "anthropic",
			model: "claude-sonnet-4-5",
			usage: {
				input: 1,
				output: 1,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 2,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "stop",
			timestamp: 2,
		});
		await manager.flush();
		const sessionFile = manager.getSessionFile();
		if (!sessionFile) throw new Error("expected a persisted legacy session file");
		await manager.close();
		const reopened = await SessionManager.open(sessionFile);
		try {
			const context = reopened.buildSessionContext();
			expect(context.mode).toBe("team");
			expect(context.messages.map(message => message.role)).toEqual(["user", "assistant"]);
		} finally {
			await reopened.close();
		}
	});
});

describe("ADR-0092 role filtering at the persona binding boundary", () => {
	test("a worker never binds the main persona, by id or by role slug", async () => {
		const { createPersona, isMainOnlyPersona, resolveTeamPersonaForRole } = await import("../../src/team/personas");
		const boundRoot = path.join(root, "binding-team");
		await writeText(
			path.join(boundRoot, ".zeta", "team.json"),
			JSON.stringify({
				schemaVersion: 2,
				kind: "team",
				teamId: "bound",
				name: "Bound",
				projects: [
					{ id: "repo", name: "repo", kind: "dir", root: "docs", modules: [{ id: "src", paths: ["**"] }] },
				],
				roles: [
					{
						id: "worker-role",
						purpose: "worker role",
						lifecycle: "resident",
						scopes: [{ projectId: "repo", modules: ["src"] }],
						write: true,
					},
				],
				policy: {
					defaultLifecycle: "ephemeral",
					maxResidents: 4,
					allowCrossProjectRead: true,
					requireModuleScope: true,
				},
			}),
		);
		createPersona({
			teamRoot: boundRoot,
			id: "main",
			instructions: "MAIN_ONLY_FORBIDDEN",
			actor: "Main",
		});
		expect(resolveTeamPersonaForRole(boundRoot, "main")).toBeUndefined();
		// A persona bound to the "main" role slug is main-private too, even when a
		// worker names it explicitly.
		expect(isMainOnlyPersona({ id: "lead", role: "main" })).toBe(true);
		expect(isMainOnlyPersona({ id: "main", role: "main" })).toBe(true);
		expect(isMainOnlyPersona({ id: "registry", role: "registry" })).toBe(false);
		createPersona({
			teamRoot: boundRoot,
			id: "worker-role",
			instructions: "WORKER_ALLOWED",
			actor: "Main",
		});
		expect(resolveTeamPersonaForRole(boundRoot, "worker-role")).toEqual({
			teamRoot: boundRoot,
			personaId: "worker-role",
		});
	});
});
