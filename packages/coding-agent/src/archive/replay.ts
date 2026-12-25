/**
 * The `archive.replay` view: a strictly read-only, dry-run reconstruction of
 * the files and non-file-mutating commands of a conversation's active branch,
 * from its session JSONL segments.
 *
 * Nothing here executes a tool or writes a file: bash, ssh_exec, and eval
 * calls are reported as dry-run commands only, and file state is rebuilt
 * solely from recorded write/edit/ast_edit results on the active leaf's
 * parent chain. Thinking and reply text blocks are never read into records.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { formatCount, isRecord } from "@linxiraos/pi-utils";
import { LRUCache } from "@linxiraos/pi-utils/lru";
import { extractUriScheme } from "../internal-urls/parse";
import { resolveSessionLeafId, type SessionEntry, type SessionHeader } from "../session/session-entries";
import { loadEntriesFromFile, parseSessionContent } from "../session/session-loader";
import { findSessionFiles, listSessionFiles } from "../session/session-listing";
import { inWindow, type TimeWindow } from "../session/time-window";
import { mapWithConcurrencyLimitAllSettled } from "../task/parallel";
import { unwrapHashlineHeaderPath } from "../tools/hashline-header-path";
import { resolveToCwd } from "../tools/path-utils";
import { ToolError } from "../tools/tool-errors";
import { previewLine, shortenPath } from "../utils/render-utils";
import type { ArchiveView } from "./archive";

/** One file mutation recorded on the active branch. */
export interface ArchiveReplayOperation {
	/** Entry timestamp of the assistant message that made the call, or null when undated. */
	at: string | null;
	/** Session entry id of the assistant message holding the call. */
	entry: string | null;
	callId: string;
	tool: string;
	status: "applied" | "partial" | "failed" | "unknown" | "pending";
	/** Why the operation was not reconstructed exactly, or null. */
	note: string | null;
}

/** The final reconstructed state of one file touched on the active branch. */
export interface ArchiveReplayFile {
	/** Absolute normalized filesystem path. */
	path: string;
	status: "complete" | "partial" | "deleted" | "unknown";
	/** Final content, or null when deleted or unknown. */
	content: string | null;
	/** UTF-8 byte length of {@link content}, or null. */
	bytes: number | null;
	/** Operations inside the requested window (or all operations when no window was given). */
	operations: ArchiveReplayOperation[];
}

/** A shell, SSH, or eval call reported without ever executing it. */
export interface ArchiveReplayCommand {
	tool: string;
	command: string;
	/** SSH host name; null for local commands. */
	host: string | null;
	at: string | null;
	entry: string | null;
	callId: string;
	status: "dry-run";
	isError: boolean | null;
}

/** Records of a session replay: the active conversation and its dry-run effects. */
export interface ArchiveReplay {
	/** Canonical conversation id. */
	session: string;
	/** Segment files in continuation order, oldest to newest. */
	segments: string[];
	files: ArchiveReplayFile[];
	commands: ArchiveReplayCommand[];
}

/** What {@link archiveReplay} reads. */
export interface ArchiveReplayOptions {
	/** Keeps files with an operation in it and commands in it; file content still reflects the full active branch. */
	window?: TimeWindow;
	/** Working directory for relative `.jsonl` paths and session headers without a cwd. */
	cwd?: string;
	signal?: AbortSignal;
}

type RawRecord = Record<string, unknown> & { type: string; id: string };

interface ReplaySegment {
	file: string;
	header: SessionHeader;
	records: RawRecord[];
	cwd: string;
	activityMs: number;
	mtimeMs: number;
}

interface MergedRecord {
	record: RawRecord;
	segment: ReplaySegment;
}

interface CallRecord {
	callId: string;
	tool: string;
	args: Record<string, unknown>;
	entryId: string | null;
	at: string | null;
	ms: number | null;
	cwd: string;
}

interface ResultRecord {
	entryId: string | null;
	at: string | null;
	ms: number | null;
	isError: boolean | null;
	details: unknown;
}

interface MutableFile {
	path: string;
	status: ArchiveReplayFile["status"];
	content: string | null;
	operations: { record: ArchiveReplayOperation; ms: number | null }[];
}

interface ReplayContext {
	headers: Map<string, SessionHeader | undefined>;
	directories: Map<string, Map<string, SessionHeader>>;
	signal?: AbortSignal;
}

interface EntryTime {
	at: string | null;
	ms: number | null;
}

interface EditInstruction {
	sourcePath: string | null;
	destPath: string | null;
	op: string | null;
	newText: string | undefined;
	isError: boolean;
	snapshotsPruned: boolean;
}

/** Small prefix read; nearly every header fits well inside this. */
const HEADER_PREFIX_BYTES = 16 * 1024;
/** Larger fallback for an unusually large header (title slot plus metadata). */
const HEADER_FALLBACK_BYTES = 1024 * 1024;
/** Concurrent header reads while scanning one session directory. */
const HEADER_CONCURRENCY = 32;
/** Tools whose calls are reported as dry-run commands, never replayed. */
const COMMAND_TOOLS = new Set(["bash", "ssh_exec", "eval"]);
/** Shell-like aliases trivially reported as commands when their arguments carry `command`. */
const SHELL_LIKE_TOOLS = new Set(["sh", "shell", "exec", "terminal"]);
/** Built-in tools that never edit a filesystem path. */
const NON_MUTATING_TOOLS = new Set([
	"read",
	"glob",
	"grep",
	"find",
	"ast_grep",
	"lsp",
	"debug",
	"task",
	"wait",
	"todo",
	"ask",
	"mode",
	"time",
	"calendar",
	"board",
	"tracking_update",
	"context_notes",
	"new_context",
	"security_scan",
	"checkpoint",
	"rewind",
	"web_search",
	"fetch",
	"github",
	"gitlab",
	"tea",
	"memory_edit",
	"retain",
	"recall",
	"reflect",
	"learn",
	"manage_skill",
	"manage_agent",
	"persona_manage",
	"plugin_manager",
	"plugin_inspect",
	"mcp_manage",
	"local_room_read",
	"local_room_post",
	"local_room_reply",
	"local_room_forward",
	"im_control",
	"present",
]);
/** Tool names that read rather than mutate, used to avoid false partial files for unknown readers. */
const READ_ONLY_TOOL_NAME =
	/^(read|list|find|search|grep|glob|view|show|get|query|inspect|stat|ls|cat|head|tail|diff|check|describe|lookup|browse|fetch|web)\b/i;

