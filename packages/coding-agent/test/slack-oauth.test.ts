/**
 * Slack OAuth browser flows:
 * - traditional channel install (`oauth.v2.access`) with loopback callback,
 *   state validation, timeout, PKCE, bot/app token storage, CLI/TUI/gateway
 *   routing, and secret redaction;
 * - hosted Slack MCP OAuth with manual client/endpoint config, user-token
 *   persistence, and refresh error handling.
 */
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { YAML } from "bun";
import { AuthStorage, SqliteAuthCredentialStore } from "@linxiraos/pi-ai";
import { __resetDirsFromEnvForTests, TempDir } from "@linxiraos/pi-utils";
import Channels from "../src/commands/channels";
import { WebConfig } from "../src/config/web-config";
import { Settings } from "../src/config/settings";
import { runSlackOAuthLogin, SlackOAuthFlow, DEFAULT_SLACK_OAUTH_SCOPES } from "../src/channels/slack-oauth";
import { createMcpAdmin, installMcpServer } from "../src/mcp/management";
import { McpManageTool } from "../src/tools/mcp-manage";
import { readMCPConfigFile } from "../src/mcp/config-writer";
import { handleChannelCredentials } from "../src/server/web-gateway/channels";
import { handleChannelValidate } from "../src/server/web-gateway/im-instances";
import { runChannelsLoginAction } from "../src/slash-commands/builtin-channels";
import { mcpOAuthCredentialId, refreshMCPOAuthToken } from "../src/mcp/oauth-flow";
import { findMcpServerForAuth, reauthorizeMcpServer } from "../src/mcp/oauth-reauth";
import type { ChannelInstanceConfig, ImAgentProfile } from "../src/channels/im-config";
import { asGlobalFetch } from "./helpers/fetch-mock";

const profile: ImAgentProfile = {
	id: "default",
	label: "Default",
	persona: { mode: "inline", text: "test" },
	location: { kind: "workspace", workspace: "main" },
	tools: { builtin: [], extensions: [], customTools: [], mcpServers: [], skills: [], commands: [] },
	memory: {},
};

interface FetchCall {
	url: string;
	params: URLSearchParams;
	authorization: string | null;
}

interface SlackFetchOptions {
	tokenResponse?: unknown;
	tokenStatus?: number;
	authResponse?: unknown;
	rejectAppToken?: boolean;
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

function slackFetchMock(calls: FetchCall[], options: SlackFetchOptions = {}): typeof globalThis.fetch {
	return Object.assign(
		async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
			const url = String(input);
			const headers = new Headers(init?.headers);
			const params = new URLSearchParams(typeof init?.body === "string" ? init.body : "");
			calls.push({ url, params, authorization: headers.get("authorization") });
			if (url === "https://slack.com/api/oauth.v2.access") {
				return jsonResponse(
					options.tokenResponse ?? {
						ok: true,
						access_token: "xoxb-issued-token",
						token_type: "bot",
						scope: "chat:write,channels:history",
						bot_user_id: "UBOT",
						app_id: "A1",
						team: { id: "T1", name: "Acme" },
					},
					options.tokenStatus ?? 200,
				);
			}
			if (url.endsWith("/api/auth.test")) {
				return jsonResponse(
					options.authResponse ?? {
						ok: true,
						user_id: "UBOT",
						user: "zeta-bot",
						bot_id: "BBOT",
						team_id: "T1",
						team: "Acme",
					},
				);
			}
			if (url.endsWith("/api/apps.connections.open")) {
				if (options.rejectAppToken || headers.get("authorization") !== "Bearer xapp-test-app-token") {
					return jsonResponse({ ok: false, error: "invalid_auth" });
				}
				return jsonResponse({ ok: true, url: "wss://wss-test.slack.com/link" });
			}
			throw new Error(`Unexpected fetch: ${url}`);
		},
		{ preconnect: globalThis.fetch.preconnect },
	) as unknown as typeof globalThis.fetch;
}

let tempDir: TempDir;
let previousAgentDir: string | undefined;
let previousExitCode: typeof process.exitCode;
const realFetch = globalThis.fetch.bind(globalThis);

