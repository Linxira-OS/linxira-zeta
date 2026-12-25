/**
 * Local read-model subset for the zeta-owned Team/Rooms pages.
 *
 * Copied from the Host contract (`packages/coding-agent/src/server/pages-host/contract/read-models.ts`)
 * so this standalone entry has no dependency on web-app or packages/* source.
 * Shapes are type-only and must stay byte-compatible with the Host.
 */
import type { AgentId, EnvironmentId, HistoryEntryId, OpaqueCursor, SessionId, ThreadId, WorkspaceId } from "./ids";

/** Active graph emits registry mains, actual Vibe workers and room rows. */
export type TeamNodeKind = "db-room" | "agent" | "subagent";

/** Active Team roles are the source owner and its Vibe workers. */
export type TeamAgentRole = "owner" | "worker" | "unknown";

/** Live mode only. Detached source owners have unknown mode. */
export type TeamExecutionMode = "team" | "vibe" | "normal" | "unknown";

/** Vibe lifecycle class determines worker lifetime, independent of transcript retention. */
export type TeamNodeLifetime = "persistent" | "ephemeral";

/** Offline means there is no registry session matching this source conversation. */
export type TeamNodeStatus = "running" | "idle" | "parked" | "aborted" | "offline";

/** Active graph emits source-scoped spawn and room-membership edges. */
export type TeamEdgeKind = "spawn" | "room";

interface TeamGraphNodeBase {
	/** Stable id unique across the graph. Never a filesystem path. */
	readonly nodeId: string;
	readonly kind: TeamNodeKind;
	readonly displayName: string;
	/** Container this object is displayed in; `team` or `unassigned`. */
	readonly clusterId: string;
	/** Structural parent, when the producer knows one. */
	readonly parentNodeId?: string;
	/** Hashed Web workspace id; never a path. */
	readonly workspaceId?: WorkspaceId;
	/** Workspace basename from the Host inventory; never a path. */
	readonly workspaceName?: string;
	readonly createdAt: string;
	readonly lastActivityAt: string;
}

/** Live agent or subagent. */
export interface TeamAgentNode extends TeamGraphNodeBase {
	readonly kind: "agent" | "subagent";
	readonly agentId: AgentId;
	/** Root session id for an agent; child transcript scope for a subagent. */
	readonly sessionId?: SessionId;
	readonly role?: TeamAgentRole;
	readonly status: TeamNodeStatus;
	readonly executionMode: TeamExecutionMode;
	readonly lifetime: TeamNodeLifetime;
	/** Spawn brief shown as the edge/node label, truncated for display. */
	readonly assignment?: string;
	readonly activity?: string;
	/** Actual Vibe worker identity; never inferred from a generic task agent. */
	readonly worker?: {
		readonly role?: string;
		readonly generation?: number;
		readonly lifecycle?: "resident" | "ephemeral";
		readonly cli?: "fast" | "good";
		readonly model?: string;
		readonly thinking?: string;
		readonly personaId?: string;
		readonly queued?: number;
	};
}

/** A durable Team room row: the peers and ordered events of one live source. */
export interface TeamRoomNode extends TeamGraphNodeBase {
	readonly kind: "db-room";
	/** Opaque room id, never a path. */
	readonly objectId?: string;
	readonly roomKind?: "team" | "mains" | "leader";
	readonly memberCount?: number;
	readonly lastSeq?: number;
	readonly events?: ReadonlyArray<{
		readonly seq: number;
		readonly sentAt: string;
		readonly senderId: string;
		readonly senderName: string;
		readonly body: string;
		/** Explicit first-level recipients of an internal post; absent means the room default. */
		readonly targets?: readonly string[];
	}>;
}

export type TeamGraphNode = TeamAgentNode | TeamRoomNode;

/** One relationship between two Team graph nodes. */
export interface TeamGraphEdge {
	readonly edgeId: string;
	readonly kind: TeamEdgeKind;
	readonly from: string;
	readonly to: string;
	readonly label?: string;
}

