/**
 * The side-question queue: the questions a user asked off the transcript
 * mid-task, with their latest answer, unread/dismissed state and the session
 * that asked them.
 *
 * The queue is a preview/notification layer over {@link BtwHistoryStore}, not
 * a second conversation store: questions and answers are snapshotted from the
 * BTW record when it starts and when its latest turn settles, and the queue's
 * flags persist in `btw-history/queue/state.json` beside the history. It is
 * bounded (oldest dismissed/read entries first) and every answer is capped so
 * a single huge answer cannot bloat the file or the overlay.
 *
 * There is no polling: {@link BtwQuestionQueue.track} is driven by the BTW
 * controller's lifecycle checkpoints.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { type } from "@linxiraos/zeta-schema";
import { isEnoent, logger, toError } from "@linxiraos/pi-utils";
import { sanitizeDisplayLine, sanitizeDisplayText } from "../extensibility/inventory/display-text";
import { writeFileAtomically } from "../utils/atomic-file";
import { btwHistoryDirectory } from "./btw-history";
import { type BtwHistoryRecord, type BtwHistoryTurn, getBtwLatestTurn } from "./btw-history-model";

/** Queue entries kept on disk; the oldest dismissed, then read, then any entries go first. */
export const BTW_QUEUE_LIMIT = 50;
/** Persisted answer cap; the overlay shows a one-line preview and `i` injects a separately bounded pack. */
export const BTW_QUEUE_ANSWER_BYTES = 8 * 1024;
/** Persisted question cap. */
export const BTW_QUEUE_QUESTION_BYTES = 4 * 1024;
/** The context `i` may put in the composer. */
export const BTW_QUEUE_CONTEXT_BYTES = 4 * 1024;

export type BtwQueueStatus = BtwHistoryTurn["status"];

/** One queued side question, snapshotted from its BTW topic. */
export interface BtwQueueItem {
	/** The BTW record id; queue ids are the history ids, so `/btw open <id>` takes either. */
	readonly id: string;
	readonly recordId: string;
	readonly question: string;
	/** The topic's display heading (`/sitrep`), when it has one. */
	readonly title?: string;
	/** The latest turn's answer, capped at {@link BTW_QUEUE_ANSWER_BYTES}. */
	readonly answer: string;
	readonly status: BtwQueueStatus;
	readonly createdAt: number;
	readonly updatedAt: number;
	readonly unread: boolean;
	readonly dismissed: boolean;
	readonly sessionId: string;
}

/** `/btw` subcommands that drive the queue; anything else stays a side question. */
export type BtwQueueCommand =
	| { readonly kind: "queue" }
	| { readonly kind: "open"; readonly id?: string }
	| { readonly kind: "dismiss"; readonly id: string };

const itemSchema = type({
	id: "string > 0",
	recordId: "string > 0",
	question: "string",
	"title?": "string",
	answer: "string",
	status: "'running' | 'complete' | 'cancelled' | 'error' | 'interrupted'",
	createdAt: "0 <= number <= 8640000000000000",
	updatedAt: "0 <= number <= 8640000000000000",
	unread: "boolean",
	dismissed: "boolean",
	sessionId: "string",
	"+": "reject",
});
const queueSchema = type({
	version: "1",
	items: itemSchema.array(),
	"+": "reject",
});

const FILE_NAME = "state.json";

/**
 * `/btw queue`, `/btw list`, `/btw open [id]` and `/btw dismiss <id>` are
 * reserved only when they have exactly that shape; `/btw queue this thought`
 * stays a question that happens to start with "queue".
 */
export function parseBtwQueueCommand(text: string): BtwQueueCommand | undefined {
	const words = text.trim().split(/\s+/);
	const head = words[0]?.toLowerCase();
	if (!head) return undefined;
	if (head === "queue" || head === "list") return words.length === 1 ? { kind: "queue" } : undefined;
	if (head === "open") return words.length <= 2 ? { kind: "open", ...(words[1] ? { id: words[1] } : {}) } : undefined;
	if (head === "dismiss") return words.length === 2 ? { kind: "dismiss", id: words[1]! } : undefined;
	return undefined;
}

