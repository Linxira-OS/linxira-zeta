/**
 * ADR-0204 attachment identity and revocation.
 *
 * The registry is process-wide, so each test releases or revokes what it
 * registers. The integration test boots the real gateway and two real
 * `RpcSocketClient` attachments so the 4009 close code and reason are observed
 * on the wire, not just in a fake.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { __resetDirsFromEnvForTests, setAgentDir } from "@linxiraos/pi-utils";
import { resetSettingsForTest } from "../../src/config/settings";
import { WebConfig } from "../../src/config/web-config";
import { allocateLoopbackPorts } from "../../src/backend/own-host";
import { attachSocketUrl } from "../../src/backend/attach-wire";
import { attachmentCloseAction } from "../../src/backend/attach-close";
import { RpcSocketClient } from "../../src/backend/rpc-socket";
import { RPC_ATTACHMENT_REVOKED_CLOSE_CODE, RPC_ATTACHMENT_REVOKED_REASON } from "../../src/modes/rpc/rpc-attach-close";
import { AgentSessionWrapper, sessions, startRpcSession } from "../../src/server/web-gateway/agents";
import {
	__resetRpcAttachmentsForTests,
	moveRpcAttachments,
	registerRpcAttachment,
	releaseRpcAttachment,
	revokeRpcAttachments,
} from "../../src/server/web-gateway/rpc-attachments";
import { startWebGateway, type WebGatewayInstance } from "../../src/server/web-gateway";

const ENV_KEYS = [
	"HOME",
	"USERPROFILE",
	"ZETA_CONFIG_DIR",
	"ZETA_CODING_AGENT_DIR",
	"ZETA_TRASH_DIR",
	"ZETA_BUILTIN_PLUGINS_DIR",
] as const;

const previousEnv = new Map<string, string | undefined>();
let tempRoot = "";
let agentDir = "";
let cwd = "";
let gateway: WebGatewayInstance | null = null;

beforeAll(async () => {
	for (const key of ENV_KEYS) previousEnv.set(key, process.env[key]);
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-rpc-attachments-"));
	const home = path.join(tempRoot, "home");
	agentDir = path.join(tempRoot, "agent");
	cwd = path.join(tempRoot, "repo");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(agentDir, { recursive: true });
	fs.mkdirSync(cwd, { recursive: true });
	process.env.HOME = home;
	process.env.USERPROFILE = home;
	delete process.env.ZETA_CONFIG_DIR;
	process.env.ZETA_CODING_AGENT_DIR = agentDir;
	process.env.ZETA_TRASH_DIR = path.join(tempRoot, "trash");
	process.env.ZETA_BUILTIN_PLUGINS_DIR = path.join(tempRoot, "no-builtin-plugins");
	setAgentDir(agentDir);
	__resetDirsFromEnvForTests();
	resetSettingsForTest();
	WebConfig.resetShared();

	// Session creation resolves a catalog model but never prompts, so the
	// provider never has to answer.
	await Bun.write(
		path.join(agentDir, "models.yml"),
		[
			"providers:",
			"  fake:",
			"    baseUrl: http://127.0.0.1:1/v1",
			"    auth: none",
			"    api: openai-completions",
			"    models:",
			"      - id: mock-model",
			"        name: Mock Model",
			"        reasoning: false",
			"",
		].join("\n"),
	);
	await Bun.write(
		path.join(agentDir, "config.yml"),
		["models:", "  offline: true", "compaction:", "  enabled: false", ""].join("\n"),
	);

	const ports = await allocateLoopbackPorts();
	gateway = await startWebGateway(ports.gatewayPort);
});

afterEach(() => {
	__resetRpcAttachmentsForTests();
});

afterAll(async () => {
	for (const [key, wrapper] of Array.from(sessions.entries())) {
		sessions.delete(key);
		await wrapper?.destroy().catch(() => undefined);
	}
	__resetRpcAttachmentsForTests();
	await gateway?.shutdown().catch(() => {});
	gateway = null;
	resetSettingsForTest();
	WebConfig.resetShared();
	for (const key of ENV_KEYS) {
		const value = previousEnv.get(key);
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	__resetDirsFromEnvForTests();
	try {
		fs.rmSync(tempRoot, { recursive: true, force: true });
	} catch {
		// Background handles can outlive shutdown briefly on Windows.
	}
});

describe("attachment registry", () => {
	test("mints distinct ids per attach and revokes every attachment of a moved session", () => {
		const seen: Array<{ code: number; reason: string }> = [];
		const first = registerRpcAttachment("session-a", (code, reason) => seen.push({ code, reason }));
		const second = registerRpcAttachment("session-a", (code, reason) => seen.push({ code, reason }));
		const otherSession = registerRpcAttachment("session-b", (code, reason) => seen.push({ code, reason }));

		expect(first.id).not.toBe(second.id);
		expect(revokeRpcAttachments("session-a")).toBe(2);
		expect(seen).toEqual([
			{ code: RPC_ATTACHMENT_REVOKED_CLOSE_CODE, reason: RPC_ATTACHMENT_REVOKED_REASON },
			{ code: RPC_ATTACHMENT_REVOKED_CLOSE_CODE, reason: RPC_ATTACHMENT_REVOKED_REASON },
		]);

		// Idempotent, and another session's attachment is untouched.
		expect(revokeRpcAttachments("session-a")).toBe(0);
		expect(revokeRpcAttachments("session-b")).toBe(1);
		expect(otherSession.sessionId).toBe("session-b");
	});

	test("a normal close releases only its own record", () => {
		const closed: string[] = [];
		const first = registerRpcAttachment("session-c", () => closed.push("first"));
		registerRpcAttachment("session-c", () => closed.push("second"));
		releaseRpcAttachment(first);
		expect(revokeRpcAttachments("session-c")).toBe(1);
		expect(closed).toEqual(["second"]);
	});

	test("a throwing close is already unregistered and cannot be revoked twice", () => {
		registerRpcAttachment("session-d", () => {
			throw new Error("socket already gone");
		});
		expect(revokeRpcAttachments("session-d")).toBe(1);
		expect(revokeRpcAttachments("session-d")).toBe(0);
	});

	test("a fork follows the wrapper to the new session id", () => {
		const revoked: number[] = [];
		registerRpcAttachment("old-session", (code, _reason) => revoked.push(code));
		moveRpcAttachments("old-session", "new-session");
		expect(revokeRpcAttachments("old-session")).toBe(0);
		expect(revokeRpcAttachments("new-session")).toBe(1);
		expect(revoked).toEqual([RPC_ATTACHMENT_REVOKED_CLOSE_CODE]);
	});

	test("a normal close still finds an attachment that followed a fork", () => {
		const attachment = registerRpcAttachment("pre-fork", () => {
			throw new Error("must not revoke");
		});
		moveRpcAttachments("pre-fork", "post-fork");
		releaseRpcAttachment(attachment);
		expect(revokeRpcAttachments("post-fork")).toBe(0);
	});
});

interface FakeSessionOptions {
	id: string;
	cwd: string;
}

const noop = (): void => {};

/** The subset AgentSessionWrapper touches before/while tearing down. */
function fakeSession(options: FakeSessionOptions): AgentSession {
	const manager = {
		getSessionName: () => "Attachment test",
		getCwd: () => options.cwd,
		getSessionFile: () => null,
		getSessionId: () => options.id,
		getSegmentId: () => options.id,
		onEntryAppended: undefined as unknown,
		buildSessionContext: () => ({ mode: "none" }),
		getLeafId: () => null,
		ensureOnDisk: async () => {},
		flush: async () => {},
		claimOwnership: () => true,
		releaseOwnershipClaim: () => undefined,
	};
	const session = {
		model: null,
		agent: { state: { systemPrompt: [], thinkingLevel: undefined }, hasQueuedMessages: () => false },
		isStreaming: false,
		isCompacting: false,
		isBashRunning: false,
		isEvalRunning: false,
		isDisposed: false,
		hasAdmittedSubmission: false,
		autoCompactionEnabled: true,
		autoRetryEnabled: true,
		settings: { "compaction.enabled": false },
		sessionManager: manager,
		goalRuntime: { clearAccounting: noop },
		getQueuedMessages: () => ({ steering: [], followUp: [], liveSteered: 0 }),
		getPlanModeState: () => undefined,
		getGoalModeState: () => undefined,
		getVibeModeState: () => undefined,
		getTeamModeState: () => undefined,
		isGuidedGoalInterviewActive: () => false,
		getTodoPhases: () => [],
		getActiveToolNames: () => [],
		getContextUsage: () => undefined,
		getStateVersion: () => 1,
		setGoalModeState: noop,
		subscribe: () => noop,
		setBeforeNextUserTurn: noop,
		setAfterNextUserTurn: noop,
		setAfterUserTurn: noop,
		registerSessionChangeCallback: () => noop,
		addDisposer: noop,
		beginHandoff: async () => ({ ok: true, reasons: [] }),
		endHandoff: noop,
		handoffBlockers: () => [],
		flushToDisk: async () => {},
		beginDispose: noop,
		dispose: async () => {},
	};
	return session as unknown as AgentSession;
}

