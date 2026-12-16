import { describe, expect, it } from "bun:test";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import { pickMostRecentSessionForCwd, type BackendSessionInfo } from "../src/backend/client";
import {
	AgentSessionWrapper,
	SessionOwnedElsewhereError,
	handleAgentEvents,
	sessions,
	startRpcSession,
} from "../src/server/web-gateway/agents";
import { FileSessionStorage } from "../src/session/session-storage";
import type { AgentSession } from "../src/session/agent-session";

const SESSION_STORAGE_MODULE = path.join(import.meta.dir, "../src/session/session-storage.ts");

function uniqueId(label: string): string {
	return `conflict-${label}-${process.pid}-${Bun.nanoseconds()}`;
}

async function writeSessionFixture(
	file: string,
	segmentId: string,
	conversationId: string,
	cwd: string,
): Promise<void> {
	const now = new Date().toISOString();
	await Bun.write(
		file,
		`${JSON.stringify({
			type: "session",
			version: 4,
			id: segmentId,
			segmentId,
			conversationId,
			createdAt: now,
			timestamp: now,
			cwd,
		})}\n`,
	);
}

/** Spawn another process that holds the session lease until stdin closes. */
async function spawnLeaseOwner(tempDir: TempDir, sessionId: string, sessionPath: string) {
	const script = tempDir.join("lease-owner.ts");
	await Bun.write(
		script,
		[
			`import { FileSessionStorage } from ${JSON.stringify(SESSION_STORAGE_MODULE)};`,
			"const release = new FileSessionStorage().claimSession(process.argv[2], process.argv[3]);",
			'process.stdout.write(release ? "claimed\\n" : "refused\\n");',
			"for await (const _ of console) {}",
		].join("\n"),
	);
	const child = Bun.spawn([process.execPath, script, sessionId, sessionPath], {
		stdin: "pipe",
		stdout: "pipe",
		stderr: "pipe",
		env: process.env,
	});
	const reader = child.stdout.getReader();
	const { value } = await reader.read();
	reader.releaseLock();
	expect(new TextDecoder().decode(value).trim()).toBe("claimed");
	return child;
}

describe("backend conflict fixes", () => {
	it("auto-selection skips sessions owned by another local process", () => {
		const sessions: BackendSessionInfo[] = [
			{ id: "owned", cwd: "/repo", modified: "2026-01-02T00:00:00.000Z", ownedExternally: true },
			{ id: "free", cwd: "/repo", modified: "2026-01-01T00:00:00.000Z" },
		];

		expect(pickMostRecentSessionForCwd(sessions, "/repo")?.id).toBe("free");
	});

	it("refuses to start a session whose lease another process owns", async () => {
		using tempDir = TempDir.createSync("@pi-backend-conflict-");
		const segmentId = uniqueId("segment");
		const conversationId = uniqueId("conversation");
		const sessionPath = tempDir.join("owned.jsonl");
		await writeSessionFixture(sessionPath, segmentId, conversationId, tempDir.path());

		const owner = await spawnLeaseOwner(tempDir, segmentId, sessionPath);
		try {
			expect(new FileSessionStorage().isSessionOwnedElsewhere(sessionPath)).toBe(true);
			let caught: unknown;
			try {
				await startRpcSession(conversationId, sessionPath, undefined, undefined, undefined, "cli");
			} catch (error) {
				caught = error;
			}
			expect(caught).toBeInstanceOf(SessionOwnedElsewhereError);
			expect((caught as SessionOwnedElsewhereError).code).toBe("session-owned-elsewhere");
			expect((caught as Error).message).toContain("owned by another live Zeta process");
		} finally {
			owner.stdin.end();
			await owner.exited;
		}
	}, 30_000);

	it("reports the gateway canonical id in the SSE connected frame", async () => {
		const abort = new AbortController();
		const fake = {
			isAlive: () => true,
			realSessionId: "canonical-conversation",
			onEvent: () => () => {},
			getEntryFramesSince: () => null,
		};
		sessions.set("old-segment-alias", fake as never);
		try {
			const response = await handleAgentEvents(
				new Request("http://127.0.0.1/api/agent/old-segment-alias/events", { signal: abort.signal }),
				"old-segment-alias",
			);
			const reader = response.body!.getReader();
			const { value } = await reader.read();
			const frame = JSON.parse(
				new TextDecoder()
					.decode(value)
					.replace(/^data: /, "")
					.trim(),
			) as Record<string, unknown>;
			expect(frame).toEqual({ type: "connected", sessionId: "canonical-conversation" });
			abort.abort();
			await reader.cancel().catch(() => undefined);
		} finally {
			sessions.delete("old-segment-alias");
		}
	});

	it("broadcasts cwd_changed to subscribers after a live session move", async () => {
		using tempDir = TempDir.createSync("@pi-cwd-broadcast-");
		const targetDir = TempDir.createSync("@pi-cwd-target-");
		try {
			let cwd = tempDir.path();
			let sessionFile = tempDir.join("session.jsonl");
			const noop = (): void => {};
			const settings = {
				flush: async () => {},
				reloadForCwd: async () => {},
			};
			const fakeSession = {
				model: null,
				agent: { state: { systemPrompt: [], thinkingLevel: undefined } },
				isStreaming: false,
				isCompacting: false,
				isBashRunning: false,
				autoCompactionEnabled: true,
				autoRetryEnabled: true,
				memoryEnabled: false,
				settings,
				sessionManager: {
					getCwd: () => cwd,
					captureState: () => ({}),
					rollbackMove: async () => {},
					moveSession: async (next: string) => {
						cwd = next;
						sessionFile = path.join(next, "session.jsonl");
					},
					getSessionFile: () => sessionFile,
					getSessionName: () => "cwd-session",
					onEntryAppended: undefined,
					buildSessionContext: () => ({ mode: "none" }),
					getLeafId: () => null,
				},
				goalRuntime: { clearAccounting: noop },
				getQueuedMessages: () => ({ steering: [], followUp: [], liveSteered: 0 }),
				getPlanModeState: () => undefined,
				getGoalModeState: () => undefined,
				getVibeModeState: () => undefined,
				getTeamModeState: () => undefined,
				isGuidedGoalInterviewActive: () => false,
				getTodoPhases: () => [],
				getActiveToolNames: () => [],
				getContextUsage: () => undefined,
				getStateVersion: () => 1,
				setGoalModeState: noop,
				subscribe: () => noop,
				setBeforeNextUserTurn: noop,
				setAfterUserTurn: noop,
				registerSessionChangeCallback: () => noop,
				addDisposer: noop,
				moveSession: async (next: string) => {
					cwd = next;
					sessionFile = path.join(next, "session.jsonl");
				},
				setTitleSystemPrompt: noop,
				refreshProjectScope: async () => {},
				refreshSkillsAndCommands: async () => {},
			};
			const wrapper = new AgentSessionWrapper(fakeSession as unknown as AgentSession, "session-1", sessionFile);
			const events: Array<Record<string, unknown>> = [];
			wrapper.onEvent(event => events.push(event as unknown as Record<string, unknown>));

			const nextCwd = await wrapper.changeCwd(targetDir.path());

			expect(nextCwd).toBe(targetDir.path());
			expect(cwd).toBe(targetDir.path());
			expect(events).toContainEqual({ type: "cwd_changed", cwd: targetDir.path(), sessionId: "session-1" });
		} finally {
			targetDir.removeSync();
		}
	});
});
