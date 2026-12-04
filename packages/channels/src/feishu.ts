/**
 * Feishu / Lark channel — official `@larksuiteoapi/node-sdk` with the
 * WebSocket long-connection mode (no public webhook needed).
 *
 * Inbound: text, rich `post`, image/file/audio/video resources, quoted
 * messages and thread history. Media is stored in the instance attachment
 * inbox; unsupported message types keep a readable marker instead of being
 * dropped. The peer is the `chat_id` (works for both p2p chats and groups),
 * and replies go back with `receive_id_type: "chat_id"`.
 *
 * Group policy defaults to @bot-only. `groupMode: "all"` is explicit and
 * requires the app's `im:message.group_msg` permission; messages authored by
 * other bots are ignored unless `respondToBots` is enabled.
 *
 * Outbound: `im.message.reply` (with `reply_in_thread` + `uuid`) when a reply
 * target is known, `im.message.create` otherwise. `im.image.create` (message
 * type) + an image message for pictures. The SDK handles
 * `tenant_access_token` internally.
 */

import { randomUUID } from "node:crypto";
import { addAbortSignal, Readable } from "node:stream";
import * as Lark from "@larksuiteoapi/node-sdk";
import { logger } from "@linxiraos/pi-utils";
import { DEFAULT_ATTACHMENT_TIMEOUT_MS, storeAttachments, type AttachmentSource } from "./attachments";
import type {
	AttachmentKind,
	ChannelCapabilities,
	ChannelSendOptions,
	ChatChannel,
	ChatImage,
	InboundAttachment,
	InboundMention,
	InboundMessage,
} from "./channel";

export type FeishuInboundHandler = (message: InboundMessage) => void;

/** Default group behaviour: answer only when the bot is mentioned/replied to. */
export type FeishuGroupMode = "mention" | "all";

export interface FeishuChannelOptions {
	instanceId?: string;
	appId: string;
	appSecret: string;
	domain?: "feishu" | "lark";
	onMessage: FeishuInboundHandler;
	/** Inbound image/file inbox; absent storage is reported as an unavailable attachment. */
	attachmentDir?: string;
	maxAttachmentBytes?: number;
	/**
	 * Group receive policy. `"mention"` (default) ignores group messages that
	 * neither mention the bot nor reply to one. `"all"` answers every group
	 * message and requires the app permission `im:message.group_msg`.
	 */
	groupMode?: FeishuGroupMode;
	/** Deliver messages authored by other bots. Default false. */
	respondToBots?: boolean;
	/** Bot `open_id`; normally resolved from `/open-apis/bot/v3/info` on first use. */
	botOpenId?: string;
	/** Test seam: use an already-built SDK client for send/receive paths. */
	client?: Lark.Client;
}

/**
 * The SDK surface this adapter consumes. Narrowing it keeps mocked responses
 * in tests structurally identical to `Lark.Client` without a real connection.
 */
export type FeishuSdkClient = Pick<Lark.Client, "im">;

interface FeishuMentionEvent {
	key?: string;
	id?: { open_id?: string; user_id?: string; union_id?: string };
	name?: string;
	mentioned_type?: string;
	tenant_key?: string;
}

export interface FeishuMessageEvent {
	message?: {
		message_id?: string;
		chat_id?: string;
		chat_type?: string;
		message_type?: string;
		content?: string;
		/** Newer event payloads can carry the content JSON here instead. */
		content_v2?: string | Record<string, unknown>;
		create_time?: string;
		thread_id?: string;
		root_id?: string;
		parent_id?: string;
		mentions?: FeishuMentionEvent[];
	};
	sender?: {
		sender_id?: { open_id?: string; user_id?: string; union_id?: string };
		sender_type?: string;
	};
}

/** Identifiers needed to fetch the quoted/thread context for one event. */
export interface FeishuContextRef {
	messageId?: string;
	chatId: string;
	threadId?: string;
	parentId?: string;
	rootId?: string;
}

/** One quoted/thread message rendered for prompt context. */
export interface FeishuContextMessage {
	messageId?: string;
	senderId?: string;
	senderName?: string;
	senderType?: "user" | "bot";
	createdAt?: number;
	text: string;
}

export type FeishuContextResult =
	| { kind: "thread" | "quote"; messages: FeishuContextMessage[] }
	| { kind: "unavailable"; reason: string };

export interface FeishuInboundOptions {
	onMessage: FeishuInboundHandler;
	attachmentDir?: string;
	maxAttachmentBytes?: number;
	openResource: (messageId: string, fileKey: string, type: "image" | "file", signal: AbortSignal) => Promise<Response>;
	/** Bot `open_id`; when absent, any bot-type mention is treated as @bot. */
	botOpenId?: string;
	/** See {@link FeishuChannelOptions.groupMode}. */
	groupMode?: FeishuGroupMode;
	/** See {@link FeishuChannelOptions.respondToBots}. */
	respondToBots?: boolean;
	/**
	 * Fetch the referenced message / thread history. Receives the event's
	 * identifiers and returns context or an explicit failure marker.
	 */
	fetchContext?: (ref: FeishuContextRef) => Promise<FeishuContextResult | undefined>;
}

