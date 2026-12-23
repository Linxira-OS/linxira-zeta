/**
 * Team personas and persona-scoped plugin packs (ADR-0094).
 *
 * Persona identity is versioned data under `<teamRoot>/.zeta/personas/`:
 *
 *   <teamRoot>/.zeta/personas/<id>.json       persona + identity pack record
 *   <teamRoot>/.zeta/personas/<id>/dev/<name> editable development pack
 *   <teamRoot>/.zeta/personas/<id>/packs/<sha256>/<name> immutable content-addressed snapshot
 *   <teamRoot>/.zeta/personas/audit.jsonl     append-only audit journal
 *
 * The Team main (taskDepth 0) creates/edits/disables/deletes personas. A
 * first-level Team worker whose role matches an enabled persona gets that
 * persona's scoped pack loaded into its own session only. Nested workers have
 * no persona binding and are refused by the tool surface.
 */
import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { isRecord } from "@linxiraos/pi-utils/type-guards";
import { type DevPluginHost, DevPluginRuntime } from "../extensibility/plugins/dev/runtime";
import { validateDevPluginDirectoryAt, type DevPluginValidation } from "../extensibility/plugins/dev/manifest";
import { isWithin, removeTreeSafely, type DevPluginLocation } from "../extensibility/plugins/dev/paths";
import { PLUGIN_MANIFEST_KEYS } from "../extensibility/plugins/types";
import { resolveTeamLocationSync } from "./paths";
import { normalizeTeamModelSelector, normalizeTeamThinkingLevel } from "./catalog";
import { TeamError } from "./errors";

export const TEAM_PERSONA_SCHEMA_VERSION = 1;
export const TEAM_PERSONA_KIND = "team-persona";

/** Role slug shared with Vibe roles and the future ADR-0128 role catalog. */
export const PERSONA_SLUG_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
const HASH_PATTERN = /^[0-9a-f]{64}$/;

const PERSONA_FILE_EXTENSION = ".json";
const AUDIT_FILE_NAME = "audit.jsonl";

const MAX_PACK_FILES = 512;
const MAX_PACK_BYTES = 4 * 1024 * 1024;
const PACK_IGNORED_DIRS: Readonly<Record<string, true>> = { ".git": true };

const FORBIDDEN_MANIFEST_KEYS: Readonly<Record<string, true>> = {
	permissions: true,
	grants: true,
	credentials: true,
	externalSend: true,
	external_send: true,
	channelSend: true,
	channel_send: true,
	promote: true,
	autoPromote: true,
	selfPromote: true,
	repoWrite: true,
	writeRepo: true,
};

const FORBIDDEN_PACK_IMPORTS: Readonly<Record<string, true>> = {
	fs: true,
	"fs/promises": true,
	"node:fs": true,
	"node:fs/promises": true,
	child_process: true,
	"node:child_process": true,
	http: true,
	"node:http": true,
	https: true,
	"node:https": true,
	net: true,
	"node:net": true,
	tls: true,
	"node:tls": true,
	dgram: true,
	"node:dgram": true,
	worker_threads: true,
	"node:worker_threads": true,
	cluster: true,
	"node:cluster": true,
	vm: true,
	"node:vm": true,
};

