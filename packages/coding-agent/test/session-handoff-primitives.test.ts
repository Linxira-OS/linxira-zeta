import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, setAgentDir, TempDir } from "@linxiraos/pi-utils";
import { SessionHandoffBusyError } from "../src/session/agent-session";
import { SessionManager } from "../src/session/session-manager";
import { isSessionLeaseHeld } from "../src/session/session-storage";
import { createTestSession } from "./utilities";

let tempDir: TempDir | undefined;
let previousAgentDir: string | undefined;

afterEach(() => {
	__resetDirsFromEnvForTests();
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	previousAgentDir = undefined;
	tempDir = undefined;
});

function setupTemp(prefix: string): TempDir {
	tempDir = TempDir.createSync(prefix);
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	setAgentDir(tempDir.join("agent"));
	return tempDir;
}

describe("SessionManager handoff primitives", () => {
	it("suspends writes, releases the lease, and revives only while the disk stamp is unchanged", async () => {
		const temp = setupTemp("@pi-handoff-manager-");
		const cwd = temp.join("repo");
		fs.mkdirSync(cwd, { recursive: true });
		const manager = SessionManager.create(cwd, temp.join("sessions"));
		await manager.ensureOnDisk();
		await manager.flush();
		expect(manager.isSessionOnDisk()).toBe(true);
		expect(manager.claimOwnership({ failClosed: true })).toBe(true);
		const file = manager.getSessionFile()!;
		const before = fs.readFileSync(file, "utf8");
		const stamp = await manager.suspendForHandoff();
		expect(stamp.file).toBe(file);
		expect(stamp.segmentId).toBe(manager.getSegmentId());
		expect(stamp.conversationId).toBe(manager.getSessionId());
		expect(stamp.size).toBe(Buffer.byteLength(before));
		expect(manager.isHandoffFrozen).toBe(true);
		expect(isSessionLeaseHeld(stamp.segmentId)).toBe(false);

		// A write while frozen never touches the file but is retained for rollback.
		manager.appendModeChange("plan");
		expect(fs.readFileSync(file, "utf8")).toBe(before);
		expect(manager.resumeAfterFailedHandoff(stamp)).toBe(true);
		expect(manager.isHandoffFrozen).toBe(false);
		await manager.ensureOnDisk();
		await manager.flush();
		expect(fs.readFileSync(file, "utf8")).toContain("mode_change");
		await manager.close();
	});

	it("refuses to resume when the suspended file changed or vanished", async () => {
		const temp = setupTemp("@pi-handoff-manager-changed-");
		const cwd = temp.join("repo");
		fs.mkdirSync(cwd, { recursive: true });
		const manager = SessionManager.create(cwd, temp.join("sessions"));
		await manager.ensureOnDisk();
		await manager.flush();
		expect(manager.claimOwnership({ failClosed: true })).toBe(true);
		const file = manager.getSessionFile()!;
		const stamp = await manager.suspendForHandoff();
		fs.appendFileSync(
			file,
			`${JSON.stringify({ type: "custom", id: "x", parentId: null, timestamp: new Date().toISOString(), customType: "x", content: "x", display: false })}\n`,
		);
		expect(manager.resumeAfterFailedHandoff(stamp)).toBe(false);
		// Fail-closed: the manager stays frozen rather than clobbering the new content.
		expect(manager.isHandoffFrozen).toBe(true);
		expect(manager.resumeAfterFailedHandoff(stamp)).toBe(false);
	});
});

describe("AgentSession handoff boundary", () => {
	it("rejects new input while pending, reports blockers, and re-opens on endHandoff", async () => {
		const { session, cleanup } = await createTestSession({ inMemory: true });
		try {
			const boundary = await session.beginHandoff({ wait: false });
			expect(boundary.ok).toBe(true);
			expect(session.isHandoffPending).toBe(true);
			await expect(session.prompt("hello")).rejects.toBeInstanceOf(SessionHandoffBusyError);
			await expect(session.steer("hello")).rejects.toBeInstanceOf(SessionHandoffBusyError);
			await expect(session.followUp("hello")).rejects.toBeInstanceOf(SessionHandoffBusyError);

			const release = Promise.withResolvers<void>();
			const waiting = session.waitForUser(() => release.promise);
			expect(session.handoffBlockers().some(reason => reason.includes("user approval or dialog"))).toBe(true);
			release.resolve();
			await waiting;

			Object.defineProperty(session, "isStreaming", { configurable: true, get: () => true });
			Object.defineProperty(session, "getAsyncJobTree", { configurable: true, value: () => null });
			Object.defineProperty(session, "getAsyncJobSnapshot", {
				configurable: true,
				value: () => ({ running: [{ id: "job-1" }], recent: [], delivery: { queued: 0, delivering: false } }),
			});
			const blockers = session.handoffBlockers();
			expect(blockers.some(reason => reason.includes("streaming"))).toBe(true);
			expect(blockers.some(reason => reason.includes("running background job"))).toBe(true);
			const timedOut = await session.beginHandoff({ wait: true, timeoutMs: 10 });
			expect(timedOut.ok).toBe(false);
			expect(timedOut.reasons.some(reason => reason.includes("streaming"))).toBe(true);

			delete (session as unknown as Record<string, unknown>).isStreaming;
			delete (session as unknown as Record<string, unknown>).getAsyncJobTree;
			delete (session as unknown as Record<string, unknown>).getAsyncJobSnapshot;
			session.endHandoff();
			expect(session.isHandoffPending).toBe(false);
			expect(session.handoffBlockers()).toEqual([]);
		} finally {
			await cleanup();
		}
	});
});
