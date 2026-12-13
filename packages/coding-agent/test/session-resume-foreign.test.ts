import { describe, expect, it } from "bun:test";
import { listSessions, resolveResumableSession } from "@linxiraos/zeta/session/session-listing";
import { MemorySessionStorage } from "@linxiraos/zeta/session/session-storage";

const DIR = "/sessions/foreign";
const SESSION_ID = "01a26e82-b4f5-7058-8c4b-b22f6109792a";
const FILE = `${DIR}/2026-12-13T11-57-00-000Z_${SESSION_ID}.jsonl`;

function writeForeignSession(storage: MemorySessionStorage): void {
	storage.writeTextSync(
		FILE,
		[
			JSON.stringify({
				type: "session",
				id: SESSION_ID,
				cwd: "/repo",
				title: "Backend session",
				timestamp: "2026-12-13T11:57:00.000Z",
				origin: "chrome",
			}),
			JSON.stringify({ type: "message", message: { role: "user", content: "continue this" } }),
			"",
		].join("\n"),
	);
}

describe("explicit resume of another client's session", () => {
	it("finds an origin-stamped session by id while the picker keeps it hidden", async () => {
		const storage = new MemorySessionStorage();
		writeForeignSession(storage);

		expect(await listSessions(DIR, storage)).toEqual([]);

		const match = await resolveResumableSession(SESSION_ID, "/repo", DIR, storage);
		expect(match?.scope).toBe("local");
		expect(match?.session.id).toBe(SESSION_ID);
	});
});
