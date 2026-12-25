/**
 * `/resume` — the hosted session Resume page for phones, tablets and any
 * browser WebView.
 *
 * It is a read-only listing of the same history the Host already serves to
 * Team Home (`history.list`): active sessions newest-first by default, with a
 * search filter, an archived view and Show-hidden. Selecting a row reads its
 * latest transcript page through `conversation.open`; the page never prompts,
 * steers, resumes or deletes, so opening it cannot change a running session.
 *
 * The page is the mobile face of the bundle: at 360–430 px the row meta wraps,
 * the filter controls wrap into rows instead of a horizontal scroll, and the
 * transcript panel becomes full-width beneath the list.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PagesClient, SessionHistoryEntry, SessionId } from "@linxiraos/pages-contract";
import { hostErrorMessage } from "./hostError";
import { useHostInvalidation } from "./hostEvents";
import { useI18n } from "./i18n";
import {
  filterResumeEntries,
  groupResumeEntries,
  loadResumeHistory,
  loadResumeTranscript,
  relativeTimeParts,
  resumeEntryTitle,
  resumeTaskText,
  sortResumeEntries,
  type ResumeTranscript,
} from "./resumeGateway";
import "./styles/resume.css";

type ResumeStatus = "active" | "archived";

/**
 * Host bridge message for the embeddable agent rail. The rail is read-only:
 * the embedding shell owns opening/focusing the agent, so the message carries
 * only the ids that identify the session.
 */
export const AGENT_OPEN_MESSAGE = "zeta.pages.agent-open" as const;

export interface AgentOpenMessage {
  readonly type: typeof AGENT_OPEN_MESSAGE;
  readonly sessionId: string;
  readonly historyId: string;
}

export function agentOpenMessage(entry: SessionHistoryEntry): AgentOpenMessage {
  return { type: AGENT_OPEN_MESSAGE, sessionId: String(entry.sessionId), historyId: String(entry.historyId) };
}

/**
 * The origin an embedded rail posts to. Only an explicit `*` allows any
 * parent; an invalid `hostOrigin` falls back to this page's own origin so a
 * cross-origin parent never receives session ids by accident.
 */
export function railTargetOrigin(hostOrigin: string | null | undefined, selfOrigin: string): string {
  const raw = hostOrigin?.trim() ?? "";
  if (raw === "*") return "*";
  if (raw === "") return selfOrigin;
  try {
    const url = new URL(raw);
    return url.origin === "null" ? selfOrigin : url.origin;
  } catch {
    return selfOrigin;
  }
}

/** Rail row activation: hand the session to the embedding shell, or leave the rail for the page. */
export function openAgentFromRail(entry: SessionHistoryEntry): void {
  if (window.parent === window) {
    const url = new URL(window.location.href);
    url.searchParams.delete("embed");
    url.searchParams.delete("hostOrigin");
    window.location.assign(url);
    return;
  }
  const target = railTargetOrigin(new URLSearchParams(window.location.search).get("hostOrigin"), window.location.origin);
  window.parent.postMessage(agentOpenMessage(entry), target);
}

function formatRelative(iso: string, locale: string, t: (key: string, vars?: Record<string, string | number>) => string): string {
  const parts = relativeTimeParts(iso);
  if (parts === undefined) return t("resumePage.time.unknown");
  switch (parts.unit) {
    case "now":
      return t("resumePage.time.now");
    case "minute":
      return t("resumePage.time.minutes", { count: parts.value });
    case "hour":
      return t("resumePage.time.hours", { count: parts.value });
    case "day":
      return t("resumePage.time.days", { count: parts.value });
    default:
      // A date older than a week is clearer as a real localized date.
      return new Date(parts.value).toLocaleDateString(locale, { month: "short", day: "numeric" });
  }
}

function messageCountLabel(count: number, t: (key: string, vars?: Record<string, string | number>) => string): string {
  return count === 1 ? t("resumePage.messageCountOne") : t("resumePage.messageCount", { count });
}

export interface ResumeRowProps {
  readonly entry: SessionHistoryEntry;
  readonly selected: boolean;
  readonly locale: string;
  readonly onSelect: (entry: SessionHistoryEntry) => void;
}

