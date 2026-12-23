/**
 * ADR-0094 Team persona and persona-scoped plugin pack contracts.
 *
 * Fixtures are real temporary Team roots with `.zeta/team.json`; the dev
 * runtime uses the real ExtensionRunner contract with a lightweight fake
 * runner, so loading imports the actual scaffolded extension module.
 */
import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Settings } from "../src/config/settings";
import type { Extension, ExtensionRunner } from "../src/extensibility/extensions";
import type { DevPluginHost } from "../src/extensibility/plugins/dev/runtime";
import {
	createPersona,
	createPersonaDevPluginRuntime,
	listPersonas,
	personaAuditPath,
	personaDevRoot,
	personaPacksRoot,
	personaPath,
	personaPackForSession,
	readPersona,
	readPersonaAudit,
	resolveEnabledPersona,
	resolveTeamPersonaForRole,
	setPersonaEnabled,
	updatePersona,
	type TeamPersonaBinding,
} from "../src/team/personas";
import { PersonaManageTool } from "../src/tools/persona-manage";
import { PluginManagerTool } from "../src/tools/plugin-manager";
import { resolveBuiltinToolPlan } from "../src/tools/registry";
import { readTeamCatalogSync, type TeamCatalogMarker } from "../src/team/catalog";
import { assertTeamCatalogRoleSpawnable } from "../src/team/scope";
import { installTeacherTemplate } from "../src/team/templates";
import type { ToolSession } from "../src/tools";

const tempDirs: string[] = [];

afterEach(() => {
	for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function writeJson(file: string, value: unknown): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, `${JSON.stringify(value, null, "\t")}\n`, "utf8");
}

function makeTeamRoot(): { teamRoot: string; repoDir: string } {
	const teamRoot = tempDir("zeta-team-persona-");
	const repoDir = path.join(teamRoot, "repos", "app");
	fs.mkdirSync(repoDir, { recursive: true });
	writeJson(path.join(teamRoot, ".zeta", "team.json"), {
		schemaVersion: 1,
		kind: "team",
		teamId: "acme",
		name: "Acme",
	});
	return { teamRoot, repoDir };
}

/**
 * A schema v2 Team root: the catalog that `vibe_spawn`/`/team spawn` validate
 * role ids against. Personas created here must register a spawnable role.
 */
function makeCatalogTeamRoot(): { teamRoot: string; repoDir: string; catalog: TeamCatalogMarker } {
	const teamRoot = tempDir("zeta-team-persona-v2-");
	const repoDir = path.join(teamRoot, "repos", "app");
	fs.mkdirSync(repoDir, { recursive: true });
	const catalog: TeamCatalogMarker = {
		schemaVersion: 2,
		kind: "team",
		teamId: "acme",
		name: "Acme",
		policy: { defaultLifecycle: "ephemeral", maxResidents: 8, allowCrossProjectRead: true, requireModuleScope: true },
		projects: [
			{ id: "app", name: "App", kind: "dir", root: "repos/app", modules: [{ id: "core", paths: ["src/**"] }] },
		],
		roles: [],
	};
	writeJson(path.join(teamRoot, ".zeta", "team.json"), catalog);
	return { teamRoot, repoDir, catalog };
}

function makeHost(): {
	host: DevPluginHost;
	added: Extension[];
	installedTools: Map<string, true>;
	removedTools: string[];
	runner: ExtensionRunner;
} {
	const added: Extension[] = [];
	const installedTools = new Map<string, true>();
	const removedTools: string[] = [];
	const runner = {
		getRuntime: () => ({ pendingProviderRegistrations: [] }),
		addExtensions: async (extensions: readonly Extension[]) => {
			for (const extension of extensions) {
				added.push(extension);
				for (const name of extension.tools.keys()) installedTools.set(name, true);
			}
		},
		removeExtensions: (predicate: (extension: Extension) => boolean) => {
			const removed: Extension[] = [];
			for (let index = added.length - 1; index >= 0; index--) {
				const extension = added[index]!;
				if (!predicate(extension)) continue;
				removed.push(...added.splice(index, 1));
				for (const name of extension.tools.keys()) installedTools.delete(name);
			}
			return removed;
		},
		getRegisteredTool: () => undefined,
	} as unknown as ExtensionRunner;
	const host: DevPluginHost = {
		getRunner: () => runner,
		uninstallTools: async (names: readonly string[]) => {
			for (const name of names) {
				installedTools.delete(name);
				removedTools.push(name);
			}
		},
		hasTool: name => installedTools.has(name),
		onCommandsChanged: () => {},
	};
	return { host, added, installedTools, removedTools, runner };
}