/** Byte length of `text` in UTF-8, the unit the caps use. */
export function utf8Bytes(text: string): number {
	return Buffer.byteLength(text, "utf8");
}

/**
 * Cut `text` to at most `maxBytes` UTF-8 bytes, appending `suffix` when it was
 * cut (and the suffix itself fits). Never splits a surrogate pair.
 */
export function truncateUtf8(text: string, maxBytes: number, suffix = ""): string {
	if (maxBytes <= 0) return "";
	if (utf8Bytes(text) <= maxBytes) return text;
	const marker = utf8Bytes(suffix) < maxBytes ? suffix : "";
	const room = maxBytes - utf8Bytes(marker);
	let low = 0;
	let high = text.length;
	while (low < high) {
		const mid = Math.ceil((low + high) / 2);
		if (utf8Bytes(text.slice(0, mid)) <= room) low = mid;
		else high = mid - 1;
	}
	let end = low;
	// Keep a pair intact when the byte cut lands between its halves.
	if (end > 0 && end < text.length) {
		const last = text.charCodeAt(end - 1);
		if (last >= 0xd800 && last <= 0xdbff) end--;
	}
	return text.slice(0, end).trimEnd() + marker;
}

function capQuestion(question: string): string {
	return truncateUtf8(question, BTW_QUEUE_QUESTION_BYTES, "\n…");
}

function capAnswer(answer: string): string {
	return truncateUtf8(answer, BTW_QUEUE_ANSWER_BYTES, "\n…");
}

function itemFromRecord(
	record: BtwHistoryRecord,
	sessionId: string,
	flags: { readonly unread: boolean; readonly dismissed: boolean },
): BtwQueueItem {
	const latest = getBtwLatestTurn(record);
	return Object.freeze({
		id: record.id,
		recordId: record.id,
		question: capQuestion(record.question),
		...(record.title === undefined ? {} : { title: record.title }),
		answer: capAnswer(latest.answer),
		status: latest.status,
		createdAt: record.createdAt,
		updatedAt: latest.updatedAt,
		unread: flags.unread,
		dismissed: flags.dismissed,
		sessionId,
	});
}

function parseItem(value: unknown): BtwQueueItem {
	const result = itemSchema(value);
	if (result instanceof type.errors) throw new Error(`Invalid side-question queue item: ${result.summary}`);
	if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(result.id)) throw new Error("Invalid side-question queue id");
	return Object.freeze({
		...result,
		...(result.title === undefined ? {} : { title: result.title }),
		question: capQuestion(result.question),
		answer: capAnswer(result.answer),
	});
}

function sameItem(a: BtwQueueItem | undefined, b: BtwQueueItem): boolean {
	return (
		a !== undefined &&
		a.id === b.id &&
		a.question === b.question &&
		a.title === b.title &&
		a.answer === b.answer &&
		a.status === b.status &&
		a.createdAt === b.createdAt &&
		a.updatedAt === b.updatedAt &&
		a.unread === b.unread &&
		a.dismissed === b.dismissed &&
		a.sessionId === b.sessionId
	);
}

