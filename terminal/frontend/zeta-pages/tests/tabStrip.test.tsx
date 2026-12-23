/**
 * Backend-owned session tabs (ADR-0183): strip rendering, activate/close
 * commands, optimistic revision conflicts, invalidation/visibility refresh and
 * the new-session flow through the Host's existing session operations.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test } from "vitest";
import type {
	ClientError,
	ClientEvent,
	PagesClient,
	SessionTabView,
	SessionTabsView,
	WorkspaceId,
	WorkspaceListReadModel,
} from "@linxiraos/pages-contract";
import { setLocale } from "../../i18n";
import {
	SessionTabStripView,
	activateTabAction,
	attachTabsInvalidation,
	attachVisibilityRefresh,
	closeTabAction,
	createSessionTab,
	isStateVersionConflict,
	loadSessionTabs,
	pickWorkspaceIdForNewSession,
	tabTitle,
} from "../TabStrip";

afterEach(() => setLocale("en"));

const T0 = "2026-12-21T10:00:00.000Z";

function tab(overrides: Partial<SessionTabView> = {}): SessionTabView {
	return {
		id: "tab-a",
		sessionId: "s-a",
		sessionFile: "/tmp/s-a.jsonl",
		cwd: "/repo/zeta",
		workspace: "/repo/zeta",
		projectRoot: "/repo/zeta",
		repoName: "zeta",
		order: 0,
		title: "First conversation",
		createdAt: T0,
		updatedAt: T0,
		active: true,
		available: true,
		live: true,
		activity: "running",
		...overrides,
	};
}

function view(overrides: Partial<SessionTabsView> = {}): SessionTabsView {
	return {
		version: 1,
		revision: 4,
		tabs: [
			tab(),
			tab({
				id: "tab-b",
				sessionId: "s-b",
				title: "Second conversation",
				repoName: "other-repo",
				order: 1,
				active: false,
				activity: "waiting",
			}),
			tab({
				id: "tab-c",
				sessionId: "s-c",
				title: undefined,
				repoName: "fallback-repo",
				order: 2,
				active: false,
				available: false,
				live: false,
				activity: "idle",
				warning: "Session file is missing",
			}),
		],
		activeTabId: "tab-a",
		activeSessionId: "s-a",
		updatedAt: T0,
		warnings: [],
		...overrides,
	};
}

type FakeResponse =
	| { readonly ok: true; readonly value: unknown }
	| { readonly ok: false; readonly error: ClientError };

const ok = (value: unknown): FakeResponse => ({ ok: true, value });
const fail = (error: ClientError): FakeResponse => ({ ok: false, error });

async function flushMicrotasks(): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	setTimeout(resolve, 0);
	await promise;
}

function fakeTabClient(options: {
	readonly queries?: Readonly<Record<string, FakeResponse>>;
	readonly commands?: Readonly<Record<string, FakeResponse>>;
}): {
	readonly client: PagesClient;
	readonly calls: Array<{ readonly kind: "query" | "command"; readonly name: string; readonly input: unknown }>;
} {
	const calls: Array<{ readonly kind: "query" | "command"; readonly name: string; readonly input: unknown }> = [];
	const receipts = new Map<string, unknown>();
	let sequence = 0;
	const client = {
		async query(name: string, input: unknown) {
			calls.push({ kind: "query", name, input });
			const outcome = options.queries?.[name];
			if (outcome === undefined) throw new Error(`unexpected query ${name}`);
			if (!outcome.ok) throw outcome.error;
			return outcome.value;
		},
		async command(name: string, input: unknown) {
			calls.push({ kind: "command", name, input });
			sequence += 1;
			const requestId = `req-${sequence}`;
			const outcome = options.commands?.[name];
			if (outcome === undefined) throw new Error(`unexpected command ${name}`);
			receipts.set(
				requestId,
				outcome.ok
					? {
							requestId,
							commandName: name,
							status: "completed",
							result: outcome.value,
							observedAt: T0,
						}
					: {
							requestId,
							commandName: name,
							status: "failed",
							error: outcome.error,
							observedAt: T0,
						},
			);
			return {
				requestId,
				commandName: name,
				status: "local_pending",
				idempotencyKey: `idem-${sequence}`,
				issuedAt: T0,
			};
		},
		getState: () => ({ commands: Object.fromEntries(receipts) }),
		subscribe: () => () => {},
	} as unknown as PagesClient;
	return { client, calls };
}

describe("tab strip rendering", () => {
	test("shows active, live, activity, title and repo labels for every tab", () => {
		setLocale("en");
		const markup = renderToStaticMarkup(<SessionTabStripView view={view()} />);
		expect(markup).toContain("Open sessions");
		expect(markup).toContain("First conversation");
		expect(markup).toContain("zeta");
		expect(markup).toContain("Active");
		expect(markup).toContain("Live");
		expect(markup).toContain("Running");
		expect(markup).toContain("Second conversation");
		expect(markup).toContain("other-repo");
		expect(markup).toContain("Waiting");
		expect(markup).toContain("Offline");
		expect(markup).toContain("Unavailable");
		expect(markup).toContain("Idle");
		expect(markup).toContain("fallback-repo");
		expect(markup).toContain("Warning");
		expect(markup).toContain('aria-label="Open a new session in a new tab"');
	});

	test("close labels make clear that the backend session keeps running", () => {
		setLocale("en");
		const markup = renderToStaticMarkup(<SessionTabStripView view={view()} />);
		expect(markup).toContain("Close tab First conversation (the session keeps running)");
		expect(markup).toContain("Closes this tab view only. The backend session keeps running.");
		expect(markup).not.toContain("Stop session");
	});

	test("renders localized Chinese labels and close copy", () => {
		setLocale("zh-CN");
		const markup = renderToStaticMarkup(<SessionTabStripView view={view()} />);
		expect(markup).toContain("已打开会话");
		expect(markup).toContain("当前");
		expect(markup).toContain("在线");
		expect(markup).toContain("运行中");
		expect(markup).toContain("关闭标签页 First conversation（会话继续运行）");
		expect(markup).toContain("仅关闭此标签页视图，后端会话继续运行。");
		expect(markup).toContain('aria-label="在新标签页中打开新会话"');
	});

	test("renders empty, loading, error, retry and disabled-add notes honestly", () => {
		setLocale("en");
		const empty = renderToStaticMarkup(<SessionTabStripView view={view({ tabs: [] })} />);
		expect(empty).toContain("No open session tabs");

		const loading = renderToStaticMarkup(<SessionTabStripView view={null} loading />);
		expect(loading).toContain("Loading tabs…");

		const errored = renderToStaticMarkup(
			<SessionTabStripView view={null} error="Host unavailable" onRefresh={() => {}} />,
		);
		expect(errored).toContain("Host unavailable");
		expect(errored).toContain("Retry");

		const disabled = renderToStaticMarkup(
			<SessionTabStripView view={view()} addDisabled addHint="No workspace is available" />,
		);
		expect(disabled).toContain("No workspace is available");
	});

	test("tab titles fall back to repo then session id", () => {
		expect(tabTitle(tab({ title: "  Named  " }))).toBe("Named");
		expect(tabTitle(tab({ title: "   ", repoName: "zeta" }))).toBe("zeta");
		expect(tabTitle(tab({ title: undefined, repoName: "", sessionId: "s-only" }))).toBe("s-only");
	});
});

describe("tab operations", () => {
	test("loads the shared strip through tabs.list", async () => {
		const current = view();
		const { client, calls } = fakeTabClient({ queries: { "tabs.list": ok(current) } });
		expect(await loadSessionTabs(client)).toBe(current);
		expect(calls).toEqual([{ kind: "query", name: "tabs.list", input: {} }]);
	});

	test("activates with the current revision and returns the Host view", async () => {
		const current = view();
		const next = view({ revision: 5, activeTabId: "tab-b", activeSessionId: "s-b" });
		const { client, calls } = fakeTabClient({ commands: { "tabs.activate": ok(next) } });
		const result = await activateTabAction(client, current, "tab-b");
		expect(result.conflict).toBe(false);
		expect(result.view).toBe(next);
		expect(calls).toEqual([
			{ kind: "command", name: "tabs.activate", input: { tabId: "tab-b", revision: 4 } },
		]);
	});

	test("closes a tab view with tabs.close and never sends a session stop command", async () => {
		const current = view();
		const next = view({ revision: 5, tabs: [current.tabs[0]!] });
		const { client, calls } = fakeTabClient({ commands: { "tabs.close": ok(next) } });
		const result = await closeTabAction(client, current, "tab-b");
		expect(result.conflict).toBe(false);
		expect(result.view).toBe(next);
		expect(calls).toEqual([{ kind: "command", name: "tabs.close", input: { tabId: "tab-b", revision: 4 } }]);
	});

	test("reloads the strip when activate or close hits STATE_VERSION_CONFLICT", async () => {
		const current = view();
		const reloaded = view({ revision: 6, activeTabId: "tab-c", activeSessionId: "s-c" });
		const activate = fakeTabClient({
			queries: { "tabs.list": ok(reloaded) },
			commands: {
				"tabs.activate": fail({ code: "STATE_VERSION_CONFLICT", message: "current revision is 6" }),
			},
		});
		const activated = await activateTabAction(activate.client, current, "tab-b");
		expect(activated.conflict).toBe(true);
		expect(activated.view).toBe(reloaded);
		expect(activate.calls.map(call => `${call.kind}:${call.name}`)).toEqual([
			"command:tabs.activate",
			"query:tabs.list",
		]);

		const close = fakeTabClient({
			queries: { "tabs.list": ok(reloaded) },
			commands: { "tabs.close": fail({ code: "STATE_VERSION_CONFLICT", message: "current revision is 6" }) },
		});
		const closed = await closeTabAction(close.client, current, "tab-b");
		expect(closed.conflict).toBe(true);
		expect(closed.view).toBe(reloaded);
		expect(close.calls.map(call => `${call.kind}:${call.name}`)).toEqual([
			"command:tabs.close",
			"query:tabs.list",
		]);
	});

	test("rethrows non-conflict errors without reloading", async () => {
		const current = view();
		const { client, calls } = fakeTabClient({
			commands: {
				"tabs.activate": fail({ code: "UNAVAILABLE", message: "Tab not found" }),
			},
		});
		await expect(activateTabAction(client, current, "missing")).rejects.toMatchObject({
			code: "UNAVAILABLE",
			message: "Tab not found",
		});
		expect(calls).toEqual([
			{ kind: "command", name: "tabs.activate", input: { tabId: "missing", revision: 4 } },
		]);
		expect(isStateVersionConflict({ code: "STATE_VERSION_CONFLICT" })).toBe(true);
		expect(isStateVersionConflict({ code: "UNAVAILABLE" })).toBe(false);
		expect(isStateVersionConflict(new Error("boom"))).toBe(false);
	});
});

describe("new session tab", () => {
	const workspaces: WorkspaceListReadModel = {
		workspaces: [
			{
				workspaceId: "ws-other" as WorkspaceId,
				name: "other",
				lastOpenedAt: T0,
				active: false,
			},
			{
				workspaceId: "ws-active" as WorkspaceId,
				name: "zeta",
				lastOpenedAt: T0,
				active: true,
			},
		],
		activeWorkspaceId: "ws-active" as WorkspaceId,
		defaultWorkspaceId: "ws-default" as WorkspaceId,
	};

	test("picks the active, default, active-flag then first workspace", () => {
		expect(pickWorkspaceIdForNewSession(workspaces)).toBe("ws-active");
		expect(
			pickWorkspaceIdForNewSession({
				workspaces: workspaces.workspaces,
				defaultWorkspaceId: "ws-default" as WorkspaceId,
			}),
		).toBe("ws-default");
		expect(pickWorkspaceIdForNewSession({ workspaces: workspaces.workspaces })).toBe("ws-active");
		expect(pickWorkspaceIdForNewSession({ workspaces: [workspaces.workspaces[0]!] })).toBe("ws-other");
		expect(pickWorkspaceIdForNewSession({ workspaces: [] })).toBeUndefined();
	});

	test("creates a session in the selected workspace and opens its tab", async () => {
		const opened = view({ revision: 5, tabs: [tab({ id: "tab-new", sessionId: "s-new", title: undefined })] });
		const { client, calls } = fakeTabClient({
			queries: { "projects.list": ok(workspaces) },
			commands: {
				"session.create": ok({ sessionId: "s-new" }),
				"tabs.open": ok(opened),
			},
		});
		const result = await createSessionTab(client);
		expect(result).toBe(opened);
		expect(calls).toEqual([
			{ kind: "query", name: "projects.list", input: {} },
			{ kind: "command", name: "session.create", input: { workspaceId: "ws-active" } },
			{ kind: "command", name: "tabs.open", input: { sessionId: "s-new", activate: true } },
		]);
	});

	test("returns null without creating a session when no workspace exists", async () => {
		const { client, calls } = fakeTabClient({
			queries: { "projects.list": ok({ workspaces: [] }) },
		});
		expect(await createSessionTab(client)).toBeNull();
		expect(calls).toEqual([{ kind: "query", name: "projects.list", input: {} }]);
	});
});

describe("tab refresh triggers", () => {
	test("refreshes once per coalesced Host invalidation burst and stops on dispose", async () => {
		let listener: ((event: ClientEvent) => void) | undefined;
		let unsubscribed = false;
		const client = {
			subscribe(_scope: unknown, next: (event: ClientEvent) => void) {
				listener = next;
				return () => {
					unsubscribed = true;
					listener = undefined;
				};
			},
		} as unknown as PagesClient;
		let refreshCount = 0;
		const dispose = attachTabsInvalidation(client, () => {
			refreshCount += 1;
		});
		const event: ClientEvent = {
			kind: "state.changed",
			authorityEpoch: 1,
			stateVersion: 1,
			cursor: "1",
			occurredAt: T0,
		};
		listener?.(event);
		listener?.(event);
		await flushMicrotasks();
		expect(refreshCount).toBe(1);
		dispose();
		expect(unsubscribed).toBe(true);
		listener?.(event);
		await flushMicrotasks();
		expect(refreshCount).toBe(1);
	});

	test("refreshes on visibility resume and cleans up its listener", () => {
		let visible = false;
		let listener: (() => void) | undefined;
		const source = {
			get visibilityState() {
				return visible ? "visible" : "hidden";
			},
			addEventListener(type: string, next: () => void) {
				if (type === "visibilitychange") listener = next;
			},
			removeEventListener(type: string, next: () => void) {
				if (type === "visibilitychange" && listener === next) listener = undefined;
			},
		};
		let refreshCount = 0;
		const dispose = attachVisibilityRefresh(() => {
			refreshCount += 1;
		}, source);
		listener?.();
		expect(refreshCount).toBe(0);
		visible = true;
		listener?.();
		expect(refreshCount).toBe(1);
		dispose();
		expect(listener).toBeUndefined();
	});
});