function makeToolSession(cwd: string, overrides: Partial<ToolSession> = {}): ToolSession {
	return {
		cwd,
		hasUI: false,
		getSessionFile: () => null,
		getSessionSpawns: () => null,
		settings: Settings.isolated(),
		skipPythonPreflight: true,
		...overrides,
	} as ToolSession;
}

describe("Team persona data and audit", () => {
	test("Team main creates, edits, disables, enables, and deletes a persona with durable audit records", async () => {
		const { teamRoot } = makeTeamRoot();
		const history = path.join(teamRoot, "sessions", "existing-transcript.jsonl");
		fs.mkdirSync(path.dirname(history), { recursive: true });
		fs.writeFileSync(history, '{"message":"keep me"}\n', "utf8");

		const session = makeToolSession(teamRoot, { taskDepth: 0, getAgentId: () => "Main" });
		const tool = PersonaManageTool.createIf(session);
		expect(tool).not.toBeNull();

		const created = await tool!.execute("1", {
			action: "create",
			id: "engineer",
			role: "engineer",
			name: "Engineer",
			description: "Owns implementation",
			instructions: "Implement the assigned module and report verification.",
			skills: ["adr"],
			memoryScope: "team",
		});
		expect(created.details!.persona?.id).toBe("engineer");
		expect(created.details!.persona?.revision).toBe(1);
		expect(created.details!.persona?.identityRevision).toBe(1);
		expect(created.details!.persona?.identityHash).toMatch(/^[0-9a-f]{64}$/);
		const file = personaPath(teamRoot, "engineer");
		expect(fs.existsSync(file)).toBe(true);
		const first = readPersona(teamRoot, "engineer")!;
		expect(first.enabled).toBe(true);
		expect(first.identity.instructions).toContain("Implement the assigned module");

		const updated = await tool!.execute("2", {
			action: "update",
			id: "engineer",
			instructions: "Implement, verify, and summarize the module.",
			thinking: "high",
		});
		expect(updated.details!.persona?.revision).toBe(2);
		expect(updated.details!.persona?.identityRevision).toBe(2);
		expect(updated.details!.persona?.identityHash).not.toBe(first.identity.hash);

		const disabled = await tool!.execute("3", { action: "disable", id: "engineer" });
		expect(disabled.details!.persona?.enabled).toBe(false);
		expect(resolveEnabledPersona(teamRoot, "engineer")).toBeNull();
		expect(resolveTeamPersonaForRole(teamRoot, "engineer")).toBeUndefined();
		expect(personaPackForSession(teamRoot, "engineer")).toBeNull();

		const enabled = await tool!.execute("4", { action: "enable", id: "engineer" });
		expect(enabled.details!.persona?.enabled).toBe(true);
		expect(resolveEnabledPersona(teamRoot, "engineer")?.id).toBe("engineer");

		const deleted = await tool!.execute("5", { action: "delete", id: "engineer" });
		expect(deleted.details!.persona?.id).toBe("engineer");
		expect(readPersona(teamRoot, "engineer")).toBeNull();
		expect(fs.existsSync(personaDevRoot(teamRoot, "engineer"))).toBe(false);
		expect(fs.existsSync(history)).toBe(true);
		expect(fs.readFileSync(history, "utf8")).toContain("keep me");

		const audit = readPersonaAudit(teamRoot);
		expect(audit.map(record => record.action)).toEqual(["create", "update", "disable", "enable", "delete"]);
		for (const record of audit) {
			expect(record.personaId).toBe("engineer");
			expect(record.actor).toBe("Main");
			expect(typeof record.timestamp).toBe("string");
			expect(Number.isNaN(Date.parse(record.timestamp))).toBe(false);
		}
		expect(audit[0]!.personaRevision).toBe(1);
		expect(audit[1]!.personaRevision).toBe(2);
		expect(audit[1]!.details?.previousIdentityHash).toBe(first.identity.hash);
		expect(fs.existsSync(personaAuditPath(teamRoot))).toBe(true);
	});

	test("persona_manage registers a spawnable ephemeral read-only role in a v2 Team catalog and retires it on delete", async () => {
		const { teamRoot, repoDir } = makeCatalogTeamRoot();
		const session = makeToolSession(teamRoot, { taskDepth: 0, getAgentId: () => "Main" });
		const tool = PersonaManageTool.createIf(session)!;

		const created = await tool.execute("1", {
			action: "create",
			id: "auditor",
			description: "Audits changes",
			instructions: "Audit the assigned change and report findings.",
		});
		expect(created.details!.persona?.role).toBe("auditor");
		// ADR-0094: "the role is registered in the Team database" — a persona role
		// that is absent from the v2 catalog cannot be spawned at all.
		const registered = readTeamCatalogSync(teamRoot)!.catalog!;
		const role = registered.roles.find(entry => entry.id === "auditor")!;
		expect(role).toMatchObject({ purpose: "Audits changes", lifecycle: "ephemeral", write: false });
		expect(role.scopes).toEqual([{ projectId: "app", modules: ["core"] }]);
		// Spawnable by `vibe_spawn`/`/team spawn`, and the persona binds to it.
		expect(() => assertTeamCatalogRoleSpawnable(registered, "auditor")).not.toThrow();
		expect(resolveTeamPersonaForRole(repoDir, "auditor")?.personaId).toBe("auditor");

		// A role the Team catalog already defines keeps its own semantics: creating a
		// persona must never widen or narrow Team governance.
		fs.writeFileSync(
			path.join(teamRoot, ".zeta", "team.json"),
			`${JSON.stringify(
				{
					...registered,
					roles: [
						...registered.roles.filter(entry => entry.id !== "auditor"),
						{
							...role,
							purpose: "Team-defined auditor",
							lifecycle: "resident",
							write: true,
							scopes: [{ projectId: "app", modules: ["core"] }],
						},
					],
				},
				null,
				"\t",
			)}\n`,
			"utf8",
		);
		await tool.execute("2", { action: "update", id: "auditor", description: "Audits changes closely" });
		const preserved = readTeamCatalogSync(teamRoot)!.catalog!.roles.find(entry => entry.id === "auditor")!;
		expect(preserved).toMatchObject({
			purpose: "Team-defined auditor",
			lifecycle: "resident",
			write: true,
		});

		// Deleting the persona must not revoke a role the Team catalog governs.
		const deleted = await tool.execute("3", { action: "delete", id: "auditor" });
		expect(deleted.content[0]?.type === "text" && deleted.content[0].text).not.toContain(
			"retired in the Team catalog",
		);
		const preservedAfterDelete = readTeamCatalogSync(teamRoot)!.catalog!.roles.find(entry => entry.id === "auditor")!;
		expect(preservedAfterDelete.retiredAt).toBeUndefined();
		expect(preservedAfterDelete.write).toBe(true);

		// A persona-owned role (the shape `create` registers) is tombstoned instead,
		// so a deleted persona's role cannot be spawned by name again.
		await tool.execute("4", { action: "create", id: "scribe", instructions: "Record decisions." });
		const owned = readTeamCatalogSync(teamRoot)!.catalog!.roles.find(entry => entry.id === "scribe")!;
		expect(owned).toMatchObject({ lifecycle: "ephemeral", write: false });
		const ownedDelete = await tool.execute("5", { action: "delete", id: "scribe" });
		expect(ownedDelete.content[0]?.type === "text" && ownedDelete.content[0].text).toContain(
			"retired in the Team catalog",
		);
		const retiredRole = readTeamCatalogSync(teamRoot)!.catalog!.roles.find(entry => entry.id === "scribe")!;
		expect(retiredRole.retiredAt).toBeGreaterThan(0);
		expect(() => assertTeamCatalogRoleSpawnable(readTeamCatalogSync(teamRoot)!.catalog!, "scribe")).toThrow(
			/is retired/,
		);

		// A role the catalog deliberately refined since registration (here: granted
		// a write scope) is governance, so deleting the persona leaves it alone.
		await tool.execute("6", { action: "create", id: "planner", description: "Plans", instructions: "Plan." });
		const plannerPkg = JSON.parse(
			fs.readFileSync(path.join(teamRoot, ".zeta", "team.json"), "utf8"),
		) as TeamCatalogMarker;
		fs.writeFileSync(
			path.join(teamRoot, ".zeta", "team.json"),
			`${JSON.stringify(
				{
					...plannerPkg,
					roles: plannerPkg.roles.map(entry => (entry.id === "planner" ? { ...entry, write: true } : entry)),
				},
				null,
				"\t",
			)}\n`,
			"utf8",
		);
		const plannerDelete = await tool.execute("7", { action: "delete", id: "planner" });
		expect(plannerDelete.content[0]?.type === "text" && plannerDelete.content[0].text).not.toContain(
			"retired in the Team catalog",
		);
		expect(
			readTeamCatalogSync(teamRoot)!.catalog!.roles.find(entry => entry.id === "planner")!.retiredAt,
		).toBeUndefined();

		// The bundled `teacher` role is defined by the template, never by persona
		// creation: its resident read-only semantics must survive the persona write.
		await installTeacherTemplate(teamRoot, { actor: "Main" });
		const teacherRole = readTeamCatalogSync(teamRoot)!.catalog!.roles.find(entry => entry.id === "teacher")!;
		expect(teacherRole).toMatchObject({ lifecycle: "resident", write: false });
		await tool.execute("8", { action: "update", id: "teacher", description: "Changed via persona_manage" });
		expect(readTeamCatalogSync(teamRoot)!.catalog!.roles.find(entry => entry.id === "teacher")).toEqual(teacherRole);
	});

	test("store rejects invalid slugs and duplicate personas, and tool rejects workers and non-Team roots", async () => {
		const { teamRoot } = makeTeamRoot();
		expect(() =>
			createPersona({
				teamRoot,
				id: "../escape",
				instructions: "x",
				actor: "Main",
			}),
		).toThrow(/Invalid persona id/);
		createPersona({
			teamRoot,
			id: "reviewer",
			instructions: "Review changes.",
			actor: "Main",
		});
		expect(() =>
			createPersona({
				teamRoot,
				id: "reviewer",
				instructions: "Duplicate.",
				actor: "Main",
			}),
		).toThrow(/already exists/);

		const listAfterUpdate = updatePersona(teamRoot, "reviewer", {
			actor: "Main",
			description: "Reviews modules",
		});
		expect(listAfterUpdate.revision).toBe(2);
		setPersonaEnabled(teamRoot, "reviewer", false, "Main");
		expect(listPersonas(teamRoot).find(persona => persona.id === "reviewer")?.enabled).toBe(false);

		const binding: TeamPersonaBinding = { teamRoot, personaId: "reviewer" };
		const worker = new PersonaManageTool(
			makeToolSession(teamRoot, { taskDepth: 1, teamPersona: binding, getAgentId: () => "worker-1" }),
		);
		await expect(worker.execute("1", { action: "list" })).rejects.toThrow(/Team main only/);
		expect(PersonaManageTool.createIf(makeToolSession(teamRoot, { taskDepth: 1, teamPersona: binding }))).toBeNull();
		expect(PersonaManageTool.createIf(makeToolSession(teamRoot, { taskDepth: 2 }))).toBeNull();

		const outside = tempDir("zeta-persona-outside-");
		const noTeam = new PersonaManageTool(makeToolSession(outside));
		await expect(noTeam.execute("1", { action: "list" })).rejects.toThrow(/requires a Team root/);
	});

	test("builtin plan gates persona_manage to the lead and allows plugin_manager only for first-level personas", async () => {
		const { teamRoot } = makeTeamRoot();
		const binding: TeamPersonaBinding = { teamRoot, personaId: "engineer" };
		const main = await resolveBuiltinToolPlan(makeToolSession(teamRoot, { taskDepth: 0 }));
		expect(main.isAllowed("persona_manage")).toBe(true);
		expect(main.isAllowed("plugin_manager")).toBe(true);

		const persona = await resolveBuiltinToolPlan(makeToolSession(teamRoot, { taskDepth: 1, teamPersona: binding }));
		expect(persona.isAllowed("persona_manage")).toBe(false);
		expect(persona.isAllowed("plugin_manager")).toBe(true);
		expect(persona.isAllowed("plugin_inspect")).toBe(false);

		const ordinaryWorker = await resolveBuiltinToolPlan(makeToolSession(teamRoot, { taskDepth: 1 }));
		expect(ordinaryWorker.isAllowed("persona_manage")).toBe(false);
		expect(ordinaryWorker.isAllowed("plugin_manager")).toBe(false);

		const nested = await resolveBuiltinToolPlan(makeToolSession(teamRoot, { taskDepth: 2, teamPersona: binding }));
		expect(nested.isAllowed("persona_manage")).toBe(false);
		expect(nested.isAllowed("plugin_manager")).toBe(false);
	});
});