async function writeWebConfig(overrides: Partial<ChannelInstanceConfig> = {}): Promise<WebConfig> {
	const agentDir = path.join(tempDir.path(), "agent");
	const file = path.join(agentDir, "web.yml");
	const instance: ChannelInstanceConfig = {
		id: "slack-main",
		platform: "slack",
		label: "Slack",
		enabled: true,
		agentProfile: "default",
		allow: { peers: ["C123"] },
		credentials: {},
		...overrides,
	};
	await Bun.write(file, YAML.stringify({ channels: { instances: [instance] }, imAgents: [profile] }));
	return WebConfig.load(file);
}

async function completeLoopbackCallback(authUrl: string, code = "slack-code"): Promise<number> {
	const auth = new URL(authUrl);
	const redirect = auth.searchParams.get("redirect_uri") ?? "";
	const state = auth.searchParams.get("state") ?? "";
	const response = await realFetch(`${redirect}?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`);
	await response.text();
	return response.status;
}

beforeEach(() => {
	tempDir = TempDir.createSync("@zeta-slack-oauth-");
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	previousExitCode = process.exitCode;
	const agentDir = path.join(tempDir.path(), "agent");
	process.env.ZETA_CODING_AGENT_DIR = agentDir;
	fs.mkdirSync(agentDir, { recursive: true });
	__resetDirsFromEnvForTests();
	WebConfig.resetShared();
});

afterEach(() => {
	vi.restoreAllMocks();
	WebConfig.resetShared();
	process.exitCode = previousExitCode;
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	__resetDirsFromEnvForTests();
	tempDir.removeSync();
});

function fakeSpawn() {
	return vi
		.spyOn(Bun, "spawn")
		.mockImplementation((() => ({ exited: Promise.resolve(0) })) as unknown as typeof Bun.spawn);
}

