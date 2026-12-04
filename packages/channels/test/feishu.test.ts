import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InboundMessage } from "../src/channel";
import {
	fetchFeishuThreadContext,
	receiveFeishuMessage,
	sendFeishuText,
	type FeishuContextRef,
	type FeishuInboundOptions,
	type FeishuMessageEvent,
	type FeishuSdkClient,
} from "../src/feishu";
import { inboundBody } from "../src/index";

const directories: string[] = [];
afterEach(async () => {
	await Promise.all(directories.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function inbox(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "zeta-feishu-"));
	directories.push(dir);
	return dir;
}

interface EventExtras {
	message?: Partial<NonNullable<FeishuMessageEvent["message"]>>;
	senderType?: string;
}

function event(type: string, content: unknown, extras: EventExtras = {}): FeishuMessageEvent {
	return {
		message: {
			message_id: "om-message-1",
			chat_id: "oc-chat-1",
			chat_type: "p2p",
			message_type: type,
			content: JSON.stringify(content),
			...extras.message,
		},
		sender: {
			sender_id: { open_id: "ou-sender", user_id: "user-fallback" },
			sender_type: extras.senderType ?? "user",
		},
	};
}

function groupEvent(type: string, content: unknown, extras: EventExtras = {}): FeishuMessageEvent {
	return event(type, content, {
		...extras,
		message: { chat_type: "group", ...extras.message },
	});
}

function response(...chunks: number[][]): Response {
	return new Response(
		new ReadableStream<Uint8Array>({
			// Separate chunks exercise the streaming cap rather than content-length alone.
			start(controller) {
				for (const chunk of chunks) controller.enqueue(new Uint8Array(chunk));
				controller.close();
			},
		}),
	);
}

function inboundOptions(received: InboundMessage[], extra: Partial<FeishuInboundOptions> = {}): FeishuInboundOptions {
	return {
		onMessage: message => received.push(message),
		openResource: async () => {
			throw new Error("text must not request media");
		},
		...extra,
	};
}

function sdkClient(handlers: {
	list?: (payload: unknown) => Promise<unknown> | unknown;
	get?: (payload: unknown) => Promise<unknown> | unknown;
	create?: (payload: unknown) => Promise<unknown> | unknown;
	reply?: (payload: unknown) => Promise<unknown> | unknown;
}): FeishuSdkClient {
	const message = {
		list: async (payload: unknown) => (await handlers.list?.(payload)) ?? { code: 0, data: { items: [] } },
		get: async (payload: unknown) => (await handlers.get?.(payload)) ?? { code: 0, data: { items: [] } },
		create: async (payload: unknown) =>
			(await handlers.create?.(payload)) ?? { code: 0, data: { message_id: "om-out" } },
		reply: async (payload: unknown) =>
			(await handlers.reply?.(payload)) ?? { code: 0, data: { message_id: "om-out" } },
	};
	return { im: { message } } as unknown as FeishuSdkClient;
}

describe("Feishu inbound events", () => {
	test("uses the platform message create_time as the inbound timestamp", async () => {
		const received: InboundMessage[] = [];
		const data = event("text", { text: "time check" });
		data.message!.create_time = "1609073151345";
		await receiveFeishuMessage(data, inboundOptions(received));
		expect(received[0]!.ts).toBe(1_609_073_151_345);
	});

	test("preserves multiline text and sender attribution while removing bot mention gaps", async () => {
		const received: InboundMessage[] = [];
		await receiveFeishuMessage(
			groupEvent("text", { text: "@_user_1  first line\nsecond line" }),
			inboundOptions(received, { groupMode: "all" }),
		);
		expect(received).toHaveLength(1);
		expect(received[0]).toMatchObject({
			peer: "oc-chat-1",
			chatType: "group",
			senderId: "ou-sender",
			messageId: "om-message-1",
			body: "first line\nsecond line",
		});
		expect(received[0]!.attachments).toBeUndefined();
	});

	test("preserves thread/root/parent ids, sender type and mention metadata", async () => {
		const received: InboundMessage[] = [];
		const data = groupEvent(
			"text",
			{ text: "@_user_1 hi @_user_2" },
			{
				message: {
					thread_id: "omt-thread-1",
					root_id: "om-root-1",
					parent_id: "om-parent-1",
					mentions: [
						{
							key: "@_user_1",
							id: { open_id: "ou-bot" },
							mentioned_type: "bot",
							name: "Zeta",
						},
						{
							key: "@_user_2",
							id: { open_id: "ou-alice" },
							mentioned_type: "user",
							name: "Alice",
						},
					],
				},
			},
		);
		await receiveFeishuMessage(data, inboundOptions(received, { botOpenId: "ou-bot" }));
		expect(received).toHaveLength(1);
		const message = received[0]!;
		expect(message.threadId).toBe("omt-thread-1");
		expect(message.rootMessageId).toBe("om-root-1");
		expect(message.replyToMessageId).toBe("om-parent-1");
		expect(message.senderType).toBe("user");
		expect(message.body).toBe("hi @Alice");
		expect(message.mentions).toEqual([
			{ key: "@_user_1", id: "ou-bot", idType: "open_id", name: "Zeta", type: "bot" },
			{ key: "@_user_2", id: "ou-alice", idType: "open_id", name: "Alice", type: "user" },
		]);
	});

	test("renders a rich post (including content_v2) and stores inline images", async () => {
		const dir = await inbox();
		const received: InboundMessage[] = [];
		const post = {
			zh_cn: {
				title: "Build report",
				content: [
					[
						{ tag: "text", text: "see " },
						{ tag: "a", text: "docs", href: "https://example.test/docs" },
						{ tag: "at", user_id: "ou-alice", user_name: "Alice" },
					],
					[{ tag: "img", image_key: "img-post-1" }],
				],
			},
		};
		const data = event("post", undefined, {
			message: { content: undefined, content_v2: JSON.stringify(post) },
		});
		await receiveFeishuMessage(
			data,
			inboundOptions(received, {
				attachmentDir: dir,
				openResource: async (messageId, fileKey, type) => {
					expect({ messageId, fileKey, type }).toEqual({
						messageId: "om-message-1",
						fileKey: "img-post-1",
						type: "image",
					});
					return response([9, 9]);
				},
			}),
		);
		const message = received[0]!;
		expect(message.body).toContain("Build report");
		expect(message.body).toContain("docs (https://example.test/docs)");
		expect(message.body).toContain("@Alice");
		expect(message.body).toContain("[image: img-post-1]");
		expect(message.attachments).toHaveLength(1);
		expect(message.attachments![0]).toMatchObject({ kind: "image", size: 2 });
		expect(inboundBody(message)).toContain(message.attachments![0]!.path!);
	});

	test("prefers post content_v2 markdown and resolves its mentions/images", async () => {
		const dir = await inbox();
		const received: InboundMessage[] = [];
		const post = {
			title: "V2 title",
			content: [[{ tag: "text", text: "legacy text" }]],
			content_v2: [
				[
					{
						tag: "md",
						text: '**hello** <at user_id="ou-alice"></at> ![img](img_v2_1)',
					},
				],
			],
		};
		await receiveFeishuMessage(
			event("post", post, {
				message: {
					mentions: [{ key: "@_user_1", id: { open_id: "ou-alice" }, mentioned_type: "user", name: "Alice" }],
				},
			}),
			inboundOptions(received, {
				attachmentDir: dir,
				openResource: async (messageId, fileKey, type) => {
					expect({ messageId, fileKey, type }).toEqual({
						messageId: "om-message-1",
						fileKey: "img_v2_1",
						type: "image",
					});
					return response([7]);
				},
			}),
		);
		const message = received[0]!;
		expect(message.body).toContain("**hello**");
		expect(message.body).toContain("@Alice");
		expect(message.body).toContain("[image: img_v2_1]");
		expect(message.body).not.toContain("legacy text");
		expect(message.attachments).toHaveLength(1);
		expect(message.attachments![0]).toMatchObject({ kind: "image", size: 1 });
	});

	test("resolves legacy post @_user_N placeholders from mentions", async () => {
		const received: InboundMessage[] = [];
		const post = {
			title: "",
			content: [
				[
					{ tag: "text", text: "hello " },
					{ tag: "at", user_id: "@_user_1", user_name: "" },
				],
			],
		};
		await receiveFeishuMessage(
			event("post", post, {
				message: {
					mentions: [{ key: "@_user_1", id: { open_id: "ou-alice" }, mentioned_type: "user", name: "Alice" }],
				},
			}),
			inboundOptions(received),
		);
		expect(received[0]!.body).toBe("hello @Alice");
	});

	test.each([
		["image", { image_key: "img-resource" }, "img-resource", "image"],
		["file", { file_key: "file-resource", file_name: "report.txt" }, "file-resource", "file"],
		["audio", { file_key: "audio-resource", file_name: "voice.ogg" }, "audio-resource", "audio"],
	] as const)("stores a %s-only message and delivers its readable local path", async (type, content, key, kind) => {
		const dir = await inbox();
		const received: InboundMessage[] = [];
		const requests: unknown[] = [];
		await receiveFeishuMessage(event(type, content), {
			attachmentDir: dir,
			onMessage: message => received.push(message),
			openResource: async (messageId, fileKey, resourceType, signal) => {
				requests.push({ messageId, fileKey, resourceType, aborted: signal.aborted });
				return response([1, 2], [3, 4]);
			},
		});
		const expectedResourceType = type === "image" ? "image" : "file";
		expect(requests).toEqual([
			{ messageId: "om-message-1", fileKey: key, resourceType: expectedResourceType, aborted: false },
		]);
		expect(received).toHaveLength(1);
		const message = received[0]!;
		expect(message.body).toBe("");
		expect(message.attachments).toHaveLength(1);
		const attachment = message.attachments![0]!;
		expect(attachment).toMatchObject({ kind, size: 4 });
		if (kind === "file" || kind === "audio") expect(attachment.name).toBeTruthy();
		expect(await readFile(attachment.path!)).toEqual(Buffer.from([1, 2, 3, 4]));
		expect(inboundBody(message)).toContain(attachment.path!);
	});

	test("reports an oversized stream without retaining a partial file", async () => {
		const dir = await inbox();
		const received: InboundMessage[] = [];
		await receiveFeishuMessage(event("file", { file_key: "file-resource", file_name: "large.bin" }), {
			attachmentDir: dir,
			maxAttachmentBytes: 3,
			onMessage: message => received.push(message),
			openResource: async () => response([1, 2], [3, 4]),
		});
		const message = received[0]!;
		expect(message.attachments![0]!.path).toBeUndefined();
		expect(message.attachments![0]!.error).toContain("exceeds 3 bytes");
		expect(await readdir(join(dir, "om-message-1"))).toEqual([]);
		expect(inboundBody(message)).toContain("unavailable:");
	});

	test("preserves failed media delivery as an unavailable attachment", async () => {
		const received: InboundMessage[] = [];
		await receiveFeishuMessage(event("image", { image_key: "img-resource" }), {
			attachmentDir: await inbox(),
			onMessage: message => received.push(message),
			openResource: async () => {
				throw new Error("resource permission denied");
			},
		});
		expect(received[0]!.attachments![0]).toMatchObject({ kind: "image", error: "resource permission denied" });
		expect(inboundBody(received[0]!)).toContain("resource permission denied");
	});

	test("reports missing resource identifiers instead of dropping the message", async () => {
		const received: InboundMessage[] = [];
		await receiveFeishuMessage(event("file", { file_name: "missing.txt" }), {
			onMessage: message => received.push(message),
			openResource: async () => {
				throw new Error("invalid resource must not be requested");
			},
		});
		expect(received[0]!.attachments![0]!.error).toContain("resource key");
	});

	test("reports disabled attachment storage without requesting the protected resource", async () => {
		const received: InboundMessage[] = [];
		await receiveFeishuMessage(event("image", { image_key: "img-resource" }), {
			onMessage: message => received.push(message),
			openResource: async () => {
				throw new Error("disabled storage must not request media");
			},
		});
		expect(received[0]!.attachments![0]!.error).toContain("storage is not configured");
	});

	test("keeps a readable marker for unsupported rich message types", async () => {
		const received: InboundMessage[] = [];
		await receiveFeishuMessage(event("interactive", { card: "not rendered" }), {
			onMessage: message => received.push(message),
			openResource: async () => {
				throw new Error("unsupported content must not request media");
			},
		});
		expect(received).toHaveLength(1);
		expect(received[0]!.body).toContain("Feishu interactive message");
		expect(received[0]!.body).toContain("content not rendered");
	});
});

describe("Feishu group receive policy", () => {
	test("defaults to @bot-only in groups", async () => {
		const received: InboundMessage[] = [];
		await receiveFeishuMessage(
			groupEvent("text", { text: "hello group" }),
			inboundOptions(received, { botOpenId: "ou-bot" }),
		);
		expect(received).toEqual([]);
	});

	test("delivers an unmentioned group message only in explicit all mode", async () => {
		const received: InboundMessage[] = [];
		await receiveFeishuMessage(
			groupEvent("text", { text: "hello group" }),
			inboundOptions(received, { botOpenId: "ou-bot", groupMode: "all" }),
		);
		expect(received).toHaveLength(1);
		expect(received[0]!.body).toBe("hello group");
	});

	test("accepts a group message that mentions the bot", async () => {
		const received: InboundMessage[] = [];
		await receiveFeishuMessage(
			groupEvent(
				"text",
				{ text: "@_user_1 hello" },
				{
					message: {
						mentions: [{ key: "@_user_1", id: { open_id: "ou-bot" }, mentioned_type: "bot", name: "Zeta" }],
					},
				},
			),
			inboundOptions(received, { botOpenId: "ou-bot" }),
		);
		expect(received).toHaveLength(1);
		expect(received[0]!.body).toBe("hello");
	});

	test("ignores bot-authored messages unless respondToBots is enabled", async () => {
		const data = groupEvent("text", { text: "from another bot" }, { senderType: "bot" });
		const ignored: InboundMessage[] = [];
		await receiveFeishuMessage(data, inboundOptions(ignored, { groupMode: "all" }));
		expect(ignored).toEqual([]);

		const accepted: InboundMessage[] = [];
		await receiveFeishuMessage(data, inboundOptions(accepted, { groupMode: "all", respondToBots: true }));
		expect(accepted).toHaveLength(1);
		expect(accepted[0]!.senderType).toBe("bot");
	});

	test("treats a reply to the bot as bot-directed in mention mode", async () => {
		const received: InboundMessage[] = [];
		const data = groupEvent(
			"text",
			{ text: "follow-up" },
			{
				message: { parent_id: "om-parent-1", root_id: "om-root-1" },
			},
		);
		await receiveFeishuMessage(
			data,
			inboundOptions(received, {
				botOpenId: "ou-bot",
				fetchContext: async () => ({
					kind: "quote",
					messages: [
						{
							messageId: "om-parent-1",
							senderId: "ou-bot",
							senderName: "Zeta",
							senderType: "bot",
							text: "the earlier answer",
						},
					],
				}),
			}),
		);
		expect(received).toHaveLength(1);
		expect(received[0]!.replyToMessageId).toBe("om-parent-1");
		expect(received[0]!.replyContext).toContain("the earlier answer");
	});
});

describe("Feishu quoted and thread context", () => {
	test("fetches bounded thread history (oldest first) and excludes the current message", async () => {
		const calls: unknown[] = [];
		const client = sdkClient({
			list: payload => {
				calls.push(payload);
				return {
					code: 0,
					data: {
						items: [
							{
								message_id: "om-current",
								msg_type: "text",
								body: { content: JSON.stringify({ text: "current" }) },
								sender: { id: "ou-sender", sender_type: "user" },
								create_time: "3000",
							},
							{
								message_id: "om-2",
								msg_type: "text",
								body: { content: JSON.stringify({ text: "second" }) },
								sender: { id: "ou-bot", sender_type: "bot", sender_name: "Zeta" },
								create_time: "2000",
							},
							{
								message_id: "om-1",
								msg_type: "text",
								body: { content: JSON.stringify({ text: "first" }) },
								sender: { id: "ou-sender", sender_type: "user", sender_name: "Alice" },
								create_time: "1000",
							},
						],
					},
				};
			},
		});
		const result = await fetchFeishuThreadContext(client, {
			chatId: "oc-chat-1",
			messageId: "om-current",
			threadId: "omt-thread-1",
		});
		expect(result).toBeDefined();
		expect(result!.kind).toBe("thread");
		if (result!.kind === "unavailable") throw new Error("expected thread context");
		expect(result!.messages.map(message => message.messageId)).toEqual(["om-1", "om-2"]);
		expect(result!.messages[1]).toMatchObject({ senderId: "ou-bot", senderType: "bot", text: "second" });
		expect(calls[0]).toMatchObject({
			params: {
				container_id_type: "thread",
				container_id: "omt-thread-1",
				sort_type: "ByCreateTimeDesc",
				page_size: 20,
				with_sender_name: true,
			},
		});
	});

	test("adds thread history to the prompt context", async () => {
		const received: InboundMessage[] = [];
		const client = sdkClient({
			list: () => ({
				code: 0,
				data: {
					items: [
						{
							message_id: "om-2",
							msg_type: "text",
							body: { content: JSON.stringify({ text: "latest earlier" }) },
							sender: { id: "ou-alice", sender_type: "user", sender_name: "Alice" },
							create_time: "2000",
						},
						{
							message_id: "om-1",
							msg_type: "text",
							body: { content: JSON.stringify({ text: "the root question" }) },
							sender: { id: "ou-alice", sender_type: "user", sender_name: "Alice" },
							create_time: "1000",
						},
					],
				},
			}),
		});
		const data = groupEvent(
			"text",
			{ text: "@_user_1 answer" },
			{
				message: {
					thread_id: "omt-thread-1",
					parent_id: "om-2",
					root_id: "om-1",
					mentions: [{ key: "@_user_1", id: { open_id: "ou-bot" }, mentioned_type: "bot", name: "Zeta" }],
				},
			},
		);
		await receiveFeishuMessage(
			data,
			inboundOptions(received, {
				botOpenId: "ou-bot",
				fetchContext: (ref: FeishuContextRef) => fetchFeishuThreadContext(client, ref),
			}),
		);
		const message = received[0]!;
		expect(message.threadId).toBe("omt-thread-1");
		expect(message.replyContext).toContain("[thread context: 2 earlier message(s)]");
		expect(message.replyContext).toContain("the root question");
		expect(message.replyContext).toContain("latest earlier");
		const prompt = inboundBody(message);
		expect(prompt.indexOf("the root question")).toBeLessThan(prompt.indexOf("answer"));
	});

	test("fetches the quoted message with im.message.get", async () => {
		const calls: unknown[] = [];
		const client = sdkClient({
			get: payload => {
				calls.push(payload);
				return {
					code: 0,
					data: {
						items: [
							{
								message_id: "om-parent-1",
								msg_type: "text",
								body: { content: JSON.stringify({ text: "quoted text" }) },
								sender: { id: "ou-alice", sender_type: "user", sender_name: "Alice" },
								create_time: "1500",
							},
						],
					},
				};
			},
		});
		const result = await fetchFeishuThreadContext(client, {
			chatId: "oc-chat-1",
			messageId: "om-current",
			parentId: "om-parent-1",
			rootId: "om-root-1",
		});
		expect(calls[0]).toEqual({
			path: { message_id: "om-parent-1" },
			params: { with_sender_name: true },
		});
		expect(result).toMatchObject({ kind: "quote" });
		if (result!.kind === "unavailable") throw new Error("expected quote context");
		expect(result!.messages[0]).toMatchObject({
			messageId: "om-parent-1",
			senderName: "Alice",
			text: "quoted text",
		});
	});

	test("keeps a clear marker when history fetching fails", async () => {
		const client = sdkClient({
			get: () => ({ code: 99991672, msg: "permission denied" }),
		});
		const received: InboundMessage[] = [];
		await receiveFeishuMessage(
			event(
				"text",
				{ text: "what did you mean?" },
				{
					message: { parent_id: "om-parent-1", root_id: "om-root-1" },
				},
			),
			inboundOptions(received, {
				fetchContext: (ref: FeishuContextRef) => fetchFeishuThreadContext(client, ref),
			}),
		);
		expect(received).toHaveLength(1);
		expect(received[0]!.body).toBe("what did you mean?");
		expect(received[0]!.replyContext).toContain("unavailable");
		expect(received[0]!.replyContext).toContain("permission denied");
		const prompt = inboundBody(received[0]!);
		expect(prompt).toContain("unavailable");
		expect(prompt).toContain("what did you mean?");
	});

	test("keeps a marker when the context fetcher throws", async () => {
		const received: InboundMessage[] = [];
		await receiveFeishuMessage(
			event("text", { text: "still here" }, { message: { parent_id: "om-parent-1" } }),
			inboundOptions(received, {
				fetchContext: async () => {
					throw new Error("network down");
				},
			}),
		);
		expect(received).toHaveLength(1);
		expect(received[0]!.replyContext).toContain("quoted message unavailable: network down");
	});
});

describe("Feishu outbound messages", () => {
	test("replies in-thread with a uuid when a reply target is known", async () => {
		const calls: unknown[] = [];
		const client = sdkClient({
			reply: payload => {
				calls.push(payload);
				return { code: 0, data: { message_id: "om-out" } };
			},
		});
		await sendFeishuText(client, "oc-chat-1", "thread answer", {
			replyToMessageId: "om-message-1",
			threadId: "omt-thread-1",
		});
		expect(calls).toHaveLength(1);
		const call = calls[0] as {
			path: { message_id: string };
			data: { content: string; msg_type: string; reply_in_thread: boolean; uuid: string };
		};
		expect(call.path).toEqual({ message_id: "om-message-1" });
		expect(call.data.msg_type).toBe("text");
		expect(JSON.parse(call.data.content)).toEqual({ text: "thread answer" });
		expect(call.data.reply_in_thread).toBe(true);
		expect(typeof call.data.uuid).toBe("string");
		expect(call.data.uuid.length).toBeGreaterThan(8);
	});

	test("keeps reply_in_thread false for a plain reply", async () => {
		const calls: unknown[] = [];
		const client = sdkClient({
			reply: payload => {
				calls.push(payload);
				return { code: 0, data: { message_id: "om-out" } };
			},
		});
		await sendFeishuText(client, "oc-chat-1", "plain reply", { replyToMessageId: "om-message-1" });
		const call = calls[0] as { data: { reply_in_thread: boolean } };
		expect(call.data.reply_in_thread).toBe(false);
	});

	test("uses im.message.create for non-replies", async () => {
		const creates: unknown[] = [];
		const replies: unknown[] = [];
		const client = sdkClient({
			create: payload => {
				creates.push(payload);
				return { code: 0, data: { message_id: "om-out" } };
			},
			reply: payload => {
				replies.push(payload);
				return { code: 0, data: { message_id: "om-out" } };
			},
		});
		await sendFeishuText(client, "oc-chat-1", "fresh message");
		expect(replies).toEqual([]);
		expect(creates).toHaveLength(1);
		expect(creates[0]).toMatchObject({
			params: { receive_id_type: "chat_id" },
			data: { receive_id: "oc-chat-1", msg_type: "text" },
		});
	});

	test("surfaces SDK error codes", async () => {
		const client = sdkClient({ reply: () => ({ code: 230002, msg: "message not found" }) });
		await expect(sendFeishuText(client, "oc-chat-1", "reply", { replyToMessageId: "om-missing" })).rejects.toThrow(
			"code=230002",
		);
	});
});
