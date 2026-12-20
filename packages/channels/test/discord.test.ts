import { afterEach, describe, expect, test, vi } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InboundMessage } from "../src/channel";
import { DiscordChannel } from "../src/discord";
import { FakeSocket, jsonResponse, tick } from "./helpers/fake-socket";

const intents = (1 << 0) | (1 << 9) | (1 << 12) | (1 << 15);

function socketFactory(sockets: FakeSocket[]) {
	return () => {
		const socket = new FakeSocket();
		sockets.push(socket);
		queueMicrotask(() => socket.open());
		return socket;
	};
}

function ready(socket: FakeSocket, botId = "bot-1", privateChannels: unknown[] = []): void {
	socket.receive({ op: 10, d: { heartbeat_interval: 45_000 } });
	socket.receive({
		op: 0,
		t: "READY",
		s: 1,
		d: {
			session_id: "session-1",
			user: { id: botId },
			resume_gateway_url: "wss://resume.example",
			private_channels: privateChannels,
		},
	});
}

/** Seed the channel cache the way Discord does after IDENTIFY. */
function guildCreate(
	socket: FakeSocket,
	channels: unknown[] = [{ id: "c1", type: 0, name: "general", guild_id: "g1" }],
	threads: unknown[] = [],
	guildId = "g1",
): void {
	socket.receive({ op: 0, t: "GUILD_CREATE", s: 2, d: { id: guildId, channels, threads } });
}

/** Route REST requests by URL; unmatched URLs return a 404 response. */
function restFetch(
	calls: string[],
	routes: Record<string, () => Response | Promise<Response>>,
): typeof globalThis.fetch {
	return (async (input: unknown) => {
		const url = String(input);
		calls.push(url);
		for (const [suffix, respond] of Object.entries(routes)) {
			if (url.endsWith(suffix)) return await respond();
		}
		return jsonResponse({ message: "not found" }, 404);
	}) as unknown as typeof globalThis.fetch;
}

