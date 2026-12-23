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
import type { ChannelConversation, ChannelIdentity } from "./adapter";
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

/** Bot identity returned by `/open-apis/bot/v3/info`. */
export interface FeishuBotIdentity extends ChannelIdentity {
	/** Contract id: the bot `open_id`. */
	id: string;
	idType: "open_id";
	isBot: true;
	/** Bot `open_id`; the id used for @mention checks. */
	openId: string;
	/** Application display name (`app_name`). */
	name?: string;
	/** Application avatar URL. */
	avatarUrl?: string;
	/** Raw `activate_status` (0–6, `2` = enabled). */
	activateStatus?: number;
	/** True when `activate_status` is `2` (enabled). */
	activated: boolean;
}

/** One group conversation from the Feishu chat directory. */
export interface FeishuConversation extends ChannelConversation {
	/** Contract id: the Feishu chat id. */
	id: string;
	kind: "group";
	/** Human title; mirrors `name` for contract consumers. */
	title?: string;
	chatId: string;
	name?: string;
	description?: string;
	external: boolean;
	/** `normal`, `dissolved` or `dissolved_save`. */
	chatStatus?: string;
	ownerId?: string;
	ownerIdType?: string;
}

/** Bot lifecycle direction reported by `im.chat.member.bot.*`. */
export type FeishuBotMembershipAction = "joined" | "left";

/** Event payload shared by `im.chat.member.bot.added_v1` / `deleted_v1`. */
export interface FeishuBotMembershipEvent {
	chat_id?: string;
	operator_id?: { union_id?: string; user_id?: string; open_id?: string };
	external?: boolean;
	name?: string;
}

/** Normalized bot join/leave notification. */
export interface FeishuBotMembership {
	action: FeishuBotMembershipAction;
	chatId: string;
	name?: string;
	external?: boolean;
	/** Operator `open_id`, falling back to `user_id` / `union_id`. */
	operatorId?: string;
}

export type FeishuBotMembershipHandler = (membership: FeishuBotMembership) => void;

