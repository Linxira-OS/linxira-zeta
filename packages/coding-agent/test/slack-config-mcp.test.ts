/**
 * Slack dual-entry contract:
 *
 * A. Traditional channel binding — `channels.instances[]` with platform
 *    `slack`, bot token (`xoxb-`) + app-level token (`xapp-`), validated
 *    before persisting and fingerprinted by the bot token for account leases.
 * B. Hosted MCP binding — `https://mcp.slack.com/mcp` with OAuth client
 *    metadata in MCP config; this is an agent tool surface, not an inbound
 *    channel listener.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as path from "node:path";
import { YAML } from "bun";
import { TempDir } from "@linxiraos/pi-utils";
import { channelCredentialFingerprint } from "../src/channels";
import { collectChannelStatus } from "../src/channels/channel-status";
import { runCredentialLogin } from "../src/channels/credential-login";
import {
	credentialFields,
	validateChannelInstances,
	type ChannelInstanceConfig,
	type ImAgentProfile,
} from "../src/channels/im-config";
import { WebConfig } from "../src/config/web-config";
import { isBrowserMCPServer, validateServerConfig } from "../src/mcp/config";
import type { MCPServerConfig } from "../src/mcp/types";

const profile: ImAgentProfile = {
	id: "default",
	label: "Default",
	persona: { mode: "inline", text: "test" },
	location: { kind: "workspace", workspace: "main" },
	tools: { builtin: [], extensions: [], customTools: [], mcpServers: [], skills: [], commands: [] },
	memory: {},
};

function slackInstance(overrides: Partial<ChannelInstanceConfig> = {}): ChannelInstanceConfig {
	return {
		id: "slack-main",
		platform: "slack",
		label: "Slack",
		enabled: true,
		agentProfile: "default",
		allow: { peers: ["C123", "D456"] },
		credentials: { botToken: "xoxb-test-token", appToken: "xapp-test-token" },
		...overrides,
	};
}

function nullResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

function slackLoginFetch(calls: Array<{ url: string; authorization: string | null }>): typeof globalThis.fetch {
	return (async (input: unknown, init?: RequestInit) => {
		const url = String(input);
		const authorization = new Headers(init?.headers).get("authorization");
		calls.push({ url, authorization });
		if (url.endsWith("/auth.test")) {
			if (authorization !== "Bearer xoxb-test-token") {
				return nullResponse({ ok: false, error: "invalid_auth" });
			}
			return nullResponse({
				ok: true,
				user_id: "U123",
				user: "zeta",
				bot_id: "B123",
				team_id: "T123",
				team: "Acme",
			});
		}
		if (url.endsWith("/apps.connections.open")) {
			if (authorization !== "Bearer xapp-test-token") {
				return nullResponse({ ok: false, error: "invalid_auth" });
			}
			return nullResponse({ ok: true, url: "wss://wss-test.slack.com/link/?ticket=one" });
		}
		return nullResponse({ ok: false, error: "unknown_method" });
	}) as unknown as typeof globalThis.fetch;
}

let tempDir: TempDir;

beforeEach(() => {
	tempDir = TempDir.createSync("@zeta-slack-config-");
});

afterEach(() => {
	tempDir.removeSync();
});

describe("Slack channel configuration validation", () => {
	test("accepts xoxb- bot tokens with xapp- app-level tokens and exposes credential fields", () => {
		const rows = validateChannelInstances([slackInstance()], [profile]);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			id: "slack-main",
			platform: "slack",
			credentials: { botToken: "xoxb-test-token", appToken: "xapp-test-token" },
		});
		expect(credentialFields("slack")).toEqual(["botToken", "appToken"]);
	});

	test("rejects wrong token prefixes and malformed credential values", () => {
		expect(() =>
			validateChannelInstances(
				[slackInstance({ credentials: { botToken: "xoxp-user-token", appToken: "xapp-test-token" } })],
				[profile],
			),
		).toThrow(/Slack bot token must start with "xoxb-"/);
		expect(() =>
			validateChannelInstances(
				[slackInstance({ credentials: { botToken: "xoxb-test-token", appToken: "xoxb-wrong" } })],
				[profile],
			),
		).toThrow(/Slack app-level token must start with "xapp-"/);
		expect(() =>
			validateChannelInstances(
				[slackInstance({ credentials: { botToken: "", appToken: "xapp-test-token" } })],
				[profile],
			),
		).not.toThrow();
		expect(() =>
			validateChannelInstances(
				[slackInstance({ credentials: { botToken: "xoxb-", appToken: "xapp-test-token" } })],
				[profile],
			),
		).toThrow(/Slack bot token must start with "xoxb-"/);
	});

	test("allows staging an instance without credentials but refuses duplicate enabled bot accounts", () => {
		const staged = validateChannelInstances([slackInstance({ credentials: {} })], [profile]);
		expect(staged).toHaveLength(1);
		expect(() =>
			validateChannelInstances([slackInstance({ id: "slack-a" }), slackInstance({ id: "slack-b" })], [profile]),
		).toThrow(/duplicate enabled credentials: same slack bot account as instance "slack-a"/);
		expect(
			validateChannelInstances(
				[slackInstance({ id: "slack-a" }), slackInstance({ id: "slack-b", enabled: false })],
				[profile],
			),
		).toHaveLength(2);
	});

	test("fingerprints slack accounts by the bot token, not the app-level token", () => {
		const a = channelCredentialFingerprint({
			platform: "slack",
			credentials: { botToken: " xoxb-same ", appToken: "xapp-a" },
		});
		const b = channelCredentialFingerprint({
			platform: "slack",
			credentials: { botToken: "xoxb-same", appToken: "xapp-b" },
		});
		expect(a).not.toBeNull();
		expect(a).toBe(b);
		expect(
			channelCredentialFingerprint({
				platform: "slack",
				credentials: { botToken: "xoxb-other", appToken: "xapp-a" },
			}),
		).not.toBe(a);
		expect(channelCredentialFingerprint({ platform: "slack", credentials: {} })).toBeNull();
	});
});

describe("Slack WebConfig persistence and status", () => {
	test("WebConfig loads a valid Slack instance and rejects a wrong token prefix", async () => {
		const validPath = path.join(tempDir.path(), "valid.yml");
		await Bun.write(validPath, YAML.stringify({ channels: { instances: [slackInstance()] }, imAgents: [profile] }));
		const webConfig = await WebConfig.load(validPath);
		expect(webConfig.getChannelInstance("slack-main")?.credentials).toEqual({
			botToken: "xoxb-test-token",
			appToken: "xapp-test-token",
		});
		expect(webConfig.getMasked().channels.instances[0]?.credentials).toEqual({
			botToken: "••••",
			appToken: "••••",
		});

		const invalidPath = path.join(tempDir.path(), "invalid.yml");
		await Bun.write(
			invalidPath,
			YAML.stringify({
				channels: {
					instances: [slackInstance({ credentials: { botToken: "xoxp-user", appToken: "xapp-test" } })],
				},
				imAgents: [profile],
			}),
		);
		await expect(WebConfig.load(invalidPath)).rejects.toThrow(/Slack bot token must start with "xoxb-"/);
	});

	test("channels status reports Slack configured state and credential login kind", async () => {
		const file = path.join(tempDir.path(), "status.yml");
		await Bun.write(
			file,
			YAML.stringify({
				channels: {
					instances: [
						slackInstance(),
						slackInstance({
							id: "slack-staged",
							enabled: false,
							credentials: { botToken: "xoxb-test-token" },
						}),
					],
				},
				imAgents: [profile],
			}),
		);
		const webConfig = await WebConfig.load(file);
		const status = await collectChannelStatus(webConfig, {
			lock: null,
			accountLeaseDir: path.join(tempDir.path(), "leases"),
		});
		const configured = status.instances.find(entry => entry.id === "slack-main");
		const staged = status.instances.find(entry => entry.id === "slack-staged");
		expect(configured).toMatchObject({ platform: "slack", configured: true, login: "credentials" });
		expect(staged).toMatchObject({ platform: "slack", configured: false, login: "credentials" });
	});
});

describe("Slack credential login (CLI + gateway shared path)", () => {
	async function configFile(
		credentials: Record<string, unknown> = {},
	): Promise<{ file: string; webConfig: WebConfig }> {
		const file = path.join(tempDir.path(), "login.yml");
		await Bun.write(
			file,
			YAML.stringify({
				channels: { instances: [slackInstance({ credentials })] },
				imAgents: [profile],
			}),
		);
		return { file, webConfig: await WebConfig.load(file) };
	}

	test("validates both tokens against Slack before persisting them", async () => {
		const { webConfig } = await configFile();
		const calls: Array<{ url: string; authorization: string | null }> = [];
		const result = await runCredentialLogin("slack", {
			webConfig,
			instanceId: "slack-main",
			botToken: "xoxb-test-token",
			appToken: "xapp-test-token",
			customFetch: slackLoginFetch(calls),
		});
		expect(result).toEqual({
			channel: "slack",
			state: "connected",
			identity: { id: "U123", name: "zeta" },
			credentialsPersisted: true,
		});
		expect(calls.map(call => call.url.replace("https://slack.com/api/", ""))).toEqual([
			"auth.test",
			"apps.connections.open",
		]);
		expect(calls[0]!.authorization).toBe("Bearer xoxb-test-token");
		expect(calls[1]!.authorization).toBe("Bearer xapp-test-token");
		expect(webConfig.getChannelInstance("slack-main")?.credentials).toEqual({
			botToken: "xoxb-test-token",
			appToken: "xapp-test-token",
		});
	});

	test("rejects wrong prefixes without network calls or writes", async () => {
		const { webConfig } = await configFile({ botToken: "xoxb-old", appToken: "xapp-old" });
		const calls: Array<{ url: string; authorization: string | null }> = [];
		const wrongBot = await runCredentialLogin("slack", {
			webConfig,
			instanceId: "slack-main",
			botToken: "xoxp-user-token",
			appToken: "xapp-test-token",
			customFetch: slackLoginFetch(calls),
		});
		expect(wrongBot).toMatchObject({ state: "error", credentialsPersisted: false });
		expect(wrongBot.error).toContain('Slack bot token must start with "xoxb-"');
		expect(calls).toHaveLength(0);

		const wrongApp = await runCredentialLogin("slack", {
			webConfig,
			instanceId: "slack-main",
			botToken: "xoxb-test-token",
			appToken: "xoxb-wrong",
			customFetch: slackLoginFetch(calls),
		});
		expect(wrongApp).toMatchObject({ state: "error", credentialsPersisted: false });
		expect(wrongApp.error).toContain('Slack app-level token must start with "xapp-"');
		expect(calls).toHaveLength(0);
		expect(webConfig.getChannelInstance("slack-main")?.credentials).toEqual({
			botToken: "xoxb-old",
			appToken: "xapp-old",
		});
	});

	test("rejects a platform auth failure without persisting or leaking tokens", async () => {
		const { webConfig } = await configFile();
		const failingFetch = (async (input: unknown) => {
			if (String(input).endsWith("/auth.test")) {
				return nullResponse({ ok: false, error: "invalid_auth" });
			}
			return nullResponse({ ok: false, error: "unknown_method" });
		}) as unknown as typeof globalThis.fetch;
		const result = await runCredentialLogin("slack", {
			webConfig,
			instanceId: "slack-main",
			botToken: "xoxb-secret-value",
			appToken: "xapp-secret-value",
			customFetch: failingFetch,
		});
		expect(result).toMatchObject({ state: "error", credentialsPersisted: false });
		expect(result.error).toContain("invalid_auth");
		expect(result.error).not.toContain("xoxb-secret-value");
		expect(result.error).not.toContain("xapp-secret-value");
		expect(webConfig.getChannelInstance("slack-main")?.credentials).toEqual({});
	});
});

describe("Slack hosted MCP binding configuration", () => {
	test("accepts the documented Slack HTTP MCP config with OAuth client metadata", () => {
		const config: MCPServerConfig = {
			type: "http",
			url: "https://mcp.slack.com/mcp",
			oauth: {
				clientId: "1234567890.1234567890",
				clientSecret: "slack-client-secret",
			},
			auth: {
				type: "oauth",
				tokenUrl: "https://slack.com/api/oauth.v2.user.access",
				clientId: "1234567890.1234567890",
				clientSecret: "slack-client-secret",
			},
		};
		expect(validateServerConfig("slack", config)).toEqual([]);
		expect(isBrowserMCPServer("slack", config)).toBe(false);

		// A definition-only entry is valid too: the OAuth credential is bound by
		// URL in the active profile and added later through /mcp reauth.
		const definitionOnly: MCPServerConfig = { type: "http", url: "https://mcp.slack.com/mcp" };
		expect(validateServerConfig("slack", definitionOnly)).toEqual([]);
	});
});
