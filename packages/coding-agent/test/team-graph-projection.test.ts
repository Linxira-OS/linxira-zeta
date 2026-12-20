import { describe, expect, test } from "bun:test";
import type { ActiveTeamEventRow, ActiveTeamHubSnapshot } from "../src/modes/view-model/overlays/active-team-hub";
import {
	TEAM_GRAPH_ROOM_EVENT_CAP,
	TEAM_GRAPH_TARGET_CAP,
	projectTeamGraph,
} from "../src/server/pages-host/ops/team-projection";

function event(seq: number, targets?: unknown): ActiveTeamEventRow {
	return {
		seq,
		sentAt: `2026-12-20T00:00:${String(seq % 60).padStart(2, "0")}Z`,
		senderId: "main",
		senderName: "Main",
		body: `message ${seq}`,
		...(targets === undefined ? {} : { targets: targets as readonly string[] }),
	};
}

function factsWithEvents(events: readonly ActiveTeamEventRow[]) {
	const snapshot = {
		teamKey: "team-1",
		label: "Owner",
		ownerId: "main",
		agents: [{ id: "main", label: "Main", kind: "main", status: "idle", canObserve: true }],
		rooms: [
			{
				id: "room-1",
				room: "team",
				name: "Team",
				members: [],
				events,
				lastSeq: events.at(-1)?.seq ?? 0,
			},
		],
	} as unknown as ActiveTeamHubSnapshot;
	return {
		mains: [],
		teams: [{ snapshot, sourceSessionId: "session-1" }],
		workspaceNames: new Map(),
		generatedAt: new Date("2026-12-20T00:00:00Z"),
		version: "v1",
	};
}

describe("Team graph room event projection", () => {
	test("preserves explicit targets and bounds the room-event tail", () => {
		const events = Array.from({ length: TEAM_GRAPH_ROOM_EVENT_CAP + 20 }, (_, index) =>
			event(
				index + 1,
				index === TEAM_GRAPH_ROOM_EVENT_CAP + 19 ? ["worker-a", "worker-a", "", 7 as never] : undefined,
			),
		);
		const graph = projectTeamGraph(factsWithEvents(events), {});
		const room = graph.nodes.find(node => node.kind === "db-room");
		expect(room?.kind).toBe("db-room");
		if (room?.kind !== "db-room") return;
		expect(room.events).toHaveLength(TEAM_GRAPH_ROOM_EVENT_CAP);
		expect(room.events?.[0]?.seq).toBe(21);
		expect(room.events?.at(-1)?.seq).toBe(TEAM_GRAPH_ROOM_EVENT_CAP + 20);
		expect(room.events?.at(-1)?.targets).toEqual(["worker-a"]);
	});

	test("caps targets and drops metadata from the graph payload", () => {
		const targets = Array.from({ length: TEAM_GRAPH_TARGET_CAP + 10 }, (_, index) => `worker-${index}`);
		const events = [
			{ ...event(1, targets), metadata: { targets, secret: "not projected" } } as ActiveTeamEventRow,
			event(2),
		];
		const graph = projectTeamGraph(factsWithEvents(events), {});
		const room = graph.nodes.find(node => node.kind === "db-room");
		if (room?.kind !== "db-room") throw new Error("missing room node");
		expect(room.events?.[0]?.targets).toHaveLength(TEAM_GRAPH_TARGET_CAP);
		expect(room.events?.[0]?.targets?.[0]).toBe("worker-0");
		expect(room.events?.[0]).not.toHaveProperty("metadata");
		expect(room.events?.[1]).not.toHaveProperty("targets");
	});
});
