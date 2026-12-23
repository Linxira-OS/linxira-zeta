import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import { __resetDirsFromEnvForTests, setAgentDir, TempDir, VERSION } from "@linxiraos/pi-utils";
import type { AgentSession } from "../src/session/agent-session";
import { SessionManager } from "../src/session/session-manager";
import { isSessionLeaseHeld } from "../src/session/session-storage";
import type { BackendTarget } from "../src/backend/client";
import { promoteSessionToHost, resolvePromotionHost } from "../src/backend/promote";

let temp: TempDir | undefined;
let previousAgentDir: string | undefined;

afterEach(() => {
	__resetDirsFromEnvForTests();
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	previousAgentDir = undefined;
	temp = undefined;
});

interface PromoteFixture {
	temp: TempDir;
	manager: SessionManager;
	session: AgentSession;
	state: { ended: number; disposed: boolean };
}

function setup(prefix: string): PromoteFixture {
	temp = TempDir.createSync(prefix);
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	setAgentDir(temp.join("agent"));
	const cwd = temp.join("repo");
	fs.mkdirSync(cwd, { recursive: true });
	const manager = SessionManager.create(cwd, temp.join("sessions"));
	const state = { ended: 0, disposed: false };
	const session = Object.assign(Object.create(null), {
		sessionManager: manager,
		beginHandoff: async () => ({ ok: true, reasons: [] }),
		endHandoff: () => {
			state.ended += 1;
		},
		flushToDisk: async () => {
			await manager.flush();
		},
		dispose: async () => {
			state.disposed = true;
			await manager.close().catch(() => undefined);
		},
	}) as unknown as AgentSession;
	return { temp, manager, session, state };
}

interface BackendOptions {
	file?: string;
	commitStatus?: number;
	commitBody?: Record<string, unknown>;
	confirmLive?: boolean;
	beforeCommit?: () => void;
}

function fakeBackend(manager: SessionManager, options: BackendOptions = {}) {
	const calls: string[] = [];
	const state = { prepared: 0, committed: 0, terminated: 0 };
	let live = false;
	const sessionId = manager.getSessionId();
	const sessionFile = options.file ?? manager.getSessionFile()!;
	const segmentId = manager.getSegmentId();
	const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = new URL(String(input));
		const method = init?.method ?? "GET";
		calls.push(`${method} ${url.pathname}`);
		const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
		if (url.pathname === "/api/sessions/adopt") {
			state.prepared += 1;
			return Response.json({
				ok: true,
				nonce: body.nonce,
				sessionId,
				segmentId,
				conversationId: sessionId,
				sessionFile,
				cwd: manager.getCwd(),
				size: body.size,
				mtimeMs: body.mtimeMs,
				live: false,
			});
		}
		if (url.pathname === "/api/sessions/adopt/commit") {
			state.committed += 1;
			options.beforeCommit?.();
			if (options.commitStatus !== undefined) {
				return new Response(JSON.stringify(options.commitBody ?? { error: "conflict" }), {
					status: options.commitStatus,
					headers: { "content-type": "application/json" },
				});
			}
			live = options.confirmLive !== false;
			return Response.json({
				ok: true,
				nonce: body.nonce,
				sessionId,
				segmentId,
				conversationId: sessionId,
				sessionFile,
				cwd: manager.getCwd(),
				size: body.size,
				mtimeMs: body.mtimeMs,
				live: true,
			});
		}
		if (url.pathname === "/api/sessions/live") {
			return Response.json({
				sessions:
					live && options.confirmLive !== false
						? [
								{
									id: sessionId,
									conversationId: sessionId,
									segmentId,
									sessionFile,
									activity: "idle",
									clientCount: 1,
									attachedClients: 1,
									owner: "host",
								},
							]
						: [],
			});
		}
		if (url.pathname.endsWith("/terminate")) {
			state.terminated += 1;
			live = false;
			return Response.json({ ok: true, terminated: true, live: false, sessionId });
		}
		return new Response("not found", { status: 404 });
	}) as unknown as typeof fetch;
	return { fetchImpl, calls, state };
}

