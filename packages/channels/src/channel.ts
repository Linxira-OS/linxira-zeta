/**
 * Minimal IM channel abstraction for `zetacode serve` (web/desktop mode only).
 *
 * A `ChatChannel` owns one platform connection: start/stop lifecycle plus
 * outbound text/image delivery. Inbound messages are pushed through the
 * channel's `onMessage` callback (registered at construction) into the
 * coordinator session via `ChannelHost.deliver`.
 *
 * Inbound messages are structured rather than `(peer, body, messageId)` so a
 * platform can report the sender, the chat type, reply targets, and
 * attachments without inventing a second callback. The runtime flattens that
 * shape into the IRC body the agent sees (see `inboundBody` in `index.ts`).
 */

/** A platform. Not unique in a runtime: several instances may share one. */
export type ChannelPlatform = "wechat" | "feishu" | "telegram" | "discord" | "qq" | "slack";

/** Compatibility name for the platform type (no runtime authority of its own). */
export type ChannelId = ChannelPlatform;

/** Stable, immutable instance id; the namespace for every runtime key. */
export type ChannelInstanceId = string;

/** Every instance is deny-by-default; the allowlist must be non-empty. */
export const DENY_BY_DEFAULT_CHANNELS: readonly ChannelPlatform[] = [
	"wechat",
	"feishu",
	"telegram",
	"discord",
	"qq",
	"slack",
];

export interface ChatImage {
	data: Uint8Array;
	mime: "image/png" | "image/jpeg";
}

export type AttachmentKind = "image" | "file" | "audio" | "video";

/** One user mentioned by an inbound message. */
export interface InboundMention {
	/** Platform placeholder, e.g. Feishu's `@_user_1`. */
	key?: string;
	/** Resolved platform user id (the most specific id the platform reported). */
	id?: string;
	/** Which id namespace {@link id} belongs to. */
	idType?: "open_id" | "user_id" | "union_id";
	/** Display name, when the platform provides one. */
	name?: string;
	/** Whether the mention targets a user or a bot. */
	type?: "user" | "bot";
}

/** One inbound file. `path` is set when the adapter stored a local copy. */
export interface InboundAttachment {
	kind: AttachmentKind;
	/** Absolute local path of the stored copy. */
	path?: string;
	/** Remote URL when no local copy exists (download failed or disabled). */
	url?: string;
	name?: string;
	mime?: string;
	size?: number;
	/** Download failure reason (the message text still reaches the agent). */
	error?: string;
}

export interface InboundMessage {
	/** Conversation id: platform chat id; QQ uses `group:<id>` / `user:<id>`. */
	peer: string;
	chatType: "dm" | "group" | "channel" | "thread";
	/**
	 * Human-readable conversation name from the adapter's cache (group title,
	 * guild channel name, thread name). Best effort: absent when the platform
	 * did not report one; never triggers a network call on the message path.
	 */
	chatName?: string;
	/** True when the platform reports the conversation as external/guest-owned. */
	chatExternal?: boolean;
	/** Platform user id of the sender, when known. */
	senderId?: string;
	/** Thread/topic id when the platform separates one chat into threads. */
	threadId?: string;
	/** Display name, when the platform provides one. */
	senderName?: string;
	/** Text the user sent, with the bot's own @ and reply markers removed. */
	body: string;
	/** Stable platform message id used for dedupe and reply correlation. */
	messageId?: string;
	/** Platform message id this message replies to, when it is a reply. */
	replyToMessageId?: string;
	/** Root message id when the platform separates a reply chain into a thread. */
	rootMessageId?: string;
	/** Author kind the platform reported; bot messages are filtered by default. */
	senderType?: "user" | "bot";
	/** Users mentioned by the message, with the platform's mention metadata. */
	mentions?: readonly InboundMention[];
	/**
	 * Quoted message or thread history rendered as prompt context. Adapters set
	 * this when the platform does not include the quoted text inline; a failed
	 * fetch keeps an explicit unavailable marker here instead of dropping it.
	 */
	replyContext?: string;
	attachments?: readonly InboundAttachment[];
	/**
	 * Extra identities an allowlist may match against, e.g. Discord's
	 * `guild:<id>` alongside the channel id in `peer`.
	 */
	allowKeys?: readonly string[];
	ts?: number;
}

export interface InboundContext {
	threadId?: string;
	userId?: string;
}
export type ChannelInboundHandler = (message: InboundMessage) => void;

export interface ChannelCapabilities {
	/** Longest text the platform accepts in one message; `Infinity` = no split. */
	maxTextLength: number;
	supportsImages: boolean;
	supportsFiles: boolean;
	supportsTyping: boolean;
}

/**
 * Read-only capability model for config/UI surfaces. It must match the adapter
 * instances; tests assert every shipped adapter reports the same values.
 */
export const CHANNEL_PLATFORM_CAPABILITIES: Record<ChannelPlatform, ChannelCapabilities> = {
	wechat: {
		maxTextLength: Number.POSITIVE_INFINITY,
		supportsImages: true,
		supportsFiles: false,
		supportsTyping: false,
	},
	feishu: {
		maxTextLength: Number.POSITIVE_INFINITY,
		supportsImages: true,
		supportsFiles: false,
		supportsTyping: false,
	},
	telegram: { maxTextLength: 4_096, supportsImages: true, supportsFiles: false, supportsTyping: false },
	discord: { maxTextLength: 2_000, supportsImages: true, supportsFiles: true, supportsTyping: true },
	qq: { maxTextLength: 4_500, supportsImages: true, supportsFiles: false, supportsTyping: false },
	slack: { maxTextLength: 40_000, supportsImages: true, supportsFiles: true, supportsTyping: false },
};

export type ChannelHealthState = "connecting" | "ready" | "degraded" | "auth-failed" | "stopped";

/** Live connection health surfaced by `/api/channels/status` and the CLI. */
export interface ChannelHealth {
	state: ChannelHealthState;
	/** Epoch ms the state was entered. */
	since: number;
	/** Human-readable detail (never a secret). */
	detail?: string;
	lastError?: string;
	lastInboundAt?: number;
}

export interface ChannelSendOptions {
	/** Platform message id to reply to, when the channel supports reply refs. */
	replyToMessageId?: string;
	/** Thread/topic id when the channel separates one chat into threads. */
	threadId?: string;
}

export interface ChatChannel {
	/** Instance id (unique), not the platform. */
	readonly id: ChannelInstanceId;
	readonly platform: ChannelPlatform;
	readonly capabilities: ChannelCapabilities;
	start(): Promise<void>;
	stop(): Promise<void>;
	sendText(to: string, text: string, options?: ChannelSendOptions): Promise<void>;
	sendImage(to: string, image: ChatImage, caption?: string): Promise<void>;
	/** Optional generic file delivery (Discord multipart, OneBot base64 URL). */
	sendFile?(to: string, file: { data: Uint8Array; name: string; mime?: string }, caption?: string): Promise<void>;
	/** Optional typing indicator (best effort; failures are ignored). */
	sendTyping?(to: string): Promise<void>;
	/** Live health; adapters that do not implement it report as running. */
	getHealth?(): ChannelHealth;
}