/** Conversation identity learned from the chat directory or a bot-added event. */
export interface FeishuChatMeta {
	name?: string;
	external?: boolean;
}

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
	/**
	 * Bot join/leave notifications (`im.chat.member.bot.*`). The events are
	 * registered even without this callback so their group name/external flag
	 * can seed the inbound chat-name cache.
	 */
	onBotMembership?: FeishuBotMembershipHandler;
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
	/** ID namespace of {@link senderId}; app-bot messages use `app_id`. */
	senderIdType?: "open_id" | "app_id";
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
	/** App id (`cli_…`) used to recognize the bot's own messages in fetched history. */
	botAppId?: string;
	/** See {@link FeishuChannelOptions.groupMode}. */
	groupMode?: FeishuGroupMode;
	/** See {@link FeishuChannelOptions.respondToBots}. */
	respondToBots?: boolean;
	/**
	 * Cached chat metadata, consulted for inbound group messages. Never fetched
	 * here: an absent entry only means the message keeps the raw chat id.
	 */
	chatMeta?: ReadonlyMap<string, FeishuChatMeta>;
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
	// Keep enough of the original payload for the agent to understand what the
	// user shared, without echoing an entire card or forwarded bundle.
	for (const key of [
		"title",
		"text",
		"file_name",
		"file_key",
		"image_key",
		"chat_id",
		"user_id",
		"summary",
		"topic",
		"name",
		"template",
		"content",
		"duration",
	]) {
		const value = content[key];
		if (typeof value === "string" && value !== "") details.push(`${key}=${value.slice(0, 120)}`);
	}
	if (Array.isArray(content.options)) {
		const options = content.options.filter((option): option is string => typeof option === "string" && option !== "");
		if (options.length > 0) details.push(`options=${options.slice(0, 6).join(" | ").slice(0, 160)}`);
	}
	const divider = record(content.divider_text);
	if (typeof divider?.text === "string" && divider.text !== "") details.push(`divider=${divider.text.slice(0, 80)}`);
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
			const userId =
				typeof element.user_id === "string" && element.user_id !== ""
					? element.user_id
					: typeof element.open_id === "string" && element.open_id !== ""
						? element.open_id
						: typeof element.union_id === "string" && element.union_id !== ""
							? element.union_id
							: typeof element.id === "string" && element.id !== ""
								? element.id
								: undefined;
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
			const label = userName || mention?.name;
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
			const imageKey = typeof element.image_key === "string" ? element.image_key : undefined;
			const name = typeof element.file_name === "string" ? element.file_name : undefined;
			resources.push({
				kind: "video",
				...(fileKey ? { key: fileKey } : {}),
				...(name ? { name } : {}),
				openAs: "file",
			});
			// The cover frame is useful when the video itself cannot be shown.
			if (imageKey) resources.push({ kind: "image", key: imageKey, openAs: "image" });
			return `[media${fileKey ? `: ${fileKey}` : imageKey ? `: ${imageKey}` : ""}]`;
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
	rendered = rendered.replace(/<at\s+([^>]*)>.*?<\/at>/g, (_match, attributes: string) => {
		const attribute = (name: string): string | undefined => {
			const match = new RegExp(`\\b${name}="([^"]*)"`).exec(attributes);
			return match?.[1];
		};
		const userId = ["user_id", "open_id", "union_id", "id"]
			.map(attribute)
			.find(value => value !== undefined && value !== "");
		const email = attribute("email");
		if (userId === "all" || userId === "all_members") return "@all";
		if (userId === undefined) return email ? `@${email}` : "";
		const mention = mentions.find(mention => mention.id === userId || mention.key === userId);
		if (mention && isBotMention(mention, botOpenId)) return "";
		if (mention?.name) return `@${mention.name}`;
		// Leave a legacy placeholder for the final cleanText pass; prefixing it
		// with `@` would leave a stray symbol behind after placeholder removal.
		return userId.startsWith("@_") ? userId : `@${userId}`;
	});
	return rendered;
}

