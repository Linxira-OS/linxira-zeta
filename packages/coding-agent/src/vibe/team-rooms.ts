/**
 * ADR0038 Team membership over the existing durable RoomLog and IRC/mesh delivery.
 * No executor or transcript store is introduced here. Wire notifications
 * contain room references only: message bodies remain exclusively in rooms.db.
 */
import { createHash } from "node:crypto";
import * as path from "node:path";
import { isRecord } from "@linxiraos/pi-utils";
import { AgentRegistry, isRootAgentRef } from "../registry/agent-registry";
import { RoomDeliveryCoordinator } from "../rooms/delivery";
import { RoomError } from "../rooms/errors";
import { RoomService, extractRoomMentions } from "../rooms/service";
import { createAgentRoomDeliveryPort, resetRoomRuntimeForTests, roomRuntime } from "../rooms/transport";
import type { Room, RoomActor, RoomEvent, RoomEventKind, RoomMember } from "../rooms/types";
export { isTeamRoomId } from "../rooms/types";
import type { VibeOwnerScope } from "./runtime";

export type TeamRoomName = "team" | "mains" | "leader";
export type TeamMemberRole = "owner" | "worker";
export type TeamWorkerLifecycle = "resident" | "ephemeral";
export type TeamRoomOwner = Readonly<VibeOwnerScope>;

export interface TeamWorkerInput {
	readonly id: string;
	readonly role?: string;
	readonly label?: string;
	readonly parentId?: string;
	readonly sessionId?: string;
	readonly sessionFile?: string;
	readonly generation?: number;
	readonly lifecycle?: TeamWorkerLifecycle;
}

export interface TeamRoomMemberView {
	readonly agentId: string;
	readonly role: TeamMemberRole;
	readonly label: string;
	readonly moduleRole?: string;
	readonly generation?: number;
	readonly lifecycle?: TeamWorkerLifecycle;
	readonly homeSessionId?: string;
	readonly status?: "running" | "idle" | "parked" | "aborted" | "gone";
	readonly createdAt?: string;
}

