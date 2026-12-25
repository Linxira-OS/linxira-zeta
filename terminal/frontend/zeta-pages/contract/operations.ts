/**
 * Local operation-map subset for the zeta-owned Team/Rooms pages.
 *
 * Only the queries and commands those pages call are declared. Shapes are
 * copied from the Host contract and remain type-only; the transport forwards
 * the exact `{ queryName, input }` / `{ commandName, input }` envelopes.
 */
import type {
	LocalRoomEventReadModel,
	LocalRoomMemberReadModel,
	LocalRoomPostReadModel,
	LocalRoomResidentReadModel,
	LocalRoomSummaryReadModel,
} from "./read-models";
import type {
	ConfigWriteResult,
	ExtensibilityReadModel,
	LocalRoomContactsReadModel,
	LocalRoomSnapshotReadModel,
} from "./read-models";
import type {
	ConversationOpenResult,
	ConversationTarget,
	RemoteHostListReadModel,
	SessionHistoryReadModel,
	SessionHistoryStatus,
	SessionTabsView,
	SettingsPanelReadModel,
	StatsDashboardReadModel,
	TeamGraphReadModel,
	TeamNodeLifetime,
	TokenUsageReadModel,
	WorkspaceListReadModel,
} from "./read-models";
import type { AgentId, CommandRequestId, IdempotencyKey, SessionId, ThreadId, WorkspaceId } from "./ids";

export type EmptyInput = Readonly<Record<string, never>>;

export interface QueryInputMap {
	/** Host workspace inventory; used by the tab strip's new-session action. */
	"projects.list": EmptyInput;
	"team.graph.get": {
		readonly workspaceId?: WorkspaceId;
		readonly lifetime?: TeamNodeLifetime;
		/** One main's team; omit for every cluster. */
		readonly clusterId?: string;
		/** Previous graph `version`; an unchanged poll returns a stub. */
		readonly sinceVersion?: string;
	};
	"rooms.list": { readonly viewerId?: string };
	"room.get": { readonly roomId: string };
	"room.log.read": { readonly roomId: string; readonly afterSeq?: number; readonly limit?: number };
	"room.contacts.list": { readonly roomId: string };
	"skills.get": EmptyInput;
	"usage.get": EmptyInput;
	/** Native dashboard endpoint the statistics action probes first. */
	"stats.dashboard": EmptyInput;
	/** Global backend-owned session tab strip (TUI/attach and web share one store). */
	"tabs.list": EmptyInput;
	/** Full localized web Settings panel; credentials are always masked. */
	"settings.panel.get": SettingsPanelGetInput;
	/**
	 * Session history for the Resume page. The Host filters IM, hidden and
	 * archived rows itself; a caller only names the status/limit it wants.
	 */
	"history.list": {
		readonly limit?: number;
		readonly status?: SessionHistoryStatus;
		readonly workspaceId?: WorkspaceId;
		readonly includeIm?: boolean;
		readonly includeHidden?: boolean;
	};
	/** Latest transcript page for one session, read-only. */
	"conversation.open": { readonly target: ConversationTarget; readonly limit?: number };
	/** Read-only Remote SSH host inventory served by this host. */
	"remote.hosts.list": EmptyInput;
}

export interface QueryResultMap {
	/** Host workspace inventory. */
	"projects.list": WorkspaceListReadModel;
	"team.graph.get": TeamGraphReadModel;
	"rooms.list": { readonly rooms: ReadonlyArray<LocalRoomSummaryReadModel> };
	"room.get": LocalRoomSnapshotReadModel;
	"room.log.read": {
		readonly roomId: string;
		readonly events: ReadonlyArray<LocalRoomEventReadModel>;
		readonly lastSeq: number;
	};
	"room.contacts.list": LocalRoomContactsReadModel;
	"skills.get": ExtensibilityReadModel;
	"usage.get": TokenUsageReadModel;
	"stats.dashboard": StatsDashboardReadModel;
	/** Backend-owned session tab strip with live availability and optimistic revision. */
	"tabs.list": SessionTabsView;
	/** Normalized Settings panel payload; credential values stay masked. */
	"settings.panel.get": SettingsPanelReadModel;
	/** Active/archived session history, newest `lastActiveAt` first. */
	"history.list": SessionHistoryReadModel;
	/** Latest transcript page plus the resolved target identity. */
	"conversation.open": ConversationOpenResult;
	/** Remote SSH hosts visible to this serve host; never carries key paths. */
	"remote.hosts.list": RemoteHostListReadModel;
}

