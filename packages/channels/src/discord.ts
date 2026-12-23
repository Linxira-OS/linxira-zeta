/**
 * Discord channel — official Bot API over the Gateway v10 WebSocket.
 *
 * Inbound: `MESSAGE_CREATE` from `MESSAGE_CONTENT` (privileged intent) in
 * guild channels, threads, and DMs. A guild message only reaches the agent
 * when the bot is @mentioned, the user replies to one of its messages, or the
 * text is an explicit control command (`!workspace`, `!session`, `!model`,
 * `!status`, …); DMs always do. Prose is never treated as a command, and guild
 * prose still requires a mention/reply. Mentions are stripped before delivery.
 *
 * Threads: Discord reports a thread as its own `channel_id`. Thread channel
 * types are resolved from `GUILD_CREATE` / `THREAD_CREATE` events and, for an
 * unseen channel, one best-effort `GET /channels/:id`; the parent id is kept
 * for allowlist matching and context labels. `peer` remains `channel_id` (the
 * thread channel id), so bindings and sends target the exact conversation.
 *
 * History: the first delivered message of a channel/thread fetches bounded
 * recent messages (`GET /channels/:id/messages?limit<=50`) and injects them
 * once as a context block in that message. DMs are skipped by default. The
 * fetch is best-effort: a missing Read Message History permission or a 404
 * simply leaves the message body unchanged.
 *
 * DMs and group DMs: `MESSAGE_CREATE` does not carry the channel type, so a
 * direct conversation is classified once from `READY.private_channels` or one
 * bounded `GET /channels/:id`. Type 1 is a 1:1 `dm`; type 3 is a `group`
 * surface with the `group:<channel id>` allow key, so a multi-user chat is
 * never silently presented as a 1:1 DM. Discord's group-DM bot surface is
 * best-effort (no thread/history guarantees), not a stable contract.
 *
 * Identity and listing: `getIdentity()` reads `GET /users/@me` and adds the
 * bot application id when READY supplied one. `listConversations()` reports
 * only cached guild channels/threads from gateway dispatches, with a small
 * bounded metadata-refresh budget — it never crawls guilds.
 *
 * Attachments: Discord hands out signed CDN URLs that expire, so they are
 * downloaded immediately (bounded size/count) and reported as local paths.
 *
 * Slash commands are answered locally (`/help`, `/status`) with an ephemeral
 * interaction response — they never start an agent turn, which keeps the
 * three-second interaction deadline out of the turn path.
 *
 * Reconnect: replies to `HELLO` with heartbeats, resumes with `RESUME` when a
 * session id exists, re-IDENTIFYs after `INVALID_SESSION`, and backs off with
 * jitter. Fatal close codes (bad token / disallowed intents) stop the loop and
 * surface `auth-failed` instead of hammering the gateway.
 */

import { logger } from "@linxiraos/pi-utils";
import type { ChannelConversation, ChannelIdentity } from "./adapter";
import {
	DEFAULT_MAX_ATTACHMENT_BYTES,
	DEFAULT_MAX_ATTACHMENTS_PER_MESSAGE,
	storeAttachments,
	type AttachmentSource,
} from "./attachments";
import type {
	ChannelCapabilities,
	ChannelHealth,
	ChannelHealthState,
	ChannelSendOptions,
	ChatChannel,
	ChatImage,
	InboundAttachment,
	InboundMention,
	InboundMessage,
} from "./channel";
import { bunSocketFactory, socketOpen, type SocketFactory, type SocketLike } from "./socket";
import { splitText } from "./text";

export type DiscordInboundHandler = (message: InboundMessage) => void;

/**
 * The bot account behind one Discord instance. Shaped so a future channel-wide
 * identity contract can adopt it without changing the adapter.
 */
export interface DiscordIdentity extends ChannelIdentity {
	/** Contract id: the bot user id. */
	id: string;
	idType: "user_id";
	isBot: true;
	platform: "discord";
	/** Channel instance id, not the bot user id. */
	instanceId: string;
	/** Bot user id from `GET /users/@me` (`id` on the wire). */
	userId: string;
	username: string;
	/** Discord's account-level display name, when set. */
	globalName?: string;
	/** Bot application id, when the gateway READY or user payload supplied it. */
	applicationId?: string;
}

/** One guild channel or thread the adapter has seen. */
export interface DiscordConversation extends ChannelConversation {
	/** Contract id: the Discord channel id. */
	id: string;
	/** Contract surface kind: guild channel or thread. */
	kind: "channel" | "thread";
	guildId: string;
	/** Discord channel id; a thread reports its own id here. */
	channelId: string;
	/** Discord-specific channel surface (text, voice, forum, …). */
	surface: DiscordConversationKind;
	name?: string;
	/** Parent channel for a thread, or a channel's category when Discord reported one. */
	parentId?: string;
	isThread: boolean;
}

export type DiscordConversationKind =
	| "text"
	| "voice"
	| "stage"
	| "announcement"
	| "forum"
	| "media"
	| "thread"
	| "unknown";

export interface DiscordListConversationsOptions {
	/** Restrict the result to one guild. */
	guildId?: string;
	/** Maximum entries returned (default 100, hard cap 200). */
	limit?: number;
}

