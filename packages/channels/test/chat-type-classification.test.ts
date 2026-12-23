/**
 * DM classification tables for the three bidirectional adapters:
 *
 * - only an explicit private surface is a DM (`p2p`/`private`, Telegram
 *   `private`, Discord type 1);
 * - missing/unknown/unresolved types are non-private (group mention/reply
 *   gate, never the private-DM memory scope);
 * - Discord READY private_channels (including type-3 group DMs) are cached.
 */
import { describe, expect, test } from "bun:test";
import type { InboundMessage } from "../src/channel";
import { DiscordChannel } from "../src/discord";
import { receiveFeishuMessage, type FeishuMessageEvent } from "../src/feishu";
import { classifyTelegramChatType, TelegramChannel } from "../src/telegram";
import { FakeSocket, jsonResponse, tick } from "./helpers/fake-socket";

function feishuEvent(patch: {
	chat_type?: string;
	content?: string;
	mentions?: NonNullable<NonNullable<FeishuMessageEvent["message"]>["mentions"]>;
}): FeishuMessageEvent {
	const message: NonNullable<FeishuMessageEvent["message"]> = {
		message_id: "om-1",
		chat_id: "oc-1",
		message_type: "text",
		content: JSON.stringify({ text: patch.content ?? "hello" }),
		...(patch.chat_type === undefined ? {} : { chat_type: patch.chat_type }),
		...(patch.mentions ? { mentions: patch.mentions } : {}),
	};
	return {
		message,
		sender: {
			sender_id: { open_id: "ou-sender" },
			sender_type: "user",
		},
	};
}

function feishuOptions(received: InboundMessage[]) {
	return {
		onMessage: (message: InboundMessage) => received.push(message),
		openResource: async () => {
			throw new Error("text must not request media");
		},
	};
}

describe("Feishu chat_type classification", () => {
	test("missing chat_type is non-private (mention gate) and never a dm", async () => {
		const received: InboundMessage[] = [];
		await receiveFeishuMessage(feishuEvent({ content: "no mention" }), feishuOptions(received));
		expect(received).toHaveLength(0);

		await receiveFeishuMessage(feishuEvent({ content: "hello", chat_type: undefined }), {
			...feishuOptions(received),
			groupMode: "all",
		});
		expect(received).toHaveLength(1);
		expect(received[0]!.chatType).toBe("group");
	});

	test("missing or unknown chat_type with a bot mention resolves as group", async () => {
		const received: InboundMessage[] = [];
		await receiveFeishuMessage(
			feishuEvent({
				content: "@_user_1 hello",
				mentions: [{ key: "@_user_1", id: { open_id: "ou-bot" }, name: "Zeta", mentioned_type: "bot" }],
			}),
			{ ...feishuOptions(received), botOpenId: "ou-bot" },
		);
		await receiveFeishuMessage(
			feishuEvent({
				content: "@_user_1 hello",
				chat_type: "topic_group",
				mentions: [{ key: "@_user_1", id: { open_id: "ou-bot" }, name: "Zeta", mentioned_type: "bot" }],
			}),
			{ ...feishuOptions(received), botOpenId: "ou-bot" },
		);
		expect(received.map(message => message.chatType)).toEqual(["group", "group"]);
	});

	test("explicit p2p stays a dm", async () => {
		const received: InboundMessage[] = [];
		await receiveFeishuMessage(feishuEvent({ content: "private hi", chat_type: "p2p" }), feishuOptions(received));
		expect(received[0]!.chatType).toBe("dm");
	});
});

describe("Telegram chat type classification", () => {
	test("only explicit private is dm; unknown/missing is non-private", () => {
		expect(classifyTelegramChatType("private")).toBe("dm");
		expect(classifyTelegramChatType("group")).toBe("group");
		expect(classifyTelegramChatType("supergroup")).toBe("group");
		expect(classifyTelegramChatType("channel")).toBe("channel");
		expect(classifyTelegramChatType("weird")).toBe("group");
		expect(classifyTelegramChatType(undefined)).toBe("group");
	});

	test("polled updates carry the classified chat type table", async () => {
		const seen: InboundMessage[] = [];
		const updates = [
			{ update_id: 1, message: { message_id: 1, chat: { id: 10, type: "private" }, from: { id: 1 }, text: "dm" } },
			{ update_id: 2, message: { message_id: 2, chat: { id: 20, type: "group" }, from: { id: 1 }, text: "group" } },
			{
				update_id: 3,
				message: { message_id: 3, chat: { id: 30, type: "supergroup" }, from: { id: 1 }, text: "super" },
			},
			{ update_id: 4, message: { message_id: 4, chat: { id: 40, type: "channel" }, from: { id: 1 }, text: "chan" } },
			{
				update_id: 5,
				message: { message_id: 5, chat: { id: 50, type: "unknown" }, from: { id: 1 }, text: "weird" },
			},
			{ update_id: 6, message: { message_id: 6, chat: { id: 60 }, from: { id: 1 }, text: "missing" } },
		];
		let call = 0;
		const customFetch = (async () => {
			call += 1;
			if (call === 1) return jsonResponse({ ok: true, result: updates });
			return new Response("unauthorized", { status: 401 });
		}) as unknown as typeof globalThis.fetch;
		const channel = new TelegramChannel({
			botToken: "token",
			onMessage: message => seen.push(message),
			customFetch,
		});
		await channel.start();
		for (let i = 0; i < 100 && seen.length < updates.length; i++) await tick(2);
		await channel.stop();
		expect(seen.map(message => message.chatType)).toEqual(["dm", "group", "group", "channel", "group", "group"]);
	});
});

