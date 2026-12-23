/**
 * Pages backend-owned tabs operations (ADR-0183):
 *
 * - `tabs.list` reads the shared backend registry (no second store);
 * - `tabs.open`/`tabs.activate`/`tabs.close` preserve optimistic revision and
 *   session-not-found semantics, update the Pages selection, and never stop a
 *   backend session;
 * - workspace/session context is validated and mutations publish the existing
 *   state invalidation so page sockets receive `state.changed`.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, isRecord, setAgentDir, TempDir } from "@linxiraos/pi-utils";
import { resetSettingsForTest } from "@linxiraos/zeta/config/settings";
import { WebConfig } from "@linxiraos/zeta/config/web-config";
import type { AgentSession } from "../../src/session/agent-session";
import { PagesHost, PagesOperations, type PagesFamily, type PagesHostContext } from "../../src/server/pages-host";
import type {
	CommandInput,
	CommandResult,
	QueryInput,
	QueryResult,
} from "../../src/server/pages-host/contract/index.js";
import { runWithPagesSelection, type PagesSelection } from "../../src/server/pages-host/selection";
import { workspaceIdFor } from "../../src/server/pages-host/ops/workspace-id";
import { tabsOps } from "../../src/server/pages-host/ops/tabs";
import type { PagesSocket } from "../../src/server/pages-host/server";
import { subscribeStateInvalidation, type StateInvalidationEvent } from "../../src/server/state-invalidation";
import { AgentSessionWrapper, sessions } from "../../src/server/web-gateway/agents";
import { invalidateSessionListCache } from "../../src/server/web-gateway/sessions";
import {
	loadSessionTabsRegistry,
	SESSION_TABS_FILE_ENV,
	SESSION_TABS_VERSION,
} from "../../src/server/web-gateway/tabs";

let dir: TempDir;
let repo: string;
let previousAgentDir: string | undefined;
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

async function tabsQuery<TName extends "tabs.list">(
	name: TName,
	input: QueryInput<TName>,
	selection?: PagesSelection,
): Promise<QueryResult<TName>> {
	const handler = tabsOps.queries?.[name];
	if (!handler) throw new Error(`${name} is not registered`);
	// The handler context only reads `selection`; production supplies the capabilities manifest.
	const context = (selection === undefined ? {} : { selection }) as unknown as PagesHostContext;
	const invoke = () =>
		(handler as unknown as (input: QueryInput<TName>, context: PagesHostContext) => Promise<QueryResult<TName>>)(
			input,
			context,
		);
	return selection === undefined ? await invoke() : await runWithPagesSelection(selection, invoke);
}

async function tabsCommand<TName extends "tabs.open" | "tabs.activate" | "tabs.close">(
	name: TName,
	input: CommandInput<TName>,
	selection?: PagesSelection,
): Promise<CommandResult<TName>> {
	const handler = tabsOps.commands?.[name];
	if (!handler) throw new Error(`${name} is not registered`);
	// The handler context only reads `selection`; production supplies the capabilities manifest.
	const context = (selection === undefined ? {} : { selection }) as unknown as PagesHostContext;
	const invoke = () =>
		(handler as unknown as (input: CommandInput<TName>, context: PagesHostContext) => Promise<CommandResult<TName>>)(
			input,
			context,
		);
	return selection === undefined ? await invoke() : await runWithPagesSelection(selection, invoke);
}

function workspaceSelection(cwd: string, sessionId?: string): PagesSelection {
	return {
		workspaceId: workspaceIdFor(cwd),
		closed: false,
		...(sessionId === undefined ? {} : { sessionId }),
	};
}

async function expectOpError(promise: Promise<unknown>, code: string, pattern?: RegExp): Promise<Error> {
	let caught: unknown;
	try {
		await promise;
	} catch (error) {
		caught = error;
	}
	if (!(caught instanceof Error)) throw new Error(`expected an error (${code})`);
	if (!("code" in caught)) throw new Error("expected an error with a code");
	expect(caught.code).toBe(code);
	if (pattern !== undefined) expect(caught.message).toMatch(pattern);
	return caught;
}

beforeEach(() => {
	dir = TempDir.createSync("@pi-tabs-pages-");
	repo = path.join(dir.path(), "repo");
	fs.mkdirSync(repo, { recursive: true });
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	previousTabsFile = process.env[SESSION_TABS_FILE_ENV];
	setAgentDir(path.join(dir.path(), "agent"));
	process.env[SESSION_TABS_FILE_ENV] = path.join(dir.path(), "serve", "state", "tabs.json");
	invalidateSessionListCache();
	resetSettingsForTest();
	WebConfig.resetShared();
});

afterEach(() => {
	for (const id of cleanupSessions.splice(0)) sessions.delete(id);
	invalidateSessionListCache();
	resetSettingsForTest();
	WebConfig.resetShared();
	if (previousTabsFile === undefined) delete process.env[SESSION_TABS_FILE_ENV];
	else process.env[SESSION_TABS_FILE_ENV] = previousTabsFile;
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	__resetDirsFromEnvForTests();
	try {
		fs.rmSync(dir.path(), { recursive: true, force: true });
	} catch {
		// Best-effort temp cleanup on Windows.
	}
});

describe("pages tabs operations", () => {
	it("tabs.list returns an empty SessionTabsView and the manifest advertises the operations", async () => {
		const view = await tabsQuery("tabs.list", {});
		expect(view).toMatchObject({
			version: SESSION_TABS_VERSION,
			revision: 0,
			tabs: [],
			activeTabId: null,
			activeSessionId: null,
			warnings: [],
		});
		expect(Number.isNaN(Date.parse(String((view as { updatedAt: string }).updatedAt)))).toBe(false);

		const operations = new PagesOperations();
		expect(operations.queries).toContain("tabs.list");
		expect(operations.queries).toContain("settings.panel.get");
		expect(operations.commands).toEqual(
			expect.arrayContaining(["tabs.open", "tabs.activate", "tabs.close", "settings.panel.set"]),
		);
	});

	it("tabs.open persists the shared registry, updates selection and publishes invalidation", async () => {
		registerLive("s-live-1", { cwd: repo, title: "First conversation" });
		const events: StateInvalidationEvent[] = [];
		const unsubscribe = subscribeStateInvalidation(event => events.push(event));
		try {
			const selection = workspaceSelection(repo);
			const opened = await tabsCommand("tabs.open", { sessionId: "s-live-1", cwd: repo, title: "First" }, selection);
			expect(opened).toMatchObject({
				version: SESSION_TABS_VERSION,
				activeSessionId: "s-live-1",
				warnings: [],
			});
			const tabs = opened.tabs;
			expect(tabs).toHaveLength(1);
			const tabId = tabs[0]?.id;
			expect(typeof tabId).toBe("string");
			expect(tabs[0]).toMatchObject({
				sessionId: "s-live-1",
				title: "First conversation",
				cwd: path.resolve(repo),
				workspace: path.resolve(repo),
				projectRoot: path.resolve(repo),
				repoName: "repo",
				order: 0,
				active: true,
				available: true,
				live: true,
			});
			expect(opened.activeTabId).toBe(tabId);
			expect(selection.sessionId).toBe("s-live-1");
			expect(events.at(-1)).toMatchObject({ domain: "tabs", detail: "tabs.open:s-live-1" });
			expect(events.at(-1)?.cwd).toBe(path.resolve(repo));

			// Persisted via the existing backend registry file, not a second store.
			const persisted = await loadSessionTabsRegistry();
			expect(persisted.version).toBe(SESSION_TABS_VERSION);
			expect(persisted.revision).toBe(Number(opened.revision));
			expect(persisted.activeSessionId).toBe("s-live-1");
			expect(persisted.tabs.map(tab => tab.sessionId)).toEqual(["s-live-1"]);
			expect(persisted.tabs[0]?.title).toBe("First");
			const raw = JSON.parse(fs.readFileSync(process.env[SESSION_TABS_FILE_ENV]!, "utf8")) as Record<
				string,
				unknown
			>;
			expect(raw.revision).toBe(Number(opened.revision));

			const listed = await tabsQuery("tabs.list", {}, selection);
			expect(listed.revision).toBe(opened.revision);
			expect(listed.activeTabId).toBe(opened.activeTabId);
			expect(listed.tabs[0]).toMatchObject({
				id: tabId,
				sessionId: "s-live-1",
				active: true,
				live: true,
			});
		} finally {
			unsubscribe();
		}
	});

	it("supports activate/close with optimistic revisions, selection clearing and view-only close", async () => {
		const first = registerLive("s-live-a", { cwd: repo, title: "A" });
		const second = registerLive("s-live-b", { cwd: repo, title: "B", running: true });
		const events: StateInvalidationEvent[] = [];
		const unsubscribe = subscribeStateInvalidation(event => events.push(event));
		try {
			const openedA = await tabsCommand("tabs.open", { sessionId: "s-live-a" });
			const tabA = openedA.tabs[0]!.id;
			const openedB = await tabsCommand("tabs.open", { sessionId: "s-live-b" });
			const tabB = openedB.tabs[1]!.id;
			expect(openedB.tabs[1]).toMatchObject({ sessionId: "s-live-b", active: true, activity: "running" });
			const afterOpenRevision = openedB.revision;
			expect(afterOpenRevision).toBeGreaterThanOrEqual(2);

			const selection = workspaceSelection(repo);
			// Stale revision is refused with STATE_VERSION_CONFLICT and leaves the store untouched.
			await expectOpError(
				tabsCommand("tabs.activate", { tabId: tabA, revision: openedA.revision }, selection),
				"STATE_VERSION_CONFLICT",
				/current revision is/,
			);
			let persisted = await loadSessionTabsRegistry();
			expect(persisted.revision).toBe(afterOpenRevision);
			expect(persisted.activeTabId).toBe(tabB);

			const activatedA = await tabsCommand("tabs.activate", { tabId: tabA, revision: afterOpenRevision }, selection);
			expect(activatedA.activeTabId).toBe(tabA);
			expect(activatedA.activeSessionId).toBe("s-live-a");
			expect(activatedA.revision).toBe(afterOpenRevision + 1);
			expect(activatedA.tabs.find(tab => tab.id === tabA)?.active).toBe(true);
			expect(selection.sessionId).toBe("s-live-a");
			expect(events.at(-1)).toMatchObject({ domain: "tabs", detail: `tabs.activate:${tabA}` });

			// Revision is optional: activation without one succeeds and moves selection.
			const activatedB = await tabsCommand("tabs.activate", { tabId: tabB }, selection);
			expect(activatedB.activeTabId).toBe(tabB);
			expect(selection.sessionId).toBe("s-live-b");
			expect(activatedB.revision).toBe(activatedA.revision + 1);

			const staleCloseRevision = activatedB.revision - 1;
			await expectOpError(
				tabsCommand("tabs.close", { tabId: tabB, revision: staleCloseRevision }, selection),
				"STATE_VERSION_CONFLICT",
			);
			persisted = await loadSessionTabsRegistry();
			expect(persisted.tabs.map(tab => tab.id)).toContain(tabB);

			const closed = await tabsCommand("tabs.close", { tabId: tabB, revision: activatedB.revision }, selection);
			expect(closed.tabs.map(tab => tab.id)).toEqual([tabA]);
			expect(closed.activeTabId).toBe(tabA);
			expect(closed.activeSessionId).toBe("s-live-a");
			expect(selection.sessionId).toBeUndefined();
			expect(events.at(-1)).toMatchObject({ domain: "tabs", detail: `tabs.close:${tabB}` });

			// Closing is view-only: the backend session wrapper stays alive and running.
			expect(second.isAlive()).toBe(true);
			expect(first.isAlive()).toBe(true);
			expect(sessions.get("s-live-b")).toBe(second);
			expect((await loadSessionTabsRegistry()).tabs.map(tab => tab.id)).toEqual([tabA]);

			await expectOpError(tabsCommand("tabs.close", { tabId: "not-a-tab" }), "UNAVAILABLE", /Tab not found/);
		} finally {
			unsubscribe();
		}
	});

	it("reports a missing session with session-not-found semantics and adds no tab", async () => {
		const events: StateInvalidationEvent[] = [];
		const unsubscribe = subscribeStateInvalidation(event => events.push(event));
		try {
			await expectOpError(
				tabsCommand("tabs.open", { sessionId: "does-not-exist" }),
				"UNAVAILABLE",
				/does-not-exist|no longer available/,
			);
			expect(events).toHaveLength(0);
			const persisted = await loadSessionTabsRegistry();
			expect(persisted.tabs).toEqual([]);
			expect(persisted.revision).toBe(0);

			await expectOpError(tabsCommand("tabs.open", {} as never), "INVALID_ARGUMENT", /sessionId/);
			await expectOpError(
				tabsCommand("tabs.activate", { tabId: "missing-tab" }),
				"INVALID_ARGUMENT",
				/Unknown tab id/,
			);
		} finally {
			unsubscribe();
		}
	});

	it("validates workspace, cwd and session context before mutating tabs", async () => {
		const repoA = path.join(dir.path(), "repo-a");
		const repoB = path.join(dir.path(), "repo-b");
		fs.mkdirSync(repoA, { recursive: true });
		fs.mkdirSync(repoB, { recursive: true });
		registerLive("s-live-a", { cwd: repoA, title: "A" });
		registerLive("s-live-b", { cwd: repoB, title: "B" });

		// Open B first, without a context, to have a tab outside A.
		const openedB = await tabsCommand("tabs.open", { sessionId: "s-live-b" });
		const tabB = openedB.tabs[0]!.id;
		const selectionA = workspaceSelection(repoA);

		await expectOpError(
			tabsCommand("tabs.open", { sessionId: "s-live-b" }, selectionA),
			"INVALID_ARGUMENT",
			/selected workspace/,
		);
		await expectOpError(
			tabsCommand("tabs.open", { sessionId: "s-live-a", workspaceId: workspaceIdFor(repoB) }, selectionA),
			"INVALID_ARGUMENT",
			/workspaceId does not belong/,
		);
		await expectOpError(
			tabsCommand("tabs.open", { sessionId: "s-live-a", cwd: repoB }, selectionA),
			"INVALID_ARGUMENT",
			/cwd does not belong/,
		);
		const mismatchSelection = workspaceSelection(repoA, "s-live-a");
		await expectOpError(
			tabsCommand("tabs.open", { sessionId: "s-live-b" }, mismatchSelection),
			"INVALID_ARGUMENT",
			/sessionId does not belong/,
		);

		await expectOpError(
			tabsCommand("tabs.activate", { tabId: tabB }, selectionA),
			"INVALID_ARGUMENT",
			/selected workspace/,
		);
		await expectOpError(
			tabsCommand("tabs.close", { tabId: tabB }, selectionA),
			"INVALID_ARGUMENT",
			/selected workspace/,
		);
		const unchanged = await loadSessionTabsRegistry();
		expect(unchanged.tabs.map(tab => tab.id)).toEqual([tabB]);
		expect(unchanged.activeTabId).toBe(tabB);
		expect(unchanged.revision).toBe(openedB.revision);

		// Same-workspace operations pass and update selection.
		const openA = await tabsCommand(
			"tabs.open",
			{ sessionId: "s-live-a", workspaceId: workspaceIdFor(repoA) },
			selectionA,
		);
		expect(selectionA.sessionId).toBe("s-live-a");
		const tabA = openA.tabs.find(tab => tab.id !== tabB)!.id;
		const activatedA = await tabsCommand("tabs.activate", { tabId: tabA, revision: openA.revision }, selectionA);
		expect(activatedA.activeTabId).toBe(tabA);
		expect(activatedA.activeSessionId).toBe("s-live-a");
	});

	it("fans tab mutations out as state.changed on the pages host event socket", async () => {
		registerLive("s-live-socket", { cwd: repo, title: "Socket" });
		const host = new PagesHost(
			new PagesOperations([
				{
					id: "test",
					queries: {
						"environment.get": async () => ({}),
					},
				},
			] as unknown as PagesFamily[]),
			{ pairingCode: "123456" },
		);
		const received: string[] = [];
		const socket: PagesSocket = {
			send: data => {
				received.push(String(data));
			},
		};
		host.attachSocket("", socket);
		const parsed = () =>
			received.map(text => {
				const value: unknown = JSON.parse(text);
				if (!isRecord(value)) throw new Error("socket payload was not an object");
				return value;
			});
		try {
			const opened = await tabsCommand("tabs.open", { sessionId: "s-live-socket" });
			expect(parsed().length).toBeGreaterThanOrEqual(1);
			expect(parsed().at(-1)).toMatchObject({ kind: "state.changed" });
			const tabId = opened.tabs[0]!.id;

			await tabsCommand("tabs.activate", { tabId, revision: opened.revision });
			expect(parsed().at(-1)).toMatchObject({ kind: "state.changed" });
			expect(parsed().length).toBeGreaterThanOrEqual(2);

			await tabsCommand("tabs.close", { tabId });
			expect(parsed().at(-1)).toMatchObject({ kind: "state.changed" });
		} finally {
			host.detachSocket("", socket);
		}
	});
});
