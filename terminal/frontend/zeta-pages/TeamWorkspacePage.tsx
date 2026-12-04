/**
 * Studio Team workspace: onboarding, overview, tasks, rooms, and the real
 * relationship graph. This is the page the **Team** navigation route opens; its
 * Graph tab embeds the existing relationship graph. Every action names a
 * registered `teamId`; the Host resolves the root. Only a brand-new bootstrap
 * carries a root path, because a Team has to be created somewhere.
 *
 * Local single-user collaboration: there are no accounts, passwords, tokens,
 * or auth checks here. A member id is a Team row, not a credential.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type {
  StudioClient,
  TeamBootstrapMode,
  TeamBootstrapPlanResult,
  TeamBootstrapRunStatus,
  TeamBootstrapRunSummary,
  TeamBootstrapStepStatus,
  TeamPlanView,
  TeamDoctorSummary,
  TeamRoomKind,
  TeamRoomView,
  TeamSummary,
  TeamTaskStatus,
  TeamTaskView,
  TeamWorkspaceReadModel,
  TeamWorkspaceTask,
} from "@linxiraos/studio-contract";
import { TeamPage } from "./TeamPage";
import { TeamImChatPane } from "./TeamImChatPane";
import { loadImChatCandidates, type ImChatCandidate } from "./teamImChatGateway";
import { hostErrorMessage, waitReceipt } from "./hostError";
import { useI18n, type Translate } from "./i18n";
import {
  applyTaskView,
  applyWorkspaceReadModel,
  bootstrapProgress,
  lastRoomSeq,
  memberOptions,
  mergeRoomEvents,
  onboardingInput,
  teamLeaseInfo,
  teamTaskActions,
  type OnboardingDraft,
  type TeamTaskAction,
} from "./teamWorkspaceModel";
import "./TeamWorkspacePage.css";

type Tab = "overview" | "onboarding" | "tasks" | "rooms" | "board" | "calendar" | "mail" | "graph" | "im";

const TAB_EMOJI: Record<Tab, string> = {
	overview: "🧭",
	onboarding: "🚀",
	tasks: "📋",
	rooms: "💬",
	board: "📌",
	calendar: "📅",
	mail: "📬",
	graph: "🕸",
	im: "✉️",
};

const TASK_STATUSES: ReadonlyArray<TeamTaskStatus> = ["pending", "claimed", "review", "done", "cancelled"];



type CopyKey =
  | "title"
  | "subtitle"
  | "loading"
  | "noTeams"
  | "refresh"
  | "doctor"
  | "healthy"
  | "errors"
  | "warnings"
  | "overview"
  | "onboarding"
  | "existingTeamHint"
  | "stepKindInitTeam"
  | "stepKindAddPm"
  | "stepKindAddRepoClone"
  | "stepKindAddRepoLink"
  | "stepKindBindRepo"
  | "stepKindAddEngineer"
  | "stepKindCreateRoom"
  | "adoptExisting"
  | "adoptExistingHint"
  | "rollbackOnFailure"
  | "pmListHint"
  | "repoListHint"
  | "engineerListHint"
  | "roomListHint"
  | "rootHint"
  | "tasks"
  | "rooms"
  | "board"
  | "calendar"
  | "mail"
  | "graph"
  | "im"
  | "imBoundary"
  | "team"
  | "personas"
  | "noPersonas"
  | "teamPlan"
  | "noTeamPlan"
  | "submitPlan"
  | "approvePlan"
  | "rejectPlan"
  | "startPlan"
  | "completePlan"
  | "cancelPlan"
  | "planReason"
  | "pms"
  | "engineers"
  | "repos"
  | "bindingsCount"
  | "roomsCount"
  | "tasksCount"
  | "boardEmpty"
  | "boardError"
  | "calendarEmpty"
  | "calendarError"
  | "mailEmpty"
  | "mailError"
  | "runs"
  | "plan"
  | "apply"
  | "resume"
  | "rollback"
  | "name"
  | "root"
  | "displayName"
  | "pmList"
  | "repoList"
  | "engineerList"
  | "roomList"
  | "steps"
  | "preflight"
  | "addPm"
  | "bindRepo"
  | "addEngineer"
  | "pm"
  | "repo"
  | "engineer"
  | "execution"
  | "modeNormal"
  | "modeVibe"
  | "roomKindCoordination"
  | "roomKindPm"
  | "roomKindRoom"
  | "leaseLive"
  | "leaseExpired"
  | "taskStatusPending"
  | "taskStatusClaimed"
  | "taskStatusReview"
  | "taskStatusDone"
  | "taskStatusCancelled"
  | "planStatusDraft"
  | "planStatusAwaitingApproval"
  | "planStatusApproved"
  | "planStatusRejected"
  | "planStatusInProgress"
  | "planStatusDone"
  | "planStatusCancelled"
  | "runStatusPlanned"
  | "runStatusRunning"
  | "runStatusDone"
  | "runStatusFailed"
  | "runStatusCompensated"
  | "runStatusRolledBack"
  | "stepStatusPlanned"
  | "stepStatusRunning"
  | "stepStatusDone"
  | "stepStatusFailed"
  | "stepStatusCompensated"
  | "bootstrapModeTeam"
  | "bootstrapModeEngineer"
  | "planMeta"
  | "taskKey"
  | "taskTitle"
  | "body"
  | "assignee"
  | "createTask"
  | "status"
  | "lease"
  | "owner"
  | "none"
  | "live"
  | "expired"
  | "claim"
  | "renew"
  | "release"
  | "submit"
  | "approve"
  | "reject"
  | "cancel"
  | "assign"
  | "comment"
  | "leaseSeconds"
  | "reason"
  | "events"
  | "createRoom"
  | "directMessage"
  | "target"
  | "openDm"
  | "kind"
  | "members"
  | "addMember"
  | "remove"
  | "setKind"
  | "post"
  | "sender"
  | "subscribe"
  | "ack"
  | "acceptedThrough"
  | "readThrough"
  | "all"
  | "emptyTasks"
  | "emptyRooms"
  | "emptyEvents"
  | "offlineNote"
  | "error";

type Copy = Record<CopyKey, string>;

/** Every workspace label is a `teamWorkspace.*` key in the terminal dictionary. */
function buildCopy(t: Translate): Copy {
	return new Proxy({} as Copy, {
		get: (_target, key: string) => t(`teamWorkspace.${key}`),
	});
}

function formatTime(seconds: number, locale: string): string {
  if (!seconds) return "—";
  return new Date(seconds * 1000).toLocaleString(locale);
}

function roomKindKey(kind: TeamRoomKind): CopyKey {
  return kind === "coordination" ? "roomKindCoordination" : kind === "pm" ? "roomKindPm" : "roomKindRoom";
}

function taskStatusKey(status: TeamTaskStatus): CopyKey {
  switch (status) {
    case "pending":
      return "taskStatusPending";
    case "claimed":
      return "taskStatusClaimed";
    case "review":
      return "taskStatusReview";
    case "done":
      return "taskStatusDone";
    case "cancelled":
      return "taskStatusCancelled";
  }
}

function planStatusKey(status: TeamPlanView["status"]): CopyKey {
  switch (status) {
    case "draft":
      return "planStatusDraft";
    case "awaiting_approval":
      return "planStatusAwaitingApproval";
    case "approved":
      return "planStatusApproved";
    case "rejected":
      return "planStatusRejected";
    case "in_progress":
      return "planStatusInProgress";
    case "done":
      return "planStatusDone";
    case "cancelled":
      return "planStatusCancelled";
  }
}

function bootstrapRunStatusKey(status: TeamBootstrapRunStatus): CopyKey {
  switch (status) {
    case "planned":
      return "runStatusPlanned";
    case "running":
      return "runStatusRunning";
    case "done":
      return "runStatusDone";
    case "failed":
      return "runStatusFailed";
    case "compensated":
      return "runStatusCompensated";
    case "rolled_back":
      return "runStatusRolledBack";
  }
}

function bootstrapStepStatusKey(status: TeamBootstrapStepStatus): CopyKey {
  switch (status) {
    case "planned":
      return "stepStatusPlanned";
    case "running":
      return "stepStatusRunning";
    case "done":
      return "stepStatusDone";
    case "failed":
      return "stepStatusFailed";
    case "compensated":
      return "stepStatusCompensated";
  }
}

function bootstrapModeKey(mode: TeamBootstrapMode): CopyKey {
  return mode === "team" ? "bootstrapModeTeam" : "bootstrapModeEngineer";
}

function formatLease(task: TeamWorkspaceTask, locale: string, copy: Copy): string {
  const info = teamLeaseInfo(task, Math.floor(Date.now() / 1000));
  if (info.state === "none") return "—";
  const state = info.state === "live" ? copy.leaseLive : copy.leaseExpired;
  return `${state} · ${formatTime(task.leaseExpiresAt ?? 0, locale)}${
    info.state === "live" ? ` (${info.remainingSeconds}s)` : ""
  }`;
}

function stepKindKey(kind: string): CopyKey | undefined {
  switch (kind) {
    case "init-team":
      return "stepKindInitTeam";
    case "add-pm":
      return "stepKindAddPm";
    case "add-repo-clone":
      return "stepKindAddRepoClone";
    case "add-repo-link":
      return "stepKindAddRepoLink";
    case "bind-repo":
      return "stepKindBindRepo";
    case "add-engineer":
      return "stepKindAddEngineer";
    case "create-room":
      return "stepKindCreateRoom";
    default:
      return undefined;
  }
}

function statusClass(status: string): string {
  return `tw-status tw-status-${status}`;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="tw-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function Select({
  value,
  onChange,
  children,
}: {
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <select className="tw-select" value={value} onChange={event => onChange(event.target.value)}>
      {children}
    </select>
  );
}

