import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, setAgentDir, TempDir } from "@linxiraos/pi-utils";
import { resetMemoryForTests } from "@linxiraos/pi-mnemopi";
import { WebConfig } from "@linxiraos/zeta/config/web-config";
import { AgentStorage } from "@linxiraos/zeta/session/agent-storage";
import { closeSessionIndex } from "@linxiraos/zeta/session/session-index";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import type { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AgentSessionWrapper, sessions } from "../../src/server/web-gateway/agents";
import { invalidateSessionListCache } from "../../src/server/web-gateway/sessions";
import { __resetSessionHandoffStateForTests } from "../../src/server/web-gateway/session-handoff";
import { __resetSessionDeletionTombstonesForTests } from "../../src/server/web-gateway/session-tombstones";
import { webGatewayFetch } from "../../src/server/web-gateway";

let dir: TempDir;
let repo: string;
let previousAgentDir: string | undefined;
let previousTrashDir: string | undefined;
let previousApiKey: string | undefined;
const cleanupSessions: string[] = [];

interface FakeOptions {
	id: string;
	file: string;
	cwd: string;
	blockers?: string[];
	beginOk?: boolean;
	beginReasons?: string[];
}

function fakeInner(options: FakeOptions, events: string[]): AgentSession {
	const noop = (): void => {};
	const manager = {
		getSessionName: () => "Test session",
		getCwd: () => options.cwd,
		getSessionFile: () => options.file,
		getSessionId: () => options.id,
		getSegmentId: () => options.id,
		onEntryAppended: undefined as unknown,
		buildSessionContext: () => ({ mode: "none" }),
		getLeafId: () => null,
		ensureOnDisk: async () => {
			events.push("ensureOnDisk");
		},
		flush: async () => {
			events.push("flush");
		},
		claimOwnership: () => true,
		releaseOwnershipClaim: () => undefined,
	};
	const session = {
		model: null,
		agent: { state: { systemPrompt: [], thinkingLevel: undefined }, hasQueuedMessages: () => false },
		isStreaming: false,
		isCompacting: false,
		isBashRunning: false,
		isEvalRunning: false,
		isDisposed: false,
		hasAdmittedSubmission: false,
		autoCompactionEnabled: true,
		autoRetryEnabled: true,
		settings: { "compaction.enabled": false },
		sessionManager: manager,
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
		beginHandoff: async () => {
			events.push("beginHandoff");
			return options.beginOk === false
				? { ok: false, reasons: options.beginReasons ?? ["session is streaming"] }
				: { ok: true, reasons: [] };
		},
		endHandoff: () => {
			events.push("endHandoff");
		},
		handoffBlockers: () => options.blockers ?? [],
		flushToDisk: async () => {
			events.push("flushToDisk");
		},
		beginDispose: () => {
			events.push("beginDispose");
		},
		dispose: async () => {
			events.push("dispose");
		},
	};
	return session as unknown as AgentSession;
}

function registerFake(options: FakeOptions) {
	const events: string[] = [];
	const inner = fakeInner(options, events);
	const wrapper = new AgentSessionWrapper(inner, options.id, options.file);
	const listeners: Array<() => void> = [];
	const unsubscribe = wrapper.onEvent(() => {});
	listeners.push(unsubscribe);
	sessions.set(options.id, wrapper);
	cleanupSessions.push(options.id);
	return {
		wrapper,
		events,
		inner,
		addClient: () => listeners.push(wrapper.onEvent(() => {})),
		removeClient: () => listeners.pop()?.(),
	};
}

function writeSessionFile(file: string, segmentId: string, conversationId: string, cwd: string, messages = true): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const now = new Date().toISOString();
	const lines = [
		JSON.stringify({
			type: "session",
			version: 4,
			id: segmentId,
			segmentId,
			conversationId,
			createdAt: now,
			timestamp: now,
			cwd,
		}),
	];
	if (messages) {
		lines.push(
			JSON.stringify({
				type: "message",
				id: "u1",
				parentId: null,
				timestamp: now,
				message: { role: "user", content: "hello", timestamp: Date.now() },
			}),
		);
	}
	fs.writeFileSync(file, `${lines.join("\n")}\n`, "utf8");
}