/** Bounded history keeps a long thread from flooding the prompt. */
const DEFAULT_CONTEXT_LIMIT = 20;
const MAX_CONTEXT_LIMIT = 50;
const MAX_CONTEXT_TEXT_CHARS = 2_000;

interface FeishuResource {
	kind: AttachmentKind;
	key?: string;
	name?: string;
	openAs: "image" | "file";
}

interface ExtractedContent {
	body: string;
	resources: FeishuResource[];
}

function record(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

function parseContentRecord(value: unknown): Record<string, unknown> | undefined {
	if (typeof value === "string") {
		try {
			return record(JSON.parse(value));
		} catch {
			return undefined;
		}
	}
	return record(value);
}

function eventContent(message: NonNullable<FeishuMessageEvent["message"]>): Record<string, unknown> {
	const primary = parseContentRecord(message.content);
	const secondary = parseContentRecord(message.content_v2);
	if (!primary) return secondary ?? {};
	if (!secondary) return primary;
	// Prefer the legacy `content` fields, but let `content_v2` fill gaps.
	return { ...secondary, ...primary };
}

function normalizeSenderType(value: unknown): "user" | "bot" | undefined {
	if (typeof value !== "string") return undefined;
	const normalized = value.trim().toLowerCase();
	if (normalized === "bot" || normalized === "app") return "bot";
	if (normalized === "user") return "user";
	return undefined;
}

function parseMentions(raw: readonly FeishuMentionEvent[] | undefined, botOpenId?: string): InboundMention[] {
	const mentions: InboundMention[] = [];
	for (const mention of raw ?? []) {
		const ids = mention.id;
		const openId = typeof ids?.open_id === "string" && ids.open_id !== "" ? ids.open_id : undefined;
		const userId = typeof ids?.user_id === "string" && ids.user_id !== "" ? ids.user_id : undefined;
		const unionId = typeof ids?.union_id === "string" && ids.union_id !== "" ? ids.union_id : undefined;
		const id = openId ?? userId ?? unionId;
		const idType = openId ? "open_id" : userId ? "user_id" : unionId ? "union_id" : undefined;
		const type =
			mention.mentioned_type === "bot" || (botOpenId !== undefined && id === botOpenId)
				? "bot"
				: mention.mentioned_type === "user"
					? "user"
					: undefined;
		mentions.push({
			...(typeof mention.key === "string" && mention.key !== "" ? { key: mention.key } : {}),
			...(id ? { id } : {}),
			...(idType ? { idType } : {}),
			...(typeof mention.name === "string" && mention.name !== "" ? { name: mention.name } : {}),
			...(type ? { type } : {}),
		});
	}
	return mentions;
}

function isBotMention(mention: InboundMention, botOpenId?: string): boolean {
	if (botOpenId !== undefined) return mention.id === botOpenId;
	return mention.type === "bot";
}

/** Replace mention placeholders with readable names, dropping the bot's own @. */
function cleanText(text: string, mentions: readonly InboundMention[], botOpenId?: string): string {
	let body = text;
	// Longer placeholders first: `@_user_10` must not be consumed by `@_user_1`.
	const keyed = mentions
		.filter((mention): mention is InboundMention & { key: string } => Boolean(mention.key))
		.sort((left, right) => right.key.length - left.key.length);
	for (const mention of keyed) {
		const label = mention.name ?? mention.id ?? "user";
		body = body.split(mention.key).join(isBotMention(mention, botOpenId) ? " " : `@${label}`);
	}
	return body
		.replace(/@_user_\d+/g, " ")
		.replace(/[ \t]{2,}/g, " ")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

function truncateContextText(text: string): string {
	return text.length > MAX_CONTEXT_TEXT_CHARS ? `${text.slice(0, MAX_CONTEXT_TEXT_CHARS)}…` : text;
}

function unsupportedMarker(type: string, content: Record<string, unknown>): string {
	const details: string[] = [];
	for (const key of ["title", "text", "file_name", "file_key", "image_key", "chat_id", "user_id"]) {
		const value = content[key];
		if (typeof value === "string" && value !== "") details.push(`${key}=${value.slice(0, 120)}`);
	}
	return `[Feishu ${type} message${details.length > 0 ? ` (${details.join(", ")})` : ""} — content not rendered]`;
}

function postElementText(
	element: Record<string, unknown>,
	mentions: readonly InboundMention[],
	botOpenId: string | undefined,
	resources: FeishuResource[],
): string {
	const tag = typeof element.tag === "string" ? element.tag : "";
	switch (tag) {
		case "text":
			return typeof element.text === "string" ? element.text : "";
		case "a": {
			const text = typeof element.text === "string" ? element.text : "";
			const href = typeof element.href === "string" && element.href !== "" ? element.href : "";
			if (href === "") return text;
			return text === "" ? href : `${text} (${href})`;
		}
		case "at": {
			const userId = typeof element.user_id === "string" ? element.user_id : undefined;
			const userName = typeof element.user_name === "string" ? element.user_name : undefined;
			if (userId === "all" || userId === "all_members" || userId === "@_all") return "@all";
			const mention =
				(userId === undefined
					? undefined
					: (mentions.find(mention => mention.key === userId) ??
						mentions.find(mention => mention.id === userId))) ??
				(userName === undefined
					? undefined
					: mentions.find(mention => mention.name !== undefined && mention.name === userName));
			if (mention && isBotMention(mention, botOpenId)) return "";
			if (userId !== undefined && botOpenId !== undefined && userId === botOpenId) return "";
			const label = userName ?? mention?.name;
			if (label) return `@${label}`;
			// Legacy posts carry a placeholder (`@_user_1`); the final cleanText
			// pass resolves it to a name or drops it with the other placeholders.
			return userId ?? "@user";
		}
		case "md":
			return markdownText(typeof element.text === "string" ? element.text : "", mentions, botOpenId, resources);
		case "img": {
			const imageKey = typeof element.image_key === "string" ? element.image_key : undefined;
			resources.push({ kind: "image", ...(imageKey ? { key: imageKey } : {}), openAs: "image" });
			return `[image${imageKey ? `: ${imageKey}` : ""}]`;
		}
		case "media": {
			const fileKey = typeof element.file_key === "string" ? element.file_key : undefined;
			const name = typeof element.file_name === "string" ? element.file_name : undefined;
			resources.push({
				kind: "video",
				...(fileKey ? { key: fileKey } : {}),
				...(name ? { name } : {}),
				openAs: "file",
			});
			return `[media${fileKey ? `: ${fileKey}` : ""}]`;
		}
		case "emotion": {
			const emoji = typeof element.emoji_type === "string" ? element.emoji_type : "emoji";
			return `[${emoji}]`;
		}
		case "code_block":
			return typeof element.text === "string" ? element.text : "";
		case "hr":
			return "---";
		default:
			return typeof element.text === "string" ? element.text : tag === "" ? "" : `[${tag}]`;
	}
}

function markdownText(
	text: string,
	mentions: readonly InboundMention[],
	botOpenId: string | undefined,
	resources: FeishuResource[],
): string {
	let rendered = text.replace(/!\[[^\]]*\]\(([^)]+)\)/g, (_match, key: string) => {
		// Feishu image keys are `img_…`; external Markdown images are only labelled.
		if (key.startsWith("img_")) resources.push({ kind: "image", key, openAs: "image" });
		return `[image: ${key}]`;
	});
	rendered = rendered.replace(/<at\s+user_id="([^"]*)"[^>]*>.*?<\/at>/g, (_match, userId: string) => {
		if (userId === "all" || userId === "all_members") return "@all";
		const mention = mentions.find(mention => mention.id === userId || mention.key === userId);
		if (mention && isBotMention(mention, botOpenId)) return "";
		if (mention?.name) return `@${mention.name}`;
		// Leave a legacy placeholder for the final cleanText pass; prefixing it
		// with `@` would leave a stray symbol behind after placeholder removal.
		return userId.startsWith("@_") ? userId : `@${userId}`;
	});
	return rendered;
}

