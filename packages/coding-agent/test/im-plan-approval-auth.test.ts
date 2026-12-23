/**
 * Remote plan approval replies must belong to the exact conversation that
 * received the plan proposal (instance + chat + thread + sender).
 *
 * A "1"-"4" reply from another sender or sibling thread is ignored as an
 * approval and must leave the originating pending entry intact. Expired,
 * cancelled and binding-changed approvals stop intercepting replies.
 */
import { describe, expect, test } from "bun:test";
import { PendingPlanApprovals, parsePlanApprovalReply, type PlanApprovalScope } from "../src/channels/plan-approval";
import type { AgentSession } from "../src/session/agent-session";

function fakeSession(enabled = true): AgentSession {
	return {
		getPlanModeState: () => ({ enabled, planFilePath: "local://plan.md" }),
	} as unknown as AgentSession;
}

function scope(overrides: Partial<PlanApprovalScope> = {}): PlanApprovalScope {
	return {
		instanceId: "tg-main",
		peer: "chat-1",
		threadId: "thread-a",
		userId: "user-1",
		...overrides,
	};
}

function register(
	approvals: PendingPlanApprovals,
	at: number,
	overrides: Partial<PlanApprovalScope> = {},
): AgentSession {
	const session = fakeSession();
	approvals.register(scope(overrides), {
		planFilePath: "local://plan-a.md",
		expiresAt: at + 30 * 60_000,
		session,
	});
	return session;
}

describe("remote plan approval binding", () => {
	test("parses the four approval replies", () => {
		expect(parsePlanApprovalReply(" 1 ")).toBe("preserve");
		expect(parsePlanApprovalReply("2")).toBe("compact");
		expect(parsePlanApprovalReply("3")).toBe("fresh");
		expect(parsePlanApprovalReply("4")).toBe("cancel");
		expect(parsePlanApprovalReply("1 please")).toBeNull();
		expect(parsePlanApprovalReply("hello")).toBeNull();
	});

	test("a reply from another sender or thread is ignored and keeps the pending entry", () => {
		const now = 1_000;
		const approvals = new PendingPlanApprovals(() => now);
		const session = register(approvals, now);

		expect(approvals.take(scope({ userId: "user-2" }), "1")).toBeUndefined();
		expect(approvals.take(scope({ threadId: "thread-b" }), "1")).toBeUndefined();
		expect(approvals.take(scope({ peer: "chat-2" }), "1")).toBeUndefined();
		expect(approvals.take(scope({ instanceId: "tg-other" }), "1")).toBeUndefined();
		expect(approvals.size).toBe(1);

		const matched = approvals.take(scope(), "1");
		expect(matched?.mode).toBe("preserve");
		expect(matched?.planFilePath).toBe("local://plan-a.md");
		expect(matched?.session).toBe(session);
		expect(approvals.size).toBe(0);
		expect(approvals.take(scope(), "1")).toBeUndefined();
	});

	test("non-command text does not consume a pending approval", () => {
		const approvals = new PendingPlanApprovals(() => 1_000);
		register(approvals, 1_000);
		expect(approvals.take(scope(), "let me think")).toBeUndefined();
		expect(approvals.size).toBe(1);
		expect(approvals.take(scope(), "2")?.mode).toBe("compact");
	});

	test("cancel consumes the approval and clears the scope", () => {
		const approvals = new PendingPlanApprovals(() => 1_000);
		register(approvals, 1_000);
		expect(approvals.take(scope(), "4")?.mode).toBe("cancel");
		expect(approvals.size).toBe(0);
		expect(approvals.take(scope(), "1")).toBeUndefined();
	});

	test("TTL expiry drops the pending approval instead of intercepting a late reply", () => {
		let now = 1_000;
		const approvals = new PendingPlanApprovals(() => now);
		register(approvals, now);
		now += 30 * 60_000 + 1;
		expect(approvals.take(scope(), "1")).toBeUndefined();
		expect(approvals.size).toBe(0);
	});

	test("binding change and explicit cancel clear only the matching scope", () => {
		const approvals = new PendingPlanApprovals(() => 1_000);
		register(approvals, 1_000, { userId: "user-1" });
		register(approvals, 1_000, { userId: "user-2" });
		expect(approvals.clearScope(scope({ userId: "user-1" }))).toBe(true);
		expect(approvals.size).toBe(1);
		expect(approvals.take(scope({ userId: "user-1" }), "1")).toBeUndefined();
		expect(approvals.take(scope({ userId: "user-2" }), "3")?.mode).toBe("fresh");
	});

	test("a disabled plan mode invalidates the pending approval and consumes it", () => {
		const approvals = new PendingPlanApprovals(() => 1_000);
		register(approvals, 1_000);
		const matched = approvals.take(scope(), "1", {
			isValid: entry => entry.session.getPlanModeState()?.enabled === true,
		});
		// Fake sessions expose enabled=true by default; a disabled one is dropped.
		expect(matched?.mode).toBe("preserve");
		const approvals2 = new PendingPlanApprovals(() => 1_000);
		approvals2.register(scope(), {
			planFilePath: "local://plan.md",
			expiresAt: 1_000 + 60_000,
			session: fakeSession(false),
		});
		expect(
			approvals2.take(scope(), "1", {
				isValid: entry => entry.session.getPlanModeState()?.enabled === true,
			}),
		).toBeUndefined();
		expect(approvals2.size).toBe(0);
	});
});