function isReplayRecord(value: unknown): value is RawRecord {
	return (
		isRecord(value) &&
		typeof value.type === "string" &&
		value.type !== "session" &&
		value.type !== "title" &&
		typeof value.id === "string"
	);
}

function isSessionHeader(value: unknown): value is SessionHeader {
	return isRecord(value) && value.type === "session" && typeof value.id === "string";
}

/** Entry time from `timestamp`, preserving its recorded string when it parses. */
function entryTime(record: Record<string, unknown>): EntryTime {
	const raw = record.timestamp;
	if (typeof raw === "string" && raw.length > 0) {
		const ms = Date.parse(raw);
		if (Number.isFinite(ms)) return { at: raw, ms };
		return { at: null, ms: null };
	}
	if (typeof raw === "number" && Number.isFinite(raw)) {
		return { at: new Date(raw).toISOString(), ms: raw };
	}
	return { at: null, ms: null };
}

function maxActivity(records: readonly RawRecord[]): number {
	let max = 0;
	for (const record of records) {
		const { ms } = entryTime(record);
		if (ms !== null && ms > max) max = ms;
	}
	return max;
}

function headerFromText(content: string): SessionHeader | undefined {
	const parsed = parseSessionContent(content);
	return parsed.entries.find(isSessionHeader);
}

/** Read one session file's header from a bounded prefix; undefined when it is not a session file. */
export async function readSegmentHeader(file: string): Promise<SessionHeader | undefined> {
	let handle: fs.promises.FileHandle | undefined;
	try {
		handle = await fs.promises.open(file, "r");
		const stat = await handle.stat();
		if (!stat.isFile()) return undefined;
		// Headers are tiny; read 16 KB first and only fall back for an unusually large one.
		for (const limit of [HEADER_PREFIX_BYTES, HEADER_FALLBACK_BYTES]) {
			const size = Math.min(stat.size, limit);
			if (size === 0) return undefined;
			const buffer = Buffer.alloc(size);
			let offset = 0;
			while (offset < size) {
				const { bytesRead } = await handle.read(buffer, offset, size - offset, offset);
				if (bytesRead <= 0) break;
				offset += bytesRead;
			}
			const header = headerFromText(buffer.subarray(0, offset).toString("utf8"));
			if (header) return header;
			if (offset < limit || limit === HEADER_FALLBACK_BYTES) break;
		}
		return undefined;
	} catch {
		return undefined;
	} finally {
		await handle?.close().catch(() => {});
	}
}

async function headerOf(ctx: ReplayContext, file: string): Promise<SessionHeader | undefined> {
	const resolved = path.resolve(file);
	if (ctx.headers.has(resolved)) return ctx.headers.get(resolved);
	const header = await readSegmentHeader(resolved);
	ctx.headers.set(resolved, header);
	return header;
}

/**
 * Directory header scans shared across calls, keyed by resolved directory and
 * validated by its mtime: a segment file added or removed changes it, while an
 * append (which never changes a header) does not. One grep re-resolves the
 * same history URL several times, so an uncached scan per resolution is a real
 * cost; a single scan per directory change is enough.
 */
const directoryHeaders = new LRUCache<string, { mtimeMs: number; headers: Map<string, SessionHeader> }>({
	max: 8,
	// mtime is the real validity token; the TTL only bounds a filesystem that
	// fails to update a directory's mtime when a segment file appears.
	ttl: 5000,
});

async function headersInDirectory(ctx: ReplayContext, dir: string): Promise<Map<string, SessionHeader>> {
	const resolvedDir = path.resolve(dir);
	const cached = ctx.directories.get(resolvedDir);
	if (cached) return cached;
	let mtimeMs: number | undefined;
	try {
		mtimeMs = (await fs.promises.stat(resolvedDir)).mtimeMs;
	} catch {
		mtimeMs = undefined;
	}
	if (mtimeMs !== undefined) {
		const shared = directoryHeaders.get(resolvedDir);
		if (shared?.mtimeMs === mtimeMs) {
			ctx.directories.set(resolvedDir, shared.headers);
			return shared.headers;
		}
	}
	const headers = new Map<string, SessionHeader>();
	let names: string[];
	try {
		names = (await fs.promises.readdir(resolvedDir)).filter(name => name.endsWith(".jsonl"));
	} catch {
		names = [];
	}
	const files = names.map(name => path.resolve(resolvedDir, name)).filter(file => !ctx.headers.has(file));
	const known = names.map(name => path.resolve(resolvedDir, name)).filter(file => ctx.headers.has(file));
	const { results } = await mapWithConcurrencyLimitAllSettled(
		files,
		HEADER_CONCURRENCY,
		async file => {
			const header = await readSegmentHeader(file);
			ctx.headers.set(file, header);
			return header;
		},
		ctx.signal,
	);
	for (const file of known) {
		const header = ctx.headers.get(file);
		if (header) headers.set(file, header);
	}
	for (const [index, result] of results.entries()) {
		if (result?.status === "fulfilled" && result.value) headers.set(files[index]!, result.value);
	}
	ctx.directories.set(resolvedDir, headers);
	if (mtimeMs !== undefined) directoryHeaders.set(resolvedDir, { mtimeMs, headers });
	return headers;
}