/**
 * A display container. A `team` cluster is the dashed ownerless boundary; it is
 * never an agent node. `unassigned` groups live agents while no team record
 * exists, and must not be presented as a Team.
 */
export interface TeamGraphCluster {
	readonly clusterId: string;
	readonly kind: "team" | "unassigned";
	/** Stable Team owner/source key; absent for unassigned registry roots. */
	readonly teamId?: string;
	/** Team name; absent for `unassigned` (the renderer localizes its label). */
	readonly label?: string;
	/** Nodes displayed inside the boundary. */
	readonly memberCount: number;
}

/** A producer the graph needs but this host does not have yet. */
export interface TeamGraphGap {
	readonly id: "team-root" | "db-rooms" | "roles";
	readonly detail: string;
}

/**
 * Team topology read model. Empty or partial data is first-class: the arrays may
 * be empty and `gaps` names the missing producers instead of fabricating rows.
 */
export interface TeamGraphReadModel {
	readonly generatedAt: string;
	/** Change token over room sequences and registry facts; absent on legacy hosts. */
	readonly version?: string;
	/** True when the Host matched `sinceVersion` and the arrays are an empty stub. */
	readonly unchanged?: boolean;
	readonly nodes: ReadonlyArray<TeamGraphNode>;
	readonly edges: ReadonlyArray<TeamGraphEdge>;
	readonly clusters: ReadonlyArray<TeamGraphCluster>;
	readonly gaps: ReadonlyArray<TeamGraphGap>;
	/** True when the node cap dropped rows. */
	readonly truncated?: boolean;
	/** Mains whose subagent roster could not be read; their spawn tree is missing. */
	readonly incompleteMainIds?: ReadonlyArray<string>;
}

/**
 * Local Super/Repo/Main room read models.
 *
 * These rooms are the contacts-style layer from `document/super-agent-rooms.md`,
 * not the Team database `rooms` table. Paths never appear: a member's home repo
 * is reduced to a display basename and the room log stores no tracking/memory.
 */
export type LocalRoomKind = "super" | "repo" | "main";
export type LocalRoomMemberRole = "super" | "repo" | "main" | "resident";
export type LocalRoomDeliveryMode = "parallel" | "serial" | "mention";
export type LocalRoomEventKind = "user" | "agent" | "system" | "tool" | "pass" | "stop" | "proposal" | "ack";
export type LocalRoomMemberStatus = "running" | "idle" | "parked" | "aborted" | "offline";

