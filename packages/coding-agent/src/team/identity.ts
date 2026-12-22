/**
 * Team identity assembly (ADR-0092): prompt layers are explicit, scoped and
 * versioned.
 *
 *   1. global user instructions      (<agentDir>/AGENTS.md)
 *   2. repository AGENTS.md          (worker checkout / repo; never Team root)
 *   3. Team profile                  (`.zeta/team-profile.md`, optional appliesTo)
 *   4. persona role pack             (`.zeta/personas/<id>.json`, role-filtered)
 *   5. assignment / session scope    (role, project, modules, assignment)
 *
 * Main never receives a worker's private persona and a worker never receives
 * main's persona or the Team root's file. Every applied layer records its id
 * and content revision; content-addressed snapshots let an audit replay the
 * exact assembly an old session saw after the underlying files change.
 */
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { escapeXmlAttribute, isRecord, parseFrontmatter } from "@linxiraos/pi-utils";
import { getAgentDir } from "@linxiraos/pi-utils/dirs";
import { resolveTeamLocationSync, samePath } from "./paths";

export const TEAM_IDENTITY_SCHEMA_VERSION = 1;

export type TeamIdentityRole = "main" | "worker";
export type TeamIdentityLayerKind =
	| "global-instructions"
	| "repo-instructions"
	| "team-profile"
	| "persona-role-pack"
	| "assignment-scope";

export interface TeamIdentityLayer {
	readonly id: string;
	readonly kind: TeamIdentityLayerKind;
	readonly path?: string;
	readonly revision: string;
	readonly applied: boolean;
	readonly content: string;
	readonly detail?: string;
}

export interface AppliedTeamIdentityLayer {
	readonly id: string;
	readonly kind: TeamIdentityLayerKind;
	readonly path?: string;
	readonly revision: string;
	readonly detail?: string;
}

export interface TeamIdentityAssembly {
	readonly schemaVersion: typeof TEAM_IDENTITY_SCHEMA_VERSION;
	readonly role: TeamIdentityRole;
	readonly roleId?: string;
	readonly personaId?: string;
	readonly teamRoot?: string;
	readonly teamId?: string;
	readonly layers: readonly TeamIdentityLayer[];
	readonly applied: readonly AppliedTeamIdentityLayer[];
	readonly prompt: string;
	readonly warnings: readonly string[];
}

export interface TeamPersonaPack {
	readonly id: string;
	readonly rawRevision: string;
	readonly name?: string;
	readonly purpose?: string;
	readonly appliesTo?: string | readonly string[];
	readonly systemPrompt?: string;
	readonly instructions?: string;
	readonly appendSystemPrompt?: string;
	readonly prompt?: string;
	readonly model?: string;
	readonly thinking?: string;
	readonly skills?: readonly string[];
	readonly memory?: unknown;
	readonly permissions?: unknown;
	readonly writablePaths?: readonly string[];
	readonly filePath: string;
}

export interface LoadTeamIdentityInput {
	readonly teamRoot?: string;
	readonly cwd?: string;
	readonly role: TeamIdentityRole;
	readonly roleId?: string;
	readonly personaId?: string;
	readonly assignment?: string;
	readonly projectId?: string;
	readonly modules?: readonly string[];
	readonly lifecycle?: string;
	readonly workspaceRoot?: string;
	readonly sessionId?: string;
	readonly teamId?: string;
	readonly agentDir?: string;
	/** Persist a version record under `<team>/.zeta/team/identity/` (default true). */
	readonly record?: boolean;
}

export interface TeamIdentityRecordLayer {
	readonly id: string;
	readonly kind: TeamIdentityLayerKind;
	readonly path?: string;
	readonly revision: string;
	readonly applied: boolean;
	readonly detail?: string;
}

export interface TeamIdentityRecord {
	readonly schemaVersion: typeof TEAM_IDENTITY_SCHEMA_VERSION;
	readonly at: number;
	readonly role: TeamIdentityRole;
	readonly roleId?: string;
	readonly personaId?: string;
	readonly sessionId?: string;
	readonly teamId?: string;
	readonly layers: readonly TeamIdentityRecordLayer[];
	readonly applied: string;
	readonly promptHash: string;
}

const PERSONA_ID = /^[a-z][a-z0-9-]{0,63}$/;
const identityRecorded = new Map<string, string>();

