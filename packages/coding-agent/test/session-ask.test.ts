/**
 * Closed/past-session ask contract:
 * - repo-scoped resolution (latest, oldest, past index, explicit cross-repo id,
 *   caller exclusion, subdirectory matching);
 * - a serve activation that asks one turn and shuts a temporary wrapper down;
 * - live wrappers are never destroyed;
 * - busy, missing, foreign-owned, and timed-out asks fail with typed statuses
 *   and no answer.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, setAgentDir, TempDir } from "@linxiraos/pi-utils";
import { WebConfig } from "@linxiraos/zeta/config/web-config";
import { AgentStorage } from "@linxiraos/zeta/session/agent-storage";
import { closeSessionIndex } from "@linxiraos/zeta/session/session-index";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { SessionOwnedElsewhereError } from "../src/server/web-gateway/agents";
import {
	askSessionTarget,
	composeAskPrompt,
	handleSessionAsk,
	resolveAskTarget,
	SessionAskTimeoutError,
	type SessionAskDeps,
	type SessionAskTarget,
} from "../src/server/web-gateway/session-ask";
import { invalidateSessionListCache } from "../src/server/web-gateway/sessions";
import { __resetSessionDeletionTombstonesForTests } from "../src/server/web-gateway/session-tombstones";
import { userMsg } from "./utilities";

let tempDir: TempDir;
let previousAgentDir: string | undefined;
let alphaDir: string;
let alphaSubdir: string;
let betaDir: string;

function writeSessionFixture(
	file: string,
	options: { id: string; cwd: string; title: string; modifiedMs: number },
): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const timestamp = new Date(options.modifiedMs).toISOString();
	const header = {
		type: "session" as const,
		version: 4,
		id: options.id,
		segmentId: options.id,
		createdAt: timestamp,
		timestamp,
		cwd: options.cwd,
		title: options.title,
	};
	const lines = [
		JSON.stringify(header),
		JSON.stringify({
			type: "message",
			id: `${options.id}-u1`,
			parentId: null,
			timestamp,
			message: userMsg("fixture"),
		}),
	];
	fs.writeFileSync(file, `${lines.join("\n")}\n`, "utf8");
	fs.utimesSync(file, new Date(options.modifiedMs), new Date(options.modifiedMs));
}

function sessionFile(cwd: string, id: string): string {
	return path.join(SessionManager.getDefaultSessionDir(cwd), `2026-12-20T00-00-00-000Z_${id}.jsonl`);
}

const alphaA = "sess-alpha-a";
const alphaB = "sess-alpha-b";
const betaC = "sess-beta-c";

beforeEach(() => {
	tempDir = TempDir.createSync("@pi-session-ask-");
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	setAgentDir(tempDir.join("agent"));
	alphaDir = tempDir.join("alpha");
	alphaSubdir = path.join(alphaDir, "src");
	betaDir = tempDir.join("beta");
	fs.mkdirSync(alphaSubdir, { recursive: true });
	fs.mkdirSync(betaDir, { recursive: true });
	writeSessionFixture(sessionFile(alphaDir, alphaA), {
		id: alphaA,
		cwd: alphaDir,
		title: "Alpha older",
		modifiedMs: Date.now() - 30 * 60_000,
	});
	writeSessionFixture(sessionFile(alphaDir, alphaB), {
		id: alphaB,
		cwd: alphaDir,
		title: "Alpha newest",
		modifiedMs: Date.now() - 10 * 60_000,
	});
	writeSessionFixture(sessionFile(betaDir, betaC), {
		id: betaC,
		cwd: betaDir,
		title: "Beta newest",
		modifiedMs: Date.now() - 1 * 60_000,
	});
	invalidateSessionListCache();
	__resetSessionDeletionTombstonesForTests();
	WebConfig.resetShared();
});

afterEach(() => {
	invalidateSessionListCache();
	__resetSessionDeletionTombstonesForTests();
	WebConfig.resetShared();
	closeSessionIndex();
	AgentStorage.close();
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	__resetDirsFromEnvForTests();
	tempDir.removeSync();
});

describe("resolveAskTarget", () => {
	it("selects latest, oldest, past index, and a subdirectory of the same repository", async () => {
		expect((await resolveAskTarget({ cwd: alphaDir }))?.sessionId).toBe(alphaB);
		expect((await resolveAskTarget({ cwd: alphaDir, which: 0 }))?.sessionId).toBe(alphaB);
		expect((await resolveAskTarget({ cwd: alphaDir, which: 1 }))?.sessionId).toBe(alphaA);
		expect((await resolveAskTarget({ cwd: alphaDir, which: "oldest" }))?.sessionId).toBe(alphaA);
		expect((await resolveAskTarget({ cwd: alphaDir, which: 5 }))?.sessionId).toBeUndefined();
		expect((await resolveAskTarget({ cwd: alphaSubdir }))?.sessionId).toBe(alphaB);
	});

	it("scopes a repository selection and excludes the asking session", async () => {
		expect((await resolveAskTarget({ cwd: betaDir }))?.sessionId).toBe(betaC);
		expect((await resolveAskTarget({ cwd: alphaDir }, alphaB))?.sessionId).toBe(alphaA);
		expect(await resolveAskTarget({ cwd: alphaDir, which: 1 }, alphaA)).toBeNull();
	});

	it("resolves an explicit cross-repository session id and rejects an unknown one", async () => {
		const explicit = await resolveAskTarget({ sessionId: betaC });
		expect(explicit).toMatchObject({ sessionId: betaC, cwd: betaDir, title: "Beta newest" });
		expect(await resolveAskTarget({ sessionId: "missing-session" })).toBeNull();
		expect(await resolveAskTarget({ sessionId: betaC }, betaC)).toBeNull();
	});

	it("builds a provenance envelope without hiding the message", () => {
		const target: SessionAskTarget = {
			sessionId: "target-1",
			sessionFile: "/tmp/target.jsonl",
			cwd: "/work/target",
			title: "Target",
			modified: new Date().toISOString(),
		};
		const text = composeAskPrompt(
			{
				message: "What changed in auth?",
				requester: { sessionId: "asker-1", cwd: "/work/asker", agentId: "Main" },
			},
			target,
		);
		expect(text).toContain("[Cross-session ask]");
		expect(text).toContain("From: Main (session asker-1)");
		expect(text).toContain("Requester workspace: /work/asker");
		expect(text).toContain("To: Target (session target-1)");
		expect(text).toContain("What changed in auth?");
	});
});

interface FakeWrapper {
	send(command: { type: string }): Promise<unknown>;
	isRunning(): boolean;
	aborts: number;
}

function fakeWrapper(busy = false): FakeWrapper {
	const wrapper: FakeWrapper = {
		aborts: 0,
		isRunning: () => busy,
		async send(command) {
			if (command.type === "abort") wrapper.aborts += 1;
			return {};
		},
	};
	return wrapper;
}

function target(): SessionAskTarget {
	return {
		sessionId: alphaB,
		sessionFile: sessionFile(alphaDir, alphaB),
		cwd: alphaDir,
		title: "Alpha newest",
		modified: new Date().toISOString(),
	};
}

function askRequest(body: Record<string, unknown>): Request {
	return new Request("http://127.0.0.1/api/sessions/ask", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}

const baseDeps = (wrapper: FakeWrapper, activated: boolean): SessionAskDeps => ({
	resolveTarget: async () => target(),
	startSession: async resolved => ({ target: resolved, wrapper: wrapper as never, activated }),
	isBusy: resolved => resolved.isRunning(),
	prompt: async () => "The auth flow now uses refresh tokens.",
	dispose: async () => undefined,
});

describe("handleSessionAsk", () => {
	it("asks a closed session, returns its answer, and destroys only the temporary activation", async () => {
		let disposed = 0;
		let promptText = "";
		const wrapper = fakeWrapper();
		const response = await handleSessionAsk(
			askRequest({
				cwd: alphaDir,
				message: "What changed in auth?",
				requester: { sessionId: "asker-1", cwd: betaDir, agentId: "Main" },
			}),
			{
				...baseDeps(wrapper, true),
				prompt: async (_wrapper, text) => {
					promptText = text;
					return "The auth flow now uses refresh tokens.";
				},
				dispose: async () => {
					disposed += 1;
				},
			},
		);
		expect(response.status).toBe(200);
		const body = (await response.json()) as Record<string, unknown>;
		expect(body).toMatchObject({
			success: true,
			sessionId: alphaB,
			cwd: alphaDir,
			activated: true,
			answer: "The auth flow now uses refresh tokens.",
		});
		expect(promptText).toContain("[Cross-session ask]");
		expect(promptText).toContain("What changed in auth?");
		expect(disposed).toBe(1);
	});

	it("leaves an already-live wrapper running", async () => {
		let disposed = 0;
		const response = await handleSessionAsk(askRequest({ cwd: alphaDir, message: "hello" }), {
			...baseDeps(fakeWrapper(), false),
			dispose: async () => {
				disposed += 1;
			},
		});
		expect(response.status).toBe(200);
		expect(((await response.json()) as Record<string, unknown>).activated).toBe(false);
		expect(disposed).toBe(0);
	});

	it("asks a live session in another repository without destroying it", async () => {
		let disposed = 0;
		const other: SessionAskTarget = {
			sessionId: betaC,
			sessionFile: sessionFile(betaDir, betaC),
			cwd: betaDir,
			title: "Beta newest",
			modified: new Date().toISOString(),
		};
		const response = await handleSessionAsk(askRequest({ sessionId: betaC, message: "hello" }), {
			resolveTarget: async () => other,
			startSession: async resolved => ({ target: resolved, wrapper: fakeWrapper() as never, activated: false }),
			isBusy: () => false,
			prompt: async () => "cross-repo answer",
			dispose: async () => {
				disposed += 1;
			},
		});
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			success: true,
			sessionId: betaC,
			cwd: betaDir,
			activated: false,
			answer: "cross-repo answer",
		});
		expect(disposed).toBe(0);
	});

	it("refuses a busy target without injecting the ask", async () => {
		let prompted = false;
		const response = await handleSessionAsk(askRequest({ cwd: alphaDir, message: "hello" }), {
			...baseDeps(fakeWrapper(true), false),
			prompt: async () => {
				prompted = true;
				return "should not run";
			},
		});
		expect(response.status).toBe(409);
		expect(((await response.json()) as Record<string, unknown>).code).toBe("session-busy");
		expect(prompted).toBe(false);
	});

	it("times out with no answer and shuts a temporary activation down", async () => {
		let disposed = 0;
		const wrapper = fakeWrapper();
		const response = await handleSessionAsk(askRequest({ cwd: alphaDir, message: "hello" }), {
			...baseDeps(wrapper, true),
			prompt: async () => {
				throw new SessionAskTimeoutError("timed out");
			},
			dispose: async () => {
				disposed += 1;
			},
		});
		expect(response.status).toBe(504);
		const body = (await response.json()) as Record<string, unknown>;
		expect(body.code).toBe("ask-timeout");
		expect(body.answer).toBeUndefined();
		expect(disposed).toBe(1);
		expect(wrapper.aborts).toBe(1);
	});

	it("reports a foreign-owned live session as 409 and sends nothing", async () => {
		const response = await handleSessionAsk(askRequest({ cwd: alphaDir, message: "hello" }), {
			...baseDeps(fakeWrapper(), false),
			startSession: async () => {
				throw new SessionOwnedElsewhereError("/tmp/alpha.jsonl");
			},
		});
		expect(response.status).toBe(409);
		expect(((await response.json()) as Record<string, unknown>).code).toBe("session-owned-elsewhere");
	});

	it("refuses to ask the calling session and missing targets", async () => {
		const self = await handleSessionAsk(
			askRequest({
				sessionId: alphaB,
				message: "hello",
				requester: { sessionId: alphaB, cwd: alphaDir },
			}),
		);
		expect(self.status).toBe(400);
		expect(((await self.json()) as Record<string, unknown>).code).toBe("self-ask");

		const missing = await handleSessionAsk(askRequest({ sessionId: "nope", message: "hello" }), {
			...baseDeps(fakeWrapper(), false),
			resolveTarget: async () => null,
		});
		expect(missing.status).toBe(404);
		expect(((await missing.json()) as Record<string, unknown>).code).toBe("session-not-found");

		const invalid = await handleSessionAsk(askRequest({ message: "   " }));
		expect(invalid.status).toBe(400);
	});
});

describe("askSessionTarget", () => {
	it("does not reuse a previous turn's text when the target produced no assistant message", async () => {
		const response = handleSessionAsk(askRequest({ cwd: alphaDir, message: "hello" }), {
			...baseDeps(fakeWrapper(), false),
			prompt: async () => {
				throw new Error("no assistant");
			},
		});
		expect((await response).status).toBe(502);
	});

	it("rejects a second concurrent ask on one session", async () => {
		const started = Promise.withResolvers<void>();
		const gate = Promise.withResolvers<void>();
		const deps: SessionAskDeps = {
			...baseDeps(fakeWrapper(), false),
			prompt: async () => {
				started.resolve();
				await gate.promise;
				return "done";
			},
		};
		const first = askSessionTarget({ message: "one" }, target(), deps);
		await started.promise;
		await expect(askSessionTarget({ message: "two" }, target(), deps)).rejects.toMatchObject({
			code: "session-busy",
		});
		gate.resolve();
		expect((await first).answer).toBe("done");
	});
});
