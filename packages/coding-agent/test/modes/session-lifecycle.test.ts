import { describe, expect, it } from "bun:test";
import { VERSION } from "@linxiraos/pi-utils";
import type { AgentSession } from "../../src/session/agent-session";
import type { SessionManager } from "../../src/session/session-manager";
import type { BackendAttachLink } from "../../src/backend/attach-link";
import type { BackendTarget } from "../../src/backend/client";
import type { PromoteToHostResult } from "../../src/backend/promote";
import type { DemoteToLocalResult } from "../../src/backend/demote";
import {
	runExitCommand,
	runQuitCommand,
	runStandaloneCommand,
	type SessionLifecycleContext,
	type SessionLifecycleDeps,
} from "../../src/modes/session-lifecycle";
import { setLanguage } from "../../src/i18n";
import { lookupBuiltinSlashCommand } from "../../src/slash-commands/builtin-registry";

function fakeManager(file: string | undefined) {
	return {
		getSessionFile: () => file,
		getCwd: () => "/work",
	} as unknown as SessionManager;
}

function fakeAttach(options: { local?: boolean; terminateError?: Error; detachError?: Error } = {}) {
	const events: string[] = [];
	const attach = {
		sessionId: "conv-1",
		isLocal: options.local !== false,
		canonicalSessionPath: "/sessions/conv-1.jsonl",
		client: {
			terminateSession: async (sessionId: string) => {
				events.push(`terminate:${sessionId}`);
				if (options.terminateError) throw options.terminateError;
				return { ok: true, terminated: true, live: false, sessionId };
			},
		},
		detach: async () => {
			events.push("detach");
			if (options.detachError) throw options.detachError;
		},
	} as unknown as BackendAttachLink;
	return { attach, events };
}

interface CtxHarness {
	ctx: SessionLifecycleContext;
	events: string[];
	errors: string[];
	statuses: string[];
	shutdowns: Array<Record<string, unknown> | undefined>;
	disposers: Array<() => void>;
	confirmCloseResult: { value: boolean };
	promoteCalls: number;
	demoteCalls: number;
	ensureHostCalls: number;
}

function context(
	options: {
		attach?: BackendAttachLink;
		sessionFile?: string | null;
		confirmClose?: boolean;
		promoteResult?: PromoteToHostResult;
		demoteResult?: DemoteToLocalResult;
		discoverTargets?: BackendTarget[];
	} = {},
): { ctx: SessionLifecycleContext; harness: CtxHarness; deps: SessionLifecycleDeps } {
	const events: string[] = [];
	const errors: string[] = [];
	const statuses: string[] = [];
	const shutdowns: Array<Record<string, unknown> | undefined> = [];
	const disposers: Array<() => void> = [];
	const confirmCloseResult = { value: options.confirmClose !== false };
	const harness: CtxHarness = {
		ctx: undefined as unknown as SessionLifecycleContext,
		events,
		errors,
		statuses,
		shutdowns,
		disposers,
		confirmCloseResult,
		promoteCalls: 0,
		demoteCalls: 0,
		ensureHostCalls: 0,
	};
	const session = {
		confirmClose: async () => confirmCloseResult.value,
		addDisposer: (dispose: () => void) => disposers.push(dispose),
	} as unknown as AgentSession;
	const ctx: SessionLifecycleContext = {
		session,
		sessionManager: fakeManager(
			options.sessionFile === null ? undefined : (options.sessionFile ?? "/sessions/conv-1.jsonl"),
		),
		backendAttach: options.attach,
		showError: message => errors.push(message),
		showStatus: message => statuses.push(message),
		showWarning: message => statuses.push(message),
		shutdown: async shutdownOptions => {
			shutdowns.push(shutdownOptions);
			events.push("shutdown");
		},
	};
	harness.ctx = ctx;
	const deps: SessionLifecycleDeps = {
		discoverAll: async () => options.discoverTargets ?? [],
		probe: async () => ({
			app: "zeta",
			version: VERSION,
			pid: 200,
			startedAt: new Date().toISOString(),
			webUrl: "http://127.0.0.1:50002",
			statsUrl: "http://127.0.0.1:51002",
			gatewayUrl: "http://127.0.0.1:52002",
		}),
		ensureHost: async () => {
			harness.ensureHostCalls += 1;
			return { webUrl: "http://127.0.0.1:52002", gatewayUrl: "http://127.0.0.1:52002" };
		},
		promote: async promoteOptions => {
			harness.promoteCalls += 1;
			const host = await promoteOptions.resolveHost();
			events.push(`promote:${host.baseUrl}`);
			return (
				options.promoteResult ?? {
					ok: true,
					sessionId: "conv-1",
					segmentId: "seg-1",
					conversationId: "conv-1",
					sessionFile: "/sessions/conv-1.jsonl",
					cwd: "/work",
					baseUrl: host.baseUrl,
				}
			);
		},
		demote: async demoteOptions => {
			harness.demoteCalls += 1;
			events.push(`demote:${demoteOptions.attach.sessionId}`);
			return (
				options.demoteResult ?? {
					ok: true,
					sessionId: "conv-1",
					sessionFile: "/sessions/conv-1.jsonl",
					cwd: "/work",
				}
			);
		},
	};
	return { ctx, harness, deps };
}