function sha256Revision(content: string): string {
	return `sha256:${createHash("sha256").update(content, "utf8").digest("hex")}`;
}

function revisionHex(revision: string): string | undefined {
	return /^sha256:([0-9a-f]{64})$/.exec(revision)?.[1];
}

function readTextIfPresent(file: string): string | undefined {
	try {
		const content = fs.readFileSync(file, "utf8");
		return content.length > 0 ? content : undefined;
	} catch {
		return undefined;
	}
}

function absentLayer(id: string, kind: TeamIdentityLayerKind, filePath?: string): TeamIdentityLayer {
	return {
		id,
		kind,
		...(filePath ? { path: filePath } : {}),
		revision: "absent",
		applied: false,
		content: "",
	};
}

function appliedLayer(
	id: string,
	kind: TeamIdentityLayerKind,
	filePath: string | undefined,
	content: string,
	detail?: string,
): TeamIdentityLayer {
	const trimmed = content.trim();
	if (!trimmed) return absentLayer(id, kind, filePath);
	return {
		id,
		kind,
		...(filePath ? { path: filePath } : {}),
		revision: sha256Revision(trimmed),
		applied: true,
		content: trimmed,
		...(detail ? { detail } : {}),
	};
}

function matchesAppliesTo(value: unknown, role: TeamIdentityRole): boolean {
	if (value === undefined || value === null) return true;
	const values = (Array.isArray(value) ? value : [value]).filter(
		(entry): entry is string => typeof entry === "string",
	);
	if (values.length === 0) return true;
	const normalized = values.map(entry => entry.trim().toLowerCase());
	return normalized.includes("all") || normalized.includes(role);
}

function stringList(value: unknown): string[] | undefined {
	if (typeof value === "string") {
		const trimmed = value.trim();
		return trimmed ? [trimmed] : undefined;
	}
	if (!Array.isArray(value)) return undefined;
	const list = value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
	return list.length > 0 ? list : undefined;
}

function redactAppliesTo(value: unknown): string | readonly string[] | undefined {
	if (typeof value === "string") return value;
	if (Array.isArray(value)) return value.filter((entry): entry is string => typeof entry === "string");
	return undefined;
}

/** Read one persona role pack, validating its id and role filter. */
export function loadTeamPersona(
	teamRoot: string,
	personaId: string,
	role: TeamIdentityRole = "worker",
): { readonly pack?: TeamPersonaPack; readonly warning?: string; readonly filePath: string } {
	const filePath = path.join(teamRoot, ".zeta", "personas", `${personaId}.json`);
	if (!PERSONA_ID.test(personaId)) {
		return { filePath, warning: `Invalid persona id "${personaId}"; expected a lowercase slug.` };
	}
	if (role === "worker" && personaId === "main") {
		return { filePath, warning: "A worker cannot load the main persona role pack." };
	}
	const raw = readTextIfPresent(filePath);
	if (raw === undefined) return { filePath };
	let value: unknown;
	try {
		value = JSON.parse(raw) as unknown;
	} catch (error) {
		return { filePath, warning: `Invalid persona role pack JSON at ${filePath}: ${String(error)}` };
	}
	if (!isRecord(value)) return { filePath, warning: `Invalid persona role pack at ${filePath}: expected an object.` };
	const record = value;
	// A disabled versioned persona must not load into a new worker session.
	if (record.enabled === false) return { filePath };
	const identity = isRecord(record.identity) ? record.identity : undefined;
	const fileId = typeof record.id === "string" && record.id.length > 0 ? record.id : personaId;
	const appliesToRaw = record.appliesTo;
	if (!matchesAppliesTo(appliesToRaw, role)) {
		return { filePath };
	}
	if (role === "worker" && fileId === "main") {
		return { filePath, warning: "A worker cannot load the main persona role pack." };
	}
	if (role === "main" && (record.role === "worker" || record.appliesTo === "worker")) {
		return { filePath };
	}
	const nonEmptyString = (candidate: unknown): string | undefined =>
		typeof candidate === "string" && candidate.trim() ? candidate.trim() : undefined;
	const model = nonEmptyString(record.model) ?? nonEmptyString(identity?.model);
	const thinking = nonEmptyString(record.thinking) ?? nonEmptyString(identity?.thinking);
	const instructions =
		nonEmptyString(record.instructions) ??
		(typeof identity?.instructions === "string" && identity.instructions.trim() ? identity.instructions : undefined);
	const skills =
		stringList(record.skills) ??
		(identity && Array.isArray(identity.skills) ? stringList(identity.skills) : undefined);
	const name = nonEmptyString(record.name) ?? nonEmptyString(identity?.name);
	const purpose =
		nonEmptyString(record.purpose) ?? nonEmptyString(identity?.responsibility) ?? nonEmptyString(record.description);
	const memory = record.memory !== undefined ? record.memory : nonEmptyString(identity?.memoryScope);
	const pack: TeamPersonaPack = {
		id: fileId,
		rawRevision: sha256Revision(raw.trim()),
		...(name ? { name } : {}),
		...(purpose ? { purpose } : {}),
		...(appliesToRaw !== undefined ? { appliesTo: redactAppliesTo(appliesToRaw) } : {}),
		...(typeof record.systemPrompt === "string" ? { systemPrompt: record.systemPrompt } : {}),
		...(instructions !== undefined ? { instructions } : {}),
		...(typeof record.appendSystemPrompt === "string" ? { appendSystemPrompt: record.appendSystemPrompt } : {}),
		...(typeof record.prompt === "string" ? { prompt: record.prompt } : {}),
		...(model ? { model } : {}),
		...(thinking ? { thinking } : {}),
		...(skills ? { skills } : {}),
		...(memory !== undefined ? { memory } : {}),
		...(record.permissions !== undefined ? { permissions: record.permissions } : {}),
		...(stringList(record.writablePaths) ? { writablePaths: stringList(record.writablePaths)! } : {}),
		filePath,
	};
	return { filePath, pack };
}

