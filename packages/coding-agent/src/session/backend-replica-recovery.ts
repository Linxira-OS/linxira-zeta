/**
 * Recover standalone sessions from backend attach replicas.
 *
 * `BackendAttachLink` writes its mirror to `<config>/backend` on purpose: a
 * live replica must not be visible to the normal resume scanner, because the
 * backend owns the conversation and the local file is only a renderer copy.
 * When the backend stops, however, that copy is the only complete transcript
 * and must become a normal resumable session. This module imports those
 * replicas idempotently, keeping the backend session id as the local id and
 * refusing to overwrite a local transcript that contains entries the replica
 * does not have.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { getConfigRootDir, logger } from "@linxiraos/pi-utils";
import { getSessionsDir } from "@linxiraos/pi-utils/dirs";
import { computeDefaultSessionDir } from "./session-paths";
import { SESSION_IDENTITY_VERSION } from "./session-entries";
import { sessionConversationIdFromPrefix, sessionHeaderIdFromPrefix } from "./session-header-id";
import { sessionIdentityHash } from "./session-identity";
import type { SessionOrigin } from "./session-origin";
import { FileSessionStorage, type SessionStorage } from "./session-storage";
import { workspaceBranch } from "./workspace-branch";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const REPLICA_NAME = new RegExp(`^(${UUID})-(${UUID})\\.jsonl$`, "i");

interface JsonObject {
	[key: string]: unknown;
}

interface ParsedFile {
	objects: JsonObject[];
	header?: JsonObject;
	title?: string;
	messageIds: Set<string>;
	messageCount: number;
	lastTimestamp?: string;
}

export interface BackendReplicaRecoveryResult {
	imported: number;
	updated: number;
	skipped: number;
	failed: number;
}

export interface BackendReplicaRecoveryOptions {
	replicaDir?: string;
	sessionsRoot?: string;
	storage?: SessionStorage;
}

function parseFile(text: string): ParsedFile {
	const objects: JsonObject[] = [];
	for (const line of text.split(/\r?\n/)) {
		if (!line.trim()) continue;
		try {
			const parsed: unknown = JSON.parse(line);
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) objects.push(parsed as JsonObject);
		} catch {
			// A torn tail is ignored; the remaining entries are still usable.
		}
	}
	let header: JsonObject | undefined;
	let title: string | undefined;
	const messageIds = new Set<string>();
	let messageCount = 0;
	let lastTimestamp: string | undefined;
	for (const object of objects) {
		if (object.type === "session" && !header) header = object;
		if (object.type === "title" && typeof object.title === "string" && object.title.length > 0) title = object.title;
		if (object.type === "message") {
			messageCount++;
			if (typeof object.id === "string") messageIds.add(object.id);
		}
		if (typeof object.timestamp === "string" && (!lastTimestamp || object.timestamp > lastTimestamp)) {
			lastTimestamp = object.timestamp;
		}
	}
	return { objects, header, title, messageIds, messageCount, lastTimestamp };
}

function fileStamp(timestamp: string | undefined, fallbackMs: number): string {
	const iso = timestamp ?? new Date(fallbackMs).toISOString();
	return iso.replace(/[:.]/g, "-");
}

function epochMs(timestamp: string | undefined): number | undefined {
	if (!timestamp) return undefined;
	const parsed = Date.parse(timestamp);
	return Number.isFinite(parsed) ? parsed : undefined;
}

/** Read the leading header bytes of a file without loading a large transcript. */
async function readHeaderPrefix(file: string): Promise<Uint8Array | undefined> {
	let handle: fs.FileHandle | undefined;
	try {
		handle = await fs.open(file, "r");
		const buffer = new Uint8Array(64 * 1024);
		const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
		return buffer.subarray(0, bytesRead);
	} catch {
		return undefined;
	} finally {
		await handle?.close().catch(() => undefined);
	}
}