/** Canonical conversation id for a segment, walking legacy `continuationOf` links to the earliest file. */
async function conversationKeyOf(ctx: ReplayContext, file: string, header: SessionHeader): Promise<string> {
	if (typeof header.conversationId === "string" && header.conversationId.length > 0) {
		return header.conversationId;
	}
	let currentFile = path.resolve(file);
	let currentHeader = header;
	const visited = new Set<string>([currentFile]);
	while (currentHeader.continuationOf) {
		const directory = await headersInDirectory(ctx, path.dirname(currentFile));
		let parentFile: string | undefined;
		for (const [candidate, candidateHeader] of directory) {
			if (candidateHeader.id === currentHeader.continuationOf) {
				parentFile = candidate;
				break;
			}
		}
		if (!parentFile || visited.has(parentFile)) break;
		visited.add(parentFile);
		const parentHeader = (await headerOf(ctx, parentFile)) ?? directory.get(parentFile);
		if (!parentHeader) break;
		currentFile = parentFile;
		currentHeader = parentHeader;
		if (typeof currentHeader.conversationId === "string" && currentHeader.conversationId.length > 0) {
			return currentHeader.conversationId;
		}
	}
	return currentHeader.id;
}

/**
 * Resolve a canonical conversation id prefix, segment id prefix, or `.jsonl`
 * path to one start file, using the archive's session resolution conventions.
 */
async function resolveStartFile(ctx: ReplayContext, idOrFile: string, cwd: string): Promise<string> {
	if (idOrFile.endsWith(".jsonl") || path.isAbsolute(idOrFile)) {
		return path.resolve(resolveToCwd(idOrFile, cwd));
	}
	let files = (await findSessionFiles(idOrFile)).map(file => path.resolve(file));
	if (files.length === 0 && /^[\w-]+$/.test(idOrFile)) {
		// A v4 conversation id may not equal any segment id in the filenames; look in headers before giving up.
		const stated = await listSessionFiles();
		const { results } = await mapWithConcurrencyLimitAllSettled(
			stated,
			HEADER_CONCURRENCY,
			async ({ file }) => {
				const resolved = path.resolve(file);
				const header = await headerOf(ctx, resolved);
				if (!header) return undefined;
				const conversationId =
					typeof header.conversationId === "string" && header.conversationId.length > 0
						? header.conversationId
						: undefined;
				return conversationId?.startsWith(idOrFile) || header.id.startsWith(idOrFile) ? resolved : undefined;
			},
			ctx.signal,
		);
		files = results
			.map(result => (result?.status === "fulfilled" ? result.value : undefined))
			.filter((file): file is string => file !== undefined);
	}
	if (files.length === 0) throw new ToolError(`No session id starts with "${idOrFile}".`);
	if (files.length === 1) return files[0]!;
	const groups = new Map<string, string[]>();
	for (const file of files) {
		const header = await headerOf(ctx, file);
		const key = header ? await conversationKeyOf(ctx, file, header) : `file:${file}`;
		const group = groups.get(key);
		if (group) group.push(file);
		else groups.set(key, [file]);
	}
	if (groups.size > 1) {
		const ids = files.slice(0, 5).map(file => {
			const name = path.basename(file, ".jsonl");
			return name.slice(name.lastIndexOf("_") + 1);
		});
		throw new ToolError(`"${idOrFile}" matches ${groups.size} sessions (${ids.join(", ")}); use a longer prefix.`);
	}
	return groups.values().next().value![0]!;
}

/** Segment files of a conversation and their parsed headers, ordered oldest to newest. */
export interface ConversationSegments {
	/** Canonical conversation id, or the earliest segment's id for a legacy chain. */
	session: string;
	/** Segment files in continuation order, oldest → newest. */
	files: string[];
	/** Parsed header per file, from bounded prefix reads; the start file's header included. */
	headers: ReadonlyMap<string, SessionHeader>;
}

/**
 * Every continuation segment of `startFile`'s conversation, ordered oldest to
 * newest by `continuationOf` depth. This is the one chain walk for both the
 * `archive.replay` view and the read-only whole-conversation transcript: v4
 * siblings sharing a `conversationId` join even without a link, and a link is
 * followed only to a file present in the directory.
 */
