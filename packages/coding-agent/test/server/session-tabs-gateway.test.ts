/**
 * `/api/tabs*` through the real gateway dispatcher: open/attach a live
 * session, activate/reorder with optimistic revisions, close only the view
 * (the backend session stays alive), and report missing sessions gracefully.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, getSessionsDir, setAgentDir, TempDir } from "@linxiraos/pi-utils";
import { resetSettingsForTest } from "@linxiraos/zeta/config/settings";
import { WebConfig } from "@linxiraos/zeta/config/web-config";
import type { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AgentSessionWrapper, listLiveRpcSessions, sessions } from "../../src/server/web-gateway/agents";
import { invalidateSessionListCache } from "../../src/server/web-gateway/sessions";
import {
	SESSION_TABS_FILE_ENV,
	SESSION_TABS_VERSION,
	saveSessionTabsRegistry,
	type SessionTabsView,
} from "../../src/server/web-gateway/tabs";
import { webGatewayFetch } from "../../src/server/web-gateway";

let dir: TempDir;
let repo: string;
let previousAgentDir: string | undefined;
let previousTrashDir: string | undefined;
let previousTabsFile: string | undefined;
const cleanupSessions: string[] = [];

interface FakeSessionOptions {
	cwd: string;
	title: string;
	running?: boolean;
}

function fakeAgentSession(options: FakeSessionOptions): AgentSession {
	const noop = (): void => {};
	const session = {
		model: null,
		agent: { state: { systemPrompt: [], thinkingLevel: undefined }, hasQueuedMessages: () => false },
		isStreaming: options.running === true,
		isCompacting: false,
		isBashRunning: false,
		hasAdmittedSubmission: false,
		autoCompactionEnabled: true,
		autoRetryEnabled: true,
		settings: { "compaction.enabled": false },
		sessionManager: {
			getSessionName: () => options.title,
			getCwd: () => options.cwd,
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
	};
	return session as unknown as AgentSession;
}

function registerLive(id: string, options: FakeSessionOptions): AgentSessionWrapper {
	const file = path.join(dir.path(), "sessions", `${id}.jsonl`);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(
		file,
		`${JSON.stringify({ type: "session", version: 4, id, conversationId: id, timestamp: new Date().toISOString(), cwd: options.cwd, title: options.title })}\n`,
		"utf8",
	);
	const wrapper = new AgentSessionWrapper(fakeAgentSession(options), id, file);
	sessions.set(id, wrapper);
	cleanupSessions.push(id);
	return wrapper;
}

beforeEach(() => {
	dir = TempDir.createSync("@pi-tabs-gateway-");
	repo = path.join(dir.path(), "repo");
	fs.mkdirSync(repo, { recursive: true });
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	previousTrashDir = process.env.ZETA_TRASH_DIR;
	previousTabsFile = process.env[SESSION_TABS_FILE_ENV];
	setAgentDir(path.join(dir.path(), "agent"));
	process.env.ZETA_TRASH_DIR = path.join(dir.path(), "trash");
	process.env[SESSION_TABS_FILE_ENV] = path.join(dir.path(), "serve", "state", "tabs.json");
	invalidateSessionListCache();
	WebConfig.resetShared();
});

afterEach(async () => {
	for (const id of cleanupSessions.splice(0)) {
		sessions.delete(id);
	}
	invalidateSessionListCache();
	resetSettingsForTest();
	WebConfig.resetShared();
	if (previousTrashDir === undefined) delete process.env.ZETA_TRASH_DIR;
	else process.env.ZETA_TRASH_DIR = previousTrashDir;
	if (previousTabsFile === undefined) delete process.env[SESSION_TABS_FILE_ENV];
	else process.env[SESSION_TABS_FILE_ENV] = previousTabsFile;
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	__resetDirsFromEnvForTests();
	try {
		fs.rmSync(dir.path(), { recursive: true, force: true });
	} catch {
		// A real resumed session's global SQLite handle can outlive the test on Windows.
	}
});

function call(pathname: string, init?: RequestInit): Promise<Response> {
	return webGatewayFetch(new Request(`http://127.0.0.1:43143${pathname}`, init), "127.0.0.1");
}

function json(body: unknown, method = "POST"): RequestInit {
	return { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

describe("/api/tabs", () => {
	it("opens live sessions as tabs, activates/reorders with revisions, and closes only the view", async () => {
		const first = registerLive("s-live-1", { cwd: repo, title: "First conversation" });
		const second = registerLive("s-live-2", { cwd: repo, title: "Second conversation", running: true });

		const opened = await call("/api/tabs", json({ sessionId: "s-live-1" }));
		expect(opened.status).toBe(200);
		let body = (await opened.json()) as SessionTabsView;
		expect(body.tabs).toHaveLength(1);
		expect(body.tabs[0]).toMatchObject({
			sessionId: "s-live-1",
			title: "First conversation",
			cwd: path.resolve(repo),
			projectRoot: path.resolve(repo),
			repoName: "repo",
			active: true,
			live: true,
			available: true,
		});
		expect(body.activeTabId).toBe(body.tabs[0]!.id);
		expect(body.activeSessionId).toBe("s-live-1");
		const firstTabId = body.tabs[0]!.id;

		const openedSecond = await call("/api/tabs", json({ sessionId: "s-live-2" }));
		expect(openedSecond.status).toBe(200);
		body = (await openedSecond.json()) as SessionTabsView;
		expect(body.tabs.map(tab => tab.sessionId)).toEqual(["s-live-1", "s-live-2"]);
		expect(body.tabs[1]).toMatchObject({ active: true, activity: "running" });
		const secondTabId = body.tabs[1]!.id;
		const afterAddRevision = body.revision;
		expect(afterAddRevision).toBeGreaterThanOrEqual(2);

		// Stale revision is refused with the current revision and view.
		const stale = await call("/api/tabs", json({ revision: 0, activeTabId: firstTabId }, "PATCH"));
		expect(stale.status).toBe(409);
		const staleBody = (await stale.json()) as SessionTabsView & { code: string };
		expect(staleBody.code).toBe("revision-conflict");
		expect(staleBody.revision).toBe(afterAddRevision);

		// Activate the first tab with the current revision.
		const activated = await call("/api/tabs", json({ revision: afterAddRevision, activeTabId: firstTabId }, "PATCH"));
		expect(activated.status).toBe(200);
		body = (await activated.json()) as SessionTabsView;
		expect(body.activeTabId).toBe(firstTabId);
		expect(body.activeSessionId).toBe("s-live-1");
		const afterActivateRevision = body.revision;
		expect(afterActivateRevision).toBe(afterAddRevision + 1);

		// Reorder with the new revision.
		const reordered = await call(
			"/api/tabs",
			json({ revision: afterActivateRevision, order: [secondTabId, firstTabId] }, "PATCH"),
		);
		expect(reordered.status).toBe(200);
		body = (await reordered.json()) as SessionTabsView;
		expect(body.tabs.map(tab => tab.id)).toEqual([secondTabId, firstTabId]);
		expect(body.tabs.map(tab => tab.order)).toEqual([0, 1]);
		expect(body.revision).toBe(afterActivateRevision + 1);

		// Delete removes the tab only: the live wrapper (and its running turn) stays.
		const deleted = await call(`/api/tabs/${secondTabId}`, { method: "DELETE" });
		expect(deleted.status).toBe(200);
		body = (await deleted.json()) as SessionTabsView;
		expect(body.tabs.map(tab => tab.id)).toEqual([firstTabId]);
		expect(body.activeTabId).toBe(firstTabId);
		expect(second.isAlive()).toBe(true);
		expect(sessions.get("s-live-2")).toBe(second);
		expect(listLiveRpcSessions().find(live => live.id === "s-live-2")?.activity).toBe("running");
		expect(first.isAlive()).toBe(true);

		const missingDelete = await call("/api/tabs/not-a-tab", { method: "DELETE" });
		expect(missingDelete.status).toBe(404);
	});

	it("resumes a dormant session from its session file through the RPC session machinery", async () => {
		const now = new Date().toISOString();
		const sessionId = "dormant-session";
		const file = path.join(getSessionsDir(), "2026-12-20T00-00-00-000Z_dormant-session.jsonl");
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(
			file,
			`${[
				JSON.stringify({
					type: "session",
					version: 4,
					id: sessionId,
					conversationId: sessionId,
					segmentId: sessionId,
					createdAt: now,
					timestamp: now,
					cwd: path.resolve(repo),
					title: "Dormant conversation",
				}),
				JSON.stringify({
					type: "message",
					id: "u1",
					parentId: null,
					timestamp: now,
					message: { role: "user", content: "hello", timestamp: Date.now() },
				}),
			].join("\n")}\n`,
			"utf8",
		);
		invalidateSessionListCache();

		const response = await call("/api/tabs", json({ sessionFile: file }));
		const body = (await response.json()) as SessionTabsView;
		try {
			expect(response.status).toBe(200);
			expect(body.tabs).toHaveLength(1);
			expect(body.tabs[0]).toMatchObject({
				sessionId,
				sessionFile: file,
				cwd: path.resolve(repo),
				projectRoot: path.resolve(repo),
				repoName: "repo",
				title: "Dormant conversation",
				live: true,
				available: true,
				active: true,
			});
			const wrapper = sessions.get(sessionId);
			expect(wrapper?.isAlive()).toBe(true);
		} finally {
			const wrapper = sessions.get(sessionId);
			if (wrapper) await wrapper.destroy().catch(() => undefined);
			sessions.delete(sessionId);
		}
	});

	it("reports missing/deleted session tabs as unavailable with a warning", async () => {
		const filePath = process.env[SESSION_TABS_FILE_ENV]!;
		await saveSessionTabsRegistry(
			{
				version: SESSION_TABS_VERSION,
				revision: 2,
				tabs: [
					{
						id: "tab-missing",
						sessionId: "deleted-session",
						sessionFile: path.join(dir.path(), "sessions", "deleted.jsonl"),
						cwd: repo,
						workspace: path.resolve(repo),
						projectRoot: path.resolve(repo),
						order: 0,
						createdAt: "2026-12-20T00:00:00.000Z",
						updatedAt: "2026-12-20T00:00:00.000Z",
					},
				],
				activeTabId: "tab-missing",
				activeSessionId: "deleted-session",
				updatedAt: "2026-12-20T00:00:00.000Z",
			},
			{ filePath },
		);
		const response = await call("/api/tabs");
		expect(response.status).toBe(200);
		const body = (await response.json()) as SessionTabsView;
		expect(body.tabs).toHaveLength(1);
		expect(body.tabs[0]).toMatchObject({ id: "tab-missing", available: false, live: false });
		expect(body.tabs[0]?.warning).toContain("deleted-session");
		expect(body.warnings.length).toBeGreaterThan(0);
		expect(body.revision).toBe(2);
	});

	it("rejects invalid reorder payloads and missing sessions", async () => {
		const missing = await call("/api/tabs", json({ sessionId: "does-not-exist" }));
		expect(missing.status).toBe(404);
		expect(((await missing.json()) as { code?: string }).code).toBe("session-not-found");

		const noIdentity = await call("/api/tabs", json({}));
		expect(noIdentity.status).toBe(400);

		registerLive("s-live-reorder", { cwd: repo, title: "Reorder" });
		const opened = await call("/api/tabs", json({ sessionId: "s-live-reorder" }));
		const view = (await opened.json()) as SessionTabsView;
		const badOrder = await call("/api/tabs", json({ revision: view.revision, order: ["something-else"] }, "PATCH"));
		expect(badOrder.status).toBe(400);
	});
});