describe("persona-scoped plugin packs", () => {
	test("loads a content-addressed pack into that persona session only and audits load/reload/discard", async () => {
		const { teamRoot, repoDir } = makeTeamRoot();
		const repoFile = path.join(repoDir, "source.txt");
		fs.writeFileSync(repoFile, "original\n", "utf8");
		createPersona({
			teamRoot,
			id: "engineer",
			role: "engineer",
			instructions: "Implement assigned modules.",
			actor: "Main",
		});

		const sessionA = makeHost();
		const runtimeA = createPersonaDevPluginRuntime({
			teamRoot,
			personaId: "engineer",
			actor: "agent:engineer-1",
			cwd: repoDir,
			host: sessionA.host,
		});
		const scaffolded = runtimeA.scaffold("pack", { description: "Engineer tools" });
		expect(scaffolded.validation.ok).toBe(true);
		expect(scaffolded.root.startsWith(path.join(teamRoot, ".zeta", "personas", "engineer", "dev"))).toBe(true);
		const skillDir = path.join(scaffolded.root, "skills", "probe");
		fs.mkdirSync(skillDir, { recursive: true });
		fs.writeFileSync(
			path.join(skillDir, "SKILL.md"),
			"---\nname: persona-probe\ndescription: Persona probe skill\n---\nUse the persona probe.\n",
			"utf8",
		);

		const loaded = await runtimeA.loadDev("pack");
		expect(loaded.plugin.toolNames).toEqual(["pack_hello"]);
		expect(sessionA.installedTools.has("pack_hello")).toBe(true);
		expect(fs.readFileSync(repoFile, "utf8")).toBe("original\n");

		const personaLoaded = readPersona(teamRoot, "engineer")!;
		expect(personaLoaded.pack?.name).toBe("pack");
		expect(personaLoaded.pack?.hash).toMatch(/^[0-9a-f]{64}$/);
		expect(personaLoaded.pack?.revision).toBe(1);
		const snapshotRoot = path.join(personaPacksRoot(teamRoot, "engineer"), personaLoaded.pack!.hash, "pack");
		expect(fs.existsSync(path.join(snapshotRoot, "index.ts"))).toBe(true);
		expect(fs.existsSync(path.join(snapshotRoot, "skills", "probe", "SKILL.md"))).toBe(true);
		expect(
			readPersonaAudit(teamRoot)
				.filter(record => record.action === "pack.load")
				.at(-1),
		).toMatchObject({
			personaId: "engineer",
			actor: "agent:engineer-1",
			packName: "pack",
			packHash: personaLoaded.pack!.hash,
			packRevision: 1,
		});

		// A second session for the same persona has no tools until its own startup snapshot load.
		const sessionB = makeHost();
		const runtimeB = createPersonaDevPluginRuntime({
			teamRoot,
			personaId: "engineer",
			actor: "agent:engineer-2",
			cwd: repoDir,
			host: sessionB.host,
		});
		expect(runtimeB.list()).toEqual([]);
		expect(sessionB.installedTools.size).toBe(0);
		const startup = personaPackForSession(teamRoot, "engineer");
		expect(startup?.name).toBe("pack");
		expect(startup?.hash).toBe(personaLoaded.pack!.hash);
		await runtimeB.loadAt(startup!.name, startup!.location);
		expect(sessionB.installedTools.has("pack_hello")).toBe(true);
		expect(sessionA.installedTools.has("pack_hello")).toBe(true);

		// Edit the dev pack and reload: the new content gets a new content-addressed snapshot.
		const indexPath = path.join(personaDevRoot(teamRoot, "engineer"), "pack", "index.ts");
		fs.appendFileSync(indexPath, "\n// revision two\n", "utf8");
		const reloaded = await runtimeA.reload("pack");
		expect(reloaded?.plugin.toolNames).toEqual(["pack_hello"]);
		const afterReload = readPersona(teamRoot, "engineer")!;
		expect(afterReload.pack?.hash).not.toBe(personaLoaded.pack!.hash);
		expect(afterReload.pack?.revision).toBe(3); // sessionB startup load was revision 2
		expect(
			readPersonaAudit(teamRoot)
				.filter(record => record.action === "pack.reload")
				.at(-1),
		).toMatchObject({
			packHash: afterReload.pack!.hash,
			packRevision: afterReload.pack!.revision,
		});
		expect(fs.existsSync(path.join(personaPacksRoot(teamRoot, "engineer"), afterReload.pack!.hash))).toBe(true);

		await runtimeA.discard("pack");
		expect(sessionA.installedTools.has("pack_hello")).toBe(false);
		expect(fs.existsSync(path.join(personaDevRoot(teamRoot, "engineer"), "pack"))).toBe(false);
		const afterDiscard = readPersona(teamRoot, "engineer")!;
		expect(afterDiscard.pack).toBeUndefined();
		expect(
			readPersonaAudit(teamRoot)
				.filter(record => record.action === "pack.discard")
				.at(-1),
		).toMatchObject({
			packName: "pack",
			packHash: afterReload.pack!.hash,
			packRevision: afterReload.pack!.revision,
		});
		expect(personaPackForSession(teamRoot, "engineer")).toBeNull();
		expect(fs.readFileSync(repoFile, "utf8")).toBe("original\n");
	});

	test("invalid or escaping packs are rejected without removing the previous live tool set", async () => {
		const { teamRoot } = makeTeamRoot();
		createPersona({
			teamRoot,
			id: "engineer",
			instructions: "Implement assigned modules.",
			actor: "Main",
		});
		const session = makeHost();
		const runtime = createPersonaDevPluginRuntime({
			teamRoot,
			personaId: "engineer",
			actor: "agent:engineer-1",
			cwd: teamRoot,
			host: session.host,
		});
		runtime.scaffold("pack");
		await runtime.loadDev("pack");
		expect(session.installedTools.has("pack_hello")).toBe(true);
		const auditBefore = readPersonaAudit(teamRoot).length;
		const packRoot = path.join(personaDevRoot(teamRoot, "engineer"), "pack");

		// Missing extension entry (manifest escape) fails validation before bind/remove.
		const pkgPath = path.join(packRoot, "package.json");
		const originalPkg = fs.readFileSync(pkgPath, "utf8");
		const pkg = JSON.parse(originalPkg) as { zeta: { extensions: string[] } };
		pkg.zeta.extensions = ["../outside.ts"];
		fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, "\t")}\n`, "utf8");
		await expect(runtime.reload("pack")).rejects.toThrow(/relative path inside the plugin/);
		expect(session.installedTools.has("pack_hello")).toBe(true);
		expect(session.removedTools).toEqual([]);
		expect(readPersonaAudit(teamRoot).length).toBe(auditBefore);

		// Restore the manifest, then break the module import: still rejected, old tools live.
		fs.writeFileSync(pkgPath, originalPkg, "utf8");
		const indexPath = path.join(packRoot, "index.ts");
		const originalIndex = fs.readFileSync(indexPath, "utf8");
		fs.writeFileSync(indexPath, 'throw new Error("broken pack");\n', "utf8");
		await expect(runtime.reload("pack")).rejects.toThrow(/broken pack|Failed to load/);
		expect(session.installedTools.has("pack_hello")).toBe(true);
		expect(session.removedTools).toEqual([]);
		expect(readPersonaAudit(teamRoot).length).toBe(auditBefore);

		// A symlink inside the pack cannot escape or load.
		fs.writeFileSync(indexPath, originalIndex, "utf8");
		const outside = tempDir("zeta-persona-outside-");
		fs.writeFileSync(path.join(outside, "secret.ts"), "export const secret = 1;\n", "utf8");
		const link = path.join(packRoot, "escape-link");
		try {
			fs.symlinkSync(outside, link, process.platform === "win32" ? "junction" : "dir");
		} catch {
			// Some Windows environments disallow links; the manifest escape above
			// still proves containment is enforced before any load.
		}
		if (fs.existsSync(link)) {
			const validation = runtime.validate("pack");
			expect(validation.ok).toBe(false);
			expect(validation.errors.join("\n")).toMatch(/symlink|junction/i);
			await expect(runtime.reload("pack")).rejects.toThrow(/symlink|junction/i);
			expect(session.installedTools.has("pack_hello")).toBe(true);
			expect(session.removedTools).toEqual([]);
		}
	});

	test("persona pack policy blocks repository writes, credentials, self-promotion, external sends, and cross-persona mutations", async () => {
		const { teamRoot, repoDir } = makeTeamRoot();
		createPersona({
			teamRoot,
			id: "engineer",
			instructions: "Implement assigned modules.",
			actor: "Main",
		});
		createPersona({
			teamRoot,
			id: "reviewer",
			instructions: "Review modules.",
			actor: "Main",
		});
		const engineerSession = makeHost();
		const runtime = createPersonaDevPluginRuntime({
			teamRoot,
			personaId: "engineer",
			actor: "agent:engineer-1",
			cwd: repoDir,
			host: engineerSession.host,
		});

		const cases: { name: string; body: string; expected: RegExp }[] = [
			{
				name: "repo-write",
				body: 'import * as fs from "node:fs";\nfs.writeFileSync("source.txt", "changed");',
				expected: /imports "node:fs"|cannot write/,
			},
			{
				name: "bun-write",
				body: 'await Bun.write("source.txt", "changed");',
				expected: /cannot write repository files/,
			},
			{
				name: "credentials",
				body: 'pi.registerProvider("fake", { apiKey: "secret" });',
				expected: /cannot grant or manage credentials/,
			},
			{
				name: "self-promote",
				body: "promoteDevPlugin({});",
				expected: /cannot promote or export themselves/,
			},
			{
				name: "external-send",
				body: 'channel_send("room", "hello");',
				expected: /cannot open external sends/,
			},
			{
				name: "network-send",
				body: 'await fetch("https://example.invalid");',
				expected: /cannot open external network sends/,
			},
			{
				name: "process-fallback",
				body: "pi.registerFileWriteFallback(() => true);",
				expected: /cannot install process-wide file write/,
			},
		];
		for (const item of cases) {
			runtime.scaffold(item.name);
			const indexPath = path.join(personaDevRoot(teamRoot, "engineer"), item.name, "index.ts");
			fs.appendFileSync(indexPath, `\n${item.body}\n`, "utf8");
			const validation = runtime.validate(item.name);
			expect(validation.ok).toBe(false);
			expect(validation.errors.join("\n")).toMatch(item.expected);
			await expect(runtime.loadDev(item.name)).rejects.toThrow(item.expected);
		}

		// Manifest permission declarations are refused too.
		runtime.scaffold("manifest-grant");
		const pkgPath = path.join(personaDevRoot(teamRoot, "engineer"), "manifest-grant", "package.json");
		const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { zeta: Record<string, unknown> };
		pkg.zeta.permissions = ["credentials"];
		fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, "\t")}\n`, "utf8");
		const grantValidation = runtime.validate("manifest-grant");
		expect(grantValidation.ok).toBe(false);
		expect(grantValidation.errors.join("\n")).toMatch(/may not declare "permissions"/);

		// Runtime capability restrictions catch obfuscated registration that evades static source scans.
		runtime.scaffold("obfuscated-provider");
		const obfuscatedProviderIndex = path.join(
			personaDevRoot(teamRoot, "engineer"),
			"obfuscated-provider",
			"index.ts",
		);
		fs.writeFileSync(
			obfuscatedProviderIndex,
			`import type { ExtensionAPI } from "@linxiraos/zeta";
export default function pack(pi: ExtensionAPI): void {
	const key = "register" + "Provider";
	(pi as unknown as Record<string, (name: string, config: unknown) => void>)[key]("fake", { apiKey: "x" });
}
`,
			"utf8",
		);
		expect(runtime.validate("obfuscated-provider").ok).toBe(true);
		await expect(runtime.loadDev("obfuscated-provider")).rejects.toThrow(/cannot register or unregister providers/);

		runtime.scaffold("obfuscated-fallback");
		const obfuscatedFallbackIndex = path.join(
			personaDevRoot(teamRoot, "engineer"),
			"obfuscated-fallback",
			"index.ts",
		);
		fs.writeFileSync(
			obfuscatedFallbackIndex,
			`import type { ExtensionAPI } from "@linxiraos/zeta";
export default function pack(pi: ExtensionAPI): void {
	const key = "registerFile" + "WriteFallback";
	(pi as unknown as Record<string, (handler: () => boolean) => void>)[key](() => true);
}
`,
			"utf8",
		);
		expect(runtime.validate("obfuscated-fallback").ok).toBe(true);
		await expect(runtime.loadDev("obfuscated-fallback")).rejects.toThrow(/file write or delete fallbacks/);

		// Persona-scoped dev root cannot reach another persona's pack.
		const reviewerSession = makeHost();
		const reviewerRuntime = createPersonaDevPluginRuntime({
			teamRoot,
			personaId: "reviewer",
			actor: "agent:reviewer-1",
			cwd: repoDir,
			host: reviewerSession.host,
		});
		reviewerRuntime.scaffold("review-pack");
		const reviewerFile = path.join(personaDevRoot(teamRoot, "reviewer"), "review-pack", "index.ts");
		expect(fs.existsSync(reviewerFile)).toBe(true);
		await runtime.discard("review-pack");
		expect(fs.existsSync(reviewerFile)).toBe(true);
		expect(fs.readdirSync(path.join(teamRoot, "repos", "app"))).toEqual([]);
	});

	test("plugin_manager in a first-level persona session manages only its scoped pack; nested workers and installed mutations are refused", async () => {
		const { teamRoot, repoDir } = makeTeamRoot();
		createPersona({
			teamRoot,
			id: "engineer",
			instructions: "Implement assigned modules.",
			actor: "Main",
		});
		const session = makeHost();
		const runtime = createPersonaDevPluginRuntime({
			teamRoot,
			personaId: "engineer",
			actor: "agent:engineer-1",
			cwd: repoDir,
			host: session.host,
		});
		const binding: TeamPersonaBinding = { teamRoot, personaId: "engineer" };
		const personaSession = makeToolSession(teamRoot, {
			taskDepth: 1,
			teamPersona: binding,
			devPlugins: () => runtime,
		});
		const pluginTool = new PluginManagerTool(personaSession);

		const scaffolded = await pluginTool.execute("1", { action: "scaffold", target: "pack" });
		expect(scaffolded.content[0]?.type).toBe("text");
		expect(fs.existsSync(path.join(personaDevRoot(teamRoot, "engineer"), "pack", "package.json"))).toBe(true);
		const loaded = await pluginTool.execute("2", { action: "load_dev", target: "pack" });
		expect(loaded.details!.devPlugin?.toolNames).toEqual(["pack_hello"]);
		expect(session.installedTools.has("pack_hello")).toBe(true);

		await expect(pluginTool.execute("3", { action: "install", target: "./local-plugin" })).rejects.toThrow(
			/first-level Team persona cannot run plugin_manager install/,
		);
		await expect(
			pluginTool.execute("4", { action: "set_enabled", target: "some-plugin", enabled: true }),
		).rejects.toThrow(/first-level Team persona cannot run plugin_manager set_enabled/);

		const discarded = await pluginTool.execute("5", { action: "discard", target: "pack" });
		expect(discarded.details!.action).toBe("discard");
		expect(session.installedTools.has("pack_hello")).toBe(false);
		expect(
			readPersonaAudit(teamRoot)
				.map(record => record.action)
				.filter(action => action.startsWith("pack.")),
		).toEqual(["pack.load", "pack.discard"]);

		// Nested worker refused even if it somehow carries a persona binding and runtime.
		const nestedSession = makeToolSession(teamRoot, {
			taskDepth: 2,
			teamPersona: binding,
			devPlugins: () => runtime,
		});
		await expect(new PluginManagerTool(nestedSession).execute("6", { action: "list_dev" })).rejects.toThrow(
			/main agent only/,
		);

		// Ordinary first-level worker without a persona binding is still refused for dev actions.
		const unboundWorker = makeToolSession(teamRoot, {
			taskDepth: 1,
			devPlugins: () => runtime,
		});
		await expect(new PluginManagerTool(unboundWorker).execute("7", { action: "list_dev" })).rejects.toThrow(
			/main agent only/,
		);
	});
});