describe("Discord direct classification", () => {
	function setup(options: { routes?: Record<string, () => Response> } = {}) {
		const sockets: FakeSocket[] = [];
		const seen: InboundMessage[] = [];
		const calls: string[] = [];
		const customFetch = (async (input: unknown) => {
			const url = String(input);
			calls.push(url);
			for (const [suffix, respond] of Object.entries(options.routes ?? {})) {
				if (url.endsWith(suffix)) return respond();
			}
			return jsonResponse({ message: "not found" }, 404);
		}) as unknown as typeof globalThis.fetch;
		const channel = new DiscordChannel({
			botToken: "token",
			onMessage: message => seen.push(message),
			createSocket: () => {
				const socket = new FakeSocket();
				sockets.push(socket);
				queueMicrotask(() => socket.open());
				return socket;
			},
			heartbeat: false,
			historyLimit: 0,
			customFetch,
		});
		return { channel, sockets, seen, calls };
	}

	function ready(socket: FakeSocket, privateChannels: unknown[]): void {
		socket.receive({ op: 10, d: { heartbeat_interval: 45_000 } });
		socket.receive({
			op: 0,
			t: "READY",
			s: 1,
			d: { session_id: "s1", user: { id: "bot-1" }, private_channels: privateChannels },
		});
	}

	test("unresolved direct lookup applies the group gate and never becomes dm", async () => {
		const { channel, sockets, seen, calls } = setup();
		await channel.start();
		ready(sockets[0]!, []);
		const socket = sockets[0]!;

		socket.receive({
			op: 0,
			t: "MESSAGE_CREATE",
			d: { id: "u1", channel_id: "dm-unknown", content: "no mention", author: { id: "u1" } },
		});
		await tick(10);
		expect(seen).toHaveLength(0);

		socket.receive({
			op: 0,
			t: "MESSAGE_CREATE",
			d: { id: "u2", channel_id: "dm-unknown", content: "<@bot-1> mentioned", author: { id: "u1" } },
		});
		await tick(10);
		expect(seen).toHaveLength(1);
		expect(seen[0]).toMatchObject({ peer: "dm-unknown", chatType: "group", body: "mentioned" });
		// The failed lookup is cached: one bounded attempt across both messages.
		expect(calls.filter(url => url.endsWith("/channels/dm-unknown"))).toHaveLength(1);
		await channel.stop();
	});

	test("caches READY private_channels: type 1 dm and type 3 group DM", async () => {
		const { channel, sockets, seen, calls } = setup({
			routes: {
				"/channels/gdm-1": () => jsonResponse({ id: "gdm-1", type: 3 }),
			},
		});
		await channel.start();
		ready(sockets[0]!, [
			{ id: "dm-1", type: 1 },
			{ id: "gdm-1", type: 3 },
		]);
		const socket = sockets[0]!;

		socket.receive({
			op: 0,
			t: "MESSAGE_CREATE",
			d: { id: "d1", channel_id: "dm-1", content: "dm hello", author: { id: "u1" } },
		});
		socket.receive({
			op: 0,
			t: "MESSAGE_CREATE",
			d: { id: "g1", channel_id: "gdm-1", content: "group no mention", author: { id: "u1" } },
		});
		socket.receive({
			op: 0,
			t: "MESSAGE_CREATE",
			d: { id: "g2", channel_id: "gdm-1", content: "<@bot-1> group hi", author: { id: "u2" } },
		});
		await tick(10);

		expect(seen).toHaveLength(2);
		expect(seen[0]).toMatchObject({ peer: "dm-1", chatType: "dm", body: "dm hello" });
		expect(seen[1]).toMatchObject({ peer: "gdm-1", chatType: "group", body: "group hi" });
		expect(seen[1]!.allowKeys).toEqual(["group:gdm-1"]);
		// Type 3 came from READY.private_channels; no GET /channels/gdm-1 is made.
		expect(calls.filter(url => url.endsWith("/channels/gdm-1"))).toHaveLength(0);
		await channel.stop();
	});
});
