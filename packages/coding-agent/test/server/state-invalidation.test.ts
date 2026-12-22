/**
 * ADR-0180 slice 3: gateway writes publish typed state invalidations, the pages
 * host fans them out as the existing `state.changed` event, and live
 * AgentSessionWrapper instances resync through their existing state-version
 * path. No new wire event kinds are introduced.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, isRecord, setAgentDir } from "@linxiraos/pi-utils";
import { resetSettingsForTest, Settings } from "../../src/config/settings";
import { WebConfig } from "../../src/config/web-config";
import type { AgentSession } from "../../src/session/agent-session";
import { AgentStorage } from "../../src/session/agent-storage";
import { PagesHost, PagesOperations, type PagesFamily } from "../../src/server/pages-host";
import type { PagesSocket } from "../../src/server/pages-host/server";
import {
	publishStateInvalidation,
	subscribeStateInvalidation,
	type StateInvalidationEvent,
} from "../../src/server/state-invalidation";
import { AgentSessionWrapper, sessions } from "../../src/server/web-gateway/agents";
import { resetSharedAuthStateForTests } from "../../src/server/web-gateway/auth";
import {
	handleBoardCreate,
	handleBoardDelete,
	handleBoardHandoff,
	handleBoardMove,
	handleBoardUpdate,
} from "../../src/server/web-gateway/board";
import { handleModelsDefaultPut } from "../../src/server/web-gateway/models";
import { handlePluginsPost } from "../../src/server/web-gateway/plugins";
import { handleSettingsPut, handleSettingsRawPut } from "../../src/server/web-gateway/settings";
import { handleWebConfigPut } from "../../src/server/web-gateway/web-config";

const ENV_KEYS = [
	"HOME",
	"USERPROFILE",
	"ZETA_CONFIG_DIR",
	"ZETA_CODING_AGENT_DIR",
	"ZETA_DEFAULT_WORKSPACE",
	"ZETA_TRASH_DIR",
	"ZETA_PROFILE",
	"PI_PROFILE",
	"XDG_DATA_HOME",
	"XDG_STATE_HOME",
	"XDG_CACHE_HOME",
	"XDG_CONFIG_HOME",
] as const;

const previousEnv: Record<string, string | undefined> = {};
let tempRoot = "";
let agentDir = "";
let workspace = "";
const cleanupSessions: string[] = [];

beforeAll(() => {
	for (const key of ENV_KEYS) previousEnv[key] = process.env[key];
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-state-invalidation-"));
	const home = path.join(tempRoot, "home");
	agentDir = path.join(home, ".zeta", "agent");
	workspace = path.join(tempRoot, "workspace");
	fs.mkdirSync(agentDir, { recursive: true });
	fs.mkdirSync(workspace, { recursive: true });
	process.env.HOME = home;
	process.env.USERPROFILE = home;
	delete process.env.ZETA_CONFIG_DIR;
	process.env.ZETA_DEFAULT_WORKSPACE = workspace;
	process.env.ZETA_TRASH_DIR = path.join(tempRoot, "trash");
	delete process.env.ZETA_PROFILE;
	delete process.env.PI_PROFILE;
	delete process.env.XDG_DATA_HOME;
	delete process.env.XDG_STATE_HOME;
	delete process.env.XDG_CACHE_HOME;
	delete process.env.XDG_CONFIG_HOME;
	setAgentDir(agentDir);
	__resetDirsFromEnvForTests();
	resetSettingsForTest();
	resetSharedAuthStateForTests();
	WebConfig.resetShared();
});

afterEach(() => {
	for (const id of cleanupSessions.splice(0)) sessions.delete(id);
	resetSettingsForTest();
	resetSharedAuthStateForTests();
	WebConfig.resetShared();
	__resetDirsFromEnvForTests();
});

afterAll(() => {
	for (const key of ENV_KEYS) {
		const value = previousEnv[key];
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	__resetDirsFromEnvForTests();
	resetSettingsForTest();
	resetSharedAuthStateForTests();
	WebConfig.resetShared();
	try {
		AgentStorage.close();
	} catch {
		// Best-effort handle close before removing the temp tree on Windows.
	}
	try {
		if (tempRoot) fs.rmSync(tempRoot, { recursive: true, force: true });
	} catch {
		// A background handle may outlive the suite briefly on Windows.
	}
});

function request(pathname: string, method: string, body: unknown, headers: Record<string, string> = {}): Request {
	return new Request(`http://127.0.0.1:43143${pathname}`, {
		method,
		headers: { "content-type": "application/json", ...headers },
		body: JSON.stringify(body),
	});
}

function cardIdFrom(body: unknown): string {
	if (isRecord(body) && isRecord(body.card) && typeof body.card.id === "string") return body.card.id;
	throw new Error("response did not carry a card id");
}

function fakeAgentSession(cwd: string): { session: AgentSession; events: Array<Record<string, unknown>> } {
	const noop = (): void => {};
	const listeners = new Set<(event: Record<string, unknown>) => void>();
	const events: Array<Record<string, unknown>> = [];
	let stateVersion = 3;
	const session = {
		model: null,
		agent: { state: { systemPrompt: [], thinkingLevel: undefined }, hasQueuedMessages: () => false },
		isStreaming: false,
		isCompacting: false,
		isBashRunning: false,
		hasAdmittedSubmission: false,
		autoCompactionEnabled: true,
		autoRetryEnabled: true,
		settings: { "compaction.enabled": false },
		sessionManager: {
			getSessionName: () => "State invalidation test",
			getCwd: () => cwd,
			getSessionId: () => "s-state-invalidation",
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
		getModeState: () => undefined,
		isGuidedGoalInterviewActive: () => false,
		getTodoPhases: () => [],
		getActiveToolNames: () => [],
		getContextUsage: () => undefined,
		getStateVersion: () => stateVersion,
		bumpStateVersion: () => {
			stateVersion += 1;
			const event = { type: "state_version_changed", stateVersion };
			events.push(event);
			for (const listener of [...listeners]) listener(event);
			return stateVersion;
		},
		setGoalModeState: noop,
		subscribe: (listener: (event: Record<string, unknown>) => void) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		setBeforeNextUserTurn: noop,
		setAfterUserTurn: noop,
		registerSessionChangeCallback: () => noop,
		addDisposer: noop,
	};
	return { session: session as unknown as AgentSession, events };
}

describe("state invalidation bus", () => {
	test("delivers typed monotonic events and honors unsubscribe", () => {
		const events: StateInvalidationEvent[] = [];
		const unsubscribe = subscribeStateInvalidation(event => events.push(event));
		try {
			const first = publishStateInvalidation({ domain: "settings", detail: "unit" });
			const second = publishStateInvalidation("board");
			unsubscribe();
			publishStateInvalidation({ domain: "models" });

			expect(events).toEqual([first, second]);
			expect(first.domain).toBe("settings");
			expect(first.detail).toBe("unit");
			expect(Number.isNaN(Date.parse(first.occurredAt))).toBe(false);
			expect(second.domain).toBe("board");
			expect(second.revision).toBe(first.revision + 1);
		} finally {
			unsubscribe();
		}
	});

	test("settings, models and plugin writes publish invalidations", async () => {
		const events: StateInvalidationEvent[] = [];
		const unsubscribe = subscribeStateInvalidation(event => events.push(event));
		try {
			const rawPut = await handleSettingsRawPut(
				request(
					"/api/settings/raw",
					"PUT",
					{ scope: "global", contents: "tools:\n  approvalMode: write\n" },
					{ "x-zeta-cwd": workspace },
				),
			);
			expect(rawPut.status).toBe(200);
			expect(await rawPut.json()).toMatchObject({ ok: true });
			expect(events.at(-1)).toMatchObject({
				domain: "settings",
				scope: "global",
				cwd: workspace,
				detail: "settings.raw",
			});

			const settingsPut = await handleSettingsPut(
				request(
					"/api/settings",
					"PUT",
					{ path: "tools.approvalMode", value: "write" },
					{ "x-zeta-cwd": workspace },
				),
			);
			expect(settingsPut.status).toBe(200);
			expect(events.at(-1)).toMatchObject({
				domain: "settings",
				scope: "global",
				cwd: workspace,
				detail: "tools.approvalMode",
			});

			// A live Settings instance must observe the model-role write, not only
			// the event bus: this is what lets attached sessions resync real state.
			const liveSettings = await Settings.loadIsolated({ cwd: workspace, agentDir });
			expect(liveSettings.getModelRole("default")).toBeUndefined();
			const modelsDefault = await handleModelsDefaultPut(
				request(
					"/api/models/default",
					"PUT",
					{ provider: "fake", modelId: "model-1" },
					{ "x-zeta-cwd": workspace },
				),
			);
			expect(modelsDefault.status).toBe(200);
			expect(await modelsDefault.json()).toEqual({ success: true, default: "fake/model-1" });
			expect(liveSettings.getModelRole("default")).toBe("fake/model-1");
			expect(events.at(-1)).toMatchObject({
				domain: "models",
				cwd: workspace,
				detail: "models.default",
			});

			const pluginWrite = await handlePluginsPost(
				request("/api/plugins", "POST", {
					action: "install",
					source: "state-invalidation-ext",
					cwd: workspace,
				}),
			);
			expect(pluginWrite.status).toBe(200);
			expect(events.at(-1)).toMatchObject({
				domain: "plugins",
				cwd: workspace,
				detail: "plugins.install",
			});
		} finally {
			unsubscribe();
		}
	});

	test("web-config and board writes publish invalidations", async () => {
		const events: StateInvalidationEvent[] = [];
		const unsubscribe = subscribeStateInvalidation(event => events.push(event));
		try {
			const webConfig = await handleWebConfigPut(
				request("/api/web-config", "PUT", { path: "tray.minimizeToTray", value: false }),
			);
			expect(webConfig.status).toBe(200);
			expect(events.at(-1)).toMatchObject({ domain: "web-config", detail: "tray.minimizeToTray" });

			const created = await handleBoardCreate(
				request("/api/board", "POST", { cwd: workspace, title: "Invalidate me", body: "body" }),
			);
			expect(created.status).toBe(201);
			const card = cardIdFrom(await created.json());
			expect(events.at(-1)).toMatchObject({ domain: "board", cwd: workspace, detail: card });

			const updated = await handleBoardUpdate(
				request(`/api/board/${card}`, "PATCH", {
					cwd: workspace,
					title: "Invalidate me",
					body: "edited",
				}),
				card,
			);
			expect(updated.status).toBe(200);
			expect(events.at(-1)).toMatchObject({ domain: "board", cwd: workspace, detail: card });

			const moved = await handleBoardMove(
				request(`/api/board/${card}/move`, "POST", { cwd: workspace, column: "done" }),
				card,
			);
			expect(moved.status).toBe(200);
			expect(events.at(-1)).toMatchObject({ domain: "board", cwd: workspace, detail: card });

			const handoff = await handleBoardHandoff(
				request(`/api/board/${card}/handoff`, "POST", { cwd: workspace, assign: true }),
				card,
			);
			expect(handoff.status).toBe(200);
			expect(events.at(-1)).toMatchObject({ domain: "board", cwd: workspace, detail: card });

			const deleted = await handleBoardDelete(
				request(`/api/board/${card}?cwd=${encodeURIComponent(workspace)}`, "DELETE", undefined),
				card,
			);
			expect(deleted.status).toBe(200);
			expect(events.at(-1)).toMatchObject({ domain: "board", cwd: workspace, detail: card });
		} finally {
			unsubscribe();
		}
	});

	test("a gateway write fans state.changed to page sockets and bumps live wrapper state", async () => {
		const id = "s-state-invalidation";
		const { session, events: tuiEvents } = fakeAgentSession(workspace);
		const wrapper = new AgentSessionWrapper(session, id, null);
		sessions.set(id, wrapper);
		cleanupSessions.push(id);
		const wrapperEvents: Array<Record<string, unknown>> = [];
		const detachWrapper = wrapper.onEvent(event => wrapperEvents.push(event as unknown as Record<string, unknown>));

		const host = new PagesHost(
			new PagesOperations([
				{
					id: "test",
					queries: {
						"environment.get": async (input: unknown) => ({ received: input }),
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
			// The test hook fans out the same wire event without touching the bus
			// or live-session state.
			host.notifyStateInvalidated();
			expect(parsed()).toHaveLength(1);
			expect(parsed()[0]).toMatchObject({ kind: "state.changed", authorityEpoch: 1, stateVersion: 0 });
			expect(wrapper.getSession().getStateVersion()).toBe(3);
			expect(tuiEvents).toHaveLength(0);
			expect(wrapperEvents).toHaveLength(0);

			const created = await handleBoardCreate(
				request("/api/board", "POST", { cwd: workspace, title: "Live invalidation", body: "body" }),
			);
			expect(created.status).toBe(201);

			expect(parsed()).toHaveLength(2);
			expect(parsed()[1]).toMatchObject({ kind: "state.changed", authorityEpoch: 1, stateVersion: 0 });
			expect(parsed()[1]?.cursor).not.toBe(parsed()[0]?.cursor);

			expect(wrapper.getSession().getStateVersion()).toBe(4);
			expect(tuiEvents.some(event => event.type === "state_version_changed" && event.stateVersion === 4)).toBe(true);
			expect(wrapperEvents.some(event => event.type === "state_changed" && event.stateVersion === 4)).toBe(true);

			// Detaching the last socket drops the bus subscription.
			host.detachSocket("", socket);
			publishStateInvalidation({ domain: "board", cwd: workspace, detail: "after-detach" });
			expect(parsed()).toHaveLength(2);
		} finally {
			host.detachSocket("", socket);
			detachWrapper();
		}
	});
});
