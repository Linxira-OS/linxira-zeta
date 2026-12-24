import { afterEach, describe, expect, it, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { CommandController } from "@linxiraos/zeta/modes/controllers/command-controller";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import type { InteractiveModeContext } from "@linxiraos/zeta/modes/types";

function createCdContext(sourceDir: string) {
	const state = { cwd: sourceDir, streaming: false };
	const setCwdWithoutRelocation = vi.fn((cwd: string) => {
		state.cwd = cwd;
	});
	const applyCwdChange = vi.fn(async (cwd: string) => {
		state.cwd = cwd;
		return true;
	});
	const newSession = vi.fn(async () => true);
	const moveSession = vi.fn(async () => {});
	const ctx = {
		session: {
			get isStreaming() {
				return state.streaming;
			},
			isCompacting: false,
			newSession,
			moveSession,
		},
		sessionManager: {
			getCwd: () => state.cwd,
			getSessionName: () => "test",
			setCwdWithoutRelocation,
		},
		settings: { flush: vi.fn(async () => {}) },
		applyCwdChange,
		showSessionSelector: vi.fn(),
		showStatus: vi.fn(),
		showWarning: vi.fn(),
		showError: vi.fn(),
		clearTransientSessionUi: vi.fn(),
		resetTranscript: vi.fn(),
		resetObserverRegistry: vi.fn(),
		eventController: { resetTranscriptAnchors: vi.fn() },
		statusLine: { refresh: vi.fn(), resetActiveTime: vi.fn() },
		updateEditorBorderColor: vi.fn(),
		present: vi.fn(),
		reloadTodos: vi.fn(async () => {}),
		shell: { host: { replayHistory: vi.fn() } },
		focusedAgentId: undefined,
	} as unknown as InteractiveModeContext;
	return { ctx, state, setCwdWithoutRelocation, applyCwdChange, newSession, moveSession };
}

describe("CommandController /cd", () => {
	afterEach(() => vi.restoreAllMocks());

	/** An attached context: the host owns the session, its workspace and its sessions list. */
	function createAttachedContext(options: {
		workspace: string;
		sessions?: readonly { id: string; cwd: string }[];
		createdSessionId?: string;
		streaming?: boolean;
	}) {
		const sessions = options.sessions ?? [];
		const workspace = { current: options.workspace };
		const state = { streaming: options.streaming === true };
		const reattach = vi.fn(async (sessionId: string) => {
			const session = sessions.find(candidate => candidate.id === sessionId);
			if (session) workspace.current = session.cwd;
		});
		const createSession = vi.fn(async () => options.createdSessionId ?? "created-session");
		const changeCwd = vi.fn(async () => {});
		const validateWorkspace = vi.fn(async (cwd: string) => {
			if (cwd === "~") return os.homedir();
			return cwd;
		});
		const switchWorkspace = vi.fn(async (target: string) => {
			const cwd = await validateWorkspace(target);
			const existing = sessions.find(session => session.cwd === cwd);
			const sessionId = existing?.id ?? (await createSession());
			await reattach(sessionId);
			return { sessionId, cwd, created: existing === undefined, unchanged: false };
		});
		const attach = {
			sessionId: "current-session",
			isLocal: false,
			client: {
				findSessionForCwd: vi.fn(async (cwd: string) => sessions.find(session => session.cwd === cwd)),
				createSession,
				validateWorkspace,
			},
			switchWorkspace,
			reattach,
			changeCwd,
		};
		const ctx = {
			session: {
				get isStreaming() {
					return state.streaming;
				},
				newSession: vi.fn(async () => true),
				moveSession: vi.fn(async () => {}),
			},
			sessionManager: {
				getCwd: () => workspace.current,
				getSessionName: () => "attached",
				setCwdWithoutRelocation: vi.fn(),
			},
			settings: { flush: vi.fn(async () => {}) },
			applyCwdChange: vi.fn(async () => true),
			backendAttach: attach,
			showSessionSelector: vi.fn(),
			showStatus: vi.fn(),
			showWarning: vi.fn(),
			showError: vi.fn(),
			present: vi.fn(),
			reloadTodos: vi.fn(async () => {}),
		} as unknown as InteractiveModeContext;
		return { ctx, attach, reattach, createSession, changeCwd, validateWorkspace, state };
	}

	it("starts a fresh session at an empty target without moving the current transcript", async () => {
		const source = await fs.mkdtemp(path.join(os.tmpdir(), "omp-cd-source-"));
		const target = await fs.mkdtemp(path.join(os.tmpdir(), "omp-cd-target-"));
		try {
			const { ctx, state, setCwdWithoutRelocation, newSession, moveSession } = createCdContext(source);
			vi.spyOn(SessionManager, "listForPicker").mockResolvedValue({ sessions: [], complete: true } as never);
			await new CommandController(ctx).handleCdCommand(target);
			expect(state.cwd).toBe(target);
			expect(setCwdWithoutRelocation).toHaveBeenCalledWith(target);
			expect(newSession).toHaveBeenCalledTimes(1);
			expect(moveSession).not.toHaveBeenCalled();
			expect(ctx.showSessionSelector).not.toHaveBeenCalled();
		} finally {
			await fs.rm(source, { recursive: true, force: true });
			await fs.rm(target, { recursive: true, force: true });
		}
	});

	it("opens the scoped session selector when the target already has sessions", async () => {
		const source = await fs.mkdtemp(path.join(os.tmpdir(), "omp-cd-source-"));
		const target = await fs.mkdtemp(path.join(os.tmpdir(), "omp-cd-target-"));
		try {
			const { ctx, state, setCwdWithoutRelocation, newSession, moveSession } = createCdContext(source);
			vi.spyOn(SessionManager, "listForPicker").mockResolvedValue({
				sessions: [{ cwd: target }],
				complete: true,
			} as never);
			await new CommandController(ctx).handleCdCommand(target);
			expect(state.cwd).toBe(source);
			expect(ctx.showSessionSelector).toHaveBeenCalledWith(undefined, target);
			expect(setCwdWithoutRelocation).not.toHaveBeenCalled();
			expect(newSession).not.toHaveBeenCalled();
			expect(moveSession).not.toHaveBeenCalled();
		} finally {
			await fs.rm(source, { recursive: true, force: true });
			await fs.rm(target, { recursive: true, force: true });
		}
	});

	it("rejects a missing target without changing the active session", async () => {
		const source = await fs.mkdtemp(path.join(os.tmpdir(), "omp-cd-source-"));
		try {
			const { ctx, state, setCwdWithoutRelocation, newSession } = createCdContext(source);
			const missing = path.join(source, "missing");
			await new CommandController(ctx).handleCdCommand(missing);
			expect(state.cwd).toBe(source);
			expect(setCwdWithoutRelocation).not.toHaveBeenCalled();
			expect(newSession).not.toHaveBeenCalled();
			expect(ctx.showError).toHaveBeenCalledWith(expect.stringContaining("does not exist"));
		} finally {
			await fs.rm(source, { recursive: true, force: true });
		}
	});

	it("refuses a standalone workspace change while the turn streams", async () => {
		const source = await fs.mkdtemp(path.join(os.tmpdir(), "omp-cd-source-"));
		const target = await fs.mkdtemp(path.join(os.tmpdir(), "omp-cd-target-"));
		try {
			const { ctx, state, setCwdWithoutRelocation, newSession, moveSession } = createCdContext(source);
			state.streaming = true;
			await new CommandController(ctx).handleCdCommand(target);
			expect(state.cwd).toBe(source);
			expect(setCwdWithoutRelocation).not.toHaveBeenCalled();
			expect(newSession).not.toHaveBeenCalled();
			expect(moveSession).not.toHaveBeenCalled();
			expect(ctx.showWarning).toHaveBeenCalledWith(expect.stringContaining("Wait for the current response"));
		} finally {
			await fs.rm(source, { recursive: true, force: true });
			await fs.rm(target, { recursive: true, force: true });
		}
	});

	it("reattaches the host session already bound to the target instead of moving one", async () => {
		const { ctx, attach, createSession, changeCwd } = createAttachedContext({
			workspace: "/host/first",
			sessions: [
				{ id: "current-session", cwd: "/host/first" },
				{ id: "other-session", cwd: "/host/second" },
			],
		});
		await new CommandController(ctx).handleCdCommand("/host/second");
		expect(attach.switchWorkspace).toHaveBeenCalledWith("/host/second");
		expect(createSession).not.toHaveBeenCalled();
		expect(changeCwd).not.toHaveBeenCalled();
		expect(ctx.sessionManager.setCwdWithoutRelocation).not.toHaveBeenCalled();
		expect(ctx.showStatus).toHaveBeenCalledWith(expect.stringContaining("/host/second"));
	});

	it("creates a host session when none is bound to the target", async () => {
		const { ctx, attach, createSession, changeCwd } = createAttachedContext({
			workspace: "/host/first",
			sessions: [{ id: "current-session", cwd: "/host/first" }],
			createdSessionId: "fresh-session",
		});
		await new CommandController(ctx).handleCdCommand("/host/third");
		expect(createSession).toHaveBeenCalledTimes(1);
		expect(attach.reattach).toHaveBeenCalledWith("fresh-session");
		expect(changeCwd).not.toHaveBeenCalled();
		expect(ctx.showStatus).toHaveBeenCalledWith(expect.stringContaining("/host/third"));
	});

	it("switches workspace while the current turn streams, and never sends change_cwd", async () => {
		const { ctx, attach, changeCwd } = createAttachedContext({ workspace: "/host/first", streaming: true });
		await new CommandController(ctx).handleCdCommand("/host/second");
		expect(attach.switchWorkspace).toHaveBeenCalledWith("/host/second");
		expect(changeCwd).not.toHaveBeenCalled();
		expect(ctx.showWarning).not.toHaveBeenCalled();
	});

	it("reports a host refusal visibly and leaves the connection alone", async () => {
		const { ctx, attach } = createAttachedContext({ workspace: "/host/first" });
		attach.switchWorkspace.mockRejectedValueOnce(new Error("Directory does not exist: /host/missing"));
		await new CommandController(ctx).handleCdCommand("/host/missing");
		expect(ctx.showError).toHaveBeenCalledWith(expect.stringContaining("Directory does not exist: /host/missing"));
		expect(attach.reattach).not.toHaveBeenCalled();
		expect(ctx.showStatus).not.toHaveBeenCalled();
	});
});
