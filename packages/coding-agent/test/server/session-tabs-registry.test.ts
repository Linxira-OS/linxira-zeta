/**
 * Backend session-tabs registry: canonical normalization, atomic persistence
 * under the cross-process lock, and optimistic revision bumps.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import {
	loadSessionTabsRegistry,
	normalizeSessionTabsRegistry,
	saveSessionTabsRegistry,
	SESSION_TABS_FILE_ENV,
	SESSION_TABS_FILENAME,
	SESSION_TABS_STATE_SUBDIR,
	SESSION_TABS_VERSION,
	sessionTabsRegistryPath,
	updateSessionTabsRegistry,
	type SessionTabsRegistry,
} from "../../src/server/web-gateway/tabs";

let dir: TempDir;
let filePath: string;

beforeEach(() => {
	dir = TempDir.createSync("@pi-tabs-registry-");
	filePath = path.join(dir.path(), "nested", "tabs.json");
});

afterEach(() => {
	dir.removeSync();
});

function tab(id: string, sessionId: string, overrides: Partial<SessionTabsRegistry["tabs"][number]> = {}) {
	const now = "2026-12-20T00:00:00.000Z";
	return {
		id,
		sessionId,
		sessionFile: `/sessions/${sessionId}.jsonl`,
		cwd: "/work/repo",
		workspace: "/work/repo",
		projectRoot: "/work/repo",
		title: `Session ${sessionId}`,
		order: 0,
		createdAt: now,
		updatedAt: now,
		...overrides,
	};
}

describe("session tabs registry", () => {
	it("resolves under the serve/state config root unless an explicit file overrides it", () => {
		const previous = process.env[SESSION_TABS_FILE_ENV];
		try {
			delete process.env[SESSION_TABS_FILE_ENV];
			const resolved = sessionTabsRegistryPath({});
			expect(resolved.endsWith(path.join(SESSION_TABS_STATE_SUBDIR, SESSION_TABS_FILENAME))).toBe(true);
			expect(sessionTabsRegistryPath({ [SESSION_TABS_FILE_ENV]: filePath })).toBe(path.resolve(filePath));
		} finally {
			if (previous === undefined) delete process.env[SESSION_TABS_FILE_ENV];
			else process.env[SESSION_TABS_FILE_ENV] = previous;
		}
	});

	it("normalizes invalid payloads, duplicate ids/sessions, order and active fallback", () => {
		const normalized = normalizeSessionTabsRegistry({
			revision: -4,
			tabs: [
				{ id: "b", sessionId: "s2", order: 2, cwd: "/repo", projectRoot: "/repo" },
				{ id: "a", sessionId: "s1", order: 1, cwd: "/repo", projectRoot: "/repo" },
				{ id: "a", sessionId: "s3", order: 3 },
				{ id: "c", sessionId: "s1", order: 4 },
				{ sessionId: "missing-id" },
				null,
			],
			activeSessionId: "s2",
			updatedAt: "2026-12-20T01:02:03.000Z",
		});
		expect(normalized.version).toBe(SESSION_TABS_VERSION);
		expect(normalized.revision).toBe(0);
		expect(normalized.tabs.map(entry => entry.id)).toEqual(["a", "b"]);
		expect(normalized.tabs.map(entry => entry.order)).toEqual([0, 1]);
		expect(normalized.tabs.every(entry => typeof entry.createdAt === "string")).toBe(true);
		expect(normalized.activeTabId).toBe("b");
		expect(normalized.activeSessionId).toBe("s2");
		expect(normalized.updatedAt).toBe("2026-12-20T01:02:03.000Z");
		expect(normalizeSessionTabsRegistry(null).tabs).toEqual([]);
	});

	it("publishes atomically and leaves no temp files behind", async () => {
		const saved = await saveSessionTabsRegistry(
			{
				version: SESSION_TABS_VERSION,
				revision: 3,
				tabs: [tab("t1", "s1"), tab("t2", "s2", { order: 1, projectRoot: "/work/other", cwd: "/work/other" })],
				activeTabId: "t2",
				activeSessionId: "s2",
				updatedAt: "2026-12-20T00:00:00.000Z",
			},
			{ filePath },
		);
		expect(saved.revision).toBe(3);
		const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as SessionTabsRegistry;
		expect(raw.tabs.map(entry => entry.sessionId)).toEqual(["s1", "s2"]);
		expect(raw.activeTabId).toBe("t2");
		expect(fs.readdirSync(path.dirname(filePath)).filter(name => name.endsWith(".tmp"))).toEqual([]);

		const loaded = await loadSessionTabsRegistry({ filePath });
		expect(loaded).toEqual(saved);
	});

	it("serializes concurrent read-modify-write updates and preserves every tab", async () => {
		await saveSessionTabsRegistry(
			{
				version: SESSION_TABS_VERSION,
				revision: 0,
				tabs: [],
				activeTabId: null,
				activeSessionId: null,
				updatedAt: "2026-12-20T00:00:00.000Z",
			},
			{ filePath },
		);
		await Promise.all(
			Array.from({ length: 6 }, (_, index) =>
				updateSessionTabsRegistry(
					current => {
						current.tabs.push(tab(`t${index}`, `s${index}`, { order: current.tabs.length }));
						current.revision += 1;
					},
					{ filePath },
				),
			),
		);
		const final = await loadSessionTabsRegistry({ filePath });
		expect(final.revision).toBe(6);
		expect(final.tabs).toHaveLength(6);
		expect(final.tabs.map(entry => entry.order)).toEqual([0, 1, 2, 3, 4, 5]);
	});

	it("degrades a corrupt store to empty and repairs it on the next update", async () => {
		fs.mkdirSync(path.dirname(filePath), { recursive: true });
		fs.writeFileSync(filePath, "{ not json", "utf8");
		const empty = await loadSessionTabsRegistry({ filePath });
		expect(empty.tabs).toEqual([]);
		expect(empty.revision).toBe(0);

		const repaired = await updateSessionTabsRegistry(
			current => {
				current.tabs.push(tab("t1", "s1"));
				current.revision = 1;
				current.activeTabId = "t1";
				current.activeSessionId = "s1";
			},
			{ filePath },
		);
		expect(repaired.tabs).toHaveLength(1);
		expect(repaired.activeTabId).toBe("t1");
		expect((await loadSessionTabsRegistry({ filePath })).activeSessionId).toBe("s1");
	});
});