describe("attachment revocation triggers", () => {
	test("disposing the owning wrapper revokes with 4009 before the session is disposed", async () => {
		const revoked: Array<{ code: number; reason: string }> = [];
		const wrapper = new AgentSessionWrapper(fakeSession({ id: "dispose-session", cwd }), "dispose-session", null);
		registerRpcAttachment("dispose-session", (code, reason) => revoked.push({ code, reason }));

		await wrapper.destroy();

		expect(revoked).toEqual([{ code: RPC_ATTACHMENT_REVOKED_CLOSE_CODE, reason: RPC_ATTACHMENT_REVOKED_REASON }]);
		expect(revokeRpcAttachments("dispose-session")).toBe(0);
	});
});

describe("client close policy", () => {
	test("4009 reattaches once, then stops instead of retrying", () => {
		expect(attachmentCloseAction(4009, false)).toBe("reattach-once");
		expect(attachmentCloseAction(4009, true)).toBe("stop");
	});

	test("ordinary transport closes keep the existing reconnect behavior", () => {
		expect(attachmentCloseAction(1006, false)).toBe("retry");
		expect(attachmentCloseAction(1011, true)).toBe("retry");
		expect(attachmentCloseAction(undefined, false)).toBe("retry");
	});
});

describe("real gateway attachments", () => {
	test("two sockets get distinct ready ids; revocation closes them with 4009 and a new attach still works", async () => {
		if (!gateway) throw new Error("gateway not started");
		const started = await startRpcSession("__rpc-attachment-test", "", cwd, undefined, undefined, "web");
		const wrapper = started.session;
		const sessionId = wrapper.realSessionId;

		const first = await RpcSocketClient.connect({ url: attachSocketUrl(gateway.url, sessionId) });
		const second = await RpcSocketClient.connect({ url: attachSocketUrl(gateway.url, sessionId) });
		try {
			expect(first.ready.attachmentId).toBeTypeOf("string");
			expect(second.ready.attachmentId).toBeTypeOf("string");
			expect(first.ready.attachmentId).not.toBe(second.ready.attachmentId);
			// Both attachments coexist against one live session.
			expect(await first.call("get_state")).toBeTruthy();
			expect(await second.call("get_state")).toBeTruthy();

			const firstClosed = Promise.withResolvers<{ reason: string; code: number }>();
			first.onClose((reason, code) => firstClosed.resolve({ reason, code }));
			const secondClosed = Promise.withResolvers<{ reason: string; code: number }>();
			second.onClose((reason, code) => secondClosed.resolve({ reason, code }));
			expect(revokeRpcAttachments(sessionId)).toBe(2);
			expect(await firstClosed.promise).toEqual({
				reason: RPC_ATTACHMENT_REVOKED_REASON,
				code: RPC_ATTACHMENT_REVOKED_CLOSE_CODE,
			});
			expect(await secondClosed.promise).toEqual({
				reason: RPC_ATTACHMENT_REVOKED_REASON,
				code: RPC_ATTACHMENT_REVOKED_CLOSE_CODE,
			});

			// Explicit revocation is not session disposal: the same session accepts
			// a fresh attachment and answers commands.
			expect(wrapper.isAlive()).toBe(true);
			const third = await RpcSocketClient.connect({ url: attachSocketUrl(gateway.url, sessionId) });
			try {
				expect(third.ready.attachmentId).toBeTypeOf("string");
				expect(await third.call("get_state")).toBeTruthy();
			} finally {
				third.close();
			}
			// A deliberate client close is not a revocation; the server-side
			// close handler releases that one record (asserted by the registry
			// unit tests above).
			await Bun.sleep(20);
			expect(wrapper.isAlive()).toBe(true);
		} finally {
			first.close();
			second.close();
			await wrapper.destroy().catch(() => undefined);
		}
	}, 30_000);
});
