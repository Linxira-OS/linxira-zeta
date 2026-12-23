import { afterEach, beforeAll, describe, expect, it, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createRoot } from "@linxiraos/pi-tui";
import { __resetDirsFromEnvForTests, setAgentDir, TempDir } from "@linxiraos/pi-utils";
import type { BackendLiveAgent, BackendLiveSession, BackendSessionInfo } from "@linxiraos/zeta/backend/client";
import { Settings } from "@linxiraos/zeta/config/settings";
import { SelectorController } from "@linxiraos/zeta/modes/controllers/selector-controller";
import * as SessionSelectorScreen from "../../../src/ui/overlays/pickers/session-selector";
import { initTheme } from "../../../src/ui/theme/service";
import type { InteractiveModeContext } from "@linxiraos/zeta/modes/types";
import type { SessionInfo } from "@linxiraos/zeta/session/session-listing";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";

beforeAll(() => {
	initTheme();
});

/** Calls to `mock` from now on, as a promise of the next one (the picker's resume runs detached from its pick). */
function nextCall(mock: { mockImplementationOnce(fn: () => void): unknown }): Promise<void> {
	const called = Promise.withResolvers<void>();
	mock.mockImplementationOnce(() => called.resolve());
	return called.promise;
}

afterEach(() => {
	vi.restoreAllMocks();
});

type ResumeSwitchOptions = {
	onCwdChange?: (newCwd: string, previousCwd: string) => Promise<boolean>;
};

function createResumeContext(opts: { flushFails?: boolean; sourceCwd?: string; previousSessionFile?: string } = {}) {
	const sourceCwd = opts.sourceCwd ?? "/tmp/source-project";
	const state = {
		cwd: sourceCwd,
		file: opts.previousSessionFile,
		/** The session file each observer-registry reset saw. */
		resets: [] as (string | undefined)[],
	};
	const switchSession = vi.fn(async (_sessionPath: string, _options?: ResumeSwitchOptions) => true);
	const applyCwdChange = vi.fn(async () => true);
	const moveTo = vi.fn(async (cwd: string) => {
		state.cwd = cwd;
	});
	let picker: SessionSelectorScreen.SessionSelectorProps | undefined;
	const close = vi.fn();
	const focus = vi.fn();
	vi.spyOn(SessionSelectorScreen, "SessionSelector").mockImplementation(props => {
		picker = props;
		return [];
	});
	// Real settings: the picker reads its worktree scope before resuming.
	const settings = Settings.isolated();
	const flush = vi.spyOn(settings, "flush").mockImplementation(async () => {
		if (opts.flushFails) throw new Error("disk full");
	});
	const ctx = {
		session: { switchSession },
		sessionManager: {
			getCwd: () => state.cwd,
			getRecordedCwd: () => state.cwd,
			getSessionDir: () => "/tmp",
			getSessionFile: () => state.file,
			setSessionName: vi.fn(async () => true),
			moveTo,
		},
		settings,
		prepareSessionSwitch: vi.fn(async () => {}),
		resetObserverRegistry: vi.fn(() => {
			state.resets.push(state.file);
		}),
		clearTransientSessionUi: vi.fn(),
		applyCwdChange,
		updateEditorBorderColor: vi.fn(),
		renderInitialMessages: vi.fn(),
		reloadTodos: vi.fn(async () => {}),
		showStatus: vi.fn(),
		showError: vi.fn(),
		statusLine: { refresh: vi.fn(), resetActiveTime: vi.fn() },
		shell: {
			focus,
			size: () => ({ columns: 80, rows: 24 }),
			overlays: {
				show: vi.fn((factory: () => unknown) => {
					createRoot(factory);
					return { node: {}, closed: false, close };
				}),
			},
		},
	} as unknown as InteractiveModeContext;
	return {
		ctx,
		switchSession,
		applyCwdChange,
		moveTo,
		state,
		close,
		focus,
		flush,
		getPicker: () => picker,
	};
}