/** One row; a real button so the whole row is the touch target. */
export function ResumeRow({ entry, selected, locale, onSelect }: ResumeRowProps) {
  const { t } = useI18n();
  const title = resumeEntryTitle(entry);
  const task = resumeTaskText(entry);
  return (
    <li>
      <button
        type="button"
        className={selected ? "resume-row is-selected" : "resume-row"}
        aria-current={selected ? "true" : undefined}
        data-history-id={String(entry.historyId)}
        onClick={() => onSelect(entry)}
      >
        <span className="resume-row-title">{title ?? t("resumePage.untitled")}</span>
        {task !== undefined && task !== title ? <span className="resume-row-task">{task}</span> : null}
        <span className="resume-row-meta">
          <span className="resume-row-count">{messageCountLabel(entry.messageCount, t)}</span>
          <time className="resume-row-time" dateTime={entry.lastActiveAt}>
            {formatRelative(entry.lastActiveAt, locale, t)}
          </time>
          {entry.status === "archived" ? <span className="chip gray xs">{t("resumePage.archived")}</span> : null}
          {entry.origin?.kind === "im" ? <span className="chip outline xs">{t("resumePage.im")}</span> : null}
        </span>
      </button>
    </li>
  );
}

export interface ResumeTranscriptPanelProps {
  readonly entry: SessionHistoryEntry;
  readonly transcript: ResumeTranscript | undefined;
  readonly loading: boolean;
  readonly error: string;
  readonly locale: string;
  readonly onClose: () => void;
}

/** Read-only transcript of the selected row; no composer, no actions. */
export function ResumeTranscriptPanel({
  entry,
  transcript,
  loading,
  error,
  locale,
  onClose,
}: ResumeTranscriptPanelProps) {
  const { t } = useI18n();
  const messages = transcript?.messages ?? [];
  return (
    <section className="resume-detail card" aria-label={t("resumePage.detailLabel")}>
      <header className="resume-detail-head">
        <div className="resume-detail-identity">
          <h2>{resumeEntryTitle(entry) ?? t("resumePage.untitled")}</h2>
          <span className="resume-detail-meta">
            {entry.workspaceName !== undefined ? <span className="mono">{entry.workspaceName}</span> : null}
            <span>{messageCountLabel(entry.messageCount, t)}</span>
            <time dateTime={entry.lastActiveAt}>
              {new Date(entry.lastActiveAt).toLocaleString(locale)}
            </time>
            <span className="chip gray xs">{t(entry.status === "archived" ? "resumePage.archived" : "resumePage.active")}</span>
          </span>
        </div>
        <button type="button" className="btn outline small" onClick={onClose}>
          {t("resumePage.close")}
        </button>
      </header>
      <p className="resume-detail-note">{t("resumePage.readOnlyNote")}</p>
      {error !== "" ? (
        <div className="banner red" role="alert">
          {error}
        </div>
      ) : null}
      {loading && messages.length === 0 ? <div className="resume-detail-empty muted">{t("resumePage.detailLoading")}</div> : null}
      <div className="resume-transcript">
        {messages.map(message => (
          <article key={message.itemId} className={`resume-message role-${message.role}`}>
            <div className="resume-message-meta">
              <span>{t(`resumePage.role.${message.role}`)}</span>
              {message.toolName !== undefined ? <code>{message.toolName}</code> : null}
              {message.createdAt !== undefined ? <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleTimeString(locale)}</time> : null}
            </div>
            {message.text !== "" ? <p>{message.text}</p> : null}
          </article>
        ))}
      </div>
      {!loading && error === "" && messages.length === 0 ? (
        <div className="resume-detail-empty muted">{t("resumePage.detailEmpty")}</div>
      ) : null}
      {transcript?.hasMoreBefore === true ? <p className="resume-detail-more">{t("resumePage.olderEntries")}</p> : null}
    </section>
  );
}

export interface ResumePageViewProps {
  readonly status: ResumeStatus;
  readonly query: string;
  readonly includeHidden: boolean;
  readonly entries: readonly SessionHistoryEntry[];
  readonly total: number;
  readonly loading: boolean;
  readonly error: string;
  readonly selected: SessionHistoryEntry | undefined;
  readonly transcript: ResumeTranscript | undefined;
  readonly transcriptLoading: boolean;
  readonly transcriptError: string;
  readonly locale: string;
  readonly onStatusChange: (status: ResumeStatus) => void;
  readonly onQueryChange: (query: string) => void;
  readonly onToggleHidden: () => void;
  readonly onSelect: (entry: SessionHistoryEntry) => void;
  readonly onCloseDetail: () => void;
  readonly onRefresh: () => void;
  /** `page` is the full `/resume` page; `rail` is the embeddable Agents section. */
  readonly variant?: "page" | "rail";
  /** Rail row activation; the embedding shell opens/focuses the agent. */
  readonly onOpenAgent?: (entry: SessionHistoryEntry) => void;
}

