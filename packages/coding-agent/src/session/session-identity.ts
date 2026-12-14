/**
 * Canonical session identity (ADR-0142).
 *
 * One conversation owns one immutable `conversationId`. Each JSONL file is a
 * *segment* of it: compaction or a contested-file move writes a new sibling
 * with a new segment id, but keeps the conversation id. The legacy header
 * `id` stays the segment id for file compatibility; the conversation id is
 * the external identity (`SessionInfo.id`, resume/attach keys, registry keys).
 *
 * `identityHash` is a header-integrity hash over the immutable identity
 * inputs, never a hash of transcript content. Its exact preimage is
 *
 *   "zeta-session-v1\n" + conversationId + "\n" + createdAt + "\n" + rootOrigin
 *
 * where `rootOrigin` is the stable origin representation described by
 * {@link stableSessionRootOrigin}. The domain string versioning lets a future
 * identity scheme be distinguished without guessing.
 */
import { createHash } from "node:crypto";
import * as path from "node:path";
import { parseJsonlLenient } from "@linxiraos/pi-utils";
import { type SessionHeader, SESSION_IDENTITY_VERSION } from "./session-entries";
import { normalizeSessionOrigin, type SessionOrigin } from "./session-origin";
import type { SessionStorage } from "./session-storage";

export const SESSION_IDENTITY_HASH_PREFIX = "sha256:";
const SESSION_IDENTITY_DOMAIN = "zeta-session-v1";
/** Bounded read of a sibling segment header while walking `continuationOf`. */
const SEGMENT_HEADER_READ_BYTES = 64 * 1024;

/** The identity fields a transcript header carries, resolved for the segment being opened. */
export interface SessionIdentity {
	/** Immutable id of the conversation. */
	conversationId: string;
	/** Id of the segment (JSONL file) that was opened. */
	segmentId: string;
	/** Conversation creation time (ISO string), stable across segments. */
	createdAt: string;
	/** The header's integrity hash, when it has one. */
	identityHash?: string;
}

/** A v4 header whose recorded identity does not match its immutable inputs. */
export class SessionIdentityMismatchError extends Error {
	readonly filePath: string | undefined;

	constructor(message: string, filePath?: string) {
		super(message);
		this.name = "SessionIdentityMismatchError";
		this.filePath = filePath;
	}
}

/**
 * Stable, order-insensitive representation of a header origin, used only as a
 * hash input. Personal sessions (no origin) hash as the empty string; an IM
 * origin is the normalized fields in a fixed order. Unknown/malformed stamps
 * normalize to personal, so a corrupt origin can never validate a hash written
 * over a different one.
 */
export function stableSessionRootOrigin(origin: SessionOrigin | undefined | null): string {
	const normalized = normalizeSessionOrigin(origin);
	if (normalized === undefined) return "";
	const fields: Record<string, string> = { kind: normalized.kind };
	// Fixed order: the JSON string is a hash input, so key order must not depend
	// on how the object was built or persisted.
	for (const key of ["channel", "chatId", "botSessionId", "workspaceAlias", "agentId", "bindingId"] as const) {
		const value = normalized[key];
		if (value !== undefined) fields[key] = value;
	}
	return JSON.stringify(fields);
}

/** The identity hash for a conversation's immutable inputs. */
export function sessionIdentityHash(inputs: {
	conversationId: string;
	createdAt: string;
	origin?: SessionOrigin | undefined;
}): string {
	const digest = createHash("sha256");
	digest.update(
		`${SESSION_IDENTITY_DOMAIN}\n${inputs.conversationId}\n${inputs.createdAt}\n${stableSessionRootOrigin(inputs.origin)}`,
		"utf8",
	);
	return `${SESSION_IDENTITY_HASH_PREFIX}${digest.digest("hex")}`;
}

/** The conversation creation time recorded on a header, falling back to the segment timestamp. */
export function sessionHeaderCreatedAt(header: SessionHeader): string {
	return header.createdAt ?? header.timestamp;
}

/**
 * The segment id recorded on a header. The legacy `id` is authoritative for
 * file compatibility: `segmentId` is a redundant v4 copy, not an override.
 */
export function sessionHeaderSegmentId(header: SessionHeader): string {
	return header.id;
}

/**
 * Validate the integrity hash a v4 header records. A v4 header written before
 * the identity stamp (or by a tool that only sets the version) has no hash and
 * is accepted as legacy-derived; a header that *does* carry one must match.
 * Throws {@link SessionIdentityMismatchError} otherwise.
 */