export async function findConversationSegments(
	startFile: string,
	options: { signal?: AbortSignal } = {},
): Promise<ConversationSegments> {
	const ctx: ReplayContext = { headers: new Map(), directories: new Map(), signal: options.signal };
	const start = path.resolve(startFile);
	const startHeader = await headerOf(ctx, start);
	if (!startHeader) throw new ToolError(`Not a readable session file: ${shortenPath(start)}`);
	const directory = await headersInDirectory(ctx, path.dirname(start));
	const headers = new Map(directory);
	headers.set(start, startHeader);
	const bySegmentId = new Map<string, string>();
	for (const [file, header] of headers) {
		if (!bySegmentId.has(header.id) || file === start) bySegmentId.set(header.id, file);
	}
	const children = new Map<string, string[]>();
	for (const [file, header] of headers) {
		if (typeof header.continuationOf !== "string") continue;
		const siblings = children.get(header.continuationOf);
		if (siblings) siblings.push(file);
		else children.set(header.continuationOf, [file]);
	}
	const included = new Set<string>([start]);
	// Follow links backwards to the earliest segment, then forwards through every continuation.
	let cursor = start;
	const walked = new Set<string>();
	while (!walked.has(cursor)) {
		walked.add(cursor);
		const header = headers.get(cursor);
		if (!header?.continuationOf) break;
		const parent = bySegmentId.get(header.continuationOf);
		if (!parent || included.has(parent)) break;
		included.add(parent);
		cursor = parent;
	}
	const pending = [...included];
	while (pending.length > 0) {
		const file = pending.pop()!;
		const header = headers.get(file);
		if (!header) continue;
		for (const child of children.get(header.id) ?? []) {
			if (included.has(child)) continue;
			included.add(child);
			pending.push(child);
		}
	}
	// v4 headers share an immutable conversation id; include siblings that carry it even without a link.
	const conversationIds = new Set<string>();
	for (const file of included) {
		const header = headers.get(file);
		if (header && typeof header.conversationId === "string" && header.conversationId.length > 0) {
			conversationIds.add(header.conversationId);
		}
	}
	if (conversationIds.size > 0) {
		for (const [file, header] of headers) {
			if (header.conversationId && conversationIds.has(header.conversationId)) included.add(file);
		}
	}
	// Generated file names start with their creation time, so a path tiebreak
	// keeps same-depth siblings chronological.
	const depthOf = (file: string): number => {
		let depth = 0;
		let current = file;
		const seen = new Set<string>();
		while (!seen.has(current)) {
			seen.add(current);
			const header = headers.get(current);
			const parent = header?.continuationOf ? bySegmentId.get(header.continuationOf) : undefined;
			if (!parent) break;
			depth++;
			current = parent;
		}
		return depth;
	};
	const files = [...included].toSorted((a, b) => depthOf(a) - depthOf(b) || a.localeCompare(b));
	const conversationId = files
		.map(file => headers.get(file))
		.find(header => typeof header?.conversationId === "string" && header.conversationId.length > 0)?.conversationId;
	return { session: conversationId ?? headers.get(files[0]!)!.id, files, headers };
}

/** All continuation segments of the start file's conversation, ordered oldest to newest. */
async function loadSegments(
	ctx: ReplayContext,
	startFile: string,
	sessionCwd: string,
): Promise<{ session: string; segments: ReplaySegment[] }> {
	const start = path.resolve(startFile);
	const chain = await findConversationSegments(start, { signal: ctx.signal });
	const loaded: ReplaySegment[] = [];
	for (const file of chain.files) {
		const header = chain.headers.get(file);
		if (!header) continue;
		let entries: unknown[];
		try {
			entries = await loadEntriesFromFile(file);
		} catch (error) {
			if (file === start) throw error;
			continue;
		}
		const loadedHeader = entries.find(isSessionHeader) ?? header;
		const records = entries.filter(isReplayRecord);
		let mtimeMs = 0;
		try {
			mtimeMs = (await fs.promises.stat(file)).mtimeMs;
		} catch {
			// A file removed between the scan and load keeps its recorded time.
		}
		loaded.push({
			file,
			header: loadedHeader,
			records,
			cwd: typeof loadedHeader.cwd === "string" && loadedHeader.cwd.length > 0 ? loadedHeader.cwd : sessionCwd,
			activityMs: maxActivity(records) || Date.parse(loadedHeader.timestamp ?? "") || 0,
			mtimeMs,
		});
	}
	if (!loaded.some(segment => segment.file === start)) {
		throw new ToolError(`Not a readable session file: ${shortenPath(start)}`);
	}
	const loadedById = new Map<string, string>();
	for (const segment of loaded) {
		if (!loadedById.has(segment.header.id) || segment.file === start) loadedById.set(segment.header.id, segment.file);
	}
	const byFile = new Map(loaded.map(segment => [segment.file, segment] as const));
	const depthCache = new Map<string, number>();
	const depthOf = (segment: ReplaySegment, seen = new Set<string>()): number => {
		const cached = depthCache.get(segment.file);
		if (cached !== undefined) return cached;
		const parentId = segment.header.continuationOf;
		const parentFile = parentId ? loadedById.get(parentId) : undefined;
		const parent = parentFile ? byFile.get(parentFile) : undefined;
		let depth = 0;
		if (parent && !seen.has(segment.file)) {
			seen.add(segment.file);
			depth = 1 + depthOf(parent, seen);
		}
		depthCache.set(segment.file, depth);
		return depth;
	};
	loaded.sort(
		(a, b) =>
			depthOf(a) - depthOf(b) ||
			a.activityMs - b.activityMs ||
			a.mtimeMs - b.mtimeMs ||
			a.file.localeCompare(b.file),
	);
	return {
		session: chain.session,
		segments: loaded,
	};
}

/** Active branch entries from root to leaf, deduped by id with the newest segment copy winning. */
function activeBranch(segments: readonly ReplaySegment[]): MergedRecord[] {
	const merged = new Map<string, MergedRecord>();
	// Oldest to newest: a newer segment's retained copy replaces the older one.
	for (const segment of segments) {
		for (const record of segment.records) merged.set(record.id, { record, segment });
	}
	const leafSource = [...segments].reverse().find(segment => segment.records.length > 0);
	if (!leafSource) return [];
	const leafId = resolveSessionLeafId(leafSource.records as unknown as SessionEntry[]);
	const branch: MergedRecord[] = [];
	const visited = new Set<string>();
	let current = leafId;
	while (current && !visited.has(current)) {
		visited.add(current);
		const entry = merged.get(current);
		if (!entry) break;
		branch.push(entry);
		const parentId = entry.record.parentId;
		current = typeof parentId === "string" ? parentId : null;
	}
	return branch.reverse();
}