function renderPost(
	post: Record<string, unknown>,
	mentions: readonly InboundMention[],
	botOpenId: string | undefined,
	resources: FeishuResource[],
): string {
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

function postToText(
	content: Record<string, unknown>,
	mentions: readonly InboundMention[],
	botOpenId?: string,
	resources: FeishuResource[] = [],
): string {
	// Localized posts wrap the body in `zh_cn` / `en_us` / `ja_jp`; flat posts
	// carry `title` + `content` directly. `content_v2` is the preferred markdown
	// representation on a post body and is preferred over the legacy `content`.
	// Several locales may be present; render the first one with readable text
	// instead of assuming `zh_cn` is populated.
	const candidates: Record<string, unknown>[] = [];
	const addCandidate = (candidate: Record<string, unknown> | undefined): void => {
		if (!candidate || candidates.includes(candidate)) return;
		if (Array.isArray(candidate.content) || Array.isArray(candidate.content_v2)) candidates.push(candidate);
	};
	addCandidate(content);
	for (const key of ["zh_cn", "en_us", "ja_jp"]) addCandidate(record(content[key]));
	for (const value of Object.values(content)) addCandidate(record(value));
	for (const post of candidates) {
		const postResources: FeishuResource[] = [];
		const rendered = renderPost(post, mentions, botOpenId, postResources);
		if (rendered.trim() !== "") {
			resources.push(...postResources);
			return rendered;
		}
	}
	return "";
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
	sender?: { id?: string; id_type?: string; sender_type?: string; sender_name?: string };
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
	const senderIdType =
		item.sender?.id_type === "open_id" || item.sender?.id_type === "app_id" ? item.sender.id_type : undefined;
	return {
		...(item.message_id ? { messageId: item.message_id } : {}),
		...(item.sender?.id ? { senderId: item.sender.id } : {}),
		...(senderIdType ? { senderIdType } : {}),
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

/** True when a fetched message was authored by the bound bot itself. */
function isOwnSender(
	message: FeishuContextMessage,
	botOpenId: string | undefined,
	botAppId: string | undefined,
): boolean {
	const senderId = message.senderId;
	if (senderId !== undefined) {
		if (botOpenId !== undefined && senderId === botOpenId) return true;
		if (botAppId !== undefined && senderId === botAppId) return true;
	}
	if (message.senderType === "bot") {
		if (senderId === undefined) return true;
		if (botOpenId === undefined && botAppId === undefined) return true;
		// Fetched app messages report the app id (`cli_…`) while bot info uses
		// an open_id. Without the configured app id the two cannot be compared,
		// so keep the platform's bot flag as the fallback rather than dropping
		// every reply to the bot.
		if (message.senderIdType === "app_id" && botAppId === undefined) return true;
	}
	return false;
}

function repliedToBot(
	context: FeishuContextResult | undefined,
	ref: FeishuContextRef,
	botOpenId: string | undefined,
	botAppId: string | undefined,
): boolean {
	if (!context || context.kind === "unavailable") return false;
	// A thread containing a bot message stays bot-directed even when the latest
	// reply only carries `thread_id` (no `parent_id`/`root_id`).
	if (context.kind === "thread" && context.messages.some(message => isOwnSender(message, botOpenId, botAppId))) {
		return true;
	}
	const targetId = ref.parentId ?? ref.rootId;
	if (!targetId) return false;
	const target =
		context.messages.find(message => message.messageId === targetId) ??
		(context.kind === "quote" ? context.messages[0] : undefined);
	if (!target) return false;
	return isOwnSender(target, botOpenId, botAppId);
}

/**
 * Normalize one `im.chat.member.bot.*` event. The event includes the group
 * name, external flag and the operator, so no extra chat fetch is needed.
 */
export function receiveFeishuBotMembership(
	action: FeishuBotMembershipAction,
	data: FeishuBotMembershipEvent,
	onMembership: FeishuBotMembershipHandler,
): void {
	const chatId = data.chat_id;
	if (typeof chatId !== "string" || chatId === "") return;
	const operatorId = data.operator_id?.open_id ?? data.operator_id?.user_id ?? data.operator_id?.union_id;
	onMembership({
		action,
		chatId,
		...(typeof data.name === "string" && data.name !== "" ? { name: data.name } : {}),
		...(typeof data.external === "boolean" ? { external: data.external } : {}),
		...(typeof operatorId === "string" && operatorId !== "" ? { operatorId } : {}),
	});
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
	// Only an explicit private/p2p chat_type is a DM. A missing or unknown
	// chat_type is treated as a group entrance (mention gate, non-private
	// memory scope) instead of silently becoming a private conversation.
	const chatType: InboundMessage["chatType"] =
		message.chat_type === "p2p" || message.chat_type === "private" ? "dm" : "group";
	const isGroup = chatType === "group";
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
	const replyToBot = repliedToBot(context, ref, options.botOpenId, options.botAppId);
	const groupMode = options.groupMode === "all" ? "all" : "mention";
	// Mentions are a receive gate only. They never select an internal agent or
	// worker: the chat's bound endpoint remains the sole routing destination.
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
	// Group titles come from the adapter's cache (chat list / bot-added event).
	// P2P chats have no cheap name source and stay id-only.
	const chatMeta = isGroup ? options.chatMeta?.get(chatId) : undefined;
	options.onMessage({
		peer: chatId,
		chatType,
		...(chatMeta?.name ? { chatName: chatMeta.name } : {}),
		...(chatMeta?.external === undefined ? {} : { chatExternal: chatMeta.external }),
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

/** Wait/backoff seam for Feishu's 5 QPS message-send limit. */
export interface FeishuOutboundLimiter {
	/** Wait for one outbound request slot. */
	acquire(): Promise<void>;
	/** Wait before retrying after a rate-limit response. */
	backoff(attempt: number, retryAfterSeconds?: number): Promise<void>;
}

export interface FeishuRateLimitOptions {
	/** Requests per second; Feishu documents 5 QPS per chat/app. Default 5. */
	qps?: number;
	/** Initial burst; default equals `qps` so a short reply does not pause. */
	burst?: number;
	/** Test seams. */
	now?: () => number;
	sleep?: (ms: number) => Promise<void>;
}

/**
 * Token bucket shared by the outbound calls for one SDK client. It keeps the
 * app inside Feishu's 5 QPS message limit and backs off exponentially (or by
 * the platform's `x-ogw-ratelimit-reset`) when a request is still rejected.
 */
export class FeishuOutboundGate implements FeishuOutboundLimiter {
	readonly #intervalMs: number;
	readonly #burst: number;
	readonly #now: () => number;
	readonly #sleep: (ms: number) => Promise<void>;
	#tokens: number;
	#updatedAt: number;
	#chain: Promise<void> = Promise.resolve();

	constructor(options: FeishuRateLimitOptions = {}) {
		const qps = options.qps !== undefined && Number.isFinite(options.qps) && options.qps > 0 ? options.qps : 5;
		this.#intervalMs = 1_000 / qps;
		this.#burst = Math.max(1, Math.floor(options.burst ?? qps));
		this.#now = options.now ?? Date.now;
		this.#sleep =
			options.sleep ??
			(ms => {
				const { promise, resolve } = Promise.withResolvers<void>();
				setTimeout(resolve, ms);
				return promise;
			});
		this.#tokens = this.#burst;
		this.#updatedAt = this.#now();
	}

	acquire(): Promise<void> {
		const next = this.#chain.then(() => this.#take());
		this.#chain = next.catch(() => {});
		return next;
	}

	async #take(): Promise<void> {
		const now = this.#now();
		const elapsed = Math.max(0, now - this.#updatedAt);
		this.#tokens = Math.min(this.#burst, this.#tokens + elapsed / this.#intervalMs);
		this.#updatedAt = now;
		if (this.#tokens >= 1) {
			this.#tokens -= 1;
			return;
		}
		await this.#sleep(Math.ceil((1 - this.#tokens) * this.#intervalMs));
		this.#tokens = 0;
		this.#updatedAt = this.#now();
	}

	backoff(attempt: number, retryAfterSeconds?: number): Promise<void> {
		const resetMs =
			retryAfterSeconds !== undefined && Number.isFinite(retryAfterSeconds) ? retryAfterSeconds * 1_000 : undefined;
		const exponential = 500 * 2 ** Math.max(0, attempt - 1);
		return this.#sleep(Math.min(30_000, Math.max(100, resetMs ?? exponential)));
	}
}

/** Sentinel for an SDK request that already carries the parsed rate-limit code. */
const FEISHU_RATE_LIMIT_CODES = new Set([230020, 99991400, 99991401, 11232]);
const MAX_SEND_ATTEMPTS = 3;
const defaultOutboundGates = new WeakMap<FeishuSdkClient, FeishuOutboundLimiter>();

function rateLimitCode(value: unknown): number | undefined {
	const numeric =
		typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
	return Number.isFinite(numeric) && FEISHU_RATE_LIMIT_CODES.has(numeric) ? numeric : undefined;
}

function rateLimitFailure(error: unknown): { retryAfterSeconds?: number } | undefined {
	const candidate = record(error);
	const response = record(candidate?.response);
	const data = record(response?.data) ?? record(candidate?.data);
	const code = rateLimitCode(data?.code) ?? rateLimitCode(candidate?.code);
	if (code === undefined && response?.status !== 429) return undefined;
	const headers = record(response?.headers);
	const reset = headers?.["x-ogw-ratelimit-reset"] ?? headers?.["retry-after"];
	const seconds =
		typeof reset === "number" ? reset : typeof reset === "string" && reset !== "" ? Number(reset) : undefined;
	return Number.isFinite(seconds) ? { retryAfterSeconds: seconds } : {};
}

function outboundLimiterFor(client: FeishuSdkClient, limiter?: FeishuOutboundLimiter): FeishuOutboundLimiter {
	if (limiter) return limiter;
	const existing = defaultOutboundGates.get(client);
	if (existing) return existing;
	const created = new FeishuOutboundGate();
	defaultOutboundGates.set(client, created);
	return created;
}

/** One outbound call with 5 QPS pacing and bounded rate-limit retries. */
async function sendFeishuRequest<T extends { code?: number; msg?: string }>(
	limiter: FeishuOutboundLimiter,
	label: string,
	operation: () => Promise<T>,
): Promise<T> {
	for (let attempt = 1; ; attempt += 1) {
		await limiter.acquire();
		try {
			const result = await operation();
			if (rateLimitCode(result?.code) === undefined || attempt >= MAX_SEND_ATTEMPTS) return result;
			logger.warn("Feishu outbound rate limited; retrying", {
				label,
				code: result.code,
				attempt,
			});
			await limiter.backoff(attempt);
		} catch (error) {
			const failure = rateLimitFailure(error);
			if (!failure || attempt >= MAX_SEND_ATTEMPTS) throw error;
			logger.warn("Feishu outbound rate limited; retrying", {
				label,
				attempt,
				error: error instanceof Error ? error.message : String(error),
			});
			await limiter.backoff(attempt, failure.retryAfterSeconds);
		}
	}
}

export interface FeishuSendOptions extends ChannelSendOptions {
	/** Shared outbound gate; defaults to one per SDK client (5 QPS). */
	limiter?: FeishuOutboundLimiter;
}

/**
 * Send a text message. A known reply target uses `im.message.reply` so the
 * answer stays attached to the quote/thread; otherwise a normal create is used.
 * Both reuse one `uuid` across retries so a rate-limited retry cannot duplicate.
 */
export async function sendFeishuText(
	client: FeishuSdkClient,
	to: string,
	text: string,
	options?: FeishuSendOptions,
): Promise<void> {
	const limiter = outboundLimiterFor(client, options?.limiter);
	const content = JSON.stringify({ text });
	const uuid = randomUUID();
	const replyTo = options?.replyToMessageId;
	const replyInThread = options?.threadId !== undefined && options.threadId !== "";
	if (replyTo) {
		const res = await sendFeishuRequest(limiter, "reply", () =>
			client.im.message.reply({
				path: { message_id: replyTo },
				data: {
					content,
					msg_type: "text",
					reply_in_thread: replyInThread,
					uuid,
				},
			}),
		);
		if (res.code !== 0) {
			throw new Error(`Feishu replyMessage failed: code=${String(res.code)} msg=${res.msg ?? ""}`);
		}
		return;
	}
	const res = await sendFeishuRequest(limiter, "create", () =>
		client.im.message.create({
			params: { receive_id_type: "chat_id" },
			data: {
				receive_id: to,
				msg_type: "text",
				content,
				uuid,
			},
		}),
	);
	if (res.code !== 0) {
		throw new Error(`Feishu sendMessage failed: code=${String(res.code)} msg=${res.msg ?? ""}`);
	}
}

interface FeishuBotInfoResponse {
	code?: number;
	msg?: string;
	bot?: {
		open_id?: string;
		app_name?: string;
		avatar_url?: string;
		activate_status?: number;
	};
}

interface FeishuChatItem {
	chat_id?: string;
	name?: string;
	description?: string;
	external?: boolean;
	chat_status?: string;
	owner_id?: string;
	owner_id_type?: string;
}

function feishuConversation(item: FeishuChatItem, fallbackChatId?: string): FeishuConversation | undefined {
	const chatId = typeof item.chat_id === "string" && item.chat_id !== "" ? item.chat_id : fallbackChatId;
	if (!chatId) return undefined;
	return {
		id: chatId,
		kind: "group",
		chatId,
		...(typeof item.name === "string" && item.name !== "" ? { name: item.name, title: item.name } : {}),
		...(typeof item.description === "string" && item.description !== "" ? { description: item.description } : {}),
		external: item.external === true,
		...(typeof item.chat_status === "string" && item.chat_status !== "" ? { chatStatus: item.chat_status } : {}),
		...(typeof item.owner_id === "string" && item.owner_id !== "" ? { ownerId: item.owner_id } : {}),
		...(typeof item.owner_id_type === "string" && item.owner_id_type !== ""
			? { ownerIdType: item.owner_id_type }
			: {}),
	};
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
	#identity: FeishuBotIdentity | null = null;
	#identityPromise: Promise<FeishuBotIdentity> | null = null;
	/**
	 * Group titles/external flags learned without an inbound-path request:
	 * `listConversations()` results and `im.chat.member.bot.*` events. Absence
	 * only means inbound messages keep the raw chat id.
	 */
	readonly #chatMeta = new Map<string, FeishuChatMeta>();

	constructor(options: FeishuChannelOptions) {
		this.id = options.instanceId ?? "feishu";
		this.#options = options;
		this.#onMessage = options.onMessage;
		this.#client = options.client ?? null;
	}

	#rememberChatMeta(chatId: string, meta: FeishuChatMeta): void {
		if (meta.name === undefined && meta.external === undefined) return;
		const previous = this.#chatMeta.get(chatId);
		this.#chatMeta.set(chatId, {
			...(previous?.name === undefined ? {} : { name: previous.name }),
			...(previous?.external === undefined ? {} : { external: previous.external }),
			...(meta.name === undefined ? {} : { name: meta.name }),
			...(meta.external === undefined ? {} : { external: meta.external }),
		});
	}

	/**
	 * Resolve the bot identity from `/open-apis/bot/v3/info`. Cached until the
	 * connection stops, so @mention checks and directory lookups share one call.
	 */
	async getIdentity(): Promise<FeishuBotIdentity> {
		if (this.#identity) return this.#identity;
		if (!this.#identityPromise) {
			const client = this.#requireClient();
			this.#identityPromise = client
				.request<FeishuBotInfoResponse>({ url: "/open-apis/bot/v3/info", method: "GET" })
				.then(result => {
					if (typeof result?.code === "number" && result.code !== 0) {
						throw new Error(`Feishu bot info failed: code=${String(result.code)} msg=${result.msg ?? ""}`);
					}
					const bot = result?.bot;
					const openId = typeof bot?.open_id === "string" ? bot.open_id : "";
					if (openId === "") throw new Error("Feishu bot info returned no open_id");
					const activateStatus = typeof bot?.activate_status === "number" ? bot.activate_status : undefined;
					const identity: FeishuBotIdentity = {
						id: openId,
						idType: "open_id",
						isBot: true,
						openId,
						...(typeof bot?.app_name === "string" && bot.app_name !== "" ? { name: bot.app_name } : {}),
						...(typeof bot?.avatar_url === "string" && bot.avatar_url !== ""
							? { avatarUrl: bot.avatar_url }
							: {}),
						...(activateStatus === undefined ? {} : { activateStatus }),
						activated: activateStatus === 2,
					};
					this.#identity = identity;
					if (this.#botOpenId === undefined) this.#botOpenId = openId;
					return identity;
				})
				.catch(error => {
					this.#identityPromise = null;
					throw error;
				});
		}
		return this.#identityPromise;
	}

	/** List every group the bot belongs to; Feishu's endpoint excludes p2p chats. */
	async listConversations(): Promise<FeishuConversation[]> {
		const client = this.#requireClient();
		const conversations: FeishuConversation[] = [];
		let pageToken: string | undefined;
		for (;;) {
			const result = await client.im.chat.list({
				params: {
					user_id_type: "open_id",
					page_size: 100,
					...(pageToken === undefined ? {} : { page_token: pageToken }),
				},
			});
			if (result.code !== 0) {
				throw new Error(`Feishu chat list failed: code=${String(result.code)} msg=${result.msg ?? ""}`);
			}
			for (const item of result.data?.items ?? []) {
				const conversation = feishuConversation(item);
				if (!conversation) continue;
				conversations.push(conversation);
				this.#rememberChatMeta(conversation.chatId, {
					...(conversation.name ? { name: conversation.name } : {}),
					external: conversation.external,
				});
			}
			const next = result.data?.page_token;
			if (result.data?.has_more !== true || typeof next !== "string" || next === "" || next === pageToken) break;
			pageToken = next;
		}
		return conversations;
	}

	/** Fetch one group chat's current metadata through `im.chat.get`. */
	async getConversation(chatId: string): Promise<FeishuConversation> {
		const client = this.#requireClient();
		const result = await client.im.chat.get({
			path: { chat_id: chatId },
			params: { user_id_type: "open_id" },
		});
		if (result.code !== 0) {
			throw new Error(`Feishu chat get failed: code=${String(result.code)} msg=${result.msg ?? ""}`);
		}
		const conversation = feishuConversation({ ...result.data, chat_id: chatId });
		if (!conversation) throw new Error(`Feishu chat get returned no data for ${chatId}`);
		this.#rememberChatMeta(conversation.chatId, {
			...(conversation.name ? { name: conversation.name } : {}),
			external: conversation.external,
		});
		return conversation;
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
		this.#identity = null;
		this.#identityPromise = null;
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
		const onBotMembership = this.#options.onBotMembership;
		dispatcher.register({
			"im.chat.member.bot.added_v1": (data: FeishuBotMembershipEvent) =>
				this.#notifyBotMembership("joined", data, onBotMembership),
			"im.chat.member.bot.deleted_v1": (data: FeishuBotMembershipEvent) =>
				this.#notifyBotMembership("left", data, onBotMembership),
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
		this.#identity = null;
		this.#identityPromise = null;
	}

	/** Resolve the bot's own open_id for @mention checks; cached per session. */
	async #resolveBotOpenId(): Promise<string | undefined> {
		if (this.#options.botOpenId) return this.#options.botOpenId;
		if (this.#botOpenId !== undefined) return this.#botOpenId || undefined;
		if (!this.#botOpenIdPromise) {
			this.#botOpenIdPromise = this.getIdentity()
				.then(identity => {
					this.#botOpenId = identity.openId;
					return identity.openId;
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

	#notifyBotMembership(
		action: FeishuBotMembershipAction,
		data: FeishuBotMembershipEvent,
		handler: FeishuBotMembershipHandler | undefined,
	): void {
		try {
			receiveFeishuBotMembership(action, data, membership => {
				this.#rememberChatMeta(membership.chatId, {
					...(membership.name ? { name: membership.name } : {}),
					...(membership.external === undefined ? {} : { external: membership.external }),
				});
				handler?.(membership);
			});
		} catch (error) {
			logger.warn("Feishu bot membership callback failed", {
				action,
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}

	async #onEvent(data: FeishuMessageEvent): Promise<void> {
		const client = this.#requireClient();
		const botOpenId = await this.#resolveBotOpenId();
		await receiveFeishuMessage(data, {
			onMessage: message => {
				if (this.#client === client) this.#onMessage(message);
			},
			attachmentDir: this.#options.attachmentDir,
			maxAttachmentBytes: this.#options.maxAttachmentBytes,
			...(botOpenId ? { botOpenId } : {}),
			botAppId: this.#options.appId,
			...(this.#options.groupMode ? { groupMode: this.#options.groupMode } : {}),
			...(this.#options.respondToBots ? { respondToBots: true } : {}),
			chatMeta: this.#chatMeta,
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
		const uuid = randomUUID();
		const res = await sendFeishuRequest(outboundLimiterFor(client), "image", () =>
			client.im.message.create({
				params: { receive_id_type: "chat_id" },
				data: {
					receive_id: to,
					msg_type: "image",
					content: JSON.stringify({ image_key: imageKey }),
					uuid,
				},
			}),
		);
		if (res.code !== 0) {
			throw new Error(`Feishu image message failed: code=${String(res.code)} msg=${res.msg ?? ""}`);
		}
		if (caption && caption !== "") {
			await this.sendText(to, caption);
		}
	}
}