/**
 * Find the local file holding the canonical conversation `backendId`, anywhere
 * under the sessions root. A rotated segment's filename carries the newer
 * segment id, so matching only `_${backendId}.jsonl` misses it and recovery
 * would mint a duplicate conversation beside it.
 */
async function findLocalSession(sessionsRoot: string, backendId: string): Promise<string | undefined> {
	let buckets: import("node:fs").Dirent[];
	try {
		buckets = await fs.readdir(sessionsRoot, { withFileTypes: true });
	} catch {
		return undefined;
	}
	let best: { file: string; mtimeMs: number } | undefined;
	for (const bucket of buckets) {
		if (!bucket.isDirectory()) continue;
		const dir = path.join(sessionsRoot, bucket.name);
		let entries: string[];
		try {
			entries = await fs.readdir(dir);
		} catch {
			continue;
		}
		for (const name of entries) {
			if (!name.endsWith(".jsonl") || REPLICA_NAME.test(name)) continue;
			const file = path.join(dir, name);
			const prefix = await readHeaderPrefix(file);
			if (!prefix) continue;
			const conversationId = sessionConversationIdFromPrefix(prefix);
			const headerId = sessionHeaderIdFromPrefix(prefix);
			if (conversationId !== backendId && headerId !== backendId) continue;
			let mtimeMs = 0;
			try {
				mtimeMs = (await fs.stat(file)).mtimeMs;
			} catch {
				// Unreadable stat still keeps the match.
			}
			if (!best || mtimeMs > best.mtimeMs) best = { file, mtimeMs };
		}
	}
	return best?.file;
}

/** Stable identity of one persisted entry for subset checks (messages and custom markers). */
function objectKey(object: JsonObject): string | undefined {
	if (object.type === "session" || object.type === "title") return undefined;
	if (typeof object.id === "string" && object.id.length > 0) return `id:${object.id}`;
	return `json:${JSON.stringify(object)}`;
}

/** The canonical v4 header for an imported replica; legacy headers keep their old shape. */
function importedHeader(sourceHeader: JsonObject, backendId: string, mtimeMs: number): JsonObject {
	const version = typeof sourceHeader.version === "number" ? sourceHeader.version : 0;
	const canonical =
		version >= SESSION_IDENTITY_VERSION ||
		typeof sourceHeader.conversationId === "string" ||
		typeof sourceHeader.identityHash === "string";
	if (!canonical) return { ...sourceHeader, id: backendId };
	const createdAt =
		typeof sourceHeader.createdAt === "string" && sourceHeader.createdAt.length > 0
			? sourceHeader.createdAt
			: typeof sourceHeader.timestamp === "string" && sourceHeader.timestamp.length > 0
				? sourceHeader.timestamp
				: new Date(mtimeMs).toISOString();
	const origin = sourceHeader.origin as SessionOrigin | undefined;
	return {
		...sourceHeader,
		id: backendId,
		segmentId: backendId,
		conversationId: backendId,
		createdAt,
		identityHash: sessionIdentityHash({ conversationId: backendId, createdAt, origin }),
	};
}

interface ScannedSession {
	file: string;
	header: JsonObject;
	corrupt: boolean;
	canonicalId: string;
	mtimeMs: number;
}

/** Parse the leading session header from a bounded prefix (tolerating a title slot line). */
function headerFromPrefix(prefix: Uint8Array): JsonObject | undefined {
	const text = Buffer.from(prefix).toString("utf8");
	for (const line of text.split(/\r?\n/)) {
		if (!line.trim()) continue;
		try {
			const parsed = JSON.parse(line) as unknown;
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
				const record = parsed as JsonObject;
				if (record.type === "session" && typeof record.id === "string") return record;
			}
		} catch {
			// Partial line at the prefix boundary; try the next.
		}
	}
	return undefined;
}