export interface DiscordChannelOptions {
	instanceId?: string;
	botToken: string;
	onMessage: DiscordInboundHandler;
	/** Gateway URL override (tests). */
	gatewayUrl?: string;
	/** REST origin including the API version (tests). */
	apiBase?: string;
	/** Inbound attachment inbox root; omit to keep expiring URLs only. */
	attachmentDir?: string;
	maxAttachmentBytes?: number;
	maxAttachments?: number;
	/** Recent messages injected once per channel/thread on the first turn; 0 disables. */
	historyLimit?: number;
	/** Character budget for the injected history block (default 4 000). */
	historyMaxChars?: number;
	/** Backfill DM history too (default false: DM history stays out of context). */
	historyInDms?: boolean;
	customFetch?: typeof globalThis.fetch;
	createSocket?: SocketFactory;
	/** Test seams for backoff and scheduling. */
	sleep?: (ms: number) => Promise<void>;
	random?: () => number;
	maxReconnectAttempts?: number;
	/** 0 disables the heartbeat (tests). */
	heartbeat?: boolean;
}

const DEFAULT_GATEWAY = "wss://gateway.discord.gg/?v=10&encoding=json";
const DEFAULT_API_BASE = "https://discord.com/api/v10";
const MAX_TEXT = 2_000;
const DEFAULT_HISTORY_LIMIT = 50;
const MAX_HISTORY_LIMIT = 50;
const DEFAULT_HISTORY_MAX_CHARS = 4_000;
const HISTORY_LINE_MAX_CHARS = 300;
const DEFAULT_CONVERSATIONS_LIMIT = 100;
const MAX_CONVERSATIONS_LIMIT = 200;
/** Metadata refreshes one `listConversations()` call may spend. */
const MAX_CONVERSATION_LOOKUPS = 8;
const INTENTS =
	(1 << 0) | // GUILDS
	(1 << 9) | // GUILD_MESSAGES
	(1 << 12) | // DIRECT_MESSAGES
	(1 << 15); // MESSAGE_CONTENT (privileged)

/** Channel types Discord assigns to a thread (public/private/announcement). */
const THREAD_CHANNEL_TYPES = new Set([10, 11, 12]);

/**
 * Control commands recognized by the channel runtime. A guild message with
 * one of these prefixes needs no mention, because the router answers it
 * locally (or explicitly dispatches a task); every other guild message still
 * needs a mention or reply. `bare`/`args` mirror the router exactly: a form
 * the router would not consume must never leak into an AI turn.
 */
const CONTROL_COMMANDS: readonly { prefix: string; bare: boolean; args: boolean }[] = [
	{ prefix: "!workspace", bare: true, args: true },
	{ prefix: "!session", bare: false, args: true },
	{ prefix: "!model", bare: true, args: true },
	{ prefix: "!status", bare: true, args: false },
	{ prefix: "!help", bare: true, args: true },
	{ prefix: "!hello", bare: true, args: true },
	{ prefix: "!helo", bare: true, args: true },
	{ prefix: "!agent", bare: true, args: true },
	{ prefix: "!lang", bare: false, args: true },
	{ prefix: "!plan", bare: true, args: true },
	{ prefix: "!work", bare: true, args: true },
	{ prefix: "!draft", bare: false, args: true },
];

/** Full-width punctuation typed by Chinese IMEs maps to its ASCII control form. */
const FULL_WIDTH_COMMAND_MAP: Record<string, string> = {
	"！": "!",
	"＠": "@",
	"＊": "*",
	"：": ":",
	"　": " ",
};

/** Close codes that mean "do not reconnect": bad auth, intents, or shard config. */
const FATAL_CLOSE_CODES = new Set([4004, 4010, 4011, 4012, 4013, 4014]);

interface DiscordChannelInfo {
	id: string;
	/** Discord channel type; 1 is a DM, 3 a group DM, 10/11/12 are threads. */
	type?: number;
	parentId?: string;
	name?: string;
	guildId?: string;
}

interface DiscordUser {
	id?: string;
	username?: string;
	global_name?: string | null;
	bot?: boolean;
}

interface DiscordAttachmentPayload {
	id?: string;
	filename?: string;
	content_type?: string | null;
	size?: number;
	url?: string;
}

interface DiscordMessagePayload {
	id?: string;
	channel_id?: string;
	guild_id?: string | null;
	content?: string;
	author?: DiscordUser;
	mentions?: DiscordUser[];
	attachments?: DiscordAttachmentPayload[];
	message_reference?: { message_id?: string };
	referenced_message?: {
		author?: DiscordUser;
		content?: string;
		timestamp?: string;
		attachments?: DiscordAttachmentPayload[];
	} | null;
	message_snapshots?: Array<{
		author?: DiscordUser;
		content?: string;
		timestamp?: string;
		attachments?: DiscordAttachmentPayload[];
	}>;
	timestamp?: string;
}

interface DiscordInteractionPayload {
	id?: string;
	application_id?: string;
	token?: string;
	type?: number;
	data?: { name?: string };
	channel_id?: string;
}

interface GatewayPayload {
	op?: number;
	d?: unknown;
	t?: string;
	s?: number;
}

function record(value: unknown): Record<string, unknown> | null {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}

function text(value: unknown): string {
	return typeof value === "string" ? value : "";
}