function toolCallArguments(block: Record<string, unknown>): Record<string, unknown> {
	const raw = block.arguments;
	if (isRecord(raw)) return raw;
	if (typeof raw === "string") {
		try {
			const parsed: unknown = JSON.parse(raw);
			return isRecord(parsed) ? parsed : {};
		} catch {
			return {};
		}
	}
	return {};
}

/** Resolve a tool path against the entry's segment cwd; non-filesystem and URL targets are skipped. */
function resolveToolPath(raw: unknown, cwd: string): string | undefined {
	if (typeof raw !== "string") return undefined;
	const unwrapped = unwrapHashlineHeaderPath(raw).trim();
	if (unwrapped.length === 0) return undefined;
	if (extractUriScheme(unwrapped) !== undefined) return undefined;
	try {
		return path.resolve(resolveToCwd(unwrapped, cwd));
	} catch {
		return undefined;
	}
}

function ensureFile(files: Map<string, MutableFile>, filePath: string): MutableFile {
	let file = files.get(filePath);
	if (!file) {
		file = { path: filePath, status: "unknown", content: null, operations: [] };
		files.set(filePath, file);
	}
	return file;
}

function addOperation(
	file: MutableFile,
	call: CallRecord,
	status: ArchiveReplayOperation["status"],
	note: string | null = null,
	tool = call.tool,
): void {
	file.operations.push({
		record: {
			at: call.at,
			entry: call.entryId,
			callId: call.callId,
			tool,
			status,
			note,
		},
		ms: call.ms,
	});
}

/** Mark a file's state uncertain without discarding content that was known before. */
function markUnknown(file: MutableFile): void {
	if (file.status === "complete" || file.status === "partial") {
		file.status = "partial";
	} else {
		file.content = null;
		file.status = "unknown";
	}
}

function operationResultError(result: ResultRecord): boolean {
	return result.isError === true;
}

function writeCall(call: CallRecord, result: ResultRecord | undefined, files: Map<string, MutableFile>): void {
	const target = resolveToolPath(call.args.path, call.cwd);
	if (!target) return;
	const file = ensureFile(files, target);
	if (!result) {
		addOperation(file, call, "pending");
		return;
	}
	if (operationResultError(result)) {
		addOperation(file, call, "failed");
		return;
	}
	if (typeof call.args.content !== "string") {
		addOperation(file, call, "unknown", "write content was not recorded");
		markUnknown(file);
		return;
	}
	file.content = call.args.content;
	file.status = "complete";
	addOperation(file, call, "applied");
}

function simpleReplaceArgs(
	args: Record<string, unknown>,
	cwd: string,
): { path: string; oldString: string; newString: string; replaceAll: boolean } | null {
	if (typeof args.path !== "string" || typeof args.old_string !== "string" || typeof args.new_string !== "string") {
		return null;
	}
	const filePath = resolveToolPath(args.path, cwd);
	if (!filePath) return null;
	return {
		path: filePath,
		oldString: args.old_string,
		newString: args.new_string,
		replaceAll: args.replace_all === true,
	};
}

function applySimpleReplace(
	content: string,
	simple: { oldString: string; newString: string; replaceAll: boolean },
): string | undefined {
	if (simple.oldString.length === 0) return undefined;
	if (simple.replaceAll) {
		if (!content.includes(simple.oldString)) return undefined;
		return content.split(simple.oldString).join(simple.newString);
	}
	const index = content.indexOf(simple.oldString);
	if (index === -1) return undefined;
	return content.slice(0, index) + simple.newString + content.slice(index + simple.oldString.length);
}

/** Paths an edit call clearly names in its arguments (for pending/failed and details-less calls). */
function editTargetsFromArgs(args: Record<string, unknown>, cwd: string): string[] {
	const targets: string[] = [];
	const add = (raw: unknown) => {
		const resolved = resolveToolPath(raw, cwd);
		if (resolved && !targets.includes(resolved)) targets.push(resolved);
	};
	add(args.path);
	if (typeof args.input === "string") {
		const lines = args.input.split(/\r?\n/).map(line => line.trim());
		let structured = false;
		for (const line of lines) {
			if (line.startsWith("[") && line.endsWith("]")) {
				const unwrapped = unwrapHashlineHeaderPath(line);
				if (unwrapped !== line) {
					add(unwrapped);
					structured = true;
				}
				continue;
			}
			if (line.startsWith("***")) structured = true;
			const patch = /^\*\*\* (?:Add|Update|Delete) File:\s*(.+)$/.exec(line);
			if (patch) {
				add(patch[1]!.trim());
				continue;
			}
			const move = /^\*\*\* Move to:\s*(.+)$/.exec(line);
			if (move) add(move[1]!.trim());
		}
		// Magic edits are Markdown sections headed by `# path`; only treat that shape as paths.
		const firstLine = lines.find(line => line.length > 0);
		if (!structured && firstLine?.startsWith("# ")) {
			for (const line of lines) {
				const heading = /^#\s+(.+)$/.exec(line);
				if (heading) add(heading[1]!.trim());
			}
		}
	}
	return targets;
}