export interface LocalRoomReadModel {
	readonly roomId: string;
	readonly kind: LocalRoomKind;
	readonly name: string;
	/** Display basename of the home repository, never a path. */
	readonly repoName?: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface LocalRoomMemberReadModel {
	readonly memberId: string;
	readonly displayName: string;
	readonly role: LocalRoomMemberRole;
	/** Display basename of the home repository, never a path. */
	readonly repoName?: string;
	readonly status: LocalRoomMemberStatus;
	readonly unread: number;
}

export interface LocalRoomActorReadModel {
	readonly kind: "user" | "agent" | "system";
	readonly id: string;
	readonly name: string;
}

export interface LocalRoomEventReadModel {
	readonly roomId: string;
	readonly seq: number;
	readonly eventId: string;
	readonly kind: LocalRoomEventKind;
	readonly actor: LocalRoomActorReadModel;
	readonly sentAt: string;
	readonly body: string;
	readonly replyTo?: number;
	readonly mentions: ReadonlyArray<string>;
	readonly roundId?: string;
}

export interface LocalRoomRoundReadModel {
	readonly roundId: string;
	readonly mode: LocalRoomDeliveryMode;
	readonly status: "open" | "done" | "stopped";
	readonly triggerSeq: number;
	readonly createdAt: string;
	readonly completedAt?: string;
}

export interface LocalRoomSummaryReadModel {
	readonly room: LocalRoomReadModel;
	readonly memberCount: number;
	readonly lastSeq: number;
	readonly lastEventAt?: string;
	readonly unread: number;
}

export interface LocalRoomSnapshotReadModel {
	readonly room: LocalRoomReadModel;
	readonly members: ReadonlyArray<LocalRoomMemberReadModel>;
	readonly events: ReadonlyArray<LocalRoomEventReadModel>;
	readonly rounds: ReadonlyArray<LocalRoomRoundReadModel>;
	readonly lastSeq: number;
}

export interface LocalRoomContactsReadModel {
	readonly roomId: string;
	readonly contacts: ReadonlyArray<LocalRoomMemberReadModel>;
	readonly generatedAt: string;
}

export interface LocalRoomPostReadModel {
	readonly event: LocalRoomEventReadModel;
	readonly roundId?: string;
	readonly targetMemberIds: ReadonlyArray<string>;
}

export interface LocalRoomReplyReadModel {
	readonly event: LocalRoomEventReadModel;
	readonly nextMemberIds: ReadonlyArray<string>;
}

export interface LocalRoomResidentReadModel {
	readonly agentId: string;
	readonly status: LocalRoomMemberStatus;
}

export interface LocalRoomProposalReadModel {
	readonly proposalId: string;
	readonly roomId: string;
	readonly seq: number;
	readonly targetRepo: string;
	readonly targetMemberId?: string;
	readonly decisionId?: string;
	readonly status: "open" | "accepted" | "rejected" | "stale";
	readonly createdAt: string;
	readonly resolvedAt?: string;
}

/** Skill origin as OMP discovery would classify it. Never a filesystem path. */
export type SkillScope = "workspace" | "global" | "builtin";
export type SkillSourceKind = "native" | "plugin" | "managed";

/** One configured skill (only the fields the pages consume). */
export interface SkillRecord {
	readonly name: string;
	readonly desc: string;
	readonly scope: SkillScope;
	readonly sourceKind: SkillSourceKind;
	readonly sourceLabel: string;
	readonly enabled: boolean;
	readonly hide: boolean;
	readonly error?: string;
}

export type PluginSourceKind = "npm" | "marketplace" | "link" | "git";
export type PluginConfigStatus = "configured" | "error";
export type PluginPanelKind = "list" | "form" | "chart" | "html";

export interface PluginPanelRecord {
	readonly id: string;
	readonly title: string;
	readonly kind: PluginPanelKind;
}

/** One configured plugin from the Zeta-native registry. */
export interface PluginRecord {
	/** Addressable registry key: `name@marketplace` or the package name. */
	readonly name: string;
	/** Display name from `plugin.json`; falls back to the package name. */
	readonly title: string;
	readonly version: string;
	readonly sourceKind: PluginSourceKind;
	/** Safe display label: npm / 市场 / 链接 / git. */
	readonly srcLabel: string;
	readonly scope: "user" | "project";
	readonly enabled: boolean;
	/** Set when an enabled project-scoped install overrides this user-scoped copy. */
	readonly shadowedBy?: "project";
	readonly status: PluginConfigStatus;
	readonly tools: number;
	readonly commands: number;
	readonly hooks: number;
	readonly ui: boolean;
	readonly toolItems: ReadonlyArray<string>;
	readonly commandItems: ReadonlyArray<string>;
	readonly hookItems: ReadonlyArray<string>;
	readonly uiItems: ReadonlyArray<string>;
	readonly panels: ReadonlyArray<PluginPanelRecord>;
	readonly err?: string;
}

/** Configured skills + plugins inventory. */
export interface ExtensibilityReadModel {
	readonly skills: ReadonlyArray<SkillRecord>;
	readonly plugins: ReadonlyArray<PluginRecord>;
	/** Pre-redacted collision / parse notes. Never paths. */
	readonly warnings: ReadonlyArray<string>;
	readonly generatedAt: string;
	readonly unavailableReason?: string;
}

export type ConfigRuntimeEffect = "immediate" | "new-session" | "restart-process";

/** Terminal result of a config mutation. */
export interface ConfigWriteResult {
	readonly applied: boolean;
	readonly runtimeEffect: ConfigRuntimeEffect;
	readonly message?: string;
	readonly contentHash?: string;
}

export interface TokenUsageDayPoint {
	readonly date: string;
	readonly totalTokens: number;
}

/** Safe model id for the homepage usage legend. Never a path. */
export interface TokenUsageModelRef {
	readonly id: string;
}

/** Per-model tokens for one local calendar day. */
export interface TokenUsageModelDayPoint {
	readonly date: string;
	readonly model: string;
	readonly tokens: number;
}

/** Per-model tokens for one local hour of today (`0`–`23`). */
export interface TokenUsageHourPoint {
	readonly hour: number;
	readonly model: string;
	readonly tokens: number;
}

/**
 * Homepage usage read model. Aggregates only: no session files, folders, or
 * other filesystem facts.
 */
export interface TokenUsageReadModel {
	readonly generatedAt: string;
	readonly days: ReadonlyArray<TokenUsageDayPoint>;
	readonly models: ReadonlyArray<TokenUsageModelRef>;
	readonly byModel: ReadonlyArray<TokenUsageModelDayPoint>;
	readonly hours: ReadonlyArray<TokenUsageHourPoint>;
	readonly unavailableReason?: string;
}

/** Loopback endpoint of the native `zetacode stats` dashboard. */
export interface StatsDashboardReadModel {
	readonly available: boolean;
	/** Loopback dashboard URL with a `#/<section>?range=<range>` deep link. */
	readonly url?: string;
	/** User-facing reason when no dashboard answered. */
	readonly reason?: string;
}

/**
 * One workspace row for the workbench/home surfaces. Carries only the
 * opaque workspace id, a basename-only display name and the last-open
 * timestamp. Never a path, cwd or root: paths live in the Host registry.
 */
export interface WorkspaceRecord {
	readonly workspaceId: WorkspaceId;
	/** Basename only. Never a path. */
	readonly name: string;
	readonly lastOpenedAt: string | null;
	readonly active: boolean;
}

/** Workspace inventory read model; the active workspace is optional. */
export interface WorkspaceListReadModel {
	readonly workspaces: ReadonlyArray<WorkspaceRecord>;
	readonly activeWorkspaceId?: WorkspaceId;
	/** Coordinator/default workspace, independent of renderer selection. */
	readonly defaultWorkspaceId?: WorkspaceId;
}

/** Live turn activity for one backend-owned session tab. */
export type SessionTabActivity = "running" | "waiting" | "idle";

/**
 * One backend-owned session tab (mirrors `web-gateway/tabs.ts`). The strip is
 * global and owned by the serving backend; closing a tab never stops its
 * session. Paths are included because the tab strip labels and groups tabs by
 * repo/workspace, matching the TUI/attach tab strip contract.
 */
export interface SessionTabView {
	readonly id: string;
	readonly sessionId: string;
	readonly sessionFile: string | null;
	readonly cwd: string;
	readonly workspace: string;
	readonly projectRoot: string;
	/** Basename of the project/workspace root (repo name in the tab label). */
	readonly repoName: string;
	readonly order: number;
	readonly title?: string;
	readonly createdAt: string;
	readonly updatedAt: string;
	readonly lastActiveAt?: string;
	readonly active: boolean;
	/** False when neither a live wrapper nor an on-disk transcript can be found. */
	readonly available: boolean;
	readonly live: boolean;
	readonly activity?: SessionTabActivity;
	readonly clientCount?: number;
	/** Visible warning for a missing/deleted session file. */
	readonly warning?: string;
}

/** Persisted backend tab strip with live availability/projection. */
export interface SessionTabsView {
	readonly version: 1;
	readonly revision: number;
	readonly tabs: ReadonlyArray<SessionTabView>;
	readonly activeTabId: string | null;
	readonly activeSessionId: string | null;
	readonly updatedAt: string;
	readonly warnings: ReadonlyArray<string>;
}

/** Language requested for the localized settings panel. */
export type SettingsPanelLanguage = "en" | "zh";

/** Control types the Settings panel renders (mirrors the gateway schema DTO). */
export type SettingsPanelControlType =
	| "boolean"
	| "enum"
	| "submenu"
	| "text"
	| "providerLimits"
	| "modelRoles"
	| "multiselect";

/** Section/tab identifiers are open strings; the gateway schema owns the order. */
export type SettingsPanelScope = "global" | "project";

export interface SettingsPanelTab {
	readonly id: string;
	readonly label: string;
}

export interface SettingsPanelOption {
	readonly value: string;
	readonly label: string;
	readonly description?: string;
}

/**
 * One normalized Settings panel row. Sensitive/credential rows are always
 * masked (`secret`, `redacted`, `readonly` true) and can never be written
 * through `settings.panel.set`; the raw credential value never crosses the
 * host boundary.
 */
export interface SettingsPanelEntry {
	readonly path: string;
	readonly label: string;
	readonly description?: string;
	readonly type: SettingsPanelControlType;
	readonly tab: string;
	readonly group?: string;
	readonly value: unknown;
	readonly default?: unknown;
	readonly options?: ReadonlyArray<SettingsPanelOption>;
	readonly values?: ReadonlyArray<string>;
	readonly visible: boolean;
	/** True for credential/sensitive settings. */
	readonly secret: boolean;
	/** True when `value` is a placeholder rather than the stored value. */
	readonly redacted: boolean;
	/** True when the panel must not edit this row. */
	readonly readonly: boolean;
	/** Config layers this web panel reads/writes for the row. */
	readonly scopes: ReadonlyArray<SettingsPanelScope>;
}

/** Full normalized web Settings panel (tabs, section groups, ordered rows). */
export interface SettingsPanelReadModel {
	readonly lang: SettingsPanelLanguage;
	readonly tabs: ReadonlyArray<SettingsPanelTab>;
	readonly groups: Readonly<Record<string, ReadonlyArray<string>>>;
	readonly settings: ReadonlyArray<SettingsPanelEntry>;
	readonly updatedAt: string;
}

// ---------------------------------------------------------------------------
// Session history (`history.list`) — the Resume page's only read model.
// ---------------------------------------------------------------------------

/** Active or archived, exactly as the Host's `/api/sessions[/archived]` split. */
export type SessionHistoryStatus = "active" | "archived";

/** Deterministic latest-task projection (`session/session-task-summary.ts`). */
export type SessionTaskSummaryStatus = "completed" | "incomplete" | "unknown";
export type SessionTaskSummarySource = "completed_turn" | "open_turn" | "none";

export interface SessionTaskSummary {
	readonly status: SessionTaskSummaryStatus;
	/** Latest task's user intent, short single-line plain text. */
	readonly intent?: string;
	/** Last assistant result of that completed turn. Absent while open. */
	readonly result?: string;
	readonly at?: string;
	readonly source: SessionTaskSummarySource;
}

/** Which client created a session or initiated its latest run. */
export type SessionClient = "cli" | "web" | "desktop" | "automation";

/** IM/bot/relay provenance; absent on personal sessions. */
export interface ImSessionOriginSummary {
	readonly kind: "im";
	readonly channel?: string;
	readonly chatId?: string;
	readonly botSessionId?: string;
	readonly workspaceAlias?: string;
	readonly agentId?: string;
	readonly bindingId?: string;
}

export type SessionOriginSummary = ImSessionOriginSummary;

/**
 * One session-history row: opaque ids plus a safe, path-free summary. This
 * mirrors the Host's `SessionHistoryEntry` exactly; the page renders its own
 * view of it and never derives a second store.
 */
export interface SessionHistoryEntry {
	readonly historyId: HistoryEntryId;
	readonly threadId: ThreadId;
	readonly environmentId: EnvironmentId;
	readonly sessionId?: SessionId;
	/** Canonical cwd identity; optional for older Hosts. Never a path. */
	readonly workspaceId?: WorkspaceId;
	/** Full directory basename; never an absolute cwd or session path. */
	readonly workspaceName?: string;
	/** Safe persisted title; absent while the session is untitled. */
	readonly title?: string;
	/** Safe summary snippet; never a path. */
	readonly summary?: string;
	readonly startedAt: string;
	readonly lastActiveAt: string;
	readonly messageCount: number;
	/** Transcript size in bytes; absent for older Hosts. Never a path. */
	readonly sizeBytes?: number;
	readonly status: SessionHistoryStatus;
	readonly pinned?: boolean;
	readonly origin?: SessionOriginSummary;
	readonly client?: SessionClient;
	readonly runClient?: SessionClient;
	readonly taskSummary?: SessionTaskSummary;
}

export interface SessionHistoryReadModel {
	readonly entries: ReadonlyArray<SessionHistoryEntry>;
	readonly total: number;
}

// ---------------------------------------------------------------------------
// Conversation transcript (`conversation.open`) — read-only row detail.
// ---------------------------------------------------------------------------

export type ConversationRole = "user" | "assistant" | "system";

export type ConversationContentBlock =
	| { type: "text"; text: string; truncated?: boolean }
	| { type: "thinking"; text: string; truncated?: boolean }
	| {
			type: "toolCall";
			toolCallId: string;
			toolName: string;
			arguments?: unknown;
			truncated?: boolean;
	  }
	| {
			type: "toolResult";
			toolCallId: string;
			toolName?: string;
			output?: string;
			data?: unknown;
			isError: boolean;
			truncated?: boolean;
	  };

export type ConversationMessageItem = {
	readonly kind: "message";
	readonly itemId: string;
	readonly parentId: string | null;
	readonly createdAt: string;
	readonly role: ConversationRole;
	readonly content: ReadonlyArray<ConversationContentBlock>;
};

export type ConversationCompactionItem = {
	readonly kind: "compaction";
	readonly itemId: string;
	readonly parentId: string | null;
	readonly createdAt: string;
	readonly summary: string;
	readonly shortSummary?: string;
	readonly warning?: string;
};

export type ConversationResetBoundaryItem = {
	readonly kind: "resetBoundary";
	readonly itemId: string;
	readonly parentId: string | null;
	readonly createdAt: string;
};

export type ConversationItem = ConversationMessageItem | ConversationCompactionItem | ConversationResetBoundaryItem;

/** Page of the current active branch, oldest-to-newest. */
export interface ConversationTranscriptPage {
	readonly runtimeEpoch: number;
	readonly sessionId: SessionId;
	readonly branchLeafId: string | null;
	readonly items: ReadonlyArray<ConversationItem>;
	readonly olderCursor?: OpaqueCursor;
	readonly headCursor: OpaqueCursor;
	readonly hasMoreBefore: boolean;
}

/** A conversation surface the page asks to read. */
export type ConversationTarget = { readonly kind: "session"; readonly sessionId: SessionId };

export type ConversationResolvedTarget = {
	readonly kind: "session";
	readonly sessionId: SessionId;
	readonly conversationSessionId: SessionId;
};

export interface ConversationOpenResult {
	readonly target: ConversationResolvedTarget;
	readonly page: ConversationTranscriptPage;
}

/** One Remote SSH host as the read-only pages inventory reports it (no key path). */
export interface RemoteHostRecord {
	readonly name: string;
	readonly host: string;
	readonly username?: string;
	readonly port?: number;
	readonly remotePort: number;
	readonly cwd?: string;
	readonly description?: string;
	readonly scope: "user" | "project";
}

export interface RemoteHostListReadModel {
	readonly hosts: ReadonlyArray<RemoteHostRecord>;
}
