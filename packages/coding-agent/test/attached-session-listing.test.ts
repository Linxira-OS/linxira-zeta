import { describe, expect, test } from "bun:test";
import type {
	BackendLiveSession,
	BackendLiveSessionsResult,
	BackendSessionInfo,
	BackendSessionList,
} from "../src/backend/client";
import { AttachedSessionListing, PickerListingCache } from "../src/modes/controllers/selector-controller";
import type { PickerListing, SessionInfo } from "../src/session/session-listing";

function info(id: string, cwd: string, modified = "2026-12-01T00:00:00Z"): SessionInfo {
	return {
		path: `/sessions/${id}.jsonl`,
		id,
		cwd,
		title: id,
		created: new Date(modified),
		modified: new Date(modified),
		messageCount: 1,
		size: 10,
		firstMessage: id,
		allMessagesText: id,
	};
}

function backend(id: string, cwd: string, extra: Partial<BackendSessionInfo> = {}): BackendSessionInfo {
	return { id, cwd, name: id, modified: "2026-12-02T00:00:00Z", ...extra };
}

function live(id: string, activity: BackendLiveSession["activity"]): BackendLiveSession {
	return { id, activity };
}

function backendList(sessions: BackendSessionInfo[], liveSessions: BackendLiveSession[] = []): BackendSessionList {
	return { sessions, runningSessionIds: [], liveSessions, liveAgents: [] };
}

function liveList(sessions: BackendLiveSession[]): BackendLiveSessionsResult {
	return { sessions, draining: false };
}

describe("AttachedSessionListing", () => {
	test("live refresh never re-lists local sessions or waits for the local scan", async () => {
		const scan = Promise.withResolvers<SessionInfo[]>();
		const listing: PickerListing = { sessions: [info("local-indexed", "/repo")], complete: scan.promise };
		let localLists = 0;
		let backendLists = 0;
		let liveLists = 0;
		const subject = new AttachedSessionListing({
			sessionId: "backend-1",
			listBackend: async () => {
				backendLists++;
				return backendList([backend("backend-1", "/repo")], [live("backend-1", "idle")]);
			},
			listLive: async () => {
				liveLists++;
				return liveList([live("backend-1", "running")]);
			},
			listLocal: async () => {
				localLists++;
				return listing;
			},
			probeLeases: () => ({ held: [], unknown: [] }),
			currentSessionFile: () => null,
			currentRunning: () => false,
		});

		// The first paint resolves while the local full scan is still pending.
		const initial = await subject.initial();
		expect(initial.sessions.map(row => row.id).sort()).toEqual(["backend-1", "local-indexed"]);
		expect(localLists).toBe(1);
		expect(backendLists).toBe(1);

		for (let i = 0; i < 5; i++) await subject.refreshLive();
		expect(localLists).toBe(1);
		expect(liveLists).toBe(5);
		expect(backendLists).toBe(1);

		scan.resolve([info("local-indexed", "/repo"), info("local-scanned", "/repo")]);
		const complete = await subject.completeSessions();
		expect(complete.map(row => row.id).sort()).toEqual(["backend-1", "local-indexed", "local-scanned"]);
		expect(localLists).toBe(1);

		// After the scan lands, a live tick reads its cached rows.
		const refreshed = await subject.refreshLive();
		expect(refreshed.sessions.map(row => row.id).sort()).toEqual(["backend-1", "local-indexed", "local-scanned"]);
		expect(localLists).toBe(1);
	});

	test("standalone picker cache keeps two passes without re-probing cached rows", async () => {
		const scan = Promise.withResolvers<SessionInfo[]>();
		let probes = 0;
		const cache = new PickerListingCache(
			{ sessions: [info("local-a", "/repo")], complete: scan.promise },
			ids => {
				probes++;
				return { held: ids, unknown: [] };
			},
			() => null,
			() => false,
		);
		expect(cache.rows().map(row => row.id)).toEqual(["local-a"]);
		expect(cache.rows()[0]?.liveness).toBe("live");
		expect(probes).toBe(1);

		scan.resolve([info("local-a", "/repo"), info("local-b", "/repo")]);
		expect((await cache.complete).map(row => row.id).sort()).toEqual(["local-a", "local-b"]);
		// Live ticks read the cached pass; probing happened once per pass.
		expect(
			cache
				.rows()
				.map(row => row.id)
				.sort(),
		).toEqual(["local-a", "local-b"]);
		expect(probes).toBe(2);
	});

	test("the backend live roster is the authority for backend row activity", async () => {
		const subject = new AttachedSessionListing({
			sessionId: "backend-1",
			listBackend: async () => backendList([backend("backend-1", "/repo")]),
			listLive: async () => liveList([live("backend-1", "running")]),
			listLocal: async () => ({ sessions: [], complete: Promise.resolve([]) }),
			probeLeases: () => ({ held: [], unknown: [] }),
			currentSessionFile: () => null,
			currentRunning: () => false,
		});
		const initial = await subject.initial();
		expect(initial.sessions[0]?.activity).toBeUndefined();
		const refreshed = await subject.refreshLive();
		expect(refreshed.sessions[0]?.activity).toBe("running");
		expect(refreshed.sessions[0]?.liveness).toBe("live");
	});
});