function postToText(
	content: Record<string, unknown>,
	mentions: readonly InboundMention[],
	botOpenId?: string,
	resources: FeishuResource[] = [],
): string {
	// Localized posts wrap the body in `zh_cn` / `en_us` / `ja_jp`; flat posts
	// carry `title` + `content` directly. `content_v2` is the preferred markdown
	// representation on a post body and is preferred over the legacy `content`.
	let post: Record<string, unknown> | undefined =
		Array.isArray(content.content) || Array.isArray(content.content_v2) ? content : undefined;
	if (!post) {
		for (const key of ["zh_cn", "en_us", "ja_jp"]) {
			const localized = record(content[key]);
			if (localized && (Array.isArray(localized.content) || Array.isArray(localized.content_v2))) {
				post = localized;
				break;
			}
		}
	}
	if (!post) {
		for (const value of Object.values(content)) {
			const localized = record(value);
			if (localized && (Array.isArray(localized.content) || Array.isArray(localized.content_v2))) {
				post = localized;
				break;
			}
		}
	}
	if (!post) return "";
	const body = Array.isArray(post.content_v2) ? post.content_v2 : post.content;
	const paragraphs = (Array.isArray(body) ? body : [])
		.map(paragraph => (Array.isArray(paragraph) ? paragraph : []))
		.map(paragraph =>
			paragraph.map(element => postElementText(record(element) ?? {}, mentions, botOpenId, resources)).join(""),
		)
		.filter(paragraph => paragraph.trim() !== "");
	const title = typeof post.title === "string" ? post.title.trim() : "";
	return [title, ...paragraphs].filter(part => part !== "").join("\n");
}

