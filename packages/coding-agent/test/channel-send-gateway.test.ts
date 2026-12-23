/**
 * Gateway outbound send obeys the same bound/allowed peer policy as the
 * in-process channel_send tool, and rides the central write-scope + 2FA gate.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { YAML } from "bun";
import { __resetDirsFromEnvForTests, TempDir } from "@linxiraos/pi-utils";
import { setDeviceRegistryForTest, deviceRegistry } from "../src/server/auth/device-registry";
import { setSessionStoreForTest } from "../src/server/auth/session-store";
import { resetRemoteAccessForTests } from "../src/server/web-gateway/remote-access";
import { resetTwoFactorGrantsForTests } from "../src/server/auth/two-factor-auth";
import { setTwoFactorStoreForTest } from "../src/server/auth/two-factor-store";
import { registerChannelSend } from "../src/server/web-gateway/channels";
import { webGatewayFetch } from "../src/server/web-gateway";
import { WebConfig } from "../src/config/web-config";

const REMOTE_ADDR = "203.0.113.20";
let tempDir: TempDir;
let previousAgentDir: string | undefined;
let sent: Array<{ instanceId: string; to: string; text: string }> = [];

function webConfigYaml(): string {
	return YAML.stringify({
		channels: {
			instances: [
				{
					id: "feishu-main",
					platform: "feishu",
					label: "Feishu",
					enabled: true,
					agentProfile: "default",
					allow: { peers: ["allowed-chat"] },
					credentials: { appId: "cli_test", appSecret: "secret" },
				},
			],
		},
		imAgents: [
			{
				id: "default",
				label: "Default",
				persona: { mode: "inline", text: "test" },
				location: { kind: "workspace", workspace: "main" },
				tools: { builtin: [], extensions: [], customTools: [], mcpServers: [], skills: [], commands: [] },
				memory: {},
			},
		],
		remote: {
			imBindings: [
				{
					id: `b_${"a".repeat(16)}`,
					instanceId: "feishu-main",
					platform: "feishu",
					chatId: "bound-chat",
					agentProfileId: "default",
					sessionId: "conversation-1",
					target: { kind: "workspace", workspace: "main" },
					role: "answer",
					createdAt: "2026-12-19T00:00:00.000Z",
				},
			],
		},
	});
}

beforeEach(async () => {
	tempDir = TempDir.createSync("@pi-channel-send-gateway-");
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	const agentDir = path.join(tempDir.path(), "agent");
	process.env.ZETA_CODING_AGENT_DIR = agentDir;
	__resetDirsFromEnvForTests();
	WebConfig.resetShared();
	fs.mkdirSync(agentDir, { recursive: true });
	await Bun.write(path.join(agentDir, "web.yml"), webConfigYaml());
	setDeviceRegistryForTest(undefined);
	setSessionStoreForTest(undefined);
	setTwoFactorStoreForTest(undefined);
	resetRemoteAccessForTests();
	resetTwoFactorGrantsForTests();
	sent = [];
	registerChannelSend(async (instanceId, to, text) => {
		sent.push({ instanceId, to, text });
		return { ok: true, instanceId, to };
	});
});

afterEach(() => {
	registerChannelSend(null);
	WebConfig.resetShared();
	setDeviceRegistryForTest(undefined);
	setSessionStoreForTest(undefined);
	setTwoFactorStoreForTest(undefined);
	resetRemoteAccessForTests();
	resetTwoFactorGrantsForTests();
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	__resetDirsFromEnvForTests();
	tempDir.removeSync();
});

function sendRequest(to: string, headers: Record<string, string> = {}): Request {
	return new Request("http://127.0.0.1:43143/api/channels/send", {
		method: "POST",
		headers: { "content-type": "application/json", ...headers },
		body: JSON.stringify({ instanceId: "feishu-main", to, text: "hello" }),
	});
}

describe("gateway /api/channels/send peer policy", () => {
	test("loopback operator cannot bypass bound/allowed peer policy", async () => {
		const refused = await webGatewayFetch(sendRequest("stranger"), "127.0.0.1");
		expect(refused.status).toBe(400);
		expect(await refused.json()).toMatchObject({
			error: expect.stringContaining('peer "stranger" is not bound or allowed for instance "feishu-main"'),
		});
		expect(sent).toEqual([]);

		const allowed = await webGatewayFetch(sendRequest("allowed-chat"), "127.0.0.1");
		expect(allowed.status).toBe(200);
		expect(sent).toEqual([{ instanceId: "feishu-main", to: "allowed-chat", text: "hello" }]);

		const bound = await webGatewayFetch(sendRequest("bound-chat"), "127.0.0.1");
		expect(bound.status).toBe(200);
		expect(sent.at(-1)).toEqual({ instanceId: "feishu-main", to: "bound-chat", text: "hello" });
	});

	test("a read-scoped device token cannot send (central write scope gate)", async () => {
		const issued = await deviceRegistry().issue({ label: "read-only", platform: "web", scopes: ["read"] });
		const response = await webGatewayFetch(
			sendRequest("allowed-chat", { authorization: `Bearer ${issued.token}` }),
			REMOTE_ADDR,
		);
		expect(response.status).toBe(403);
		expect(await response.json()).toMatchObject({ error: "insufficient_scope" });
		expect(sent).toEqual([]);
	});

	test("a write-scoped device token still respects the peer policy", async () => {
		const issued = await deviceRegistry().issue({ label: "writer", platform: "web", scopes: ["write"] });
		const auth = { authorization: `Bearer ${issued.token}` };
		const refused = await webGatewayFetch(sendRequest("stranger", auth), REMOTE_ADDR);
		expect(refused.status).toBe(400);
		expect(sent).toEqual([]);

		const allowed = await webGatewayFetch(sendRequest("allowed-chat", auth), REMOTE_ADDR);
		expect(allowed.status).toBe(200);
		expect(sent).toEqual([{ instanceId: "feishu-main", to: "allowed-chat", text: "hello" }]);
	});
});