/**
 * The old recovery wrote `{...replicaHeader, id: backendId}`: header.id names
 * the backend conversation while segmentId/conversationId/identityHash still
 * name the synthetic replica. Detect that exact shape so existing machines can
 * be repaired instead of keeping a duplicate row and a colliding lease.
 */
function isCorruptRecoveredHeader(header: JsonObject): boolean {
	return (
		typeof header.id === "string" &&
		typeof header.conversationId === "string" &&
		header.conversationId !== header.id &&
		header.segmentId === header.conversationId
	);
}

async function scanSessionFiles(sessionsRoot: string): Promise<ScannedSession[]> {
	let buckets: import("node:fs").Dirent[];
	try {
		buckets = await fs.readdir(sessionsRoot, { withFileTypes: true });
	} catch {
		return [];
	}
	const found: ScannedSession[] = [];
	for (const bucket of buckets) {
		if (!bucket.isDirectory()) continue;
		const dir = path.join(sessionsRoot, bucket.name);
		let entries: string[];
		try {
			entries = await fs.readdir(dir);
		} catch {
			continue;
		}
		for (const name of entries) {
			if (!name.endsWith(".jsonl") || REPLICA_NAME.test(name)) continue;
			const file = path.join(dir, name);
			const prefix = await readHeaderPrefix(file);
			if (!prefix) continue;
			const header = headerFromPrefix(prefix);
			if (!header) continue;
			const corrupt = isCorruptRecoveredHeader(header);
			const canonicalId =
				corrupt || typeof header.conversationId !== "string"
					? (header.id as string)
					: (header.conversationId as string);
			if (typeof canonicalId !== "string" || !canonicalId) continue;
			let mtimeMs = 0;
			try {
				mtimeMs = (await fs.stat(file)).mtimeMs;
			} catch {
				// Keep zero; newest-first ordering still deterministic by path.
			}
			found.push({ file, header, corrupt, canonicalId, mtimeMs });
		}
	}
	return found;
}

/** The canonical header for a repaired corrupt file (identity from the backend id). */
function repairedHeader(header: JsonObject, canonicalId: string): JsonObject {
	const createdAt =
		typeof header.createdAt === "string" && header.createdAt.length > 0
			? header.createdAt
			: typeof header.timestamp === "string" && header.timestamp.length > 0
				? header.timestamp
				: new Date().toISOString();
	const origin = header.origin as SessionOrigin | undefined;
	return {
		...header,
		id: canonicalId,
		segmentId: canonicalId,
		conversationId: canonicalId,
		createdAt,
		identityHash: sessionIdentityHash({ conversationId: canonicalId, createdAt, origin }),
	};
}

function mergeParsedObjects(target: ParsedFile, source: ParsedFile, header: JsonObject): JsonObject[] {
	const objects: JsonObject[] = target.objects.map(object => (object.type === "session" ? header : object));
	const seen = new Set(objects.map(objectKey).filter((key): key is string => key !== undefined));
	let hasTitle =
		objects.some(object => object.type === "title") || (typeof header.title === "string" && header.title.length > 0);
	for (const object of source.objects) {
		if (object.type === "session") continue;
		if (object.type === "title") {
			if (!hasTitle && typeof object.title === "string" && object.title.length > 0) {
				objects.unshift(object);
				hasTitle = true;
			}
			continue;
		}
		const key = objectKey(object);
		if (!key || seen.has(key)) continue;
		seen.add(key);
		objects.push(object);
	}
	return objects;
}

async function directoryExists(dir: string): Promise<boolean> {
	try {
		return (await fs.stat(dir)).isDirectory();
	} catch {
		return false;
	}
}

/**
 * Move a corrupted duplicate out of the sessions scan tree, preserving its
 * bytes. It goes beside the sessions root (`<agent>/recovered-duplicates/`),
 * which neither the lister nor the lease scanner reads.
 */