export type QueryName = keyof QueryInputMap & keyof QueryResultMap;
export type QueryInput<TName extends QueryName> = QueryInputMap[TName];
export type QueryResult<TName extends QueryName> = QueryResultMap[TName];

export interface CommandInputMap {
	"room.create": {
		readonly roomKind: "super" | "repo" | "main";
		readonly name: string;
		readonly repoRoot?: string;
	};
	"room.member.add": {
		readonly roomId: string;
		readonly memberId: string;
		readonly role: "super" | "repo" | "main" | "resident";
		readonly displayName?: string;
		readonly repoRoot?: string;
		readonly homeSessionId?: string;
	};
	"room.member.remove": { readonly roomId: string; readonly memberId: string };
	"team.room.post": {
		readonly roomId: string;
		readonly body: string;
		/** First-level member ids; absent keeps the room default (main). */
		readonly targets?: ReadonlyArray<string>;
		/** Optional target workspace/session; must match the room's real owner/workspace. */
		readonly workspaceId?: WorkspaceId;
		readonly sessionId?: SessionId;
	};
	/**
	 * Spawn one direct first-level Team worker from the role catalog. Requires
	 * the active Team owner/workspace/session (validated by the Host).
	 */
	"team.worker.spawn": {
		readonly role: string;
		readonly lifecycle?: "resident" | "ephemeral";
		readonly persona?: string;
		readonly name?: string;
		readonly prompt?: string;
		readonly model?: string;
		readonly thinking?: string;
		readonly cwd?: string;
		readonly cli?: "fast" | "good";
		readonly workspaceId?: WorkspaceId;
		readonly sessionId?: SessionId;
	};
	/** Change model/thinking on an existing direct first-level Team worker. */
	"team.worker.configure": {
		readonly workerId: string;
		readonly model?: string;
		readonly thinking?: string;
		readonly workspaceId?: WorkspaceId;
		readonly sessionId?: SessionId;
	};
	"room.post": {
		readonly roomId: string;
		readonly body: string;
		readonly mode?: "parallel" | "serial" | "mention";
		readonly mentions?: ReadonlyArray<string>;
		readonly replyTo?: number;
	};
	"room.markRead": { readonly roomId: string; readonly memberId?: string; readonly seq: number };
	"room.round.stop": { readonly roomId: string; readonly roundId: string };
	"room.resident.park": { readonly roomId: string; readonly agentId: string };
	"room.resident.revive": { readonly roomId: string; readonly agentId: string };
	"plugins.setEnabled": {
		readonly name: string;
		readonly enabled: boolean;
		readonly scope?: "user" | "project";
	};
	"plugins.install": {
		readonly source: string;
		readonly scope?: "user" | "project";
	};
	"plugins.uninstall": {
		readonly name: string;
		readonly scope?: "user" | "project";
	};
	"plugins.upgrade": {
		readonly name: string;
		readonly scope?: "user" | "project";
	};
	/** Hand the probed statistics dashboard deep link to the system browser. */
	"usage.openDashboard": EmptyInput;
	/** Create a live session in an explicitly named registered workspace. */
	"session.create": {
		readonly workspaceId: WorkspaceId;
		readonly noContextFiles?: boolean;
		readonly model?: string;
	};
	/** Open (or refresh) a backend-owned tab for an existing session. */
	"tabs.open": TabsOpenInput;
	/** Activate one tab; `revision` enables optimistic conflict detection. */
	"tabs.activate": TabsActivateInput;
	/** Close one tab view (never stops the backend session). */
	"tabs.close": TabsCloseInput;
	/** Persist one Settings panel path through the existing gateway writer. */
	"settings.panel.set": SettingsPanelSetInput;
	/**
	 * Delete one session's transcript and artifacts. Recorded usage stays by
	 * default; `purgeUsage: true` is the explicit advanced erase. Destructive,
	 * so the page confirms first; a remote caller additionally passes the
	 * Host's fresh step-up for the purge variant.
	 */
	"session.delete": {
		readonly threadId: ThreadId;
		readonly deleteManagedArtifacts?: boolean;
		readonly purgeUsage?: boolean;
	};
}

/** Open (or refresh) a backend-owned tab for an existing session. */
export interface TabsOpenInput {
	readonly sessionId: string;
	readonly cwd?: string;
	readonly title?: string;
	/** Defaults to true: opening activates the tab and updates the Pages selection. */
	readonly activate?: boolean;
	/** Must match the conversation context workspace when one is selected. */
	readonly workspaceId?: WorkspaceId;
}