const FORBIDDEN_PACK_SOURCE_PATTERNS: readonly { re: RegExp; reason: string }[] = [
	{
		re: /\b(?:promoteDevPlugin|exportDevPlugin)\b/,
		reason: "persona packs cannot promote or export themselves",
	},
	{
		re: /\b(?:registerProvider|unregisterProvider)\b|\b(?:authStorage|getApiKey)\b/,
		reason: "persona packs cannot grant or manage credentials",
	},
	{
		re: /\b(?:registerFileWriteFallback|registerFileDeleteFallback)\b/,
		reason: "persona packs cannot install process-wide file write or delete fallbacks",
	},
	{
		re: /\b(?:channelSend|channel_send|im_control)\b/,
		reason: "persona packs cannot open external sends",
	},
	{
		re: /\bfetch\s*\(|\bWebSocket\b/,
		reason: "persona packs cannot open external network sends",
	},
	{
		re: /\bBun\.(?:write|spawn|spawnSync|\$)\b|\bwriteFile(?:Sync)?\s*\(|\bappendFile(?:Sync)?\s*\(/,
		reason: "persona packs cannot write repository files or spawn processes",
	},
	{
		re: /\bpi\s*\.\s*pi\b/,
		reason: "persona packs cannot access the host SDK namespace directly",
	},
];

export type TeamPersonaMemoryScope = "team" | "global-taste";

export interface TeamPersonaIdentity {
	readonly version: 1;
	/** Revision of the identity layer; increments on identity/metadata edits. */
	readonly revision: number;
	/** SHA-256 of the canonical identity pack data. */
	readonly hash: string;
	readonly instructions: string;
	readonly skills: readonly string[];
	readonly model?: string;
	readonly thinking?: string;
	readonly memoryScope: TeamPersonaMemoryScope;
	readonly workingFolder?: string;
	readonly responsibility?: string;
}

export interface TeamPersonaPackRecord {
	readonly name: string;
	readonly hash: string;
	readonly revision: number;
	readonly loadedAt: string;
}

export interface TeamPersonaRecord {
	readonly schemaVersion: typeof TEAM_PERSONA_SCHEMA_VERSION;
	readonly kind: typeof TEAM_PERSONA_KIND;
	readonly id: string;
	/** Role-catalog slug (defaults to the persona id). */
	readonly role: string;
	readonly name: string;
	readonly description: string;
	readonly enabled: boolean;
	/** Revision of the whole persona document; increments on every record mutation. */
	readonly revision: number;
	readonly identity: TeamPersonaIdentity;
	readonly pack?: TeamPersonaPackRecord;
	readonly createdAt: string;
	readonly updatedAt: string;
	readonly createdBy: string;
	readonly updatedBy: string;
}

export interface TeamPersonaInput {
	readonly teamRoot: string;
	readonly id: string;
	readonly role?: string;
	readonly name?: string;
	readonly description?: string;
	readonly instructions: string;
	readonly skills?: readonly string[];
	readonly model?: string;
	readonly thinking?: string;
	readonly memoryScope?: TeamPersonaMemoryScope;
	readonly workingFolder?: string;
	readonly responsibility?: string;
	readonly actor: string;
}

export interface TeamPersonaPatch {
	readonly role?: string;
	readonly name?: string;
	readonly description?: string;
	readonly instructions?: string;
	readonly skills?: readonly string[];
	readonly model?: string | null;
	readonly thinking?: string | null;
	readonly memoryScope?: TeamPersonaMemoryScope;
	readonly workingFolder?: string | null;
	readonly responsibility?: string | null;
	readonly actor: string;
}

export type PersonaAuditAction =
	| "create"
	| "update"
	| "enable"
	| "disable"
	| "delete"
	| "pack.load"
	| "pack.reload"
	| "pack.discard";

export interface PersonaAuditRecord {
	readonly schemaVersion: 1;
	readonly timestamp: string;
	readonly action: PersonaAuditAction;
	readonly personaId: string;
	readonly role: string | null;
	readonly actor: string;
	readonly personaRevision: number | null;
	readonly identityHash: string | null;
	readonly packName: string | null;
	readonly packHash: string | null;
	readonly packRevision: number | null;
	readonly details?: Record<string, unknown>;
}

/** Session-level binding: this first-level session instantiates a Team persona. */
export interface TeamPersonaBinding {
	readonly teamRoot: string;
	readonly personaId: string;
}

export class TeamPersonaError extends TeamError {
	override name = "TeamPersonaError";
}

export function validatePersonaId(id: string, field = "persona id"): string {
	const value = typeof id === "string" ? id.trim() : "";
	if (!PERSONA_SLUG_PATTERN.test(value)) {
		throw new TeamPersonaError(
			`Invalid ${field} "${String(id)}": use a lowercase slug (1-32 letters, digits, hyphens; starts with a letter).`,
		);
	}
	return value;
}

function validateRoleSlug(role: string): string {
	const value = typeof role === "string" ? role.trim().toLowerCase() : "";
	if (!PERSONA_SLUG_PATTERN.test(value)) {
		throw new TeamPersonaError(
			`Invalid role "${String(role)}": use a lowercase role-catalog slug (1-32 letters, digits, hyphens; starts with a letter).`,
		);
	}
	return value;
}

function validateWorkingFolder(value: string): string {
	const normalized = value.trim().replaceAll("\\", "/");
	if (
		normalized.length === 0 ||
		normalized.length > 256 ||
		normalized.includes("\0") ||
		normalized.startsWith("/") ||
		/^[a-zA-Z]:/.test(normalized) ||
		normalized.split("/").some(segment => segment === "" || segment === "." || segment === "..")
	) {
		throw new TeamPersonaError('workingFolder must be a relative path inside the Team (no "..", no absolute path).');
	}
	return normalized;
}

function normalizeSkills(skills: readonly string[] | undefined): string[] {
	if (skills === undefined) return [];
	const out: string[] = [];
	const seen = new Set<string>();
	for (const raw of skills) {
		const skill = typeof raw === "string" ? raw.trim() : "";
		if (!skill) continue;
		if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(skill)) {
			throw new TeamPersonaError(`Invalid skill name "${raw}".`);
		}
		if (seen.has(skill)) continue;
		seen.add(skill);
		out.push(skill);
	}
	return out;
}

function assertInstructions(value: unknown): string {
	if (typeof value !== "string" || value.trim().length === 0) {
		throw new TeamPersonaError("instructions must be non-empty identity-pack text.");
	}
	if (value.length > 64_000) {
		throw new TeamPersonaError("instructions are too long (max 64000 characters).");
	}
	return value.trim();
}

function assertOneLine(value: string | undefined, field: string, fallback: string): string {
	const text = (value ?? fallback).trim();
	if (!text) throw new TeamPersonaError(`${field} must not be empty.`);
	if (/[\r\n]/.test(text)) throw new TeamPersonaError(`${field} must be one line.`);
	return text.slice(0, 512);
}

function personaModel(value: string | undefined, field = "identity.model"): string | undefined {
	if (value === undefined || value.trim() === "") return undefined;
	try {
		return normalizeTeamModelSelector(value, field);
	} catch (error) {
		throw new TeamPersonaError(error instanceof Error ? error.message : String(error));
	}
}

function personaThinking(value: string | undefined, field = "identity.thinking"): string | undefined {
	if (value === undefined || value.trim() === "") return undefined;
	try {
		return normalizeTeamThinkingLevel(value, field);
	} catch (error) {
		throw new TeamPersonaError(error instanceof Error ? error.message : String(error));
	}
}

function normalizeIdentity(
	input: {
		id: string;
		role: string;
		name: string;
		description: string;
		instructions: string;
		skills: readonly string[];
		model?: string;
		thinking?: string;
		memoryScope: TeamPersonaMemoryScope;
		workingFolder?: string;
		responsibility?: string;
	},
	revision: number,
): TeamPersonaIdentity {
	const canonical = {
		schemaVersion: TEAM_PERSONA_SCHEMA_VERSION,
		id: input.id,
		role: input.role,
		name: input.name,
		description: input.description,
		instructions: input.instructions,
		skills: [...input.skills],
		model: input.model ?? null,
		thinking: input.thinking ?? null,
		memoryScope: input.memoryScope,
		workingFolder: input.workingFolder ?? null,
		responsibility: input.responsibility ?? null,
	};
	const hash = createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
	return {
		version: 1,
		revision,
		hash,
		instructions: input.instructions,
		skills: [...input.skills],
		...(input.model ? { model: input.model } : {}),
		...(input.thinking ? { thinking: input.thinking } : {}),
		memoryScope: input.memoryScope,
		...(input.workingFolder ? { workingFolder: input.workingFolder } : {}),
		...(input.responsibility ? { responsibility: input.responsibility } : {}),
	};
}

export function personasRoot(teamRoot: string): string {
	return path.join(teamRoot, ".zeta", "personas");
}

export function personaPath(teamRoot: string, id: string): string {
	const safeId = validatePersonaId(id);
	return path.join(personasRoot(teamRoot), `${safeId}${PERSONA_FILE_EXTENSION}`);
}

export function personaDir(teamRoot: string, id: string): string {
	const safeId = validatePersonaId(id);
	return path.join(personasRoot(teamRoot), safeId);
}

export function personaDevRoot(teamRoot: string, id: string): string {
	return path.join(personaDir(teamRoot, id), "dev");
}

export function personaPacksRoot(teamRoot: string, id: string): string {
	return path.join(personaDir(teamRoot, id), "packs");
}

export function personaAuditPath(teamRoot: string): string {
	return path.join(personasRoot(teamRoot), AUDIT_FILE_NAME);
}

/** Development location for one persona's editable pack tree. */
export function personaDevLocation(teamRoot: string, id: string): DevPluginLocation {
	const sessionRoot = personaDevRoot(teamRoot, id);
	return { boundaryRoot: teamRoot, devRoot: sessionRoot, sessionRoot };
}

/** Snapshot location for a content-addressed pack hash. */
export function personaPackLocation(teamRoot: string, id: string, hash: string): DevPluginLocation {
	if (!HASH_PATTERN.test(hash)) throw new TeamPersonaError(`Invalid persona pack hash "${hash}".`);
	const packsRoot = personaPacksRoot(teamRoot, id);
	return { boundaryRoot: teamRoot, devRoot: packsRoot, sessionRoot: path.join(packsRoot, hash) };
}

function ensureDir(dir: string): void {
	fs.mkdirSync(dir, { recursive: true });
}

function atomicWriteJson(file: string, value: unknown): void {
	const dir = path.dirname(file);
	ensureDir(dir);
	const temp = path.join(dir, `.${path.basename(file)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
	const text = `${JSON.stringify(value, null, "\t")}\n`;
	try {
		fs.writeFileSync(temp, text, "utf8");
		fs.renameSync(temp, file);
	} catch (error) {
		try {
			fs.rmSync(temp, { force: true });
		} catch {
			// Best-effort cleanup of a failed staging write.
		}
		throw error;
	}
}

function parsePersona(value: unknown, file: string): TeamPersonaRecord {
	if (!isRecord(value)) throw new TeamPersonaError(`Invalid persona record (expected an object): ${file}`);
	if (value.kind !== TEAM_PERSONA_KIND) {
		throw new TeamPersonaError(`Invalid persona record (kind != "${TEAM_PERSONA_KIND}"): ${file}`);
	}
	if (value.schemaVersion !== TEAM_PERSONA_SCHEMA_VERSION) {
		throw new TeamPersonaError(
			`Unsupported persona schemaVersion ${String(value.schemaVersion)} (expected ${TEAM_PERSONA_SCHEMA_VERSION}): ${file}`,
		);
	}
	const id = validatePersonaId(String(value.id ?? ""), "persona id");
	const role = validateRoleSlug(String(value.role ?? id));
	const identity = value.identity;
	if (!isRecord(identity)) throw new TeamPersonaError(`Invalid persona record (missing identity pack): ${file}`);
	if (identity.version !== 1) throw new TeamPersonaError(`Unsupported persona identity version: ${file}`);
	if (typeof identity.instructions !== "string") {
		throw new TeamPersonaError(`Invalid persona record (missing identity instructions): ${file}`);
	}
	if (!Array.isArray(identity.skills) || identity.skills.some(skill => typeof skill !== "string")) {
		throw new TeamPersonaError(`Invalid persona record (identity skills): ${file}`);
	}
	if (identity.memoryScope !== "team" && identity.memoryScope !== "global-taste") {
		throw new TeamPersonaError(`Invalid persona record (identity memoryScope): ${file}`);
	}
	let parsedPack: TeamPersonaPackRecord | undefined;
	const pack = value.pack;
	if (pack !== undefined) {
		if (!isRecord(pack)) throw new TeamPersonaError(`Invalid persona record (pack metadata): ${file}`);
		const { name: packName, hash: packHash, revision: packRevision, loadedAt: packLoadedAt } = pack;
		if (
			typeof packName !== "string" ||
			typeof packHash !== "string" ||
			!HASH_PATTERN.test(packHash) ||
			typeof packRevision !== "number" ||
			!Number.isInteger(packRevision) ||
			packRevision < 1 ||
			typeof packLoadedAt !== "string"
		) {
			throw new TeamPersonaError(`Invalid persona record (pack metadata): ${file}`);
		}
		parsedPack = {
			name: packName,
			hash: packHash,
			revision: packRevision,
			loadedAt: packLoadedAt,
		};
	}
	return {
		schemaVersion: TEAM_PERSONA_SCHEMA_VERSION,
		kind: TEAM_PERSONA_KIND,
		id,
		role,
		name: typeof value.name === "string" && value.name.trim() ? value.name.trim() : id,
		description: typeof value.description === "string" ? value.description : "",
		enabled: value.enabled !== false,
		revision: typeof value.revision === "number" && Number.isInteger(value.revision) ? value.revision : 1,
		identity: {
			version: 1,
			revision: typeof identity.revision === "number" && Number.isInteger(identity.revision) ? identity.revision : 1,
			hash: typeof identity.hash === "string" ? identity.hash : "",
			instructions: identity.instructions,
			skills: [...identity.skills],
			...(typeof identity.model === "string" ? { model: identity.model } : {}),
			...(typeof identity.thinking === "string" ? { thinking: identity.thinking } : {}),
			memoryScope: identity.memoryScope,
			...(typeof identity.workingFolder === "string" ? { workingFolder: identity.workingFolder } : {}),
			...(typeof identity.responsibility === "string" ? { responsibility: identity.responsibility } : {}),
		},
		...(parsedPack === undefined ? {} : { pack: parsedPack }),
		createdAt: typeof value.createdAt === "string" ? value.createdAt : new Date(0).toISOString(),
		updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : new Date(0).toISOString(),
		createdBy: typeof value.createdBy === "string" ? value.createdBy : "unknown",
		updatedBy: typeof value.updatedBy === "string" ? value.updatedBy : "unknown",
	};
}

export function readPersona(teamRoot: string, id: string): TeamPersonaRecord | null {
	const file = personaPath(teamRoot, id);
	let text: string;
	try {
		text = fs.readFileSync(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch (error) {
		throw new TeamPersonaError(
			`Invalid persona JSON at ${file}: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	return parsePersona(parsed, file);
}

export function listPersonas(teamRoot: string): TeamPersonaRecord[] {
	const root = personasRoot(teamRoot);
	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync(root, { withFileTypes: true });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
	const personas: TeamPersonaRecord[] = [];
	for (const entry of entries) {
		if (!entry.isFile() || entry.name.startsWith(".") || !entry.name.endsWith(PERSONA_FILE_EXTENSION)) continue;
		const id = entry.name.slice(0, -PERSONA_FILE_EXTENSION.length);
		if (!PERSONA_SLUG_PATTERN.test(id)) continue;
		const record = readPersona(teamRoot, id);
		if (record) personas.push(record);
	}
	return personas.sort((a, b) => a.id.localeCompare(b.id));
}

function assertNotDeletedId(id: string): void {
	// `audit` is reserved for the journal name `audit.jsonl` and future tools.
	if (id === "audit") throw new TeamPersonaError('Persona id "audit" is reserved.');
}

function appendAudit(teamRoot: string, record: PersonaAuditRecord): void {
	const file = personaAuditPath(teamRoot);
	ensureDir(path.dirname(file));
	const line = `${JSON.stringify(record)}\n`;
	const fd = fs.openSync(file, "a");
	try {
		fs.writeSync(fd, line);
		fs.fsyncSync(fd);
	} finally {
		fs.closeSync(fd);
	}
}

function auditFor(
	action: PersonaAuditAction,
	record: TeamPersonaRecord | null,
	personaId: string,
	actor: string,
	packOverride?: { name: string | null; hash: string | null; revision: number | null },
	details?: Record<string, unknown>,
): PersonaAuditRecord {
	const pack = packOverride !== undefined ? packOverride : (record?.pack ?? null);
	return {
		schemaVersion: 1,
		timestamp: new Date().toISOString(),
		action,
		personaId,
		role: record?.role ?? null,
		actor,
		personaRevision: record?.revision ?? null,
		identityHash: record?.identity.hash ?? null,
		packName: pack?.name ?? null,
		packHash: pack?.hash ?? null,
		packRevision: pack?.revision ?? null,
		...(details && Object.keys(details).length > 0 ? { details } : {}),
	};
}

export function createPersona(input: TeamPersonaInput): TeamPersonaRecord {
	const teamRoot = input.teamRoot;
	const id = validatePersonaId(input.id);
	assertNotDeletedId(id);
	if (readPersona(teamRoot, id)) throw new TeamPersonaError(`Persona "${id}" already exists.`);
	const role = validateRoleSlug(input.role ?? id);
	const roleClash = listPersonas(teamRoot).find(persona => persona.role === role);
	if (roleClash) {
		throw new TeamPersonaError(`Role "${role}" is already linked to persona "${roleClash.id}".`);
	}
	const name = assertOneLine(input.name, "name", id);
	const description = assertOneLine(input.description, "description", `Team persona ${name}`);
	const instructions = assertInstructions(input.instructions);
	const skills = normalizeSkills(input.skills);
	const model = personaModel(input.model);
	const thinking = personaThinking(input.thinking);
	const memoryScope = input.memoryScope ?? "team";
	const workingFolder = input.workingFolder === undefined ? undefined : validateWorkingFolder(input.workingFolder);
	const responsibility = input.responsibility?.trim() || undefined;
	const timestamp = new Date().toISOString();
	const identityFields = {
		id,
		role,
		name,
		description,
		instructions,
		skills,
		model,
		thinking,
		memoryScope,
		workingFolder,
		responsibility,
	};
	const record: TeamPersonaRecord = {
		schemaVersion: TEAM_PERSONA_SCHEMA_VERSION,
		kind: TEAM_PERSONA_KIND,
		id,
		role,
		name,
		description,
		enabled: true,
		revision: 1,
		identity: normalizeIdentity(identityFields, 1),
		createdAt: timestamp,
		updatedAt: timestamp,
		createdBy: input.actor,
		updatedBy: input.actor,
	};
	atomicWriteJson(personaPath(teamRoot, id), record);
	appendAudit(teamRoot, auditFor("create", record, id, input.actor));
	return record;
}

export function updatePersona(teamRoot: string, id: string, patch: TeamPersonaPatch): TeamPersonaRecord {
	const existing = readPersona(teamRoot, id);
	if (!existing) throw new TeamPersonaError(`Persona "${id}" does not exist.`);
	const hasChange = [
		patch.role,
		patch.name,
		patch.description,
		patch.instructions,
		patch.skills,
		patch.model,
		patch.thinking,
		patch.memoryScope,
		patch.workingFolder,
		patch.responsibility,
	].some(value => value !== undefined);
	if (!hasChange) throw new TeamPersonaError("update requires at least one changed field.");

	const role = patch.role === undefined ? existing.role : validateRoleSlug(patch.role);
	const roleClash = listPersonas(teamRoot).find(persona => persona.id !== existing.id && persona.role === role);
	if (roleClash) {
		throw new TeamPersonaError(`Role "${role}" is already linked to persona "${roleClash.id}".`);
	}
	const name = patch.name === undefined ? existing.name : assertOneLine(patch.name, "name", existing.name);
	const description =
		patch.description === undefined
			? existing.description
			: assertOneLine(patch.description, "description", existing.description);
	const instructions =
		patch.instructions === undefined ? existing.identity.instructions : assertInstructions(patch.instructions);
	const skills = patch.skills === undefined ? existing.identity.skills : normalizeSkills(patch.skills);
	const model = patch.model === undefined ? existing.identity.model : personaModel(patch.model ?? undefined);
	const thinking =
		patch.thinking === undefined ? existing.identity.thinking : personaThinking(patch.thinking ?? undefined);
	const memoryScope = patch.memoryScope ?? existing.identity.memoryScope;
	const workingFolder =
		patch.workingFolder === undefined
			? existing.identity.workingFolder
			: patch.workingFolder === null
				? undefined
				: validateWorkingFolder(patch.workingFolder);
	const responsibility =
		patch.responsibility === undefined
			? existing.identity.responsibility
			: patch.responsibility === null
				? undefined
				: patch.responsibility.trim() || undefined;
	const nextRevision = existing.revision + 1;
	const identityRevision = existing.identity.revision + 1;
	const updated: TeamPersonaRecord = {
		...existing,
		role,
		name,
		description,
		revision: nextRevision,
		identity: normalizeIdentity(
			{
				id: existing.id,
				role,
				name,
				description,
				instructions,
				skills,
				model,
				thinking,
				memoryScope,
				workingFolder,
				responsibility,
			},
			identityRevision,
		),
		updatedAt: new Date().toISOString(),
		updatedBy: patch.actor,
	};
	atomicWriteJson(personaPath(teamRoot, id), updated);
	appendAudit(
		teamRoot,
		auditFor("update", updated, id, patch.actor, undefined, {
			previousRevision: existing.revision,
			previousIdentityHash: existing.identity.hash,
		}),
	);
	return updated;
}

export function setPersonaEnabled(teamRoot: string, id: string, enabled: boolean, actor: string): TeamPersonaRecord {
	const existing = readPersona(teamRoot, id);
	if (!existing) throw new TeamPersonaError(`Persona "${id}" does not exist.`);
	if (existing.enabled === enabled) return existing;
	const updated: TeamPersonaRecord = {
		...existing,
		enabled,
		revision: existing.revision + 1,
		updatedAt: new Date().toISOString(),
		updatedBy: actor,
	};
	atomicWriteJson(personaPath(teamRoot, id), updated);
	appendAudit(teamRoot, auditFor(enabled ? "enable" : "disable", updated, id, actor));
	return updated;
}

export function deletePersona(teamRoot: string, id: string, actor: string): TeamPersonaRecord {
	const safeId = validatePersonaId(id);
	const existing = readPersona(teamRoot, safeId);
	if (!existing) throw new TeamPersonaError(`Persona "${safeId}" does not exist.`);
	appendAudit(teamRoot, auditFor("delete", existing, safeId, actor));
	const file = personaPath(teamRoot, safeId);
	try {
		fs.rmSync(file, { force: true });
	} catch (error) {
		throw new TeamPersonaError(
			`Could not delete persona "${safeId}": ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	const dir = personaDir(teamRoot, safeId);
	if (fs.existsSync(dir)) {
		try {
			removeTreeSafely(dir, personasRoot(teamRoot));
		} catch (error) {
			throw new TeamPersonaError(
				`Persona "${safeId}" was disabled in the journal, but its data directory could not be removed: ${
					error instanceof Error ? error.message : String(error)
				}`,
			);
		}
	}
	return existing;
}

export function readPersonaAudit(teamRoot: string): PersonaAuditRecord[] {
	const file = personaAuditPath(teamRoot);
	let text: string;
	try {
		text = fs.readFileSync(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
	const records: PersonaAuditRecord[] = [];
	for (const line of text.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		const value = JSON.parse(trimmed) as PersonaAuditRecord;
		records.push(value);
	}
	return records;
}

/** A persona that only the Team main may instantiate (ADR-0092 role filtering). */
export function isMainOnlyPersona(record: Pick<TeamPersonaRecord, "id" | "role">): boolean {
	return record.id === "main" || record.role === "main";
}

/** Enabled persona by id first, then by role slug. */
export function resolveEnabledPersona(teamRoot: string, idOrRole: string): TeamPersonaRecord | null {
	const key = typeof idOrRole === "string" ? idOrRole.trim().toLowerCase() : "";
	if (!PERSONA_SLUG_PATTERN.test(key)) return null;
	const byId = readPersona(teamRoot, key);
	if (byId?.enabled) return byId;
	return listPersonas(teamRoot).find(persona => persona.enabled && persona.role === key) ?? null;
}

/**
 * Resolve the first-level persona binding for a Vibe/Team worker spawned with
 * `role` in a directory under a Team root. Only enabled personas bind, and a
 * worker never binds the main's persona: that identity is main-private
 * (ADR-0092), so an explicit `persona: "main"` resolves to no binding.
 */
export function resolveTeamPersonaForRole(cwd: string, role: string): TeamPersonaBinding | undefined {
	let teamRoot: string;
	try {
		const location = resolveTeamLocationSync(cwd);
		if (!location) return undefined;
		teamRoot = location.teamRoot;
	} catch {
		return undefined;
	}
	try {
		const persona = resolveEnabledPersona(teamRoot, role);
		if (!persona || isMainOnlyPersona(persona)) return undefined;
		return { teamRoot, personaId: persona.id };
	} catch {
		// A broken persona record must not fail an unrelated worker spawn.
		return undefined;
	}
}

/** Read a persona for prompt assembly; updates affect only new sessions. */
export function personaPromptSection(persona: TeamPersonaRecord): string {
	const lines = [
		"## Team persona",
		"",
		`You are instantiating the Team persona "${persona.name}" (${persona.id}; role ${persona.role}).`,
		`Identity pack revision ${persona.identity.revision} (hash ${persona.identity.hash.slice(0, 12)}).`,
	];
	if (persona.description) lines.push("", persona.description);
	if (persona.identity.responsibility) lines.push("", `Responsibility: ${persona.identity.responsibility}`);
	if (persona.identity.workingFolder) lines.push(`Working folder: ${persona.identity.workingFolder}`);
	if (persona.identity.skills.length > 0) lines.push(`Skills: ${persona.identity.skills.join(", ")}`);
	lines.push("", persona.identity.instructions);
	return lines.join("\n");
}

function walkPackTree(root: string): { relative: string; source: string; size: number }[] {
	const files: { relative: string; source: string; size: number }[] = [];
	let bytes = 0;
	const visit = (dir: string): void => {
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true });
		} catch (error) {
			throw new TeamPersonaError(
				`Cannot read persona pack directory ${dir}: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
		entries.sort((a, b) => a.name.localeCompare(b.name));
		for (const entry of entries) {
			if (PACK_IGNORED_DIRS[entry.name]) continue;
			const target = path.join(dir, entry.name);
			const relative = path.relative(root, target).split(path.sep).join("/");
			let stat: fs.Stats;
			try {
				stat = fs.lstatSync(target);
			} catch (error) {
				throw new TeamPersonaError(
					`Cannot inspect persona pack entry ${relative}: ${error instanceof Error ? error.message : String(error)}`,
				);
			}
			if (stat.isSymbolicLink()) {
				throw new TeamPersonaError(`Persona packs may not contain symlinks or junctions: ${relative}`);
			}
			if (stat.isDirectory()) {
				visit(target);
				continue;
			}
			if (!stat.isFile()) {
				throw new TeamPersonaError(`Persona packs may contain only regular files and directories: ${relative}`);
			}
			if (files.length >= MAX_PACK_FILES) {
				throw new TeamPersonaError(`Persona pack exceeds the ${MAX_PACK_FILES}-file limit.`);
			}
			bytes += stat.size;
			if (bytes > MAX_PACK_BYTES) {
				throw new TeamPersonaError(`Persona pack exceeds the ${MAX_PACK_BYTES}-byte limit.`);
			}
			files.push({ relative, source: target, size: stat.size });
		}
	};
	visit(root);
	return files.sort((a, b) => a.relative.localeCompare(b.relative));
}

function hashPackTree(root: string): { hash: string; files: { relative: string; source: string; size: number }[] } {
	const files = walkPackTree(root);
	const hash = createHash("sha256");
	for (const file of files) {
		hash.update(file.relative);
		hash.update("\0");
		hash.update(fs.readFileSync(file.source));
		hash.update("\0");
	}
	return { hash: hash.digest("hex"), files };
}

function checkManifestPermissions(value: unknown, label: string, errors: string[]): void {
	if (!isRecord(value)) return;
	for (const key of Object.keys(value)) {
		if (FORBIDDEN_MANIFEST_KEYS[key]) {
			errors.push(
				`Persona pack ${label} may not declare "${key}": permissions, credentials, external sends, and promotion are Host/user actions.`,
			);
		}
	}
}

const PACK_SOURCE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];

function scanPackSource(file: string, relative: string, errors: string[]): void {
	if (!PACK_SOURCE_EXTENSIONS.some(ext => file.endsWith(ext))) return;
	let source: string;
	try {
		source = fs.readFileSync(file, "utf8");
	} catch {
		errors.push(`Persona pack source ${relative} cannot be read.`);
		return;
	}
	// Static import scan without executing the module.
	try {
		const loader = file.endsWith(".ts") || file.endsWith(".tsx") ? "ts" : "js";
		for (const item of new Bun.Transpiler({ loader }).scanImports(source)) {
			if (FORBIDDEN_PACK_IMPORTS[item.path]) {
				errors.push(
					`Persona pack ${relative} imports "${item.path}": persona packs may not write files, spawn processes, or open network/external sends.`,
				);
			}
		}
	} catch (error) {
		errors.push(
			`Persona pack ${relative} cannot be parsed: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	for (const { re, reason } of FORBIDDEN_PACK_SOURCE_PATTERNS) {
		if (re.test(source)) errors.push(`Persona pack ${relative}: ${reason}.`);
	}
}

/** Static persona-pack policy checks (no module execution). */
export function validatePersonaPackPolicy(validation: DevPluginValidation): string[] {
	const errors: string[] = [];
	if (!validation.root || !fs.existsSync(validation.root)) return errors;
	const pkgPath = path.join(validation.root, "package.json");
	try {
		const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as unknown;
		checkManifestPermissions(pkg, "package.json", errors);
		if (isRecord(pkg)) {
			structuredCheckManifestBlocks(pkg, errors);
		}
	} catch {
		// The base validator already reports a missing/malformed package.json.
	}
	const pluginJsonPath = path.join(validation.root, "plugin.json");
	if (fs.existsSync(pluginJsonPath)) {
		try {
			checkManifestPermissions(JSON.parse(fs.readFileSync(pluginJsonPath, "utf8")), "plugin.json", errors);
		} catch {
			// The base validator reports malformed panel declarations.
		}
	}
	let files: { relative: string; source: string; size: number }[];
	try {
		files = walkPackTree(validation.root);
	} catch (error) {
		errors.push(error instanceof Error ? error.message : String(error));
		return errors;
	}
	for (const file of files) {
		if (file.relative === "package.json" || file.relative === "plugin.json") continue;
		scanPackSource(file.source, file.relative, errors);
	}
	return errors;
}

function structuredCheckManifestBlocks(pkg: Record<string, unknown>, errors: string[]): void {
	for (const key of PLUGIN_MANIFEST_KEYS) {
		const block = pkg[key];
		if (!isRecord(block)) continue;
		checkManifestPermissions(block, `package.json#${key}`, errors);
	}
}

export interface PersonaPackSnapshot {
	readonly name: string;
	readonly hash: string;
	readonly location: DevPluginLocation;
	readonly root: string;
}

/** Validate, policy-check, and copy a persona dev pack into its SHA-256 snapshot root. */
export function snapshotPersonaPack(teamRoot: string, personaId: string, name: string): PersonaPackSnapshot {
	const persona = readPersona(teamRoot, personaId);
	if (!persona) throw new TeamPersonaError(`Persona "${personaId}" does not exist.`);
	if (!persona.enabled) throw new TeamPersonaError(`Persona "${personaId}" is disabled; its pack cannot be loaded.`);
	const devLocation = personaDevLocation(teamRoot, personaId);
	const validation = validateDevPluginDirectoryAt(devLocation, name);
	const policyErrors = validatePersonaPackPolicy(validation);
	const errors = [...validation.errors, ...policyErrors];
	if (errors.length > 0) throw new TeamPersonaError(errors.join("\n"));
	if (!validation.ok) throw new TeamPersonaError(validation.errors.join("\n"));
	const sourceRoot = validation.root;
	const { hash, files } = hashPackTree(sourceRoot);
	const packsRoot = personaPacksRoot(teamRoot, personaId);
	const finalRoot = path.join(packsRoot, hash);
	const finalPluginRoot = path.join(finalRoot, name);
	if (!isWithin(finalPluginRoot, packsRoot)) {
		throw new TeamPersonaError("Persona pack snapshot escapes the persona packs root.");
	}
	if (fs.existsSync(finalPluginRoot)) {
		const existing = hashPackTree(finalPluginRoot);
		if (existing.hash !== hash) {
			throw new TeamPersonaError(
				`Content-addressed persona pack ${hash} is corrupt at ${finalPluginRoot}; refusing to load it.`,
			);
		}
	} else {
		ensureDir(packsRoot);
		const staging = path.join(packsRoot, `.staging-${hash}-${process.pid}-${randomBytes(4).toString("hex")}`);
		try {
			ensureDir(staging);
			for (const file of files) {
				const target = path.join(staging, name, ...file.relative.split("/"));
				fs.mkdirSync(path.dirname(target), { recursive: true });
				fs.copyFileSync(file.source, target);
			}
			if (fs.existsSync(finalRoot)) {
				removeTreeSafely(staging, packsRoot);
				const existing = hashPackTree(finalPluginRoot);
				if (existing.hash !== hash) {
					throw new TeamPersonaError(`Content-addressed persona pack ${hash} is corrupt at ${finalPluginRoot}.`);
				}
			} else {
				fs.renameSync(staging, finalRoot);
			}
		} catch (error) {
			try {
				if (fs.existsSync(staging)) removeTreeSafely(staging, packsRoot);
			} catch {
				// Best-effort cleanup of a failed snapshot.
			}
			throw error;
		}
	}
	return { name, hash, location: personaPackLocation(teamRoot, personaId, hash), root: finalPluginRoot };
}

function recordPackLoaded(
	teamRoot: string,
	personaId: string,
	name: string,
	hash: string,
	kind: "load" | "reload",
	actor: string,
): void {
	const existing = readPersona(teamRoot, personaId);
	if (!existing) throw new TeamPersonaError(`Persona "${personaId}" does not exist.`);
	if (!existing.enabled) throw new TeamPersonaError(`Persona "${personaId}" is disabled; its pack cannot be loaded.`);
	const pack: TeamPersonaPackRecord = {
		name,
		hash,
		revision: (existing.pack?.revision ?? 0) + 1,
		loadedAt: new Date().toISOString(),
	};
	const updated: TeamPersonaRecord = {
		...existing,
		pack,
		updatedAt: pack.loadedAt,
		updatedBy: actor,
	};
	atomicWriteJson(personaPath(teamRoot, personaId), updated);
	appendAudit(teamRoot, auditFor(kind === "reload" ? "pack.reload" : "pack.load", updated, personaId, actor));
}

function recordPackDiscarded(teamRoot: string, personaId: string, name: string, actor: string): void {
	const existing = readPersona(teamRoot, personaId);
	if (!existing) {
		appendAudit(teamRoot, auditFor("pack.discard", null, personaId, actor, { name, hash: null, revision: null }));
		return;
	}
	const previous = existing.pack?.name === name ? existing.pack : undefined;
	let updated = existing;
	if (previous) {
		const { pack: _discardedPack, ...rest } = existing;
		updated = {
			...rest,
			updatedAt: new Date().toISOString(),
			updatedBy: actor,
		};
		atomicWriteJson(personaPath(teamRoot, personaId), updated);
	}
	appendAudit(
		teamRoot,
		auditFor("pack.discard", updated, personaId, actor, {
			name,
			hash: previous?.hash ?? null,
			revision: previous?.revision ?? null,
		}),
	);
}

/**
 * Create the persona-scoped dev runtime. Scaffold/validate/discard operate on
 * `<teamRoot>/.zeta/personas/<id>/dev/<name>`; load/reload first validate the
 * policy, snapshot the pack by SHA-256 under `packs/<hash>/<name>`, and load
 * only from that immutable snapshot. A failed load never touches the previous
 * live tool set.
 */
export function createPersonaDevPluginRuntime(options: {
	readonly teamRoot: string;
	readonly personaId: string;
	readonly actor: string;
	readonly cwd: string;
	readonly host: DevPluginHost;
}): DevPluginRuntime {
	const { teamRoot, personaId, actor } = options;
	const devLocation = personaDevLocation(teamRoot, personaId);
	const packsRoot = personaPacksRoot(teamRoot, personaId);
	return new DevPluginRuntime({
		devLocation,
		cwd: options.cwd,
		host: options.host,
		loadLocation: name => snapshotPersonaPack(teamRoot, personaId, name).location,
		validateExtra: validation => ({ errors: validatePersonaPackPolicy(validation) }),
		restrictCapabilities: true,
		sourceRootFor: name => path.join(devLocation.sessionRoot, name),
		onLoaded: (name, plugin, kind) => {
			const relative = path.relative(packsRoot, plugin.root);
			const hash = relative.split(path.sep)[0] ?? "";
			if (!HASH_PATTERN.test(hash)) {
				throw new TeamPersonaError(`Loaded persona pack path is not content-addressed: ${plugin.root}`);
			}
			recordPackLoaded(teamRoot, personaId, name, hash, kind, actor);
		},
		onDiscarded: name => {
			recordPackDiscarded(teamRoot, personaId, name, actor);
		},
	});
}

export interface PersonaPackStartup {
	readonly name: string;
	readonly hash: string;
	readonly revision: number;
	readonly location: DevPluginLocation;
}

/** The active content-addressed pack snapshot to load for a new persona session. */
export function personaPackForSession(teamRoot: string, personaId: string): PersonaPackStartup | null {
	const record = readPersona(teamRoot, personaId);
	if (!record || !record.enabled || !record.pack) return null;
	const location = personaPackLocation(teamRoot, personaId, record.pack.hash);
	return { name: record.pack.name, hash: record.pack.hash, revision: record.pack.revision, location };
}