describe("DiscordChannel", () => {
	afterEach(() => vi.restoreAllMocks());

	test("IDENTIFYs with the message-content intent and forwards a mentioned guild message", async () => {
		const sockets: FakeSocket[] = [];
		const seen: InboundMessage[] = [];
		const channel = new DiscordChannel({
			botToken: "token",
			gatewayUrl: "wss://gateway.test",
			onMessage: message => seen.push(message),
			createSocket: socketFactory(sockets),
			heartbeat: false,
			historyLimit: 0,
		});
		await channel.start();
		const socket = sockets[0]!;
		ready(socket);
		guildCreate(socket);

		const identify = socket.jsonSent().find(frame => frame.op === 2);
		expect(identify?.d).toMatchObject({ token: "token", intents });

		socket.receive({
			op: 0,
			t: "MESSAGE_CREATE",
			s: 2,
			d: {
				id: "m1",
				channel_id: "c1",
				guild_id: "g1",
				content: "<@bot-1> hello there",
				author: { id: "u1", username: "alice" },
				mentions: [{ id: "bot-1" }],
			},
		});
		await tick();

		expect(seen).toHaveLength(1);
		expect(seen[0]).toMatchObject({
			peer: "c1",
			chatType: "channel",
			chatName: "general",
			senderId: "u1",
			senderName: "alice",
			body: "hello there",
			messageId: "m1",
		});
		expect(seen[0]!.allowKeys).toEqual(["c1", "guild:g1"]);
		expect(channel.getHealth().state).toBe("ready");
		await channel.stop();
	});

	test("ignores guild messages without a mention or reply, and messages from bots", async () => {
		const sockets: FakeSocket[] = [];
		const seen: InboundMessage[] = [];
		const channel = new DiscordChannel({
			botToken: "token",
			onMessage: message => seen.push(message),
			createSocket: socketFactory(sockets),
			heartbeat: false,
			historyLimit: 0,
		});
		await channel.start();
		ready(sockets[0]!);
		guildCreate(sockets[0]!);

		const base = { channel_id: "c1", guild_id: "g1", content: "nothing to see" };
		sockets[0]!.receive({
			op: 0,
			t: "MESSAGE_CREATE",
			d: { ...base, id: "m1", author: { id: "u1" } },
		});
		sockets[0]!.receive({
			op: 0,
			t: "MESSAGE_CREATE",
			d: { ...base, id: "m2", author: { id: "b1", bot: true } },
		});
		await tick();
		expect(seen).toHaveLength(0);

		sockets[0]!.receive({
			op: 0,
			t: "MESSAGE_CREATE",
			d: {
				...base,
				id: "m3",
				content: "a reply",
				author: { id: "u1" },
				referenced_message: {
					author: { id: "bot-1", username: "zeta" },
					content: "the quoted line",
					timestamp: "2026-01-02T03:04:05.000Z",
				},
			},
		});
		await tick();
		expect(seen.map(message => message.messageId)).toEqual(["m3"]);
		expect(seen[0]!.replyContext).toContain("@zeta");
		expect(seen[0]!.replyContext).toContain("the quoted line");
		await channel.stop();
	});

	test("accepts DMs without a mention and downloads attachments with a size cap", async () => {
		const dir = await mkdtemp(join(tmpdir(), "zeta-discord-"));
		const sockets: FakeSocket[] = [];
		const seen: InboundMessage[] = [];
		const fetchImpl = async (): Promise<Response> =>
			new Response(new Uint8Array([1, 2, 3]), {
				status: 200,
				headers: { "content-length": "3", "content-type": "image/png" },
			});
		const channel = new DiscordChannel({
			botToken: "token",
			onMessage: message => seen.push(message),
			createSocket: socketFactory(sockets),
			heartbeat: false,
			attachmentDir: dir,
			maxAttachmentBytes: 100,
			customFetch: fetchImpl as unknown as typeof globalThis.fetch,
		});
		await channel.start();
		ready(sockets[0]!, "bot-1", [{ id: "dm-channel", type: 1 }]);

		sockets[0]!.receive({
			op: 0,
			t: "MESSAGE_CREATE",
			d: {
				id: "dm1",
				channel_id: "dm-channel",
				content: "",
				author: { id: "u2", username: "bob" },
				attachments: [{ filename: "pic.png", content_type: "image/png", url: "https://cdn.test/pic.png" }],
			},
		});
		for (let i = 0; i < 100 && seen.length === 0; i++) await tick(5);

		expect(seen).toHaveLength(1);
		expect(seen[0]!.chatType).toBe("dm");
		expect(seen[0]!.body).toBe("");
		const attachment = seen[0]!.attachments?.[0];
		expect(attachment?.kind).toBe("image");
		expect(attachment?.size).toBe(3);
		expect(await readFile(attachment!.path!)).toEqual(Buffer.from([1, 2, 3]));
		await channel.stop();
		await rm(dir, { recursive: true, force: true });
	});

	test("resolves threads from GUILD_CREATE and keeps the thread channel id as peer", async () => {
		const sockets: FakeSocket[] = [];
		const seen: InboundMessage[] = [];
		const channel = new DiscordChannel({
			botToken: "token",
			onMessage: message => seen.push(message),
			createSocket: socketFactory(sockets),
			heartbeat: false,
			historyLimit: 0,
		});
		await channel.start();
		ready(sockets[0]!);
		guildCreate(
			sockets[0]!,
			[{ id: "c1", type: 0, name: "general", guild_id: "g1" }],
			[{ id: "t1", type: 11, parent_id: "c1", name: "support", guild_id: "g1" }],
		);

		sockets[0]!.receive({
			op: 0,
			t: "MESSAGE_CREATE",
			s: 3,
			d: {
				id: "m1",
				channel_id: "t1",
				guild_id: "g1",
				content: "<@bot-1> in the thread",
				author: { id: "u1", username: "alice" },
				mentions: [{ id: "bot-1" }],
			},
		});
		await tick();

		expect(seen).toHaveLength(1);
		expect(seen[0]).toMatchObject({
			peer: "t1",
			chatType: "thread",
			chatName: "support",
			threadId: "t1",
			body: "in the thread",
		});
		expect(seen[0]!.allowKeys).toEqual(["t1", "guild:g1", "c1"]);
		await channel.stop();
	});

	test("labels thread history with the thread and parent names plus ids", async () => {
		const sockets: FakeSocket[] = [];
		const seen: InboundMessage[] = [];
		const calls: string[] = [];
		const channel = new DiscordChannel({
			botToken: "token",
			onMessage: message => seen.push(message),
			createSocket: socketFactory(sockets),
			heartbeat: false,
			customFetch: restFetch(calls, {
				"/channels/t1/messages?limit=50": () =>
					jsonResponse([{ id: "m0", content: "thread context", author: { id: "u2", username: "bob" } }]),
			}),
		});
		await channel.start();
		ready(sockets[0]!);
		guildCreate(
			sockets[0]!,
			[{ id: "c1", type: 0, name: "general", guild_id: "g1" }],
			[{ id: "t1", type: 11, parent_id: "c1", name: "support", guild_id: "g1" }],
		);

		sockets[0]!.receive({
			op: 0,
			t: "MESSAGE_CREATE",
			d: {
				id: "m1",
				channel_id: "t1",
				guild_id: "g1",
				content: "<@bot-1> thread question",
				author: { id: "u1" },
				mentions: [{ id: "bot-1" }],
			},
		});
		await tick(10);

		expect(seen[0]!.body).toContain("#general / #support (thread t1, parent c1)");
		expect(seen[0]!.body).toContain("- bob: thread context");
		expect(seen[0]!.body.endsWith("thread question")).toBe(true);
		expect(calls).toHaveLength(1);
		await channel.stop();
	});

	test("resolves an uncached thread with one channel lookup", async () => {
		const sockets: FakeSocket[] = [];
		const seen: InboundMessage[] = [];
		const calls: string[] = [];
		const channel = new DiscordChannel({
			botToken: "token",
			onMessage: message => seen.push(message),
			createSocket: socketFactory(sockets),
			heartbeat: false,
			historyLimit: 0,
			customFetch: restFetch(calls, {
				"/channels/t9": () => jsonResponse({ id: "t9", type: 11, parent_id: "c9", name: "lazy", guild_id: "g1" }),
			}),
		});
		await channel.start();
		ready(sockets[0]!);

		sockets[0]!.receive({
			op: 0,
			t: "MESSAGE_CREATE",
			d: {
				id: "m1",
				channel_id: "t9",
				guild_id: "g1",
				content: "<@bot-1> found a thread",
				author: { id: "u1" },
				mentions: [{ id: "bot-1" }],
			},
		});
		await tick(10);

		expect(seen[0]).toMatchObject({ peer: "t9", chatType: "thread", threadId: "t9" });
		expect(seen[0]!.allowKeys).toEqual(["t9", "guild:g1", "c9"]);
		expect(calls).toHaveLength(1);
		expect(calls[0]!.endsWith("/channels/t9")).toBe(true);
		await channel.stop();
	});

	test("injects one bounded history block on the first delivered message", async () => {
		const sockets: FakeSocket[] = [];
		const seen: InboundMessage[] = [];
		const calls: string[] = [];
		const channel = new DiscordChannel({
			botToken: "token",
			onMessage: message => seen.push(message),
			createSocket: socketFactory(sockets),
			heartbeat: false,
			customFetch: restFetch(calls, {
				"/channels/c1/messages?limit=50": () =>
					jsonResponse([
						{ id: "m3", content: "<@bot-1> latest question", author: { id: "u1", username: "alice" } },
						{ id: "m2", content: "earlier two", author: { id: "u2", username: "bob" } },
						{ id: "m1", content: "earlier one", author: { id: "u1", username: "alice" } },
					]),
			}),
		});
		await channel.start();
		ready(sockets[0]!);
		guildCreate(sockets[0]!);

		sockets[0]!.receive({
			op: 0,
			t: "MESSAGE_CREATE",
			d: {
				id: "m3",
				channel_id: "c1",
				guild_id: "g1",
				content: "<@bot-1> latest question",
				author: { id: "u1", username: "alice" },
				mentions: [{ id: "bot-1" }],
			},
		});
		await tick(10);

		const body = seen[0]!.body;
		expect(calls).toHaveLength(1);
		expect(calls[0]!.endsWith("/channels/c1/messages?limit=50")).toBe(true);
		expect(body).toContain("#general (channel c1)");
		expect(body).toContain("- alice: earlier one");
		expect(body).toContain("- bob: earlier two");
		expect(body.indexOf("- alice: earlier one")).toBeLessThan(body.indexOf("- bob: earlier two"));
		expect(body.split("latest question")).toHaveLength(2);
		expect(body.endsWith("latest question")).toBe(true);

		sockets[0]!.receive({
			op: 0,
			t: "MESSAGE_CREATE",
			d: {
				id: "m4",
				channel_id: "c1",
				guild_id: "g1",
				content: "<@bot-1> follow up",
				author: { id: "u1", username: "alice" },
				mentions: [{ id: "bot-1" }],
			},
		});
		await tick(10);

		expect(seen[1]!.body).toBe("follow up");
		expect(calls).toHaveLength(1);
		await channel.stop();
	});

	test("leaves the body unchanged when history is forbidden or unavailable", async () => {
		const sockets: FakeSocket[] = [];
		const seen: InboundMessage[] = [];
		const calls: string[] = [];
		const channel = new DiscordChannel({
			botToken: "token",
			onMessage: message => seen.push(message),
			createSocket: socketFactory(sockets),
			heartbeat: false,
			customFetch: restFetch(calls, {
				"/channels/c1/messages?limit=50": () => new Response("missing access", { status: 403 }),
			}),
		});
		await channel.start();
		ready(sockets[0]!);
		guildCreate(sockets[0]!);

		for (const id of ["m1", "m2"]) {
			sockets[0]!.receive({
				op: 0,
				t: "MESSAGE_CREATE",
				d: {
					id,
					channel_id: "c1",
					guild_id: "g1",
					content: `<@bot-1> message ${id}`,
					author: { id: "u1" },
					mentions: [{ id: "bot-1" }],
				},
			});
			await tick(10);
		}

		expect(seen.map(message => message.body)).toEqual(["message m1", "message m2"]);
		expect(calls).toHaveLength(1);
		await channel.stop();
	});

	test("does not backfill DMs by default", async () => {
		const sockets: FakeSocket[] = [];
		const seen: InboundMessage[] = [];
		const calls: string[] = [];
		const channel = new DiscordChannel({
			botToken: "token",
			onMessage: message => seen.push(message),
			createSocket: socketFactory(sockets),
			heartbeat: false,
			customFetch: restFetch(calls, {}),
		});
		await channel.start();
		ready(sockets[0]!, "bot-1", [{ id: "dm-channel", type: 1 }]);

		sockets[0]!.receive({
			op: 0,
			t: "MESSAGE_CREATE",
			d: { id: "dm1", channel_id: "dm-channel", content: "dm hi", author: { id: "u2" } },
		});
		await tick(10);

		expect(seen[0]!.body).toBe("dm hi");
		expect(calls).toHaveLength(0);
		await channel.stop();
	});

	test("getIdentity reads the bot user and includes the READY application id", async () => {
		const sockets: FakeSocket[] = [];
		const calls: string[] = [];
		const channel = new DiscordChannel({
			botToken: "token",
			onMessage: () => {},
			createSocket: socketFactory(sockets),
			heartbeat: false,
			customFetch: restFetch(calls, {
				"/users/@me": () => jsonResponse({ id: "bot-9", username: "zeta", global_name: "Zeta" }),
			}),
		});
		await channel.start();
		sockets[0]!.receive({ op: 10, d: { heartbeat_interval: 45_000 } });
		sockets[0]!.receive({
			op: 0,
			t: "READY",
			s: 1,
			d: { session_id: "session-1", user: { id: "bot-9" }, application: { id: "app-9" } },
		});

		await expect(channel.getIdentity()).resolves.toEqual({
			id: "bot-9",
			idType: "user_id",
			isBot: true,
			platform: "discord",
			instanceId: "discord",
			userId: "bot-9",
			username: "zeta",
			globalName: "Zeta",
			applicationId: "app-9",
		});
		expect(calls.filter(url => url.endsWith("/users/@me"))).toHaveLength(1);
		await channel.stop();
	});

	test("listConversations reports cached guild channels and threads with a bounded limit", async () => {
		const sockets: FakeSocket[] = [];
		const calls: string[] = [];
		const channel = new DiscordChannel({
			botToken: "token",
			onMessage: () => {},
			createSocket: socketFactory(sockets),
			heartbeat: false,
			customFetch: restFetch(calls, {}),
		});
		await channel.start();
		ready(sockets[0]!);
		guildCreate(
			sockets[0]!,
			[
				{ id: "cat", type: 4, name: "category", guild_id: "g1" },
				{ id: "c1", type: 0, name: "general", guild_id: "g1", parent_id: "cat" },
				{ id: "c2", type: 5, name: "announcements", guild_id: "g1" },
				{ id: "v1", type: 2, name: "voice", guild_id: "g1" },
			],
			[{ id: "t1", type: 11, parent_id: "c1", name: "support", guild_id: "g1" }],
		);

		await expect(channel.listConversations()).resolves.toEqual([
			{
				id: "c1",
				kind: "channel",
				external: false,
				guildId: "g1",
				channelId: "c1",
				surface: "text",
				name: "general",
				title: "general",
				parentId: "cat",
				isThread: false,
			},
			{
				id: "c2",
				kind: "channel",
				external: false,
				guildId: "g1",
				channelId: "c2",
				surface: "announcement",
				name: "announcements",
				title: "announcements",
				isThread: false,
			},
			{
				id: "v1",
				kind: "channel",
				external: false,
				guildId: "g1",
				channelId: "v1",
				surface: "voice",
				name: "voice",
				title: "voice",
				isThread: false,
			},
			{
				id: "t1",
				kind: "thread",
				external: false,
				guildId: "g1",
				channelId: "t1",
				surface: "thread",
				name: "support",
				title: "support",
				parentId: "c1",
				isThread: true,
			},
		]);
		await expect(channel.listConversations({ limit: 2 })).resolves.toHaveLength(2);
		await expect(channel.listConversations({ guildId: "other" })).resolves.toEqual([]);
		expect(calls).toHaveLength(0);
		await channel.stop();
	});

	test("listConversations bounds metadata refreshes for partial channel events", async () => {
		const sockets: FakeSocket[] = [];
		const calls: string[] = [];
		const channel = new DiscordChannel({
			botToken: "token",
			onMessage: () => {},
			createSocket: socketFactory(sockets),
			heartbeat: false,
			customFetch: restFetch(calls, {
				"/channels/u1": () => jsonResponse({ id: "u1", type: 0, name: "one", guild_id: "g1" }),
				"/channels/u2": () => jsonResponse({ id: "u2", type: 0, name: "two", guild_id: "g1" }),
				"/channels/u3": () => jsonResponse({ id: "u3", type: 0, name: "three", guild_id: "g1" }),
			}),
		});
		await channel.start();
		ready(sockets[0]!);
		for (const id of ["u1", "u2", "u3"]) {
			sockets[0]!.receive({ op: 0, t: "CHANNEL_CREATE", s: 2, d: { id, guild_id: "g1" } });
		}

		const limited = await channel.listConversations({ limit: 1 });
		expect(limited.map(item => item.channelId)).toEqual(["u1"]);
		expect(calls.length).toBeLessThanOrEqual(1);

		const complete = await channel.listConversations();
		expect(complete.map(item => [item.channelId, item.surface, item.name])).toEqual([
			["u1", "text", "one"],
			["u2", "text", "two"],
			["u3", "text", "three"],
		]);
		expect(calls.length).toBeLessThanOrEqual(3);
		await channel.stop();
	});

	test("classifies a type-1 direct channel as a dm and resolves it once", async () => {
		const sockets: FakeSocket[] = [];
		const seen: InboundMessage[] = [];
		const calls: string[] = [];
		const channel = new DiscordChannel({
			botToken: "token",
			onMessage: message => seen.push(message),
			createSocket: socketFactory(sockets),
			heartbeat: false,
			historyLimit: 0,
			customFetch: restFetch(calls, {
				"/channels/dm-1": () => jsonResponse({ id: "dm-1", type: 1 }),
			}),
		});
		await channel.start();
		ready(sockets[0]!);

		for (const id of ["dm-m1", "dm-m2"]) {
			sockets[0]!.receive({
				op: 0,
				t: "MESSAGE_CREATE",
				d: { id, channel_id: "dm-1", content: `hello ${id}`, author: { id: "u2", username: "bob" } },
			});
		}
		await tick(10);

		expect(seen).toHaveLength(2);
		expect(seen[0]).toMatchObject({
			peer: "dm-1",
			chatType: "dm",
			senderId: "u2",
			senderName: "bob",
			body: "hello dm-m1",
		});
		expect(seen[0]!.allowKeys).toEqual(["dm-1"]);
		expect(seen[1]!.chatType).toBe("dm");
		expect(calls.filter(url => url.endsWith("/channels/dm-1"))).toHaveLength(1);
		await channel.stop();
	});

	test("keeps a type-3 group DM explicit with sender identity and a group allow key", async () => {
		const sockets: FakeSocket[] = [];
		const seen: InboundMessage[] = [];
		const calls: string[] = [];
		const channel = new DiscordChannel({
			botToken: "token",
			onMessage: message => seen.push(message),
			createSocket: socketFactory(sockets),
			heartbeat: false,
			historyLimit: 0,
			customFetch: restFetch(calls, {
				"/channels/gdm-1": () => jsonResponse({ id: "gdm-1", type: 3, recipients: [{ id: "u2" }, { id: "u3" }] }),
			}),
		});
		await channel.start();
		ready(sockets[0]!);

		sockets[0]!.receive({
			op: 0,
			t: "MESSAGE_CREATE",
			d: {
				id: "g1",
				channel_id: "gdm-1",
				content: "<@bot-1> group hello",
				author: { id: "u2", username: "bob" },
				mentions: [{ id: "bot-1" }],
			},
		});
		sockets[0]!.receive({
			op: 0,
			t: "MESSAGE_CREATE",
			d: {
				id: "g2",
				channel_id: "gdm-1",
				content: "<@bot-1> group hi",
				author: { id: "u3", username: "carol", global_name: "Carol G" },
				mentions: [{ id: "bot-1" }, { id: "u4", username: "dave" }],
			},
		});
		await tick(10);

		expect(seen).toHaveLength(2);
		expect(seen[0]).toMatchObject({
			peer: "gdm-1",
			chatType: "group",
			senderId: "u2",
			senderName: "bob",
			body: "group hello",
		});
		expect(seen[1]).toMatchObject({ chatType: "group", senderId: "u3", senderName: "Carol G" });
		expect(seen[0]!.allowKeys).toEqual(["group:gdm-1"]);
		expect(seen[1]!.allowKeys).toEqual(["group:gdm-1"]);
		expect(seen[1]!.mentions).toEqual([
			{ id: "bot-1", type: "user" },
			{ id: "u4", name: "dave", type: "user" },
		]);
		expect(calls.filter(url => url.endsWith("/channels/gdm-1"))).toHaveLength(1);
		await channel.stop();
	});

	test("accepts plain control commands without a mention but not command-like prose", async () => {
		const sockets: FakeSocket[] = [];
		const seen: InboundMessage[] = [];
		const calls: string[] = [];
		const channel = new DiscordChannel({
			botToken: "token",
			onMessage: message => seen.push(message),
			createSocket: socketFactory(sockets),
			heartbeat: false,
			customFetch: restFetch(calls, {}),
		});
		await channel.start();
		ready(sockets[0]!);
		guildCreate(sockets[0]!);

		const contents = [
			"!workspace list",
			"!status",
			"!session use 01-00002",
			"!model",
			"！status",
			"!status please explain",
			"!planning a trip",
			"plain prose",
		];
		for (const [index, content] of contents.entries()) {
			sockets[0]!.receive({
				op: 0,
				t: "MESSAGE_CREATE",
				d: { id: `m${index}`, channel_id: "c1", guild_id: "g1", content, author: { id: "u1" } },
			});
		}
		await tick(10);

		expect(seen.map(message => message.body)).toEqual([
			"!workspace list",
			"!status",
			"!session use 01-00002",
			"!model",
			"！status",
		]);
		expect(calls).toHaveLength(0);
		await channel.stop();
	});

	test("stops reconnecting and reports the missing MESSAGE_CONTENT intent", async () => {
		const sockets: FakeSocket[] = [];
		const channel = new DiscordChannel({
			botToken: "token",
			onMessage: () => {},
			createSocket: socketFactory(sockets),
			heartbeat: false,
			sleep: async () => {},
			maxReconnectAttempts: 2,
		});
		await channel.start();
		sockets[0]!.close(4014, "disallowed intent");
		await tick(5);

		expect(sockets).toHaveLength(1);
		expect(channel.getHealth()).toMatchObject({
			state: "auth-failed",
			detail: "MESSAGE_CONTENT intent is not enabled for this bot",
		});
		await channel.stop();
	});

	test("sendText splits at 2000 chars and references the replied-to message", async () => {
		const sockets: FakeSocket[] = [];
		const calls: Array<{ url: string; body: unknown }> = [];
		const fetchImpl = async (input: unknown, init?: unknown): Promise<Response> => {
			const request = init as RequestInit | undefined;
			calls.push({
				url: String(input),
				body: typeof request?.body === "string" ? JSON.parse(request.body) : undefined,
			});
			return jsonResponse({ id: "sent" });
		};
		const channel = new DiscordChannel({
			botToken: "token",
			apiBase: "https://api.test/v10",
			onMessage: () => {},
			createSocket: socketFactory(sockets),
			heartbeat: false,
			customFetch: fetchImpl as unknown as typeof globalThis.fetch,
		});
		await channel.start();
		await channel.sendText("c1", "x".repeat(2_100), { replyToMessageId: "orig" });
		await channel.stop();

		expect(calls).toHaveLength(2);
		expect(calls[0]!.url).toBe("https://api.test/v10/channels/c1/messages");
		expect(calls[0]!.body).toMatchObject({ message_reference: { message_id: "orig" } });
		expect((calls[0]!.body as { content: string }).content).toHaveLength(2_000);
		expect(calls[1]!.body).not.toHaveProperty("message_reference");
	});

	test("reconnects with backoff after a non-fatal close", async () => {
		const sockets: FakeSocket[] = [];
		const channel = new DiscordChannel({
			botToken: "token",
			onMessage: () => {},
			createSocket: socketFactory(sockets),
			heartbeat: false,
			sleep: async () => {},
			random: () => 0.5,
			maxReconnectAttempts: 2,
		});
		await channel.start();
		ready(sockets[0]!);
		sockets[0]!.close(4000, "test");

		for (let i = 0; i < 20 && sockets.length < 2; i++) await tick(1);
		expect(sockets.length).toBe(2);
		await channel.stop();
	});

	test("stops reconnecting on a fatal auth close", async () => {
		const sockets: FakeSocket[] = [];
		const channel = new DiscordChannel({
			botToken: "bad",
			onMessage: () => {},
			createSocket: socketFactory(sockets),
			heartbeat: false,
			sleep: async () => {},
			maxReconnectAttempts: 2,
		});
		await channel.start();
		sockets[0]!.close(4004, "bad token");
		await tick(5);
		expect(sockets).toHaveLength(1);
		expect(channel.getHealth()).toMatchObject({ state: "auth-failed" });
		await channel.stop();
	});
});