/** Activate one tab; `revision` enables optimistic conflict detection. */
export interface TabsActivateInput {
	readonly tabId: string;
	readonly revision?: number;
}

/** Close one tab view (never stops the backend session). */
export interface TabsCloseInput {
	readonly tabId: string;
	readonly revision?: number;
}

/** Query input for the localized web Settings panel. */
export interface SettingsPanelGetInput {
	readonly lang?: "en" | "zh";
}

/** Persist one Settings panel path through the existing gateway writer. */
export interface SettingsPanelSetInput {
	readonly path: string;
	readonly value: unknown;
	readonly lang?: "en" | "zh";
}

/** Result of `settings.panel.set`: effective value plus the refreshed panel. */
export interface SettingsPanelSetResult {
	readonly ok: true;
	readonly path: string;
	readonly value: unknown;
	/** Layer that still shadows the written global value, when any. */
	readonly overriddenBy?: string;
	readonly panel: SettingsPanelReadModel;
}

/** Consumed subset of the Host `OperatorStateSnapshot` returned by `session.create`. */
export interface SessionCreateResult {
	readonly sessionId: SessionId;
	readonly sessionTitle?: string;
}

/** Projected facts of one user-initiated first-level Team worker spawn. */
export interface TeamWorkerSpawnResult {
	readonly workerId: string;
	readonly jobId: string;
	readonly role: string;
	readonly cli: "fast" | "good";
	readonly lifecycle?: "resident" | "ephemeral";
	readonly personaId?: string;
	readonly model?: string;
	readonly thinking?: string;
}

/** Outcome of one `team.worker.configure` model/thinking change. */
export interface TeamWorkerConfigureResult {
	readonly workerId: string;
	readonly model?: string;
	readonly thinking?: string;
	/** True when the change was also applied to a live local child session. */
	readonly liveUpdated: boolean;
}

export interface CommandResultMap {
	"room.create": LocalRoomSummaryReadModel;
	"room.member.add": LocalRoomMemberReadModel;
	"room.member.remove": { readonly removed: true };
	"team.room.post": { readonly seq: number };
	"team.worker.spawn": TeamWorkerSpawnResult;
	"team.worker.configure": TeamWorkerConfigureResult;
	"room.post": LocalRoomPostReadModel;
	"room.markRead": { readonly roomId: string; readonly seq: number };
	"room.round.stop": LocalRoomEventReadModel;
	"room.resident.park": LocalRoomResidentReadModel;
	"room.resident.revive": LocalRoomResidentReadModel;
	"plugins.setEnabled": ConfigWriteResult;
	"plugins.install": ConfigWriteResult;
	"plugins.uninstall": ConfigWriteResult;
	"plugins.upgrade": ConfigWriteResult;
	"usage.openDashboard": ConfigWriteResult;
	/** New session snapshot; the pages tab strip consumes its `sessionId`. */
	"session.create": SessionCreateResult;
	"tabs.open": SessionTabsView;
	"tabs.activate": SessionTabsView;
	"tabs.close": SessionTabsView;
	"settings.panel.set": SettingsPanelSetResult;
	"session.delete": ConfigWriteResult;
}

export type CommandName = keyof CommandInputMap & keyof CommandResultMap;
export type CommandInput<TName extends CommandName> = CommandInputMap[TName];
export type CommandResult<TName extends CommandName> = CommandResultMap[TName];

export interface ClientError {
	readonly code: string;
	readonly message: string;
}

export interface ClientQueryRequest<TName extends QueryName = QueryName> {
	readonly queryName: TName;
	readonly input: QueryInput<TName>;
}

export type ClientQueryResponse<TName extends QueryName = QueryName> =
	| { readonly ok: true; readonly queryName: TName; readonly result: QueryResult<TName> }
	| { readonly ok: false; readonly queryName: TName; readonly error: ClientError };

export interface ClientCommandRequest<TName extends CommandName = CommandName> {
	readonly commandName: TName;
	readonly input: CommandInput<TName>;
	readonly idempotencyKey: IdempotencyKey;
	readonly requestId: CommandRequestId;
}

export interface ClientCommandAccepted<TName extends CommandName = CommandName> {
	readonly commandName: TName;
	readonly requestId: CommandRequestId;
	readonly status: "accepted";
	readonly acceptedAt: string;
}

