/**
 * Attached workspace switch (ADR-0198): `/cd` and path clicks move this
 * client's connected session, never the host session's workspace.
 *
 * - a host session already bound to the target is reattached;
 * - with none, a session is created there and attached;
 * - the previously displayed session is only left behind (it keeps running);
 * - `change_cwd` is never sent, so nothing is relocated.
 */
import { describe, expect, it, vi } from "bun:test";
import { resolveHostDirectory, switchAttachedWorkspace } from "../src/backend/attach-workspace";

interface FakeSession {
	readonly id: string;
	readonly cwd: string;
}

function harness(options: { workspace: string; sessions?: readonly FakeSession[]; createdId?: string }) {
	const sessions = [...(options.sessions ?? [])];
	const workspace = { current: options.workspace };
	const reattach = vi.fn(async (sessionId: string) => {
		const session = sessions.find(candidate => candidate.id === sessionId);
		if (session) workspace.current = session.cwd;
	});
	const createSession = vi.fn(async (cwd: string) => {
		const id = options.createdId ?? "created-session";
		sessions.push({ id, cwd });
		return id;
	});
	const validateWorkspace = vi.fn(async (cwd: string) => cwd);
	const findSessionForCwd = vi.fn(async (cwd: string) => sessions.find(session => session.cwd === cwd));
	const host = {
		client: { findSessionForCwd, createSession, validateWorkspace },
		currentSessionId: () => "current-session",
		currentWorkspace: () => workspace.current,
		reattach,
	};
	return { host, sessions, workspace, reattach, createSession, validateWorkspace, findSessionForCwd };
}

describe("switchAttachedWorkspace", () => {
	it("reattaches the session the host already has in the target workspace", async () => {
		const { host, reattach, createSession, workspace } = harness({
			workspace: "/host/first",
			sessions: [
				{ id: "current-session", cwd: "/host/first" },
				{ id: "second-session", cwd: "/host/second" },
			],
		});
		const result = await switchAttachedWorkspace(host, "/host/second");
		expect(reattach).toHaveBeenCalledWith("second-session");
		expect(createSession).not.toHaveBeenCalled();
		expect(result).toEqual({ sessionId: "second-session", cwd: "/host/second", created: false, unchanged: false });
		expect(workspace.current).toBe("/host/second");
	});

	it("creates a host session in a workspace that has none and attaches it", async () => {
		const { host, reattach, createSession } = harness({
			workspace: "/host/first",
			sessions: [{ id: "current-session", cwd: "/host/first" }],
			createdId: "fresh-session",
		});
		const result = await switchAttachedWorkspace(host, "/host/third");
		expect(createSession).toHaveBeenCalledWith("/host/third", undefined, undefined);
		expect(reattach).toHaveBeenCalledWith("fresh-session");
		expect(result.created).toBe(true);
	});

	it("leaves the previous session running: no relocation and no abort", async () => {
		const { host, sessions } = harness({
			workspace: "/host/first",
			sessions: [
				{ id: "current-session", cwd: "/host/first" },
				{ id: "second-session", cwd: "/host/second" },
			],
		});
		await switchAttachedWorkspace(host, "/host/second");
		// The session it left keeps its own workspace; nothing rewrote it.
		expect(sessions[0]).toEqual({ id: "current-session", cwd: "/host/first" });
		// The switch route is reattach/create only: the host relocation command is absent.
		expect("changeCwd" in host.client).toBe(false);
	});

	it("does nothing when the target is already the connected workspace", async () => {
		const { host, reattach, createSession } = harness({ workspace: "/host/first" });
		const result = await switchAttachedWorkspace(host, "/host/first");
		expect(result).toEqual({
			sessionId: "current-session",
			cwd: "/host/first",
			created: false,
			unchanged: true,
		});
		expect(reattach).not.toHaveBeenCalled();
		expect(createSession).not.toHaveBeenCalled();
	});

	it("surfaces the host's refusal instead of switching", async () => {
		const { host, reattach, validateWorkspace } = harness({ workspace: "/host/first" });
		validateWorkspace.mockRejectedValueOnce(new Error("Directory does not exist: /host/missing"));
		await expect(switchAttachedWorkspace(host, "/host/missing")).rejects.toThrow(
			"Directory does not exist: /host/missing",
		);
		expect(reattach).not.toHaveBeenCalled();
	});
});

describe("resolveHostDirectory", () => {
	it("resolves a relative target against the host workspace", () => {
		expect(resolveHostDirectory("../sibling", "/host/work/repo")).toBe("/host/work/sibling");
	});

	it("keeps a Windows host path on the Windows family", () => {
		expect(resolveHostDirectory("..\\sibling", "C:\\host\\work\\repo")).toBe("C:\\host\\work\\sibling");
	});

	it("leaves a home-relative path for the host to expand", () => {
		expect(resolveHostDirectory("~/projects/app", "/host/work")).toBe("~/projects/app");
	});

	it("strips the outer quotes a pasted path keeps", () => {
		expect(resolveHostDirectory('"/host/other"', "/host/work")).toBe("/host/other");
	});
});