describe("Slack channel OAuth browser flow", () => {
	test("builds the authorize URL and exchanges the code with the client secret", async () => {
		const calls: FetchCall[] = [];
		const flow = new SlackOAuthFlow(
			{
				clientId: "client-id",
				clientSecret: "client-secret",
				scopes: "chat:write channels:history",
				fetch: slackFetchMock(calls),
			},
			{},
		);
		const { url } = await flow.generateAuthUrl("state-1", "http://127.0.0.1:43210/callback");
		const auth = new URL(url);
		expect(auth.origin + auth.pathname).toBe("https://slack.com/oauth/v2/authorize");
		expect(auth.searchParams.get("client_id")).toBe("client-id");
		expect(auth.searchParams.get("scope")).toBe("chat:write,channels:history");
		expect(auth.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:43210/callback");
		expect(auth.searchParams.get("state")).toBe("state-1");
		expect(auth.searchParams.has("code_challenge")).toBe(false);

		const credentials = await flow.exchangeToken("the-code", "state-1", "http://127.0.0.1:43210/callback");
		expect(credentials.access).toBe("xoxb-issued-token");
		expect(flow.grant).toMatchObject({
			botToken: "xoxb-issued-token",
			botUserId: "UBOT",
			teamId: "T1",
			teamName: "Acme",
		});
		expect(calls[0]!.params.get("client_id")).toBe("client-id");
		expect(calls[0]!.params.get("client_secret")).toBe("client-secret");
		expect(calls[0]!.params.get("code")).toBe("the-code");
	});

	test("supports PKCE when enabled and omits the client secret", async () => {
		const calls: FetchCall[] = [];
		const flow = new SlackOAuthFlow(
			{
				clientId: "client-id",
				pkce: true,
				fetch: slackFetchMock(calls),
			},
			{},
		);
		const { url } = await flow.generateAuthUrl("state-2", "http://127.0.0.1:43211/callback");
		const auth = new URL(url);
		const challenge = auth.searchParams.get("code_challenge");
		expect(challenge).toBeTruthy();
		expect(auth.searchParams.get("code_challenge_method")).toBe("S256");

		await flow.exchangeToken("the-code", "state-2", "http://127.0.0.1:43211/callback");
		const verifier = calls[0]!.params.get("code_verifier");
		expect(verifier).toBeTruthy();
		expect(verifier).not.toBe(challenge);
		expect(calls[0]!.params.has("client_secret")).toBe(false);
	});

	test("binds a 127.0.0.1 ephemeral loopback callback, rejects a mismatched state, then accepts the real state", async () => {
		const calls: FetchCall[] = [];
		let callbackStatuses: Promise<{ wrong: number; ok: number }> | undefined;
		const flow = new SlackOAuthFlow(
			{
				clientId: "client-id",
				clientSecret: "client-secret",
				timeoutMs: 3_000,
				fetch: slackFetchMock(calls),
			},
			{
				onAuth: info => {
					const auth = new URL(info.url);
					const redirect = auth.searchParams.get("redirect_uri") ?? "";
					const state = auth.searchParams.get("state") ?? "";
					expect(redirect).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
					expect(new URL(redirect).port).not.toBe("");
					callbackStatuses = (async () => {
						const wrong = await realFetch(`${redirect}?code=forged-code&state=wrong-state`);
						await wrong.text();
						const ok = await realFetch(`${redirect}?code=real-code&state=${encodeURIComponent(state)}`);
						await ok.text();
						return { wrong: wrong.status, ok: ok.status };
					})();
				},
			},
		);
		const credentials = await flow.login();
		const statuses = await callbackStatuses!;
		expect(statuses.wrong).toBe(500);
		expect(statuses.ok).toBe(200);
		expect(credentials.access).toBe("xoxb-issued-token");
		expect(calls).toHaveLength(1);
		expect(calls[0]!.params.get("code")).toBe("real-code");
	});

	test("times out without persisting when the browser callback never arrives", async () => {
		const webConfig = await writeWebConfig({
			options: { slackOAuth: { clientId: "client-id", clientSecret: "client-secret" } },
		});
		const calls: FetchCall[] = [];
		const result = await runSlackOAuthLogin({
			webConfig,
			instanceId: "slack-main",
			timeoutMs: 80,
			openBrowser: false,
			fetch: slackFetchMock(calls),
		});
		expect(result).toMatchObject({ state: "timeout", credentialsPersisted: false, botTokenStored: false });
		expect(result.error).toMatch(/timed out|timeout/i);
		expect(result.error).not.toContain("client-secret");
		expect(calls).toHaveLength(0);
		expect(webConfig.getChannelInstance("slack-main")?.credentials).toEqual({});
	});

	test("persists only the validated bot token and reports the missing app-level token", async () => {
		const webConfig = await writeWebConfig({
			options: { slackOAuth: { clientId: "client-id", clientSecret: "client-secret" } },
		});
		const calls: FetchCall[] = [];
		const mock = slackFetchMock(calls);
		let callback: Promise<number> | undefined;
		const result = await runSlackOAuthLogin({
			webConfig,
			instanceId: "slack-main",
			fetch: mock,
			openBrowser: false,
			onAuth: info => {
				callback = completeLoopbackCallback(info.url, "issued-code");
			},
		});
		expect(await callback).toBe(200);
		expect(result).toMatchObject({
			channel: "slack",
			state: "connected",
			identity: { id: "UBOT", name: "zeta-bot" },
			credentialsPersisted: true,
			botTokenStored: true,
			appTokenRequired: true,
			appTokenStored: false,
		});
		expect(result.nextStep).toContain("--app-token");
		expect(result.nextStep).toContain("xapp-");
		expect(JSON.stringify(result)).not.toContain("client-secret");
		expect(JSON.stringify(result)).not.toContain("xoxb-issued-token");
		expect(webConfig.getChannelInstance("slack-main")?.credentials).toEqual({
			botToken: "xoxb-issued-token",
		});
		expect(webConfig.getChannelInstance("slack-main")?.options?.slackOAuth).toMatchObject({
			clientId: "client-id",
			clientSecret: "client-secret",
			scopes: DEFAULT_SLACK_OAUTH_SCOPES,
		});
		expect(calls.map(call => new URL(call.url).pathname)).toEqual(["/api/oauth.v2.access", "/api/auth.test"]);
	});

	test("uses a supplied or prompted app-level token and rejects an invalid prefix before OAuth", async () => {
		const webConfig = await writeWebConfig({
			credentials: { appToken: "xapp-test-app-token" },
			options: { slackOAuth: { clientId: "client-id", clientSecret: "client-secret" } },
		});
		const calls: FetchCall[] = [];
		let callback: Promise<number> | undefined;
		const withStored = await runSlackOAuthLogin({
			webConfig,
			instanceId: "slack-main",
			fetch: slackFetchMock(calls),
			openBrowser: false,
			onAuth: info => {
				callback = completeLoopbackCallback(info.url);
			},
		});
		await callback;
		expect(withStored).toMatchObject({
			state: "connected",
			appTokenRequired: false,
			appTokenStored: true,
		});
		expect(webConfig.getChannelInstance("slack-main")?.credentials).toEqual({
			appToken: "xapp-test-app-token",
			botToken: "xoxb-issued-token",
		});

		const freshConfig = await writeWebConfig({
			options: { slackOAuth: { clientId: "client-id", clientSecret: "client-secret" } },
		});
		const promptedCalls: FetchCall[] = [];
		let promptedCallback: Promise<number> | undefined;
		const prompted = await runSlackOAuthLogin({
			webConfig: freshConfig,
			instanceId: "slack-main",
			fetch: slackFetchMock(promptedCalls),
			openBrowser: false,
			onAuth: info => {
				promptedCallback = completeLoopbackCallback(info.url);
			},
			requestAppToken: async () => "xapp-test-app-token",
		});
		await promptedCallback;
		expect(prompted).toMatchObject({ state: "connected", appTokenRequired: false, appTokenStored: true });
		expect(freshConfig.getChannelInstance("slack-main")?.credentials).toEqual({
			botToken: "xoxb-issued-token",
			appToken: "xapp-test-app-token",
		});

		const invalidCalls: FetchCall[] = [];
		const invalid = await runSlackOAuthLogin({
			webConfig: freshConfig,
			instanceId: "slack-main",
			appToken: "xoxb-not-an-app-token",
			fetch: slackFetchMock(invalidCalls),
			openBrowser: false,
		});
		expect(invalid).toMatchObject({ state: "error", credentialsPersisted: false });
		expect(invalid.error).toContain('Slack app-level token must start with "xapp-"');
		expect(invalidCalls).toHaveLength(0);
	});

	test("redacts the client secret when Slack rejects the token exchange", async () => {
		const webConfig = await writeWebConfig({
			options: { slackOAuth: { clientId: "client-id", clientSecret: "super-secret-client" } },
		});
		const calls: FetchCall[] = [];
		const mock = slackFetchMock(calls, {
			tokenResponse: { ok: false, error: "invalid_code", error_description: "bad code" },
		});
		let callback: Promise<number> | undefined;
		const result = await runSlackOAuthLogin({
			webConfig,
			instanceId: "slack-main",
			fetch: mock,
			openBrowser: false,
			onAuth: info => {
				callback = completeLoopbackCallback(info.url);
			},
		});
		await callback;
		expect(result).toMatchObject({ state: "error", credentialsPersisted: false });
		expect(result.error).toContain("bad code");
		expect(result.error).not.toContain("super-secret-client");
		expect(webConfig.getChannelInstance("slack-main")?.credentials).toEqual({});
	});

	test("masks and preserves the Slack OAuth client secret in web.yml", async () => {
		const webConfig = await writeWebConfig({
			options: { slackOAuth: { clientId: "client-id", clientSecret: "super-secret-client" } },
		});
		expect(webConfig.getMasked().channels.instances[0]?.options?.slackOAuth?.clientSecret).toBe("••••");
		const masked = webConfig.getMasked().channels.instances;
		masked[0]!.options!.slackOAuth = {
			...masked[0]!.options!.slackOAuth,
			scopes: "chat:write",
			clientSecret: "••••",
		};
		await webConfig.setChannelInstances(masked, { preserveSecrets: true });
		expect(webConfig.getChannelInstance("slack-main")?.options?.slackOAuth).toEqual({
			clientId: "client-id",
			clientSecret: "super-secret-client",
			scopes: "chat:write",
		});
	});
});

describe("Slack channel OAuth CLI, TUI and gateway routing", () => {
	test("zetacode channels login slack --oauth runs the browser flow and saves both tokens", async () => {
		await writeWebConfig();
		const calls: FetchCall[] = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(slackFetchMock(calls));
		fakeSpawn();
		let stdout = "";
		let stderr = "";
		let sent = false;
		let callback: Promise<number> | undefined;
		const schedule = (text: string): void => {
			const match = text.match(/https:\/\/slack\.com\/oauth\/v2\/authorize\?[^\s]+/);
			if (!match || sent) return;
			sent = true;
			const authUrl = match[0];
			queueMicrotask(() => {
				callback = completeLoopbackCallback(authUrl, "cli-code");
			});
		};
		vi.spyOn(process.stdout, "write").mockImplementation(chunk => {
			const text = String(chunk);
			stdout += text;
			schedule(stdout);
			return true;
		});
		vi.spyOn(process.stderr, "write").mockImplementation(chunk => {
			stderr += String(chunk);
			return true;
		});
		const cmd = new Channels(
			[
				"login",
				"slack-main",
				"--oauth",
				"--client-id",
				"cli-client",
				"--client-secret",
				"cli-secret",
				"--app-token",
				"xapp-test-app-token",
			],
			{ bin: "zetacode", version: "test", commands: new Map() },
		);
		await cmd.run();
		expect(await callback).toBe(200);
		expect(stdout).toContain("Slack instance slack-main connected as zeta-bot");
		expect(stderr).not.toContain("cli-secret");
		expect(stderr).not.toContain("xapp-test-app-token");
		expect(stderr).not.toContain("failed");
		expect(stdout).not.toContain("cli-secret");
		expect(stdout).not.toContain("xapp-test-app-token");
		expect(stdout).not.toContain("xoxb-issued-token");
		expect(process.exitCode).toBeFalsy();
		const saved = await WebConfig.load();
		expect(saved.getChannelInstance("slack-main")?.credentials).toEqual({
			botToken: "xoxb-issued-token",
			appToken: "xapp-test-app-token",
		});
		expect(saved.getChannelInstance("slack-main")?.options?.slackOAuth).toMatchObject({
			clientId: "cli-client",
			clientSecret: "cli-secret",
		});
	});

	test("channels login --oauth with missing client credentials is a usage error and does not open a browser", async () => {
		await writeWebConfig();
		const spawnSpy = fakeSpawn();
		vi.spyOn(globalThis, "fetch").mockImplementation(slackFetchMock([]));
		const cmd = new Channels(["login", "slack-main", "--oauth", "--json"], {
			bin: "zetacode",
			version: "test",
			commands: new Map(),
		});
		await expect(cmd.run()).rejects.toThrow(/Missing Slack OAuth Client ID/);
		expect(spawnSpy).not.toHaveBeenCalled();
	});

	test("TUI /channels login triggers Slack OAuth and shows success without secrets", async () => {
		const webConfig = await writeWebConfig({
			options: { slackOAuth: { clientId: "tui-client", clientSecret: "tui-secret" } },
		});
		const calls: FetchCall[] = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(slackFetchMock(calls));
		fakeSpawn();
		const statuses: string[] = [];
		const errors: string[] = [];
		const output: string[] = [];
		let sent = false;
		let callback: Promise<number> | undefined;
		await runChannelsLoginAction(
			{
				showStatus: message => statuses.push(message),
				showError: message => errors.push(message),
				presentCommandOutput: factory => {
					const text = factory();
					output.push(text);
					if (!sent) {
						const match = text.match(/https:\/\/slack\.com\/oauth\/v2\/authorize\?[^\s]+/);
						if (match) {
							sent = true;
							const authUrl = match[0];
							queueMicrotask(() => {
								callback = completeLoopbackCallback(authUrl, "tui-code");
							});
						}
					}
				},
			},
			["slack-main", "--oauth"],
			{ webConfig },
		);
		expect(await callback).toBe(200);
		expect(errors).toEqual([]);
		expect(statuses.join("\n")).toContain("Slack instance slack-main connected as zeta-bot");
		expect(output.join("\n")).not.toContain("tui-secret");
		expect(webConfig.getChannelInstance("slack-main")?.credentials).toEqual({
			botToken: "xoxb-issued-token",
		});
	});

	test("gateway credentials/validate routes accept Slack oauth:true and map results", async () => {
		await writeWebConfig({
			options: { slackOAuth: { clientId: "gw-client", clientSecret: "gw-secret" } },
		});
		const calls: Array<Record<string, unknown>> = [];
		const runner = async (options: Parameters<typeof runSlackOAuthLogin>[0]) => {
			calls.push(options as unknown as Record<string, unknown>);
			return {
				channel: "slack" as const,
				state: "connected" as const,
				identity: { id: "UBOT", name: "zeta-bot" },
				credentialsPersisted: true,
				botTokenStored: true,
				appTokenRequired: true,
				appTokenStored: false,
				nextStep: "add xapp token",
			};
		};
		const credentialsResponse = await handleChannelCredentials(
			new Request("http://127.0.0.1/api/channels/credentials", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					instanceId: "slack-main",
					oauth: true,
					clientId: "body-client",
					clientSecret: "body-secret",
					scopes: "chat:write",
				}),
			}),
			{ runSlackOAuthLogin: runner },
		);
		expect(credentialsResponse.status).toBe(200);
		const credentialsBody = (await credentialsResponse.json()) as Record<string, unknown>;
		expect(credentialsBody).toMatchObject({
			ok: true,
			instanceId: "slack-main",
			platform: "slack",
			state: "connected",
			credentialsPersisted: true,
			appTokenRequired: true,
			nextStep: "add xapp token",
		});
		expect(JSON.stringify(credentialsBody)).not.toContain("body-secret");
		expect(calls[0]).toMatchObject({
			instanceId: "slack-main",
			clientId: "body-client",
			clientSecret: "body-secret",
			scopes: "chat:write",
		});

		const validateResponse = await handleChannelValidate(
			new Request("http://127.0.0.1/api/channels/instances/slack-main/validate", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ oauth: true, pkce: true }),
			}),
			"slack-main",
			{ runSlackOAuthLogin: runner },
		);
		expect(validateResponse.status).toBe(200);
		const validateBody = (await validateResponse.json()) as Record<string, unknown>;
		expect(validateBody).toMatchObject({
			state: "connected",
			credentialsPersisted: true,
			appTokenRequired: true,
		});

		const timeoutResponse = await handleChannelCredentials(
			new Request("http://127.0.0.1/api/channels/credentials", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ instanceId: "slack-main", oauth: true }),
			}),
			{
				runSlackOAuthLogin: async () => ({
					channel: "slack",
					state: "timeout",
					identity: null,
					credentialsPersisted: false,
					botTokenStored: false,
					appTokenRequired: false,
					appTokenStored: false,
					error: "timed out",
				}),
			},
		);
		expect(timeoutResponse.status).toBe(504);

		const maskedResponse = await handleChannelCredentials(
			new Request("http://127.0.0.1/api/channels/credentials", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ instanceId: "slack-main", oauth: true }),
			}),
			{ runSlackOAuthLogin: runner },
		);
		expect(maskedResponse.status).toBe(200);
	});

	test("non-Slack OAuth gateway requests are rejected", async () => {
		await writeWebConfig({
			id: "fs-main",
			platform: "feishu",
			label: "Feishu",
			credentials: { appId: "cli_x", appSecret: "secret" },
		});
		const response = await handleChannelCredentials(
			new Request("http://127.0.0.1/api/channels/credentials", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ instanceId: "fs-main", oauth: true }),
			}),
			{ runSlackOAuthLogin: async () => Promise.reject(new Error("must not run")) },
		);
		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({
			error: expect.stringContaining("Slack channel instances"),
		});
		const validate = await handleChannelValidate(
			new Request("http://127.0.0.1/api/channels/instances/fs-main/validate", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ oauth: true }),
			}),
			"fs-main",
			{ runSlackOAuthLogin: async () => Promise.reject(new Error("must not run")) },
		);
		expect(validate.status).toBe(400);
	});
});