async function quarantineCorruptFile(file: string, sessionsRoot: string): Promise<string> {
	const dir = path.join(path.dirname(sessionsRoot), "recovered-duplicates");
	await fs.mkdir(dir, { recursive: true, mode: 0o700 });
	const bucket = path.basename(path.dirname(file));
	let target = path.join(dir, `${bucket}__${path.basename(file)}`);
	if (
		await fs
			.stat(target)
			.then(() => true)
			.catch(() => false)
	) {
		target = path.join(dir, `${bucket}__${process.pid}-${Date.now()}__${path.basename(file)}`);
	}
	try {
		await fs.rename(file, target);
		return target;
	} catch {
		// Cross-device or rename refusal: copy first so bytes are preserved,
		// then remove the duplicate from the scan tree.
		await fs.copyFile(file, target);
		await fs.rm(file, { force: true });
		return target;
	}
}

/**
 * Repair/deduplicate sessions corrupted by the pre-fix recovery:
 * - a single corrupt file keeps its path and real (enterable when available)
 *   cwd, gets canonical identity/hash, and its messages intact;
 * - when a canonical file for the backend conversation already exists, any
 *   entries only the corrupt duplicate holds are merged into the canonical
 *   file (canonical header/cwd preserved) and the duplicate is quarantined
 *   outside the scan tree, never destroyed;
 * - several corrupt copies for one backend id collapse into one canonical
 *   file, so no second listing row or segment-lease collision remains.
 */
