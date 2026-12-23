import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import type { AgentSession } from "../src/session/agent-session";
import { BackendHttpError } from "../src/backend/client";
import { demoteSessionToLocal, type DemoteAttachTarget } from "../src/backend/demote";
import { isTerminalAttachConflict } from "../src/backend/attach-link";

interface DemoteHarnessOptions {
	isLocal?: boolean;
	prepareError?: unknown;
	commitError?: unknown;
	claimResult?: boolean;
	handleResumeResult?: boolean | void;
}

function harness(options: DemoteHarnessOptions = {}) {
	const temp = TempDir.createSync("@pi-demote-");
	const file = temp.join("session.jsonl");
	fs.writeFileSync(
		file,
		`${JSON.stringify({
			type: "session",
			version: 4,
			id: "seg-1",
			segmentId: "seg-1",
			conversationId: "conv-1",
			createdAt: new Date().toISOString(),
			timestamp: new Date().toISOString(),
			cwd: temp.path(),
		})}\n`,
		"utf8",
	);
	const events: string[] = [];
	let currentFile: string | undefined = path.join(temp.path(), "replica.jsonl");
	let detachCalls = 0;
	const nonce = "nonce-demote-1234";
	const attach: DemoteAttachTarget = {
		sessionId: "conv-1",
		isLocal: options.isLocal !== false,
		canonicalSessionPath: file,
		client: {
			prepareLocalHandoff: async (_sid, input) => {
				events.push(`prepare:${input.nonce}`);
				if (options.prepareError) throw options.prepareError;
				return {
					ok: true,
					nonce: input.nonce,
					sessionId: "conv-1",
					sessionFile: file,
					cwd: temp.path(),
					segmentId: "seg-1",
					conversationId: "conv-1",
					size: 1,
					mtimeMs: 1,
					idle: true,
				};
			},
			commitLocalHandoff: async (sid, commitNonce) => {
				events.push(`commit:${sid}:${commitNonce}`);
				if (options.commitError) throw options.commitError;
				return {
					ok: true,
					nonce: commitNonce,
					terminated: true,
					sessionId: "conv-1",
					sessionFile: file,
					cwd: temp.path(),
					segmentId: "seg-1",
					conversationId: "conv-1",
				};
			},
			cancelLocalHandoff: async () => {
				events.push("cancel");
				return { ok: true, cancelled: true };
			},
			getSession: async () => ({ sessionId: "conv-1", filePath: file }),
		},
		detach: async () => {
			detachCalls += 1;
			events.push("detach");
		},
	};
	const sessionManager = {
		getSessionFile: () => currentFile,
		getCwd: () => temp.path(),
		claimOwnership: (claimOptions?: { failClosed?: boolean }) => {
			events.push(`claim:${claimOptions?.failClosed === true}`);
			return options.claimResult !== false;
		},
	};
	const session = {
		sessionManager,
		switchSession: async (target: string) => {
			events.push(`switch:${target}`);
			if (options.handleResumeResult === false) return false;
			currentFile = target;
			return true;
		},
	} as unknown as AgentSession;
	return { temp, file, attach, session, events, nonce, detachCalls: () => detachCalls };
}

describe("backend -> standalone demote", () => {
	it("refuses remote backends without touching the session", async () => {
		const h = harness({ isLocal: false });
		const result = await demoteSessionToLocal({ attach: h.attach, session: h.session, nonce: h.nonce });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.stage).toBe("preflight");
			expect(result.error).toContain("remote backend");
		}
		expect(h.events).toEqual([]);
	});

	it("surfaces a busy prepare (409) with reasons and stays attached", async () => {
		const h = harness({
			prepareError: new BackendHttpError(409, "Session is busy", {
				code: "session-busy",
				reasons: ["session is streaming", "session has queued input"],
			}),
		});
		const result = await demoteSessionToLocal({ attach: h.attach, session: h.session, nonce: h.nonce });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.stage).toBe("prepare");
			expect(result.reasons).toEqual(["session is streaming", "session has queued input"]);
			expect(result.error).toContain("session is streaming");
		}
		expect(h.detachCalls()).toBe(0);
	});

	it("commits, detaches, switches to the canonical file, then claims ownership fail-closed", async () => {
		const h = harness();
		const result = await demoteSessionToLocal({ attach: h.attach, session: h.session, nonce: h.nonce });
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.sessionFile).toBe(h.file);
			expect(result.sessionId).toBe("conv-1");
		}
		expect(h.events).toEqual([
			`prepare:${h.nonce}`,
			`commit:conv-1:${h.nonce}`,
			"detach",
			`switch:${h.file}`,
			"claim:true",
		]);
	});

	it("surfaces a claim lost after the handoff without pretending ownership", async () => {
		const h = harness({ claimResult: false });
		const result = await demoteSessionToLocal({ attach: h.attach, session: h.session, nonce: h.nonce });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.stage).toBe("claim");
			expect(result.detached).toBe(true);
			expect(result.error).toContain("could not be claimed");
			expect(result.error).toContain("will not write");
		}
		expect(h.events.at(-1)).toBe("claim:true");
	});

	it("reports a cancelled switch after detaching and skips the claim", async () => {
		const h = harness({ handleResumeResult: false });
		const result = await demoteSessionToLocal({ attach: h.attach, session: h.session, nonce: h.nonce });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.stage).toBe("switch");
			expect(result.detached).toBe(true);
		}
		expect(h.events.some(event => event.startsWith("claim:"))).toBe(false);
	});

	it("treats a 409 commit refusal as retryable but surfaces it; 409 is a terminal attach conflict", async () => {
		const h = harness({
			commitError: new BackendHttpError(409, "Session has 2 attached clients", {
				code: "session-multiple-clients",
				reasons: ["close the other clients"],
			}),
		});
		const result = await demoteSessionToLocal({ attach: h.attach, session: h.session, nonce: h.nonce });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.stage).toBe("commit");
			expect(result.detached).toBeUndefined();
			expect(result.error).toContain("attached clients");
		}
		expect(h.detachCalls()).toBe(0);
		expect(h.events).toContain("cancel");
		expect(isTerminalAttachConflict(new BackendHttpError(409, "conflict"))).toBe(true);
		expect(isTerminalAttachConflict(new BackendHttpError(500, "server error"))).toBe(false);
		expect(isTerminalAttachConflict(new Error("network"))).toBe(false);
	});
});
