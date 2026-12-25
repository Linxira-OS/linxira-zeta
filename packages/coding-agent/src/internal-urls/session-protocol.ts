/**
 * Protocol handler for `session://` URLs: read-only access to past conversations
 * (sessions) stored on disk, rendered with the same concise transcript view as
 * `history://`.
 *
 * URL forms:
 * - `session://` — recent sessions for the caller's cwd (id, title, updated, segments).
 * - `session://<id>` — transcript of that session (accepts full id or unique prefix).
 *   A segment id reads that segment's JSONL; a conversation id reads every
 *   compaction segment in order, oldest first.
 *   Supports `?detail=brief|normal|full|user:full,call:brief`, `?budget=<chars>`,
 *   and `?turns=-5|1,3`.
 */
import * as fs from "node:fs/promises";
import { getSessionsDir } from "@linxiraos/pi-utils/dirs";
import sessionPromptDoc from "../prompts/internal-urls/session.md" with { type: "text" };
import {
	listAllSessionsForPicker,
	listSessionsForPicker,
	sessionDisplayName,
	type SessionInfo,
	type SessionSegment,
} from "../session/session-listing";
import {
	conversationProvenance,
	loadConversationMessagesReadOnly,
	withProvenanceAfterHeading,
} from "../session/conversation-loader";
import { loadSessionMessagesReadOnly } from "../session/session-loader";
import { sessionDirForCwd } from "../session/session-paths";
import { FileSessionStorage } from "../session/session-storage";
import {
	renderTranscriptMessages,
	TRANSCRIPT_KINDS,
	TRANSCRIPT_LEVELS,
	type TranscriptDetailRequest,
	type TranscriptDetails,
	type TranscriptViewOptions,
} from "../session/transcript-view";
import type {
	InternalResource,
	InternalUrl,
	ProtocolHandler,
	ResolveContext,
	SchemeSpec,
	UrlCompletion,
} from "./types";

const COMPLETE_DETAIL: TranscriptDetails = {
	user: "full",
	assistant: "full",
	thinking: "omit",
	call: "normal",
	result: "omit",
};
const MIN_BUDGET = 500;
const LIST_CAP = 30;

function parseDetail(text: string): TranscriptDetailRequest {
	const request: Partial<Record<(typeof TRANSCRIPT_KINDS)[number], (typeof TRANSCRIPT_LEVELS)[number]>> = {};
	let sawPair = false;
	let defaultLevel: (typeof TRANSCRIPT_LEVELS)[number] | undefined;
	for (const part of text.split(",")) {
		const all = TRANSCRIPT_LEVELS.find(level => level === part);
		if (all) {
			defaultLevel = all;
			continue;
		}
		const [name, value] = part.split(":");
		const kind = TRANSCRIPT_KINDS.find(candidate => candidate === name);
		const level = TRANSCRIPT_LEVELS.find(candidate => candidate === value);
		if (!kind || !level) {
			throw new Error(`Invalid session:// detail "${text}". Use brief|normal|full or kind:level pairs.`);
		}
		sawPair = true;
		request[kind] = level;
	}
	if (!sawPair && defaultLevel !== undefined) return defaultLevel;
	return defaultLevel === undefined || defaultLevel === "auto" ? request : { ...request, default: defaultLevel };
}

function parseBudget(text: string): number {
	const value = /^\d+$/.test(text) ? Number(text) : Number.NaN;
	if (!(value >= MIN_BUDGET)) {
		throw new Error(`Invalid session:// budget "${text}". Expected a whole number >= ${MIN_BUDGET}.`);
	}
	return value;
}

/** `3` (one turn), `3,5` (inclusive); negatives count back from the last turn. */
function parseTurns(text: string): number | [number, number] {
	const match = /^(-?\d+)(?:,(-?\d+))?$/.exec(text.trim());
	if (!match) {
		throw new Error(`Invalid session:// turns "${text}". Expected a turn or range like 3,5 or -3,-1.`);
	}
	return match[2] === undefined ? Number(match[1]) : [Number(match[1]), Number(match[2])];
}