async function readyManager(manager: SessionManager): Promise<void> {
	await manager.ensureOnDisk();
	await manager.flush();
	expect(manager.claimOwnership({ failClosed: true })).toBe(true);
}

describe("standalone promote to host", () => {
	it("prepares, suspends, commits, confirms live, then seals and disposes the local session", async () => {
		const { manager, session, state } = setup("@pi-promote-ok-");
		await readyManager(manager);
		const before = fs.readFileSync(manager.getSessionFile()!, "utf8");
		const backend = fakeBackend(manager);
		let resolvedHost = 0;
		const result = await promoteSessionToHost({
			session,
			resolveHost: async () => {
				resolvedHost += 1;
				return { baseUrl: "http://127.0.0.1:59999" };
			},
			fetchImpl: backend.fetchImpl,
			confirmTimeoutMs: 50,
		});
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.sessionId).toBe(manager.getSessionId());
			expect(result.sessionFile).toBe(manager.getSessionFile()!);
		}
		expect(resolvedHost).toBe(1);
		expect(backend.calls).toEqual([
			"POST /api/sessions/adopt",
			"POST /api/sessions/adopt/commit",
			"GET /api/sessions/live",
		]);
		expect(state.disposed).toBe(true);
		expect(manager.isHandoffFrozen).toBe(true);
		expect(isSessionLeaseHeld(manager.getSegmentId())).toBe(false);
		expect(fs.readFileSync(manager.getSessionFile()!, "utf8")).toBe(before);
	});

	it("refuses an unsaved session without resolving a host", async () => {
		const { manager, state } = setup("@pi-promote-unsaved-");
		// A lazy fresh manager has no file on disk yet; make it unpersisted to model --no-session.
		const inMemory = SessionManager.inMemory(manager.getCwd());
		const memSession = Object.assign(Object.create(null), {
			sessionManager: inMemory,
			beginHandoff: async () => ({ ok: true, reasons: [] }),
			endHandoff: () => {
				state.ended += 1;
			},
			flushToDisk: async () => undefined,
			dispose: async () => undefined,
		}) as unknown as AgentSession;
		let hostCalls = 0;
		const result = await promoteSessionToHost({
			session: memSession,
			resolveHost: async () => {
				hostCalls += 1;
				return { baseUrl: "http://127.0.0.1:59999" };
			},
		});
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.stage).toBe("disk");
		expect(hostCalls).toBe(0);
		expect(state.ended).toBe(1);
	});

	it("rejects streaming or background-work sessions before starting a host", async () => {
		const { manager, state } = setup("@pi-promote-busy-");
		await readyManager(manager);
		const session = Object.assign(Object.create(null), {
			sessionManager: manager,
			beginHandoff: async () => ({
				ok: false,
				reasons: ["session is streaming", "session has 1 running background job"],
			}),
			endHandoff: () => {
				state.ended += 1;
			},
			flushToDisk: async () => undefined,
			dispose: async () => undefined,
		}) as unknown as AgentSession;
		let hostCalls = 0;
		const result = await promoteSessionToHost({
			session,
			resolveHost: async () => {
				hostCalls += 1;
				return { baseUrl: "http://127.0.0.1:59999" };
			},
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.stage).toBe("boundary");
			expect(result.reasons).toEqual(["session is streaming", "session has 1 running background job"]);
		}
		expect(hostCalls).toBe(0);
		expect(state.ended).toBe(1);
	});

	it("rolls back on a commit lease conflict (409) and restores local ownership", async () => {
		const { manager, session, state } = setup("@pi-promote-conflict-");
		await readyManager(manager);
		const backend = fakeBackend(manager, {
			commitStatus: 409,
			commitBody: { error: "owned elsewhere", code: "session-owned-elsewhere" },
		});
		const result = await promoteSessionToHost({
			session,
			resolveHost: async () => ({ baseUrl: "http://127.0.0.1:59999" }),
			fetchImpl: backend.fetchImpl,
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.stage).toBe("commit");
			expect(result.rolledBack).toBe(true);
			expect(result.error).toContain("owned elsewhere");
		}
		expect(manager.isHandoffFrozen).toBe(false);
		expect(state.ended).toBe(1);
		expect(manager.claimOwnership({ failClosed: true })).toBe(true);
	});

	it("keeps writes frozen and reports failure when the file changed before commit", async () => {
		const { manager, session, state } = setup("@pi-promote-changed-");
		await readyManager(manager);
		const file = manager.getSessionFile()!;
		const backend = fakeBackend(manager, {
			commitStatus: 409,
			commitBody: { error: "changed", code: "session-file-changed" },
			beforeCommit: () => fs.appendFileSync(file, "{}\n"),
		});
		const result = await promoteSessionToHost({
			session,
			resolveHost: async () => ({ baseUrl: "http://127.0.0.1:59999" }),
			fetchImpl: backend.fetchImpl,
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.rolledBack).toBe(false);
			expect(result.error).toContain("frozen");
		}
		expect(manager.isHandoffFrozen).toBe(true);
		expect(state.ended).toBe(0);
	});

	it("terminates and rolls back when the backend never confirms the session live", async () => {
		const { manager, session, state } = setup("@pi-promote-unconfirmed-");
		await readyManager(manager);
		const backend = fakeBackend(manager, { confirmLive: false });
		let clock = 0;
		const result = await promoteSessionToHost({
			session,
			resolveHost: async () => ({ baseUrl: "http://127.0.0.1:59999" }),
			fetchImpl: backend.fetchImpl,
			confirmTimeoutMs: 30,
			now: () => clock,
			sleep: async ms => {
				clock += ms;
			},
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.stage).toBe("confirm");
			expect(result.rolledBack).toBe(true);
		}
		expect(backend.state.terminated).toBe(1);
		expect(manager.isHandoffFrozen).toBe(false);
		expect(state.ended).toBe(1);
	});
});

