/**
 * Browser-side member completion for an active Team room.
 *
 * The same first-level rule as the TSP composer: the owning main plus its
 * direct Vibe workers. A subagent parented by another worker is nested and is
 * never offered, and the external IM transcript path cannot address members.
 */
import type { TeamAgentNode, TeamGraphReadModel, TeamRoomNode } from "@linxiraos/pages-contract";

/** One member the Team room composer may address with `@`. */
export interface TeamMentionMember {
	readonly agentId: string;
	readonly label: string;
	readonly role: "main" | "worker";
}

/** First-level room members: the owner main, then its direct workers. */
export function teamRoomMentionMembers(
	graph: TeamGraphReadModel,
	room: TeamRoomNode,
): TeamMentionMember[] {
	const nodes = graph.nodes.filter(node => node.clusterId === room.clusterId);
	const roomNodeIds = new Set(
		graph.edges
			.filter(edge => edge.kind === "room" && edge.to === room.nodeId)
			.map(edge => edge.from),
	);
	const constrained = roomNodeIds.size > 0;
	const children = new Map<string, TeamMentionMember[]>();
	for (const node of nodes) {
		if (
			node.kind !== "subagent" ||
			node.parentNodeId === undefined ||
			(constrained && !roomNodeIds.has(node.nodeId))
		)
			continue;
		const member: TeamMentionMember = { agentId: node.agentId, label: node.displayName, role: "worker" };
		const list = children.get(node.parentNodeId);
		if (list) list.push(member);
		else children.set(node.parentNodeId, [member]);
	}
	const owner = nodes.find(
		(node): node is TeamAgentNode =>
			node.kind === "agent" && (node.role === "owner" || children.has(node.nodeId)),
	);
	if (!owner) return [];
	const main: TeamMentionMember = { agentId: owner.agentId, label: owner.displayName, role: "main" };
	const seen = new Set<string>([main.agentId]);
	const members = [main];
	if (room.roomKind === "mains" || room.roomKind === "leader") {
		// A peers room admits registered mains only; membership edges name them.
		for (const node of nodes) {
			if (
				node.kind !== "agent" ||
				node.nodeId === owner.nodeId ||
				(constrained && !roomNodeIds.has(node.nodeId))
			)
				continue;
			if (seen.has(node.agentId)) continue;
			seen.add(node.agentId);
			members.push({ agentId: node.agentId, label: node.displayName, role: "main" });
		}
		return members;
	}
	for (const worker of children.get(owner.nodeId) ?? []) {
		if (seen.has(worker.agentId)) continue;
		seen.add(worker.agentId);
		members.push(worker);
	}
	return members;
}

/** Case-insensitive filter over display name and durable agent id. */
export function filterTeamMentionMembers(
	members: readonly TeamMentionMember[],
	query: string,
): TeamMentionMember[] {
	const needle = query.trim().toLowerCase();
	if (!needle) return [...members];
	return members.filter(
		member => member.label.toLowerCase().includes(needle) || member.agentId.toLowerCase().includes(needle),
	);
}

/** The live `@query` token ending at `caret`, when the draft has one. */
export interface TeamMentionTrigger {
	readonly start: number;
	readonly query: string;
}

const MENTION_BOUNDARY = /[\s([{（【「『，,。.;；:：!?！？、]/u;

export function teamMentionTrigger(value: string, caret: number): TeamMentionTrigger | undefined {
	const end = Math.max(0, Math.min(caret, value.length));
	const before = value.slice(0, end);
	const start = before.lastIndexOf("@");
	if (start < 0) return undefined;
	if (start > 0 && !MENTION_BOUNDARY.test(before[start - 1]!)) return undefined;
	const query = before.slice(start + 1);
	if (/[\s@]/u.test(query)) return undefined;
	return { start, query };
}

/** Replace the live `@query` token with `@label ` and put the caret after it. */
export function applyTeamMention(
	value: string,
	caret: number,
	member: TeamMentionMember,
): { readonly value: string; readonly caret: number } {
	const trigger = teamMentionTrigger(value, caret);
	if (!trigger) return { value, caret };
	const label = member.label.replace(/\s+/gu, " ").trim() || member.agentId;
	const token = `@${label} `;
	return {
		value: `${value.slice(0, trigger.start)}${token}${value.slice(caret)}`,
		caret: trigger.start + token.length,
	};
}

/** Optional target workspace/session carried on `team.room.post` for host scope checks. */
export interface TeamRoomPostTarget {
	readonly workspaceId?: TeamRoomNode["workspaceId"];
	readonly sessionId?: TeamAgentNode["sessionId"];
}

/**
 * The host command shape; an empty target list means the room default (main).
 * The room's workspace (and an optional owner session supplied by the caller)
 * travels with the post so the host can verify context/binding scope.
 */
export function teamRoomPostInput(
	room: TeamRoomNode,
	body: string,
	targets: readonly string[],
	target?: TeamRoomPostTarget,
): {
	readonly roomId: string;
	readonly body: string;
	readonly targets?: ReadonlyArray<string>;
	readonly workspaceId?: NonNullable<TeamRoomNode["workspaceId"]>;
	readonly sessionId?: NonNullable<TeamAgentNode["sessionId"]>;
} {
	const roomId = room.objectId ?? room.nodeId;
	const workspaceId = target?.workspaceId ?? room.workspaceId;
	return {
		roomId,
		body: body.trim(),
		...(targets.length > 0 ? { targets: [...targets] } : {}),
		...(workspaceId !== undefined ? { workspaceId } : {}),
		...(target?.sessionId !== undefined ? { sessionId: target.sessionId } : {}),
	};
}