function hostTarget(pid = 200): BackendTarget {
	return {
		baseUrl: `http://127.0.0.1:${52000 + pid}`,
		identity: {
			app: "zeta",
			version: VERSION,
			pid,
			startedAt: new Date().toISOString(),
			webUrl: `http://127.0.0.1:${50000 + pid}`,
			statsUrl: `http://127.0.0.1:${51000 + pid}`,
			gatewayUrl: `http://127.0.0.1:${52000 + pid}`,
		},
	};
}

describe("session lifecycle commands", () => {
	it("/exit standalone closes through the cancellable shutdown path", async () => {
		const { ctx, harness } = context();
		await runExitCommand(ctx);
		expect(harness.shutdowns).toEqual([undefined]);
	});

	it("/exit attached terminates the backend session, detaches, then exits without a hint", async () => {
		const fake = fakeAttach();
		const { ctx, harness } = context({ attach: fake.attach });
		await runExitCommand(ctx);
		expect(fake.events).toEqual(["terminate:conv-1", "detach"]);
		expect(harness.shutdowns).toEqual([{ cancellable: false, suppressHint: true }]);
	});

	it("/exit attached surfaces termination errors and stays open", async () => {
		const fake = fakeAttach({ terminateError: new Error("host unreachable") });
		const { ctx, harness } = context({ attach: fake.attach });
		await runExitCommand(ctx);
		expect(harness.errors[0]).toContain("Could not terminate session conv-1");
		expect(harness.errors[0]).toContain("host unreachable");
		expect(harness.errors[0]).toContain("/quit");
		expect(harness.shutdowns).toEqual([]);
		expect(fake.events).toEqual(["terminate:conv-1"]);
	});

	it("/quit attached detaches without terminating and prints the attach hint", async () => {
		const fake = fakeAttach();
		const { ctx, harness } = context({ attach: fake.attach });
		await runQuitCommand(ctx);
		expect(fake.events).toEqual(["detach"]);
		expect(harness.shutdowns).toEqual([{ cancellable: false, hintSessionId: "conv-1" }]);
	});

	it("/quit standalone promotes via an explicitly ensured host, then exits with the attach hint", async () => {
		const { ctx, harness, deps } = context({ discoverTargets: [] });
		await runQuitCommand(ctx, deps);
		expect(harness.promoteCalls).toBe(1);
		expect(harness.ensureHostCalls).toBe(1);
		expect(harness.events.some(event => event.startsWith("promote:http://127.0.0.1:52002"))).toBe(true);
		expect(harness.shutdowns).toEqual([{ cancellable: false, hintSessionId: "conv-1" }]);
		expect(harness.errors).toEqual([]);
	});

	it("/quit standalone reuses a running host without ensuring one", async () => {
		const { ctx, harness, deps } = context({ discoverTargets: [hostTarget(200)] });
		await runQuitCommand(ctx, deps);
		expect(harness.ensureHostCalls).toBe(0);
		expect(harness.promoteCalls).toBe(1);
		expect(harness.shutdowns).toHaveLength(1);
	});

	it("/quit standalone keeps the window open with a visible error when promotion fails", async () => {
		const { ctx, harness, deps } = context({
			promoteResult: { ok: false, error: "backend refused adoption", stage: "prepare", rolledBack: true },
		});
		await runQuitCommand(ctx, deps);
		expect(harness.errors).toEqual(["backend refused adoption"]);
		expect(harness.shutdowns).toEqual([]);
	});

	it("/quit standalone refuses unpersisted sessions and cancelled extension closes", async () => {
		const unpersisted = context({ sessionFile: null });
		await runQuitCommand(unpersisted.ctx, unpersisted.deps);
		expect(unpersisted.harness.errors[0]).toContain("not persisted");
		expect(unpersisted.harness.promoteCalls).toBe(0);

		const cancelled = context({ confirmClose: false });
		await runQuitCommand(cancelled.ctx, cancelled.deps);
		expect(cancelled.harness.statuses).toContain("Session close cancelled");
		expect(cancelled.harness.promoteCalls).toBe(0);
		expect(cancelled.harness.shutdowns).toEqual([]);
	});

	it("/standalone refuses standalone and remote attached sessions with clear messages", async () => {
		const standalone = context();
		await runStandaloneCommand(standalone.ctx, standalone.deps);
		expect(standalone.harness.errors[0]).toContain("already local");
		expect(standalone.harness.demoteCalls).toBe(0);

		const remote = context({ attach: fakeAttach({ local: false }).attach });
		await runStandaloneCommand(remote.ctx, remote.deps);
		expect(remote.harness.errors[0]).toContain("remote backend");
		expect(remote.harness.demoteCalls).toBe(0);
	});

	it("/standalone demotes a local backend session and reports success/failure", async () => {
		const fake = fakeAttach({ local: true });
		const ok = context({ attach: fake.attach });
		await runStandaloneCommand(ok.ctx, ok.deps);
		expect(ok.harness.demoteCalls).toBe(1);
		expect(ok.harness.statuses.at(-1)).toContain("now local (standalone)");
		expect(ok.harness.errors).toEqual([]);

		const failed = context({
			attach: fake.attach,
			demoteResult: {
				ok: false,
				stage: "claim",
				detached: true,
				error: "could not be claimed",
			},
		});
		await runStandaloneCommand(failed.ctx, failed.deps);
		expect(failed.harness.errors).toEqual(["could not be claimed"]);
	});

	it("/standalone binds and registers the local agent mesh once the backend detach clears the link", async () => {
		const ok = context({ attach: fakeAttach({ local: true }).attach });
		const bound: AgentSession[] = [];
		ok.deps.demote = async () => {
			ok.ctx.backendAttach = undefined;
			return {
				ok: true,
				sessionId: "conv-1",
				sessionFile: "/sessions/conv-1.jsonl",
				cwd: "/work",
			};
		};
		ok.deps.bindMesh = session => {
			bound.push(session);
			return () => {};
		};
		await runStandaloneCommand(ok.ctx, ok.deps);
		expect(bound).toEqual([ok.ctx.session]);
		expect(ok.harness.disposers).toHaveLength(1);
	});

	it("registers /standalone with /zeta-local alias and keeps /local as the file editor", () => {
		const standalone = lookupBuiltinSlashCommand("standalone");
		expect(standalone).toBeDefined();
		expect(lookupBuiltinSlashCommand("zeta-local")).toBe(standalone);
		expect(typeof standalone?.description).toBe("function");
		expect(standalone && typeof standalone.description === "function" ? standalone.description() : "").toContain(
			"ZETA standalone",
		);
		setLanguage("zh");
		expect(standalone && typeof standalone.description === "function" ? standalone.description() : "").toBe(
			"切回 ZETA 独立模式（由本地进程接管当前会话）",
		);
		setLanguage("en");
		const local = lookupBuiltinSlashCommand("local");
		expect(typeof local?.description).toBe("string");
		expect(local?.description).toContain("local:// file");
	});
});
