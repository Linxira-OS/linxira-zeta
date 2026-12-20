/**
 * Gateway session deletion / rekey / tombstone contracts.
 *
 * Covers the connected-mode ghost-session fixes:
 * - RPC `delete_session` uses the lazy `newSession({drop:true})` successor,
 *   rekeys from the session manager's canonical id/file, deletes the old
 *   transcript + artifacts, and leaves no empty JSONL behind;
 * - HTTP delete resolves canonical+alias ids, disposes the live wrapper once
 *   (awaited), tombstones the id/aliases during and after teardown, and keeps
 *   the row recoverable when storage deletion fails;
 * - read opens fail closed (404, never materialize a header-only file).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import { __resetDirsFromEnvForTests, getSessionsDir, setAgentDir, TempDir } from "@linxiraos/pi-utils";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import { WebConfig } from "@linxiraos/zeta/config/web-config";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { loadPinnedSessionIds, setSessionPinned } from "@linxiraos/zeta/session/session-pins";
import { loadHiddenSessionIds, setSessionHidden } from "@linxiraos/zeta/session/session-visibility";
import { AgentSessionWrapper, handleAgentCommand, handleAgentEvents, sessions } from "../src/server/web-gateway/agents";
import {
	cacheSessionPath,
	handleDeleteSession,
	handleGetSession,
	handleRenameSession,
	invalidateSessionListCache,
	listAllSessionsWeb,
} from "../src/server/web-gateway/sessions";
import { __resetSessionDeletionTombstonesForTests } from "../src/server/web-gateway/session-tombstones";
import { assistantMsg, userMsg } from "./utilities";

let sharedDir: TempDir;
let authStorage: AuthStorage;
let modelRegistry: ModelRegistry;

beforeAll(async () => {
	sharedDir = TempDir.createSync("@pi-gw-delete-shared-");
	authStorage = await AuthStorage.create(path.join(sharedDir.path(), "auth.db"));
	modelRegistry = new ModelRegistry(authStorage, path.join(sharedDir.path(), "models.yml"));
});

afterAll(() => {
	authStorage.close();
	sharedDir.removeSync();
});

let tempDir: TempDir;
let cwd: string;
let previousAgentDir: string | undefined;
let previousTrashDir: string | undefined;
const cleanups: Array<() => Promise<void> | void> = [];

function disposeOf(fn: () => Promise<void> | void): void {
	cleanups.push(fn);
}

function makeAgentSession(sessionManager: SessionManager): AgentSession {
	const agent = new Agent({
		initialState: { systemPrompt: ["Test"], tools: [], messages: [] },
	});
	const session = new AgentSession({
		agent,
		sessionManager,
		settings: Settings.isolated({ "compaction.enabled": false }),
		modelRegistry,
	});
	return session;
}

function registerWrapper(realSessionId: string, sessionFile: string, session: AgentSession): AgentSessionWrapper {
	const wrapper = new AgentSessionWrapper(session, realSessionId, sessionFile);
	sessions.set(realSessionId, wrapper);
	cacheSessionPath(realSessionId, sessionFile);
	disposeOf(async () => {
		for (const [key, registered] of sessions) {
			if (registered === wrapper) sessions.delete(key);
		}
		await wrapper.destroy().catch(() => undefined);
	});
	return wrapper;
}

function jsonlFilesUnder(root: string): string[] {
	if (!fs.existsSync(root)) return [];
	const found: string[] = [];
	const visit = (dir: string): void => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) visit(full);
			else if (entry.name.endsWith(".jsonl")) found.push(full);
		}
	};
	visit(root);
	return found;
}

function writeSessionFixture(
	file: string,
	options: {
		segmentId: string;
		conversationId?: string;
		cwd: string;
		title?: string;
		messages?: boolean;
	},
): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const now = new Date().toISOString();
	const header = {
		type: "session" as const,
		version: 4,
		id: options.segmentId,
		segmentId: options.segmentId,
		...(options.conversationId ? { conversationId: options.conversationId } : {}),
		createdAt: now,
		timestamp: now,
		cwd: options.cwd,
		...(options.title ? { title: options.title } : {}),
	};
	const lines = [JSON.stringify(header)];
	if (options.messages) {
		lines.push(
			JSON.stringify({
				type: "message",
				id: "u1",
				parentId: null,
				timestamp: now,
				message: userMsg("hello"),
			}),
		);
		lines.push(
			JSON.stringify({
				type: "message",
				id: "a1",
				parentId: "u1",
				timestamp: now,
				message: assistantMsg("world"),
			}),
		);
	}
	fs.writeFileSync(file, `${lines.join("\n")}\n`, "utf8");
}

function removeWrapperRegistrations(...ids: string[]): void {
	for (const id of ids) sessions.delete(id);
}

afterEach(async () => {
	invalidateSessionListCache();
	__resetSessionDeletionTombstonesForTests();
	WebConfig.resetShared();
	for (const cleanup of cleanups.splice(0).reverse()) {
		await cleanup();
	}
	if (previousTrashDir === undefined) delete process.env.ZETA_TRASH_DIR;
	else process.env.ZETA_TRASH_DIR = previousTrashDir;
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	__resetDirsFromEnvForTests();
	tempDir.removeSync();
});

function setupTemp(): void {
	tempDir = TempDir.createSync("@pi-gw-delete-");
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	previousTrashDir = process.env.ZETA_TRASH_DIR;
	setAgentDir(tempDir.join("agent"));
	process.env.ZETA_TRASH_DIR = tempDir.join("trash");
	cwd = tempDir.join("repo");
	fs.mkdirSync(cwd, { recursive: true });
	invalidateSessionListCache();
	__resetSessionDeletionTombstonesForTests();
}

describe("gateway delete_session (RPC)", () => {
	it("rekeys a fileless live session without materializing old/new JSONL and still serves GET newId", async () => {
		setupTemp();
		const manager = SessionManager.create(cwd);
		const session = makeAgentSession(manager);
		const oldId = manager.getSessionId();
		const oldFile = manager.getSessionFile();
		if (!oldFile) throw new Error("Expected allocated session path");
		expect(fs.existsSync(oldFile)).toBe(false);
		const wrapper = registerWrapper(oldId, oldFile, session);

		const result = (await wrapper.send({ type: "delete_session" })) as {
			cancelled: boolean;
			newSessionId?: string;
		};

		expect(result.cancelled).toBe(false);
		const newId = result.newSessionId;
		if (!newId) throw new Error("Expected successor session id");
		const newFile = manager.getSessionFile();
		if (!newFile) throw new Error("Expected successor session path");
		expect(newId).toBe(manager.getSessionId());
		expect(newId).not.toBe(oldId);
		expect(wrapper.realSessionId).toBe(newId);
		expect(wrapper.sessionFile).toBe(newFile);
		expect(sessions.get(newId)).toBe(wrapper);
		expect(sessions.get(oldId)).toBeUndefined();
		expect(fs.existsSync(oldFile)).toBe(false);
		expect(fs.existsSync(newFile)).toBe(false);
		expect(jsonlFilesUnder(getSessionsDir())).toEqual([]);

		expect((await listAllSessionsWeb()).map(row => row.id)).not.toContain(newId);

		const get = await handleGetSession(new Request(`http://local/api/sessions/${newId}`), newId);
		expect(get.status).toBe(200);
		const body = (await get.json()) as { sessionId: string; info?: { cwd?: string } | null };
		expect(body.sessionId).toBe(newId);
		expect(body.info?.cwd).toBe(cwd);

		// The old id is tombstoned: commands/events fail closed and never recreate it.
		const oldCommand = await handleAgentCommand(
			new Request(`http://local/api/agent/${oldId}`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ type: "get_state" }),
			}),
			oldId,
		);
		expect(oldCommand.status).toBe(404);
		expect(jsonlFilesUnder(getSessionsDir())).toEqual([]);
	});

	it("deletes a non-empty session and artifacts, keeps the successor lazy, and leaves 0 JSONL after deleting the successor", async () => {
		setupTemp();
		const manager = SessionManager.create(cwd);
		manager.appendMessage(userMsg("hello"));
		manager.appendMessage(assistantMsg("done"));
		await manager.flush();
		await manager.ensureOnDisk();
		const oldId = manager.getSessionId();
		const oldFile = manager.getSessionFile();
		if (!oldFile) throw new Error("Expected persisted session path");
		expect(fs.existsSync(oldFile)).toBe(true);
		const artifactsDir = oldFile.slice(0, -".jsonl".length);
		fs.mkdirSync(artifactsDir, { recursive: true });
		fs.writeFileSync(path.join(artifactsDir, "artifact.txt"), "artifact", "utf8");

		const session = makeAgentSession(manager);
		const wrapper = registerWrapper(oldId, oldFile, session);
		const result = (await wrapper.send({ type: "delete_session" })) as {
			cancelled: boolean;
			newSessionId?: string;
		};
		expect(result.cancelled).toBe(false);
		const newId = result.newSessionId;
		if (!newId) throw new Error("Expected successor session id");
		const newFile = manager.getSessionFile();
		if (!newFile) throw new Error("Expected successor session path");
		expect(fs.existsSync(oldFile)).toBe(false);
		expect(fs.existsSync(artifactsDir)).toBe(false);
		expect(fs.existsSync(newFile)).toBe(false);
		expect(await listAllSessionsWeb()).toEqual([]);

		// Events connect to the live fileless successor without creating its file.
		const abort = new AbortController();
		const events = await handleAgentEvents(
			new Request(`http://local/api/agent/${newId}/events`, { signal: abort.signal }),
			newId,
		);
		expect(events.status).toBe(200);
		const reader = events.body!.getReader();
		const first = await reader.read();
		const frame = JSON.parse(
			new TextDecoder()
				.decode(first.value)
				.replace(/^data: /, "")
				.trim(),
		) as { type: string; sessionId: string };
		expect(frame).toEqual({ type: "connected", sessionId: newId });
		abort.abort();
		await reader.cancel().catch(() => undefined);

		// Delete the live fileless successor: no old/new JSONL may remain.
		const second = (await wrapper.send({ type: "delete_session" })) as {
			cancelled: boolean;
			newSessionId?: string;
		};
		expect(second.cancelled).toBe(false);
		const newestId = second.newSessionId;
		expect(newestId).not.toBe(newId);
		expect(fs.existsSync(newFile)).toBe(false);
		const newestFile = manager.getSessionFile();
		if (!newestFile) throw new Error("Expected newest session path");
		expect(fs.existsSync(newestFile)).toBe(false);
		expect(jsonlFilesUnder(getSessionsDir())).toEqual([]);
		expect(await listAllSessionsWeb()).toEqual([]);
	});
});

describe("gateway HTTP delete (canonical/alias + tombstones)", () => {
	it("deletes through a segment alias, disposes the canonical wrapper, and rejects later commands without recreating files", async () => {
		setupTemp();
		const segmentId = "seg-alias-delete";
		const conversationId = "conv-alias-delete";
		const file = path.join(SessionManager.getDefaultSessionDir(cwd), `2026-12-12T00-00-00-000Z_${segmentId}.jsonl`);
		writeSessionFixture(file, { segmentId, conversationId, cwd, title: "Alias session", messages: true });

		const listed = await listAllSessionsWeb();
		const row = listed.find(entry => entry.id === conversationId);
		expect(row?.aliases).toContain(segmentId);

		const manager = await SessionManager.open(file, undefined, undefined, { suppressBreadcrumb: true });
		const session = makeAgentSession(manager);
		const wrapper = registerWrapper(conversationId, file, session);
		removeWrapperRegistrations(segmentId);
		await setSessionPinned(conversationId, true);
		await setSessionHidden(conversationId, true);

		const response = await handleDeleteSession(segmentId);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ ok: true });
		expect(fs.existsSync(file)).toBe(false);
		expect((await loadPinnedSessionIds()).has(conversationId)).toBe(false);
		expect((await loadHiddenSessionIds()).has(conversationId)).toBe(false);
		expect(sessions.get(conversationId)).toBeUndefined();
		expect(sessions.get(segmentId)).toBeUndefined();
		expect(wrapper.isAlive()).toBe(false);
		expect(await listAllSessionsWeb()).toEqual([]);
		expect(jsonlFilesUnder(getSessionsDir())).toEqual([]);

		// Old alias/canonical ids return 404 and cannot materialize a header-only file.
		expect((await handleGetSession(new Request(`http://local/api/sessions/${segmentId}`), segmentId)).status).toBe(
			404,
		);
		const rename = await handleRenameSession(
			new Request(`http://local/api/sessions/${segmentId}`, {
				method: "PATCH",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ name: "Nope" }),
			}),
			segmentId,
		);
		expect(rename.status).toBe(404);
		const command = await handleAgentCommand(
			new Request(`http://local/api/agent/${segmentId}`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ type: "get_state" }),
			}),
			segmentId,
		);
		expect(command.status).toBe(404);
		const events = await handleAgentEvents(
			new Request(`http://local/api/agent/${conversationId}/events`),
			conversationId,
		);
		expect(events.status).toBe(404);
		expect(jsonlFilesUnder(getSessionsDir())).toEqual([]);
	});

	it("blocks concurrent command/event/get during async wrapper teardown and leaves no file", async () => {
		setupTemp();
		const conversationId = "conv-concurrent-delete";
		const file = path.join(
			SessionManager.getDefaultSessionDir(cwd),
			`2026-12-12T00-00-00-000Z_${conversationId}.jsonl`,
		);
		writeSessionFixture(file, {
			segmentId: conversationId,
			conversationId,
			cwd,
			title: "Concurrent delete",
			messages: true,
		});
		await listAllSessionsWeb();

		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const fakeWrapper = {
			realSessionId: conversationId,
			sessionFile: file,
			isAlive: () => true,
			destroy: async () => {
				entered.resolve();
				await release.promise;
				for (const [key, registered] of sessions) {
					if (registered === (fakeWrapper as unknown)) sessions.delete(key);
				}
			},
		};
		sessions.set(conversationId, fakeWrapper as unknown as AgentSessionWrapper);
		disposeOf(() => removeWrapperRegistrations(conversationId));

		const deleting = handleDeleteSession(conversationId);
		await entered.promise;

		const command = await handleAgentCommand(
			new Request(`http://local/api/agent/${conversationId}`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ type: "get_state" }),
			}),
			conversationId,
		);
		expect(command.status).toBe(404);
		const events = await handleAgentEvents(
			new Request(`http://local/api/agent/${conversationId}/events`),
			conversationId,
		);
		expect(events.status).toBe(404);
		const get = await handleGetSession(new Request(`http://local/api/sessions/${conversationId}`), conversationId);
		expect(get.status).toBe(404);
		// No replacement file was materialized while the delete is pending.
		expect(fs.existsSync(file)).toBe(true);
		expect(jsonlFilesUnder(getSessionsDir())).toEqual([file]);

		release.resolve();
		const deleted = await deleting;
		expect(deleted.status).toBe(200);
		expect(fs.existsSync(file)).toBe(false);
		expect(jsonlFilesUnder(getSessionsDir())).toEqual([]);

		// Tombstone window still rejects stale clients after completion.
		const late = await handleAgentCommand(
			new Request(`http://local/api/agent/${conversationId}`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ type: "get_state" }),
			}),
			conversationId,
		);
		expect(late.status).toBe(404);
		expect(jsonlFilesUnder(getSessionsDir())).toEqual([]);
	});

	it("returns an error and keeps the row/list when trash storage fails", async () => {
		setupTemp();
		const conversationId = "conv-storage-error";
		const file = path.join(
			SessionManager.getDefaultSessionDir(cwd),
			`2026-12-12T00-00-00-000Z_${conversationId}.jsonl`,
		);
		writeSessionFixture(file, { segmentId: conversationId, conversationId, cwd, title: "Keep me", messages: true });
		await listAllSessionsWeb();

		// Trash root is a regular file: the trash move fails before the transcript moves.
		const blocker = tempDir.join("trash-is-a-file");
		fs.writeFileSync(blocker, "not a directory", "utf8");
		process.env.ZETA_TRASH_DIR = blocker;

		const response = await handleDeleteSession(conversationId);
		expect(response.status).toBe(500);
		const body = (await response.json()) as { error?: string };
		expect(typeof body.error).toBe("string");
		expect(body.error!.length).toBeGreaterThan(0);
		expect(fs.existsSync(file)).toBe(true);

		// The failed delete rolls back the tombstone: the picker still lists it and GET works.
		const listed = await listAllSessionsWeb();
		expect(listed.map(row => row.id)).toContain(conversationId);
		expect(
			(await handleGetSession(new Request(`http://local/api/sessions/${conversationId}`), conversationId)).status,
		).toBe(200);
	});
});

describe("gateway fail-closed reads", () => {
	it("returns 404 for a stale cached path and never materializes a header-only JSONL", async () => {
		setupTemp();
		const staleId = "stale-missing-session";
		const staleFile = path.join(
			SessionManager.getDefaultSessionDir(cwd),
			`2026-12-12T00-00-00-000Z_${staleId}.jsonl`,
		);
		fs.mkdirSync(path.dirname(staleFile), { recursive: true });
		cacheSessionPath(staleId, staleFile);
		expect(fs.existsSync(staleFile)).toBe(false);

		const get = await handleGetSession(new Request(`http://local/api/sessions/${staleId}`), staleId);
		expect(get.status).toBe(404);
		expect(fs.existsSync(staleFile)).toBe(false);

		cacheSessionPath(staleId, staleFile);
		const rename = await handleRenameSession(
			new Request(`http://local/api/sessions/${staleId}`, {
				method: "PATCH",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ name: "Nope" }),
			}),
			staleId,
		);
		expect(rename.status).toBe(404);
		expect(fs.existsSync(staleFile)).toBe(false);
	});
});

describe("gateway empty-session listing flag and teardown idempotence", () => {
	it("flags header-only empty drafts but keeps titled/first-prompt 0-turn sessions", async () => {
		setupTemp();
		const dir = SessionManager.getDefaultSessionDir(cwd);
		writeSessionFixture(path.join(dir, "2026-12-12T00-00-00-000Z_empty-stub.jsonl"), {
			segmentId: "empty-stub",
			conversationId: "empty-stub",
			cwd,
		});
		writeSessionFixture(path.join(dir, "2026-12-12T00-00-01-000Z_titled-stub.jsonl"), {
			segmentId: "titled-stub",
			conversationId: "titled-stub",
			cwd,
			title: "Titled 0-turn",
		});
		const promptFile = path.join(dir, "2026-12-12T00-00-02-000Z_prompt-stub.jsonl");
		writeSessionFixture(promptFile, { segmentId: "prompt-stub", conversationId: "prompt-stub", cwd });
		const now = new Date().toISOString();
		fs.appendFileSync(
			promptFile,
			`${JSON.stringify({
				type: "message",
				id: "u1",
				parentId: null,
				timestamp: now,
				message: userMsg("first prompt only"),
			})}\n`,
		);

		const rows = await listAllSessionsWeb();
		const byId = new Map(rows.map(row => [row.id, row]));
		expect(byId.get("empty-stub")?.empty).toBe(true);
		expect(byId.get("titled-stub")?.empty).toBe(false);
		expect(byId.get("prompt-stub")?.empty).toBe(false);
	});

	it("destroy() is idempotent, awaits dispose once, and fences sends", async () => {
		let disposeCalls = 0;
		let disposed = false;
		const noop = (): void => {};
		const fakeSession = {
			model: null,
			agent: { state: { systemPrompt: [], thinkingLevel: undefined }, hasQueuedMessages: () => false },
			isStreaming: false,
			isCompacting: false,
			isBashRunning: false,
			autoCompactionEnabled: true,
			autoRetryEnabled: true,
			settings: Settings.isolated({}),
			isDisposed: false,
			sessionManager: {
				getSessionId: () => "teardown-id",
				getSessionFile: () => null,
				getSessionName: () => "teardown",
				getCwd: () => cwd,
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
			beginDispose: () => {
				fakeSession.isDisposed = true;
			},
			dispose: async () => {
				disposeCalls += 1;
				await Promise.resolve();
				disposed = true;
			},
		};
		const wrapper = new AgentSessionWrapper(fakeSession as never, "teardown-id", null);
		sessions.set("teardown-id", wrapper);
		disposeOf(() => removeWrapperRegistrations("teardown-id"));

		const first = wrapper.destroy();
		const second = wrapper.destroy();
		expect(second).toBe(first);
		expect(wrapper.isAlive()).toBe(false);
		expect(fakeSession.isDisposed).toBe(true);
		await first;

		expect(disposeCalls).toBe(1);
		expect(disposed).toBe(true);
		expect(sessions.get("teardown-id")).toBeUndefined();
		await expect(wrapper.send({ type: "get_state" })).rejects.toThrow("not available");
		await wrapper.destroy();
		expect(disposeCalls).toBe(1);
	});
});