function renderPersonaPack(pack: TeamPersonaPack): string {
	const lines: string[] = [];
	const heading = pack.name ? `${pack.id} (${pack.name})` : pack.id;
	lines.push(`Persona: ${heading}`);
	if (pack.purpose) lines.push(`Purpose: ${pack.purpose}`);
	if (pack.model) lines.push(`Model: ${pack.model}`);
	if (pack.thinking) lines.push(`Thinking: ${pack.thinking}`);
	if (pack.skills?.length) lines.push(`Skills: ${pack.skills.join(", ")}`);
	if (pack.permissions !== undefined) lines.push(`Permissions: ${stableJson(pack.permissions)}`);
	if (pack.writablePaths?.length) lines.push(`Writable paths: ${pack.writablePaths.join(", ")}`);
	if (pack.memory !== undefined) lines.push(`Memory scope: ${stableJson(pack.memory)}`);
	const instructions = [pack.systemPrompt, pack.instructions, pack.appendSystemPrompt, pack.prompt]
		.map(entry => entry?.trim())
		.filter((entry): entry is string => Boolean(entry));
	for (const block of new Set(instructions)) {
		lines.push("", block);
	}
	return lines.join("\n").trim();
}

function stableJson(value: unknown): string {
	try {
		return JSON.stringify(value);
	} catch {
		return String(value);
	}
}

function findRepoAgentsMd(
	cwd: string | undefined,
	options: { teamRoot?: string; workspaceRoot?: string },
): { filePath: string; content: string } | undefined {
	if (!cwd) return undefined;
	const start = path.resolve(cwd);
	const teamRoot = options.teamRoot ? path.resolve(options.teamRoot) : undefined;
	const boundary = options.workspaceRoot ? path.resolve(options.workspaceRoot) : teamRoot;
	let current = start;
	while (true) {
		// The Team root deliberately has no AGENTS.md; never read one there even if present.
		const atTeamRoot = teamRoot !== undefined && samePath(current, teamRoot);
		if (!atTeamRoot) {
			const candidate = path.join(current, "AGENTS.md");
			const content = readTextIfPresent(candidate);
			if (content && content.trim()) return { filePath: candidate, content };
		}
		if (boundary && samePath(current, boundary)) break;
		const parent = path.dirname(current);
		if (parent === current) break;
		current = parent;
	}
	return undefined;
}

