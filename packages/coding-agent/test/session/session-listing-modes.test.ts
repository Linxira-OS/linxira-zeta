import { describe, expect, it, spyOn } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { listSessions, resolveSessionMode } from "@linxiraos/zeta/session/session-listing";
import { FileSessionStorage, MemorySessionStorage } from "@linxiraos/zeta/session/session-storage";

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

/** A long session whose only mode_change sits >100 KB from both ends. */
function deepSessionText(id: string, mode: string | undefined): string {
	const header = { type: "session", id, cwd: "/repo", timestamp: "2026-06-27T00:00:00.000Z" };
	return [
		JSON.stringify(header),
		JSON.stringify({ type: "message", message: { role: "user", content: "hello" } }),
		JSON.stringify({
			type: "message",
			message: { role: "assistant", content: "a".repeat(120_000), stopReason: "stop" },
		}),
		...(mode ? [JSON.stringify({ type: "mode_change", mode })] : []),
		JSON.stringify({
			type: "message",
			message: { role: "assistant", content: "b".repeat(120_000), stopReason: "stop" },
		}),
		"",
	].join("\n");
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

	it("reads the newest assistant reply's provider and model, and omits a reply without identity", async () => {
		const storage = new MemorySessionStorage();
		const header = { type: "session", id: "modeled", cwd: "/repo", timestamp: "2026-06-27T00:00:00.000Z" };
		storage.writeTextSync(
			`${SESSION_DIR}/modeled.jsonl`,
			[
				JSON.stringify(header),
				JSON.stringify({ type: "message", message: { role: "user", content: "hello" } }),
				JSON.stringify({
					type: "message",
					message: {
						role: "assistant",
						provider: "anthropic",
						model: "claude-opus-4-6",
						content: "old",
						stopReason: "stop",
					},
				}),
				JSON.stringify({
					type: "message",
					message: {
						role: "assistant",
						provider: "openai",
						model: "gpt-5.2",
						content: "new",
						stopReason: "stop",
					},
				}),
				"",
			].join("\n"),
		);
		const anonymous = { ...header, id: "anonymous" };
		storage.writeTextSync(
			`${SESSION_DIR}/anonymous.jsonl`,
			[
				JSON.stringify(anonymous),
				JSON.stringify({
					type: "message",
					message: { role: "assistant", content: "no identity", stopReason: "stop" },
				}),
				"",
			].join("\n"),
		);
		const sessions = (await listSessions(SESSION_DIR, storage)).toSorted((a, b) => a.id.localeCompare(b.id));
		expect(sessions.map(session => [session.id, session.model])).toEqual([
			["anonymous", undefined],
			["modeled", "openai/gpt-5.2"],
		]);
	});

	it("treats a retired lead journal entry as Normal so it cannot restore Lead mode", async () => {
		const storage = new MemorySessionStorage();
		writeSession(storage, "lead", [{ mode: "vibe" }, { mode: "lead" }]);
		writeSession(storage, "lead-only", [{ mode: "lead" }]);

		const sessions = (await listSessions(SESSION_DIR, storage)).toSorted((a, b) => a.id.localeCompare(b.id));
		expect(sessions.map(session => [session.id, session.mode, session.modeDetail])).toEqual([
			["lead", "normal", undefined],
			["lead-only", "normal", undefined],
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

	it("finds a transition >100 KB before EOF, outside both bounded windows", async () => {
		const storage = new MemorySessionStorage();
		for (const [id, mode] of [
			["deep-team", "team"],
			["deep-vibe", "vibe"],
			["deep-normal", undefined],
		] as const) {
			storage.writeTextSync(`${SESSION_DIR}/${id}.jsonl`, deepSessionText(id, mode));
		}
		const sessions = (await listSessions(SESSION_DIR, storage)).toSorted((a, b) => a.id.localeCompare(b.id));
		expect(sessions.map(session => [session.id, session.mode, session.modeDetail])).toEqual([
			["deep-normal", "normal", undefined],
			["deep-team", "team", undefined],
			["deep-vibe", "vibe", undefined],
		]);
	});

	it("reads a persisted Team transition from a real file far behind the tail", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-resume-modes-"));
		try {
			fs.writeFileSync(path.join(dir, "deep.jsonl"), deepSessionText("deep-file", "team"));
			const [session] = await listSessions(dir, new FileSessionStorage());
			expect(session?.mode).toBe("team");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("caches the backward scan by path/mtime/size and skips it when the tail has the transition", async () => {
		const storage = new MemorySessionStorage();
		storage.writeTextSync(`${SESSION_DIR}/deep.jsonl`, deepSessionText("deep-cache", "team"));
		const range = spyOn(storage, "readTextRange");
		const first = await listSessions(SESSION_DIR, storage);
		expect(first[0]?.mode).toBe("team");
		expect(range).toHaveBeenCalled();
		const calls = range.mock.calls.length;
		const second = await listSessions(SESSION_DIR, storage);
		expect(second).toEqual(first);
		expect(range.mock.calls.length).toBe(calls);

		const shallow = new MemorySessionStorage();
		writeSession(shallow, "shallow", [{ mode: "vibe" }]);
		const shallowRange = spyOn(shallow, "readTextRange");
		expect((await listSessions(SESSION_DIR, shallow))[0]?.mode).toBe("vibe");
		expect(shallowRange).not.toHaveBeenCalled();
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
