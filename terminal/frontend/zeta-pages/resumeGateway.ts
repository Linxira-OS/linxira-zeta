/**
 * Resume page data: session history rows and one read-only transcript page.
 *
 * `history.list` is the only history read model the pages bundle consumes; the
 * Host owns IM/hidden/archived filtering, the newest-first ordering and the
 * path-free row shape. Every row this module returns is one the Host sent — a
 * malformed row is dropped, never repaired from a guessed field, and a listing
 * that is not `{ entries, total }` is an error rather than an empty list.
 *
 * `conversation.open` is read-only: it reads the same transcript page the
 * session family serves and never selects, prompts, steers or mutates.
 */
import type {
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
  return {
    historyId: historyId as SessionHistoryEntry["historyId"],
    threadId: threadId as SessionHistoryEntry["threadId"],
    environmentId: environmentId as SessionHistoryEntry["environmentId"],
    startedAt,
    lastActiveAt,
    messageCount: Math.trunc(messageCount),
    status: entryStatus,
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