function number(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function isThreadChannelType(type: number | undefined): boolean {
	return type !== undefined && THREAD_CHANNEL_TYPES.has(type);
}

/** Deterministic guild-first, parents-before-threads, id-ordered listing. */
function compareConversations(left: DiscordConversation, right: DiscordConversation): number {
	if (left.guildId !== right.guildId) return left.guildId < right.guildId ? -1 : 1;
	if (left.isThread !== right.isThread) return left.isThread ? 1 : -1;
	return left.channelId < right.channelId ? -1 : left.channelId > right.channelId ? 1 : 0;
}

/** Map a Discord channel type to the platform surface reported by the adapter. */
function conversationSurface(type: number | undefined): DiscordConversationKind {
	switch (type) {
		case 0:
			return "text";
		case 2:
			return "voice";
		case 5:
			return "announcement";
		case 10:
		case 11:
		case 12:
			return "thread";
		case 13:
			return "stage";
		case 15:
			return "forum";
		case 16:
			return "media";
		default:
			return "unknown";
	}
}

/** A channel object from `GUILD_CREATE`, `THREAD_CREATE`, or `GET /channels/:id`. */
function parseChannelInfo(value: unknown): DiscordChannelInfo | undefined {
	const channel = record(value);
	const id = text(channel?.id);
	if (id === "") return undefined;
	const type = number(channel?.type);
	const parentId = text(channel?.parent_id);
	const name = text(channel?.name);
	const guildId = text(channel?.guild_id);
	return {
		id,
		...(type === undefined ? {} : { type }),
		...(parentId === "" ? {} : { parentId }),
		...(name === "" ? {} : { name }),
		...(guildId === "" ? {} : { guildId }),
	};
}

/**
 * True only for a command-shaped message. The boundary is strict: `!planning`
 * is prose, while `!plan` / `!plan <task>` are commands. This is the gate that
 * keeps non-mentioned guild prose out of the runtime.
 */
function isControlCommandText(value: string): boolean {
	// Normalize full-width IME punctuation (`!`/`@`/`*`/`:`) first so the
	// grammar does not depend on the input method.
	const lower = value
		.replace(/[！＠＊：　]/g, ch => FULL_WIDTH_COMMAND_MAP[ch] ?? ch)
		.trim()
		.toLowerCase();
	if (!lower.startsWith("!")) return false;
	for (const command of CONTROL_COMMANDS) {
		if (!lower.startsWith(command.prefix)) continue;
		const rest = lower.slice(command.prefix.length);
		if (rest === "") return command.bare;
		if (rest.startsWith(" ")) return command.args;
	}
	return false;
}

/** Compact one REST message into a single readable context line. */
function historyLine(message: unknown): string | undefined {
	const item = record(message);
	const author = record(item?.author);
	const name = text(author?.global_name) || text(author?.username) || text(author?.id);
	if (name === "") return undefined;
	const body = text(item?.content)
		.replace(/<@!?(\d+)>/g, "@$1")
		.replace(/<@&(\d+)>/g, "@role")
		.replace(/<#(\d+)>/g, "#channel")
		.replace(/\s+/g, " ")
		.trim();
	const attachments = Array.isArray(item?.attachments) ? item.attachments.length : 0;
	if (body === "" && attachments === 0) return undefined;
	const suffix =
		attachments > 0 ? `${body === "" ? "" : " "}[${attachments} attachment${attachments === 1 ? "" : "s"}]` : "";
	const bot = author?.bot === true ? " [bot]" : "";
	return `- ${name}${bot}: ${body.slice(0, HISTORY_LINE_MAX_CHARS - 1)}${body.length > HISTORY_LINE_MAX_CHARS ? "…" : ""}${suffix}`;
}

/** The bot user id from a `READY` payload. */
function readyUserId(d: unknown): string {
	const ready = record(d);
	const user = record(ready?.user);
	return text(user?.id);
}

/** `resume_gateway_url`, when the platform supplied one. */
function readyResumeUrl(d: unknown): string | undefined {
	const value = text(record(d)?.resume_gateway_url);
	return value === "" ? undefined : `${value.replace(/\/+$/, "")}/?v=10&encoding=json`;
}

export class DiscordChannel implements ChatChannel {
	readonly id: string;
	readonly platform = "discord" as const;
	readonly capabilities: ChannelCapabilities = {
		maxTextLength: MAX_TEXT,
		supportsImages: true,
		supportsFiles: true,
		supportsTyping: true,
	};

	readonly #botToken: string;
	readonly #onMessage: DiscordInboundHandler;
	readonly #gatewayUrl: string;
	readonly #apiBase: string;
	readonly #attachmentDir: string | undefined;
	readonly #maxAttachmentBytes: number;
	readonly #maxAttachments: number;
	readonly #historyLimit: number;
	readonly #historyMaxChars: number;
	readonly #historyInDms: boolean;
	readonly #fetch: typeof globalThis.fetch;
	readonly #createSocket: SocketFactory;
	readonly #sleep: (ms: number) => Promise<void>;
	readonly #random: () => number;
	readonly #maxReconnectAttempts: number;
	readonly #heartbeatEnabled: boolean;

	#socket: SocketLike | null = null;
	#started = false;
	#closed = false;
	#botUserId = "";
	#applicationId = "";
	#sessionId: string | null = null;
	#resumeUrl: string | undefined;
	#seq: number | null = null;
	#heartbeatTimer: ReturnType<typeof setInterval> | null = null;
	#heartbeatAcked = true;
	#reconnectTask: Promise<void> | null = null;
	#reconnectAttempts = 0;
	#lastMessageId = "";
	/** Channel/thread metadata learned from gateway events or one REST lookup. */
	readonly #channelInfo = new Map<string, DiscordChannelInfo>();
	readonly #channelLookups = new Map<string, Promise<DiscordChannelInfo | undefined>>();
	readonly #channelLookupFailed = new Set<string>();
	/** Peers whose one-time history block was already attempted. */
	readonly #historyDone = new Set<string>();
	#health: ChannelHealth = { state: "stopped", since: Date.now() };

	constructor(options: DiscordChannelOptions) {
		this.id = options.instanceId ?? "discord";
		this.#botToken = options.botToken;
		this.#onMessage = options.onMessage;
		this.#gatewayUrl = options.gatewayUrl ?? DEFAULT_GATEWAY;
		this.#apiBase = (options.apiBase ?? DEFAULT_API_BASE).replace(/\/+$/, "");
		this.#attachmentDir = options.attachmentDir;
		this.#maxAttachmentBytes = options.maxAttachmentBytes ?? DEFAULT_MAX_ATTACHMENT_BYTES;
		this.#maxAttachments = options.maxAttachments ?? DEFAULT_MAX_ATTACHMENTS_PER_MESSAGE;
		const historyLimit = Math.floor(options.historyLimit ?? DEFAULT_HISTORY_LIMIT);
		this.#historyLimit = Number.isFinite(historyLimit)
			? Math.min(MAX_HISTORY_LIMIT, Math.max(0, historyLimit))
			: DEFAULT_HISTORY_LIMIT;
		const historyMaxChars = options.historyMaxChars ?? DEFAULT_HISTORY_MAX_CHARS;
		this.#historyMaxChars = Number.isFinite(historyMaxChars)
			? Math.max(0, historyMaxChars)
			: DEFAULT_HISTORY_MAX_CHARS;
		this.#historyInDms = options.historyInDms === true;
		this.#fetch = options.customFetch ?? globalThis.fetch;
		this.#createSocket = options.createSocket ?? bunSocketFactory;
		this.#sleep = options.sleep ?? (ms => Bun.sleep(ms));
		this.#random = options.random ?? Math.random;
		this.#maxReconnectAttempts = options.maxReconnectAttempts ?? Number.POSITIVE_INFINITY;
		this.#heartbeatEnabled = options.heartbeat !== false;
	}

	getHealth(): ChannelHealth {
		return { ...this.#health };
	}

	/** The bot account behind this instance (`GET /users/@me`). */
	async getIdentity(): Promise<DiscordIdentity> {
		const payload = record(await this.#api("/users/@me", { method: "GET" }));
		const userId = text(payload?.id);
		if (userId === "") throw new Error("Discord identity lookup returned no user id");
		// Keep mention matching correct even if READY raced with this call.
		this.#botUserId = userId;
		const username = text(payload?.username);
		const globalName = text(payload?.global_name);
		const applicationId = this.#applicationId || text(payload?.application_id);
		if (applicationId !== "") this.#applicationId = applicationId;
		return {
			id: userId,
			idType: "user_id",
			isBot: true,
			platform: "discord",
			instanceId: this.id,
			userId,
			username,
			...(globalName === "" ? {} : { globalName }),
			...(applicationId === "" ? {} : { applicationId }),
		};
	}

	/**
	 * Guild channels and threads learned from `GUILD_CREATE`,
	 * `THREAD_CREATE`/`THREAD_LIST_SYNC`, and bounded single-channel lookups.
	 * Discord gives a bot no bounded "all guilds" listing, so this never
	 * crawls guilds and is capped by `limit` plus a small refresh budget.
	 */
	async listConversations(options: DiscordListConversationsOptions = {}): Promise<DiscordConversation[]> {
		const requested = options.limit ?? DEFAULT_CONVERSATIONS_LIMIT;
		const limit = Number.isFinite(requested)
			? Math.min(MAX_CONVERSATIONS_LIMIT, Math.max(0, Math.floor(requested)))
			: DEFAULT_CONVERSATIONS_LIMIT;
		if (limit === 0) return [];

		const candidates = [...this.#channelInfo.values()].filter(info => {
			if (info.guildId === undefined || info.guildId === "") return false;
			if (info.type === 4 || info.type === 14) return false;
			return options.guildId === undefined || info.guildId === options.guildId;
		});

		// Partial CHANNEL_CREATE events can omit the type. Refresh at most
		// `limit` such entries (and never more than the hard cap) so one
		// listing call cannot become a guild crawl.
		let lookups = Math.min(MAX_CONVERSATION_LOOKUPS, limit);
		for (const info of candidates) {
			if (lookups === 0) break;
			if (info.type !== undefined) continue;
			lookups--;
			await this.#resolveChannelInfo(info.id, true);
		}

		const conversations: DiscordConversation[] = [];
		for (const info of this.#channelInfo.values()) {
			if (info.guildId === undefined || info.guildId === "") continue;
			if (info.type === 4 || info.type === 14) continue;
			if (options.guildId !== undefined && info.guildId !== options.guildId) continue;
			const isThread = isThreadChannelType(info.type);
			conversations.push({
				id: info.id,
				kind: isThread ? "thread" : "channel",
				guildId: info.guildId,
				channelId: info.id,
				surface: conversationSurface(info.type),
				external: false,
				...(info.name === undefined ? {} : { name: info.name, title: info.name }),
				...(info.parentId === undefined ? {} : { parentId: info.parentId }),
				isThread,
			});
		}
		conversations.sort(compareConversations);
		return conversations.slice(0, limit);
	}

	async start(): Promise<void> {
		if (this.#started) return;
		this.#started = true;
		this.#closed = false;
		this.#setHealth("connecting", "opening gateway");
		await this.#dial();
	}

	async stop(): Promise<void> {
		if (!this.#started) return;
		this.#started = false;
		this.#closed = true;
		this.#stopHeartbeat();
		const socket = this.#socket;
		this.#socket = null;
		socket?.close(1000, "channel stopped");
		this.#setHealth("stopped");
	}

	async sendTyping(to: string): Promise<void> {
		await this.#api(`/channels/${encodeURIComponent(to)}/typing`, { method: "POST" }).catch(() => {});
	}

	async sendText(to: string, body: string, options?: ChannelSendOptions): Promise<void> {
		const chunks = splitText(body, MAX_TEXT);
		for (const [index, chunk] of chunks.entries()) {
			const replyTo = index === 0 ? options?.replyToMessageId : undefined;
			await this.#api(`/channels/${encodeURIComponent(to)}/messages`, {
				method: "POST",
				body: JSON.stringify({
					content: chunk,
					...(replyTo ? { message_reference: { message_id: replyTo, fail_if_not_exists: false } } : {}),
				}),
			});
		}
	}

	async sendImage(to: string, image: ChatImage, caption?: string): Promise<void> {
		await this.#sendFiles(to, [{ data: image.data, name: "image.png", mime: image.mime }], caption);
	}

	async sendFile(
		to: string,
		file: { data: Uint8Array; name: string; mime?: string },
		caption?: string,
	): Promise<void> {
		await this.#sendFiles(to, [file], caption);
	}

	async #sendFiles(
		to: string,
		files: readonly { data: Uint8Array; name: string; mime?: string }[],
		caption?: string,
	): Promise<void> {
		const form = new FormData();
		const attachments = files.map((file, index) => ({ id: String(index), filename: file.name }));
		form.append("payload_json", JSON.stringify({ content: caption ?? "", attachments }));
		for (const [index, file] of files.entries()) {
			form.append(
				`files[${index}]`,
				new Blob([file.data], { type: file.mime ?? "application/octet-stream" }),
				file.name,
			);
		}
		await this.#api(`/channels/${encodeURIComponent(to)}/messages`, { method: "POST", body: form });
	}

	#setHealth(state: ChannelHealthState, detail?: string, lastError?: string): void {
		this.#health = {
			state,
			since: Date.now(),
			...(detail ? { detail } : {}),
			...(lastError ? { lastError } : {}),
			...(this.#health.lastInboundAt === undefined ? {} : { lastInboundAt: this.#health.lastInboundAt }),
		};
	}

	/** One REST call with 429 handling; errors never echo the token. */
	async #api(pathname: string, init: RequestInit): Promise<unknown> {
		const headers: Record<string, string> = {
			authorization: `Bot ${this.#botToken}`,
			...(init.body instanceof FormData ? {} : { "content-type": "application/json" }),
		};
		for (let attempt = 0; ; attempt++) {
			const response = await this.#fetch(`${this.#apiBase}${pathname}`, { ...init, headers });
			if (response.status === 429) {
				const body = record(await response.json().catch(() => null));
				const retryAfter = number(body?.retry_after) ?? Number(response.headers.get("retry-after") ?? "1");
				if (attempt >= 2) throw new Error(`Discord rate limited on ${pathname}`);
				await this.#sleep(Math.max(0, retryAfter) * 1_000 + 100 + Math.floor(this.#random() * 400));
				continue;
			}
			if (response.status === 401) throw new Error("Discord rejected the bot token (HTTP 401)");
			if (!response.ok) {
				const detail = await response.text().catch(() => "");
				throw new Error(
					`Discord ${pathname} failed (HTTP ${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`,
				);
			}
			if (response.status === 204) return undefined;
			return await response.json().catch(() => undefined);
		}
	}

	/** Dial once; resolves when the socket is open (READY arrives later). */
	#dial(): Promise<void> {
		const url = this.#sessionId && this.#resumeUrl ? this.#resumeUrl : this.#gatewayUrl;
		const { promise, resolve, reject } = Promise.withResolvers<void>();
		let settled = false;
		let socket: SocketLike;
		try {
			socket = this.#createSocket(url, {});
		} catch (error) {
			reject(error instanceof Error ? error : new Error(String(error)));
			return promise;
		}
		this.#socket = socket;
		socket.onOpen(() => {
			if (settled) return;
			settled = true;
			this.#reconnectAttempts = 0;
			this.#setHealth("connecting", "gateway open");
			resolve();
		});
		socket.onError(error => {
			const message = error instanceof Error ? error.message : "gateway error";
			this.#setHealth("degraded", undefined, message);
			if (settled) return;
			settled = true;
			reject(new Error(`Discord gateway connection failed: ${message}`));
		});
		socket.onClose((code, reason) => {
			if (this.#socket === socket) this.#socket = null;
			this.#stopHeartbeat();
			if (!this.#started || this.#closed) {
				this.#setHealth("stopped");
				return;
			}
			if (!settled) {
				settled = true;
				reject(new Error(`Discord gateway closed before ready (code ${code}${reason ? `: ${reason}` : ""})`));
			}
			if (FATAL_CLOSE_CODES.has(code)) {
				const detail =
					code === 4004
						? "invalid bot token"
						: code === 4013 || code === 4014
							? "MESSAGE_CONTENT intent is not enabled for this bot"
							: `gateway closed with code ${code}`;
				this.#setHealth("auth-failed", detail, detail);
				return;
			}
			this.#scheduleReconnect(`gateway closed (code ${code})`);
		});
		socket.onMessage(data => this.#handleFrame(data));
		return promise;
	}

	#scheduleReconnect(detail: string): void {
		if (this.#closed || !this.#started || this.#reconnectTask) return;
		this.#setHealth("connecting", detail);
		this.#reconnectTask = (async () => {
			try {
				while (this.#started && !this.#closed) {
					if (this.#reconnectAttempts >= this.#maxReconnectAttempts) {
						this.#setHealth("degraded", "reconnect attempts exhausted");
						return;
					}
					const attempt = this.#reconnectAttempts++;
					const delay = Math.min(60_000, 1_000 * 2 ** attempt) * (0.8 + this.#random() * 0.4);
					await this.#sleep(Math.round(delay));
					if (this.#closed || !this.#started) return;
					try {
						await this.#dial();
						return;
					} catch (error) {
						this.#setHealth("degraded", undefined, error instanceof Error ? error.message : String(error));
					}
				}
			} finally {
				this.#reconnectTask = null;
			}
		})();
	}

	#sendOp(op: number, d: unknown): void {
		if (!socketOpen(this.#socket)) return;
		this.#socket?.send(JSON.stringify({ op, d }));
	}

	#identify(): void {
		this.#sendOp(2, {
			token: this.#botToken,
			intents: INTENTS,
			properties: { os: process.platform, browser: "zeta", device: "zeta" },
		});
	}

	#handleFrame(raw: string): void {
		let payload: GatewayPayload;
		try {
			payload = JSON.parse(raw) as GatewayPayload;
		} catch {
			return;
		}
		if (typeof payload.s === "number") this.#seq = payload.s;
		switch (payload.op) {
			case 10: {
				const interval = number(record(payload.d)?.["heartbeat_interval"]) ?? 41_250;
				this.#startHeartbeat(interval);
				if (this.#sessionId && this.#seq !== null) {
					this.#sendOp(6, { token: this.#botToken, session_id: this.#sessionId, seq: this.#seq });
				} else {
					this.#identify();
				}
				return;
			}
			case 11:
				this.#heartbeatAcked = true;
				return;
			case 1:
				this.#heartbeatAcked = true;
				this.#sendOp(1, this.#seq);
				return;
			case 7:
				this.#socket?.close(4000, "reconnect requested");
				return;
			case 9:
				this.#sessionId = null;
				this.#seq = null;
				this.#resumeUrl = undefined;
				this.#identify();
				return;
			case 0:
				this.#handleDispatch(payload);
				return;
			default:
				return;
		}
	}

	#startHeartbeat(interval: number): void {
		if (!this.#heartbeatEnabled) return;
		this.#stopHeartbeat();
		this.#heartbeatAcked = true;
		const beat = (): void => {
			if (!this.#started || this.#closed) return;
			if (!this.#heartbeatAcked) {
				this.#socket?.terminate?.();
				this.#socket?.close(4000, "heartbeat ack missing");
				return;
			}
			this.#heartbeatAcked = false;
			this.#sendOp(1, this.#seq);
		};
		const first = setTimeout(beat, Math.floor(interval * this.#random()));
		(first as { unref?: () => void }).unref?.();
		this.#heartbeatTimer = setInterval(beat, interval);
		(this.#heartbeatTimer as { unref?: () => void }).unref?.();
	}

	#stopHeartbeat(): void {
		if (this.#heartbeatTimer) {
			clearInterval(this.#heartbeatTimer);
			this.#heartbeatTimer = null;
		}
	}

	#handleDispatch(payload: GatewayPayload): void {
		switch (payload.t) {
			case "READY": {
				const ready = record(payload.d);
				this.#botUserId = readyUserId(payload.d);
				this.#applicationId = text(record(ready?.application)?.id);
				this.#sessionId = text(ready?.session_id);
				this.#resumeUrl = readyResumeUrl(payload.d);
				// READY carries the bot's DM and group-DM channels. Caching them
				// here classifies direct conversations without an extra REST call.
				const privateChannels = ready?.private_channels;
				if (Array.isArray(privateChannels)) {
					for (const privateChannel of privateChannels) this.#rememberChannel(privateChannel);
				}
				this.#setHealth("ready", "gateway ready");
				return;
			}
			case "RESUMED":
				this.#setHealth("ready", "gateway resumed");
				return;
			case "GUILD_CREATE": {
				const guild = record(payload.d);
				for (const channel of [
					...(Array.isArray(guild?.channels) ? guild.channels : []),
					...(Array.isArray(guild?.threads) ? guild.threads : []),
				]) {
					this.#rememberChannel(channel);
				}
				return;
			}
			case "THREAD_LIST_SYNC": {
				const data = record(payload.d);
				const threads = Array.isArray(data?.threads) ? data.threads : [];
				for (const thread of threads) this.#rememberChannel(thread);
				return;
			}
			case "CHANNEL_CREATE":
			case "CHANNEL_UPDATE":
			case "THREAD_CREATE":
			case "THREAD_UPDATE": {
				this.#rememberChannel(payload.d);
				return;
			}
			case "CHANNEL_DELETE":
			case "THREAD_DELETE": {
				const id = text(record(payload.d)?.id);
				if (id !== "") {
					this.#channelInfo.delete(id);
					this.#channelLookupFailed.delete(id);
				}
				return;
			}
			case "MESSAGE_CREATE": {
				const message = payload.d as DiscordMessagePayload;
				void this.#handleMessage(message).catch(error => {
					logger.warn("Discord message handling failed", {
						error: error instanceof Error ? error.message : String(error),
					});
				});
				return;
			}
			case "INTERACTION_CREATE": {
				void this.#handleInteraction(payload.d as DiscordInteractionPayload).catch(error => {
					logger.warn("Discord interaction failed", {
						error: error instanceof Error ? error.message : String(error),
					});
				});
				return;
			}
			default:
				return;
		}
	}

	/** Render the quoted message (or its snapshot) as prompt context. */
	#replyContext(message: DiscordMessagePayload): string | undefined {
		const quoted = message.referenced_message;
		const snapshot = message.message_snapshots?.[0];
		const source = quoted ?? snapshot;
		if (!source) return undefined;
		const author = source.author?.global_name || source.author?.username || source.author?.id;
		const content = text(source.content).trim();
		const attachments = (source.attachments ?? []).map(item => text(item.filename) || text(item.url)).filter(Boolean);
		const body = [content, ...attachments.map(name => `[attachment: ${name}]`)].filter(Boolean).join("\n");
		if (author === undefined && body === "") return undefined;
		return `[Discord reply${author ? ` to @${author}` : ""}${source.timestamp ? ` at ${source.timestamp}` : ""}:\n${body || "[no text]"}]`;
	}

	async #handleMessage(message: DiscordMessagePayload): Promise<void> {
		const messageId = text(message.id);
		if (messageId === "" || messageId === this.#lastMessageId) return;
		this.#lastMessageId = messageId;

		const author = message.author;
		if (!author || author.bot === true) return;
		const senderId = text(author.id);
		if (senderId === "" || senderId === this.#botUserId) return;

		const peer = text(message.channel_id);
		if (peer === "") return;
		const guildId = text(message.guild_id);
		const isDirect = guildId === "";
		const rawBody = text(message.content);
		let body = rawBody;
		if (this.#botUserId !== "") {
			body = body.replaceAll(`<@${this.#botUserId}>`, " ").replaceAll(`<@!${this.#botUserId}>`, " ");
		}
		body = body.trim();

		const mentioned =
			this.#botUserId !== "" &&
			(rawBody.includes(`<@${this.#botUserId}>`) ||
				rawBody.includes(`<@!${this.#botUserId}>`) ||
				(message.mentions ?? []).some(user => user.id === this.#botUserId));
		const repliedToBot = message.referenced_message?.author?.id === this.#botUserId;
		const replyContext = this.#replyContext(message);
		// A plain control command is served by the router without a mention;
		// every other guild message still needs a mention or a reply.
		const command = isControlCommandText(rawBody) || isControlCommandText(body);
		if (!isDirect && !mentioned && !repliedToBot && !command) return;

		const hasListedAttachments = (message.attachments ?? []).some(item => text(item.url) !== "");
		if (body === "" && !hasListedAttachments) return;

		// Discord's MESSAGE_CREATE omits the channel type for DMs, so a direct
		// conversation is classified once from READY.private_channels or one
		// bounded GET /channels/:id. Only an explicit type-1 channel is a 1:1
		// DM; type 3 is a group DM and an unavailable lookup stays non-private
		// (group policy: mention/reply gate, no private-DM memory scope).
		let info: DiscordChannelInfo | undefined;
		if (isDirect) info = await this.#resolveChannelInfo(peer);
		const isPrivateDm = isDirect && info?.type === 1;
		const isGroupDm = isDirect && info?.type === 3;
		if (!isPrivateDm && !mentioned && !repliedToBot && !command) return;

		// Guild prose above was gated before resolving metadata; accepted guild
		// messages and direct chats now resolve metadata and attachments in
		// parallel.
		const attachmentsTask = command ? Promise.resolve<InboundAttachment[]>([]) : this.#downloadAttachments(message);
		const [resolvedInfo, attachments] = await Promise.all([
			isDirect ? Promise.resolve(info) : this.#resolveChannelInfo(peer),
			attachmentsTask,
		]);
		info = resolvedInfo;
		// Keep guild provenance for listConversations() without overwriting the
		// type/parent/name the lookup just found.
		if (!isDirect) this.#rememberChannel({ id: peer, guild_id: guildId });
		const isThread = !isDirect && isThreadChannelType(info?.type);
		// The cached guild channel/thread already carries its name; no extra REST
		// call is made just to label the inbound message.
		const chatName = text(info?.name);

		if (!command && this.#shouldBackfill(isPrivateDm) && !this.#historyDone.has(peer)) {
			this.#historyDone.add(peer);
			const history = await this.#recentHistory(peer, messageId, info, isPrivateDm);
			if (history) body = body === "" ? history : `${history}\n\n${body}`;
		}

		const timestamp = Date.parse(text(message.timestamp));
		const replyTo = text(message.message_reference?.message_id);
		let allowKeys: string[];
		if (isDirect) {
			// A group DM is multi-user: expose its own key instead of letting a
			// 1:1 DM allow entry look like a match. `peer` still routes replies.
			allowKeys = isGroupDm ? [`group:${peer}`] : [peer];
		} else {
			allowKeys = [
				peer,
				guildId === "" ? "" : `guild:${guildId}`,
				...(isThread && info?.parentId ? [info.parentId] : []),
			].filter(key => key !== "");
		}
		const mentions = (message.mentions ?? []).flatMap((user): InboundMention[] => {
			const id = text(user.id);
			if (id === "") return [];
			const name = text(user.global_name) || text(user.username);
			return [{ id, ...(name === "" ? {} : { name }), type: user.bot === true ? "bot" : "user" }];
		});
		const chatType: InboundMessage["chatType"] = isPrivateDm
			? "dm"
			: isDirect
				? "group"
				: isThread
					? "thread"
					: "channel";

		this.#health = { ...this.#health, lastInboundAt: Date.now() };
		this.#onMessage({
			peer,
			chatType,
			...(chatName === "" ? {} : { chatName }),
			senderId,
			senderName: text(author.global_name) || text(author.username) || senderId,
			body,
			messageId,
			...(isThread ? { threadId: peer } : {}),
			...(replyTo === "" ? {} : { replyToMessageId: replyTo }),
			...(replyContext === undefined ? {} : { replyContext }),
			...(mentions.length > 0 ? { mentions } : {}),
			...(attachments.length > 0 ? { attachments } : {}),
			allowKeys,
			ts: Number.isFinite(timestamp) ? timestamp : Date.now(),
		});
	}

	/** Cache a channel object from a gateway dispatch (guild channels + threads). */
	#rememberChannel(value: unknown): void {
		const info = parseChannelInfo(value);
		if (!info) return;
		const previous = this.#channelInfo.get(info.id);
		this.#channelInfo.set(info.id, { ...previous, ...info });
		this.#channelLookupFailed.delete(info.id);
	}

	/**
	 * One REST lookup per unseen channel; a missing channel or missing
	 * permission is remembered so every later message does not retry it.
	 * `refresh` retries a cached entry whose type is still unknown; the caller
	 * bounds how often that can happen.
	 */
	async #resolveChannelInfo(channelId: string, refresh = false): Promise<DiscordChannelInfo | undefined> {
		const cached = this.#channelInfo.get(channelId);
		if (cached && !(refresh && cached.type === undefined)) return cached;
		if (this.#channelLookupFailed.has(channelId)) return cached;
		const pending = this.#channelLookups.get(channelId);
		if (pending) return await pending;
		const lookup = (async (): Promise<DiscordChannelInfo | undefined> => {
			try {
				const payload = await this.#api(`/channels/${encodeURIComponent(channelId)}`, { method: "GET" });
				const info = parseChannelInfo(payload);
				if (!info) {
					this.#channelLookupFailed.add(channelId);
					return cached;
				}
				this.#rememberChannel(payload);
				return this.#channelInfo.get(channelId) ?? info;
			} catch {
				this.#channelLookupFailed.add(channelId);
				return cached;
			} finally {
				this.#channelLookups.delete(channelId);
			}
		})();
		this.#channelLookups.set(channelId, lookup);
		return await lookup;
	}

	#shouldBackfill(isDirect: boolean): boolean {
		return this.#historyLimit > 0 && this.#historyMaxChars > 0 && (!isDirect || this.#historyInDms);
	}

	/**
	 * Bounded recent history for the first delivered message of a peer. It is
	 * one context block inside that message, not separate inbound turns, so the
	 * session transcript is not replayed on every message.
	 */
	async #recentHistory(
		peer: string,
		messageId: string,
		info: DiscordChannelInfo | undefined,
		isDirect: boolean,
	): Promise<string | undefined> {
		const payload = await this.#api(`/channels/${encodeURIComponent(peer)}/messages?limit=${this.#historyLimit}`, {
			method: "GET",
		}).catch(() => undefined);
		if (!Array.isArray(payload)) return undefined;
		const lines: string[] = [];
		let used = 0;
		for (const item of payload) {
			if (lines.length >= this.#historyLimit) break;
			if (text(record(item)?.id) === messageId) continue;
			const line = historyLine(item);
			if (!line) continue;
			const room = this.#historyMaxChars - used - (lines.length > 0 ? 1 : 0);
			if (room <= 0) break;
			const clipped = line.length <= room ? line : `${line.slice(0, Math.max(0, room - 1))}…`;
			lines.push(clipped);
			used += clipped.length + 1;
		}
		if (lines.length === 0) return undefined;
		lines.reverse();
		const label = this.#channelLabel(peer, info, isDirect);
		const noun = lines.length === 1 ? "message" : "messages";
		return `[Discord context — ${label}; ${lines.length} recent ${noun} before this message]\n${lines.join("\n")}\n[End of Discord context]`;
	}

	/** Human label from the cache, always backed by the ids Discord gave us. */
	#channelLabel(peer: string, info: DiscordChannelInfo | undefined, isDirect: boolean): string {
		if (isDirect) return info?.type === 3 ? `group DM ${peer}` : `DM ${peer}`;
		if (isThreadChannelType(info?.type)) {
			const parent = info?.parentId ? this.#channelInfo.get(info.parentId) : undefined;
			const parentLabel = info?.parentId ? (parent?.name ? `#${parent.name}` : `channel ${info.parentId}`) : "";
			const threadLabel = info?.name ? `#${info.name}` : `thread ${peer}`;
			const ids = info?.parentId ? `thread ${peer}, parent ${info.parentId}` : `thread ${peer}`;
			return parentLabel === "" ? `${threadLabel} (${ids})` : `${parentLabel} / ${threadLabel} (${ids})`;
		}
		return info?.name ? `#${info.name} (channel ${peer})` : `channel ${peer}`;
	}

	async #downloadAttachments(message: DiscordMessagePayload): Promise<InboundAttachment[]> {
		const listed = (message.attachments ?? []).filter(item => text(item.url) !== "");
		if (listed.length === 0) return [];
		const sources: AttachmentSource[] = listed.map(item => ({
			url: text(item.url),
			name: text(item.filename),
			...(text(item.content_type) ? { mime: text(item.content_type) } : {}),
			kind: text(item.content_type).startsWith("image/") ? "image" : "file",
		}));
		if (!this.#attachmentDir) {
			return sources.map(source => ({
				kind: source.kind ?? "file",
				...(source.url ? { url: source.url } : {}),
				...(source.name ? { name: source.name } : {}),
			}));
		}
		return await storeAttachments(sources, {
			dir: this.#attachmentDir,
			messageKey: text(message.id) || crypto.randomUUID(),
			maxBytes: this.#maxAttachmentBytes,
			maxPerMessage: this.#maxAttachments,
			fetch: this.#fetch,
		});
	}

	async #handleInteraction(interaction: DiscordInteractionPayload): Promise<void> {
		const id = text(interaction.id);
		const token = text(interaction.token);
		if (id === "" || token === "") return;
		const name = text(interaction.data?.name);
		const content =
			name === "status"
				? `Zeta channel: ${this.#health.state}${this.#health.detail ? ` (${this.#health.detail})` : ""}`
				: "Zeta bot is online. Send a message here to talk to the agent.";
		await this.#api(`/interactions/${id}/${token}/callback`, {
			method: "POST",
			body: JSON.stringify({ type: 4, data: { content, flags: 64 } }),
		});
	}
}
