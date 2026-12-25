/**
 * Read-only whole-conversation transcript across compaction segments
 * (ADR-0095): a conversation that rotated into `continuationOf` siblings holds
 * only its retained tail in the newest file, so reading that file alone loses
 * every earlier turn. This stitches every segment instead: entries are merged
 * oldest to newest with the newest copy of a copied entry winning, and the
 * newest segment's leaf selects the active branch.
 *
 * The segment chain is the same walk `archive.replay` uses
 * ({@link findConversationSegments}); the message builder is the one the
 * single-file read-only loader uses. No new session parser lives here.
 */
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import * as path from "node:path";
import { findConversationSegments, readSegmentHeader } from "../archive/replay";
import { resolveSessionLeafId, type SessionEntry, type SessionHeader } from "./session-entries";
import { loadSessionMessagesReadOnly, loadTranscriptEntries, transcriptMessagesFromEntries } from "./session-loader";

/** One file of a conversation that rotated into sibling segments. */
export interface ConversationSegment {
	/** Segment id (`header.id`); what `session://<segmentId>` accepts. */
	id: string;
	/** Absolute path of the segment's JSONL file. */
	path: string;
	/** Header creation time, when the segment records one. */
	createdAt?: string;
}

/** A conversation's segment chain, before or after its transcript is read. */
export interface ConversationDescription {
	/** Canonical conversation id, or the earliest segment's id for a legacy chain. */
	session: string;
	/** Segment files in continuation order, oldest → newest. */
	segments: ConversationSegment[];
}

/** A conversation's stitched display transcript. */
export interface ConversationTranscript extends ConversationDescription {
	messages: AgentMessage[];
}

/**
 * Whether `header` can have an earlier segment to stitch. A root segment with
 * no recorded conversation id has no parent, and a later sibling continued
 * from it is not on its parent chain: a read of this file is a read of its own
 * branch. Only a recorded continuation (or a v4 sibling whose conversation id
 * differs from its own) needs the directory walk.
 */
function canHavePriorSegments(header: SessionHeader): boolean {
	return (
		header.continuationOf !== undefined ||
		(header.conversationId !== undefined && header.conversationId !== header.id)
	);
}

/** Segment ref of one file and its already-read header. */
function segmentRef(file: string, header: SessionHeader | undefined): ConversationSegment {
	const createdAt = header?.createdAt ?? header?.timestamp;
	return {
		id: header?.id ?? path.basename(file, ".jsonl"),
		path: file,
		...(typeof createdAt === "string" ? { createdAt } : {}),
	};
}

/** The segment chain of `filePath`'s conversation without reading transcripts; undefined for a non-session file. */
export async function describeConversation(filePath: string): Promise<ConversationDescription | undefined> {
	const start = path.resolve(filePath);
	const header = await readSegmentHeader(start);
	if (!header) return undefined;
	// A single-file conversation answers from its own header; the directory
	// walk is only needed when the file records an earlier segment.
	if (!canHavePriorSegments(header)) {
		return { session: header.conversationId ?? header.id, segments: [segmentRef(start, header)] };
	}
	let chain;
	try {
		chain = await findConversationSegments(start);
	} catch {
		return undefined;
	}
	return {
		session: chain.session,
		segments: chain.files.map(file => segmentRef(file, chain.headers.get(file))),
	};
}

/**
 * Display transcript of the whole conversation `filePath` belongs to. A single
 * file reads through {@link loadSessionMessagesReadOnly} unchanged; a rotated
 * conversation merges every segment's entries and follows the newest
 * segment's leaf. A file without a readable session header still reads as one
 * file, as it did before.
 */
export async function loadConversationMessagesReadOnly(filePath: string): Promise<ConversationTranscript> {
	const start = path.resolve(filePath);
	const header = await readSegmentHeader(start);
	// Only a file that records an earlier segment needs the directory walk;
	// everything else reads its own branch, as before.
	if (!header || !canHavePriorSegments(header)) {
		return {
			session: header?.conversationId ?? header?.id ?? path.basename(start, ".jsonl"),
			segments: [segmentRef(start, header)],
			messages: await loadSessionMessagesReadOnly(start),
		};
	}
	let chain;
	try {
		chain = await findConversationSegments(start);
	} catch {
		return {
			session: header.conversationId ?? header.id,
			segments: [segmentRef(start, header)],
			messages: await loadSessionMessagesReadOnly(start),
		};
	}
	const segments = chain.files.map(file => segmentRef(file, chain.headers.get(file)));
	if (segments.length === 1) {
		return { session: chain.session, segments, messages: await loadSessionMessagesReadOnly(start) };
	}
	const merged = new Map<string, SessionEntry>();
	let leafId: string | null = null;
	for (const segment of segments) {
		let entries: SessionEntry[];
		try {
			entries = await loadTranscriptEntries(segment.path);
		} catch (error) {
			// A segment removed between the header scan and the read keeps the rest readable.
			if (segment.path === start) throw error;
			continue;
		}
		for (const entry of entries) merged.set(entry.id, entry);
		if (entries.length > 0) leafId = resolveSessionLeafId(entries);
	}
	return {
		session: chain.session,
		segments,
		messages: await transcriptMessagesFromEntries([...merged.values()], leafId),
	};
}