async function repairCorruptedLocalSessions(sessionsRoot: string, result: BackendReplicaRecoveryResult): Promise<void> {
	const scanned = await scanSessionFiles(sessionsRoot);
	const groups = new Map<string, ScannedSession[]>();
	for (const entry of scanned) {
		const list = groups.get(entry.canonicalId);
		if (list) list.push(entry);
		else groups.set(entry.canonicalId, [entry]);
	}
	for (const [canonicalId, group] of groups) {
		const corrupt = group.filter(entry => entry.corrupt);
		if (corrupt.length === 0) continue;
		const canonical = group.filter(entry => !entry.corrupt);
		// Prefer the newest canonical file (the continuation leaf, where later
		// local messages live), then the initial file on an mtime tie.
		canonical.sort((a, b) => {
			const mtime = b.mtimeMs - a.mtimeMs;
			if (mtime !== 0) return mtime;
			const preferA = a.header.id === canonicalId ? 0 : 1;
			const preferB = b.header.id === canonicalId ? 0 : 1;
			return preferA - preferB || a.file.localeCompare(b.file);
		});
		const parsedCorrupt: Array<{ entry: ScannedSession; parsed: ParsedFile }> = [];
		for (const entry of corrupt) {
			try {
				parsedCorrupt.push({ entry, parsed: parseFile(await fs.readFile(entry.file, "utf8")) });
			} catch (error) {
				result.failed++;
				logger.warn("Failed to read corrupted session before repair", { path: entry.file, error: String(error) });
			}
		}
		if (parsedCorrupt.length === 0) continue;

		let targetFile: string;
		let targetParsed: ParsedFile;
		let targetHeader: JsonObject;
		let repairs: Array<{ entry: ScannedSession; parsed: ParsedFile }>;
		if (canonical.length > 0) {
			const chosen = canonical[0]!;
			try {
				targetParsed = parseFile(await fs.readFile(chosen.file, "utf8"));
			} catch (error) {
				result.failed++;
				logger.warn("Failed to read canonical session before repair", { path: chosen.file, error: String(error) });
				continue;
			}
			targetFile = chosen.file;
			targetHeader = { ...(targetParsed.header ?? chosen.header) };
			// Preserve the canonical real cwd; only fill a missing one.
			if (typeof targetHeader.cwd !== "string" || targetHeader.cwd.length === 0) {
				const donor = parsedCorrupt.find(
					item => typeof item.parsed.header?.cwd === "string" && item.parsed.header.cwd.length > 0,
				);
				if (donor) targetHeader.cwd = donor.parsed.header!.cwd;
			}
			repairs = parsedCorrupt;
		} else {
			// No canonical file: choose one corrupt copy to repair in place,
			// preferring a copy whose recorded cwd is actually enterable.
			let chosenIndex = 0;
			for (let i = 0; i < parsedCorrupt.length; i++) {
				const cwd = parsedCorrupt[i]!.parsed.header?.cwd;
				if (typeof cwd === "string" && cwd.length > 0 && (await directoryExists(cwd))) {
					chosenIndex = i;
					break;
				}
			}
			const chosen = parsedCorrupt[chosenIndex]!;
			targetFile = chosen.entry.file;
			targetParsed = chosen.parsed;
			targetHeader = repairedHeader({ ...(targetParsed.header ?? chosen.entry.header) }, canonicalId);
			repairs = parsedCorrupt.filter((_, index) => index !== chosenIndex);
		}

		// Union entries from every corrupt duplicate; the target's own entries
		// stay in order and later local messages are appended, never dropped.
		let objects = targetParsed.objects.map(object => (object.type === "session" ? targetHeader : object));
		for (const repair of repairs) {
			const merged = mergeParsedObjects({ ...targetParsed, objects }, repair.parsed, targetHeader);
			objects = merged;
		}
		// Branch fallback from corrupt donor when the target has none.
		if (typeof targetHeader.branch !== "string" || targetHeader.branch.length === 0) {
			const donor = parsedCorrupt.find(
				item => typeof item.parsed.header?.branch === "string" && item.parsed.header.branch,
			);
			const branchCwd = typeof targetHeader.cwd === "string" && targetHeader.cwd.length > 0 ? targetHeader.cwd : "";
			const branch =
				(donor?.parsed.header?.branch as string | undefined) ||
				(branchCwd ? workspaceBranch(branchCwd) : undefined);
			if (branch) targetHeader.branch = branch;
		}
		// Ensure the session header in objects is the repaired/preserved one.
		if (objects.some(object => object.type === "session")) {
			objects = objects.map(object => (object.type === "session" ? targetHeader : object));
		} else {
			objects.unshift(targetHeader);
		}
		try {
			await writeAtomic(targetFile, serialize(objects));
		} catch (error) {
			result.failed++;
			logger.warn("Failed to repair corrupted session", { path: targetFile, error: String(error) });
			continue;
		}
		result.updated++;
		for (const repair of repairs) {
			try {
				await quarantineCorruptFile(repair.entry.file, sessionsRoot);
			} catch (error) {
				logger.warn("Failed to quarantine duplicate corrupted session", {
					path: repair.entry.file,
					error: String(error),
				});
			}
		}
	}
}

async function writeAtomic(target: string, text: string): Promise<void> {
	const dir = path.dirname(target);
	await fs.mkdir(dir, { recursive: true, mode: 0o700 });
	const temp = path.join(dir, `.${path.basename(target)}.${process.pid}.${Date.now()}.tmp`);
	try {
		await fs.writeFile(temp, text, { mode: 0o600 });
		try {
			await fs.rename(temp, target);
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			if (code !== "EEXIST" && code !== "EPERM") throw error;
			await fs.rm(target, { force: true });
			await fs.rename(temp, target);
		}
	} finally {
		await fs.rm(temp, { force: true }).catch(() => undefined);
	}
}

function serialize(objects: readonly JsonObject[]): string {
	return `${objects.map(object => JSON.stringify(object)).join("\n")}\n`;
}

/**
 * Import every non-empty backend replica that has no complete local session.
 * Idempotent; safe to run when the backend is stopped or after a crash.
 */
