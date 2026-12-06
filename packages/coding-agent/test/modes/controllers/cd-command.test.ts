import { afterEach, describe, expect, it, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { CommandController } from "@linxiraos/zeta/modes/controllers/command-controller";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import type { InteractiveModeContext } from "@linxiraos/zeta/modes/types";

function createCdContext(sourceDir: string) {
	const state = { cwd: sourceDir };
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
		session: { isStreaming: false, isCompacting: false, newSession, moveSession },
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
});
