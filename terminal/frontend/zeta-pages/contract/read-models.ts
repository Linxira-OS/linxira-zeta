/**
 * Local read-model subset for the zeta-owned Team/Rooms pages.
 *
 * Copied from the Host contract (`packages/coding-agent/src/server/pages-host/contract/read-models.ts`)
 * so this standalone entry has no dependency on web-app or packages/* source.
 * Shapes are type-only and must stay byte-compatible with the Host.
 */
import type { AgentId, SessionId, WorkspaceId } from "./ids";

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
