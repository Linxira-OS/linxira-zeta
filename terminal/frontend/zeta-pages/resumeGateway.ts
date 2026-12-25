/**
 * Resume page data: session history rows, one read-only transcript page, and
 * the explicit cleanup actions.
 *
 * `history.list` is the only history read model the pages bundle consumes; the
 * Host owns IM/hidden/archived filtering, the newest-first ordering, the
 * path-free row shape and the transcript size. Every row this module returns is
 * one the Host sent — a malformed row is dropped, never repaired from a guessed
 * field, and a listing that is not `{ entries, total }` is an error rather than
 * an empty list.
 *
 * `conversation.open` is read-only: it reads the same transcript page the
 * session family serves and never selects, prompts, steers or mutates.
 * `session.delete` runs only from the page's own confirmed cleanup action; the
 * embeddable rail never deletes. The default delete keeps recorded usage; the
 * advanced erase is a separate, explicit `purgeUsage` request.
 */
import type {
  ConfigWriteResult,
  ConversationContentBlock,
  ConversationItem,
  ConversationOpenResult,
  ConversationRole,
  PagesClient,
  SessionHistoryEntry,
  SessionHistoryReadModel,
  SessionHistoryStatus,
  SessionId,
} from "@linxiraos/pages-contract";
import { waitReceipt } from "./hostError";
import { isRecord } from "./typeGuards";

/** Rows requested per listing; the Host caps at 200 and defaults to 20. */
export const RESUME_HISTORY_LIMIT = 200;

/** Message items requested for one row's transcript page. */
export const RESUME_TRANSCRIPT_LIMIT = 50;

export interface ResumeListInput {
  readonly status: SessionHistoryStatus;
  /** Host-side `includeHidden`; the page's Show-hidden toggle. */
  readonly includeHidden: boolean;
}