function extractContent(
	type: string,
	content: Record<string, unknown>,
	rawText: string,
	mentions: readonly InboundMention[],
	botOpenId: string | undefined,
): ExtractedContent {
	const resources: FeishuResource[] = [];
	switch (type) {
		case "text": {
			const text = typeof content.text === "string" ? content.text : rawText;
			return { body: cleanText(text, mentions, botOpenId), resources };
		}
		case "post": {
			const body = cleanText(postToText(content, mentions, botOpenId, resources), mentions, botOpenId);
			// Inline post mentions have already been resolved; only the raw body
			// may contain `@_user_N` placeholders.
			return { body: body || "[Feishu post message: no readable content]", resources };
		}
		case "image": {
			const key = typeof content.image_key === "string" ? content.image_key : undefined;
			resources.push({ kind: "image", ...(key ? { key } : {}), openAs: "image" });
			return { body: "", resources };
		}
		case "file": {
			const key = typeof content.file_key === "string" ? content.file_key : undefined;
			const name = typeof content.file_name === "string" ? content.file_name : undefined;
			resources.push({ kind: "file", ...(key ? { key } : {}), ...(name ? { name } : {}), openAs: "file" });
			return { body: "", resources };
		}
		case "audio": {
			const key = typeof content.file_key === "string" ? content.file_key : undefined;
			const name = typeof content.file_name === "string" ? content.file_name : undefined;
			resources.push({ kind: "audio", ...(key ? { key } : {}), ...(name ? { name } : {}), openAs: "file" });
			return { body: "", resources };
		}
		case "video":
		case "media": {
			const key = typeof content.file_key === "string" ? content.file_key : undefined;
			const name = typeof content.file_name === "string" ? content.file_name : undefined;
			resources.push({ kind: "video", ...(key ? { key } : {}), ...(name ? { name } : {}), openAs: "file" });
			return { body: "", resources };
		}
		case "sticker": {
			const imageKey = typeof content.image_key === "string" ? content.image_key : undefined;
			const fileKey = typeof content.file_key === "string" ? content.file_key : undefined;
			resources.push({
				kind: "image",
				...((imageKey ?? fileKey) ? { key: imageKey ?? fileKey } : {}),
				openAs: imageKey ? "image" : "file",
			});
			return { body: "", resources };
		}
		default:
			return { body: unsupportedMarker(type, content), resources };
	}
}

async function attachmentsFor(
	resources: readonly FeishuResource[],
	messageId: string | undefined,
	options: FeishuInboundOptions,
): Promise<InboundAttachment[]> {
	if (resources.length === 0) return [];
	const slots: Array<InboundAttachment | undefined> = Array.from({ length: resources.length });
	const sources: AttachmentSource[] = [];
	const sourceSlots: number[] = [];
	resources.forEach((resource, index) => {
		const base: InboundAttachment = {
			kind: resource.kind,
			...(resource.name ? { name: resource.name } : {}),
		};
		if (!messageId || !resource.key) {
			slots[index] = { ...base, error: "Feishu media is missing its message id or resource key" };
			return;
		}
		if (!options.attachmentDir) {
			slots[index] = { ...base, error: "Feishu attachment storage is not configured" };
			return;
		}
		const key = resource.key;
		sources.push({
			...base,
			open: signal => options.openResource(messageId, key, resource.openAs, signal),
		});
		sourceSlots.push(index);
	});
	if (sources.length > 0 && options.attachmentDir) {
		const stored = await storeAttachments(sources, {
			dir: options.attachmentDir,
			messageKey: messageId!,
			maxBytes: options.maxAttachmentBytes,
		});
		sources.forEach((source, index) => {
			const slot = sourceSlots[index]!;
			slots[slot] = stored[index] ?? {
				kind: source.kind ?? "file",
				...(source.name ? { name: source.name } : {}),
				error: "attachment limit reached",
			};
		});
	}
	return slots.filter((attachment): attachment is InboundAttachment => attachment !== undefined);
}