export async function recoverBackendReplicas(
	options: BackendReplicaRecoveryOptions = {},
): Promise<BackendReplicaRecoveryResult> {
	const replicaDir = options.replicaDir ?? path.join(getConfigRootDir(), "backend");
	const sessionsRoot = options.sessionsRoot ?? getSessionsDir();
	const storage = options.storage ?? new FileSessionStorage();
	const result: BackendReplicaRecoveryResult = { imported: 0, updated: 0, skipped: 0, failed: 0 };
	await repairCorruptedLocalSessions(sessionsRoot, result);

	let names: string[];
	try {
		names = (await fs.readdir(replicaDir)).filter(name => name.endsWith(".jsonl"));
	} catch {
		return result;
	}

	for (const name of names) {
		const match = REPLICA_NAME.exec(name);
		if (!match) {
			result.skipped++;
			continue;
		}
		const backendId = match[1]!.toLowerCase();
		const sourcePath = path.join(replicaDir, name);
		let source: ParsedFile;
		try {
			source = parseFile(await fs.readFile(sourcePath, "utf8"));
		} catch (error) {
			result.failed++;
			logger.warn("Failed to read backend session replica", { path: sourcePath, error: String(error) });
			continue;
		}
		const cwd = typeof source.header?.cwd === "string" ? source.header.cwd : undefined;
		if (!source.header || !cwd || source.messageCount === 0) {
			result.skipped++;
			continue;
		}

		const sourceMtimeMs = (await fs.stat(sourcePath)).mtimeMs;
		const localPath = await findLocalSession(sessionsRoot, backendId);
		let local: ParsedFile | undefined;
		if (localPath) {
			try {
				local = parseFile(await fs.readFile(localPath, "utf8"));
			} catch (error) {
				result.failed++;
				logger.warn("Failed to read local session before replica recovery", {
					path: localPath,
					error: String(error),
				});
				continue;
			}
			// Never replace a local transcript that has content the replica lacks,
			// or one with the same message count (the replica may hold a different
			// turn set); silently overwriting would drop local work.
			const localIsSubset = [...local.messageIds].every(id => source.messageIds.has(id));
			if (!localIsSubset || local.messageCount >= source.messageCount) {
				result.skipped++;
				continue;
			}
			const sourceKeys = new Set(source.objects.map(objectKey).filter((key): key is string => key !== undefined));
			const localHasExtra = local.objects.some(object => {
				const key = objectKey(object);
				return key !== undefined && !sourceKeys.has(key);
			});
			if (localHasExtra) {
				result.skipped++;
				continue;
			}
		}

		// A local canonical file keeps its identity, cwd and header verbatim;
		// recovery only adds the newer replica entries/title/branch. A fresh
		// import mints canonical v4 identity for the backend conversation instead
		// of leaking the replica's synthetic segment/conversation id.
		const header: JsonObject = local?.header
			? { ...local.header }
			: importedHeader(source.header, backendId, sourceMtimeMs);
		if (typeof header.branch !== "string" || header.branch.length === 0) {
			const branchCwd = typeof header.cwd === "string" && header.cwd.length > 0 ? header.cwd : cwd;
			const branch =
				(typeof source.header.branch === "string" && source.header.branch) || workspaceBranch(branchCwd);
			if (branch) header.branch = branch;
		}
		const objects = source.objects.map(object => (object.type === "session" ? header : object));
		if (!source.title && local?.title) objects.unshift({ type: "title", title: local.title });

		const target =
			localPath ??
			path.join(
				computeDefaultSessionDir(cwd, storage, sessionsRoot),
				`${fileStamp(source.header.timestamp as string | undefined, sourceMtimeMs)}_${backendId}.jsonl`,
			);
		try {
			await writeAtomic(target, serialize(objects));
			const mtime = epochMs(source.lastTimestamp) ?? epochMs(source.header.timestamp as string | undefined);
			if (mtime !== undefined) await fs.utimes(target, mtime / 1000, mtime / 1000);
			if (localPath) result.updated++;
			else result.imported++;
		} catch (error) {
			result.failed++;
			logger.warn("Failed to import backend session replica", { source: sourcePath, target, error: String(error) });
		}
	}
	return result;
}