export interface TeamRoomEventView {
	readonly seq: number;
	readonly eventId: string;
	readonly kind: RoomEventKind;
	readonly senderId: string;
	readonly senderName: string;
	readonly sentAt: string;
	readonly body: string;
	readonly replyTo?: number;
	readonly mentions: readonly string[];
	readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface TeamRoomView {
	readonly room: TeamRoomName;
	readonly roomId: string;
	readonly name: string;
	readonly createdAt: string;
	readonly updatedAt: string;
	readonly members: readonly TeamRoomMemberView[];
	readonly events: readonly TeamRoomEventView[];
	readonly lastSeq: number;
	readonly unreadBy: Readonly<Record<string, number>>;
}

export interface TeamRoomSnapshot {
	readonly teamKey: string;
	readonly ownerScope: TeamRoomOwner;
	readonly owner: TeamRoomMemberView;
	readonly team: TeamRoomView;
	readonly mains: TeamRoomView;
	/** Present only after an eligible 3–5 main Leader room has been reconciled. */
	readonly leader?: TeamRoomView;
}

export interface TeamRoomHistory {
	readonly teamKey: string;
	readonly room: TeamRoomName;
	readonly roomId: string;
	readonly events: readonly TeamRoomEventView[];
	readonly lastSeq: number;
}

export interface TeamRoomDeliveryView {
	readonly agentId: string;
	readonly seq: number;
	readonly outcome: "injected" | "woken" | "revived" | "queued" | "failed";
	readonly accepted: boolean;
}

export interface TeamRoomPostResult {
	readonly teamKey: string;
	readonly room: TeamRoomName;
	readonly event: TeamRoomEventView;
	readonly deliveries: readonly TeamRoomDeliveryView[];
	/**
	 * Coordination notice appended when an inbound event is routed to a
	 * first-level worker: the main is not given a turn, but the assignment is
	 * visible in the room log.
	 */
	readonly notice?: TeamRoomEventView;
}

/**
 * Who receives one inbound IM event inside a Team room. External platforms
 * never choose these: the binding does. `main` and `room` leave coordination
 * to the main; `agent` names a direct first-level child of the room owner.
 */
export type TeamImIngressDelivery =
	| { readonly kind: "main" }
	| { readonly kind: "room" }
	| { readonly kind: "agent"; readonly agentId: string };

/**
 * One visible room event authored by a room member. Host-authored inbound IM
 * events are not published: they already came from the bound chat, so echoing
 * them back would duplicate the user's own message.
 */
export interface TeamRoomEventNotice {
	readonly owner: TeamRoomOwner;
	readonly room: TeamRoomName;
	/** Who authored the event: the room main, a direct worker, or a peer main. */
	readonly senderRole: "main" | "worker" | "peer";
	readonly event: TeamRoomEventView;
}

export type TeamRoomEventListener = (notice: TeamRoomEventNotice) => void;

/** One bounded, read-only read of a Team room's durable log for mirroring. */
export interface TeamRoomTail {
	/** Visible agent events in ascending seq order. */
	readonly notices: readonly TeamRoomEventNotice[];
	/** Highest seq examined; pass back as `afterSeq` on the next read. */
	readonly scannedThroughSeq: number;
	/** Current durable room tail at read time, whether or not it was reached. */
	readonly lastSeq: number;
}

export interface TeamRoomTailOptions {
	readonly afterSeq: number;
	/** Small bound so one poll never materializes an unbounded backlog. */
	readonly limit?: number;
}

/** A timer-friendly bound; a backlog is drained across successive reads. */
export const DEFAULT_TEAM_ROOM_TAIL_LIMIT = 50;

const teamRoomEventListeners = new Set<TeamRoomEventListener>();

/**
 * Observe visible room events for outbound IM mirroring. The listener is
 * synchronous and must not throw; delivery is the caller's async concern.
 * Returns an unsubscribe function owned by the subscriber.
 */
export function subscribeTeamRoomEvents(listener: TeamRoomEventListener): () => void {
	teamRoomEventListeners.add(listener);
	return () => {
		teamRoomEventListeners.delete(listener);
	};
}

function publishTeamRoomEvent(
	owner: TeamRoomOwner,
	room: TeamRoomName,
	senderRole: TeamRoomEventNotice["senderRole"],
	event: RoomEvent,
): void {
	const notice: TeamRoomEventNotice = { owner: normalizeOwner(owner), room, senderRole, event: eventView(event) };
	teamRoomEventListeners.forEach(listener => {
		try {
			listener(notice);
		} catch {
			// A mirror must never fail the durable room append.
		}
	});
}

/**
 * The sender roles a top-level IM mirror may see. A nested agent can never be
 * a member, but membership can go stale between reconciliations; requiring the
 * live direct-child relation keeps descendants out of the mirror.
 */
function mirrorSenderRole(
	owner: TeamRoomOwner,
	room: TeamRoomName,
	senderId: string,
): TeamRoomEventNotice["senderRole"] | undefined {
	if (senderId === owner.ownerId) return "main";
	if (room === "mains" || room === "leader") return "peer";
	const ref = AgentRegistry.global().get(senderId);
	if (ref && (ref.kind !== "sub" || ref.parentId !== owner.ownerId)) return undefined;
	return "worker";
}

export interface TeamRoomReadOptions {
	readonly afterSeq?: number;
	readonly limit?: number;
}

function normalizeOwner(owner: TeamRoomOwner): TeamRoomOwner {
	if (!owner.ownerId.trim() || !owner.parentSessionId.trim())
		throw new RoomError("A Team needs an owner and source session id");
	return {
		ownerId: owner.ownerId,
		parentSessionId: owner.parentSessionId,
		parentSessionFile: owner.parentSessionFile ? path.resolve(owner.parentSessionFile) : null,
	};
}

function ownerScopeMetadata(value: unknown): TeamRoomOwner | undefined {
	if (
		!isRecord(value) ||
		typeof value.ownerId !== "string" ||
		typeof value.parentSessionId !== "string" ||
		(value.parentSessionFile !== null && typeof value.parentSessionFile !== "string")
	)
		return undefined;
	return normalizeOwner({
		ownerId: value.ownerId,
		parentSessionId: value.parentSessionId,
		parentSessionFile: value.parentSessionFile,
	});
}

/** Stable across process restart and navigation away from the source transcript. */
export function teamKeyForScope(owner: TeamRoomOwner): string {
	const scope = normalizeOwner(owner);
	return createHash("sha256")
		.update(JSON.stringify([scope.ownerId, scope.parentSessionId, scope.parentSessionFile]))
		.digest("hex")
		.slice(0, 16);
}

function roomId(owner: TeamRoomOwner, room: TeamRoomName): string {
	if (room !== "team" && room !== "mains" && room !== "leader")
		throw new RoomError(`Unknown Team room "${String(room)}"`);
	return `${room}_${teamKeyForScope(owner)}`;
}

function requireMain(agentId: string): void {
	const ref = AgentRegistry.global().get(agentId);
	if (!ref || !isRootAgentRef(ref)) throw new RoomError(`"${agentId}" is not a registered main agent`);
}

function store(): RoomService {
	return roomRuntime().rooms;
}

function isActiveOwnerMember(member: RoomMember | null, owner: TeamRoomOwner): boolean {
	return (
		member?.metadata?.teamKey === teamKeyForScope(owner) &&
		member.metadata.teamRole === "owner" &&
		member.metadata.active !== false
	);
}

function requireActive(owner: TeamRoomOwner, room: TeamRoomName): Room {
	const rooms = store();
	const target = rooms.getRoom(roomId(owner, room));
	const member = rooms.log.getMember(target.id, owner.ownerId);
	if (!isActiveOwnerMember(member, owner)) {
		throw new RoomError("This Team scope is inactive");
	}
	return target;
}

/** Checks durable scope admission without creating a room or borrowing another source's membership. */
export function isActiveTeamScope(owner: TeamRoomOwner): boolean {
	return isActiveOwnerMember(store().log.getMember(roomId(owner, "team"), owner.ownerId), owner);
}

function ownerMetadata(owner: TeamRoomOwner, active = true): Record<string, unknown> {
	return { teamKey: teamKeyForScope(owner), teamRole: "owner", ownerScope: normalizeOwner(owner), active };
}

function putMember(rooms: RoomService, member: Omit<RoomMember, "createdAt">): void {
	const existing = rooms.log.getMember(member.roomId, member.memberId);
	if (existing) {
		rooms.log.updateMember({
			...member,
			// A sync that does not carry a session identity must not erase the
			// membership's live home session (updateMember writes NULL when absent).
			...(member.homeSessionId === undefined && existing.homeSessionId !== undefined
				? { homeSessionId: existing.homeSessionId }
				: {}),
		});
	} else {
		rooms.log.insertMember(member);
	}
}

function retireMember(rooms: RoomService, id: string, memberId: string): void {
	for (const round of rooms.log.listRounds(id)) {
		const target = rooms.log.getRoundTarget(round.roundId, memberId);
		if (target?.status === "pending") rooms.log.setTargetStatus(round.roundId, memberId, "failed");
	}
	rooms.log.deleteMember(id, memberId);
}

/**
 * Creates only the two reserved log rooms; re-entry preserves history and
 * cursors. `homeSessionId` names the live session observing/owning the Team
 * (the attaching session for `/team attach`); the durable scope stays keyed by
 * `owner.parentSessionId`.
 */
export function ensureTeam(owner: TeamRoomOwner, homeSessionId?: string): TeamRoomSnapshot {
	owner = normalizeOwner(owner);
	requireMain(owner.ownerId);
	const rooms = store();
	const ref = AgentRegistry.global().get(owner.ownerId)!;
	rooms.log.transaction(() => {
		for (const room of ["team", "mains"] as const) {
			const id = roomId(owner, room);
			if (!rooms.log.getRoom(id)) {
				// Existing local log audiences: main+residents and cross-main contacts.
				rooms.log.insertRoom({
					id,
					kind: room === "team" ? "main" : "super",
					name: `${room}-${teamKeyForScope(owner)}`,
				});
			}
			putMember(rooms, {
				roomId: id,
				memberId: owner.ownerId,
				role: "main",
				displayName: ref.displayName,
				homeSessionId: homeSessionId ?? owner.parentSessionId,
				metadata: ownerMetadata(owner),
			});
		}
	});
	return snapshot(owner);
}

/**
 * Moves the live owner membership's `homeSessionId` after the same AgentSession
 * mints a new session id on fork/branch. Keeps room delivery pointed at the
 * live owner transcript without changing the durable Team scope.
 */
export function updateTeamOwnerHomeSession(owner: TeamRoomOwner, homeSessionId: string): void {
	const normalized = normalizeOwner(owner);
	const rooms = store();
	rooms.log.transaction(() => {
		for (const room of ["team", "mains"] as const) {
			const id = roomId(normalized, room);
			const member = rooms.log.getMember(id, normalized.ownerId);
			if (
				!member ||
				member.metadata?.teamRole !== "owner" ||
				member.metadata.teamKey !== teamKeyForScope(normalized)
			)
				continue;
			const { createdAt: _createdAt, ...rest } = member;
			rooms.log.updateMember({ ...rest, homeSessionId });
		}
	});
}

/** Reconciles direct workers, never recursively admitting a worker's descendants. */
export function syncMembers(owner: TeamRoomOwner, workers: readonly TeamWorkerInput[]): TeamRoomSnapshot {
	const rooms = store();
	rooms.log.transaction(() => {
		const target = requireActive(owner, "team");
		const ids = new Set<string>();
		const otherRooms = rooms.listRooms().filter(room => /^team_[0-9a-f]{16}$/.test(room.id) && room.id !== target.id);
		for (const worker of workers) {
			const ref = AgentRegistry.global().get(worker.id);
			if (!worker.id.trim() || worker.id === owner.ownerId || ids.has(worker.id))
				throw new RoomError("Duplicate or invalid Team worker id");
			if (otherRooms.some(room => rooms.log.getMember(room.id, worker.id)))
				throw new RoomError(`"${worker.id}" already belongs to another Team source scope`);
			if (
				(ref && (ref.kind !== "sub" || ref.parentId !== owner.ownerId)) ||
				(!ref && worker.parentId !== owner.ownerId) ||
				(worker.parentId !== undefined && worker.parentId !== owner.ownerId)
			) {
				throw new RoomError(`"${worker.id}" is not a direct worker of "${owner.ownerId}"`);
			}
			ids.add(worker.id);
		}
		for (const member of rooms.log.listMembers(target.id)) {
			if (member.memberId !== owner.ownerId && !ids.has(member.memberId))
				retireMember(rooms, target.id, member.memberId);
		}
		for (const worker of workers) {
			putMember(rooms, {
				roomId: target.id,
				memberId: worker.id,
				role: "resident",
				displayName: worker.label ?? worker.role ?? worker.id,
				...(worker.sessionId ? { homeSessionId: worker.sessionId } : {}),
				metadata: {
					teamKey: teamKeyForScope(owner),
					teamRole: "worker",
					...(worker.sessionFile ? { sourceSessionFile: path.resolve(worker.sessionFile) } : {}),
					...(worker.role ? { moduleRole: worker.role } : {}),
					...(worker.generation === undefined ? {} : { generation: worker.generation }),
					...(worker.lifecycle ? { lifecycle: worker.lifecycle } : {}),
				},
			});
		}
	});
	return snapshot(owner);
}

/** Optional explicit main peers; no worker is ever admitted to the mains room. */
export function syncMains(owner: TeamRoomOwner, mainIds: readonly string[]): TeamRoomSnapshot {
	const rooms = store();
	const target = requireActive(owner, "mains");
	const ids = new Set([owner.ownerId, ...mainIds]);
	for (const id of ids) requireMain(id);
	rooms.log.transaction(() => {
		for (const member of rooms.log.listMembers(target.id)) {
			if (!ids.has(member.memberId)) retireMember(rooms, target.id, member.memberId);
		}
		for (const id of ids) {
			if (id === owner.ownerId) continue;
			putMember(rooms, {
				roomId: target.id,
				memberId: id,
				role: "main",
				displayName: AgentRegistry.global().get(id)!.displayName,
				metadata: { teamKey: teamKeyForScope(owner), teamRole: "owner" },
			});
		}
	});
	return snapshot(owner);
}

interface TeamModeSession {
	getTeamModeState?: () => { enabled?: boolean } | undefined;
}

function teamModeEnabled(mainId: string): boolean {
	const session = AgentRegistry.global().get(mainId)?.session as unknown as TeamModeSession | undefined;
	return session?.getTeamModeState?.()?.enabled === true;
}

/**
 * Reconcile the explicit Leader room membership. A Leader room is not `mains`:
 * it has 3–5 live Team-mode roots, a member-matched mention rule, and an
 * unmentioned post fans out to every member. Supplying more than five or fewer
 * than three ids is an error; auto-discovery selects at most five in registry
 * order and never invents members.
 */
export function syncLeader(owner: TeamRoomOwner, mainIds?: readonly string[]): TeamRoomSnapshot {
	owner = normalizeOwner(owner);
	requireActive(owner, "team");
	const discovered = mainIds
		? [owner.ownerId, ...mainIds]
		: [
				owner.ownerId,
				...AgentRegistry.global()
					.list()
					.filter(ref => ref.kind === "main" && teamModeEnabled(ref.id))
					.map(ref => ref.id),
			];
	const ids = [...new Set(discovered)];
	if (ids.length < 3) throw new RoomError("A Leader room needs at least three live Team-mode main agents");
	if (ids.length > 5) {
		if (mainIds) throw new RoomError("A Leader room admits at most five main agents");
		ids.length = 5;
	}
	for (const id of ids) {
		requireMain(id);
		if (!teamModeEnabled(id)) throw new RoomError(`"${id}" is not a live Team-mode main agent`);
	}
	const rooms = store();
	const targetId = roomId(owner, "leader");
	rooms.log.transaction(() => {
		if (!rooms.log.getRoom(targetId)) {
			rooms.log.insertRoom({ id: targetId, kind: "super", name: `leader-${teamKeyForScope(owner)}` });
		}
		const target = rooms.log.getRoom(targetId)!;
		for (const member of rooms.log.listMembers(target.id)) {
			if (!ids.includes(member.memberId)) retireMember(rooms, target.id, member.memberId);
		}
		for (const id of ids) {
			const ref = AgentRegistry.global().get(id)!;
			putMember(rooms, {
				roomId: target.id,
				memberId: id,
				role: "main",
				displayName: ref.displayName,
				...(ref.session?.sessionManager.getSessionId()
					? { homeSessionId: ref.session.sessionManager.getSessionId() }
					: {}),
				metadata: {
					teamKey: teamKeyForScope(owner),
					teamRole: "owner",
					...(id === owner.ownerId ? { ownerScope: normalizeOwner(owner) } : {}),
				},
			});
		}
	});
	return snapshot(owner);
}

/** Create the Leader room only when auto-discovery finds 3–5 eligible mains. */
export function ensureLeader(owner: TeamRoomOwner): TeamRoomSnapshot {
	owner = normalizeOwner(owner);
	const current = snapshot(owner);
	const eligible = [
		owner.ownerId,
		...AgentRegistry.global()
			.list()
			.filter(ref => ref.kind === "main" && ref.id !== owner.ownerId && teamModeEnabled(ref.id))
			.map(ref => ref.id),
	];
	if (eligible.length < 3) return current;
	return syncLeader(owner);
}

/**
 * Revokes room admission; durable events remain readable after exit. The
 * owner's inactive membership row preserves the `ownerScope` so the durable
 * attach key still resolves a later `/team attach <key>` after `/team off`.
 */
export function leaveTeam(owner: TeamRoomOwner): void {
	const normalized = normalizeOwner(owner);
	const rooms = store();
	rooms.log.transaction(() => {
		for (const room of ["team", "mains", "leader"] as const) {
			const id = roomId(normalized, room);
			for (const round of rooms.log.listRounds(id))
				if (round.status === "open") rooms.log.setRoundStatus(round.roundId, "stopped");
			for (const member of rooms.log.listMembers(id)) {
				if (member.memberId !== normalized.ownerId) {
					rooms.log.deleteMember(id, member.memberId);
					continue;
				}
				const { createdAt: _createdAt, ...rest } = member;
				rooms.log.updateMember({
					...rest,
					metadata: { ...member.metadata, active: false },
				});
			}
		}
	});
}

function eventView(event: RoomEvent): TeamRoomEventView {
	return {
		seq: event.seq,
		eventId: event.eventId,
		kind: event.kind,
		senderId: event.actor.id,
		senderName: event.actor.name,
		sentAt: event.sentAt,
		body: event.body,
		mentions: event.mentions,
		...(event.replyTo === undefined ? {} : { replyTo: event.replyTo }),
		...(event.metadata === undefined ? {} : { metadata: event.metadata }),
	};
}

function memberView(member: RoomMember): TeamRoomMemberView {
	const metadata = member.metadata;
	const ref = AgentRegistry.global().get(member.memberId);
	return {
		agentId: member.memberId,
		role: metadata?.teamRole === "worker" ? "worker" : "owner",
		label: member.displayName,
		...(typeof metadata?.moduleRole === "string" ? { moduleRole: metadata.moduleRole } : {}),
		...(typeof metadata?.generation === "number" ? { generation: metadata.generation } : {}),
		...(metadata?.lifecycle === "resident" || metadata?.lifecycle === "ephemeral"
			? { lifecycle: metadata.lifecycle }
			: {}),
		...(member.homeSessionId ? { homeSessionId: member.homeSessionId } : {}),
		createdAt: member.createdAt,
		...(ref ? { status: ref.status } : { status: "gone" as const }),
	};
}

function validateRead(options: TeamRoomReadOptions): void {
	if (options.afterSeq !== undefined && (!Number.isSafeInteger(options.afterSeq) || options.afterSeq < 0))
		throw new RoomError("afterSeq must be a non-negative integer");
	if (options.limit !== undefined && (!Number.isSafeInteger(options.limit) || options.limit <= 0))
		throw new RoomError("limit must be a positive integer");
}

/** Read-only, including after exit; unknown scopes throw rather than creating rooms. */
export function history(
	owner: TeamRoomOwner,
	room: TeamRoomName = "team",
	options: TeamRoomReadOptions = {},
): TeamRoomHistory {
	validateRead(options);
	const rooms = store();
	const target = rooms.getRoom(roomId(owner, room));
	return {
		teamKey: teamKeyForScope(owner),
		room,
		roomId: target.id,
		events: rooms.log.listEvents(target.id, options).map(eventView),
		lastSeq: rooms.log.lastEvent(target.id)?.seq ?? 0,
	};
}

/** Current durable seq without creating a room or touching membership. */
export function teamRoomLastSeq(owner: TeamRoomOwner, room: TeamRoomName = "team"): number {
	return store().log.lastEvent(roomId(owner, room))?.seq ?? 0;
}

/**
 * Read the next visible agent events after `afterSeq` without creating a room
 * or touching membership. Host IM ingress (kind `user`), system/tool events,
 * and non-direct senders are still scanned so the cursor advances past them,
 * but only main/worker/peer notices are returned. An unknown room reads empty.
 */
export function tailTeamRoomEvents(
	owner: TeamRoomOwner,
	room: TeamRoomName = "team",
	options: TeamRoomTailOptions,
): TeamRoomTail {
	if (!Number.isSafeInteger(options.afterSeq) || options.afterSeq < 0)
		throw new RoomError("afterSeq must be a non-negative integer");
	const limit = options.limit ?? DEFAULT_TEAM_ROOM_TAIL_LIMIT;
	if (!Number.isSafeInteger(limit) || limit <= 0) throw new RoomError("limit must be a positive integer");
	const rooms = store();
	const id = roomId(owner, room);
	const lastSeq = rooms.log.lastEvent(id)?.seq ?? 0;
	if (lastSeq <= options.afterSeq) return { notices: [], scannedThroughSeq: options.afterSeq, lastSeq };
	// `listEvents(..., { limit })` returns the newest rows after the cursor; a
	// tail needs the oldest. Bound the range with beforeSeq instead.
	const beforeSeq = Math.min(lastSeq + 1, options.afterSeq + limit + 1);
	const events = rooms.log.listEvents(id, { afterSeq: options.afterSeq, beforeSeq });
	const scope = normalizeOwner(owner);
	const notices: TeamRoomEventNotice[] = [];
	for (const event of events) {
		if (event.kind !== "agent") continue;
		const senderRole = mirrorSenderRole(scope, room, event.actor.id);
		if (senderRole === undefined) continue;
		notices.push({ owner: scope, room, senderRole, event: eventView(event) });
	}
	return {
		notices,
		scannedThroughSeq: events.at(-1)?.seq ?? options.afterSeq,
		lastSeq,
	};
}

/** Read-only projection of both durable rooms and current registry status. */
export function snapshot(owner: TeamRoomOwner, options: TeamRoomReadOptions = {}): TeamRoomSnapshot {
	validateRead(options);
	const rooms = store();
	const view = (room: TeamRoomName, displayName: string): TeamRoomView => {
		const id = roomId(owner, room);
		const target = rooms.getRoom(id);
		const lastSeq = rooms.log.lastEvent(id)?.seq ?? 0;
		const members = rooms.listMembers(id);
		const unreadBy: Record<string, number> = {};
		for (const member of members)
			unreadBy[member.memberId] = Math.max(
				0,
				lastSeq - (rooms.log.readCursor(id, member.memberId)?.readThroughSeq ?? 0),
			);
		return {
			room,
			roomId: target.id,
			name: displayName,
			members: members.map(memberView),
			createdAt: target.createdAt,
			updatedAt: target.updatedAt,
			events: rooms.log.listEvents(id, options).map(eventView),
			lastSeq,
			unreadBy,
		};
	};
	const team = view("team", "Team");
	const mains = view("mains", "Mains");
	const leader = rooms.log.getRoom(roomId(owner, "leader")) ? view("leader", "Leader") : undefined;
	return {
		teamKey: teamKeyForScope(owner),
		ownerScope: normalizeOwner(owner),
		owner: team.members.find(member => member.agentId === owner.ownerId) ?? {
			agentId: owner.ownerId,
			role: "owner",
			label: owner.ownerId,
		},
		team,
		mains,
		...(leader ? { leader } : {}),
	};
}

/**
 * Read-only Team inventory, including owners currently observing another
 * transcript. Defaults to active admission; `includeInactive` also returns
 * exited Teams so `/team attach <key>` can resolve their durable key.
 */
export function listTeamSnapshots(
	options: { limit?: number; includeInactive?: boolean } = {},
): readonly TeamRoomSnapshot[] {
	validateRead(options);
	const rooms = store();
	const result: TeamRoomSnapshot[] = [];
	for (const room of rooms.listRooms()) {
		if (!/^team_[0-9a-f]{16}$/.test(room.id)) continue;
		for (const member of rooms.log.listMembers(room.id)) {
			const scope = ownerScopeMetadata(member.metadata?.ownerScope);
			if (
				member.metadata?.teamRole !== "owner" ||
				!scope ||
				scope.ownerId !== member.memberId ||
				roomId(scope, "team") !== room.id
			)
				continue;
			if (!options.includeInactive && member.metadata.active === false) continue;
			result.push(snapshot(scope, options.limit === undefined ? {} : { limit: options.limit }));
		}
	}
	return result;
}

interface AppendTeamRoomOptions {
	readonly metadata?: Readonly<Record<string, unknown>>;
	readonly replyTo?: number;
	/** Exact first-level recipients; undefined keeps the room default (main for a team room). */
	readonly targets?: readonly string[];
}

/**
 * The default recipient set when the caller does not select members: a Team
 * message goes to its owning main, a peers-room message follows the room
 * policy (every other admitted main).
 */
function defaultRoomTargets(
	owner: TeamRoomOwner,
	room: TeamRoomName,
	members: readonly RoomMember[],
): ReadonlySet<string> {
	if (room === "mains" || room === "leader") return new Set(members.map(member => member.memberId));
	return new Set([owner.ownerId]);
}

async function appendAndDeliver(
	owner: TeamRoomOwner,
	senderId: string,
	body: string,
	room: TeamRoomName,
	options: AppendTeamRoomOptions = {},
): Promise<TeamRoomPostResult> {
	const rooms = store();
	const text = body.trim();
	if (!text) throw new RoomError("A Team room message must not be empty");
	const appended = rooms.log.transaction(() => {
		const target = requireActive(owner, room);
		const sender = rooms.log.getMember(target.id, senderId);
		if (!sender) throw new RoomError(`"${senderId}" is not a member of this Team room`);
		if (room === "mains" || room === "leader") requireMain(senderId);
		const replyEvent = options.replyTo === undefined ? undefined : rooms.log.getEvent(target.id, options.replyTo);
		if (options.replyTo !== undefined && !replyEvent) throw new RoomError("Reply target is not in this Team room");
		const members = rooms.listMembers(target.id);
		// Resolve @id/@label/@moduleRole mentions to current members for every
		// room: a worker can address another worker directly, and a main mention
		// targets only the main. No resolved mention keeps the room policy
		// (Team defaults to its main; Mains/Leader fan out to peers/others).
		let selectedTargets = options.targets;
		if (selectedTargets === undefined) {
			const mentioned = new Set(extractRoomMentions(text).map(value => value.toLocaleLowerCase()));
			const matched = members.filter(member => {
				if (member.memberId === senderId) return false;
				const moduleRole =
					typeof member.metadata?.moduleRole === "string" ? member.metadata.moduleRole.toLowerCase() : undefined;
				return (
					mentioned.has(member.memberId.toLocaleLowerCase()) ||
					mentioned.has(member.displayName.toLocaleLowerCase()) ||
					(moduleRole !== undefined && mentioned.has(moduleRole))
				);
			});
			if (matched.length > 0) selectedTargets = matched.map(member => member.memberId);
		}
		// A reply without an explicit target or mention goes back to the agent
		// whose event was answered (teacher/asker routing), never silently to the
		// room default. Host/user events or a missing member fall back to policy.
		if (
			selectedTargets === undefined &&
			replyEvent?.actor.kind === "agent" &&
			replyEvent.actor.id !== senderId &&
			members.some(member => member.memberId === replyEvent.actor.id)
		) {
			selectedTargets = [replyEvent.actor.id];
		}
		let recipients: RoomMember[];
		if (selectedTargets !== undefined) {
			const selected = new Set(selectedTargets);
			for (const id of selected) {
				if (!members.some(member => member.memberId === id))
					throw new RoomError(`"${id}" is not a member of this Team room`);
			}
			recipients = members.filter(member => member.memberId !== senderId && selected.has(member.memberId));
		} else {
			const defaults = defaultRoomTargets(owner, room, members);
			recipients = members.filter(member => member.memberId !== senderId && defaults.has(member.memberId));
		}
		const metadata =
			options.metadata ??
			(selectedTargets === undefined ? undefined : { targets: recipients.map(member => member.memberId) });
		const event = rooms.log.appendEvent({
			roomId: target.id,
			kind: "agent",
			actor: { kind: "agent", id: senderId, name: sender.displayName },
			body: text,
			mentions: extractRoomMentions(text),
			...(metadata ? { metadata } : {}),
			...(options.replyTo === undefined ? {} : { replyTo: options.replyTo }),
		});
		if (recipients.length === 0) return { event };
		const round = rooms.log.createRound(
			target.id,
			event.seq,
			"parallel",
			recipients.map(member => member.memberId),
		);
		rooms.log.attachEventRound(target.id, event.seq, round.roundId);
		return { event: { ...event, roundId: round.roundId }, round };
	});
	const deliveries = appended.round ? await deliverPendingTeamRoomEvents(owner, room) : [];
	const senderRole = mirrorSenderRole(owner, room, senderId);
	if (senderRole !== undefined) publishTeamRoomEvent(owner, room, senderRole, appended.event);
	return { teamKey: teamKeyForScope(owner), room, event: eventView(appended.event), deliveries };
}

export function post(
	owner: TeamRoomOwner,
	senderId: string,
	body: string,
	room: TeamRoomName = "team",
	targets?: readonly string[],
): Promise<TeamRoomPostResult> {
	return appendAndDeliver(owner, senderId, body, room, targets === undefined ? {} : { targets });
}

/** A reply is another governed room event, never an execution directive. */
export function reply(
	owner: TeamRoomOwner,
	senderId: string,
	body: string,
	replyTo?: number,
	room: TeamRoomName = "team",
): Promise<TeamRoomPostResult> {
	return appendAndDeliver(owner, senderId, body, room, replyTo === undefined ? {} : { replyTo });
}

const deliveryTails = new Map<string, Promise<unknown>>();

/** Retry durable notifications oldest-first without advancing past a failed member. */
export function deliverPendingTeamRoomEvents(
	owner: TeamRoomOwner,
	room: TeamRoomName = "team",
): Promise<TeamRoomDeliveryView[]> {
	const key = roomId(owner, room);
	const task = (deliveryTails.get(key) ?? Promise.resolve()).catch(() => {}).then(() => drainTeamRoom(owner, room));
	deliveryTails.set(key, task);
	void task
		.finally(() => {
			if (deliveryTails.get(key) === task) deliveryTails.delete(key);
		})
		.catch(() => {});
	return task;
}

async function drainTeamRoom(owner: TeamRoomOwner, room: TeamRoomName): Promise<TeamRoomDeliveryView[]> {
	const rooms = store();
	const target = requireActive(owner, room);
	const baseTransport = createAgentRoomDeliveryPort();
	const transport: typeof baseTransport = {
		...baseTransport,
		deliver(member, context, event, round) {
			const actorLabel = event.actor.kind === "agent" ? "agent" : event.actor.kind;
			const replyHint = `Trigger #${event.seq} from ${event.actor.name} (${actorLabel}:${event.actor.id}). Reply with local_room_reply { roomId: "${target.id}", replyTo: ${event.seq} }; an unmentioned reply returns to that sender when they are a room member.`;
			return baseTransport.deliver(member, `${context}\n${replyHint}`, event, round);
		},
	};
	const blocked = new Set<string>();
	const coordinator = new RoomDeliveryCoordinator(
		rooms,
		{
			deliver(member, context, event, round) {
				if (blocked.has(member.memberId)) return Promise.resolve("failed");
				if (!rooms.log.getMember(target.id, owner.ownerId) || !rooms.log.getMember(target.id, member.memberId))
					return Promise.resolve("failed");
				const ref = AgentRegistry.global().get(member.memberId);
				if ((room === "mains" || room === "leader") && (!ref || !isRootAgentRef(ref)))
					return Promise.resolve("failed");
				if (member.metadata?.teamRole === "worker" && ref && (ref.kind !== "sub" || ref.parentId !== owner.ownerId))
					return Promise.resolve("failed");
				const scope = ownerScopeMetadata(member.metadata?.ownerScope);
				const manager = ref?.session?.sessionManager;
				const ownerManagerMatches =
					scope !== undefined &&
					manager !== undefined &&
					manager.getSessionId() === scope.parentSessionId &&
					(manager.getSessionFile() ? path.resolve(manager.getSessionFile()!) : null) === scope.parentSessionFile;
				const attachedOwnerMatches =
					member.metadata?.teamRole === "owner" &&
					manager !== undefined &&
					member.homeSessionId !== undefined &&
					manager.getSessionId() === member.homeSessionId;
				if (scope && !ownerManagerMatches && !attachedOwnerMatches) return Promise.resolve("failed");
				if (
					typeof member.metadata?.sourceSessionFile === "string" &&
					(!ref?.sessionFile || path.resolve(ref.sessionFile) !== member.metadata.sourceSessionFile)
				)
					return Promise.resolve("failed");
				return transport.deliver(member, context, event, round);
			},
		},
		true,
	);
	const deliveries: TeamRoomDeliveryView[] = [];
	for (const round of rooms.log.listRounds(target.id).sort((a, b) => a.triggerSeq - b.triggerSeq)) {
		const result = await coordinator.deliverRound(round.roundId);
		for (const item of result.deliveries) {
			if (!item.accepted) blocked.add(item.memberId);
			deliveries.push({ agentId: item.memberId, seq: item.seq, outcome: item.outcome, accepted: item.accepted });
		}
	}
	return deliveries;
}

/** Host-authored provenance is rendered as the IM user, never as the main agent. */
function hostActor(provenance: Readonly<Record<string, unknown>>): RoomActor {
	const senderName = typeof provenance.senderName === "string" ? provenance.senderName.trim() : "";
	const senderId = typeof provenance.senderId === "string" ? provenance.senderId.trim() : "";
	return { kind: "user", id: "user", name: senderName || senderId || "IM user" };
}

/**
 * Append one host-authored IM event with immutable provenance. External IM
 * platforms only address the bound endpoint/agent: mention text in the body is
 * content, not a directive to route to a specific Team member. Member
 * targeting belongs to the TSP/Web room UI, which owns the member list;
 * mention completion is a UI concern, not an external protocol. `excludeOwner` keeps an explicit one-shot forward
 * from re-notifying the main that already saw the message; `targets` selects
 * the exact recipients of an inbound room binding (main only by default)
 * instead of every member.
 */
/**
 * Append one host-authored IM event with immutable provenance. `excludeOwner`
 * keeps an explicit one-shot forward from re-notifying the main that already
 * saw the message; `targets` selects the exact recipients of an inbound room
 * binding (main only by default) instead of every member. `coordination`
 * appends one system notice for a first-level assignment without giving the
 * main a turn.
 */
async function appendHostEvent(
	owner: TeamRoomOwner,
	body: string,
	provenance: Readonly<Record<string, unknown>>,
	room: TeamRoomName,
	options: {
		excludeOwner?: boolean;
		targets?: (members: readonly RoomMember[]) => readonly string[];
		coordination?: { readonly agentId: string; readonly agentName: string };
	} = {},
): Promise<TeamRoomPostResult> {
	const rooms = store();
	const text = body.trim();
	if (!text) throw new RoomError("A Team room message must not be empty");
	const metadata = { ...provenance, source: "im" };
	const appended = rooms.log.transaction(() => {
		const target = requireActive(owner, room);
		const event = rooms.log.appendEvent({
			roomId: target.id,
			kind: "user",
			actor: hostActor(provenance),
			body: text,
			mentions: extractRoomMentions(text),
			metadata,
		});
		const members = rooms.listMembers(target.id);
		const selected = options.targets ? new Set(options.targets(members)) : undefined;
		const targets = members.filter(
			member =>
				(options.excludeOwner !== true || member.memberId !== owner.ownerId) &&
				(selected === undefined || selected.has(member.memberId)),
		);
		let notice: RoomEvent | undefined;
		if (options.coordination) {
			const sender = hostActor(provenance);
			notice = rooms.log.appendEvent({
				roomId: target.id,
				kind: "system",
				actor: { kind: "system", id: "host", name: "IM relay" },
				body: `IM message from ${sender.name} was assigned to ${options.coordination.agentName} (${options.coordination.agentId}); the main coordinates this Team room.`,
				replyTo: event.seq,
				mentions: [],
				metadata: {
					source: "im",
					coordination: {
						...provenance,
						triggerSeq: event.seq,
						agentId: options.coordination.agentId,
						agentName: options.coordination.agentName,
					},
				},
			});
		}
		if (targets.length === 0) return { event, notice };
		const round = rooms.log.createRound(
			target.id,
			event.seq,
			"parallel",
			targets.map(member => member.memberId),
		);
		rooms.log.attachEventRound(target.id, event.seq, round.roundId);
		return { event: { ...event, roundId: round.roundId }, round, notice };
	});
	const deliveries = appended.round ? await deliverPendingTeamRoomEvents(owner, room) : [];
	return {
		teamKey: teamKeyForScope(owner),
		room,
		event: eventView(appended.event),
		deliveries,
		...(appended.notice ? { notice: eventView(appended.notice) } : {}),
	};
}

/**
 * One-shot forwarding by an authenticated main. The caller already saw the IM
 * message in its own turn, so the event is not delivered back to that main.
 */
export function postForwardedIm(
	owner: TeamRoomOwner,
	body: string,
	provenance: Readonly<Record<string, unknown>>,
	room: TeamRoomName = "team",
): Promise<TeamRoomPostResult> {
	requireMain(owner.ownerId);
	return appendHostEvent(owner, body, provenance, room, { excludeOwner: true });
}

/**
 * Resolve a binding-selected first-level target through its owning main. The
 * live registry must still say the agent is a direct child of the room owner,
 * and the room must still admit it. Nested and foreign workers are explicit
 * errors; external @ text is never consulted.
 */
function requireIngressAgent(
	owner: TeamRoomOwner,
	room: TeamRoomName,
	agentId: string,
): { readonly member: RoomMember } {
	if (room !== "team") throw new RoomError("A first-level IM target requires the Team room");
	const ref = AgentRegistry.global().get(agentId);
	if (!ref) throw new RoomError(`"${agentId}" is not a registered agent`);
	if (ref.kind !== "sub" || ref.parentId !== owner.ownerId) {
		throw new RoomError(`"${agentId}" is not a direct first-level worker of "${owner.ownerId}"`);
	}
	const target = requireActive(owner, room);
	const member = store().log.getMember(target.id, agentId);
	if (!member || member.metadata?.teamRole !== "worker") {
		throw new RoomError(`"${agentId}" is not an active member of this Team room`);
	}
	return { member };
}

/**
 * Inbound IM ingress for a room-bound chat: append one IM-user event with
 * immutable provenance, then deliver it to the binding-selected recipient.
 * External platforms never address a specific member; their @ text is body
 * content only. With no delivery option, the bound main receives the event
 * (Main-only/Team/Main-peers compatibility). A first-level target gives that
 * direct child the turn and leaves the main a coordination notice event. A
 * room target leaves coordination to the main without fanning out to workers.
 */
export function postImIngress(
	owner: TeamRoomOwner,
	body: string,
	provenance: Readonly<Record<string, unknown>>,
	room: TeamRoomName = "team",
	options: { readonly delivery?: TeamImIngressDelivery } = {},
): Promise<TeamRoomPostResult> {
	requireMain(owner.ownerId);
	const delivery = options.delivery ?? { kind: "main" };
	if (delivery.kind === "agent") {
		const { member } = requireIngressAgent(owner, room, delivery.agentId);
		return appendHostEvent(owner, body, provenance, room, {
			targets: () => [delivery.agentId],
			coordination: { agentId: member.memberId, agentName: member.displayName },
		});
	}
	// Feishu/Discord can only @ the bound endpoint. They do not know our
	// worker ids, and a platform mention must never become member routing.
	return appendHostEvent(owner, body, provenance, room, {
		targets: () => [owner.ownerId],
	});
}

/** Resolve a reserved room for an authenticated tool caller; caller identity is host supplied. */
export function teamRoomScopeForMember(
	id: string,
	memberId: string,
	sourceSessionId?: string | null,
): { owner: TeamRoomOwner; room: TeamRoomName } {
	const rooms = store();
	const members = rooms.listMembers(id);
	const owner = ownerScopeMetadata(members.find(member => member.metadata?.ownerScope)?.metadata?.ownerScope);
	if (!owner || !members.some(member => member.memberId === memberId))
		throw new RoomError("Not a member of this active Team room");
	const member = members.find(candidate => candidate.memberId === memberId)!;
	const ref = AgentRegistry.global().get(memberId);
	if (member.metadata?.teamRole === "worker" && ref && (ref.kind !== "sub" || ref.parentId !== owner.ownerId))
		throw new RoomError("Worker identity no longer belongs to this Team owner");
	if (
		typeof member.metadata?.sourceSessionFile === "string" &&
		(!ref?.sessionFile || path.resolve(ref.sessionFile) !== member.metadata.sourceSessionFile)
	)
		throw new RoomError("Worker belongs to another source transcript");
	if (memberId === owner.ownerId) {
		const ownerMember = rooms.log.getMember(roomId(owner, "team"), memberId);
		if (ownerMember?.metadata?.active === false) throw new RoomError("This Team scope is inactive");
		if (
			sourceSessionId !== owner.parentSessionId &&
			(sourceSessionId === undefined || sourceSessionId === null || sourceSessionId !== member.homeSessionId)
		)
			throw new RoomError("This Team belongs to another source transcript");
	}
	const room: TeamRoomName =
		id === roomId(owner, "team") ? "team" : id === roomId(owner, "mains") ? "mains" : "leader";
	if (id !== roomId(owner, room)) throw new RoomError("Invalid Team room scope");
	if (room === "mains" || room === "leader") requireMain(memberId);
	return { owner, room };
}

/** Drop process-local transport state; callers own injected test connections. */
export function resetTeamRoomsForTests(): void {
	resetRoomRuntimeForTests();
	deliveryTails.clear();
}
