import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChannelMembershipEvent } from "../src/adapter";
import type { InboundMessage } from "../src/channel";
import {
	classifySlackChatType,
	exchangeSlackOAuthCode,
	fetchSlackConversationHistory,
	fetchSlackThreadContext,
	isSlackAppToken,
	isSlackBotToken,
	parseSlackMentions,
	receiveSlackEvent,
	receiveSlackMembership,
	renderSlackText,
	SlackChannel,
	SlackWebApi,
	sendSlackFile,
	sendSlackText,
	validateSlackAppToken,
	validateSlackBotToken,
	validateSlackCredentials,
	type SlackChannelOptions,
	type SlackContextResult,
} from "../src/slack";
import { FakeSocket, jsonResponse, tick } from "./helpers/fake-socket";

const API_BASE = "https://slack.test/api";

interface SlackCall {
	url: string;
	method: string;
	params: URLSearchParams;
	token: string | undefined;
	headers: Headers;
}

type SlackHandler = (params: URLSearchParams, init: RequestInit) => Response | Promise<Response>;

const directories: string[] = [];
afterEach(async () => {
	await Promise.all(directories.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function inbox(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "zeta-slack-"));
	directories.push(dir);
	return dir;
}

function authOk(): Response {
	return jsonResponse({
		ok: true,
		user_id: "UBOT",
		user: "zeta-bot",
		bot_id: "BBOT",
		team_id: "T1",
		team: "Acme",
		url: "https://acme.slack.com/",
	});
}

function connectionsOk(url = "wss://socket.test/link"): Response {
	return jsonResponse({ ok: true, url });
}

function defaultHandlers(): Record<string, SlackHandler> {
	return {
		"auth.test": () => authOk(),
		"apps.connections.open": (_params, init) => {
			const token = new Headers(init.headers).get("authorization");
			if (token !== "Bearer xapp-test-token") return jsonResponse({ ok: false, error: "invalid_auth" });
			return connectionsOk();
		},
		"chat.postMessage": () => jsonResponse({ ok: true, ts: "1700000100.000900", channel: "D123" }),
		"conversations.list": () => jsonResponse({ ok: true, channels: [], response_metadata: { next_cursor: "" } }),
		"users.conversations": () => jsonResponse({ ok: true, channels: [], response_metadata: { next_cursor: "" } }),
		"conversations.info": () => jsonResponse({ ok: true, channel: { id: "C1", name: "general" } }),
		"conversations.replies": () => jsonResponse({ ok: true, messages: [] }),
		"conversations.history": () => jsonResponse({ ok: true, messages: [] }),
	};
}

function slackFetch(calls: SlackCall[], handlers: Record<string, SlackHandler>): typeof globalThis.fetch {
	return (async (input: unknown, init?: RequestInit) => {
		const url = String(input);
		const headers = new Headers(init?.headers);
		const token = headers.get("authorization")?.replace(/^Bearer\s+/i, "");
		if (url.startsWith(`${API_BASE}/`)) {
			const method = url.slice(API_BASE.length + 1);
			const params = new URLSearchParams(typeof init?.body === "string" ? init.body : "");
			calls.push({ url, method, params, token, headers });
			const handler = handlers[method];
			if (!handler) return jsonResponse({ ok: false, error: "unknown_method" });
			return await handler(params, init ?? {});
		}
		calls.push({ url, method: "UPLOAD", params: new URLSearchParams(), token, headers });
		const handler = handlers[url] ?? handlers["*"];
		if (!handler) throw new Error(`Unexpected fetch: ${url}`);
		return await handler(new URLSearchParams(), init ?? {});
	}) as unknown as typeof globalThis.fetch;
}

function socketFactory(sockets: FakeSocket[]) {
	return () => {
		const socket = new FakeSocket();
		sockets.push(socket);
		queueMicrotask(() => socket.open());
		return socket;
	};
}

function envelope(
	event: Record<string, unknown>,
	extras: { envelopeId?: string; eventId?: string; teamId?: string } = {},
) {
	return {
		type: "events_api",
		envelope_id: extras.envelopeId ?? "env-1",
		accepts_response_payload: false,
		payload: {
			type: "event_callback",
			event_id: extras.eventId ?? "Ev-1",
			team_id: extras.teamId ?? "T1",
			event,
		},
	};
}

async function waitFor(predicate: () => boolean, attempts = 200): Promise<void> {
	for (let index = 0; index < attempts && !predicate(); index++) await tick(2);
}

function channelOptions(
	calls: SlackCall[],
	sockets: FakeSocket[],
	overrides: Partial<SlackChannelOptions> = {},
	handlers: Record<string, SlackHandler> = defaultHandlers(),
): SlackChannelOptions {
	return {
		instanceId: "slack-main",
		botToken: "xoxb-test-token",
		appToken: "xapp-test-token",
		onMessage: () => {},
		apiBase: API_BASE,
		fetch: slackFetch(calls, handlers),
		createSocket: socketFactory(sockets),
		sleep: async () => {},
		random: () => 0.5,
		maxReconnectAttempts: 2,
		...overrides,
	};
}

describe("Slack token and text helpers", () => {
	test("validates token prefixes", () => {
		expect(isSlackBotToken("xoxb-1234")).toBe(true);
		expect(isSlackBotToken("xapp-1234")).toBe(false);
		expect(isSlackBotToken("xoxb-")).toBe(false);
		expect(isSlackBotToken(undefined)).toBe(false);
		expect(isSlackAppToken("xapp-1234")).toBe(true);
		expect(isSlackAppToken("xoxb-1234")).toBe(false);
	});

	test("classifies explicit Slack surfaces; unknown/missing is non-private", () => {
		expect(classifySlackChatType("im", "D1")).toBe("dm");
		expect(classifySlackChatType("mpim", "G1")).toBe("group");
		expect(classifySlackChatType("channel", "C1")).toBe("channel");
		expect(classifySlackChatType("group", "G1")).toBe("channel");
		expect(classifySlackChatType(undefined, "D1")).toBe("dm");
		expect(classifySlackChatType(undefined, "C1")).toBe("channel");
		expect(classifySlackChatType(undefined, undefined)).toBe("channel");
	});

	test("parses mentions and renders mrkdwn into readable text", () => {
		const raw = "<@UBOT> Hi <@U2|alice> see <#C9|general> <https://example.com|docs> <!here> &amp; &lt;tag&gt;";
		const mentions = parseSlackMentions(raw, "UBOT");
		expect(mentions).toEqual([
			{ id: "UBOT", idType: "user_id", type: "bot" },
			{ id: "U2", idType: "user_id", name: "alice" },
		]);
		expect(renderSlackText(raw, mentions, "UBOT")).toBe(
			"Hi @alice see #general docs (https://example.com) @here & <tag>",
		);
		expect(parseSlackMentions("hey <@UBOT> and <@U3>", "UBOT")).toEqual([
			{ id: "UBOT", idType: "user_id", type: "bot" },
			{ id: "U3", idType: "user_id" },
		]);
		expect(renderSlackText("<@U3|carol>\n<https://example.com>", [], undefined)).toBe("@carol\nhttps://example.com");
	});
});

describe("Slack Socket Mode channel lifecycle", () => {
	test("validates tokens, acknowledges envelopes, filters duplicates/own bot, and reconnects", async () => {
		const calls: SlackCall[] = [];
		const sockets: FakeSocket[] = [];
		const seen: InboundMessage[] = [];
		const memberships: ChannelMembershipEvent[] = [];
		const dir = await inbox();
		const handlers = defaultHandlers();
		handlers["conversations.list"] = () =>
			jsonResponse({
				ok: true,
				channels: [{ id: "C1", name: "general", is_channel: true, is_member: true, num_members: 12 }],
				response_metadata: { next_cursor: "" },
			});
		const channel = new SlackChannel(
			channelOptions(
				calls,
				sockets,
				{
					onMessage: message => seen.push(message),
					onMembershipChange: event => memberships.push(event),
					attachmentDir: dir,
				},
				handlers,
			),
		);
		await channel.start();
		expect(calls.map(call => call.method)).toEqual(["auth.test", "apps.connections.open"]);
		expect(calls[0]!.token).toBe("xoxb-test-token");
		expect(calls[1]!.token).toBe("xapp-test-token");
		expect(sockets).toHaveLength(1);

		const socket = sockets[0]!;
		socket.receive({ type: "hello", num_connections: 1 });
		expect(channel.getHealth().state).toBe("ready");

		await channel.listConversations();

		socket.receive(
			envelope(
				{
					type: "message",
					channel: "D123",
					channel_type: "im",
					user: "UALICE",
					text: "<@UBOT> hello there",
					ts: "1700000000.000100",
				},
				{ envelopeId: "env-dm" },
			),
		);
		expect(socket.jsonSent()).toContainEqual({ envelope_id: "env-dm" });
		await waitFor(() => seen.length === 1);
		expect(seen).toHaveLength(1);
		expect(seen[0]).toMatchObject({
			peer: "D123",
			chatType: "dm",
			senderId: "UALICE",
			senderType: "user",
			body: "hello there",
			messageId: "1700000000.000100",
			allowKeys: ["team:T1"],
		});
		expect(seen[0]!.ts).toBe(1_700_000_000_000);
		expect(channel.getHealth().lastInboundAt).toBeGreaterThan(0);

		// Duplicate delivery of the same channel/ts (Socket Mode retry or a
		// message + app_mention pair) is acknowledged and dropped.
		socket.receive(
			envelope(
				{
					type: "message",
					channel: "D123",
					channel_type: "im",
					user: "UALICE",
					text: "<@UBOT> hello there",
					ts: "1700000000.000100",
				},
				{ envelopeId: "env-dm-dup", eventId: "Ev-dup" },
			),
		);
		await tick(5);
		expect(seen).toHaveLength(1);

		// Own bot messages are always ignored, even when bot messages are enabled.
		socket.receive(
			envelope(
				{
					type: "message",
					channel: "D123",
					channel_type: "im",
					bot_id: "BBOT",
					subtype: "bot_message",
					text: "own reply",
					ts: "1700000001.000100",
				},
				{ envelopeId: "env-own", eventId: "Ev-own" },
			),
		);
		socket.receive(
			envelope(
				{
					type: "message",
					channel: "D123",
					channel_type: "im",
					bot_id: "B_OTHER",
					subtype: "bot_message",
					text: "other bot",
					ts: "1700000001.000200",
				},
				{ envelopeId: "env-other-bot", eventId: "Ev-other-bot" },
			),
		);
		await tick(5);
		expect(seen).toHaveLength(1);

		// Channel messages require a mention/reply by default.
		socket.receive(
			envelope(
				{
					type: "message",
					channel: "C1",
					channel_type: "channel",
					user: "UBOB",
					text: "no mention",
					ts: "1700000002.000100",
				},
				{ envelopeId: "env-no-mention", eventId: "Ev-no-mention" },
			),
		);
		await tick(5);
		expect(seen).toHaveLength(1);

		socket.receive(
			envelope(
				{
					type: "message",
					channel: "C1",
					channel_type: "channel",
					user: "UBOB",
					text: "<@UBOT> check this",
					ts: "1700000003.000100",
				},
				{ envelopeId: "env-mention", eventId: "Ev-mention" },
			),
		);
		await waitFor(() => seen.length === 2);
		expect(seen[1]).toMatchObject({
			peer: "C1",
			chatType: "channel",
			chatName: "general",
			chatExternal: false,
			senderId: "UBOB",
			body: "check this",
			messageId: "1700000003.000100",
			allowKeys: ["team:T1"],
		});
		expect(calls.filter(call => call.method === "conversations.history")).toHaveLength(1);

		socket.receive(
			envelope(
				{
					type: "member_joined_channel",
					channel: "C1",
					channel_type: "channel",
					user: "UBOT",
					ts: "1700000004.000100",
				},
				{ envelopeId: "env-join", eventId: "Ev-join" },
			),
		);
		socket.receive(
			envelope(
				{
					type: "member_joined_channel",
					channel: "C1",
					channel_type: "channel",
					user: "UOTHER",
					ts: "1700000004.000200",
				},
				{ envelopeId: "env-join-other", eventId: "Ev-join-other" },
			),
		);
		socket.receive(
			envelope(
				{
					type: "member_left_channel",
					channel: "C1",
					channel_type: "channel",
					user: "UBOT",
					ts: "1700000004.000300",
				},
				{ envelopeId: "env-leave", eventId: "Ev-leave" },
			),
		);
		await waitFor(() => memberships.length === 2);
		expect(memberships).toEqual([
			expect.objectContaining({
				conversationId: "C1",
				kind: "channel",
				change: "joined",
				self: true,
				memberId: "UBOT",
				ts: 1_700_000_004_000,
			}),
			expect.objectContaining({ conversationId: "C1", change: "left", self: true }),
		]);

		// A Slack disconnect frame closes the socket and opens a fresh connection.
		socket.receive({ type: "disconnect", reason: "refresh_requested" });
		await waitFor(() => sockets.length === 2);
		expect(sockets).toHaveLength(2);
		expect(calls.filter(call => call.method === "apps.connections.open")).toHaveLength(2);
		sockets[1]!.receive({ type: "hello", num_connections: 1 });
		expect(channel.getHealth().state).toBe("ready");

		await channel.stop();
		expect(channel.getHealth().state).toBe("stopped");
	});

	test("reports auth-failed for invalid tokens and mismatched prefixes", async () => {
		const calls: SlackCall[] = [];
		const sockets: FakeSocket[] = [];
		const handlers = defaultHandlers();
		handlers["auth.test"] = () => jsonResponse({ ok: false, error: "invalid_auth" });
		const rejected = new SlackChannel(channelOptions(calls, sockets, { onMessage: () => {} }, handlers));
		await expect(rejected.start()).rejects.toThrow(/Slack auth\.test failed: invalid_auth/);
		expect(rejected.getHealth().state).toBe("auth-failed");
		expect(sockets).toHaveLength(0);

		const prefixCalls: SlackCall[] = [];
		const wrongPrefix = new SlackChannel(
			channelOptions(prefixCalls, [], { botToken: "xoxp-user-token", onMessage: () => {} }),
		);
		await expect(wrongPrefix.start()).rejects.toThrow(/xoxb-/);
		expect(wrongPrefix.getHealth().state).toBe("auth-failed");
		expect(prefixCalls).toHaveLength(0);

		const wrongApp = new SlackChannel(
			channelOptions(prefixCalls, [], { appToken: "xoxb-wrong", onMessage: () => {} }),
		);
		await expect(wrongApp.start()).rejects.toThrow(/xapp-/);
		expect(wrongApp.getHealth().state).toBe("auth-failed");
		expect(prefixCalls).toHaveLength(0);
	});

	test("respects respondToBots and groupMode: all", async () => {
		const calls: SlackCall[] = [];
		const sockets: FakeSocket[] = [];
		const seen: InboundMessage[] = [];
		const channel = new SlackChannel(
			channelOptions(calls, sockets, {
				onMessage: message => seen.push(message),
				respondToBots: true,
				groupMode: "all",
			}),
		);
		await channel.start();
		const socket = sockets[0]!;
		socket.receive({ type: "hello" });
		socket.receive(
			envelope(
				{
					type: "message",
					channel: "C1",
					channel_type: "channel",
					user: "UBOB",
					text: "no mention but groupMode all",
					ts: "1700000010.000100",
				},
				{ envelopeId: "env-all", eventId: "Ev-all" },
			),
		);
		await waitFor(() => seen.length === 1);
		expect(seen[0]).toMatchObject({ chatType: "channel", body: "no mention but groupMode all" });
		socket.receive(
			envelope(
				{
					type: "message",
					channel: "C1",
					channel_type: "channel",
					bot_id: "B_OTHER",
					subtype: "bot_message",
					user: "UROBOT",
					username: "helper",
					text: "other bot message",
					ts: "1700000011.000100",
				},
				{ envelopeId: "env-bot", eventId: "Ev-bot" },
			),
		);
		await waitFor(() => seen.length === 2);
		expect(seen).toHaveLength(2);
		expect(seen[1]).toMatchObject({
			senderType: "bot",
			senderId: "UROBOT",
			senderName: "helper",
			body: "other bot message",
		});
		socket.receive(
			envelope(
				{
					type: "message",
					channel: "C1",
					channel_type: "channel",
					bot_id: "BBOT",
					subtype: "bot_message",
					text: "own bot must stay filtered",
					ts: "1700000012.000100",
				},
				{ envelopeId: "env-own", eventId: "Ev-own" },
			),
		);
		await tick(5);
		expect(seen).toHaveLength(2);
		await channel.stop();
	});

	test("injects channel history once per channel and skips it for DMs by default", async () => {
		const calls: SlackCall[] = [];
		const sockets: FakeSocket[] = [];
		const seen: InboundMessage[] = [];
		const handlers = defaultHandlers();
		handlers["conversations.history"] = () =>
			jsonResponse({
				ok: true,
				messages: [
					{
						type: "message",
						user: "UBOT",
						text: "earlier bot note",
						ts: "1700000000.000001",
					},
				],
			});
		const channel = new SlackChannel(
			channelOptions(calls, sockets, { onMessage: message => seen.push(message) }, handlers),
		);
		await channel.start();
		const socket = sockets[0]!;
		socket.receive({ type: "hello" });
		socket.receive(
			envelope(
				{
					type: "message",
					channel: "C1",
					channel_type: "channel",
					user: "UBOB",
					text: "<@UBOT> first",
					ts: "1700000020.000100",
				},
				{ envelopeId: "env-h1", eventId: "Ev-h1" },
			),
		);
		await waitFor(() => seen.length === 1);
		socket.receive(
			envelope(
				{
					type: "message",
					channel: "C1",
					channel_type: "channel",
					user: "UBOB",
					text: "<@UBOT> second",
					ts: "1700000021.000100",
				},
				{ envelopeId: "env-h2", eventId: "Ev-h2" },
			),
		);
		await waitFor(() => seen.length === 2);
		expect(seen[0]!.replyContext).toContain("[recent channel history: 1 earlier message(s)]");
		expect(seen[0]!.replyContext).toContain("earlier bot note");
		expect(seen[1]!.replyContext).toBeUndefined();
		expect(calls.filter(call => call.method === "conversations.history")).toHaveLength(1);

		socket.receive(
			envelope(
				{
					type: "message",
					channel: "D999",
					channel_type: "im",
					user: "UALICE",
					text: "dm without history",
					ts: "1700000022.000100",
				},
				{ envelopeId: "env-h3", eventId: "Ev-h3" },
			),
		);
		await waitFor(() => seen.length === 3);
		expect(seen[2]!.chatType).toBe("dm");
		expect(seen[2]!.replyContext).toBeUndefined();
		expect(calls.filter(call => call.method === "conversations.history")).toHaveLength(1);
		await channel.stop();
	});
});

describe("Slack inbound normalization", () => {
	test("thread replies fetch bounded context and count as bot-directed", async () => {
		const seen: InboundMessage[] = [];
		const refs: Array<{ channelId: string; threadTs?: string; messageId?: string }> = [];
		await receiveSlackEvent(
			{
				type: "message",
				channel: "C1",
				channel_type: "channel",
				user: "UALICE",
				text: "follow up <@U2|bob>",
				ts: "1700000005.000100",
				thread_ts: "1700000001.000001",
			},
			{
				onMessage: message => seen.push(message),
				botUserId: "UBOT",
				botId: "BBOT",
				teamId: "T1",
				chatMeta: new Map([["C1", { name: "general", external: false }]]),
				fetchContext: async ref => {
					refs.push(ref);
					return {
						kind: "thread",
						messages: [
							{
								messageId: "1700000001.000001",
								userId: "UBOT",
								senderType: "bot",
								text: "root question",
								createdAt: 1_700_000_001_000,
							},
						],
					};
				},
			},
		);
		expect(refs).toEqual([{ channelId: "C1", messageId: "1700000005.000100", threadTs: "1700000001.000001" }]);
		expect(seen).toHaveLength(1);
		expect(seen[0]).toMatchObject({
			peer: "C1",
			chatType: "channel",
			chatName: "general",
			chatExternal: false,
			senderId: "UALICE",
			body: "follow up @bob",
			threadId: "1700000001.000001",
			replyToMessageId: "1700000001.000001",
			rootMessageId: "1700000001.000001",
			allowKeys: ["team:T1"],
		});
		expect(seen[0]!.replyContext).toContain("[thread context: 1 earlier message(s)]");
		expect(seen[0]!.replyContext).toContain("root question");
		expect(seen[0]!.mentions).toEqual([{ id: "U2", idType: "user_id", name: "bob" }]);
	});

	test("non-thread channel messages obey the mention gate and keep unavailable history explicit", async () => {
		const seen: InboundMessage[] = [];
		await receiveSlackEvent(
			{
				type: "message",
				channel: "C1",
				channel_type: "channel",
				user: "UALICE",
				text: "not for the bot",
				ts: "1700000006.000100",
			},
			{ onMessage: message => seen.push(message), botUserId: "UBOT", botId: "BBOT" },
		);
		expect(seen).toHaveLength(0);

		await receiveSlackEvent(
			{
				type: "app_mention",
				channel: "C1",
				channel_type: "channel",
				user: "UALICE",
				text: "<@UBOT> ping",
				ts: "1700000007.000100",
			},
			{ onMessage: message => seen.push(message), botUserId: "UBOT", botId: "BBOT" },
		);
		expect(seen).toHaveLength(1);
		expect(seen[0]).toMatchObject({ peer: "C1", chatType: "channel", body: "ping" });

		await receiveSlackEvent(
			{
				type: "message",
				channel: "C1",
				channel_type: "channel",
				user: "UALICE",
				text: "thread message",
				ts: "1700000008.000100",
				thread_ts: "1700000001.000001",
				parent_user_id: "UBOT",
			},
			{
				onMessage: message => seen.push(message),
				botUserId: "UBOT",
				fetchContext: async () => ({ kind: "unavailable", reason: "missing_scope" }),
			},
		);
		expect(seen).toHaveLength(2);
		expect(seen[1]!.replyContext).toBe("[thread context unavailable: missing_scope]");
	});

	test("DM messages pass without a mention; ignored subtypes and hidden events never deliver", async () => {
		const seen: InboundMessage[] = [];
		const base = {
			type: "message",
			channel: "D1",
			channel_type: "im",
			user: "UALICE",
		};
		await receiveSlackEvent(
			{ ...base, text: "dm hello", ts: "1700000009.000100" },
			{ onMessage: message => seen.push(message), botUserId: "UBOT" },
		);
		await receiveSlackEvent(
			{ ...base, text: "hidden", ts: "1700000009.000200", hidden: true },
			{ onMessage: message => seen.push(message), botUserId: "UBOT" },
		);
		await receiveSlackEvent(
			{ ...base, subtype: "message_changed", text: "edited", ts: "1700000009.000300" },
			{ onMessage: message => seen.push(message), botUserId: "UBOT" },
		);
		await receiveSlackEvent(
			{ ...base, subtype: "file_share", text: "with file", ts: "1700000009.000400" },
			{ onMessage: message => seen.push(message), botUserId: "UBOT" },
		);
		expect(seen.map(message => message.body)).toEqual(["dm hello", "with file"]);
		expect(seen[0]!.chatType).toBe("dm");
	});

	test("downloads Slack-hosted attachments with auth and never sends the token off-host", async () => {
		const dir = await inbox();
		const seen: InboundMessage[] = [];
		const requests: Array<{ url: string; authorization: string | null }> = [];
		const customFetch = (async (input: unknown, init?: RequestInit) => {
			const url = String(input);
			const headers = new Headers(init?.headers);
			requests.push({ url, authorization: headers.get("authorization") });
			if (url === "https://files.slack.com/files-pri/T-F/download/pic.png") {
				return new Response(new Uint8Array([1, 2, 3]), {
					headers: { "content-type": "image/png", "content-length": "3" },
				});
			}
			if (url === "https://files.slack.com/files-pri/T-F/download/redirect.txt") {
				return new Response(null, {
					status: 302,
					headers: { location: "https://cdn.example/redirected.txt" },
				});
			}
			if (url === "https://cdn.example/redirected.txt") {
				return new Response(new TextEncoder().encode("hello"), {
					headers: { "content-type": "text/plain" },
				});
			}
			if (url === "https://remote.example/external.txt") {
				return new Response(new TextEncoder().encode("external"), {
					headers: { "content-type": "text/plain" },
				});
			}
			throw new Error(`unexpected download ${url}`);
		}) as unknown as typeof globalThis.fetch;
		await receiveSlackEvent(
			{
				type: "message",
				channel: "D1",
				channel_type: "im",
				user: "UALICE",
				text: "",
				ts: "1700000013.000100",
				files: [
					{
						name: "pic.png",
						mimetype: "image/png",
						size: 3,
						url_private_download: "https://files.slack.com/files-pri/T-F/download/pic.png",
					},
					{
						name: "redirect.txt",
						mimetype: "text/plain",
						url_private_download: "https://files.slack.com/files-pri/T-F/download/redirect.txt",
					},
					{
						name: "external.txt",
						filetype: "remote",
						mode: "external",
						mimetype: "text/plain",
						url_private: "https://remote.example/external.txt",
					},
				],
			},
			{
				onMessage: message => seen.push(message),
				botToken: "xoxb-test-token",
				botUserId: "UBOT",
				attachmentDir: dir,
				fetch: customFetch,
			},
		);
		expect(seen).toHaveLength(1);
		const attachments = seen[0]!.attachments ?? [];
		expect(attachments).toHaveLength(3);
		expect(attachments[0]).toMatchObject({ kind: "image", name: "pic.png", mime: "image/png", size: 3 });
		expect(await readFile(attachments[0]!.path!)).toEqual(Buffer.from([1, 2, 3]));
		expect(await readFile(attachments[1]!.path!, "utf8")).toBe("hello");
		expect(await readFile(attachments[2]!.path!, "utf8")).toBe("external");

		const slackRequests = requests.filter(request => request.url.startsWith("https://files.slack.com/"));
		expect(slackRequests.length).toBeGreaterThan(0);
		expect(slackRequests.every(request => request.authorization === "Bearer xoxb-test-token")).toBe(true);
		const offHost = requests.filter(
			request => request.url.startsWith("https://cdn.example/") || request.url.startsWith("https://remote.example/"),
		);
		expect(offHost.length).toBe(2);
		expect(offHost.every(request => request.authorization === null)).toBe(true);
	});

	test("keeps remote URLs when attachment storage is not configured and reports size failures", async () => {
		const seen: InboundMessage[] = [];
		await receiveSlackEvent(
			{
				type: "message",
				channel: "D1",
				channel_type: "im",
				user: "UALICE",
				text: "",
				ts: "1700000014.000100",
				files: [
					{
						name: "doc.pdf",
						mimetype: "application/pdf",
						url_private: "https://files.slack.com/files-pri/T-F/doc.pdf",
					},
				],
			},
			{ onMessage: message => seen.push(message), botUserId: "UBOT" },
		);
		expect(seen[0]!.attachments?.[0]).toMatchObject({
			kind: "file",
			name: "doc.pdf",
			url: "https://files.slack.com/files-pri/T-F/doc.pdf",
			mime: "application/pdf",
		});

		const dir = await inbox();
		const customFetch = (async () =>
			new Response(new Uint8Array([1, 2, 3]), {
				headers: { "content-type": "image/png", "content-length": "3" },
			})) as unknown as typeof globalThis.fetch;
		await receiveSlackEvent(
			{
				type: "message",
				channel: "D1",
				channel_type: "im",
				user: "UALICE",
				text: "",
				ts: "1700000015.000100",
				files: [
					{
						name: "big.png",
						mimetype: "image/png",
						url_private: "https://files.slack.com/files-pri/T-F/big.png",
					},
				],
			},
			{
				onMessage: message => seen.push(message),
				botUserId: "UBOT",
				attachmentDir: dir,
				maxAttachmentBytes: 2,
				fetch: customFetch,
			},
		);
		const attachment = seen[1]!.attachments?.[0];
		expect(attachment?.error).toContain("exceeds 2 bytes");
		expect(attachment?.path).toBeUndefined();
	});

	test("normalizes membership only for the bound bot", () => {
		const events: ChannelMembershipEvent[] = [];
		expect(
			receiveSlackMembership(
				{
					type: "member_joined_channel",
					channel: "C1",
					channel_type: "group",
					user: "UBOT",
					ts: "1700000016.000100",
				},
				{ botUserId: "UBOT", onMembership: event => events.push(event) },
			),
		).toBe(true);
		expect(
			receiveSlackMembership(
				{
					type: "member_joined_channel",
					channel: "C1",
					user: "UOTHER",
					ts: "1700000016.000200",
				},
				{ botUserId: "UBOT", onMembership: event => events.push(event) },
			),
		).toBe(false);
		expect(events).toEqual([
			{
				conversationId: "C1",
				kind: "channel",
				change: "joined",
				memberId: "UBOT",
				self: true,
				ts: 1_700_000_016_000,
			},
		]);
	});
});

describe("Slack history and thread context", () => {
	test("fetchSlackThreadContext sorts, excludes the current message, and degrades explicitly", async () => {
		const api = new SlackWebApi({
			token: "xoxb-test-token",
			baseUrl: API_BASE,
			fetch: slackFetch([], {
				"conversations.replies": () =>
					jsonResponse({
						ok: true,
						messages: [
							{
								type: "message",
								bot_id: "BBOT",
								text: "later bot reply",
								ts: "1700000002.000000",
							},
							{
								type: "message",
								user: "UALICE",
								text: "earlier question",
								ts: "1700000001.000000",
							},
							{
								type: "message",
								user: "UALICE",
								text: "current",
								ts: "1700000003.000000",
							},
						],
					}),
			}),
		});
		const result = await fetchSlackThreadContext(api, {
			channelId: "C1",
			threadTs: "1700000001.000000",
			messageId: "1700000003.000000",
		});
		expect(result?.kind).toBe("thread");
		if (!result || result.kind !== "thread") throw new Error("expected thread context");
		expect(result.messages.map(message => message.text)).toEqual(["earlier question", "later bot reply"]);
		expect(result.messages[1]).toMatchObject({ botId: "BBOT", senderType: "bot" });

		const failing = new SlackWebApi({
			token: "xoxb-test-token",
			baseUrl: API_BASE,
			fetch: slackFetch([], {
				"conversations.replies": () => jsonResponse({ ok: false, error: "missing_scope" }),
			}),
		});
		const unavailable = await fetchSlackThreadContext(failing, {
			channelId: "C1",
			threadTs: "1700000001.000000",
		});
		expect(unavailable).toEqual({
			kind: "unavailable",
			reason: "Slack conversations.replies failed: missing_scope",
		});
	});

	test("fetchSlackConversationHistory orders, excludes current, and respects the char budget", async () => {
		const calls: SlackCall[] = [];
		const api = new SlackWebApi({
			token: "xoxb-test-token",
			baseUrl: API_BASE,
			fetch: slackFetch(calls, {
				"conversations.history": () =>
					jsonResponse({
						ok: true,
						messages: [
							{ type: "message", user: "UBOB", text: "newest earlier", ts: "1700000002.000000" },
							{ type: "message", user: "UALICE", text: "oldest earlier", ts: "1700000001.000000" },
							{ type: "message", user: "UALICE", text: "current", ts: "1700000003.000000" },
						],
					}),
			}),
		});
		const result = await fetchSlackConversationHistory(api, {
			channelId: "C1",
			messageId: "1700000003.000000",
		});
		expect(result.kind).toBe("history");
		if (result.kind !== "history") throw new Error("expected history");
		expect(result.messages.map(message => message.text)).toEqual(["oldest earlier", "newest earlier"]);
		expect(calls[0]!.params.get("channel")).toBe("C1");

		const bounded = await fetchSlackConversationHistory(
			api,
			{ channelId: "C1", messageId: "1700000003.000000" },
			{ maxChars: 50 },
		);
		if (bounded.kind !== "history") throw new Error("expected history");
		expect(bounded.messages.map(message => message.text)).toEqual(["newest earlier"]);
	});

	test("receiveSlackEvent injects fetched channel history once for non-thread messages", async () => {
		const seen: InboundMessage[] = [];
		const historyRefs: string[] = [];
		await receiveSlackEvent(
			{
				type: "message",
				channel: "C1",
				channel_type: "channel",
				user: "UALICE",
				text: "<@UBOT> hello",
				ts: "1700000020.000100",
			},
			{
				onMessage: message => seen.push(message),
				botUserId: "UBOT",
				botId: "BBOT",
				fetchHistory: async ref => {
					historyRefs.push(ref.channelId);
					return {
						kind: "history",
						messages: [
							{
								messageId: "1700000019.000001",
								userId: "UBOB",
								senderType: "user",
								text: "previous line",
								createdAt: 1_700_000_019_000,
							},
						],
					};
				},
			},
		);
		expect(historyRefs).toEqual(["C1"]);
		expect(seen[0]!.replyContext).toContain("[recent channel history: 1 earlier message(s)]");
		expect(seen[0]!.replyContext).toContain("previous line");

		await receiveSlackEvent(
			{
				type: "message",
				channel: "D1",
				channel_type: "im",
				user: "UALICE",
				text: "dm",
				ts: "1700000021.000100",
			},
			{
				onMessage: message => seen.push(message),
				botUserId: "UBOT",
				fetchHistory: async ref => {
					historyRefs.push(ref.channelId);
					return { kind: "history", messages: [] };
				},
			},
		);
		expect(historyRefs).toEqual(["C1"]);
	});
});

describe("Slack outbound messages and files", () => {
	test("sends chat.postMessage with thread_ts and splits long text within 40k", async () => {
		const calls: SlackCall[] = [];
		const api = new SlackWebApi({
			token: "xoxb-test-token",
			baseUrl: API_BASE,
			fetch: slackFetch(calls, defaultHandlers()),
		});
		await sendSlackText(api, "C1", "hello", { threadId: "1700000001.000001" });
		expect(calls).toHaveLength(1);
		expect(calls[0]!.method).toBe("chat.postMessage");
		expect(calls[0]!.token).toBe("xoxb-test-token");
		expect(calls[0]!.params.get("channel")).toBe("C1");
		expect(calls[0]!.params.get("text")).toBe("hello");
		expect(calls[0]!.params.get("thread_ts")).toBe("1700000001.000001");

		await sendSlackText(api, "C1", "reply", { replyToMessageId: "1700000002.000001" });
		expect(calls[1]!.params.get("thread_ts")).toBe("1700000002.000001");

		await sendSlackText(api, "C1", "a".repeat(40_001), { threadId: "1700000001.000001" });
		expect(calls).toHaveLength(4);
		expect(calls[2]!.params.get("text")?.length).toBe(40_000);
		expect(calls[3]!.params.get("text")).toBe("a");
		expect(calls[3]!.params.get("thread_ts")).toBe("1700000001.000001");
	});

	test("retries 429 with Retry-After and surfaces API errors without leaking tokens", async () => {
		const calls: SlackCall[] = [];
		const sleeps: number[] = [];
		let attempt = 0;
		const api = new SlackWebApi({
			token: "xoxb-test-token",
			baseUrl: API_BASE,
			sleep: async ms => {
				sleeps.push(ms);
			},
			fetch: slackFetch(calls, {
				"chat.postMessage": () => {
					attempt += 1;
					if (attempt === 1) {
						return new Response(JSON.stringify({ ok: false, error: "ratelimited" }), {
							status: 429,
							headers: { "content-type": "application/json", "retry-after": "0" },
						});
					}
					return jsonResponse({ ok: true, ts: "1700000100.000900" });
				},
			}),
		});
		await sendSlackText(api, "C1", "retry me");
		expect(calls).toHaveLength(2);
		expect(sleeps).toEqual([100]);

		const rejecting = new SlackWebApi({
			token: "xoxb-secret-token",
			baseUrl: API_BASE,
			fetch: slackFetch([], {
				"chat.postMessage": () => jsonResponse({ ok: false, error: "channel_not_found" }),
			}),
		});
		let errorMessage = "";
		try {
			await sendSlackText(rejecting, "C1", "fail");
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : String(error);
		}
		expect(errorMessage).toBe("Slack chat.postMessage failed: channel_not_found");
		expect(errorMessage).not.toContain("xoxb-secret-token");
	});

	test("uploads files/images with files.getUploadURLExternal + upload + completeUploadExternal", async () => {
		const calls: SlackCall[] = [];
		const uploadCalls: Array<{ url: string; contentType: string | null; bytes: number }> = [];
		const handlers: Record<string, SlackHandler> = {
			"files.getUploadURLExternal": params =>
				jsonResponse({
					ok: true,
					upload_url: `https://files.slack.com/upload/v1/${params.get("filename")}`,
					file_id: "F123",
				}),
			"files.completeUploadExternal": () => jsonResponse({ ok: true, files: [{ id: "F123" }] }),
			"*": (_params, init) => {
				const body = init.body;
				uploadCalls.push({
					url: "https://files.slack.com/upload/v1/report.txt",
					contentType: new Headers(init.headers).get("content-type"),
					bytes: body instanceof Uint8Array ? body.byteLength : 0,
				});
				return new Response("OK - 3", { status: 200 });
			},
		};
		const api = new SlackWebApi({
			token: "xoxb-test-token",
			baseUrl: API_BASE,
			fetch: slackFetch(calls, handlers),
		});
		await sendSlackFile(
			api,
			"C1",
			{ data: new Uint8Array([9, 8, 7]), name: "report.txt", mime: "text/plain" },
			{ caption: "here is the report", threadId: "1700000001.000001" },
		);
		const start = calls.find(call => call.method === "files.getUploadURLExternal");
		expect(start?.params.get("filename")).toBe("report.txt");
		expect(start?.params.get("length")).toBe("3");
		expect(uploadCalls).toEqual([
			{
				url: "https://files.slack.com/upload/v1/report.txt",
				contentType: "application/octet-stream",
				bytes: 3,
			},
		]);
		const complete = calls.find(call => call.method === "files.completeUploadExternal");
		expect(JSON.parse(complete?.params.get("files") ?? "[]")).toEqual([{ id: "F123", title: "report.txt" }]);
		expect(complete?.params.get("channel_id")).toBe("C1");
		expect(complete?.params.get("initial_comment")).toBe("here is the report");
		expect(complete?.params.get("thread_ts")).toBe("1700000001.000001");
	});

	test("SlackChannel sendImage/sendFile use the same upload flow", async () => {
		const calls: SlackCall[] = [];
		const handlers = defaultHandlers();
		handlers["files.getUploadURLExternal"] = params =>
			jsonResponse({
				ok: true,
				upload_url: `https://files.slack.com/upload/v1/${params.get("filename")}`,
				file_id: "F9",
			});
		handlers["files.completeUploadExternal"] = () => jsonResponse({ ok: true });
		handlers["https://files.slack.com/upload/v1/image.png"] = () => new Response("OK - 2", { status: 200 });
		const sockets: FakeSocket[] = [];
		const channel = new SlackChannel(channelOptions(calls, sockets, { onMessage: () => {} }, handlers));
		await channel.sendImage("C1", { data: new Uint8Array([1, 2]), mime: "image/png" }, "caption");
		const start = calls.find(call => call.method === "files.getUploadURLExternal");
		expect(start?.params.get("filename")).toBe("image.png");
		const complete = calls.find(call => call.method === "files.completeUploadExternal");
		expect(complete?.params.get("initial_comment")).toBe("caption");
		expect(complete?.params.get("channel_id")).toBe("C1");
	});
});

describe("Slack identity and discovery", () => {
	test("getIdentity reads auth.test once and exposes the bot team", async () => {
		const calls: SlackCall[] = [];
		const api = new SlackWebApi({
			token: "xoxb-test-token",
			baseUrl: API_BASE,
			fetch: slackFetch(calls, defaultHandlers()),
		});
		const first = await api.authTest();
		expect(first).toMatchObject({ ok: true, user_id: "UBOT", bot_id: "BBOT" });
		expect(calls).toHaveLength(1);

		const sockets: FakeSocket[] = [];
		const channel = new SlackChannel(channelOptions(calls, sockets, { onMessage: () => {} }));
		const identity = await channel.getIdentity();
		expect(identity).toMatchObject({
			id: "UBOT",
			idType: "user_id",
			isBot: true,
			platform: "slack",
			instanceId: "slack-main",
			userId: "UBOT",
			botId: "BBOT",
			username: "zeta-bot",
			name: "zeta-bot",
			teamId: "T1",
			teamName: "Acme",
		});
		await expect(channel.getIdentity()).resolves.toBe(identity);
		expect(calls.filter(call => call.method === "auth.test")).toHaveLength(2);
	});

	test("listConversations merges conversations.list + users.conversations with pagination", async () => {
		const calls: SlackCall[] = [];
		const handlers = defaultHandlers();
		handlers["conversations.list"] = params => {
			if (params.get("cursor") === "page-2") {
				return jsonResponse({
					ok: true,
					channels: [{ id: "G2", name: "secret", is_private: true, is_member: false }],
					response_metadata: { next_cursor: "" },
				});
			}
			return jsonResponse({
				ok: true,
				channels: [
					{
						id: "C1",
						name: "general",
						is_channel: true,
						is_member: true,
						num_members: 12,
						context_team_id: "T1",
					},
					{ id: "C2", name: "shared", is_channel: true, is_ext_shared: true },
				],
				response_metadata: { next_cursor: "page-2" },
			});
		};
		handlers["users.conversations"] = () =>
			jsonResponse({
				ok: true,
				channels: [
					{ id: "D1", is_im: true, user: "UALICE" },
					{ id: "G3", is_mpim: true, name: "mpdm-team-1", num_members: 3 },
					{ id: "C1", name: "general", is_channel: true },
				],
			});
		const sockets: FakeSocket[] = [];
		const channel = new SlackChannel(channelOptions(calls, sockets, { onMessage: () => {} }, handlers));
		const conversations = await channel.listConversations();
		expect(conversations.map(conversation => [conversation.id, conversation.kind])).toEqual([
			["C1", "channel"],
			["C2", "channel"],
			["G2", "channel"],
			["D1", "dm"],
			["G3", "group"],
		]);
		expect(conversations[0]).toMatchObject({
			title: "general",
			name: "general",
			external: false,
			memberCount: 12,
			isMember: true,
			teamId: "T1",
		});
		expect(conversations[1]!.external).toBe(true);
		expect(conversations[2]).toMatchObject({ isPrivate: true, isMember: false });
		expect(conversations[4]).toMatchObject({ title: "mpdm-team-1", memberCount: 3, external: false });
		expect(conversations[3]!.title).toBeUndefined();

		const listCalls = calls.filter(call => call.method === "conversations.list");
		expect(listCalls).toHaveLength(2);
		expect(listCalls[0]!.params.get("types")).toBe("public_channel,private_channel,mpim,im");
		expect(listCalls[0]!.params.get("exclude_archived")).toBe("true");
		expect(listCalls[0]!.params.has("include_num_members")).toBe(false);
		expect(listCalls[1]!.params.get("cursor")).toBe("page-2");
	});

	test("listConversations tolerates users.conversations failure and getConversation maps conversations.info", async () => {
		const calls: SlackCall[] = [];
		const handlers = defaultHandlers();
		handlers["conversations.list"] = () =>
			jsonResponse({ ok: true, channels: [{ id: "C1", name: "general", is_channel: true }] });
		handlers["users.conversations"] = () => jsonResponse({ ok: false, error: "missing_scope" });
		handlers["conversations.info"] = params => {
			if (params.get("channel") === "C1") {
				return jsonResponse({
					ok: true,
					channel: { id: "C1", name: "general", is_channel: true, num_members: 8, is_member: true },
				});
			}
			return jsonResponse({ ok: false, error: "channel_not_found" });
		};
		const sockets: FakeSocket[] = [];
		const channel = new SlackChannel(channelOptions(calls, sockets, { onMessage: () => {} }, handlers));
		expect((await channel.listConversations()).map(conversation => conversation.id)).toEqual(["C1"]);
		const conversation = await channel.getConversation("C1");
		expect(conversation).toMatchObject({
			id: "C1",
			kind: "channel",
			title: "general",
			memberCount: 8,
			external: false,
			isMember: true,
		});
		await expect(channel.getConversation("missing")).resolves.toBeUndefined();
		const infoCall = calls.find(call => call.method === "conversations.info");
		expect(infoCall?.params.get("channel")).toBe("C1");
		expect(infoCall?.params.get("include_num_members")).toBe("true");
	});
});

describe("Slack credential validation", () => {
	test("rejects wrong token prefixes before any network call", async () => {
		let called = false;
		const customFetch = (async () => {
			called = true;
			return jsonResponse({ ok: true });
		}) as unknown as typeof globalThis.fetch;
		await expect(
			validateSlackCredentials({ botToken: "xoxp-user", appToken: "xapp-app", customFetch }),
		).rejects.toThrow(/xoxb-/);
		await expect(
			validateSlackCredentials({ botToken: "xoxb-bot", appToken: "xoxb-wrong", customFetch }),
		).rejects.toThrow(/xapp-/);
		expect(called).toBe(false);
	});

	test("validates auth.test and apps.connections.open with the right tokens", async () => {
		const calls: SlackCall[] = [];
		const identity = await validateSlackCredentials({
			botToken: "xoxb-test-token",
			appToken: "xapp-test-token",
			baseUrl: API_BASE,
			customFetch: slackFetch(calls, defaultHandlers()),
		});
		expect(identity).toMatchObject({
			id: "UBOT",
			idType: "user_id",
			isBot: true,
			platform: "slack",
			userId: "UBOT",
			botId: "BBOT",
			teamId: "T1",
		});
		expect(calls.map(call => call.method)).toEqual(["auth.test", "apps.connections.open"]);
		expect(calls[0]!.token).toBe("xoxb-test-token");
		expect(calls[1]!.token).toBe("xapp-test-token");

		const failing = new SlackWebApi({
			token: "xapp-bad",
			baseUrl: API_BASE,
			fetch: slackFetch([], {
				"auth.test": () => authOk(),
				"apps.connections.open": () => jsonResponse({ ok: false, error: "invalid_auth" }),
			}),
		});
		await expect(failing.appsConnectionsOpen()).rejects.toThrow("Slack apps.connections.open failed: invalid_auth");
	});
});

describe("Slack OAuth token exchange and token validation helpers", () => {
	test("exchanges oauth.v2.access and extracts the bot and optional user grants", async () => {
		const calls: SlackCall[] = [];
		const grant = await exchangeSlackOAuthCode({
			code: "slack-code",
			clientId: "client-id",
			clientSecret: "client-secret",
			redirectUri: "http://127.0.0.1:43123/callback",
			baseUrl: API_BASE,
			customFetch: slackFetch(calls, {
				"oauth.v2.access": () =>
					jsonResponse({
						ok: true,
						access_token: "xoxb-bot-token",
						token_type: "bot",
						scope: "chat:write,channels:history",
						bot_user_id: "UBOT",
						app_id: "A123",
						team: { id: "T1", name: "Acme" },
						authed_user: { id: "U1", scope: "chat:write", access_token: "xoxp-user-token" },
					}),
			}),
		});
		expect(grant).toEqual({
			botToken: "xoxb-bot-token",
			botUserId: "UBOT",
			appId: "A123",
			teamId: "T1",
			teamName: "Acme",
			scopes: "chat:write,channels:history",
			userToken: "xoxp-user-token",
			userId: "U1",
			userScopes: "chat:write",
		});
		expect(calls).toHaveLength(1);
		expect(calls[0]!.url).toBe(`${API_BASE}/oauth.v2.access`);
		expect(calls[0]!.params.get("client_id")).toBe("client-id");
		expect(calls[0]!.params.get("client_secret")).toBe("client-secret");
		expect(calls[0]!.params.get("code")).toBe("slack-code");
		expect(calls[0]!.params.get("redirect_uri")).toBe("http://127.0.0.1:43123/callback");
		expect(calls[0]!.params.get("grant_type")).toBe("authorization_code");
		expect(calls[0]!.params.has("code_verifier")).toBe(false);
	});

	test("sends PKCE code_verifier without the client secret", async () => {
		const calls: SlackCall[] = [];
		await exchangeSlackOAuthCode({
			code: "slack-code",
			clientId: "client-id",
			codeVerifier: "pkce-verifier",
			baseUrl: API_BASE,
			customFetch: slackFetch(calls, {
				"oauth.v2.access": () => jsonResponse({ ok: true, access_token: "xoxb-bot-token" }),
			}),
		});
		expect(calls[0]!.params.get("code_verifier")).toBe("pkce-verifier");
		expect(calls[0]!.params.has("client_secret")).toBe(false);
	});

	test.each([
		{
			name: "Slack ok:false envelope",
			body: { ok: false, error: "invalid_code" },
			status: 200,
			pattern: /invalid_code/,
		},
		{
			name: "user-token-only response",
			body: { ok: true, authed_user: { access_token: "xoxp-user-token" } },
			status: 200,
			pattern: /only a user token/,
		},
		{
			name: "rotating bot token",
			body: { ok: true, access_token: "xoxe.xoxb-1-rotating" },
			status: 200,
			pattern: /rotating bot token/,
		},
		{
			name: "HTTP failure",
			body: { ok: false, error: "fatal_error" },
			status: 500,
			pattern: /fatal_error|HTTP 500/,
		},
	])("rejects $name without leaking the client secret", async ({ body, status, pattern }) => {
		const customFetch = (async () => jsonResponse(body, status)) as unknown as typeof globalThis.fetch;
		const error: unknown = await exchangeSlackOAuthCode({
			code: "slack-code",
			clientId: "client-id",
			clientSecret: "super-secret-client",
			baseUrl: API_BASE,
			customFetch,
		}).then(
			() => undefined,
			reason => reason,
		);
		expect(error).toBeInstanceOf(Error);
		const message = error instanceof Error ? error.message : String(error);
		expect(message).toMatch(pattern);
		expect(message).not.toContain("super-secret-client");
		expect(message).not.toContain("xoxb-bot-token");
		expect(message).not.toContain("xoxp-user-token");
	});

	test("validates bot and app tokens separately with prefix checks before network", async () => {
		let called = false;
		const customFetch = (async () => {
			called = true;
			return jsonResponse({ ok: true });
		}) as unknown as typeof globalThis.fetch;
		await expect(validateSlackBotToken({ botToken: "xoxp-user", customFetch })).rejects.toThrow(/xoxb-/);
		await expect(validateSlackAppToken({ appToken: "xoxb-wrong", customFetch })).rejects.toThrow(/xapp-/);
		expect(called).toBe(false);

		const calls: SlackCall[] = [];
		const handlers = defaultHandlers();
		const identity = await validateSlackBotToken({
			botToken: "xoxb-test-token",
			baseUrl: API_BASE,
			customFetch: slackFetch(calls, handlers),
		});
		expect(identity).toMatchObject({ id: "UBOT", userId: "UBOT", botId: "BBOT", teamId: "T1" });
		await validateSlackAppToken({
			appToken: "xapp-test-token",
			baseUrl: API_BASE,
			customFetch: slackFetch(calls, handlers),
		});
		expect(calls.map(call => call.method)).toEqual(["auth.test", "apps.connections.open"]);
	});
});

describe("Slack thread context via injected fetchers", () => {
	test("keeps explicit unavailable markers when the context fetcher fails", async () => {
		const seen: InboundMessage[] = [];
		await receiveSlackEvent(
			{
				type: "message",
				channel: "C1",
				channel_type: "channel",
				user: "UALICE",
				text: "<@UBOT> in thread",
				ts: "1700000030.000100",
				thread_ts: "1700000029.000001",
			},
			{
				onMessage: message => seen.push(message),
				botUserId: "UBOT",
				fetchContext: async (): Promise<SlackContextResult> => {
					throw new Error("network down");
				},
			},
		);
		expect(seen).toHaveLength(1);
		expect(seen[0]!.replyContext).toBe("[thread context unavailable: network down]");
	});
});