function newestFirst(a: BtwQueueItem, b: BtwQueueItem): number {
	return b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * The persistent side-question queue. Mutations land in memory immediately
 * (the overlay shows them at once) and write asynchronously in order.
 */
export class BtwQuestionQueue {
	readonly #directory: string | undefined;
	#items: BtwQueueItem[] = [];
	#snapshot: readonly BtwQueueItem[] = Object.freeze([]);
	#visible: readonly BtwQueueItem[] = Object.freeze([]);
	#pending: Promise<void> = Promise.resolve();

	private constructor(directory: string | undefined) {
		this.#directory = directory;
	}

	/** Open the queue beside `artifactsDir`'s BTW history (memory-only when the view has none). */
	static async open(artifactsDir: string | undefined, scope?: string): Promise<BtwQuestionQueue> {
		const queue = new BtwQuestionQueue(
			artifactsDir === undefined ? undefined : path.join(btwHistoryDirectory(artifactsDir, scope), "queue"),
		);
		if (queue.#directory === undefined) return queue;
		try {
			const bytes = await fs.readFile(path.join(queue.#directory, FILE_NAME), "utf8");
			const result = queueSchema(JSON.parse(bytes));
			if (result instanceof type.errors) throw new Error(result.summary);
			queue.#replace(result.items.map(parseItem));
		} catch (error) {
			if (!isEnoent(error)) {
				logger.warn("Ignoring unreadable side-question queue", {
					path: path.join(queue.#directory, FILE_NAME),
					error: toError(error).message,
				});
			}
		}
		return queue;
	}

	/** Every entry, newest first (dismissed ones included; the overlay filters them). */
	getItems(): readonly BtwQueueItem[] {
		return this.#snapshot;
	}

	/** Entries the queue drawer lists. */
	getVisibleItems(): readonly BtwQueueItem[] {
		return this.#visible;
	}

	/** Unread entries that are still in the drawer. */
	unreadCount(): number {
		let count = 0;
		for (const item of this.#items) if (!item.dismissed && item.unread) count++;
		return count;
	}

	/** Exact id first, else a unique prefix. */
	resolve(idOrPrefix: string): BtwQueueItem | undefined {
		const exact = this.#items.find(item => item.id === idOrPrefix || item.recordId === idOrPrefix);
		if (exact) return exact;
		const matches = this.#items.filter(
			item => item.id.startsWith(idOrPrefix) || item.recordId.startsWith(idOrPrefix),
		);
		return matches.length === 1 ? matches[0] : undefined;
	}

	/**
	 * Snapshot a BTW topic into the queue. `completed` marks a settled turn:
	 * a running entry that settles becomes unread; a newly discovered settled
	 * entry (a track without a prior start) is unread too. Read/dismissed flags
	 * survive follow-ups.
	 */
	track(record: BtwHistoryRecord, sessionId: string, options: { readonly completed?: boolean } = {}): Promise<void> {
		const previous = this.#items.find(item => item.recordId === record.id);
		const latest = getBtwLatestTurn(record);
		// A user-cancelled turn is already seen; complete/error/interrupted answers are notifications.
		const notifies = latest.status === "complete" || latest.status === "error" || latest.status === "interrupted";
		const completed = options.completed === true && notifies;
		const unread =
			previous?.unread === true || (completed && (previous === undefined || previous.status === "running"));
		const next = itemFromRecord(record, sessionId, {
			unread,
			dismissed: previous?.dismissed ?? false,
		});
		return this.#upsert(previous, next);
	}

	/**
	 * Fold records loaded from BTW history into the queue when the drawer
	 * opens. Entries the queue has never seen are backfilled as read (they are
	 * history, not a new notification); an entry that was running when the
	 * process stopped becomes unread when its recovered terminal status is seen.
	 */
	syncRecords(records: readonly BtwHistoryRecord[], sessionId: string): Promise<void> {
		let changed = false;
		for (const record of records) {
			const previous = this.#items.find(item => item.recordId === record.id);
			const latest = getBtwLatestTurn(record);
			// Recovery may surface a finished turn this process never saw; cancelled is not a notification.
			const notifies = latest.status === "complete" || latest.status === "error" || latest.status === "interrupted";
			const unread =
				previous?.unread === true || (previous !== undefined && previous.status === "running" && notifies);
			const next = itemFromRecord(record, sessionId, {
				unread,
				dismissed: previous?.dismissed ?? false,
			});
			if (sameItem(previous, next)) continue;
			const index = previous === undefined ? -1 : this.#items.indexOf(previous);
			if (index === -1) this.#items.push(next);
			else this.#items[index] = next;
			changed = true;
		}
		return changed ? this.#commit() : Promise.resolve();
	}

	/** Clear an entry's unread badge; no-op when it is already read. */
	markRead(id: string): Promise<void> {
		const index = this.#items.findIndex(item => item.id === id || item.recordId === id);
		const item = this.#items[index];
		if (!item || !item.unread) return Promise.resolve();
		this.#items[index] = Object.freeze({ ...item, unread: false });
		return this.#commit();
	}

	/** Hide an entry from the drawer without touching its BTW history. */
	dismiss(id: string): Promise<void> {
		const index = this.#items.findIndex(item => item.id === id || item.recordId === id);
		const item = this.#items[index];
		if (!item || item.dismissed) return Promise.resolve();
		this.#items[index] = Object.freeze({ ...item, dismissed: true });
		return this.#commit();
	}

	/** Wait for queued writes (tests and session moves). */
	flush(): Promise<void> {
		return this.#pending;
	}

	#upsert(previous: BtwQueueItem | undefined, next: BtwQueueItem): Promise<void> {
		if (sameItem(previous, next)) return Promise.resolve();
		if (previous === undefined) this.#items.push(next);
		else this.#items[this.#items.indexOf(previous)] = next;
		return this.#commit();
	}

	#replace(items: readonly BtwQueueItem[]): void {
		this.#items = [...items].sort(newestFirst);
		this.#trim();
		this.#snapshot = Object.freeze([...this.#items]);
		this.#visible = Object.freeze(this.#snapshot.filter(item => !item.dismissed));
	}

	#trim(): void {
		while (this.#items.length > BTW_QUEUE_LIMIT) {
			let index = this.#items.findLastIndex(item => item.dismissed);
			if (index === -1) index = this.#items.findLastIndex(item => !item.unread);
			if (index === -1) index = this.#items.length - 1;
			this.#items.splice(index, 1);
		}
	}

	#commit(): Promise<void> {
		this.#replace(this.#items);
		return this.#persist();
	}

	#persist(): Promise<void> {
		const directory = this.#directory;
		if (directory === undefined) return Promise.resolve();
		const content = `${JSON.stringify({ version: 1, items: this.#snapshot })}\n`;
		const write = this.#pending.then(async () => {
			await fs.mkdir(directory, { recursive: true, mode: 0o700 });
			if (process.platform !== "win32") await fs.chmod(directory, 0o700);
			await writeFileAtomically(path.join(directory, FILE_NAME), content);
		});
		// A failed write must not poison later ones; the caller still sees it.
		this.#pending = write.catch(() => {});
		return write;
	}
}