/** A command completed with a full workspace snapshot instead of a deferred receipt. */
function isWorkspaceReadModel(value: unknown): value is TeamWorkspaceReadModel {
  return typeof value === "object" && value !== null && "team" in value && "tasks" in value && "taskPage" in value;
}

/** A task command's compact result. */
function isTaskView(value: unknown): value is TeamTaskView {
  return typeof value === "object" && value !== null && "task" in value && "events" in value;
}

function isBootstrapResult(
  value: unknown,
): value is { readonly run: TeamBootstrapRunSummary; readonly doctor?: TeamDoctorSummary } {
  return typeof value === "object" && value !== null && "run" in value && "doctor" in value;
}

export function TeamWorkspacePage({
  client,
  initialTeamId,
  initialTab,
  imChat,
  imCandidates,
}: {
  client: StudioClient;
  /** Existing Team selected by the host route; omit to use the first registered Team. */
  initialTeamId?: string;
  /** Route entry: `/im` opens the IM chat tab instead of the overview. */
  initialTab?: Tab;
  /**
   * Optional IM Chat subpage override. The default pane reads the IM selector
   * candidates and the canonical gateway transcript; it never copies a
   * transcript.
   */
  imChat?: ReactNode;
  /** Injected IM selector rows; when omitted the pane reads `/api/im/sessions`. */
  imCandidates?: readonly ImChatCandidate[];
}) {
  const { t, resolvedLanguage } = useI18n();
  /** Emoji tab prefixes are the Studio default; no per-page settings store here. */
  const emojiLabels = true;
  const copy = useMemo(() => buildCopy(t), [t]);
  const [teams, setTeams] = useState<TeamSummary[]>([]);
  const [teamId, setTeamId] = useState(initialTeamId ?? "");
  const [workspace, setWorkspace] = useState<TeamWorkspaceReadModel | undefined>();
  const workspaceRef = useRef<TeamWorkspaceReadModel | undefined>(undefined);
  workspaceRef.current = workspace;
  const [doctor, setDoctor] = useState<TeamDoctorSummary | undefined>();
  const [doctorBusy, setDoctorBusy] = useState(false);
  const [tab, setTab] = useState<Tab>(initialTab ?? "overview");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [nonce, setNonce] = useState(0);
  const [fetchedCandidates, setFetchedCandidates] = useState<ImChatCandidate[] | undefined>();
  const [imLoading, setImLoading] = useState(false);
  const [imError, setImError] = useState("");

  const reload = useCallback(() => setNonce(value => value + 1), []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const result = await client.query("team.list", {});
        if (!active) return;
        setTeams([...result.teams]);
        setTeamId(current => current || initialTeamId || result.teams[0]?.id || "");
        // IM chat is a gateway surface, not a Team DB row: a direct /im link
        // must stay on IM even when no Team is registered yet.
        if (result.teams.length === 0 && initialTab !== "im") setTab("onboarding");
        setError("");
      } catch (cause) {
        if (active) setError(hostErrorMessage(cause, copy.error));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [client, initialTeamId, initialTab, nonce, copy.error]);

  useEffect(() => {
    if (!teamId) {
      setWorkspace(undefined);
      return;
    }
    let active = true;
    void (async () => {
      setLoading(true);
      try {
        const read = await client.query("team.read", { teamId });
        if (!active) return;
        setWorkspace(read);
        setError("");
      } catch (cause) {
        if (active) setError(hostErrorMessage(cause, copy.error));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [client, teamId, nonce, copy.error]);

  // Doctor is heavy by design (filesystem + Git validation): it is loaded only
  // when the Overview panel is actually open and served from a row cache. The
  // panel's refresh button is the explicit full re-run.
  useEffect(() => {
    if (tab !== "overview" || !teamId) return;
    let active = true;
    void client
      .query("team.doctor", { teamId })
      .then(report => {
        if (active) setDoctor(report);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [client, teamId, tab, nonce]);

  const refreshDoctor = useCallback(
    async (force: boolean) => {
      if (!teamId) return;
      setDoctorBusy(true);
      try {
        const report = await client.query("team.doctor", {
          teamId,
          ...(force ? { refresh: true } : {}),
        });
        setDoctor(report);
      } catch (cause) {
        setError(hostErrorMessage(cause, copy.error));
      } finally {
        setDoctorBusy(false);
      }
    },
    [client, teamId, copy.error],
  );

  const loadMoreTasks = useCallback(async () => {
    const current = workspaceRef.current;
    const cursor = current?.taskPage.nextCursor;
    if (!teamId || !cursor) return;
    const next = await client.query("team.read", { teamId, taskCursor: cursor });
    setWorkspace(previous => (previous ? applyWorkspaceReadModel(previous, next) : next));
  }, [client, teamId]);

  // The IM tab reads the IM backend selector only while it is open. An
  // injected list (tests/integration) wins; an absent route is reported, not
  // replaced with a locally derived selector.
  useEffect(() => {
    if (tab !== "im" || imChat !== undefined || imCandidates !== undefined) return;
    let active = true;
    setImLoading(true);
    setImError("");
    const load = async () => {
      try {
        const rows = await loadImChatCandidates();
        if (!active) return;
        setFetchedCandidates(rows);
        setImError("");
      } catch (cause) {
        // Keep the last honest list visible; the error names the read failure.
        if (active) setImError(hostErrorMessage(cause, copy.error));
      } finally {
        if (active) setImLoading(false);
      }
    };
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [tab, imChat, imCandidates, nonce, copy.error]);

  const perform = useCallback(
    async (action: () => Promise<unknown>, ok: string) => {
      setBusy(true);
      setError("");
      try {
        const result = await action();
        setNotice(ok);
        // Mutations already read the rows they changed. Apply that result
        // instead of issuing a second full read (and never touch doctor here).
        if (isWorkspaceReadModel(result)) {
          setWorkspace(current => applyWorkspaceReadModel(current, result));
          return;
        }
        if (isTaskView(result)) {
          const applied = applyTaskView(workspaceRef.current, result);
          if (applied) {
            setWorkspace(applied);
            return;
          }
        }
        if (isBootstrapResult(result) && result.doctor) setDoctor(result.doctor);
        reload();
      } catch (cause) {
        setError(hostErrorMessage(cause, copy.error));
      } finally {
        setBusy(false);
      }
    },
    [copy.error, reload],
  );

  const labelFor = useCallback(
    (agentId: string | null) => {
      if (!agentId) return copy.none;
      const pm = workspace?.pms.find(row => row.id === agentId);
      if (pm) return pm.name;
      const engineer = workspace?.engineers.find(row => row.id === agentId);
      if (engineer) return engineer.name;
      return agentId;
    },
    [workspace, copy.none],
  );

  if (loading && !workspace && teams.length === 0) {
    return (
      <div className="team-workspace-page page-wide">
        <div className="tw-empty">{copy.loading}</div>
      </div>
    );
  }

  const errorCount = doctor?.checks.filter(check => !check.ok && check.level === "error").length ?? 0;
  const warningCount = doctor?.checks.filter(check => !check.ok && check.level === "warning").length ?? 0;

  return (
    <div className="team-workspace-page page-wide">
      <aside className="tw-rail" aria-label={copy.title}>
        <section className="tw-rail-section">
          <h3>{copy.title}</h3>
          <div className="tw-rail-list">
            {teams.length > 0 ? teams.map(team => (
              <button
                key={team.id}
                type="button"
                aria-pressed={teamId === team.id}
                className={`tw-rail-item${teamId === team.id ? " active" : ""}`}
                onClick={() => setTeamId(team.id)}
              >
                {team.name}
              </button>
            )) : <p className="tw-rail-empty">{copy.noTeams}</p>}
          </div>
        </section>
        {workspace ? <>
          <section className="tw-rail-section">
            <h3>{copy.personas}</h3>
            {workspace.personas.length > 0 ? (
              <ul className="tw-rail-plain">
                {workspace.personas.map(persona => <li key={persona.id}>{persona.name} <span className="tw-rail-meta">{persona.role}</span></li>)}
              </ul>
            ) : <p className="tw-rail-empty">{copy.noPersonas}</p>}
          </section>
          <section className="tw-rail-section">
            <h3>{copy.pms}</h3>
            <ul className="tw-rail-plain">
              {workspace.pms.map(pm => <li key={pm.id}>{pm.name}</li>)}
            </ul>
          </section>
          <section className="tw-rail-section">
            <h3>{copy.engineers}</h3>
            <ul className="tw-rail-plain">
              {workspace.engineers.map(engineer => <li key={engineer.id}>{engineer.name}</li>)}
            </ul>
          </section>
          <section className="tw-rail-section">
            <h3>{copy.roomsCount}</h3>
            <div className="tw-rail-list">
              {workspace.rooms.map(room => (
                <button key={room.id} type="button" className="tw-rail-item" onClick={() => setTab("rooms")}>
                  #{room.name}
                </button>
              ))}
            </div>
          </section>
        </> : null}
      </aside>
      <header className="tw-head">
        <div>
          <h2 className="tw-title">
            {copy.title}
            {doctor ? (
              <span className={`tw-doctor ${doctor.ok ? "ok" : "fail"}`}>
                {copy.doctor}: {doctor.ok ? copy.healthy : `${errorCount} ${copy.errors}`}
                {warningCount > 0 ? ` · ${warningCount} ${copy.warnings}` : ""}
              </span>
            ) : null}
          </h2>
          <p className="tw-subtitle">{copy.subtitle}</p>
        </div>
        <div className="tw-head-actions">
          <button
            type="button"
            className="tw-button"
            onClick={() => {
              reload();
              if (tab === "overview") void refreshDoctor(true);
            }}
            disabled={busy}
          >
            {copy.refresh}
          </button>
        </div>
      </header>

      {error ? <div className="tw-banner error">{error}</div> : null}
      {notice ? <div className="tw-banner ok">{notice}</div> : null}

      <nav className="tw-tabs" aria-label={copy.team}>
				{(["overview", "onboarding", "tasks", "rooms", "board", "calendar", "mail", "graph"] as const).map(id => (
          <button
            key={id}
            type="button"
            className={`tw-tab${tab === id ? " active" : ""}`}
            onClick={() => setTab(id)}
          >
            {emojiLabels ? `${TAB_EMOJI[id]} ` : ""}
            {copy[id === "overview" ? "overview" : id === "onboarding" ? "onboarding" : id]}
          </button>
        ))}
				<button type="button" className={`tw-tab${tab === "im" ? " active" : ""}`} onClick={() => setTab("im")}>
          {emojiLabels ? `${TAB_EMOJI.im} ` : ""}
          {copy.im}
        </button>
      </nav>

      {tab === "graph" ? (
        workspace ? (
          <TeamPage client={client} />
        ) : (
          <div className="tw-empty">{error || copy.loading}</div>
        )
      ) : tab === "im" ? (
        <div className="tw-body" key={workspace?.team.id ?? "im"}>
          <p className="tw-hint">{copy.imBoundary}</p>
          {imError ? <div className="tw-banner error">{imError}</div> : null}
					{imChat ?? <TeamImChatPane candidates={imCandidates ?? fetchedCandidates} loading={imLoading} />}
        </div>
      ) : !workspace ? (
        error ? (
          <section className="tw-empty">
            <h3>{copy.error}</h3>
            <p className="tw-hint">{error}</p>
            <button type="button" className="tw-button" onClick={reload} disabled={busy}>
              {copy.refresh}
            </button>
          </section>
        ) : teams.length === 0 ? (
          <section className="tw-empty">
            <h3>{copy.noTeams}</h3>
            <OnboardingPanel
              client={client}
              copy={copy}
              busy={busy}
              perform={perform}
              onDone={result => {
                if (result?.run.teamId) setTeamId(result.run.teamId);
                reload();
              }}
              runs={[]}
            />
          </section>
        ) : (
          <div className="tw-empty">{copy.loading}</div>
        )
      ) : (
        <div className="tw-body" key={workspace.team.id}>
          {tab === "overview" ? (
            <OverviewTab
              client={client}
              copy={copy}
              workspace={workspace}
              {...(doctor === undefined ? {} : { doctor })}
              doctorBusy={doctorBusy}
              onRefreshDoctor={() => void refreshDoctor(true)}
              busy={busy}
              perform={perform}
            />
          ) : null}
          {tab === "onboarding" ? (
            <OnboardingPanel
              client={client}
              copy={copy}
              busy={busy}
              perform={perform}
              onDone={result => {
                if (result?.run.teamId) setTeamId(result.run.teamId);
                reload();
              }}
              runs={workspace.bootstrapRuns}
              existingTeam
            />
          ) : null}
          {tab === "tasks" ? (
            <TasksTab
              client={client}
              copy={copy}
              workspace={workspace}
              busy={busy}
              perform={perform}
              labelFor={labelFor}
              locale={resolvedLanguage}
              onLoadMore={loadMoreTasks}
            />
          ) : null}
          {tab === "rooms" ? (
            <RoomsTab
              client={client}
              copy={copy}
              workspace={workspace}
              busy={busy}
              perform={perform}
              labelFor={labelFor}
              locale={resolvedLanguage}
              refreshKey={nonce}
            />
          ) : null}
					{tab === "board" ? <BoardTab client={client} teamId={workspace.team.id} copy={copy} /> : null}
					{tab === "calendar" ? <CalendarTab client={client} teamId={workspace.team.id} copy={copy} /> : null}
					{tab === "mail" ? <MailTab client={client} teamId={workspace.team.id} copy={copy} /> : null}
        </div>
      )}
    </div>
  );
}

type BoardColumn = "todo" | "doing" | "done";

interface BoardCardView {
	readonly id: string;
	readonly title: string;
	readonly column: BoardColumn;
	readonly tags: readonly string[];
	readonly assignee: "user" | "agent";
	readonly due: string | null;
	readonly body: string;
}

const BOARD_COLUMNS: ReadonlyArray<{ id: BoardColumn; label: string }> = [
	{ id: "todo", label: "TODO" },
	{ id: "doing", label: "DOING" },
	{ id: "done", label: "DONE" },
];

interface CalendarEventView {
	readonly id: string;
	readonly title: string;
	readonly start: string;
	readonly end?: string;
	readonly allDay: boolean;
	readonly location?: string;
	readonly notes?: string;
	readonly tags?: readonly string[];
}

interface MailView {
	readonly path: string;
	readonly subject: string;
	readonly from: string;
	readonly to: string;
	readonly date: string;
	readonly body: string;
}

function decodeQuotedPrintable(value: string): string {
	return value
		.replaceAll("=\n", "")
		.replace(/=([0-9A-Fa-f]{2})/g, (_match, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

function decodeBase64(value: string): string {
	try {
		const bytes = Uint8Array.from(atob(value.replaceAll(/\s/g, "")), char => char.charCodeAt(0));
		return new TextDecoder().decode(bytes);
	} catch {
		return value;
	}
}

/** Headers + a single text body; multipart bodies use their first text/plain part. */
function parseEml(raw: string): { subject: string; from: string; to: string; date: string; body: string } {
	const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
	const separator = normalized.indexOf("\n\n");
	const headerText = separator < 0 ? normalized : normalized.slice(0, separator);
	const rawBody = separator < 0 ? "" : normalized.slice(separator + 2);
	const unfolded = headerText.replace(/\n[ \t]+/g, " ");
	const headers = new Map<string, string>();
	for (const line of unfolded.split("\n")) {
		const colon = line.indexOf(":");
		if (colon < 0) continue;
		headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
	}
	let body = rawBody;
	const encoding = (headers.get("content-transfer-encoding") ?? "").toLowerCase();
	if (encoding === "quoted-printable") body = decodeQuotedPrintable(body);
	else if (encoding === "base64") body = decodeBase64(body);
	const contentType = headers.get("content-type") ?? "";
	const boundary = /boundary="?([^";]+)"?/i.exec(contentType)?.[1];
	if (boundary && contentType.includes("multipart")) {
		const part = body.split(`--${boundary}`).find(chunk => /content-type:\s*text\/plain/i.test(chunk));
		if (part) {
			const split = part.indexOf("\n\n");
			const partBody = split < 0 ? part : part.slice(split + 2);
			const partEncoding = /content-transfer-encoding:\s*([^\n]+)/i.exec(part)?.[1]?.trim().toLowerCase();
			body =
				partEncoding === "quoted-printable"
					? decodeQuotedPrintable(partBody)
					: partEncoding === "base64"
						? decodeBase64(partBody)
						: partBody;
		}
	}
	return {
		subject: headers.get("subject") ?? "(no subject)",
		from: headers.get("from") ?? "",
		to: headers.get("to") ?? "",
		date: headers.get("date") ?? "",
		body: body.trim(),
	};
}

function MailTab({ client, teamId, copy }: { client: StudioClient; teamId: string; copy: Copy }) {
	const [messages, setMessages] = useState<MailView[]>([]);
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		let active = true;
		setLoading(true);
		setError("");
		void (async () => {
			try {
				const listing = await client.query("team.files.list", { teamId, path: "mail" });
				const files = listing.entries.filter(entry => entry.kind === "file" && entry.name.endsWith(".eml"));
				const rows = await Promise.all(
					files.map(async file => {
						const content = await client.query("team.files.read", { teamId, path: file.path });
						return { path: file.path, ...parseEml(content.content) };
					}),
				);
				if (active) setMessages(rows);
			} catch (cause) {
				if (active) {
					const message = hostErrorMessage(cause, copy.mailError);
					if (message.includes("ENOENT")) setMessages([]);
					else setError(message);
				}
			} finally {
				if (active) setLoading(false);
			}
		})();
		return () => {
			active = false;
		};
	}, [client, teamId, copy.mailError]);

	return (
		<div className="tw-mail-page">
			{error ? <div className="tw-banner error">{error}</div> : null}
			{loading ? <p className="tw-hint">{copy.loading}</p> : null}
			{!loading && !error && messages.length === 0 ? <p className="tw-empty">{copy.mailEmpty}</p> : null}
			<ul className="tw-mail-list">
				{messages.map(message => (
					<li key={message.path} className="tw-mail-message">
						<strong>{message.subject}</strong>
						<p className="tw-hint">
							{message.from}
							{message.to ? ` → ${message.to}` : ""}
							{message.date ? ` · ${message.date}` : ""}
						</p>
						<p className="tw-body-text">{message.body || "—"}</p>
					</li>
				))}
			</ul>
		</div>
	);
}

function CalendarTab({ client, teamId, copy }: { client: StudioClient; teamId: string; copy: Copy }) {
	const [events, setEvents] = useState<CalendarEventView[]>([]);
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		let active = true;
		setLoading(true);
		setError("");
		void (async () => {
			try {
				const listing = await client.query("team.files.list", {
					teamId,
					path: ".zeta/calendar/events",
				});
				const files = listing.entries.filter(entry => entry.kind === "file" && entry.name.endsWith(".json"));
				const rows = await Promise.all(
					files.map(async file => {
						const content = await client.query("team.files.read", { teamId, path: file.path });
						return JSON.parse(content.content) as CalendarEventView;
					}),
				);
				if (active) setEvents(rows);
			} catch (cause) {
				if (active) {
					const message = hostErrorMessage(cause, copy.calendarError);
					if (message.includes("ENOENT")) setEvents([]);
					else setError(message);
				}
			} finally {
				if (active) setLoading(false);
			}
		})();
		return () => {
			active = false;
		};
	}, [client, teamId, copy.calendarError]);

	const sorted = [...events].sort((left, right) => left.start.localeCompare(right.start));

	return (
		<div className="tw-calendar-page">
			{error ? <div className="tw-banner error">{error}</div> : null}
			{loading ? <p className="tw-hint">{copy.loading}</p> : null}
			{!loading && !error && sorted.length === 0 ? <p className="tw-empty">{copy.calendarEmpty}</p> : null}
			<ul className="tw-calendar-list">
				{sorted.map(event => (
					<li key={event.id} className="tw-calendar-event">
						<div className="tw-calendar-date">
							<strong>{event.start}</strong>
							{event.end ? <span className="tw-hint"> → {event.end}</span> : null}
						</div>
						<div>
							<strong>{event.title}</strong>
							{event.allDay ? <span className="tw-hint"> · all day</span> : null}
							{event.location ? <p className="tw-hint">{event.location}</p> : null}
							{event.notes ? <p className="tw-body-text">{event.notes}</p> : null}
						</div>
					</li>
				))}
			</ul>
		</div>
	);
}

function parseBoardCard(path: string, content: string): BoardCardView | null {
	const normalized = content.replace(/\r\n/g, "\n");
	if (!normalized.startsWith("---\n")) return null;
	const end = normalized.indexOf("\n---", 4);
	if (end < 0) return null;
	const frontmatter = normalized.slice(4, end);
	const body = normalized.slice(end + 4).trim();
	const fields = new Map<string, string>();
	for (const line of frontmatter.split("\n")) {
		const colon = line.indexOf(":");
		if (colon < 0) continue;
		fields.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
	}
	const title = fields.get("title");
	if (!title) return null;
	const rawTags = fields.get("tags") ?? "";
	const rawColumn = fields.get("column");
	const column: BoardColumn = rawColumn === "doing" || rawColumn === "done" ? rawColumn : "todo";
	const tags = rawTags.replace(/^\[|\]$/g, "").split(",").map(tag => tag.trim()).filter(Boolean);
	return {
		id: path.split("/").pop()?.replace(/\.md$/i, "") ?? path,
		title,
		column,
		tags,
		assignee: fields.get("assignee") === "agent" ? "agent" : "user",
		due: fields.get("due") ?? null,
		body,
	};
}

function BoardTab({ client, teamId, copy }: { client: StudioClient; teamId: string; copy: Copy }) {
	const [cards, setCards] = useState<BoardCardView[]>([]);
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		let active = true;
		setLoading(true);
		setError("");
		void (async () => {
			try {
				const listing = await client.query("team.files.list", { teamId, path: ".zeta/board" });
				const files = listing.entries.filter(entry => entry.kind === "file" && entry.name.endsWith(".md"));
				const parsed = await Promise.all(
					files.map(async file => {
						const content = await client.query("team.files.read", { teamId, path: file.path });
						return parseBoardCard(file.path, content.content);
					}),
				);
				if (active) setCards(parsed.filter((card): card is BoardCardView => card !== null));
			} catch (cause) {
				if (active) {
					const message = hostErrorMessage(cause, copy.boardError);
					if (message.includes("ENOENT")) setCards([]);
					else setError(message);
				}
			} finally {
				if (active) setLoading(false);
			}
		})();
		return () => {
			active = false;
		};
	}, [client, teamId, copy.boardError]);

	return (
		<div className="tw-board-page">
			<p className="tw-hint">.zeta/board</p>
			{error ? <div className="tw-banner error">{`${copy.boardError}: ${error}`}</div> : null}
			{loading ? <p className="tw-hint">{copy.loading}</p> : null}
			{!loading && !error && cards.length === 0 ? <p className="tw-empty">{copy.boardEmpty}</p> : null}
			<div className="tw-board">
				{BOARD_COLUMNS.map(column => {
					const columnCards = cards.filter(card => card.column === column.id);
					return (
						<section key={column.id} className="tw-board-column">
							<h3>
								{column.label} <span className="tw-hint">{columnCards.length}</span>
							</h3>
							{columnCards.map(card => (
								<article key={card.id} className="tw-board-card">
									<strong>{card.title}</strong>
									<div className="tw-action-row">
										<span className={`tw-kind kind-${card.assignee}`}>{card.assignee}</span>
										{card.due ? <span className="tw-hint">due {card.due}</span> : null}
									</div>
									{card.tags.length > 0 ? <p className="tw-hint">{card.tags.join(" · ")}</p> : null}
									{card.body ? <p className="tw-body-text">{card.body}</p> : null}
								</article>
							))}
						</section>
					);
				})}
			</div>
		</div>
	);
}

function Card({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="tw-card">
      <span className="tw-card-label">{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

const ATTACHMENT_RE = /attachment:\/\/([^\s]+)/g;

function attachmentLabel(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function RoomAttachment({ client, teamId, path }: { client: StudioClient; teamId: string; path: string }) {
  const [data, setData] = useState<{ mimeType: string; dataBase64: string; size: number } | undefined>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void client
      .query("team.files.data", { teamId, path })
      .then(result => {
        if (active) setData(result);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [client, teamId, path]);
  const label = attachmentLabel(path);
  if (failed) return <span className="tw-attachment tw-attachment-failed">{label}</span>;
  if (!data) return <span className="tw-hint">loading {label}…</span>;
  const src = `data:${data.mimeType};base64,${data.dataBase64}`;
  if (data.mimeType.startsWith("image/")) {
    return <img className="tw-attachment-image" src={src} alt={label} />;
  }
  return (
    <a className="tw-attachment" href={src} download={label}>
      {label} · {Math.ceil(data.size / 1024)} KiB
    </a>
  );
}

function RoomMessageBody({ client, teamId, body }: { client: StudioClient; teamId: string; body: string }) {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const match of body.matchAll(ATTACHMENT_RE)) {
    const start = match.index ?? 0;
    if (start > cursor) parts.push(body.slice(cursor, start));
    const path = match[1]!;
    parts.push(<RoomAttachment key={`${start}:${path}`} client={client} teamId={teamId} path={path} />);
    cursor = start + match[0].length;
  }
  if (cursor < body.length) parts.push(body.slice(cursor));
  return <>{parts.length > 0 ? parts : body}</>;
}

function TeamPlanPanel({
  client,
  copy,
  workspace,
  busy,
  perform,
}: {
  client: StudioClient;
  copy: Copy;
  workspace: TeamWorkspaceReadModel;
  busy: boolean;
  perform: (action: () => Promise<unknown>, ok: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const action = async (
    planId: string,
    next: "submit" | "approve" | "reject" | "start" | "complete" | "cancel",
  ) => {
    await perform(async () => {
      const handle = await client.command("team.plan.action", {
        teamId: workspace.team.id,
        planId,
        action: next,
        actor: "user",
        ...(next === "reject" ? { reason: reason.trim() || "Rejected by user" } : {}),
      });
      return await waitReceipt<TeamWorkspaceReadModel>(client, handle.requestId);
    }, `TeamPlan ${next}`);
  };
  return (
    <section className="tw-panel">
      <h3>{copy.teamPlan}</h3>
      {workspace.plans.length === 0 ? <p className="tw-hint">{copy.noTeamPlan}</p> : null}
      <div className="tw-plan-list">
        {workspace.plans.map(plan => (
          <article className="tw-plan" key={plan.id}>
            <div className="tw-plan-head">
              <strong>{plan.title}</strong>
              <span className="tw-plan-status">{copy[planStatusKey(plan.status)]}</span>
            </div>
            <p className="tw-hint">
              {plan.summary ?? plan.id} ·{" "}
              {copy.planMeta.replace("{count}", String(plan.items.length)).replace("{revision}", String(plan.revision))}
            </p>
            <ul className="tw-rail-plain">
              {plan.items.map(item => <li key={item.id}>{item.id} · {item.title}</li>)}
            </ul>
            <div className="tw-form-row">
              {plan.status === "draft" ? (
                <button type="button" className="tw-button" disabled={busy} onClick={() => void action(plan.id, "submit")}>
                  {copy.submitPlan}
                </button>
              ) : null}
              {plan.status === "awaiting_approval" ? (
                <>
                  <input
                    value={reason}
                    onChange={event => setReason(event.target.value)}
                    placeholder={copy.planReason}
                  />
                  <button type="button" className="tw-button" disabled={busy} onClick={() => void action(plan.id, "approve")}>
                    {copy.approvePlan}
                  </button>
                  <button type="button" className="tw-button" disabled={busy} onClick={() => void action(plan.id, "reject")}>
                    {copy.rejectPlan}
                  </button>
                </>
              ) : null}
              {plan.status === "approved" ? (
                <button type="button" className="tw-button" disabled={busy} onClick={() => void action(plan.id, "start")}>
                  {copy.startPlan}
                </button>
              ) : null}
              {plan.status === "in_progress" ? (
                <button type="button" className="tw-button" disabled={busy} onClick={() => void action(plan.id, "complete")}>
                  {copy.completePlan}
                </button>
              ) : null}
              {["draft", "awaiting_approval", "approved", "in_progress"].includes(plan.status) ? (
                <button type="button" className="tw-button" disabled={busy} onClick={() => void action(plan.id, "cancel")}>
                  {copy.cancelPlan}
                </button>
              ) : null}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function OverviewTab({
  client,
  copy,
  workspace,
  doctor,
  doctorBusy = false,
  onRefreshDoctor,
  busy,
  perform,
}: {
  client: StudioClient;
  copy: Copy;
  workspace: TeamWorkspaceReadModel;
  doctor?: TeamDoctorSummary;
  doctorBusy?: boolean;
  onRefreshDoctor?: () => void;
  busy: boolean;
  perform: (action: () => Promise<unknown>, ok: string) => Promise<void>;
}) {
  const [pm, setPm] = useState("");
  const [pmName, setPmName] = useState("");
  const [repo, setRepo] = useState("");
  const [bindPm, setBindPm] = useState("");
  const [engineer, setEngineer] = useState("");
  const [engineerPm, setEngineerPm] = useState("");
  const [engineerRepo, setEngineerRepo] = useState("");
  const [execution, setExecution] = useState<"normal" | "vibe">("normal");

  const pms = workspace.pms;
  const repos = workspace.repos;

  return (
    <div className="tw-grid">
      <section className="tw-panel tw-cards">
        <Card label={copy.pms} value={workspace.pms.length} />
        <Card label={copy.engineers} value={workspace.engineers.length} />
        <Card label={copy.repos} value={workspace.repos.length} />
        <Card label={copy.roomsCount} value={workspace.rooms.length} />
        <Card label={copy.tasksCount} value={workspace.tasks.length} />
        <Card label={copy.runs} value={workspace.bootstrapRuns.length} />
      </section>

      <TeamPlanPanel client={client} copy={copy} workspace={workspace} busy={busy} perform={perform} />

      <section className="tw-panel">
        <h3>{copy.addPm}</h3>
        <div className="tw-form-row">
          <Field label={copy.pm}>
            <input value={pm} onChange={event => setPm(event.target.value)} placeholder="core" />
          </Field>
          <Field label={copy.displayName}>
            <input value={pmName} onChange={event => setPmName(event.target.value)} placeholder="Core PM" />
          </Field>
          <button
            type="button"
            className="tw-button"
            disabled={busy || !pm.trim()}
            onClick={() =>
              void perform(async () => {
                const handle = await client.command("team.pm.add", {
                  teamId: workspace.team.id,
                  pm: pm.trim(),
                  ...(pmName.trim() ? { displayName: pmName.trim() } : {}),
                });
                return await waitReceipt<TeamWorkspaceReadModel>(client, handle.requestId);
              }, `PM ${pm.trim()} added`)
            }
          >
            {copy.addPm}
          </button>
        </div>
      </section>

      <section className="tw-panel">
        <h3>{copy.bindRepo}</h3>
        <div className="tw-form-row">
          <Field label={copy.repo}>
            <input value={repo} onChange={event => setRepo(event.target.value)} placeholder="api" />
          </Field>
          <Field label={copy.pm}>
            <Select value={bindPm} onChange={setBindPm}>
              <option value="">—</option>
              {pms.map(pmRow => (
                <option key={pmRow.id} value={pmRow.name}>
                  {pmRow.name}
                </option>
              ))}
            </Select>
          </Field>
          <button
            type="button"
            className="tw-button"
            disabled={busy || !repo.trim() || !bindPm}
            onClick={() =>
              void perform(async () => {
                const handle = await client.command("team.repo.bind", {
                  teamId: workspace.team.id,
                  repo: repo.trim(),
                  pm: bindPm,
                });
                return await waitReceipt<TeamWorkspaceReadModel>(client, handle.requestId);
              }, `Repo ${repo.trim()} bound`)
            }
          >
            {copy.bindRepo}
          </button>
        </div>
        <p className="tw-hint">
          {workspace.repos.map(row => row.name).join(", ") || "—"} ·{" "}
          {copy.bindingsCount.replace("{count}", String(workspace.bindings.length))}
        </p>
      </section>

      <section className="tw-panel">
        <h3>{copy.addEngineer}</h3>
        <div className="tw-form-row">
          <Field label={copy.engineer}>
            <input value={engineer} onChange={event => setEngineer(event.target.value)} placeholder="alice" />
          </Field>
          <Field label={copy.pm}>
            <Select value={engineerPm} onChange={setEngineerPm}>
              <option value="">—</option>
              {pms.map(pmRow => (
                <option key={pmRow.id} value={pmRow.name}>
                  {pmRow.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={copy.repo}>
            <Select value={engineerRepo} onChange={setEngineerRepo}>
              <option value="">—</option>
              {repos.map(repoRow => (
                <option key={repoRow.id} value={repoRow.name}>
                  {repoRow.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={copy.execution}>
            <Select value={execution} onChange={value => setExecution(value as "normal" | "vibe")}>
              <option value="normal">{copy.modeNormal}</option>
              <option value="vibe">{copy.modeVibe}</option>
            </Select>
          </Field>
          <button
            type="button"
            className="tw-button"
            disabled={busy || !engineer.trim() || !engineerPm || !engineerRepo}
            onClick={() =>
              void perform(async () => {
                const handle = await client.command("team.engineer.add", {
                  teamId: workspace.team.id,
                  engineer: engineer.trim(),
                  pm: engineerPm,
                  repo: engineerRepo,
                  execution,
                });
                return await waitReceipt<TeamWorkspaceReadModel>(client, handle.requestId);
              }, `Engineer ${engineer.trim()} added`)
            }
          >
            {copy.addEngineer}
          </button>
        </div>
        <p className="tw-hint">
          {workspace.engineers
            .map(row => `${row.name} (${row.execution === "vibe" ? copy.modeVibe : copy.modeNormal})`)
            .join(", ") || "—"}
        </p>
      </section>

      <section className="tw-panel">
        <div className="tw-toolbar">
          <h3>{copy.doctor}</h3>
          {onRefreshDoctor ? (
            <button type="button" className="tw-button" disabled={doctorBusy} onClick={onRefreshDoctor}>
              {copy.refresh}
            </button>
          ) : null}
        </div>
        <ul className="tw-checks">
          {(doctor?.checks ?? []).map(check => (
            <li key={check.id} className={check.ok ? "ok" : check.level === "error" ? "fail" : "warn"}>
              <code>{check.id}</code> {check.detail}
            </li>
          ))}
        </ul>
        {!doctor ? <p className="tw-hint">{copy.loading}</p> : null}
      </section>

      <section className="tw-panel">
        <h3>{copy.runs}</h3>
        {workspace.bootstrapRuns.length === 0 ? (
          <p className="tw-hint">{copy.none}</p>
        ) : (
          <ul className="tw-runs">
            {workspace.bootstrapRuns.map(run => {
              const progress = bootstrapProgress(run);
              return (
                <li key={run.runId}>
                  <span className={statusClass(run.status)}>{copy[bootstrapRunStatusKey(run.status)]}</span>
                  <code>{run.runId}</code>
                  <span className="tw-hint">
                    {copy[bootstrapModeKey(run.mode)]} · {progress.done}/{progress.total}
                  </span>
                  {run.error ? <span className="tw-error-text">{run.error}</span> : null}
                  <button
                    type="button"
                    className="tw-button"
                    disabled={busy}
                    onClick={() =>
                      void perform(async () => {
                        const handle = await client.command("team.bootstrap.resume", {
                          runId: run.runId,
                          rollbackOnFailure: false,
                        });
                        await waitReceipt(client, handle.requestId);
                      }, `Run ${run.runId} resumed`)
                    }
                  >
                    {copy.resume}
                  </button>
                  <button
                    type="button"
                    className="tw-button danger"
                    disabled={busy}
                    onClick={() =>
                      void perform(async () => {
												const handle = await client.command("team.bootstrap.rollback", {
													runId: run.runId,
												});
                        await waitReceipt(client, handle.requestId);
                      }, `Run ${run.runId} rolled back`)
                    }
                  >
                    {copy.rollback}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <p className="tw-hint">{copy.offlineNote}</p>
      </section>
    </div>
  );
}

function OnboardingPanel({
  client,
  copy,
  busy,
  perform,
  onDone,
  runs,
  existingTeam = false,
}: {
  client: StudioClient;
  copy: Copy;
  busy: boolean;
  perform: (action: () => Promise<unknown>, ok: string) => Promise<void>;
  onDone: (result?: { run: TeamBootstrapRunSummary }) => void;
  runs: ReadonlyArray<TeamBootstrapRunSummary>;
  existingTeam?: boolean;
}) {
  const [draft, setDraft] = useState<OnboardingDraft>({
    name: "",
    root: "",
    displayName: "",
    pms: "",
    repos: "",
    engineers: "",
    rooms: "",
    adoptExisting: false,
  });
  const [plan, setPlan] = useState<TeamBootstrapPlanResult | undefined>();
  const [rollbackOnFailure, setRollbackOnFailure] = useState(true);

  const update = (field: keyof OnboardingDraft, value: string) =>
    setDraft(current => ({ ...current, [field]: value }));

  const makePlan = async () => {
    const input = onboardingInput(draft);
    await perform(async () => {
      const result = await client.query("team.bootstrap.plan", input);
      setPlan(result);
      if (!result.preflight.ok) throw new Error(result.preflight.errors.join("\n") || "preflight failed");
    }, "Plan ready");
  };

  const apply = async () => {
    const input = onboardingInput(draft);
    await perform(async () => {
      const handle = await client.command("team.bootstrap.apply", {
        ...input,
        rollbackOnFailure,
      });
      const result = await waitReceipt<{ run: TeamBootstrapRunSummary }>(client, handle.requestId);
      onDone(result);
    }, "Bootstrap applied");
  };

  if (existingTeam) {
    return (
      <div className="tw-onboarding">
        <section className="tw-panel">
          <h3>{copy.onboarding}</h3>
          <p className="tw-hint">{copy.existingTeamHint}</p>
          {runs.length > 0 ? (
            <ul className="tw-runs">
              {runs.map(run => (
                <li key={run.runId}>
                  <span className={statusClass(run.status)}>{copy[bootstrapRunStatusKey(run.status)]}</span>
                  <code>{run.runId}</code>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      </div>
    );
  }

  return (
    <div className="tw-onboarding">
      <section className="tw-panel">
        <h3>{copy.onboarding}</h3>
        <div className="tw-form-grid">
          <Field label={copy.name}>
            <input value={draft.name} onChange={event => update("name", event.target.value)} placeholder="acme" />
          </Field>
          <Field label={copy.root}>
						<input
							value={draft.root}
							onChange={event => update("root", event.target.value)}
							placeholder="/work/acme-team"
						/>
          </Field>
          <Field label={copy.displayName}>
						<input
							value={draft.displayName}
							onChange={event => update("displayName", event.target.value)}
							placeholder="Acme"
						/>
          </Field>
          <Field label={copy.pmList}>
            <textarea
              value={draft.pms}
              onChange={event => update("pms", event.target.value)}
              rows={2}
              placeholder={copy.pmListHint}
            />
          </Field>
          <Field label={copy.repoList}>
            <textarea
              value={draft.repos}
              onChange={event => update("repos", event.target.value)}
              rows={3}
              placeholder={copy.repoListHint}
            />
          </Field>
          <Field label={copy.engineerList}>
            <textarea
              value={draft.engineers}
              onChange={event => update("engineers", event.target.value)}
              rows={3}
              placeholder={copy.engineerListHint}
            />
          </Field>
          <Field label={copy.roomList}>
            <textarea
              value={draft.rooms}
              onChange={event => update("rooms", event.target.value)}
              rows={2}
              placeholder={copy.roomListHint}
            />
          </Field>
        </div>
        <label className="tw-check">
          <input
            type="checkbox"
            checked={rollbackOnFailure}
            onChange={event => setRollbackOnFailure(event.target.checked)}
          />
          {copy.rollbackOnFailure}
        </label>
        <label className="tw-check">
          <input
            type="checkbox"
            checked={draft.adoptExisting === true}
            onChange={event => setDraft(current => ({ ...current, adoptExisting: event.target.checked }))}
          />
          {copy.adoptExisting}
        </label>
        <p className="tw-hint">{copy.adoptExistingHint}</p>
        <div className="tw-form-row">
          <button type="button" className="tw-button" disabled={busy} onClick={() => void makePlan()}>
            {copy.plan}
          </button>
					<button
						type="button"
						className="tw-button primary"
						disabled={busy || !plan}
						onClick={() => void apply()}
					>
            {copy.apply}
          </button>
        </div>
        <p className="tw-hint">{copy.rootHint}</p>
      </section>

      {plan ? (
        <section className="tw-panel">
          <h3>{copy.preflight}</h3>
          <p className={plan.preflight.ok ? "tw-ok" : "tw-error-text"}>
            {plan.preflight.ok ? copy.healthy : plan.preflight.errors.join(" · ")}
          </p>
          <ul className="tw-checks">
            {plan.preflight.checks.map(check => (
              <li key={check.id} className={check.ok ? "ok" : check.level === "error" ? "fail" : "warn"}>
                <code>{check.id}</code> {check.detail}
              </li>
            ))}
          </ul>
          <h3>{copy.steps}</h3>
          <ol className="tw-steps">
            {plan.plan.steps.map(step => (
              <li key={step.stepId}>
                <span className={statusClass(step.status)}>{copy[bootstrapStepStatusKey(step.status)]}</span>
                <span className="tw-step-kind">
                  {stepKindKey(step.kind) ? copy[stepKindKey(step.kind)!] : step.kind}
                </span>{" "}
                {step.target ?? step.description}
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {runs.length > 0 ? (
        <section className="tw-panel">
          <h3>{copy.runs}</h3>
          <ul className="tw-runs">
            {runs.map(run => {
              const progress = bootstrapProgress(run);
              return (
                <li key={run.runId}>
                  <span className={statusClass(run.status)}>{copy[bootstrapRunStatusKey(run.status)]}</span>
                  <code>{run.runId}</code>
                  <span className="tw-hint">
                    {progress.done}/{progress.total}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function TasksTab({
  client,
  copy,
  workspace,
  busy,
  perform,
  labelFor,
  locale,
  onLoadMore,
}: {
  client: StudioClient;
  copy: Copy;
  workspace: TeamWorkspaceReadModel;
  busy: boolean;
  perform: (action: () => Promise<unknown>, ok: string) => Promise<void>;
  labelFor: (id: string | null) => string;
  locale: string;
  onLoadMore: () => Promise<void>;
}) {
  const [filter, setFilter] = useState<"all" | TeamTaskStatus>("all");
  const [selected, setSelected] = useState<string>("");
  const [pageBusy, setPageBusy] = useState(false);
  const [detailView, setDetailView] = useState<TeamTaskView | undefined>();
  const [taskKey, setTaskKey] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [pm, setPm] = useState(workspace.pms[0]?.name ?? "");
  const [assignee, setAssignee] = useState("");
  const [engineer, setEngineer] = useState(workspace.engineers[0]?.id ?? "");
  const [leaseSeconds, setLeaseSeconds] = useState("900");
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");

  const tasks = workspace.tasks.filter(view => filter === "all" || view.task.status === filter);
  const baseView = workspace.tasks.find(view => view.task.taskKey === selected) ?? tasks[0];
  // The workspace page carries only a short event tail; the selected task's
  // full history is fetched by id (the same query the CLI uses).
  const selectedView =
    detailView !== undefined &&
    baseView !== undefined &&
    detailView.task.id === baseView.task.id &&
    detailView.task.revision === baseView.task.revision
      ? detailView
      : baseView;
  const actions = selectedView ? teamTaskActions(selectedView.task) : [];
	const engineerChoices = memberOptions(workspace.pms, workspace.engineers).filter(
		option => option.role === "engineer",
	);

  useEffect(() => {
    const key = baseView?.task.taskKey;
    if (key === undefined) {
      setDetailView(undefined);
      return;
    }
    let active = true;
    void client
      .query("team.task.show", { teamId: workspace.team.id, task: key })
      .then(view => {
        if (active) setDetailView(view);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [client, workspace.team.id, baseView?.task.taskKey, baseView?.task.revision]);

  const loadMore = async () => {
    if (pageBusy) return;
    setPageBusy(true);
    try {
      await onLoadMore();
    } finally {
      setPageBusy(false);
    }
  };

  const create = () =>
    perform(async () => {
      const handle = await client.command("team.task.create", {
        teamId: workspace.team.id,
        taskKey: taskKey.trim(),
        title: title.trim(),
        ...(body.trim() ? { body: body.trim() } : {}),
        pm,
        ...(assignee ? { assignee } : {}),
      });
      const view = await waitReceipt<TeamTaskView>(client, handle.requestId);
      setSelected(view.task.taskKey);
      setTaskKey("");
      setTitle("");
      setBody("");
      return view;
    }, "Task created");

  const act = (action: TeamTaskAction) =>
    perform(async () => {
      if (!selectedView) return;
      const task = selectedView.task;
      const receipt = (handle: { readonly requestId: string }) =>
        waitReceipt<TeamTaskView>(client, handle.requestId);
      if (action === "assign") {
        if (!assignee) throw new Error("assignee is required");
        const handle = await client.command("team.task.assign", {
          teamId: workspace.team.id,
          task: task.taskKey,
          pm,
          assignee,
        });
        return await receipt(handle);
      }
      if (action === "claim") {
        if (!engineer) throw new Error("engineer is required");
        const handle = await client.command("team.task.claim", {
          teamId: workspace.team.id,
          task: task.taskKey,
          agent: engineer,
          leaseSeconds: Number(leaseSeconds) || 900,
        });
        return await receipt(handle);
      }
      if (action === "renew") {
        if (!engineer) throw new Error("engineer is required");
        const handle = await client.command("team.task.renew", {
          teamId: workspace.team.id,
          task: task.taskKey,
          agent: engineer,
          leaseSeconds: Number(leaseSeconds) || 900,
        });
        return await receipt(handle);
      }
      if (action === "release") {
        if (!engineer) throw new Error("engineer is required");
        const handle = await client.command("team.task.release", {
          teamId: workspace.team.id,
          task: task.taskKey,
          agent: engineer,
        });
        return await receipt(handle);
      }
      if (action === "submit") {
        if (!engineer) throw new Error("engineer is required");
        const handle = await client.command("team.task.submit", {
          teamId: workspace.team.id,
          task: task.taskKey,
          agent: engineer,
          ...(body.trim() ? { body: body.trim() } : {}),
        });
        return await receipt(handle);
      }
      if (action === "complete") {
        const handle = await client.command("team.task.complete", {
          teamId: workspace.team.id,
          task: task.taskKey,
          pm,
        });
        return await receipt(handle);
      }
      if (action === "reject") {
        const handle = await client.command("team.task.reject", {
          teamId: workspace.team.id,
          task: task.taskKey,
          pm,
          body: reason || "rejected",
        });
        const view = await receipt(handle);
        setReason("");
        return view;
      }
      const handle = await client.command("team.task.cancel", {
        teamId: workspace.team.id,
        task: task.taskKey,
        pm,
      });
      return await receipt(handle);
    }, `Task ${action}`);

  return (
    <div className="tw-tasks">
      <section className="tw-panel">
        <h3>{copy.createTask}</h3>
        <div className="tw-form-row">
          <Field label={copy.taskKey}>
            <input value={taskKey} onChange={event => setTaskKey(event.target.value)} placeholder="T-101" />
          </Field>
          <Field label={copy.taskTitle}>
            <input value={title} onChange={event => setTitle(event.target.value)} />
          </Field>
          <Field label={copy.pm}>
            <Select value={pm} onChange={setPm}>
              {workspace.pms.map(row => (
                <option key={row.id} value={row.name}>
                  {row.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={copy.assignee}>
            <Select value={assignee} onChange={setAssignee}>
              <option value="">—</option>
              {engineerChoices.map(option => (
                <option key={option.id} value={option.label}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={copy.body}>
          <textarea value={body} onChange={event => setBody(event.target.value)} rows={2} />
        </Field>
				<button
					type="button"
					className="tw-button primary"
					disabled={busy || !taskKey.trim() || !title.trim()}
					onClick={() => void create()}
				>
          {copy.createTask}
        </button>
      </section>

      <div className="tw-task-layout">
        <section className="tw-panel">
          <div className="tw-toolbar">
            <h3>{copy.tasks}</h3>
            <Select value={filter} onChange={value => setFilter(value as "all" | TeamTaskStatus)}>
              <option value="all">{copy.all}</option>
              {TASK_STATUSES.map(status => (
                <option key={status} value={status}>
                  {copy[taskStatusKey(status)]}
                </option>
              ))}
            </Select>
          </div>
          {tasks.length === 0 ? (
            <p className="tw-hint">{copy.emptyTasks}</p>
          ) : (
            <ul className="tw-task-list">
              {tasks.map(view => {
                const lease = teamLeaseInfo(view.task, Math.floor(Date.now() / 1000));
                return (
                  <li key={view.task.id}>
                    <button
                      type="button"
                      className={`tw-task-row${selectedView?.task.id === view.task.id ? " active" : ""}`}
                      onClick={() => setSelected(view.task.taskKey)}
                    >
                      <span className={statusClass(view.task.status)}>{copy[taskStatusKey(view.task.status)]}</span>
                      <span className="tw-task-key">{view.task.taskKey}</span>
                      <span className="tw-task-title">{view.task.title}</span>
                      <span className={`tw-lease ${lease.state}`}>
                        {lease.state === "live" ? copy.leaseLive : lease.state === "expired" ? copy.leaseExpired : "—"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {workspace.taskPage.hasMore ? (
            <div className="tw-action-row">
              <button type="button" className="tw-button" disabled={busy || pageBusy} onClick={() => void loadMore()}>
                {copy.tasks} {workspace.tasks.length}/{workspace.taskPage.total}
              </button>
            </div>
          ) : null}
        </section>

        <section className="tw-panel tw-task-detail">
          {selectedView ? (
            <>
              <h3>{selectedView.task.title}</h3>
              <dl className="tw-detail">
                <dt>{copy.status}</dt>
                <dd>
                  <span className={statusClass(selectedView.task.status)}>{copy[taskStatusKey(selectedView.task.status)]}</span>
                </dd>
                <dt>{copy.pm}</dt>
                <dd>{labelFor(selectedView.task.assignedPmId)}</dd>
                <dt>{copy.assignee}</dt>
                <dd>{labelFor(selectedView.task.assigneeAgentId)}</dd>
                <dt>{copy.owner}</dt>
                <dd>{labelFor(selectedView.task.ownerAgentId)}</dd>
                <dt>{copy.lease}</dt>
                <dd>
									<span
										className={`tw-lease ${teamLeaseInfo(selectedView.task, Math.floor(Date.now() / 1000)).state}`}
									>
                    {formatLease(selectedView.task, locale, copy)}
                  </span>
                </dd>
              </dl>
              <p className="tw-body-text">{selectedView.task.body || "—"}</p>

              <div className="tw-action-row">
                <Field label={copy.engineer}>
                  <Select value={engineer} onChange={setEngineer}>
                    {engineerChoices.map(option => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={copy.leaseSeconds}>
                  <input value={leaseSeconds} onChange={event => setLeaseSeconds(event.target.value)} />
                </Field>
                <Field label={copy.assignee}>
                  <Select value={assignee} onChange={setAssignee}>
                    <option value="">—</option>
                    {engineerChoices.map(option => (
                      <option key={option.id} value={option.label}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <div className="tw-action-row">
                {actions.map(action => (
                  <button
                    key={action}
                    type="button"
                    className={`tw-button${action === "reject" || action === "cancel" ? " danger" : ""}`}
                    disabled={busy}
                    onClick={() => void act(action)}
                  >
                    {copy[action === "complete" ? "approve" : action]}
                  </button>
                ))}
              </div>
              {selectedView.task.status === "review" ? (
                <Field label={copy.reason}>
									<input
										value={reason}
										onChange={event => setReason(event.target.value)}
										placeholder="rejection reason"
									/>
                </Field>
              ) : null}
              <div className="tw-action-row">
                <Field label={copy.comment}>
                  <input value={comment} onChange={event => setComment(event.target.value)} />
                </Field>
                <button
                  type="button"
                  className="tw-button"
                  disabled={busy || !comment.trim()}
                  onClick={() =>
                    void perform(async () => {
                      const handle = await client.command("team.task.comment", {
                        teamId: workspace.team.id,
                        task: selectedView.task.taskKey,
                        agent: engineer,
                        body: comment.trim(),
                      });
                      const view = await waitReceipt<TeamTaskView>(client, handle.requestId);
                      setComment("");
                      return view;
                    }, "Comment added")
                  }
                >
                  {copy.comment}
                </button>
              </div>

              <h4>{copy.events}</h4>
              <ul className="tw-events">
                {selectedView.events.map(event => (
                  <li key={event.seq}>
										<span className="tw-hint">
											#{event.seq} {new Date(event.at * 1000).toLocaleString()}
										</span>
                    <code>{event.kind}</code> <RoomMessageBody client={client} teamId={workspace.team.id} body={event.body} />
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="tw-hint">{copy.emptyTasks}</p>
          )}
        </section>
      </div>
    </div>
  );
}

function RoomsTab({
  client,
  copy,
  workspace,
  busy,
  perform,
  labelFor,
  locale,
  refreshKey,
}: {
  client: StudioClient;
  copy: Copy;
  workspace: TeamWorkspaceReadModel;
  busy: boolean;
  perform: (action: () => Promise<unknown>, ok: string) => Promise<void>;
  labelFor: (id: string | null) => string;
  locale: string;
  /** Parent reload counter; a membership write re-reads the open room immediately. */
  refreshKey: number;
}) {
  const [roomName, setRoomName] = useState(workspace.rooms[0]?.name ?? "");
  const [roomView, setRoomView] = useState<TeamRoomView | undefined>();
  const [viewer, setViewer] = useState(workspace.pms[0]?.id ?? "");
  const [roomBody, setRoomBody] = useState("");
  const [sender, setSender] = useState("");
  const [newRoom, setNewRoom] = useState("");
  const [newKind, setNewKind] = useState<TeamRoomKind>("coordination");
  const [newPm, setNewPm] = useState(workspace.pms[0]?.name ?? "");
  const [newMembers, setNewMembers] = useState<string[]>([]);
  const [dmTarget, setDmTarget] = useState(workspace.pms[0]?.id ?? "");
  const [memberToAdd, setMemberToAdd] = useState("");
  const [kindDraft, setKindDraft] = useState<TeamRoomKind>("coordination");
  const [kindPm, setKindPm] = useState(workspace.pms[0]?.name ?? "");
  const viewRef = useRef<TeamRoomView | undefined>(undefined);
  viewRef.current = roomView;
  /** Refetch the open room after a durable post; polling alone waits 2.5s. */
  const reloadRef = useRef<() => void>(() => {});

  const memberChoices = memberOptions(workspace.pms, workspace.engineers);
  /** A just-created room is absent from the parent snapshot until its reload lands. */
  const pendingRoomRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    const pending = pendingRoomRef.current;
    if (pending !== undefined) {
      if (workspace.rooms.some(room => room.name === pending)) pendingRoomRef.current = undefined;
      else return;
    }
    if (roomName !== "" && workspace.rooms.some(room => room.name === roomName)) return;
    const first = workspace.rooms[0]?.name ?? "";
    if (roomName !== first) setRoomName(first);
  }, [roomName, workspace.rooms]);

  const openDirectMessage = () => {
    const roomName = `dm-${dmTarget.replace(/[^a-zA-Z0-9._-]/g, "-")}`;
    if (workspace.rooms.some(room => room.name === roomName)) {
      setRoomName(roomName);
      return;
    }
    void perform(async () => {
      const handle = await client.command("team.room.create", {
        teamId: workspace.team.id,
        room: roomName,
        kind: "room",
        members: [dmTarget],
      });
      const created = await waitReceipt<TeamWorkspaceReadModel>(client, handle.requestId);
      pendingRoomRef.current = roomName;
      setRoomName(roomName);
      return created;
    }, "Direct message opened");
  };

  useEffect(() => {
    if (!roomName) {
      setRoomView(undefined);
      return;
    }
    let active = true;
    const load = async (afterSeq?: number) => {
      const result = await client.query("team.room.events", {
        teamId: workspace.team.id,
        room: roomName,
        ...(afterSeq !== undefined ? { afterSeq } : {}),
        limit: 100,
        ...(viewer ? { agent: viewer } : {}),
      });
      if (!active) return;
      if (afterSeq === undefined) {
        setRoomView(result);
      } else {
        setRoomView(current =>
          current && current.room.name === roomName
            ? { ...result, events: mergeRoomEvents(current.events, result.events) }
            : result,
        );
      }
      setSender(current => current || result.members[0]?.agentId || "");
    };
    // An empty room has no sequence to poll after, so a full read is the only
    // way a first post becomes visible; later ticks continue from the tail.
    reloadRef.current = () => void load().catch(() => undefined);
    void load().catch(() => undefined);
    let inFlight = false;
    const tick = () => {
      if (inFlight || document.visibilityState === "hidden") return;
      inFlight = true;
      const seq = lastRoomSeq(viewRef.current?.events ?? []);
      void load(seq > 0 ? seq : undefined)
        .catch(() => undefined)
        .finally(() => {
          inFlight = false;
        });
    };
    const timer = setInterval(tick, 2500);
    // A background tab stops polling; returning to it catches up immediately.
    const onVisibility = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      reloadRef.current = () => {};
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [client, roomName, viewer, workspace.team.id, refreshKey]);

  const selectedRoom = workspace.rooms.find(room => room.name === roomName);
  const subscription = roomView?.subscription;

  useEffect(() => {
    if (!selectedRoom) return;
    setKindDraft(selectedRoom.kind);
    const owner = workspace.pms.find(pm => pm.id === selectedRoom.pmId);
    if (owner) setKindPm(owner.name);
  }, [selectedRoom?.id, selectedRoom?.kind, selectedRoom?.pmId, workspace.pms]);

  return (
    <div className="tw-rooms">
      <section className="tw-panel">
        <h3>{copy.createRoom}</h3>
        <div className="tw-form-row">
          <Field label={copy.name}>
            <input value={newRoom} onChange={event => setNewRoom(event.target.value)} placeholder="standup" />
          </Field>
          <Field label={copy.kind}>
            <Select value={newKind} onChange={value => setNewKind(value as TeamRoomKind)}>
              <option value="coordination">{copy.roomKindCoordination}</option>
              <option value="pm">{copy.roomKindPm}</option>
              <option value="room">{copy.roomKindRoom}</option>
            </Select>
          </Field>
          {newKind === "pm" ? (
            <Field label={copy.pm}>
              <Select value={newPm} onChange={setNewPm}>
                {workspace.pms.map(pm => (
                  <option key={pm.id} value={pm.name}>
                    {pm.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
        </div>
        <div className="tw-member-picker">
          {memberChoices.map(member => (
            <label key={member.id} className="tw-check">
              <input
                type="checkbox"
                checked={newMembers.includes(member.id)}
                onChange={event =>
                  setNewMembers(current =>
                    event.target.checked ? [...current, member.id] : current.filter(id => id !== member.id),
                  )
                }
              />
              {member.label}
            </label>
          ))}
        </div>
        <button
          type="button"
          className="tw-button primary"
          disabled={busy || !newRoom.trim()}
          onClick={() =>
            void perform(async () => {
              const handle = await client.command("team.room.create", {
                teamId: workspace.team.id,
                room: newRoom.trim(),
                kind: newKind,
                ...(newKind === "pm" ? { pm: newPm } : {}),
                ...(newMembers.length > 0 ? { members: newMembers } : {}),
              });
              const created = await waitReceipt<TeamWorkspaceReadModel>(client, handle.requestId);
              pendingRoomRef.current = newRoom.trim();
              setRoomName(newRoom.trim());
              setNewRoom("");
              return created;
            }, "Room created")
          }
        >
          {copy.createRoom}
        </button>
      </section>

      <section className="tw-panel">
        <h3>{copy.directMessage}</h3>
        <div className="tw-form-row">
          <Field label={copy.target}>
            <Select value={dmTarget} onChange={setDmTarget}>
              <option value="">—</option>
              {memberChoices.map(member => (
                <option key={member.id} value={member.id}>
                  {member.label}
                </option>
              ))}
            </Select>
          </Field>
					<button
						type="button"
						className="tw-button primary"
						disabled={busy || !dmTarget}
						onClick={openDirectMessage}
					>
            {copy.openDm}
          </button>
        </div>
        <p className="tw-hint">{copy.imBoundary}</p>
      </section>

      <div className="tw-room-layout">
        <section className="tw-panel">
          <h3>{copy.rooms}</h3>
          {workspace.rooms.length === 0 ? (
            <p className="tw-hint">{copy.emptyRooms}</p>
          ) : (
            <ul className="tw-room-list">
              {workspace.rooms.map(room => (
                <li key={room.id}>
                  <button
                    type="button"
                    className={`tw-room-row${room.name === roomName ? " active" : ""}`}
                    onClick={() => setRoomName(room.name)}
                  >
                    <span className="tw-room-name">#{room.name}</span>
                    <span className={`tw-kind kind-${room.kind}`}>{copy[roomKindKey(room.kind)]}</span>
                    <span className="tw-hint">
                      {room.memberCount} · {room.lastSeq === null ? "—" : `#${room.lastSeq}`}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="tw-panel tw-room-detail">
          {selectedRoom ? (
            <>
              <div className="tw-toolbar">
                <h3>#{selectedRoom.name}</h3>
                <span className={`tw-kind kind-${selectedRoom.kind}`}>{copy[roomKindKey(selectedRoom.kind)]}</span>
                {selectedRoom.pmId ? <span className="tw-hint">PM {labelFor(selectedRoom.pmId)}</span> : null}
              </div>
              <div className="tw-action-row">
                <Field label={copy.kind}>
                  <Select value={kindDraft} onChange={value => setKindDraft(value as TeamRoomKind)}>
                    <option value="coordination">{copy.roomKindCoordination}</option>
                    <option value="pm">{copy.roomKindPm}</option>
                    <option value="room">{copy.roomKindRoom}</option>
                  </Select>
                </Field>
                {kindDraft === "pm" ? (
                  <Field label={copy.pm}>
                    <Select value={kindPm} onChange={setKindPm}>
                      {workspace.pms.map(pm => (
                        <option key={pm.id} value={pm.name}>
                          {pm.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                ) : null}
                <button
                  type="button"
                  className="tw-button"
                  disabled={busy}
                  onClick={() =>
                    void perform(async () => {
                      const handle = await client.command("team.room.kind.set", {
                        teamId: workspace.team.id,
                        room: selectedRoom.name,
                        kind: kindDraft,
                        ...(kindDraft === "pm" ? { pm: kindPm } : {}),
                      });
                      return await waitReceipt<TeamWorkspaceReadModel>(client, handle.requestId);
                    }, "Room kind updated")
                  }
                >
                  {copy.setKind}
                </button>
              </div>

              <h4>{copy.members}</h4>
              <ul className="tw-members">
                {(roomView?.members ?? workspace.roomMembers[selectedRoom.id] ?? []).map(member => (
                  <li key={member.agentId}>
                    <span>{member.label}</span>
                    <code>{member.role}</code>
                    <button
                      type="button"
                      className="tw-button tiny danger"
                      disabled={busy}
                      onClick={() =>
                        void perform(async () => {
                          const handle = await client.command("team.room.member.remove", {
                            teamId: workspace.team.id,
                            room: selectedRoom.name,
                            member: member.agentId,
                          });
                          return await waitReceipt<TeamWorkspaceReadModel>(client, handle.requestId);
                        }, "Member removed")
                      }
                    >
                      {copy.remove}
                    </button>
                  </li>
                ))}
              </ul>
              <div className="tw-action-row">
                <Field label={copy.addMember}>
                  <Select value={memberToAdd} onChange={setMemberToAdd}>
                    <option value="">—</option>
                    {memberChoices.map(member => (
                      <option key={member.id} value={member.id}>
                        {member.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <button
                  type="button"
                  className="tw-button"
                  disabled={busy || !memberToAdd}
                  onClick={() =>
                    void perform(async () => {
                      const handle = await client.command("team.room.member.add", {
                        teamId: workspace.team.id,
                        room: selectedRoom.name,
                        member: memberToAdd,
                      });
                      return await waitReceipt<TeamWorkspaceReadModel>(client, handle.requestId);
                    }, "Member added")
                  }
                >
                  {copy.addMember}
                </button>
              </div>

              <h4>{copy.events}</h4>
              {subscription ? (
                <p className="tw-hint">
									{copy.acceptedThrough} #{subscription.acceptedThrough} · {copy.readThrough} #
									{subscription.readThrough}
                </p>
              ) : null}
              <div className="tw-action-row">
                <Field label="viewer">
                  <Select value={viewer} onChange={setViewer}>
                    <option value="">—</option>
                    {memberChoices.map(member => (
                      <option key={member.id} value={member.id}>
                        {member.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <button
                  type="button"
                  className="tw-button"
                  disabled={busy || !viewer}
                  onClick={() =>
                    void perform(async () => {
                      const handle = await client.command("team.room.subscribe", {
                        teamId: workspace.team.id,
                        room: selectedRoom.name,
                        agent: viewer,
                        fromSeq: lastRoomSeq(roomView?.events ?? []),
                      });
                      await waitReceipt(client, handle.requestId);
                    }, "Subscribed")
                  }
                >
                  {copy.subscribe}
                </button>
                <button
                  type="button"
                  className="tw-button"
                  disabled={busy || !viewer || !subscription}
                  onClick={() =>
                    void perform(async () => {
                      const handle = await client.command("team.room.ack", {
                        teamId: workspace.team.id,
                        room: selectedRoom.name,
                        agent: viewer,
                        throughSeq: lastRoomSeq(roomView?.events ?? []),
                      });
                      await waitReceipt(client, handle.requestId);
                    }, "Ack recorded")
                  }
                >
                  {copy.ack}
                </button>
              </div>

              <ul className="tw-event-list">
                {(roomView?.events ?? []).map(event => (
                  <li key={event.seq}>
                    <span className="tw-hint">
                      #{event.seq} {formatTime(event.sentAt, locale)}
                    </span>
                    <strong>{labelFor(event.senderAgentId)}</strong>
                    <span className={`tw-kind kind-${event.kind}`}>{event.kind}</span>
                    <p>{event.body}</p>
                  </li>
                ))}
                {(roomView?.events ?? []).length === 0 ? <li className="tw-hint">{copy.emptyEvents}</li> : null}
              </ul>

              <div className="tw-action-row">
                <Field label={copy.sender}>
                  <Select value={sender} onChange={setSender}>
                    {(roomView?.members ?? []).map(member => (
                      <option key={member.agentId} value={member.agentId}>
                        {member.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={copy.body}>
                  <input
                    value={roomBody}
                    onChange={event => setRoomBody(event.target.value)}
                    onKeyDown={event => {
                      if (event.key !== "Enter" || !roomBody.trim() || !sender) return;
                      void perform(async () => {
                        const handle = await client.command("team.room.post", {
                          teamId: workspace.team.id,
                          room: selectedRoom.name,
                          body: roomBody.trim(),
                          sender,
                        });
                        await waitReceipt(client, handle.requestId);
                        setRoomBody("");
                        reloadRef.current();
                      }, "Posted");
                    }}
                  />
                </Field>
                <button
                  type="button"
                  className="tw-button primary"
                  disabled={busy || !roomBody.trim() || !sender}
                  onClick={() =>
                    void perform(async () => {
                      const handle = await client.command("team.room.post", {
                        teamId: workspace.team.id,
                        room: selectedRoom.name,
                        body: roomBody.trim(),
                        sender,
                      });
                      await waitReceipt(client, handle.requestId);
                      setRoomBody("");
                      reloadRef.current();
                    }, "Posted")
                  }
                >
                  {copy.post}
                </button>
              </div>
            </>
          ) : (
            <p className="tw-hint">{copy.emptyRooms}</p>
          )}
        </section>
      </div>
    </div>
  );
}