function editInstructionFrom(
	value: Record<string, unknown>,
	argsPath: string | undefined,
	cwd: string,
): EditInstruction | undefined {
	const rawPath = typeof value.path === "string" ? value.path : undefined;
	const rawMove = typeof value.move === "string" ? value.move : undefined;
	const rawSource = typeof value.sourcePath === "string" ? value.sourcePath : undefined;
	const resolvedPath = resolveToolPath(rawPath, cwd);
	const resolvedMove = resolveToolPath(rawMove, cwd);
	const resolvedSource = resolveToolPath(rawSource, cwd);
	const resolvedArgsPath = resolveToolPath(argsPath, cwd);
	const op = typeof value.op === "string" ? value.op : null;
	const newText = typeof value.newText === "string" ? value.newText : undefined;
	const isError = value.isError === true;
	const snapshotsPruned = value.snapshotsPruned === true;

	if (op === "delete") {
		const target = resolvedPath ?? resolvedMove ?? resolvedSource ?? resolvedArgsPath ?? null;
		if (!target) return undefined;
		return { sourcePath: null, destPath: target, op, newText, isError, snapshotsPruned };
	}
	if (resolvedMove) {
		const dest = resolvedMove;
		const source =
			resolvedSource ??
			(resolvedPath && resolvedPath !== dest ? resolvedPath : undefined) ??
			(resolvedArgsPath && resolvedArgsPath !== dest ? resolvedArgsPath : undefined) ??
			null;
		return { sourcePath: source, destPath: dest, op, newText, isError, snapshotsPruned };
	}
	if (resolvedSource && resolvedPath && resolvedSource !== resolvedPath) {
		return { sourcePath: resolvedSource, destPath: resolvedPath, op, newText, isError, snapshotsPruned };
	}
	const target = resolvedPath ?? resolvedSource ?? resolvedArgsPath ?? null;
	if (!target) return undefined;
	return { sourcePath: null, destPath: target, op, newText, isError, snapshotsPruned };
}

function extractEditInstructions(
	details: unknown,
	args: Record<string, unknown>,
	cwd: string,
): { present: boolean; instructions: EditInstruction[] } {
	if (!isRecord(details)) return { present: false, instructions: [] };
	const argsPath = typeof args.path === "string" ? args.path : undefined;
	if (Array.isArray(details.perFileResults)) {
		const fallback = details.perFileResults.length === 1 ? argsPath : undefined;
		const instructions: EditInstruction[] = [];
		for (const item of details.perFileResults) {
			if (!isRecord(item)) continue;
			const instruction = editInstructionFrom(item, fallback, cwd);
			if (instruction) instructions.push(instruction);
		}
		return { present: true, instructions };
	}
	const shaped = ["path", "newText", "oldText", "op", "move", "sourcePath", "snapshotsPruned", "isError"].some(
		key => key in details,
	);
	if (!shaped) return { present: false, instructions: [] };
	const instruction = editInstructionFrom(details, argsPath, cwd);
	if (instruction) return { present: true, instructions: [instruction] };
	// Details were pruned of their path fields; the call's own arguments still name the file.
	const fallbackTarget = editTargetsFromArgs(args, cwd)[0];
	const fallback: EditInstruction | undefined = fallbackTarget
		? {
				sourcePath: null,
				destPath: fallbackTarget,
				op: typeof details.op === "string" ? details.op : null,
				newText: typeof details.newText === "string" ? details.newText : undefined,
				isError: details.isError === true,
				snapshotsPruned: details.snapshotsPruned === true,
			}
		: undefined;
	return { present: true, instructions: fallback ? [fallback] : [] };
}

function processEditInstruction(
	instruction: EditInstruction,
	overallError: boolean,
	args: Record<string, unknown>,
	call: CallRecord,
	files: Map<string, MutableFile>,
): void {
	const target = instruction.destPath ?? instruction.sourcePath;
	if (!target) return;
	const partialError = overallError || instruction.isError;
	if (instruction.op === "delete") {
		const file = ensureFile(files, target);
		if (partialError) {
			addOperation(file, call, "failed");
			return;
		}
		file.content = null;
		file.status = "deleted";
		addOperation(file, call, "applied");
		return;
	}
	const move =
		instruction.sourcePath !== null &&
		instruction.destPath !== null &&
		instruction.sourcePath !== instruction.destPath;
	if (instruction.newText !== undefined) {
		if (move) {
			const source = ensureFile(files, instruction.sourcePath!);
			const dest = ensureFile(files, instruction.destPath!);
			fileSetDelete(source);
			addOperation(source, call, partialError ? "partial" : "applied", `moved to ${instruction.destPath}`);
			dest.content = instruction.newText;
			dest.status = "complete";
			addOperation(
				dest,
				call,
				partialError ? "partial" : "applied",
				partialError
					? `moved from ${instruction.sourcePath}; result reported an error`
					: `moved from ${instruction.sourcePath}`,
			);
			return;
		}
		const file = ensureFile(files, target);
		file.content = instruction.newText;
		file.status = "complete";
		addOperation(
			file,
			call,
			partialError ? "partial" : "applied",
			partialError ? "result reported an error; applied recorded newText" : null,
		);
		return;
	}
	if (partialError) {
		const file = ensureFile(files, target);
		addOperation(file, call, "failed");
		return;
	}
	if (move) {
		const source = ensureFile(files, instruction.sourcePath!);
		const dest = ensureFile(files, instruction.destPath!);
		const known = source.status === "complete" && source.content !== null;
		dest.content = known ? source.content : null;
		dest.status = known ? "partial" : "unknown";
		fileSetDelete(source);
		addOperation(source, call, "unknown", `moved to ${instruction.destPath}; content not verified`);
		addOperation(dest, call, "unknown", `moved from ${instruction.sourcePath}; new content was not recorded`);
		return;
	}
	const file = ensureFile(files, target);
	const simple = simpleReplaceArgs(args, call.cwd);
	if (simple && simple.path === target && file.status === "complete" && file.content !== null) {
		const applied = applySimpleReplace(file.content, simple);
		if (applied !== undefined) {
			file.content = applied;
			addOperation(file, call, "applied", "reconstructed from replace arguments");
			return;
		}
	}
	addOperation(
		file,
		call,
		"unknown",
		instruction.snapshotsPruned
			? "edit result snapshots were pruned; content not reconstructed"
			: "edit result details lack newText; content not reconstructed",
	);
	markUnknown(file);
}