/** `history.list` for one status; hidden and IM rows stay Host-filtered. */
export async function loadResumeHistory(
  client: Pick<PagesClient, "query">,
  input: ResumeListInput,
): Promise<SessionHistoryReadModel> {
  const result = await client.query("history.list", {
    limit: RESUME_HISTORY_LIMIT,
    status: input.status,
    includeHidden: input.includeHidden,
  });
  const entries = resumeEntries(result.entries);
  return {
    entries,
    // An unusable `total` must not overstate what this listing actually kept.
    total: typeof result.total === "number" && Number.isFinite(result.total) ? result.total : entries.length,
  };
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function isoTimestamp(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : undefined;
}

function sessionClient(value: unknown): SessionHistoryEntry["client"] {
  return value === "cli" || value === "web" || value === "desktop" || value === "automation" ? value : undefined;
}

function taskStatus(value: unknown): "completed" | "incomplete" | "unknown" | undefined {
  return value === "completed" || value === "incomplete" || value === "unknown" ? value : undefined;
}

function taskSummary(value: unknown): SessionHistoryEntry["taskSummary"] {
  if (!isRecord(value)) return undefined;
  const status = taskStatus(value.status);
  const source = value.source;
  if (status === undefined) return undefined;
  if (source !== "completed_turn" && source !== "open_turn" && source !== "none") return undefined;
  const intent = optionalString(value.intent);
  const result = optionalString(value.result);
  const at = isoTimestamp(value.at);
  return {
    status,
    source,
    ...(intent === undefined ? {} : { intent }),
    ...(result === undefined ? {} : { result }),
    ...(at === undefined ? {} : { at }),
  };
}

/**
 * One history row, or `undefined` when the row lacks identity/timestamps the
 * page needs, when its status is not active/archived, or when its message
 * count is not a non-negative number. Nothing is repaired from a guess.
 */
export function resumeEntry(value: unknown): SessionHistoryEntry | undefined {
  if (!isRecord(value)) return undefined;
  const historyId = optionalString(value.historyId);
  const threadId = optionalString(value.threadId);
  const environmentId = optionalString(value.environmentId);
  const startedAt = isoTimestamp(value.startedAt);
  const lastActiveAt = isoTimestamp(value.lastActiveAt);
  const messageCount = value.messageCount;
  if (historyId === undefined || threadId === undefined || environmentId === undefined) return undefined;
  if (startedAt === undefined || lastActiveAt === undefined) return undefined;
  if (typeof messageCount !== "number" || !Number.isFinite(messageCount) || messageCount < 0) return undefined;
  const entryStatus = value.status;
  if (entryStatus !== "active" && entryStatus !== "archived") return undefined;
  const sessionId = optionalString(value.sessionId);
  const workspaceId = optionalString(value.workspaceId);
  const workspaceName = optionalString(value.workspaceName);
  const title = optionalString(value.title);
  const summary = optionalString(value.summary);
  const origin = isRecord(value.origin) && value.origin.kind === "im" ? { kind: "im" as const } : undefined;
  const task = taskSummary(value.taskSummary);
  const client = sessionClient(value.client);
  const runClient = sessionClient(value.runClient);
  const rawSize = value.sizeBytes;
  const sizeBytes =
    typeof rawSize === "number" && Number.isFinite(rawSize) && rawSize >= 0 ? Math.trunc(rawSize) : undefined;
  return {
    historyId: historyId as SessionHistoryEntry["historyId"],
    threadId: threadId as SessionHistoryEntry["threadId"],
    environmentId: environmentId as SessionHistoryEntry["environmentId"],
    startedAt,
    lastActiveAt,
    messageCount: Math.trunc(messageCount),
    status: entryStatus,
    ...(sizeBytes === undefined ? {} : { sizeBytes }),
    ...(sessionId === undefined ? {} : { sessionId: sessionId as SessionId }),
    ...(workspaceId === undefined ? {} : { workspaceId: workspaceId as SessionHistoryEntry["workspaceId"] }),
    ...(workspaceName === undefined ? {} : { workspaceName }),
    ...(title === undefined ? {} : { title }),
    ...(summary === undefined ? {} : { summary }),
    ...(origin === undefined ? {} : { origin }),
    ...(task === undefined ? {} : { taskSummary: task }),
    ...(client === undefined ? {} : { client }),
    ...(runClient === undefined ? {} : { runClient }),
    ...(value.pinned === true ? { pinned: true } : {}),
  };
}

/** Every well-formed row, in the order the Host sent them. */
export function resumeEntries(entries: unknown): readonly SessionHistoryEntry[] {
  if (!Array.isArray(entries)) return [];
  const rows: SessionHistoryEntry[] = [];
  for (const value of entries) {
    const row = resumeEntry(value);
    if (row !== undefined) rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Row searches and counts
// ---------------------------------------------------------------------------

/** Lowercased search haystack: title, summary, workspace basename, task intent. */
export function resumeSearchText(entry: SessionHistoryEntry): string {
  return [entry.title, entry.summary, entry.workspaceName, entry.taskSummary?.intent, entry.taskSummary?.result]
    .filter((part): part is string => part !== undefined)
    .join("\n")
    .toLowerCase();
}

/** Filter by one trimmed, case-insensitive query; empty query matches all. */
export function filterResumeEntries(
  entries: readonly SessionHistoryEntry[],
  query: string,
): readonly SessionHistoryEntry[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return entries;
  return entries.filter(entry => resumeSearchText(entry).includes(needle));
}

/** Newest first; `lastActiveAt` is the Host's own ordering key. */
export function sortResumeEntries(entries: readonly SessionHistoryEntry[]): readonly SessionHistoryEntry[] {
  return [...entries].sort((a, b) => {
    if (a.lastActiveAt === b.lastActiveAt) return 0;
    return a.lastActiveAt < b.lastActiveAt ? 1 : -1;
  });
}

export interface ResumeWorkspaceGroup {
  /** Display name, or the localized "unknown workspace" fallback key. */
  readonly name: string | undefined;
  readonly entries: readonly SessionHistoryEntry[];
}

/**
 * Group rows by the Host's `workspaceName`, keeping the group order of first
 * appearance (already newest-first) instead of re-sorting names.
 */
export function groupResumeEntries(entries: readonly SessionHistoryEntry[]): readonly ResumeWorkspaceGroup[] {
  const groups = new Map<string, { name: string | undefined; entries: SessionHistoryEntry[] }>();
  for (const entry of entries) {
    const key = entry.workspaceName ?? "";
    let group = groups.get(key);
    if (group === undefined) {
      group = { name: entry.workspaceName, entries: [] };
      groups.set(key, group);
    }
    group.entries.push(entry);
  }
  return [...groups.values()].map(group => ({ name: group.name, entries: group.entries }));
}

/** Row label: the Host title, else the summary's first line, else no label. */
export function resumeEntryTitle(entry: SessionHistoryEntry): string | undefined {
  const title = entry.title?.trim();
  if (title !== undefined && title !== "") return title;
  const summary = entry.summary?.trim();
  if (summary !== undefined && summary !== "") return summary.split("\n")[0];
  return undefined;
}

/** One-line task projection the Host already decided; never synthesized. */
export function resumeTaskText(entry: SessionHistoryEntry): string | undefined {
  const task = entry.taskSummary;
  if (task === undefined) return entry.summary;
  const text = task.status === "completed" ? (task.result ?? task.intent) : task.intent;
  return text ?? entry.summary;
}

// ---------------------------------------------------------------------------
// Relative time
// ---------------------------------------------------------------------------

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export interface RelativeTimeParts {
  readonly unit: "now" | "minute" | "hour" | "day" | "date";
  readonly value: number;
}

/**
 * Coarse relative bucket for `lastActiveAt`. The caller localizes it, so the
 * page never hardcodes "3 minutes ago" in one language.
 */
export function relativeTimeParts(iso: string, now: number = Date.now()): RelativeTimeParts | undefined {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return undefined;
  const delta = now - at;
  if (delta < MINUTE) return { unit: "now", value: 0 };
  if (delta < HOUR) return { unit: "minute", value: Math.floor(delta / MINUTE) };
  if (delta < DAY) return { unit: "hour", value: Math.floor(delta / HOUR) };
  if (delta < 7 * DAY) return { unit: "day", value: Math.floor(delta / DAY) };
  return { unit: "date", value: at };
}

// ---------------------------------------------------------------------------
// Conversation transcript (read-only)
// ---------------------------------------------------------------------------

export interface ResumeTranscriptMessage {
  readonly itemId: string;
  readonly role: ConversationRole;
  readonly text: string;
  readonly toolName?: string;
  readonly createdAt?: string;
}

export interface ResumeTranscript {
  readonly messages: readonly ResumeTranscriptMessage[];
  /**
   * True when the session has older entries than the page the Host returned.
   * `conversation.open` reads the latest page only (no cursor input), so the
   * page says so instead of faking pagination.
   */
  readonly hasMoreBefore: boolean;
}

function contentBlockText(block: ConversationContentBlock): string {
  switch (block.type) {
    case "text":
    case "thinking":
      return block.text;
    case "toolCall":
      return block.toolName;
    case "toolResult":
      return block.toolName === undefined ? "" : `${block.toolName}${block.isError ? " (error)" : ""}`;
    default:
      return "";
  }
}

/**
 * Map one page's items to renderable messages. Tool-only messages keep their
 * tool name and no body, matching the IM pane's own bubble mapping.
 */
export function transcriptMessages(items: readonly ConversationItem[]): readonly ResumeTranscriptMessage[] {
  const messages: ResumeTranscriptMessage[] = [];
  for (const item of items) {
    if (item.kind !== "message") continue;
    const text = item.content
      .filter(block => block.type === "text")
      .map(block => contentBlockText(block))
      .join("\n")
      .trim();
    const tool = item.content.find(block => block.type === "toolCall" || block.type === "toolResult");
    const toolName = tool === undefined ? undefined : contentBlockText(tool);
    if (text === "" && (toolName === undefined || toolName === "")) continue;
    messages.push({
      itemId: item.itemId,
      role: item.role,
      text,
      ...(toolName === undefined || toolName === "" ? {} : { toolName }),
      ...(item.createdAt === "" ? {} : { createdAt: item.createdAt }),
    });
  }
  return messages;
}

/** Read one session's latest transcript page through `conversation.open`. */
export async function loadResumeTranscript(
  client: Pick<PagesClient, "query">,
  sessionId: SessionId,
  limit: number = RESUME_TRANSCRIPT_LIMIT,
): Promise<ResumeTranscript> {
  const result: ConversationOpenResult = await client.query("conversation.open", {
    target: { kind: "session", sessionId },
    limit,
  });
  return {
    messages: transcriptMessages(result.page.items),
    hasMoreBefore: result.page.hasMoreBefore,
  };
}

// ---------------------------------------------------------------------------
// Storage-cleanup suggestions and the explicit delete actions
// ---------------------------------------------------------------------------

/** Suggestions shown at once; this is a review list, not a bulk selector. */
export const RESUME_SUGGESTION_LIMIT = 5;
/** Never suggest a conversation used this recently: it is not debris yet. */
export const RESUME_SUGGESTION_MIN_AGE_DAYS = 7;
/** A session this old is worth reviewing even when it is small. */
export const RESUME_SUGGESTION_OLD_DAYS = 30;
/** A transcript this large is worth reviewing even when it is recent. */
export const RESUME_SUGGESTION_LARGE_BYTES = 8 * 1024 * 1024;
/** A conversation this long is worth reviewing even when it is small. */
export const RESUME_SUGGESTION_LONG_MESSAGES = 200;

export type ResumeCleanupReason = "old" | "large" | "long";

export interface ResumeCleanupSuggestion {
  readonly entry: SessionHistoryEntry;
  /** Whole days since `lastActiveAt`; never negative. */
  readonly ageDays: number;
  /** Every threshold this row crosses, in reason display order. */
  readonly reasons: readonly ResumeCleanupReason[];
}

/** Whole days between `lastActiveAt` and `now`; undefined for an invalid timestamp. */
function ageInDays(iso: string, now: number): number | undefined {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return undefined;
  return Math.max(0, Math.floor((now - at) / DAY));
}

/**
 * Sessions worth offering for content deletion: active personal conversations
 * at least {@link RESUME_SUGGESTION_MIN_AGE_DAYS} days old that are old, large
 * or long. Archived rows belong to the archived view, pinned rows are an
 * explicit "keep", and IM conversations are not personal coding sessions, so
 * none of those are suggested. Order is largest first (most space freed), then
 * oldest, then longest, with the stable history id as the last tiebreak.
 */
export function resumeCleanupSuggestions(
  entries: readonly SessionHistoryEntry[],
  now: number = Date.now(),
  limit: number = RESUME_SUGGESTION_LIMIT,
): readonly ResumeCleanupSuggestion[] {
  const suggestions: ResumeCleanupSuggestion[] = [];
  for (const entry of entries) {
    if (entry.status !== "active" || entry.pinned === true || entry.origin !== undefined) continue;
    const ageDays = ageInDays(entry.lastActiveAt, now);
    if (ageDays === undefined || ageDays < RESUME_SUGGESTION_MIN_AGE_DAYS) continue;
    const reasons: ResumeCleanupReason[] = [];
    if (ageDays >= RESUME_SUGGESTION_OLD_DAYS) reasons.push("old");
    if ((entry.sizeBytes ?? 0) >= RESUME_SUGGESTION_LARGE_BYTES) reasons.push("large");
    if (entry.messageCount >= RESUME_SUGGESTION_LONG_MESSAGES) reasons.push("long");
    if (reasons.length === 0) continue;
    suggestions.push({ entry, ageDays, reasons });
  }
  suggestions.sort((a, b) => {
    const bySize = (b.entry.sizeBytes ?? 0) - (a.entry.sizeBytes ?? 0);
    if (bySize !== 0) return bySize;
    if (a.ageDays !== b.ageDays) return b.ageDays - a.ageDays;
    if (a.entry.messageCount !== b.entry.messageCount) return b.entry.messageCount - a.entry.messageCount;
    return String(a.entry.historyId).localeCompare(String(b.entry.historyId));
  });
  return suggestions.slice(0, Math.max(0, limit));
}

const SIZE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/**
 * Human transcript size for a suggestion row: `B`/`KB`/`MB`/`GB`, with one
 * fractional digit below ten in the larger units. Locale only formats the
 * number; the unit stays the shared binary short form.
 */
export function formatResumeSize(bytes: number, locale: string): string {
  const value = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  let unit = 0;
  let scaled = value;
  while (scaled >= 1024 && unit < SIZE_UNITS.length - 1) {
    scaled /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || scaled >= 100 ? 0 : 1;
  let number: string;
  try {
    number = new Intl.NumberFormat(locale, {
      maximumFractionDigits: digits,
      minimumFractionDigits: 0,
    }).format(scaled);
  } catch {
    number = scaled.toFixed(digits);
  }
  return `${number} ${SIZE_UNITS[unit]}`;
}

/**
 * Delete one conversation's content through `session.delete`. The default
 * request keeps the recorded usage; `purgeUsage: true` is the separate
 * advanced erase. The caller always confirms first and the Host requires a
 * fresh step-up from a remote caller for the purge variant.
 */
export async function deleteResumeSession(
  client: PagesClient,
  entry: SessionHistoryEntry,
  options: { readonly purgeUsage: boolean },
): Promise<void> {
  const handle = await client.command("session.delete", {
    threadId: entry.threadId,
    ...(options.purgeUsage ? { purgeUsage: true } : {}),
  });
  await waitReceipt<ConfigWriteResult>(client, handle.requestId);
}