function contextMessage(item: {
	message_id?: string;
	msg_type?: string;
	body?: { content?: string };
	sender?: { id?: string; sender_type?: string; sender_name?: string };
	mentions?: Array<{ key?: string; id?: string; id_type?: string; name?: string }>;
	create_time?: string | number;
}): FeishuContextMessage {
	const type = typeof item.msg_type === "string" && item.msg_type !== "" ? item.msg_type : "unknown";
	const raw = item.body?.content ?? "";
	const content = parseContentRecord(raw) ?? {};
	const idType = (value: string | undefined): InboundMention["idType"] =>
		value === "open_id" || value === "user_id" || value === "union_id" ? value : undefined;
	const mentions: InboundMention[] = (item.mentions ?? []).map(mention => ({
		...(mention.key ? { key: mention.key } : {}),
		...(mention.id ? { id: mention.id } : {}),
		...(idType(mention.id_type) ? { idType: idType(mention.id_type) } : {}),
		...(mention.name ? { name: mention.name } : {}),
	}));
	const extracted = extractContent(type, content, raw, mentions, undefined);
	const text = extracted.body.trim();
	const createdAt = Number.parseInt(String(item.create_time ?? ""), 10);
	return {
		...(item.message_id ? { messageId: item.message_id } : {}),
		...(item.sender?.id ? { senderId: item.sender.id } : {}),
		...(item.sender?.sender_name ? { senderName: item.sender.sender_name } : {}),
		...(normalizeSenderType(item.sender?.sender_type)
			? { senderType: normalizeSenderType(item.sender?.sender_type)! }
			: {}),
		...(Number.isFinite(createdAt) ? { createdAt } : {}),
		text:
			text !== ""
				? truncateContextText(text)
				: extracted.resources.length > 0
					? extracted.resources
							.map(resource => `[${resource.kind}${resource.key ? ` ${resource.key}` : ""}]`)
							.join(" ")
					: `[${type} message]`,
	};
}

function sdkError(result: { code?: number; msg?: string }): Error | undefined {
	if (typeof result.code === "number" && result.code !== 0) {
		return new Error(`Feishu API error code=${result.code} msg=${result.msg ?? ""}`);
	}
	return undefined;
}

/**
 * Fetch the quoted message (`im.message.get`) or thread history
 * (`im.message.list`) for a reply. Bounded to `limit` items and never throws:
 * a failure becomes an explicit `unavailable` marker for the prompt.
 */
export async function fetchFeishuThreadContext(
	client: FeishuSdkClient,
	ref: FeishuContextRef,
	options: { limit?: number } = {},
): Promise<FeishuContextResult | undefined> {
	if (!ref.threadId && !ref.parentId && !ref.rootId) return undefined;
	const limit = Math.min(
		MAX_CONTEXT_LIMIT,
		Math.max(1, Number.isFinite(options.limit) ? Math.trunc(options.limit!) : DEFAULT_CONTEXT_LIMIT),
	);
	let threadError: string | undefined;
	if (ref.threadId) {
		try {
			const result = await client.im.message.list({
				params: {
					container_id_type: "thread",
					container_id: ref.threadId,
					sort_type: "ByCreateTimeDesc",
					page_size: limit,
					with_sender_name: true,
				},
			});
			const error = sdkError(result);
			if (error) throw error;
			const items = result.data?.items ?? [];
			const messages = items
				.map(item => contextMessage(item))
				.filter(message => ref.messageId === undefined || message.messageId !== ref.messageId)
				.reverse();
			if (messages.length > 0 || (!ref.parentId && !ref.rootId)) {
				return { kind: "thread", messages };
			}
		} catch (error) {
			threadError = error instanceof Error ? error.message : String(error);
			logger.warn("Feishu thread context fetch failed", { threadId: ref.threadId, error: threadError });
		}
	}
	const target = ref.parentId ?? ref.rootId;
	if (target) {
		try {
			const result = await client.im.message.get({
				path: { message_id: target },
				params: { with_sender_name: true },
			});
			const error = sdkError(result);
			if (error) throw error;
			const item = result.data?.items?.[0];
			if (!item) {
				return {
					kind: "unavailable",
					reason: `${threadError ? `${threadError}; ` : ""}Feishu returned no message for ${target}`,
				};
			}
			return { kind: "quote", messages: [contextMessage(item)] };
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			logger.warn("Feishu quoted message fetch failed", { messageId: target, error: reason });
			return {
				kind: "unavailable",
				reason: threadError ? `${threadError}; ${reason}` : reason,
			};
		}
	}
	return {
		kind: "unavailable",
		reason: threadError ?? "Feishu returned no thread history",
	};
}

function formatContextMessage(message: FeishuContextMessage): string {
	const at = message.createdAt === undefined ? "" : `${new Date(message.createdAt).toISOString()} `;
	const who = message.senderName ?? message.senderId ?? "unknown sender";
	const kind = message.senderType ? ` (${message.senderType})` : "";
	const text = message.text.replace(/\n/g, "\n  ");
	return `- ${at}${who}${kind}: ${text}`;
}