/** Set a file to deleted without clearing an existing state's operation history. */
function fileSetDelete(file: MutableFile): void {
	file.content = null;
	file.status = "deleted";
}

function editCall(call: CallRecord, result: ResultRecord | undefined, files: Map<string, MutableFile>): void {
	if (!result) {
		for (const target of editTargetsFromArgs(call.args, call.cwd)) {
			addOperation(ensureFile(files, target), call, "pending");
		}
		return;
	}
	const overallError = operationResultError(result);
	const extracted = extractEditInstructions(result.details, call.args, call.cwd);
	if (extracted.present) {
		for (const instruction of extracted.instructions) {
			processEditInstruction(instruction, overallError, call.args, call, files);
		}
		return;
	}
	if (overallError) {
		for (const target of editTargetsFromArgs(call.args, call.cwd)) {
			addOperation(ensureFile(files, target), call, "failed");
		}
		return;
	}
	const simple = simpleReplaceArgs(call.args, call.cwd);
	if (simple) {
		const file = ensureFile(files, simple.path);
		if (file.status === "complete" && file.content !== null) {
			const applied = applySimpleReplace(file.content, simple);
			if (applied !== undefined) {
				file.content = applied;
				addOperation(file, call, "applied", "reconstructed from replace arguments");
				return;
			}
			addOperation(file, call, "unknown", "old_string was not found in the reconstructed content");
			markUnknown(file);
			return;
		}
		addOperation(file, call, "unknown", "file content is not known; edit cannot be reconstructed");
		markUnknown(file);
		return;
	}
	for (const target of editTargetsFromArgs(call.args, call.cwd)) {
		const file = ensureFile(files, target);
		addOperation(file, call, "unknown", "edit result details are unavailable; content not reconstructed");
		markUnknown(file);
	}
}

function astEditPaths(details: unknown, cwd: string): string[] {
	if (!isRecord(details)) return [];
	const paths: string[] = [];
	const add = (raw: unknown) => {
		const resolved = resolveToolPath(raw, cwd);
		if (resolved && !paths.includes(resolved)) paths.push(resolved);
	};
	if (Array.isArray(details.files)) {
		for (const pathValue of details.files) add(pathValue);
	}
	if (Array.isArray(details.fileReplacements)) {
		for (const replacement of details.fileReplacements) {
			if (isRecord(replacement)) add(replacement.path);
		}
	}
	return paths;
}

function astEditCall(call: CallRecord, result: ResultRecord | undefined, files: Map<string, MutableFile>): void {
	if (!result) return;
	const paths = astEditPaths(result.details, call.cwd);
	if (operationResultError(result)) {
		for (const target of paths) addOperation(ensureFile(files, target), call, "failed");
		return;
	}
	for (const target of paths) {
		const file = ensureFile(files, target);
		addOperation(file, call, "unknown", "ast_edit touched this file; replay cannot reconstruct its exact content");
		markUnknown(file);
	}
}

function unknownMutationPaths(call: CallRecord): string[] {
	if (COMMAND_TOOLS.has(call.tool) || SHELL_LIKE_TOOLS.has(call.tool)) return [];
	if (NON_MUTATING_TOOLS.has(call.tool) || READ_ONLY_TOOL_NAME.test(call.tool)) return [];
	const paths: string[] = [];
	const add = (raw: unknown) => {
		if (typeof raw !== "string") return;
		const resolved = resolveToolPath(raw, call.cwd);
		if (resolved && !paths.includes(resolved)) paths.push(resolved);
	};
	for (const key of ["path", "file_path", "filePath", "filename", "file", "target", "paths"]) {
		const raw = call.args[key];
		if (Array.isArray(raw)) for (const item of raw) add(item);
		else add(raw);
	}
	return paths;
}

function unknownToolCall(call: CallRecord, result: ResultRecord | undefined, files: Map<string, MutableFile>): void {
	if (!result || operationResultError(result)) return;
	for (const target of unknownMutationPaths(call)) {
		const file = ensureFile(files, target);
		addOperation(file, call, "unknown", `${call.tool} may have modified this file; replay cannot reconstruct it`);
		markUnknown(file);
	}
}

function commandFromCall(call: CallRecord): { tool: string; command: string; host: string | null } | undefined {
	if (call.tool === "bash") {
		return {
			tool: "bash",
			command: typeof call.args.command === "string" ? call.args.command : "",
			host: null,
		};
	}
	if (call.tool === "ssh_exec") {
		return {
			tool: "ssh_exec",
			command: typeof call.args.command === "string" ? call.args.command : "",
			host: typeof call.args.host === "string" ? call.args.host : null,
		};
	}
	if (call.tool === "eval") {
		return {
			tool: "eval",
			command: typeof call.args.code === "string" ? call.args.code : "",
			host: null,
		};
	}
	if (SHELL_LIKE_TOOLS.has(call.tool) && typeof call.args.command === "string") {
		return {
			tool: call.tool,
			command: call.args.command,
			host: typeof call.args.host === "string" ? call.args.host : null,
		};
	}
	return undefined;
}