export interface CommandOptions {
	readonly idempotencyKey?: IdempotencyKey;
}

export interface CommandStateBase<TName extends CommandName = CommandName> {
	readonly requestId: CommandRequestId;
	readonly commandName: TName;
}

export interface CommandHandle<TName extends CommandName = CommandName> extends CommandStateBase<TName> {
	readonly status: "local_pending";
	readonly idempotencyKey: IdempotencyKey;
	readonly issuedAt: string;
}

export type CommandReceipt<TName extends CommandName = CommandName> =
	| (CommandStateBase<TName> & {
			readonly status: "completed";
			readonly result: CommandResult<TName>;
			readonly observedAt: string;
	  })
	| (CommandStateBase<TName> & {
			readonly status: "failed";
			readonly error: ClientError;
			readonly observedAt: string;
	  })
	| (CommandStateBase<TName> & {
			readonly status: "rejected";
			readonly reason: string;
			readonly observedAt: string;
	  })
	| (CommandStateBase<TName> & {
			readonly status: "outcome_unknown";
			readonly reason: string;
			readonly observedAt: string;
	  });

export type CommandState<TName extends CommandName = CommandName> =
	| (CommandStateBase<TName> & {
			readonly status: "local_pending";
			readonly idempotencyKey: IdempotencyKey;
			readonly issuedAt: string;
	  })
	| (CommandStateBase<TName> & {
			readonly status: "accepted";
			readonly acceptedAt: string;
	  })
	| CommandReceipt<TName>;

export interface ClientEventBase {
	readonly authorityEpoch: number;
	readonly runtimeEpoch?: number;
	readonly stateVersion: number;
	readonly cursor: string;
	readonly occurredAt: string;
}

export type ClientEvent =
	| (ClientEventBase & { readonly kind: "snapshot"; readonly snapshot: unknown })
	| (ClientEventBase & { readonly kind: "state.changed" })
	| (ClientEventBase & { readonly kind: "command.accepted"; readonly accepted: ClientCommandAccepted })
	| (ClientEventBase & { readonly kind: "command.receipt"; readonly receipt: CommandReceipt })
	| (ClientEventBase & { readonly kind: "resync.required"; readonly reason: string })
	| (ClientEventBase & { readonly kind: "diagnostics.changed" })
	| (ClientEventBase & {
			readonly kind: "conversation.changed";
			readonly sessionId: SessionId;
			readonly streamSeq: number;
			readonly eventSeq: number;
			readonly update: unknown;
	  })
	| (ClientEventBase & { readonly kind: "computer.changed"; readonly change: unknown });

export type SubscriptionScope =
	| { readonly scope: "all" }
	| { readonly scope: "runtime" }
	| { readonly scope: "thread"; readonly threadId: string }
	| { readonly scope: "command"; readonly requestId: CommandRequestId };

export type Unsubscribe = () => void;

export interface ClientBootstrap {
	readonly contractVersion: number;
	readonly commandManifestHash?: string;
	readonly stateVersion?: number;
	readonly cursor?: string;
}

/** Scope handed to `openContext`; the pages never open a context, the transport supports it. */
export interface ClientContextScope {
	readonly sessionId?: SessionId;
	readonly workspaceId?: WorkspaceId;
	readonly threadId?: string;
}

export interface ClientTransport {
	readonly supportsContexts?: boolean;
	openContext?(scope: ClientContextScope): Promise<ClientTransport>;
	bootstrap(): Promise<ClientBootstrap>;
	query<TName extends QueryName>(request: ClientQueryRequest<TName>): Promise<ClientQueryResponse<TName>>;
	command<TName extends CommandName>(request: ClientCommandRequest<TName>): Promise<ClientCommandAccepted<TName>>;
	subscribe(scope: SubscriptionScope, listener: (event: ClientEvent) => void): Unsubscribe;
	close(): Promise<void>;
}

/** The product client surface the pages consume. */
export interface PagesClient {
	bootstrap(): Promise<ClientBootstrap>;
	query<TName extends QueryName>(name: TName, input: QueryInput<TName>): Promise<QueryResult<TName>>;
	command<TName extends CommandName>(
		name: TName,
		input: CommandInput<TName>,
		options?: CommandOptions,
	): Promise<CommandHandle<TName>>;
	subscribe(scope: SubscriptionScope, listener: (event: ClientEvent) => void): Unsubscribe;
	close(): Promise<void>;
}

export type { AgentId, CommandRequestId, IdempotencyKey, SessionId, WorkspaceId };