function formatContext(context: FeishuContextResult, ref: FeishuContextRef): string {
	if (context.kind === "unavailable") {
		const label = ref.threadId ? "thread context" : "quoted message";
		return `[${label} unavailable: ${context.reason}]`;
	}
	const messages = context.messages.filter(
		message => ref.messageId === undefined || message.messageId !== ref.messageId,
	);
	if (messages.length === 0) {
		return context.kind === "thread"
			? "[thread context: no earlier messages]"
			: "[quoted message unavailable: no content]";
	}
	if (context.kind === "quote") {
		return `[quoted message]\n${formatContextMessage(messages[0]!)}`;
	}
	return `[thread context: ${messages.length} earlier message(s)]\n${messages.map(formatContextMessage).join("\n")}`;
}

function repliedToBot(
	context: FeishuContextResult | undefined,
	ref: FeishuContextRef,
	botOpenId: string | undefined,
): boolean {
	if (!context || context.kind === "unavailable") return false;
	const targetId = ref.parentId ?? ref.rootId;
	if (!targetId) return false;
	const target =
		context.kind === "quote" ? context.messages[0] : context.messages.find(message => message.messageId === targetId);
	if (!target) return false;
	if (target.senderType === "bot") {
		return botOpenId === undefined || target.senderId === undefined || target.senderId === botOpenId;
	}
	return botOpenId !== undefined && target.senderId === botOpenId;
}

/** Decode the event and persist authenticated media before publishing the inbound message. */
export async function receiveFeishuMessage(data: FeishuMessageEvent, options: FeishuInboundOptions): Promise<void> {
	const message = data.message;
	const chatId = message?.chat_id;
	if (!message || typeof chatId !== "string" || chatId === "") return;
	const senderType = normalizeSenderType(data.sender?.sender_type);
	if (senderType === "bot" && options.respondToBots !== true) {
		logger.debug("Feishu inbound bot message ignored", { chatId, messageId: message.message_id });
		return;
	}
	const type = typeof message.message_type === "string" ? message.message_type : "";
	if (type === "") {
		logger.warn("Feishu inbound message rejected: missing message type", { chatId });
		return;
	}
	const mentions = parseMentions(message.mentions, options.botOpenId);
	const isGroup = message.chat_type === "group";
	const ref: FeishuContextRef = {
		chatId,
		...(message.message_id ? { messageId: message.message_id } : {}),
		...(message.thread_id ? { threadId: message.thread_id } : {}),
		...(message.parent_id ? { parentId: message.parent_id } : {}),
		...(message.root_id ? { rootId: message.root_id } : {}),
	};
	const needsContext = Boolean(ref.threadId || ref.parentId || ref.rootId);
	let context: FeishuContextResult | undefined;
	if (needsContext) {
		if (options.fetchContext) {
			try {
				context = await options.fetchContext(ref);
				if (!context) {
					context = { kind: "unavailable", reason: "history fetch returned no context" };
				}
			} catch (error) {
				context = {
					kind: "unavailable",
					reason: error instanceof Error ? error.message : String(error),
				};
			}
		} else {
			context = { kind: "unavailable", reason: "history fetch is not configured" };
		}
	}
	const mentionBot = mentions.some(mention => isBotMention(mention, options.botOpenId));
	const replyToBot = repliedToBot(context, ref, options.botOpenId);
	const groupMode = options.groupMode === "all" ? "all" : "mention";
	if (isGroup && groupMode === "mention" && !mentionBot && !replyToBot) {
		logger.debug("Feishu group message ignored: bot was not mentioned", {
			chatId,
			messageId: message.message_id,
		});
		return;
	}
	const content = eventContent(message);
	const rawText =
		typeof message.content === "string" && parseContentRecord(message.content) === undefined ? message.content : "";
	const extracted = extractContent(type, content, rawText, mentions, options.botOpenId);
	const attachments = await attachmentsFor(extracted.resources, message.message_id, options);
	if (extracted.body === "" && attachments.length === 0) return;
	const sender = data.sender?.sender_id;
	const senderId = sender?.open_id || sender?.user_id || sender?.union_id;
	const created = Number.parseInt(message.create_time ?? "", 10);
	const replyToMessageId = message.parent_id ?? message.root_id;
	options.onMessage({
		peer: chatId,
		chatType: isGroup ? "group" : "dm",
		...(senderId ? { senderId } : {}),
		...(senderType ? { senderType } : {}),
		body: extracted.body,
		...(message.message_id ? { messageId: message.message_id } : {}),
		...(message.thread_id ? { threadId: message.thread_id } : {}),
		...(replyToMessageId ? { replyToMessageId } : {}),
		...(message.root_id ? { rootMessageId: message.root_id } : {}),
		...(mentions.length > 0 ? { mentions } : {}),
		...(context ? { replyContext: formatContext(context, ref) } : {}),
		...(attachments.length > 0 ? { attachments } : {}),
		ts: Number.isFinite(created) ? created : Date.now(),
	});
}