export function assertSessionIdentity(header: SessionHeader, filePath?: string): void {
	if ((header.version ?? 0) < SESSION_IDENTITY_VERSION) return;
	if (header.identityHash === undefined) return;
	if (!header.conversationId || !header.createdAt) {
		throw new SessionIdentityMismatchError(
			`session identity is incomplete (conversationId/createdAt missing)${filePath ? `: ${filePath}` : ""}`,
			filePath,
		);
	}
	const expected = sessionIdentityHash({
		conversationId: header.conversationId,
		createdAt: header.createdAt,
		origin: header.origin,
	});
	if (header.identityHash !== expected) {
		throw new SessionIdentityMismatchError(
			`session identity hash does not match the header${filePath ? `: ${filePath}` : ""}`,
			filePath,
		);
	}
}

/** True when a header carries a verified v4 conversation identity (no disk walk needed). */
export function hasCanonicalIdentity(header: SessionHeader): header is SessionHeader & {
	conversationId: string;
	createdAt: string;
} {
	return (
		(header.version ?? 0) >= SESSION_IDENTITY_VERSION &&
		typeof header.conversationId === "string" &&
		header.conversationId.length > 0 &&
		header.identityHash !== undefined &&
		header.createdAt !== undefined
	);
}

/**
 * The identity of the conversation `filePath` belongs to.
 *
 * A verified v4 header is used as-is. Otherwise (legacy v3 and older, or a v4
 * header written before the identity stamp) walk `continuationOf` back to the
 * earliest segment still on disk and use its id and creation time. Old files
 * are never rewritten; their segment ids remain aliases that resolve forward.
 */
export async function resolveSessionIdentity(
	filePath: string,
	header: SessionHeader,
	storage: SessionStorage,
): Promise<SessionIdentity> {
	assertSessionIdentity(header, filePath);
	if (hasCanonicalIdentity(header)) {
		return {
			conversationId: header.conversationId,
			segmentId: sessionHeaderSegmentId(header),
			createdAt: header.createdAt,
			identityHash: header.identityHash,
		};
	}
	if (header.conversationId) {
		return {
			conversationId: header.conversationId,
			segmentId: sessionHeaderSegmentId(header),
			createdAt: sessionHeaderCreatedAt(header),
			identityHash: header.identityHash,
		};
	}

	const dir = path.dirname(filePath);
	let earliest = header;
	const visited = new Set<string>([header.id]);
	while (earliest.continuationOf) {
		const previousId = earliest.continuationOf;
		if (visited.has(previousId)) break;
		const previous = await readSegmentHeader(dir, previousId, storage);
		if (!previous) break;
		visited.add(previousId);
		earliest = previous;
	}
	return {
		conversationId: earliest.conversationId ?? earliest.id,
		segmentId: sessionHeaderSegmentId(header),
		createdAt: sessionHeaderCreatedAt(earliest),
	};
}

/** Read one sibling segment header by its session id, without loading the transcript. */
async function readSegmentHeader(
	dir: string,
	id: string,
	storage: SessionStorage,
): Promise<SessionHeader | undefined> {
	let named: string[];
	try {
		named = storage.listFilesSync(dir, `*_${id}.jsonl`);
	} catch {
		return undefined;
	}
	const match = named.find(file => file.endsWith(`_${id}.jsonl`));
	if (match) {
		const header = await readHeaderPrefix(match, storage);
		if (header?.id === id) return header;
	}
	// A session resumed by path keeps writing a name that is not generated
	// (`current.jsonl`); it can still be the parent of a continuation.
	let others: string[];
	try {
		others = storage.listFilesSync(dir, "*.jsonl").filter(file => !isGeneratedSessionName(file));
	} catch {
		return undefined;
	}
	for (const file of others) {
		if (path.resolve(file) === path.resolve(match ?? "")) continue;
		const header = await readHeaderPrefix(file, storage);
		if (header?.id === id) return header;
	}
	return undefined;
}

const GENERATED_SESSION_NAME = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z_.+\.jsonl$/;

function isGeneratedSessionName(file: string): boolean {
	return GENERATED_SESSION_NAME.test(path.basename(file));
}

/** Parse the leading session header from a file's bounded prefix. */
async function readHeaderPrefix(file: string, storage: SessionStorage): Promise<SessionHeader | undefined> {
	let content: string;
	try {
		[content] = await storage.readTextSlices(file, SEGMENT_HEADER_READ_BYTES, 0);
	} catch {
		return undefined;
	}
	for (const entry of parseJsonlLenient<{ type?: unknown }>(content)) {
		if (entry?.type === "session" && typeof (entry as SessionHeader).id === "string") {
			return entry as SessionHeader;
		}
	}
	return undefined;
}