function sessionViewOptions(url: InternalUrl, title: string): TranscriptViewOptions {
	const detail = url.searchParams.get("detail");
	const budget = url.searchParams.get("budget");
	const turns = url.searchParams.get("turns");
	return {
		budget: budget === null ? Number.POSITIVE_INFINITY : parseBudget(budget),
		detail: detail !== null ? parseDetail(detail) : budget !== null ? "auto" : COMPLETE_DETAIL,
		turns: turns !== null ? parseTurns(turns) : undefined,
		window: undefined,
		title,
	};
}

function formatAge(date: Date): string {
	const sec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
	if (sec < 60) return `${sec}s ago`;
	if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
	if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
	return `${Math.floor(sec / 86400)}d ago`;
}

/** A resolved `session://<id>` target: the collapsed row plus a segment when the query named one file. */
interface SessionMatch {
	session: SessionInfo;
	/**
	 * Set when the query named one segment file (exactly or by a unique prefix).
	 * Absent when it named the conversation, whose read stitches every segment.
	 */
	segment?: SessionSegment;
}

/**
 * Resolve an id or unique prefix against the picker's collapsed rows. A
 * conversation id (or a prefix wide enough to name several of its segments)
 * reads the whole conversation; a single segment id reads that segment file.
 */
function matchSession(sessions: readonly SessionInfo[], idQuery: string): SessionMatch | undefined {
	// A conversation id names the whole conversation even if it also prefixes a segment id.
	const conversation = sessions.find(session => session.id === idQuery || session.conversationId === idQuery);
	if (conversation) return { session: conversation };
	for (const session of sessions) {
		const segment = session.segments?.find(candidate => candidate.id === idQuery);
		if (segment) return { session, segment };
	}
	const lower = idQuery.toLowerCase();
	const matched = new Map<SessionInfo, Set<string>>();
	for (const session of sessions) {
		// Every id a query may name: the conversation, its newest segment, and the older segments.
		const keys = [
			...new Set(
				[
					session.id,
					session.conversationId,
					session.segmentId,
					...(session.aliases ?? []),
					...(session.segments ?? []).map(segment => segment.id),
				].filter((id): id is string => id !== undefined),
			),
		].filter(key => key.toLowerCase().startsWith(lower));
		if (keys.length > 0) matched.set(session, new Set(keys));
	}
	if (matched.size !== 1) return undefined;
	const entry = matched.entries().next().value as [SessionInfo, Set<string>] | undefined;
	if (!entry) return undefined;
	const [session, keys] = entry;
	const conversationPrefix = [session.id, session.conversationId].some(
		id => id !== undefined && id.toLowerCase().startsWith(lower),
	);
	if (!conversationPrefix) {
		const segments = [...keys]
			.map(key => session.segments?.find(segment => segment.id.toLowerCase() === key.toLowerCase()))
			.filter((segment): segment is SessionSegment => segment !== undefined);
		if (segments.length === 1) return { session, segment: segments[0] };
	}
	return { session };
}

/** Bare-list cell: the segment count, with every segment id when the conversation rotated. */
function segmentCell(info: SessionInfo): string {
	const segments = info.segments;
	if (!segments || segments.length <= 1) return "1";
	return `${segments.length} (${segments.map(segment => segment.id).join(" ")})`;
}

async function listProjectSessions(cwd: string): Promise<SessionInfo[]> {
	const storage = new FileSessionStorage();
	const dir = sessionDirForCwd(cwd);
	try {
		await fs.access(dir);
	} catch {
		return [];
	}
	const listing = await listSessionsForPicker(dir, storage, new Set());
	const scanned = await listing.complete;
	return scanned.length > 0 ? scanned : listing.sessions;
}

/** Read-only protocol handler for past conversation transcripts (`session://`). */
export class SessionProtocolHandler implements ProtocolHandler {
	readonly scheme = "session";
	readonly spec: SchemeSpec = {
		backing: "virtual",
		selectors: "lines",
		immutable: false,
	};

	promptDoc(): string {
		return sessionPromptDoc.trim();
	}