function renderIdentityPrompt(input: {
	readonly role: TeamIdentityRole;
	readonly roleId?: string;
	readonly personaId?: string;
	readonly teamId?: string;
	readonly layers: readonly TeamIdentityLayer[];
}): string {
	const applied = input.layers.filter(layer => layer.applied);
	if (applied.length === 0) return "";
	const attrs: string[] = [
		`role="${escapeXmlAttribute(input.role)}"`,
		...(input.roleId ? [`role-id="${escapeXmlAttribute(input.roleId)}"`] : []),
		...(input.personaId ? [`persona-id="${escapeXmlAttribute(input.personaId)}"`] : []),
		...(input.teamId ? [`team-id="${escapeXmlAttribute(input.teamId)}"`] : []),
	];
	const appliedAttr = applied.map(layer => `${layer.id}@${layer.revision}`).join(", ");
	const lines: string[] = [
		`<team-identity ${attrs.join(" ")}>`,
		`<identity-layers applied="${escapeXmlAttribute(appliedAttr)}">`,
	];
	for (const layer of input.layers) {
		if (!layer.applied) {
			lines.push(`<layer id="${escapeXmlAttribute(layer.id)}" kind="${layer.kind}" state="absent" />`);
			continue;
		}
		const layerAttrs = [
			`id="${escapeXmlAttribute(layer.id)}"`,
			`kind="${layer.kind}"`,
			...(layer.path ? [`path="${escapeXmlAttribute(layer.path)}"`] : []),
			`revision="${escapeXmlAttribute(layer.revision)}"`,
			...(layer.detail ? [`detail="${escapeXmlAttribute(layer.detail)}"`] : []),
		];
		lines.push(`<layer ${layerAttrs.join(" ")}>`, layer.content, "</layer>");
	}
	lines.push("</identity-layers>", "</team-identity>");
	return lines.join("\n");
}