/** `bot_p2p_chat_entered` v2 event payload (first contact in a private chat). */
interface FeishuP2pEnteredData {
	chat_id?: string;
	event?: { chat_id?: string };
}

const P2P_ONBOARDING_TEXT =
	"你好！我是 Zeta 助手。发送消息即可开始对话。\n\nHello! I'm the Zeta assistant. Send a message to start chatting.";

/**
 * Send a text message. A known reply target uses `im.message.reply` so the
 * answer stays attached to the quote/thread; otherwise a normal create is used.
 */
export async function sendFeishuText(
	client: FeishuSdkClient,
	to: string,
	text: string,
	options?: ChannelSendOptions,
): Promise<void> {
	const content = JSON.stringify({ text });
	if (options?.replyToMessageId) {
		const res = await client.im.message.reply({
			path: { message_id: options.replyToMessageId },
			data: {
				content,
				msg_type: "text",
				reply_in_thread: options.threadId !== undefined,
				uuid: randomUUID(),
			},
		});
		if (res.code !== 0) {
			throw new Error(`Feishu replyMessage failed: code=${String(res.code)} msg=${res.msg ?? ""}`);
		}
		return;
	}
	const res = await client.im.message.create({
		params: { receive_id_type: "chat_id" },
		data: {
			receive_id: to,
			msg_type: "text",
			content,
		},
	});
	if (res.code !== 0) {
		throw new Error(`Feishu sendMessage failed: code=${String(res.code)} msg=${res.msg ?? ""}`);
	}
}

export class FeishuChannel implements ChatChannel {
	readonly id: string;
	readonly platform = "feishu" as const;
	readonly capabilities: ChannelCapabilities = {
		maxTextLength: Number.POSITIVE_INFINITY,
		supportsImages: true,
		supportsFiles: false,
		supportsTyping: false,
	};
	readonly #options: FeishuChannelOptions;
	readonly #onMessage: FeishuInboundHandler;
	#client: Lark.Client | null = null;
	#ws: Lark.WSClient | null = null;
	#started = false;
	#startPromise: Promise<void> | null = null;
	#botOpenId: string | undefined;
	#botOpenIdPromise: Promise<string | undefined> | null = null;

	constructor(options: FeishuChannelOptions) {
		this.id = options.instanceId ?? "feishu";
		this.#options = options;
		this.#onMessage = options.onMessage;
		this.#client = options.client ?? null;
	}