	async resolve(url: InternalUrl, context?: ResolveContext): Promise<InternalResource> {
		const cwd = context?.cwd ?? process.cwd();
		const targetId = decodeURIComponent(url.rawHost || url.hostname).trim();
		const local = await listProjectSessions(cwd);

		if (!targetId) {
			const lines = ["# Recent Sessions", ""];
			if (local.length === 0) {
				lines.push("No past sessions found for this project.");
			} else {
				lines.push("| id | title | updated | segments |", "|---|---|---|---|");
				for (const info of local.slice(0, LIST_CAP)) {
					const title = sessionDisplayName(info).replaceAll("|", "\\|");
					lines.push(`| ${info.id} | ${title} | ${formatAge(info.modified)} | ${segmentCell(info)} |`);
				}
				lines.push(
					"",
					"Read a session transcript with `read session://<id>`: a segment id reads that segment file, a conversation id reads every segment in order.",
				);
			}
			const content = `${lines.join("\n")}\n`;
			return {
				url: url.href,
				content,
				contentType: "text/markdown",
				size: Buffer.byteLength(content, "utf-8"),
			};
		}

		let match = matchSession(local, targetId);
		if (!match) {
			const allListing = await listAllSessionsForPicker(new FileSessionStorage(), new Set(), getSessionsDir());
			match = matchSession(allListing.sessions, targetId) ?? matchSession(await allListing.complete, targetId);
		}
		if (!match) {
			throw new Error(`Session not found: ${targetId}. List recent project sessions with session://`);
		}

		const found = match.session;
		const title = sessionDisplayName(found);
		const segments = found.segments ?? [];
		if (match.segment) {
			// An explicit segment id reads that segment file, even when a newer
			// segment of the same conversation retains only its tail.
			const segment = match.segment;
			const index = Math.max(
				0,
				segments.findIndex(candidate => candidate.id === segment.id),
			);
			const view = renderTranscriptMessages(
				await loadSessionMessagesReadOnly(segment.path),
				sessionViewOptions(
					url,
					`# ${title} (${found.id}) · segment ${index + 1}/${segments.length} · ${segment.id}`,
				),
			).text;
			const content = withProvenanceAfterHeading(
				view,
				conversationProvenance(
					{ session: found.id, segments },
					{ mode: "segment", index },
					`session://${found.id}`,
				),
			);
			return {
				url: url.href,
				content,
				contentType: "text/markdown",
				size: Buffer.byteLength(content, "utf-8"),
				sourcePath: segment.path,
				notes: [
					`Session: ${found.id} (${formatAge(found.modified)})`,
					`Read: ${segment.id} (segment ${index + 1}/${segments.length})`,
				],
			};
		}

		// A conversation id reads every segment in order; the newest file alone
		// holds only its retained tail after compaction.
		const transcript = await loadConversationMessagesReadOnly(found.path);
		const multiSegment = transcript.segments.length > 1;
		const view = renderTranscriptMessages(
			transcript.messages,
			sessionViewOptions(
				url,
				`# ${title} (${found.id})${multiSegment ? ` · ${transcript.segments.length} segments` : ""}`,
			),
		).text;
		const content = withProvenanceAfterHeading(
			view,
			conversationProvenance(
				transcript,
				{ mode: "stitched" },
				multiSegment ? `session://${transcript.session}` : undefined,
			),
		);
		return {
			url: url.href,
			content,
			contentType: "text/markdown",
			size: Buffer.byteLength(content, "utf-8"),
			sourcePath: found.path,
			notes: [
				`Session: ${found.id} (${formatAge(found.modified)})`,
				multiSegment ? `Read: whole conversation, ${transcript.segments.length} segments` : "Read: single segment",
			],
		};
	}

	async complete(_query: string, context?: ResolveContext): Promise<UrlCompletion[]> {
		const cwd = context?.cwd ?? process.cwd();
		const sessions = await listProjectSessions(cwd);
		return sessions.slice(0, LIST_CAP).map(info => ({
			value: info.id,
			label: sessionDisplayName(info),
			description: formatAge(info.modified),
		}));
	}
}