/**
 * The live branch extended with the conversation's earlier on-disk segments:
 * the branch keeps its own leaf (unflushed turns stay visible), while a parent
 * missing from it resolves through the persisted segments. Returns the branch
 * unchanged when the conversation is a single file or has no readable header.
 */
export async function extendBranchWithPriorSegments(
	branch: readonly SessionEntry[],
	sessionFile: string | undefined,
): Promise<{ entries: SessionEntry[]; conversation?: ConversationDescription }> {
	if (!sessionFile || branch.length === 0) return { entries: [...branch] };
	const conversation = await describeConversation(sessionFile);
	if (!conversation || conversation.segments.length <= 1) return { entries: [...branch] };
	const start = path.resolve(sessionFile);
	const merged = new Map<string, SessionEntry>();
	for (const segment of conversation.segments) {
		let entries: SessionEntry[];
		try {
			entries = await loadTranscriptEntries(segment.path);
		} catch (error) {
			if (segment.path === start) throw error;
			continue;
		}
		for (const entry of entries) merged.set(entry.id, entry);
	}
	for (const entry of branch) merged.set(entry.id, entry);
	const entries: SessionEntry[] = [];
	const seen = new Set<string>();
	let current: SessionEntry | undefined = branch.at(-1);
	while (current && !seen.has(current.id)) {
		seen.add(current.id);
		entries.push(current);
		current = current.parentId ? merged.get(current.parentId) : undefined;
	}
	return { entries: entries.reverse(), conversation };
}

/**
 * Insert a provenance block after a transcript's heading line (the first
 * line), so the segment scope reads before the detail caption and turns.
 */
export function withProvenanceAfterHeading(text: string, provenance: string): string {
	if (!provenance) return text;
	const newline = text.indexOf("\n");
	if (newline < 0) return `${text}\n\n${provenance}\n`;
	return `${text.slice(0, newline)}\n\n${provenance}\n\n${text.slice(newline + 1)}`;
}

/**
 * Markdown provenance block for a conversation read: which segment files the
 * read covers, so a segment-limited transcript is never mistaken for the whole
 * conversation. Empty for a single-file conversation.
 *
 * `coverage` is `stitched` (every segment, in order), `{ segment }` (one file
 * by index), or `{ live }` (the caller's in-memory branch, which holds the
 * turns retained in that segment). `wholeConversationUrl` names the read that
 * returns all of it.
 */
export function conversationProvenance(
	conversation: ConversationDescription,
	coverage: { mode: "stitched" } | { mode: "segment"; index: number } | { mode: "live"; path: string },
	wholeConversationUrl?: string,
): string {
	const { session, segments } = conversation;
	if (segments.length <= 1) return "";
	const opposite = wholeConversationUrl ? ` Read the whole conversation with \`${wholeConversationUrl}\`.` : "";
	const lines = [
		`Conversation ${session} spans ${segments.length} segments (oldest → newest):`,
		...segments.map(
			(segment, index) =>
				`${index + 1}. ${segment.id}${segment.createdAt ? ` · ${segment.createdAt.slice(0, 10)}` : ""}`,
		),
		"",
	];
	switch (coverage.mode) {
		case "stitched":
			lines.push("This read stitches every segment in order.");
			break;
		case "live": {
			const index = segments.findIndex(segment => segment.path === coverage.path);
			const segment = segments[index];
			lines.push(
				index < 0
					? `This is the live context; it holds only the turns retained in the current segment.${opposite}`
					: `This is the live context of segment ${index + 1} of ${segments.length} (${segment!.id}); it holds only the turns retained in that segment.${opposite}`,
			);
			break;
		}
		default: {
			const segment = segments[coverage.index];
			lines.push(
				`This read covers segment ${coverage.index + 1} of ${segments.length} (${segment?.id ?? session}).${opposite}`,
			);
		}
	}
	return lines.join("\n");
}