async function spawnLeaseOwner(sessionId: string, sessionFile: string) {
	const script = path.join(dir.path(), "lease-owner.ts");
	await Bun.write(
		script,
		[
			`import { FileSessionStorage } from ${JSON.stringify(path.join(import.meta.dir, "../../src/session/session-storage.ts"))};`,
			"const release = new FileSessionStorage().claimSession(process.argv[2], process.argv[3], { failClosed: true });",
			'process.stdout.write(release ? "claimed\\n" : "refused\\n");',
			"for await (const _ of console) {}",
		].join("\n"),
	);
	const child = Bun.spawn([process.execPath, script, sessionId, sessionFile], {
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

function call(pathname: string, init?: RequestInit): Promise<Response> {
	return webGatewayFetch(new Request(`http://127.0.0.1:43143${pathname}`, init), "127.0.0.1");
}

function post(body: unknown): RequestInit {
	return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

beforeEach(() => {
	dir = TempDir.createSync("@pi-handoff-gateway-");
	repo = path.join(dir.path(), "repo");
	fs.mkdirSync(repo, { recursive: true });
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	previousTrashDir = process.env.ZETA_TRASH_DIR;
	previousApiKey = process.env.ANTHROPIC_API_KEY;
	setAgentDir(path.join(dir.path(), "agent"));
	process.env.ZETA_TRASH_DIR = path.join(dir.path(), "trash");
	process.env.ANTHROPIC_API_KEY = "test-key";
	invalidateSessionListCache();
	WebConfig.resetShared();
	__resetSessionHandoffStateForTests();
	__resetSessionDeletionTombstonesForTests();
});

afterEach(async () => {
	for (const id of cleanupSessions.splice(0)) {
		const wrapper = sessions.get(id);
		sessions.delete(id);
		if (wrapper?.isAlive()) await wrapper.destroy().catch(() => undefined);
	}
	for (const [id, wrapper] of [...sessions]) {
		sessions.delete(id);
		if (wrapper?.isAlive()) await wrapper.destroy().catch(() => undefined);
	}
	__resetSessionHandoffStateForTests();
	__resetSessionDeletionTombstonesForTests();
	invalidateSessionListCache();
	WebConfig.resetShared();
	closeSessionIndex();
	AgentStorage.close();
	resetMemoryForTests();
	if (previousApiKey === undefined) delete process.env.ANTHROPIC_API_KEY;
	else process.env.ANTHROPIC_API_KEY = previousApiKey;
	if (previousTrashDir === undefined) delete process.env.ZETA_TRASH_DIR;
	else process.env.ZETA_TRASH_DIR = previousTrashDir;
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	__resetDirsFromEnvForTests();
	try {
		fs.rmSync(dir.path(), { recursive: true, force: true });
	} catch {
		// A real session runtime handle can outlive dispose briefly on Windows.
	}
});

describe("session handoff gateway routes", () => {
	it("lists live sessions cheaply with ids, file, cwd and attached client count", async () => {
		const file = path.join(repo, "live.jsonl");
		writeSessionFile(file, "conv-live", "conv-live", repo, false);
		const fake = registerFake({ id: "conv-live", file, cwd: repo });
		fake.addClient();
		const response = await call("/api/sessions/live");
		expect(response.status).toBe(200);
		const body = (await response.json()) as { sessions: Array<Record<string, unknown>>; draining?: boolean };
		expect(body.draining).toBe(false);
		expect(body.sessions).toHaveLength(1);
		expect(body.sessions[0]).toMatchObject({
			id: "conv-live",
			segmentId: "conv-live",
			conversationId: "conv-live",
			sessionFile: file,
			cwd: repo,
			activity: "idle",
			attachedClients: 2,
			owner: "host",
		});
	});

	it("refuses local handoff with multiple clients, then prepares, blocks input, commits and releases the wrapper", async () => {
		const file = path.join(repo, "handoff.jsonl");
		writeSessionFile(file, "conv-ho", "conv-ho", repo, false);
		const fake = registerFake({ id: "conv-ho", file, cwd: repo });
		fake.addClient();

		const refused = await call("/api/sessions/conv-ho/handoff/local", post({ nonce: "nonce-multi-1" }));
		expect(refused.status).toBe(409);
		expect(await refused.json()).toMatchObject({ code: "session-multiple-clients", attachedClients: 2 });

		// One attached client (the default registration) is allowed.
		fake.removeClient();
		const prepared = await call(
			"/api/sessions/conv-ho/handoff/local",
			post({ nonce: "nonce-prepare-1", timeoutMs: 0 }),
		);
		expect(prepared.status).toBe(200);
		const preparedBody = (await prepared.json()) as Record<string, unknown>;
		expect(preparedBody).toMatchObject({
			ok: true,
			nonce: "nonce-prepare-1",
			sessionId: "conv-ho",
			sessionFile: file,
			cwd: repo,
			idle: true,
		});
		expect(fake.wrapper.handoffNonce).toBe("nonce-prepare-1");

		const blocked = await call("/api/agent/conv-ho", post({ type: "prompt", message: "hello" }));
		expect(blocked.status).toBe(409);
		expect(await blocked.json()).toMatchObject({ code: "session-handoff-in-progress" });

		const committed = await call("/api/sessions/conv-ho/handoff/local/commit", post({ nonce: "nonce-prepare-1" }));
		expect(committed.status).toBe(200);
		expect(await committed.json()).toMatchObject({
			ok: true,
			terminated: true,
			sessionId: "conv-ho",
			sessionFile: file,
			cwd: repo,
		});
		expect(sessions.get("conv-ho")).toBeUndefined();
		expect(fake.events).toContain("dispose");
		// Idempotent commit replay.
		const replay = await call("/api/sessions/conv-ho/handoff/local/commit", post({ nonce: "nonce-prepare-1" }));
		expect(replay.status).toBe(200);
		expect(await replay.json()).toMatchObject({ ok: true, terminated: true });
	});

	it("returns 409 busy reasons from prepare and re-opens input", async () => {
		const file = path.join(repo, "busy.jsonl");
		writeSessionFile(file, "conv-busy", "conv-busy", repo, false);
		const fake = registerFake({
			id: "conv-busy",
			file,
			cwd: repo,
			beginOk: false,
			beginReasons: ["session is streaming", "session has queued input"],
		});
		const response = await call(
			"/api/sessions/conv-busy/handoff/local",
			post({ nonce: "nonce-busy-1", timeoutMs: 0 }),
		);
		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({
			code: "session-busy",
			reasons: ["session is streaming", "session has queued input"],
		});
		expect(fake.wrapper.handoffNonce).toBeUndefined();
	});

	it("terminates a live wrapper for /exit without touching the transcript file", async () => {
		const file = path.join(repo, "terminate.jsonl");
		writeSessionFile(file, "conv-term", "conv-term", repo, false);
		const before = fs.readFileSync(file, "utf8");
		const fake = registerFake({ id: "conv-term", file, cwd: repo });
		const first = await call("/api/sessions/conv-term/terminate", { method: "POST" });
		expect(first.status).toBe(200);
		expect(await first.json()).toMatchObject({ ok: true, terminated: true, live: false, sessionId: "conv-term" });
		expect(sessions.get("conv-term")).toBeUndefined();
		expect(fake.events).toContain("dispose");
		expect(fs.readFileSync(file, "utf8")).toBe(before);
		const second = await call("/api/sessions/conv-term/terminate", { method: "POST" });
		expect(second.status).toBe(200);
		expect(await second.json()).toMatchObject({ ok: true, terminated: false, live: false });
	});

	it("adopts a real standalone file idempotently and reports lease races as 409", async () => {
		const segmentId = `seg-adopt-${process.pid}-${Bun.nanoseconds()}`;
		const conversationId = `conv-adopt-${process.pid}-${Bun.nanoseconds()}`;
		const dirPath = SessionManager.getDefaultSessionDir(repo);
		const file = path.join(dirPath, `2026-12-20T00-00-00-000Z_${segmentId}.jsonl`);
		writeSessionFile(file, segmentId, conversationId, repo, true);
		const stat = fs.statSync(file);
		const base = {
			nonce: "nonce-adopt-1234",
			sessionFile: file,
			sessionId: conversationId,
			segmentId,
			conversationId,
			cwd: repo,
			size: stat.size,
			mtimeMs: stat.mtimeMs,
		};

		const missing = await call("/api/sessions/adopt", post({ ...base, sessionFile: path.join(repo, "nope.jsonl") }));
		expect(missing.status).toBe(404);

		const prepared = await call("/api/sessions/adopt", post(base));
		expect(prepared.status).toBe(200);
		expect(await prepared.json()).toMatchObject({
			ok: true,
			nonce: "nonce-adopt-1234",
			sessionId: conversationId,
			sessionFile: file,
			cwd: repo,
			live: false,
		});
		const idempotent = await call("/api/sessions/adopt", post(base));
		expect(idempotent.status).toBe(200);
		const conflict = await call("/api/sessions/adopt", post({ ...base, nonce: "nonce-adopt-other" }));
		expect(conflict.status).toBe(409);
		expect(await conflict.json()).toMatchObject({ code: "adoption-in-progress" });

		const changed = await call("/api/sessions/adopt/commit", post({ nonce: base.nonce, size: stat.size + 1 }));
		expect(changed.status).toBe(409);
		expect(await changed.json()).toMatchObject({ code: "session-file-changed" });

		// Re-prepare under a fresh nonce, then race a foreign lease owner before commit.
		const leaseOwner = await spawnLeaseOwner(segmentId, file);
		try {
			const retry = { ...base, nonce: "nonce-adopt-retry" };
			const rePrepared = await call("/api/sessions/adopt", post(retry));
			expect(rePrepared.status).toBe(200);
			const leased = await call("/api/sessions/adopt/commit", post({ nonce: retry.nonce }));
			expect(leased.status).toBe(409);
			expect(await leased.json()).toMatchObject({ code: "session-owned-elsewhere" });
		} finally {
			leaseOwner.stdin.end();
			await leaseOwner.exited;
		}

		const finalNonce = { ...base, nonce: "nonce-adopt-final" };
		const finalPrepared = await call("/api/sessions/adopt", post(finalNonce));
		expect(finalPrepared.status).toBe(200);
		const committed = await call("/api/sessions/adopt/commit", post({ nonce: finalNonce.nonce }));
		expect(committed.status).toBe(200);
		const body = (await committed.json()) as { sessionId: string; sessionFile: string; live: boolean };
		expect(body).toMatchObject({ sessionId: conversationId, sessionFile: file, live: true });
		const wrapper = sessions.get(conversationId);
		expect(wrapper?.isAlive()).toBe(true);
		cleanupSessions.push(conversationId);
	}, 30_000);
});