/** Assemble the five identity layers for a main or first-level worker session. */
export function loadTeamIdentity(input: LoadTeamIdentityInput): TeamIdentityAssembly {
	const warnings: string[] = [];
	const cwd = input.cwd ? path.resolve(input.cwd) : undefined;
	let teamRoot = input.teamRoot ? path.resolve(input.teamRoot) : undefined;
	if (!teamRoot && cwd) {
		try {
			teamRoot = resolveTeamLocationSync(cwd)?.teamRoot;
		} catch (error) {
			warnings.push(
				`Team location could not be resolved: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}
	const teamId = input.teamId ?? (teamRoot ? readTeamId(teamRoot) : undefined);

	// 1. Global user instructions.
	const agentDir = input.agentDir ?? getAgentDir();
	const globalFile = path.join(agentDir, "AGENTS.md");
	const globalContent = readTextIfPresent(globalFile);
	const globalLayer = globalContent
		? appliedLayer("global-instructions", "global-instructions", globalFile, globalContent)
		: absentLayer("global-instructions", "global-instructions", globalFile);

	// 2. Repository AGENTS.md (never the Team root's).
	const workspaceRoot = input.workspaceRoot
		? path.resolve(input.workspaceRoot)
		: input.role === "worker"
			? cwd
			: undefined;
	const repoAgents = findRepoAgentsMd(cwd, { teamRoot, workspaceRoot });
	const repoLayer = repoAgents
		? appliedLayer("repo-instructions", "repo-instructions", repoAgents.filePath, repoAgents.content)
		: absentLayer("repo-instructions", "repo-instructions", cwd ? path.join(cwd, "AGENTS.md") : undefined);

	// 3. Team profile.
	let profileLayer = absentLayer("team-profile", "team-profile");
	if (teamRoot) {
		const profileFile = path.join(teamRoot, ".zeta", "team-profile.md");
		const raw = readTextIfPresent(profileFile);
		if (raw !== undefined) {
			const { frontmatter, body } = parseFrontmatter(raw, { source: profileFile, level: "off" });
			const applies = matchesAppliesTo(frontmatter.appliesTo, input.role);
			const roles = stringList(frontmatter.roles ?? frontmatter.role);
			const personaFilter = stringList(frontmatter.persona ?? frontmatter.personas);
			const roleId = input.role === "main" ? "main" : (input.roleId ?? "");
			const personaId = input.personaId ?? (input.role === "main" ? "main" : (input.roleId ?? ""));
			const roleMatch = !roles || roles.some(entry => entry.toLowerCase() === roleId.toLowerCase());
			const personaMatch = !personaFilter || personaFilter.includes(personaId);
			if (applies && roleMatch && personaMatch && body.trim()) {
				profileLayer = appliedLayer("team-profile", "team-profile", profileFile, body);
			}
		}
	}

	// 4. Persona role pack.
	const personaId = input.personaId ?? (input.role === "main" ? "main" : input.roleId);
	let personaLayer = absentLayer("persona-role-pack", "persona-role-pack");
	if (teamRoot && personaId) {
		const loaded = loadTeamPersona(teamRoot, personaId, input.role);
		if (loaded.warning) warnings.push(loaded.warning);
		if (loaded.pack) {
			const rendered = renderPersonaPack(loaded.pack);
			if (rendered) {
				personaLayer = {
					...appliedLayer(`persona:${loaded.pack.id}`, "persona-role-pack", loaded.filePath, rendered),
					revision: loaded.pack.rawRevision,
					detail: loaded.pack.name ?? loaded.pack.purpose,
				};
			}
		}
	} else if (teamRoot) {
		personaLayer = absentLayer("persona-role-pack", "persona-role-pack");
	}

	// 5. Assignment / session scope.
	const scopeLines: string[] = [];
	if (input.role === "main") {
		scopeLines.push("Scope: main (Team lead/owner)");
		if (teamId) scopeLines.push(`Team: ${teamId}`);
		if (cwd) scopeLines.push(`Session cwd: ${cwd}`);
		if (input.sessionId) scopeLines.push(`Session: ${input.sessionId}`);
	} else {
		scopeLines.push(`Role: ${input.roleId ?? "unknown"}`);
		if (input.lifecycle) scopeLines.push(`Lifecycle: ${input.lifecycle}`);
		if (input.projectId) scopeLines.push(`Project: ${input.projectId}`);
		if (input.modules?.length) scopeLines.push(`Modules: ${input.modules.join(", ")}`);
		if (input.workspaceRoot) scopeLines.push(`Workspace: ${path.resolve(input.workspaceRoot)}`);
		if (input.sessionId) scopeLines.push(`Session: ${input.sessionId}`);
		if (input.assignment?.trim()) scopeLines.push("", "Assignment:", input.assignment.trim());
	}
	const scopeLayer = scopeLines.length
		? appliedLayer("assignment-scope", "assignment-scope", undefined, scopeLines.join("\n"))
		: absentLayer("assignment-scope", "assignment-scope");

	const layers: TeamIdentityLayer[] = [globalLayer, repoLayer, profileLayer, personaLayer, scopeLayer];
	const applied = layers
		.filter(layer => layer.applied)
		.map(({ id, kind, path: filePath, revision, detail }) => ({
			id,
			kind,
			...(filePath ? { path: filePath } : {}),
			revision,
			...(detail ? { detail } : {}),
		}));
	const prompt = renderIdentityPrompt({
		role: input.role,
		roleId: input.roleId,
		personaId,
		teamId,
		layers,
	});
	const assembly: TeamIdentityAssembly = {
		schemaVersion: TEAM_IDENTITY_SCHEMA_VERSION,
		role: input.role,
		...(input.roleId ? { roleId: input.roleId } : {}),
		...(personaId ? { personaId } : {}),
		...(teamRoot ? { teamRoot } : {}),
		...(teamId ? { teamId } : {}),
		layers,
		applied,
		prompt,
		warnings,
	};
	if (teamRoot && input.record !== false) {
		try {
			recordTeamIdentity(teamRoot, assembly, { sessionId: input.sessionId });
		} catch (error) {
			warnings.push(`Identity record failed: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	return assembly;
}

function readTeamId(teamRoot: string): string | undefined {
	try {
		const raw = fs.readFileSync(path.join(teamRoot, ".zeta", "team.json"), "utf8");
		const parsed: unknown = JSON.parse(raw);
		return isRecord(parsed) && typeof parsed.teamId === "string" ? parsed.teamId : undefined;
	} catch {
		return undefined;
	}
}

function identityDirectory(teamRoot: string): string {
	return path.join(teamRoot, ".zeta", "team", "identity");
}

/** Persist a version record and content-addressed layer snapshots for replay/audit. */
export function recordTeamIdentity(
	teamRoot: string,
	assembly: TeamIdentityAssembly,
	meta: { sessionId?: string; group?: string } = {},
): TeamIdentityRecord {
	const directory = identityDirectory(teamRoot);
	const layersDir = path.join(directory, "layers");
	fs.mkdirSync(layersDir, { recursive: true });
	const layers: TeamIdentityRecordLayer[] = [];
	for (const layer of assembly.layers) {
		layers.push({
			id: layer.id,
			kind: layer.kind,
			...(layer.path ? { path: layer.path } : {}),
			revision: layer.revision,
			applied: layer.applied,
			...(layer.detail ? { detail: layer.detail } : {}),
		});
		if (!layer.applied) continue;
		const hex = revisionHex(layer.revision);
		if (!hex) continue;
		const snapshotPath = path.join(layersDir, `${hex}.txt`);
		if (!fs.existsSync(snapshotPath)) fs.writeFileSync(snapshotPath, layer.content, "utf8");
	}
	const record: TeamIdentityRecord = {
		schemaVersion: TEAM_IDENTITY_SCHEMA_VERSION,
		at: Date.now(),
		role: assembly.role,
		...(assembly.roleId ? { roleId: assembly.roleId } : {}),
		...(assembly.personaId ? { personaId: assembly.personaId } : {}),
		...(meta.sessionId ? { sessionId: meta.sessionId } : {}),
		...(assembly.teamId ? { teamId: assembly.teamId } : {}),
		layers,
		applied: assembly.applied.map(layer => `${layer.id}@${layer.revision}`).join(", "),
		promptHash: sha256Revision(assembly.prompt),
	};
	const dedupeKey = `${assembly.role}|${assembly.roleId ?? ""}|${meta.sessionId ?? ""}|${record.applied}|${record.promptHash}`;
	if (identityRecorded.get(teamRoot) !== dedupeKey) {
		fs.appendFileSync(path.join(directory, "history.jsonl"), `${JSON.stringify(record)}\n`, "utf8");
		identityRecorded.set(teamRoot, dedupeKey);
	}
	return record;
}

/** Parse one persisted identity record; old/missing records return `undefined`. */
export function parseTeamIdentityRecord(value: unknown): TeamIdentityRecord | undefined {
	if (!isRecord(value)) return undefined;
	if (value.schemaVersion !== TEAM_IDENTITY_SCHEMA_VERSION) return undefined;
	if (value.role !== "main" && value.role !== "worker") return undefined;
	if (!Array.isArray(value.layers) || typeof value.applied !== "string" || typeof value.promptHash !== "string") {
		return undefined;
	}
	const layers: TeamIdentityRecordLayer[] = [];
	for (const entry of value.layers) {
		if (!isRecord(entry)) return undefined;
		if (typeof entry.id !== "string" || typeof entry.kind !== "string" || typeof entry.revision !== "string") {
			return undefined;
		}
		if (typeof entry.applied !== "boolean") return undefined;
		layers.push({
			id: entry.id,
			kind: entry.kind as TeamIdentityLayerKind,
			...(typeof entry.path === "string" ? { path: entry.path } : {}),
			revision: entry.revision,
			applied: entry.applied,
			...(typeof entry.detail === "string" ? { detail: entry.detail } : {}),
		});
	}
	return {
		schemaVersion: TEAM_IDENTITY_SCHEMA_VERSION,
		at: typeof value.at === "number" ? value.at : 0,
		role: value.role,
		...(typeof value.roleId === "string" ? { roleId: value.roleId } : {}),
		...(typeof value.personaId === "string" ? { personaId: value.personaId } : {}),
		...(typeof value.sessionId === "string" ? { sessionId: value.sessionId } : {}),
		...(typeof value.teamId === "string" ? { teamId: value.teamId } : {}),
		layers,
		applied: value.applied,
		promptHash: value.promptHash,
	};
}

/** Read persisted identity history for a Team. Malformed lines are skipped. */
export function readTeamIdentityHistory(teamRoot: string): TeamIdentityRecord[] {
	const file = path.join(identityDirectory(teamRoot), "history.jsonl");
	let raw: string;
	try {
		raw = fs.readFileSync(file, "utf8");
	} catch {
		return [];
	}
	const records: TeamIdentityRecord[] = [];
	for (const line of raw.split("\n")) {
		if (!line.trim()) continue;
		try {
			const parsed = parseTeamIdentityRecord(JSON.parse(line) as unknown);
			if (parsed) records.push(parsed);
		} catch {
			// Old/corrupt audit lines stay readable to the rest of the file.
		}
	}
	return records;
}

/**
 * Reconstruct the exact identity prompt a recorded assembly saw, using the
 * content-addressed layer snapshots rather than current files on disk.
 */
export function replayTeamIdentityRecord(teamRoot: string, record: TeamIdentityRecord): TeamIdentityAssembly {
	const warnings: string[] = [];
	const layers: TeamIdentityLayer[] = [];
	for (const entry of record.layers) {
		if (!entry.applied) {
			layers.push({
				id: entry.id,
				kind: entry.kind,
				...(entry.path ? { path: entry.path } : {}),
				revision: entry.revision,
				applied: false,
				content: "",
				...(entry.detail ? { detail: entry.detail } : {}),
			});
			continue;
		}
		const hex = revisionHex(entry.revision);
		const snapshotPath = hex ? path.join(identityDirectory(teamRoot), "layers", `${hex}.txt`) : undefined;
		const content = snapshotPath ? readTextIfPresent(snapshotPath) : undefined;
		if (content === undefined) {
			warnings.push(`Missing identity layer snapshot ${entry.id}@${entry.revision}`);
			layers.push({
				id: entry.id,
				kind: entry.kind,
				...(entry.path ? { path: entry.path } : {}),
				revision: entry.revision,
				applied: false,
				content: "",
			});
			continue;
		}
		if (sha256Revision(content.trim()) !== entry.revision) {
			warnings.push(`Identity layer snapshot hash mismatch for ${entry.id}@${entry.revision}`);
		}
		layers.push({
			id: entry.id,
			kind: entry.kind,
			...(entry.path ? { path: entry.path } : {}),
			revision: entry.revision,
			applied: true,
			content,
			...(entry.detail ? { detail: entry.detail } : {}),
		});
	}
	const applied = layers
		.filter(layer => layer.applied)
		.map(({ id, kind, path: filePath, revision, detail }) => ({
			id,
			kind,
			...(filePath ? { path: filePath } : {}),
			revision,
			...(detail ? { detail } : {}),
		}));
	const prompt = renderIdentityPrompt({
		role: record.role,
		roleId: record.roleId,
		personaId: record.personaId,
		teamId: record.teamId,
		layers,
	});
	return {
		schemaVersion: TEAM_IDENTITY_SCHEMA_VERSION,
		role: record.role,
		...(record.roleId ? { roleId: record.roleId } : {}),
		...(record.personaId ? { personaId: record.personaId } : {}),
		...(record.teamId ? { teamId: record.teamId } : {}),
		layers,
		applied,
		prompt,
		warnings,
	};
}

/** Main Team-mode identity section used by the Team directive builder. */
export interface TeamMainIdentitySection {
	readonly content: string;
	readonly applied: readonly AppliedTeamIdentityLayer[];
	readonly metadata: {
		readonly schemaVersion: typeof TEAM_IDENTITY_SCHEMA_VERSION;
		readonly role: "main";
		readonly personaId?: string;
		readonly teamId?: string;
		readonly applied: string;
		readonly layers: readonly TeamIdentityRecordLayer[];
		readonly promptHash: string;
	};
}

export function buildTeamMainIdentitySection(
	cwd: string,
	sessionId?: string,
	options: { agentDir?: string } = {},
): TeamMainIdentitySection | undefined {
	let location;
	try {
		location = resolveTeamLocationSync(cwd);
	} catch {
		return undefined;
	}
	if (!location) return undefined;
	const assembly = loadTeamIdentity({
		teamRoot: location.teamRoot,
		cwd,
		role: "main",
		sessionId,
		...(options.agentDir ? { agentDir: options.agentDir } : {}),
	});
	if (!assembly.prompt) return undefined;
	const layers = assembly.layers.map(layer => ({
		id: layer.id,
		kind: layer.kind,
		...(layer.path ? { path: layer.path } : {}),
		revision: layer.revision,
		applied: layer.applied,
		...(layer.detail ? { detail: layer.detail } : {}),
	}));
	return {
		content: assembly.prompt,
		applied: assembly.applied,
		metadata: {
			schemaVersion: TEAM_IDENTITY_SCHEMA_VERSION,
			role: "main",
			...(assembly.personaId ? { personaId: assembly.personaId } : {}),
			...(assembly.teamId ? { teamId: assembly.teamId } : {}),
			applied: assembly.applied.map(layer => `${layer.id}@${layer.revision}`).join(", "),
			layers,
			promptHash: sha256Revision(assembly.prompt),
		},
	};
}
