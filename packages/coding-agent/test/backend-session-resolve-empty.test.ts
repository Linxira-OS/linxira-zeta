/**
 * Connected-mode session auto-selection must skip header-only empty stubs while
 * keeping titled or first-prompt 0-turn sessions, and an empty-only workspace
 * (or explicit `--attach-session` id) keeps its intentional behavior.
 */
import { describe, expect, it } from "bun:test";
import {
	BackendClient,
	type BackendSessionInfo,
	isEmptyBackendSession,
	pickMostRecentSessionForCwd,
} from "../src/backend/client";

const CWD = "/repo";

function info(id: string, modified: string, overrides: Partial<BackendSessionInfo> = {}): BackendSessionInfo {
	return { id, cwd: CWD, modified, ...overrides };
}

describe("backend empty-session filtering", () => {
	it("skips an empty stub and keeps a titled 0-turn or first-prompt 0-turn session", () => {
		expect(isEmptyBackendSession(info("stub", "2026-01-01", { empty: true }))).toBe(true);
		expect(isEmptyBackendSession(info("titled", "2026-01-01", { empty: false }))).toBe(false);
		expect(
			isEmptyBackendSession(
				info("fallback-titled", "2026-01-01", { messageCount: 0, name: "Titled", firstMessage: "(no messages)" }),
			),
		).toBe(false);
		expect(
			isEmptyBackendSession(info("fallback-prompt", "2026-01-01", { messageCount: 0, firstMessage: "hello" })),
		).toBe(false);
		expect(
			isEmptyBackendSession(info("fallback-stub", "2026-01-01", { messageCount: 0, firstMessage: "(no messages)" })),
		).toBe(true);
	});

	it("pickMostRecentSessionForCwd skips newer empty stubs and selects the older real session", () => {
		const sessions = [
			info("stub-newest", "2026-01-04T00:00:00Z", { empty: true }),
			info("real-older", "2026-01-02T00:00:00Z", { name: "Real", messageCount: 2, firstMessage: "hi" }),
			info("titled-zero-turn", "2026-01-03T00:00:00Z", {
				name: "Titled",
				messageCount: 0,
				firstMessage: "(no messages)",
			}),
			statsPromptZeroTurn(),
		];
		expect(pickMostRecentSessionForCwd(sessions, CWD)?.id).toBe("titled-zero-turn");
		expect(
			pickMostRecentSessionForCwd([info("stub-newest", "2026-01-04T00:00:00Z", { empty: true }), sessions[1]!], CWD)
				?.id,
		).toBe("real-older");
		expect(pickMostRecentSessionForCwd([sessions[0]!], CWD)).toBeUndefined();
	});

	it("BackendClient.resolveSession skips a newer empty stub, falls through on empty-only, and honors explicit ids", async () => {
		const calls: Array<{ url: string; method: string; body?: string }> = [];
		let listed: BackendSessionInfo[] = [
			info("stub-newest", "2026-01-04T00:00:00Z", { empty: true }),
			info("real-older", "2026-01-02T00:00:00Z", { name: "Real", messageCount: 2 }),
		];
		const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			calls.push({ url, method: init?.method ?? "GET", ...(init?.body ? { body: String(init.body) } : {}) });
			if (url.endsWith("/api/sessions")) return Response.json({ sessions: listed, runningSessionIds: [] });
			if (url.endsWith("/api/agent/new")) return Response.json({ success: true, sessionId: "created-id" });
			return Response.json({ error: "not found" }, { status: 404 });
		}) as unknown as typeof fetch;
		const client = new BackendClient("http://127.0.0.1:43155", fetchImpl);

		const existing = await client.resolveSession({ cwd: CWD });
		expect(existing).toEqual({ sessionId: "real-older", created: false });
		expect(calls.some(call => call.url.endsWith("/api/agent/new"))).toBe(false);

		calls.length = 0;
		listed = [info("stub-newest", "2026-01-04T00:00:00Z", { empty: true })];
		const created = await client.resolveSession({ cwd: CWD });
		expect(created).toEqual({ sessionId: "created-id", created: true });
		expect(calls.find(call => call.url.endsWith("/api/agent/new"))).toMatchObject({
			method: "POST",
			body: JSON.stringify({ cwd: CWD, type: "ensure_session" }),
		});

		calls.length = 0;
		const explicit = await client.resolveSession({ cwd: CWD, sessionId: "stub-newest" });
		expect(explicit).toEqual({ sessionId: "stub-newest", created: false });
		expect(calls.some(call => call.url.endsWith("/api/agent/new"))).toBe(false);
	});
});

function statsPromptZeroTurn(): BackendSessionInfo {
	return info("prompt-zero-turn", "2026-01-01T00:00:00Z", {
		messageCount: 1,
		firstMessage: "first prompt",
	});
}