/** Attach a fake backend whose resume picker rows and delete/rename routes are observable. */
function attachBackend(
	ctx: InteractiveModeContext,
	sessions: readonly BackendSessionInfo[],
	options: {
		runningSessionIds?: string[];
		sessionId?: string;
		liveSessions?: BackendLiveSession[];
		liveAgents?: BackendLiveAgent[];
	} = {},
) {
	const sessionId = options.sessionId ?? "active-session";
	const listSessions = vi.fn(async () => ({
		sessions,
		runningSessionIds: options.runningSessionIds ?? [],
		liveSessions: options.liveSessions ?? [],
		liveAgents: options.liveAgents ?? [],
	}));
	const deleteOther = vi.fn(async () => {});
	const deleteActive = vi.fn(async () => "replacement-session");
	const renameSession = vi.fn(async (_id: string, _name: string) => {});
	Object.assign(ctx, {
		backendAttach: {
			sessionId,
			isLocal: false,
			client: { baseUrl: "http://backend.test", listSessions, deleteSession: deleteOther, renameSession },
			deleteSession: deleteActive,
		},
	});
	return { listSessions, deleteOther, deleteActive, renameSession };
}

describe("SelectorController.handleResumeSession preflight flush", () => {
	it("aborts resume and returns false when flush fails, leaving session untouched", async () => {
		const { ctx, switchSession, applyCwdChange } = createResumeContext({ flushFails: true });
		const controller = new SelectorController(ctx);

		const result = await controller.handleResumeSession("/tmp/some-session.jsonl");

		expect(result).toBe(false);
		expect(ctx.showError).toHaveBeenCalledWith(expect.stringContaining("disk full"));
		expect(ctx.prepareSessionSwitch).not.toHaveBeenCalled();
		expect(ctx.resetObserverRegistry).not.toHaveBeenCalled();
		expect(ctx.clearTransientSessionUi).not.toHaveBeenCalled();
		expect(switchSession).not.toHaveBeenCalled();
		expect(applyCwdChange).not.toHaveBeenCalled();
		expect(ctx.showStatus).not.toHaveBeenCalled();
	});

	it("proceeds and returns true when flush succeeds", async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "omp-resume-preflight-"));
		try {
			const { ctx, switchSession, applyCwdChange, state } = createResumeContext({ sourceCwd: tmpDir });
			const targetCwd = await fs.mkdtemp(path.join(os.tmpdir(), "omp-resume-target-"));
			switchSession.mockImplementation(async (_sessionPath, options) => {
				state.cwd = targetCwd;
				return options?.onCwdChange ? options.onCwdChange(targetCwd, tmpDir) : true;
			});
			const controller = new SelectorController(ctx);

			const result = await controller.handleResumeSession("/tmp/some-session.jsonl");

			expect(result).toBe(true);
			expect(ctx.settings.flush).toHaveBeenCalled();
			expect(ctx.clearTransientSessionUi).toHaveBeenCalled();
			expect(switchSession).toHaveBeenCalledWith(
				"/tmp/some-session.jsonl",
				expect.objectContaining({ onCwdChange: expect.any(Function) }),
			);
			expect(applyCwdChange).toHaveBeenCalledWith(targetCwd, expect.objectContaining({ restore: false }));
			expect(ctx.showError).not.toHaveBeenCalled();
			expect(ctx.showStatus).toHaveBeenCalled();

			await fs.rm(targetCwd, { recursive: true, force: true });
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	it("restores an in-memory source when cwd application fails", async () => {
		const sourceCwd = await fs.mkdtemp(path.join(os.tmpdir(), "omp-resume-memory-source-"));
		const targetCwd = await fs.mkdtemp(path.join(os.tmpdir(), "omp-resume-memory-target-"));
		try {
			const { ctx, switchSession, applyCwdChange, moveTo, state } = createResumeContext({ sourceCwd });
			applyCwdChange.mockResolvedValue(false);
			switchSession.mockImplementation(async (_sessionPath, options) => {
				state.cwd = targetCwd;
				const applied = options?.onCwdChange ? await options.onCwdChange(targetCwd, sourceCwd) : true;
				if (!applied) state.cwd = sourceCwd;
				return applied;
			});
			const controller = new SelectorController(ctx);

			const result = await controller.handleResumeSession("/tmp/memory-session.jsonl");

			expect(result).toBe(false);
			expect(state.cwd).toBe(sourceCwd);
			expect(moveTo).not.toHaveBeenCalled();
			expect(ctx.clearTransientSessionUi).not.toHaveBeenCalled();
			// The source session stays active, and so do its subagents in the tray.
			expect(state.resets).toEqual([]);
			expect(ctx.showStatus).not.toHaveBeenCalled();
		} finally {
			await fs.rm(sourceCwd, { recursive: true, force: true });
			await fs.rm(targetCwd, { recursive: true, force: true });
		}
	});

	it("points the subagent registry at the resumed session, not the one it left", async () => {
		const { ctx, switchSession, state } = createResumeContext({
			previousSessionFile: "/tmp/with-subagents.jsonl",
		});
		switchSession.mockImplementation(async sessionPath => {
			state.file = sessionPath;
			return true;
		});
		const controller = new SelectorController(ctx);

		expect(await controller.handleResumeSession("/tmp/without-subagents.jsonl")).toBe(true);

		expect(state.resets).toEqual(["/tmp/without-subagents.jsonl"]);
	});

	it("does not retry a cancelled rollback switch", async () => {
		const sourceCwd = await fs.mkdtemp(path.join(os.tmpdir(), "omp-resume-cancel-source-"));
		const targetCwd = await fs.mkdtemp(path.join(os.tmpdir(), "omp-resume-cancel-target-"));
		try {
			const { ctx, switchSession, applyCwdChange, moveTo, state } = createResumeContext({
				sourceCwd,
				previousSessionFile: "/tmp/source-session.jsonl",
			});
			applyCwdChange.mockResolvedValue(false);
			switchSession.mockImplementation(async (sessionPath, options) => {
				if (sessionPath === "/tmp/source-session.jsonl") return false;
				state.cwd = targetCwd;
				const applied = options?.onCwdChange ? await options.onCwdChange(targetCwd, sourceCwd) : true;
				if (!applied) state.cwd = sourceCwd;
				return applied;
			});
			const controller = new SelectorController(ctx);

			const result = await controller.handleResumeSession("/tmp/target-session.jsonl");

			expect(result).toBe(false);
			expect(switchSession).toHaveBeenCalledTimes(1);
			expect(moveTo).not.toHaveBeenCalled();
			expect(state.cwd).toBe(sourceCwd);
		} finally {
			await fs.rm(sourceCwd, { recursive: true, force: true });
			await fs.rm(targetCwd, { recursive: true, force: true });
		}
	});

	it("skips flush when settingsFlushed option is true", async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "omp-resume-preflight-skip-"));
		try {
			const { ctx, switchSession, state } = createResumeContext({ sourceCwd: tmpDir });
			const targetCwd = await fs.mkdtemp(path.join(os.tmpdir(), "omp-resume-target-skip-"));
			switchSession.mockImplementation(async (_sessionPath, options) => {
				state.cwd = targetCwd;
				return options?.onCwdChange ? options.onCwdChange(targetCwd, tmpDir) : true;
			});
			const controller = new SelectorController(ctx);

			const result = await controller.handleResumeSession("/tmp/some-session.jsonl", { settingsFlushed: true });

			expect(result).toBe(true);
			expect(ctx.settings.flush).not.toHaveBeenCalled();
			expect(switchSession).toHaveBeenCalled();
			await fs.rm(targetCwd, { recursive: true, force: true });
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	it("keeps the selector open and unlocked for retry when the settings flush fails", async () => {
		const session: SessionInfo = {
			path: "/tmp/canceled-picker-resume.jsonl",
			id: "canceled-picker-resume",
			cwd: "/tmp",
			title: "Canceled picker resume",
			created: new Date("2026-01-01T00:00:00Z"),
			modified: new Date("2026-01-02T00:00:00Z"),
			messageCount: 1,
			size: 1,
			firstMessage: "first",
			allMessagesText: "first",
		};
		const listed = [session];
		vi.spyOn(SessionManager, "listForPicker").mockResolvedValue({
			sessions: listed,
			complete: Promise.resolve(listed),
		});
		const { ctx, switchSession, close, focus, flush, getPicker } = createResumeContext();
		flush.mockRejectedValueOnce(new Error("disk full"));
		const controller = new SelectorController(ctx);
		await controller.showSessionSelector();
		const picker = getPicker();
		if (!picker) throw new Error("Expected the session picker");

		const failed = nextCall(ctx.showError as never);
		picker.onSelect(session);
		expect(picker.locked?.()).toBe(true);
		await failed;
		// The failed resume settles before the picker unlocks.
		await Promise.resolve();
		expect(picker.locked?.()).toBe(false);

		expect(close).not.toHaveBeenCalled();
		expect(focus).not.toHaveBeenCalled();
		expect(switchSession).not.toHaveBeenCalled();

		const closed = nextCall(close);
		picker.onSelect(session);
		await closed;
		expect(switchSession).toHaveBeenCalledTimes(1);
		expect(close).toHaveBeenCalledTimes(1);
	});

	it("wires backend resume deletion through to the backend client", async () => {
		const { ctx, getPicker } = createResumeContext();
		const listSessions = vi.fn(async () => ({
			sessions: [
				{ id: "active-session", cwd: "/tmp/source-project" },
				{ id: "other-session", cwd: "/tmp/source-project" },
			],
			runningSessionIds: [],
		}));
		const deleteOther = vi.fn(async () => {});
		const deleteActive = vi.fn(async () => "replacement-session");
		Object.assign(ctx, {
			backendAttach: {
				sessionId: "active-session",
				isLocal: false,
				client: { listSessions, deleteSession: deleteOther },
				deleteSession: deleteActive,
			},
		});
		const controller = new SelectorController(ctx);
		await controller.showSessionSelector();
		const picker = getPicker();
		if (!picker) throw new Error("Expected the session picker");
		const other = picker.sessions.find(session => session.id === "other-session");
		const active = picker.sessions.find(session => session.id === "active-session");
		if (!other || !active) throw new Error("Expected both backend sessions");

		expect(picker.onDelete).toBeDefined();
		expect(await picker.onDelete!(other)).toBe(true);
		expect(deleteOther).toHaveBeenCalledWith("other-session");
		expect(deleteActive).not.toHaveBeenCalled();

		expect(await picker.onDelete!(active)).toBe(true);
		expect(deleteActive).toHaveBeenCalledTimes(1);
		// The active path deletes and reattaches on the backend; it never
		// double-deletes through the stateless session route.
		expect(deleteOther).toHaveBeenCalledTimes(1);
	});

	it("presents backend rows with the standalone run/current/pin/title/cwd semantics", async () => {
		const { ctx, getPicker } = createResumeContext();
		attachBackend(
			ctx,
			[
				{
					id: "other-session",
					cwd: "/tmp/source-project",
					name: "Other session",
					created: "2024-01-01T00:00:00.000Z",
					modified: "2024-01-02T00:00:00.000Z",
					firstMessage: "other first",
					parentSessionId: "active-session",
					messageCount: 2,
				},
				{
					id: "active-session",
					cwd: "/tmp/source-project",
					name: "Active session",
					created: "2024-01-01T00:00:00.000Z",
					modified: "2024-01-03T00:00:00.000Z",
					firstMessage: "active first",
					messageCount: 1,
				},
				{
					id: "elsewhere",
					cwd: "/tmp/elsewhere",
					name: "Elsewhere",
					modified: "2024-01-04T00:00:00.000Z",
					worktreeBranch: "feature/worktree",
				},
			],
			{ runningSessionIds: ["active-session"] },
		);
		const controller = new SelectorController(ctx);
		await controller.showSessionSelector();
		const picker = getPicker();
		if (!picker) throw new Error("Expected the session picker");

		// Same folder scope, recency order, and row fields as the standalone picker.
		expect(picker.sessions.map(session => session.id)).toEqual(["active-session", "other-session"]);
		expect(picker.sessions.find(session => session.id === "active-session")).toMatchObject({
			path: "backend:active-session",
			cwd: "/tmp/source-project",
			title: "Active session",
			firstMessage: "active first",
			size: 0,
			status: "running",
			liveness: "live",
			activity: "running",
			liveSource: "host",
		});
		expect(picker.sessions.find(session => session.id === "other-session")).toMatchObject({
			title: "Other session",
			status: undefined,
			liveness: "dead",
			liveSource: "none",
			parentSessionPath: "backend:active-session",
		});
		expect(picker.currentSessionPath).toBe("backend:active-session");
		expect(picker.pinnedIds).toBeInstanceOf(Set);
		expect(picker.onDelete).toBeDefined();
		expect(picker.onRename).toBeDefined();

		// All projects keeps the rows the folder scope hides, with the linked worktree branch.
		const all = await picker.loadAllSessions!();
		expect(all.sessions.map(session => session.id)).toContain("elsewhere");
		expect(all.sessions.find(session => session.id === "elsewhere")?.branch).toBe("feature/worktree");
	});

	it("marks idle hosted wrappers live without a busy spinner and exposes mesh peers in the live roster", async () => {
		const { ctx, getPicker } = createResumeContext();
		attachBackend(
			ctx,
			[
				{
					id: "idle-host",
					cwd: "/tmp/source-project",
					name: "Idle host",
					modified: "2024-01-04T00:00:00.000Z",
				},
			],
			{
				sessionId: "idle-host",
				liveSessions: [{ id: "idle-host", activity: "idle", clientCount: 1, owner: "host" }],
				liveAgents: [
					{
						id: "peer",
						address: "ws-b/peer",
						role: "main",
						status: "running",
						local: false,
						workspaceId: "ws-b",
						workspaceAlias: "device-b",
					},
				],
			},
		);
		const controller = new SelectorController(ctx);
		await controller.showSessionSelector();
		const picker = getPicker();
		if (!picker) throw new Error("Expected the session picker");
		expect(picker.sessions.find(session => session.id === "idle-host")).toMatchObject({
			liveness: "live",
			activity: "idle",
			liveSource: "host",
			liveClientCount: 1,
		});
		const roster = await picker.loadLiveRoster!();
		expect(roster.agents).toEqual([
			expect.objectContaining({ id: "peer", workspaceAlias: "device-b", local: false, status: "running" }),
		]);
	});

	it("hides empty backend stubs in the connected picker but keeps titled and first-prompt 0-turn rows", async () => {
		const previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
		const temp = TempDir.createSync("@pi-resume-empty-picker-");
		setAgentDir(temp.join("agent"));
		try {
			vi.spyOn(SessionManager, "listAllForPicker").mockResolvedValue({
				sessions: [],
				complete: Promise.resolve([]),
			});
			const { ctx, getPicker } = createResumeContext();
			attachBackend(ctx, [
				{
					id: "empty-stub",
					cwd: "/tmp/source-project",
					created: "2026-01-01T00:00:00.000Z",
					modified: "2026-01-05T00:00:00.000Z",
					empty: true,
					messageCount: 0,
					firstMessage: "(no messages)",
				},
				{
					id: "titled-zero-turn",
					cwd: "/tmp/source-project",
					created: "2026-01-01T00:00:00.000Z",
					modified: "2026-01-04T00:00:00.000Z",
					name: "Titled 0-turn",
					messageCount: 0,
					firstMessage: "(no messages)",
				},
				{
					id: "prompt-zero-turn",
					cwd: "/tmp/source-project",
					created: "2026-01-01T00:00:00.000Z",
					modified: "2026-01-03T00:00:00.000Z",
					messageCount: 1,
					firstMessage: "first prompt only",
				},
			]);
			const controller = new SelectorController(ctx);
			await controller.showSessionSelector();
			const picker = getPicker();
			if (!picker) throw new Error("Expected the session picker");

			expect(picker.sessions.map(session => session.id)).toEqual(["titled-zero-turn", "prompt-zero-turn"]);
		} finally {
			if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
			else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
			__resetDirsFromEnvForTests();
			temp.removeSync();
		}
	});

	it("renames a backend session through the gateway, never through the replica file", async () => {
		const { ctx, getPicker } = createResumeContext();
		const backend = attachBackend(ctx, [
			{ id: "active-session", cwd: "/tmp/source-project", name: "Active" },
			{ id: "other-session", cwd: "/tmp/source-project", name: "Other" },
		]);
		const controller = new SelectorController(ctx);
		await controller.showSessionSelector();
		const picker = getPicker();
		if (!picker) throw new Error("Expected the session picker");
		const other = picker.sessions.find(session => session.id === "other-session");
		if (!other) throw new Error("Expected the other backend session");

		await expect(picker.onRename!(other, "Renamed on backend")).resolves.toBe("Renamed on backend");

		expect(backend.renameSession).toHaveBeenCalledTimes(1);
		expect(backend.renameSession).toHaveBeenCalledWith("other-session", "Renamed on backend");
		// The backend owns the title; the attached replica's file stays untouched.
		expect(ctx.sessionManager.setSessionName).not.toHaveBeenCalled();
	});

	it("refuses a backend rename the owner rejects and keeps the replica title", async () => {
		const { ctx, getPicker } = createResumeContext();
		const backend = attachBackend(ctx, [{ id: "active-session", cwd: "/tmp/source-project", name: "Active" }]);
		backend.renameSession.mockRejectedValueOnce(new Error("Session not found"));
		const controller = new SelectorController(ctx);
		await controller.showSessionSelector();
		const picker = getPicker();
		if (!picker) throw new Error("Expected the session picker");
		const active = picker.sessions.find(session => session.id === "active-session");
		if (!active) throw new Error("Expected the active backend session");

		await expect(picker.onRename!(active, "Nope")).rejects.toThrow("Failed to rename session: Session not found");
		expect(ctx.sessionManager.setSessionName).not.toHaveBeenCalled();
		// A failed rename leaves the picker row and the backend title as they were.
		expect(active.title).toBe("Active");
	});

	it("closes the selector and restores editor focus when switching rejects after preflight", async () => {
		const session: SessionInfo = {
			path: "/tmp/rejected-resume.jsonl",
			id: "rejected-resume",
			cwd: "/tmp",
			title: "Rejected resume",
			created: new Date("2026-01-01T00:00:00Z"),
			modified: new Date("2026-01-02T00:00:00Z"),
			messageCount: 1,
			size: 1,
			firstMessage: "first",
			allMessagesText: "first",
		};
		const listed = [session];
		vi.spyOn(SessionManager, "listForPicker").mockResolvedValue({
			sessions: listed,
			complete: Promise.resolve(listed),
		});
		const { ctx, switchSession, close, focus, getPicker } = createResumeContext();
		const switchError = new Error("switch failed");
		switchSession.mockRejectedValue(switchError);
		const controller = new SelectorController(ctx);
		await controller.showSessionSelector();
		const picker = getPicker();
		if (!picker) throw new Error("Expected the session picker");

		const closed = nextCall(close);
		picker.onSelect(session);
		await closed;

		expect(ctx.showError).toHaveBeenCalledWith("switch failed");
		expect(ctx.settings.flush).toHaveBeenCalledTimes(1);
		expect(switchSession).toHaveBeenCalledWith(
			session.path,
			expect.objectContaining({ onCwdChange: expect.any(Function) }),
		);
		expect(close).toHaveBeenCalledTimes(1);
		// The keys go back to the editor area (the composer, or a prompt shown in its place).
		expect(focus).toHaveBeenLastCalledWith(null);
	});
});