	#sdkDomain(): Lark.Domain {
		return this.#options.domain === "lark" ? Lark.Domain.Lark : Lark.Domain.Feishu;
	}

	async start(): Promise<void> {
		if (this.#started) return;
		this.#started = true;
		this.#startPromise = this.#connect();
		await this.#startPromise;
	}

	async #connect(): Promise<void> {
		const { appId, appSecret } = this.#options;
		this.#client = new Lark.Client({
			appId,
			appSecret,
			appType: Lark.AppType.SelfBuild,
			domain: this.#sdkDomain(),
		});
		const http = this.#client.httpInstance;
		this.#client.httpInstance = {
			request: <T = unknown, R = T, D = unknown>(options: Lark.HttpRequestOptions<D>): Promise<R> =>
				http.request<T, R, D>({ ...options, timeout: DEFAULT_ATTACHMENT_TIMEOUT_MS }),
			get: http.get.bind(http),
			delete: http.delete.bind(http),
			head: http.head.bind(http),
			options: http.options.bind(http),
			post: http.post.bind(http),
			put: http.put.bind(http),
			patch: http.patch.bind(http),
		};
		const dispatcher = new Lark.EventDispatcher({});
		dispatcher.register({
			"im.message.receive_v1": (data: FeishuMessageEvent) => {
				// Acknowledge the event before a resource download; holding the SDK
				// callback open makes large media look undelivered to Feishu.
				void this.#onEvent(data).catch(error => {
					logger.warn("Feishu inbound delivery failed", {
						error: error instanceof Error ? error.message : String(error),
					});
				});
			},
			bot_p2p_chat_entered: (data: FeishuP2pEnteredData) => this.#onP2pEntered(data),
		});

		const ws = new Lark.WSClient({
			appId,
			appSecret,
			domain: this.#sdkDomain(),
			loggerLevel: Lark.LoggerLevel.error,
			wsConfig: { pingTimeout: 3 },
			onError: err => {
				logger.warn("Feishu WebSocket error", {
					error: err instanceof Error ? err.message : String(err),
				});
			},
		});
		this.#ws = ws;
		await ws.start({ eventDispatcher: dispatcher });
		logger.info("Feishu channel connected (WebSocket long connection)");
	}

	async stop(): Promise<void> {
		if (!this.#started) return;
		this.#started = false;
		try {
			this.#ws?.close({ force: true });
		} catch (error) {
			logger.warn("Feishu WebSocket close failed", {
				error: error instanceof Error ? error.message : String(error),
			});
		}
		this.#ws = null;
		this.#client = this.#options.client ?? null;
		this.#startPromise = null;
		this.#botOpenIdPromise = null;
	}

	/** Resolve the bot's own open_id for @mention checks; cached per session. */
	async #resolveBotOpenId(client: Lark.Client): Promise<string | undefined> {
		if (this.#options.botOpenId) return this.#options.botOpenId;
		if (this.#botOpenId !== undefined) return this.#botOpenId || undefined;
		if (!this.#botOpenIdPromise) {
			this.#botOpenIdPromise = client
				.request<{ bot?: { open_id?: string } }>({
					url: "/open-apis/bot/v3/info",
					method: "GET",
				})
				.then(result => {
					const id = result?.bot?.open_id;
					this.#botOpenId = typeof id === "string" && id !== "" ? id : "";
					if (this.#botOpenId === "") {
						logger.warn("Feishu bot identity lookup returned no open_id");
					}
					return this.#botOpenId || undefined;
				})
				.catch(error => {
					// Policy still works when the app only receives @mentions, but an
					// all-messages permission cannot distinguish the bot reliably.
					logger.warn("Feishu bot identity lookup failed", {
						error: error instanceof Error ? error.message : String(error),
					});
					this.#botOpenId = "";
					return undefined;
				});
		}
		return this.#botOpenIdPromise;
	}

	async #onEvent(data: FeishuMessageEvent): Promise<void> {
		const client = this.#requireClient();
		const botOpenId = await this.#resolveBotOpenId(client);
		await receiveFeishuMessage(data, {
			onMessage: message => {
				if (this.#client === client) this.#onMessage(message);
			},
			attachmentDir: this.#options.attachmentDir,
			maxAttachmentBytes: this.#options.maxAttachmentBytes,
			...(botOpenId ? { botOpenId } : {}),
			...(this.#options.groupMode ? { groupMode: this.#options.groupMode } : {}),
			...(this.#options.respondToBots ? { respondToBots: true } : {}),
			fetchContext: ref => fetchFeishuThreadContext(client, ref, { limit: DEFAULT_CONTEXT_LIMIT }),
			openResource: async (messageId, fileKey, type, signal) => {
				const resource = await client.im.messageResource.get({
					path: { message_id: messageId, file_key: fileKey },
					params: { type },
				});
				const stream = addAbortSignal(signal, resource.getReadableStream());
				const headers = new Headers();
				for (const name of ["content-type", "content-length"]) {
					const value: unknown = resource.headers?.[name];
					if (typeof value === "string") headers.set(name, value);
				}
				return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { headers });
			},
		});
	}

	#onP2pEntered(data: FeishuP2pEnteredData): void {
		const chatId = data.chat_id ?? data.event?.chat_id;
		if (typeof chatId !== "string" || chatId === "") return;
		logger.info("Feishu first p2p contact; sending onboarding", { chatId });
		void this.sendText(chatId, P2P_ONBOARDING_TEXT).catch(error => {
			logger.warn("Feishu onboarding reply failed", {
				error: error instanceof Error ? error.message : String(error),
			});
		});
	}

	#requireClient(): Lark.Client {
		if (!this.#client) throw new Error("Feishu channel is not started");
		return this.#client;
	}

	async sendText(to: string, text: string, options?: ChannelSendOptions): Promise<void> {
		await sendFeishuText(this.#requireClient(), to, text, options);
	}

	async sendImage(to: string, image: ChatImage, caption?: string): Promise<void> {
		const client = this.#requireClient();
		const upload = await client.im.image.create({
			data: {
				image_type: "message",
				image: Buffer.from(image.data),
			},
		});
		const imageKey = upload?.image_key;
		if (!imageKey) {
			throw new Error("Feishu image upload failed: no image_key returned");
		}
		const res = await client.im.message.create({
			params: { receive_id_type: "chat_id" },
			data: {
				receive_id: to,
				msg_type: "image",
				content: JSON.stringify({ image_key: imageKey }),
			},
		});
		if (res.code !== 0) {
			throw new Error(`Feishu image message failed: code=${String(res.code)} msg=${res.msg ?? ""}`);
		}
		if (caption && caption !== "") {
			await this.sendText(to, caption);
		}
	}
}