describe("resolvePromotionHost", () => {
	function target(pid: number, version = VERSION): BackendTarget {
		return {
			baseUrl: `http://127.0.0.1:${50000 + pid}`,
			identity: {
				app: "zeta",
				version,
				pid,
				startedAt: new Date().toISOString(),
				webUrl: `http://127.0.0.1:${50000 + pid}`,
				statsUrl: `http://127.0.0.1:${51000 + pid}`,
				gatewayUrl: `http://127.0.0.1:${52000 + pid}`,
			},
		};
	}

	it("reuses a single running same-version host without ensuring one", async () => {
		let ensured = 0;
		const host = await resolvePromotionHost({
			cwd: "/work",
			discoverAll: async () => [target(1)],
			ensureHost: async () => {
				ensured += 1;
				return { webUrl: "http://127.0.0.1:59999" };
			},
		});
		expect(host.baseUrl).toBe("http://127.0.0.1:50001");
		expect(ensured).toBe(0);
	});

	it("explicitly starts a host only when none runs, and refuses ambiguity", async () => {
		const ensuredCalls: Array<{ cwd: string; channels?: boolean; recover?: boolean }> = [];
		const host = await resolvePromotionHost({
			cwd: "/work",
			discoverAll: async () => [],
			probe: async () => target(2).identity,
			ensureHost: async options => {
				ensuredCalls.push(options);
				return { webUrl: "http://127.0.0.1:52002", gatewayUrl: "http://127.0.0.1:52002" };
			},
		});
		expect(host.baseUrl).toBe("http://127.0.0.1:52002");
		expect(ensuredCalls).toEqual([{ cwd: "/work", channels: false, recover: true }]);

		await expect(resolvePromotionHost({ cwd: "/work", discoverAll: async () => [] })).rejects.toThrow(
			"host startup is disabled",
		);
		await expect(
			resolvePromotionHost({ cwd: "/work", discoverAll: async () => [target(1), target(2)] }),
		).rejects.toThrow("2 Zeta hosts are running");
	});
});