describe("Slack hosted MCP OAuth", () => {
	let openAuthStores: AuthStorage[] = [];
	beforeEach(() => {
		openAuthStores = [];
	});
	afterEach(() => {
		while (openAuthStores.length > 0) openAuthStores.pop()?.close();
	});

	function freshAuthStorage(): AuthStorage {
		const storage = new AuthStorage(new SqliteAuthCredentialStore(new Database(":memory:")));
		openAuthStores.push(storage);
		return storage;
	}

	test("reauth uses explicit Slack endpoints/client credentials, persists the user token, and refreshes", async () => {
		const authStorage = freshAuthStorage();
		await authStorage.credentials.reload();
		const projectDir = path.join(tempDir.path(), "project");
		const agentDir = path.join(tempDir.path(), "agent");
		fs.mkdirSync(projectDir, { recursive: true });
		fs.mkdirSync(agentDir, { recursive: true });
		const configPath = path.join(projectDir, "mcp.json");
		const slackConfig = {
			type: "http" as const,
			url: "https://mcp.slack.com/mcp",
			oauth: {
				clientId: "mcp-slack-client",
				clientSecret: "mcp-slack-secret",
				authorizationUrl: "https://slack.com/oauth/v2_user/authorize",
				tokenUrl: "https://slack.com/api/oauth.v2.user.access",
				scope: "search:read.public,chat:write",
				resource: "https://mcp.slack.com",
				callbackPort: 0,
			},
		};
		await Bun.write(configPath, JSON.stringify({ mcpServers: { slack: slackConfig } }, null, 2));
		const found = await findMcpServerForAuth("slack", projectDir);
		expect(found).not.toBeNull();
		expect(found!.config.oauth?.authorizationUrl).toBe("https://slack.com/oauth/v2_user/authorize");

		const calls: FetchCall[] = [];
		const tokenResponse = {
			ok: true,
			access_token: "xoxp-user-token",
			token_type: "Bearer",
			scope: "search:read.public,chat:write",
			user_id: "UUSER",
			app_id: "A1",
			team: { id: "T1", name: "Acme" },
			refresh_token: "xoxe-1-refresh",
			expires_in: 43_200,
		};
		let accessTokenCalls = 0;
		vi.spyOn(globalThis, "fetch").mockImplementation(
			asGlobalFetch(async (input, init) => {
				const url = String(input);
				const headers = new Headers(init?.headers);
				const params = new URLSearchParams(typeof init?.body === "string" ? init.body : "");
				calls.push({ url, params, authorization: headers.get("authorization") });
				if (url === "https://slack.com/api/oauth.v2.user.access") {
					accessTokenCalls++;
					// Refresh requests carry grant_type=refresh_token; the initial exchange carries a code.
					if (params.get("grant_type") === "refresh_token") {
						return jsonResponse({
							ok: true,
							access_token: "xoxp-rotated-token",
							refresh_token: "xoxe-2-refresh",
							expires_in: 43_200,
						});
					}
					return jsonResponse(tokenResponse);
				}
				throw new Error(`Unexpected fetch: ${url}`);
			}),
		);

		let callback: Promise<number> | undefined;
		const outcome = await reauthorizeMcpServer("slack", found!, {
			authStorage,
			cwd: projectDir,
			onAuth: info => {
				const auth = new URL(info.url);
				const redirect = auth.searchParams.get("redirect_uri") ?? "";
				const state = auth.searchParams.get("state") ?? "";
				expect(auth.origin + auth.pathname).toBe("https://slack.com/oauth/v2_user/authorize");
				expect(auth.searchParams.get("client_id")).toBe("mcp-slack-client");
				expect(auth.searchParams.get("scope")).toBe("search:read.public,chat:write");
				expect(auth.searchParams.has("resource")).toBe(false);
				expect(auth.searchParams.get("code_challenge_method")).toBe("S256");
				callback = (async () => {
					const response = await realFetch(`${redirect}?code=slack-mcp-code&state=${encodeURIComponent(state)}`);
					await response.text();
					return response.status;
				})();
			},
		});
		expect(await callback).toBe(200);
		expect(outcome.credentialId).toBe(mcpOAuthCredentialId("https://mcp.slack.com/mcp"));
		const stored = authStorage.credentials.get(outcome.credentialId);
		expect(stored).toMatchObject({
			type: "oauth",
			access: "xoxp-user-token",
			refresh: "xoxe-1-refresh",
			tokenUrl: "https://slack.com/api/oauth.v2.user.access",
			clientId: "mcp-slack-client",
			clientSecret: "mcp-slack-secret",
			authorizationUrl: "https://slack.com/oauth/v2_user/authorize",
			resource: "https://mcp.slack.com",
			scope: "search:read.public,chat:write",
		});
		const exchangeCall = calls.find(call => call.params.get("grant_type") === "authorization_code");
		expect(exchangeCall?.params.get("client_id")).toBe("mcp-slack-client");
		expect(exchangeCall?.params.get("client_secret")).toBe("mcp-slack-secret");
		expect(exchangeCall?.params.get("code")).toBe("slack-mcp-code");
		expect(exchangeCall?.params.get("code_verifier")).toBeTruthy();
		expect(exchangeCall?.params.has("resource")).toBe(false);

		const refreshed = await refreshMCPOAuthToken(
			"https://slack.com/api/oauth.v2.user.access",
			"xoxe-1-refresh",
			"mcp-slack-client",
			"mcp-slack-secret",
			"https://mcp.slack.com",
			{
				authorizationUrl: "https://slack.com/oauth/v2_user/authorize",
				scope: "search:read.public,chat:write",
			},
		);
		expect(refreshed.access).toBe("xoxp-rotated-token");
		expect(refreshed.refresh).toBe("xoxe-2-refresh");
		const refreshCall = calls.find(call => call.params.get("grant_type") === "refresh_token");
		expect(refreshCall?.params.get("refresh_token")).toBe("xoxe-1-refresh");
		expect(refreshCall?.params.get("client_secret")).toBe("mcp-slack-secret");
		expect(refreshCall?.params.has("resource")).toBe(false);
		expect(refreshCall?.params.has("scope")).toBe(false);
		expect(accessTokenCalls).toBe(2);
	});

	test("refresh rejects Slack's HTTP 200 ok:false error envelope instead of storing an empty token", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(
			asGlobalFetch(async (input, init) => {
				const url = String(input);
				if (url === "https://slack.com/api/oauth.v2.user.access") {
					expect(new URLSearchParams(String(init?.body)).get("grant_type")).toBe("refresh_token");
					return jsonResponse({ ok: false, error: "invalid_refresh_token" });
				}
				throw new Error(`Unexpected fetch: ${url}`);
			}),
		);
		await expect(
			refreshMCPOAuthToken(
				"https://slack.com/api/oauth.v2.user.access",
				"xoxe-expired-refresh",
				"mcp-slack-client",
				"mcp-slack-secret",
				"https://mcp.slack.com",
			),
		).rejects.toThrow(/invalid_refresh_token/);
	});

	test("mcp config accepts explicit Slack OAuth endpoints and mcp_manage install can write them", async () => {
		const settings = Settings.isolated({});
		const projectDir = path.join(tempDir.path(), "project-install");
		fs.mkdirSync(projectDir, { recursive: true });
		const installed = await installMcpServer(
			{ settings, cwd: projectDir },
			{
				name: "slack",
				url: "https://mcp.slack.com/mcp",
				scope: "project",
				oauth: {
					clientId: "123.456",
					clientSecret: "client-secret",
					authorizationUrl: "https://slack.com/oauth/v2_user/authorize",
					tokenUrl: "https://slack.com/api/oauth.v2.user.access",
					scope: "search:read.public",
					resource: "https://mcp.slack.com",
				},
			},
		);
		expect(installed).toMatchObject({ ok: true, changed: true, server: "slack" });
		const saved = await readMCPConfigFile(path.join(projectDir, ".zeta", "mcp.json"));
		expect(saved.mcpServers?.slack).toMatchObject({
			type: "http",
			url: "https://mcp.slack.com/mcp",
			oauth: {
				clientId: "123.456",
				clientSecret: "client-secret",
				authorizationUrl: "https://slack.com/oauth/v2_user/authorize",
				tokenUrl: "https://slack.com/api/oauth.v2.user.access",
				scope: "search:read.public",
				resource: "https://mcp.slack.com",
			},
		});
	});

	test("mcp_manage install maps the oauth object into the server config", async () => {
		const settings = Settings.isolated({});
		const projectDir = path.join(tempDir.path(), "project-tool-install");
		fs.mkdirSync(projectDir, { recursive: true });
		const tool = new McpManageTool({
			mcpAdmin: createMcpAdmin({ settings, cwd: projectDir }),
			taskDepth: 0,
		});
		const result = await tool.execute("id", {
			action: "install",
			target: "slack-tool",
			url: "https://mcp.slack.com/mcp",
			scope: "project",
			oauth: {
				clientId: "tool-client",
				clientSecret: "tool-secret",
				authorizationUrl: "https://slack.com/oauth/v2_user/authorize",
				tokenUrl: "https://slack.com/api/oauth.v2.user.access",
				scope: "search:read.public",
				resource: "https://mcp.slack.com",
			},
		});
		const first = result.content[0];
		const text = first?.type === "text" ? first.text : "";
		expect(text).toContain('Installed MCP server "slack-tool"');
		const saved = await readMCPConfigFile(path.join(projectDir, ".zeta", "mcp.json"));
		expect(saved.mcpServers?.["slack-tool"]).toMatchObject({
			type: "http",
			url: "https://mcp.slack.com/mcp",
			oauth: {
				clientId: "tool-client",
				clientSecret: "tool-secret",
				authorizationUrl: "https://slack.com/oauth/v2_user/authorize",
				tokenUrl: "https://slack.com/api/oauth.v2.user.access",
				scope: "search:read.public",
				resource: "https://mcp.slack.com",
			},
		});
	});
});
