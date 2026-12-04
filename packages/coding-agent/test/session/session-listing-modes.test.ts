import { describe, expect, it, spyOn } from "bun:test";
import { listSessions, resolveSessionMode } from "@linxiraos/zeta/session/session-listing";
import { MemorySessionStorage } from "@linxiraos/zeta/session/session-storage";

const SESSION_DIR = "/sessions/modes";

function sessionText(id: string, journal: readonly { mode: string }[] = []): string {
	const header = { type: "session", id, cwd: "/repo", timestamp: "2026-06-27T00:00:00.000Z" };
	return [
		JSON.stringify(header),
		JSON.stringify({ type: "message", message: { role: "user", content: "hello" } }),
		JSON.stringify({ type: "message", message: { role: "assistant", content: "done", stopReason: "stop" } }),
		...journal.map(entry => JSON.stringify({ type: "mode_change", ...entry })),
		"",
	].join("\n");
}

function writeSession(storage: MemorySessionStorage, id: string, journal: readonly { mode: string }[] = []): void {
	storage.writeTextSync(`${SESSION_DIR}/${id}.jsonl`, sessionText(id, journal));
}

describe("session listing modes", () => {
	it("labels each session from its own persisted journal, and no journal reads Normal", async () => {
		const storage = new MemorySessionStorage();
		writeSession(storage, "plain");
		writeSession(storage, "vibe", [{ mode: "vibe" }]);
		writeSession(storage, "team", [{ mode: "team" }]);
		writeSession(storage, "plan", [{ mode: "plan" }]);

		const sessions = (await listSessions(SESSION_DIR, storage)).toSorted((a, b) => a.id.localeCompare(b.id));
		expect(sessions.map(session => [session.id, session.mode, session.modeDetail])).toEqual([
			["plain", "normal", undefined],
			["plan", "normal", "plan"],
			["team", "team", undefined],
			["vibe", "vibe", undefined],
		]);
	});

	it("follows the newest transition: exiting Team reads Normal, and Team supersedes Vibe", async () => {
		const storage = new MemorySessionStorage();
		writeSession(storage, "released", [{ mode: "team" }, { mode: "none" }]);
		writeSession(storage, "promoted", [{ mode: "vibe" }, { mode: "team" }]);
		writeSession(storage, "goal", [{ mode: "vibe" }, { mode: "none" }, { mode: "goal" }]);

		const sessions = (await listSessions(SESSION_DIR, storage)).toSorted((a, b) => a.id.localeCompare(b.id));
		expect(sessions.map(session => [session.id, session.mode, session.modeDetail])).toEqual([
			["goal", "normal", "goal"],
			["promoted", "team", undefined],
			["released", "normal", undefined],
		]);
	});

	it("takes Team over Vibe when both flags are present", () => {
		expect(resolveSessionMode({ team: true, vibe: true })).toBe("team");
		expect(resolveSessionMode({ vibe: true })).toBe("vibe");
		expect(resolveSessionMode({})).toBe("normal");
	});

	it("keeps a transition that scrolled out of the tail but is still in the header window", async () => {
		const storage = new MemorySessionStorage();
		const file = `${SESSION_DIR}/early.jsonl`;
		const header = { type: "session", id: "early", cwd: "/repo", timestamp: "2026-06-27T00:00:00.000Z" };
		storage.writeTextSync(
			file,
			[
				JSON.stringify(header),
				JSON.stringify({ type: "mode_change", mode: "team" }),
				JSON.stringify({ type: "message", message: { role: "user", content: "x".repeat(40_000) } }),
				"",
			].join("\n"),
		);
		const [session] = await listSessions(SESSION_DIR, storage);
		expect(session?.mode).toBe("team");
	});

	it("reads a transition from the tail without scanning the whole transcript", async () => {
		const storage = new MemorySessionStorage();
		writeSession(storage, "short", [{ mode: "vibe" }]);
		const scan = spyOn(storage, "scanLines");
		const sessions = await listSessions(SESSION_DIR, storage);
		expect(sessions[0]?.mode).toBe("vibe");
		expect(scan).not.toHaveBeenCalled();

		const long = new MemorySessionStorage();
		const file = `${SESSION_DIR}/long.jsonl`;
		const header = { type: "session", id: "long", cwd: "/repo", timestamp: "2026-06-27T00:00:00.000Z" };
		long.writeTextSync(
			file,
			[
				JSON.stringify(header),
				JSON.stringify({
					type: "message",
					message: { role: "assistant", content: "x".repeat(40_000), stopReason: "stop" },
				}),
				JSON.stringify({ type: "message", message: { role: "user", content: "again" } }),
				JSON.stringify({ type: "mode_change", mode: "vibe" }),
				"",
			].join("\n"),
		);
		const [tail] = await listSessions(SESSION_DIR, long);
		expect(tail?.mode).toBe("vibe");
	});
});