/**
 * Presentational page: every piece of state arrives as a prop so the render
 * tests can drive empty/error/loading/archived/search without a live Host.
 */
export function ResumePageView({
  status,
  query,
  includeHidden,
  entries,
  total,
  loading,
  error,
  selected,
  transcript,
  transcriptLoading,
  transcriptError,
  locale,
  onStatusChange,
  onQueryChange,
  onToggleHidden,
  onSelect,
  onCloseDetail,
  onRefresh,
  variant = "page",
  onOpenAgent,
}: ResumePageViewProps) {
  const { t } = useI18n();
  const rail = variant === "rail";
  const displayed = useMemo(() => sortResumeEntries(filterResumeEntries(entries, query)), [entries, query]);
  const groups = useMemo(() => groupResumeEntries(displayed), [displayed]);

  if (entries.length === 0 && loading) {
    return <div className="zp-center muted">{t("resumePage.loading")}</div>;
  }
  if (entries.length === 0 && error !== "") {
    return (
      <div className="zp-center">
        <div className="zp-card">
          <h1>{t("resumePage.loadFailed")}</h1>
          <p className="zp-error">{error}</p>
          <div className="zp-actions">
            <button type="button" className="btn primary" onClick={onRefresh}>
              {t("resumePage.retry")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={rail ? "resume-page is-rail" : "resume-page"}>
      {rail ? null : (
      <header className="resume-head">
        <div className="resume-heading">
          <h1>{t("resumePage.title")}</h1>
          <p className="resume-subtitle">{t("resumePage.subtitle")}</p>
        </div>
        <div className="resume-head-actions">
          <span className="chip gray xs">
            {t("resumePage.count", { shown: displayed.length, total })}
          </span>
          <button type="button" className="btn outline" disabled={loading} onClick={onRefresh}>
            {loading ? t("resumePage.refreshing") : t("resumePage.refresh")}
          </button>
        </div>
      </header>
      )}

      <div className="resume-filters" role="group" aria-label={t("resumePage.filtersLabel")}>
        <label className="zp-field resume-search">
          <span>{t("resumePage.search")}</span>
          <input
            className="zp-input"
            type="search"
            value={query}
            spellCheck={false}
            placeholder={t("resumePage.searchPlaceholder")}
            onChange={event => onQueryChange(event.target.value)}
          />
        </label>
        <div className="resume-toggles">
          <div className="resume-segmented" role="tablist" aria-label={t("resumePage.statusLabel")}>
            <button
              type="button"
              role="tab"
              aria-selected={status === "active"}
              className={status === "active" ? "resume-segment is-on" : "resume-segment"}
              onClick={() => onStatusChange("active")}
            >
              {t("resumePage.activeTab")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={status === "archived"}
              className={status === "archived" ? "resume-segment is-on" : "resume-segment"}
              onClick={() => onStatusChange("archived")}
            >
              {t("resumePage.archivedTab")}
            </button>
          </div>
          <label className="resume-check">
            <input type="checkbox" checked={includeHidden} onChange={onToggleHidden} />
            <span>{t("resumePage.showHidden")}</span>
          </label>
        </div>
      </div>

      {rail ? (
        <div className="resume-rail-meta">
          <span className="chip gray xs">{t("resumePage.count", { shown: displayed.length, total })}</span>
          <button type="button" className="btn outline small" disabled={loading} onClick={onRefresh}>
            {loading ? t("resumePage.refreshing") : t("resumePage.refresh")}
          </button>
        </div>
      ) : null}

      {error !== "" ? (
        <div className="banner red" role="alert">
          {error}
        </div>
      ) : null}

      <div className={rail ? "resume-body is-rail" : selected === undefined ? "resume-body" : "resume-body has-detail"}>
        <section className="resume-list-pane" aria-label={t("resumePage.listLabel")}>
          {displayed.length === 0 ? (
            <div className="resume-empty muted">
              {entries.length === 0
                ? status === "archived"
                  ? t("resumePage.emptyArchived")
                  : t("resumePage.emptyActive")
                : t("resumePage.emptySearch", { query: query.trim() })}
            </div>
          ) : (
            groups.map(group => (
              <section key={group.name ?? ""} className="resume-group">
                {group.name !== undefined ? <h2 className="resume-group-title">{group.name}</h2> : null}
                <ul className="resume-rows">
                  {group.entries.map(entry => (
                    <ResumeRow
                      key={String(entry.historyId)}
                      entry={entry}
                      selected={selected?.historyId === entry.historyId}
                      locale={locale}
                      onSelect={rail ? (onOpenAgent ?? onSelect) : onSelect}
                    />
                  ))}
                </ul>
              </section>
            ))
          )}
        </section>
        {!rail && selected !== undefined ? (
          <ResumeTranscriptPanel
            entry={selected}
            transcript={transcript}
            loading={transcriptLoading}
            error={transcriptError}
            locale={locale}
            onClose={onCloseDetail}
          />
        ) : null}
      </div>
    </div>
  );
}

/** Stateful `/resume` page wired to the Pages client. */
export function ResumePage({
  client,
  variant = "page",
  onOpenAgent,
}: {
  readonly client: PagesClient;
  /** `rail` renders the embeddable Agents section (`?embed=rail`). */
  readonly variant?: "page" | "rail";
  readonly onOpenAgent?: (entry: SessionHistoryEntry) => void;
}) {
  const { t, locale } = useI18n();
  const [status, setStatus] = useState<ResumeStatus>("active");
  const [query, setQuery] = useState("");
  const [includeHidden, setIncludeHidden] = useState(false);
  const [entries, setEntries] = useState<readonly SessionHistoryEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // Only the id is stored; the row is re-derived so a refresh can never leave a
  // stale entry (renamed, archived or deleted) rendered as current.
  const [selectedId, setSelectedId] = useState<SessionHistoryEntry["historyId"] | undefined>();
  const [transcript, setTranscript] = useState<ResumeTranscript | undefined>();
  const [transcriptLoading, setTranscriptLoading] = useState(false);
  const [transcriptError, setTranscriptError] = useState("");
  const loadToken = useRef(0);

  const load = useCallback(
    async (quiet = false) => {
      const token = ++loadToken.current;
      if (!quiet) setLoading(true);
      setError("");
      try {
        const history = await loadResumeHistory(client, { status, includeHidden });
        if (token !== loadToken.current) return;
        setEntries(history.entries);
        setTotal(history.total);
      } catch (cause) {
        if (token !== loadToken.current) return;
        setEntries([]);
        setTotal(0);
        // The Host's own sentence, never a generic "failed to load".
        setError(hostErrorMessage(cause, t("resumePage.loadFailed")));
      } finally {
        if (token === loadToken.current) setLoading(false);
      }
    },
    [client, includeHidden, status, t],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useHostInvalidation(client, () => {
    void load(true);
  });

  const selected = useMemo(
    () => (selectedId === undefined ? undefined : entries.find(entry => entry.historyId === selectedId)),
    [entries, selectedId],
  );
  const sessionId = selected?.sessionId;
  const selectedHistoryId = selected?.historyId;

  useEffect(() => {
    if (sessionId === undefined) {
      setTranscript(undefined);
      setTranscriptError("");
      setTranscriptLoading(false);
      return;
    }
    let live = true;
    setTranscript(undefined);
    setTranscriptError("");
    setTranscriptLoading(true);
    void (async () => {
      try {
        const page = await loadResumeTranscript(client, sessionId as SessionId);
        if (live) setTranscript(page);
      } catch (cause) {
        if (live) setTranscriptError(hostErrorMessage(cause, t("resumePage.transcriptError")));
      } finally {
        if (live) setTranscriptLoading(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [client, sessionId, selectedHistoryId, t]);

  const rail = variant === "rail";
  const select = useCallback(
    (entry: SessionHistoryEntry) => {
      if (rail && onOpenAgent !== undefined) {
        onOpenAgent(entry);
        return;
      }
      setSelectedId(current => (current === entry.historyId ? undefined : entry.historyId));
    },
    [onOpenAgent, rail],
  );

  return (
    <ResumePageView
      status={status}
      query={query}
      includeHidden={includeHidden}
      entries={entries}
      total={total}
      loading={loading}
      error={error}
      selected={selected}
      transcript={transcript}
      transcriptLoading={transcriptLoading}
      transcriptError={transcriptError}
      locale={locale}
      onStatusChange={next => {
        setStatus(next);
        setSelectedId(undefined);
      }}
      onQueryChange={setQuery}
      onToggleHidden={() => setIncludeHidden(current => !current)}
      onSelect={select}
      onOpenAgent={onOpenAgent}
      onCloseDetail={() => setSelectedId(undefined)}
      onRefresh={() => void load()}
      variant={variant}
    />
  );
}