/**
 * The bounded context `i` puts in the composer: the question and its latest
 * answer, cut to `maxBytes` UTF-8 bytes. It is a draft, never a submission.
 */
export function buildBtwQueueContext(item: BtwQueueItem, maxBytes = BTW_QUEUE_CONTEXT_BYTES): string {
	const question = sanitizeDisplayText(item.question).trim();
	const answer = sanitizeDisplayText(item.answer).trim() || "(no answer yet)";
	const title = item.title === undefined ? "" : sanitizeDisplayLine(item.title);
	const head = `<side-question id="${item.id}" status="${item.status}">\n`;
	const tail = "\n</side-question>";
	const prefix = `${head}${title ? `Topic: ${title}\n` : ""}Question:\n`;
	const middle = "\nAnswer:\n";
	const questionRoom = Math.min(
		BTW_QUEUE_QUESTION_BYTES,
		Math.max(1, Math.floor((maxBytes - utf8Bytes(prefix) - utf8Bytes(middle) - utf8Bytes(tail)) / 3)),
	);
	const boundedQuestion = truncateUtf8(question, questionRoom, "\n[truncated]");
	const answerRoom = Math.max(
		0,
		maxBytes - utf8Bytes(prefix) - utf8Bytes(boundedQuestion) - utf8Bytes(middle) - utf8Bytes(tail),
	);
	const boundedAnswer = truncateUtf8(answer, answerRoom, "\n[truncated]");
	const pack = `${prefix}${boundedQuestion}${middle}${boundedAnswer}${tail}`;
	// The per-part caps can still overshoot when markers are involved; the whole pack wins.
	return utf8Bytes(pack) <= maxBytes ? pack : truncateUtf8(pack, maxBytes, "");
}