function hasActiveWindow(window: TimeWindow | undefined): boolean {
	return window !== undefined && (window.since !== undefined || window.until !== undefined);
}

function inRequestedWindow(ms: number | null, window: TimeWindow | undefined): boolean {
	if (!hasActiveWindow(window)) return true;
	if (ms === null) return false;
	return inWindow(ms, window);
}

function renderReplay(records: ArchiveReplay, window: TimeWindow | undefined): string {
	const lines = [
		`Replay of ${records.session} · ${formatCount("segment", records.segments.length)} · ${formatCount("file", records.files.length)} · ${formatCount("command", records.commands.length)}${hasActiveWindow(window) ? " in the requested window" : ""}`,
	];
	if (records.files.length === 0) {
		lines.push("No file operations.");
	} else {
		lines.push("Files (final state from the full active branch; operations in the window):");
		for (const file of records.files) {
			const size = file.bytes === null ? "bytes unknown" : `${file.bytes} bytes`;
			lines.push(`- ${file.path} · ${file.status} · ${size} · ${formatCount("operation", file.operations.length)}`);
			for (const operation of file.operations) {
				const facts = [operation.at ?? "undated", operation.tool, operation.status];
				if (operation.callId) facts.push(operation.callId);
				if (operation.note) facts.push(operation.note);
				lines.push(`  - ${facts.join(" · ")}`);
			}
		}
	}
	if (records.commands.length === 0) {
		lines.push("No command calls.");
	} else {
		lines.push("Commands (dry-run only; never executed):");
		for (const command of records.commands) {
			const host = command.host ? ` on ${command.host}` : "";
			const outcome = command.isError === true ? "error" : command.isError === false ? "ok" : "unfinished";
			lines.push(
				`- ${command.at ?? "undated"} · ${command.tool}${host} · ${outcome} · ${previewLine(command.command, 160)}`,
			);
		}
	}
	return lines.join("\n");
}

/**
 * Read-only, dry-run replay of a session's active branch: reconstructed files
 * and command calls. Never executes tools, never writes files, and never
 * includes thinking or reply text.
 *
 * @throws {ToolError} when no session matches, several sessions match, or the file is not readable.
 */
export async function archiveReplay(
	idOrFile: string,
	options: ArchiveReplayOptions = {},
): Promise<ArchiveView<ArchiveReplay>> {
	const ctx: ReplayContext = {
		headers: new Map(),
		directories: new Map(),
		signal: options.signal,
	};
	const cwd = options.cwd ?? process.cwd();
	const startFile = await resolveStartFile(ctx, idOrFile, cwd);
	const { session, segments } = await loadSegments(ctx, startFile, cwd);
	const branch = activeBranch(segments);
	const calls: CallRecord[] = [];
	const results = new Map<string, ResultRecord>();
	for (const { record, segment } of branch) {
		if (record.type !== "message") continue;
		const message = record.message;
		if (!isRecord(message)) continue;
		if (message.role === "assistant" && Array.isArray(message.content)) {
			const time = entryTime(record);
			for (const block of message.content) {
				if (!isRecord(block) || block.type !== "toolCall") continue;
				const callId = typeof block.id === "string" ? block.id : "";
				const tool = typeof block.name === "string" ? block.name : "";
				if (!tool) continue;
				calls.push({
					callId,
					tool,
					args: toolCallArguments(block),
					entryId: record.id,
					at: time.at,
					ms: time.ms,
					cwd: segment.cwd,
				});
			}
			continue;
		}
		if (message.role === "toolResult" && typeof message.toolCallId === "string") {
			const time = entryTime(record);
			results.set(message.toolCallId, {
				entryId: record.id,
				at: time.at,
				ms: time.ms,
				isError: typeof message.isError === "boolean" ? message.isError : null,
				details: message.details,
			});
		}
	}
	const files = new Map<string, MutableFile>();
	const commands: { record: ArchiveReplayCommand; ms: number | null }[] = [];
	for (const call of calls) {
		const result = results.get(call.callId);
		const command = commandFromCall(call);
		if (command) {
			commands.push({
				record: {
					tool: command.tool,
					command: command.command,
					host: command.host,
					at: call.at,
					entry: call.entryId,
					callId: call.callId,
					status: "dry-run",
					isError: result ? result.isError : null,
				},
				ms: call.ms,
			});
			continue;
		}
		switch (call.tool) {
			case "write":
				writeCall(call, result, files);
				break;
			case "edit":
				editCall(call, result, files);
				break;
			case "ast_edit":
				astEditCall(call, result, files);
				break;
			default:
				unknownToolCall(call, result, files);
				break;
		}
	}
	const records: ArchiveReplay = {
		session,
		segments: segments.map(segment => segment.file),
		files: [],
		commands: commands.filter(entry => inRequestedWindow(entry.ms, options.window)).map(entry => entry.record),
	};
	for (const file of files.values()) {
		const operations = file.operations.filter(entry => inRequestedWindow(entry.ms, options.window));
		if (operations.length === 0) continue;
		records.files.push({
			path: file.path,
			status: file.status,
			content: file.content,
			bytes: file.content === null ? null : Buffer.byteLength(file.content, "utf8"),
			operations: operations.map(entry => entry.record),
		});
	}
	return { text: renderReplay(records, options.window), records };
}
