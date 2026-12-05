/**
 * Standard adapter contract for IM channels.
 *
 * One adapter instance owns exactly one bot credential (one
 * `channels.instances[]` entry) and belongs to one agent profile. Groups, DMs,
 * channels and threads are entrances of that instance; a conversation never
 * selects a different agent.
 */

import type { ChatChannel, InboundMessage } from "./channel";
import type { ChannelInstanceConfig } from "./types";

/** Conversation surfaces an adapter can expose; mirrors `InboundMessage.chatType`. */
export type ChannelConversationKind = InboundMessage["chatType"];

/**
 * Surface capability matrix declared by an adapter implementation.
 *
 * These are protocol surfaces, not platform send limits (those stay on
 * `ChatChannel.capabilities`). Every key defaults to `false`.
 */
export interface ChannelAdapterCapabilities {
	/** Direct-message conversations. */
	dm: boolean;
	/** Group chats / server channels. */
	group: boolean;
	/** Threads or topics inside a conversation. */
	thread: boolean;
	/** Inbound mention metadata and mention-directed outbound text. */
	mentions: boolean;
	/** Native reply references (`ChannelSendOptions.replyToMessageId`). */
	replyTo: boolean;
	/** Reading conversation or thread history. */
	history: boolean;
	/** `listConversations` / `getConversation` discovery. */
	discovery: boolean;
	/** Membership change notifications through `ChannelMembershipListener`. */
	membershipEvents: boolean;
}

export const DEFAULT_CHANNEL_ADAPTER_CAPABILITIES: Readonly<ChannelAdapterCapabilities> = Object.freeze({
	dm: false,
	group: false,
	thread: false,
	mentions: false,
	replyTo: false,
	history: false,
	discovery: false,
	membershipEvents: false,
});

/** Fill every capability the adapter did not declare with `false`. */
export function resolveChannelAdapterCapabilities(
	overrides?: Partial<ChannelAdapterCapabilities>,
): ChannelAdapterCapabilities {
	return { ...DEFAULT_CHANNEL_ADAPTER_CAPABILITIES, ...overrides };
}

/** The bot account an adapter instance authenticates as. */
export interface ChannelIdentity {
	/** Stable platform account id (Feishu `open_id`, Discord user id, …). */
	id: string;
	/** Namespace of {@link id}, e.g. `open_id` or `user_id`. */
	idType?: string;
	/** Display name the platform shows for the bot. */
	name?: string;
	/** Platform username/handle when it differs from the display name. */
	username?: string;
	/** Whether the platform reports this account as a bot. */
	isBot?: boolean;
}

/** One entrance (DM, group, server channel, or thread) visible to the bot. */
export interface ChannelConversation {
	/** Stable id used as the outbound target (`send*`'s `to` argument). */
	id: string;
	kind: ChannelConversationKind;
	/** Display title; DMs may omit it. */
	title?: string;
	/** Enclosing conversation for a thread or nested channel. */
	parentId?: string;
	/** Thread/topic id when the platform nests a topic inside {@link id}. */
	threadId?: string;
	/** True when the conversation is outside the bot's home tenant/workspace. */
	external: boolean;
	/** Member count when the platform exposes it. */
	memberCount?: number;
}

export type ChannelMembershipChange = "joined" | "left" | "updated";

/** One membership change inside a conversation. */
export interface ChannelMembershipEvent {
	conversationId: string;
	kind: ChannelConversationKind;
	/** What changed; `joined`/`left` describe the bot itself. */
	change: ChannelMembershipChange;
	/** Affected member when the platform names one. */
	memberId?: string;
	memberName?: string;
	/** True when the bot account is the subject (added to / removed from a chat). */
	self?: boolean;
	/** Fresh conversation snapshot when the platform includes one. */
	conversation?: ChannelConversation;
	/** Epoch ms. */
	ts?: number;
}

/** Callback an adapter invokes for `membershipEvents` platforms. */
export type ChannelMembershipListener = (event: ChannelMembershipEvent) => void;

/**
 * Login QR progress a platform reports while a bot credential is established.
 *
 * Structurally matches the WeChat iLink adapter's status payload; kept here so
 * the factory contract does not import one platform implementation.
 */
export interface ChannelAdapterQrCode {
	qrcode: string;
	/** Image data URL when the platform provides one, else the raw qrcode. */
	qrcodeUrl: string;
	/** Latest poll status, e.g. `wait`, `scaned`, `confirmed`, `expired`. */
	status: string;
}

/** What an adapter factory receives for exactly one instance. */
export interface ChannelAdapterCreateOptions {
	/** The single instance (one bot credential) the adapter serves. */
	instance: Readonly<ChannelInstanceConfig>;
	/** Delivers one normalized inbound message. */
	onInbound(message: InboundMessage): void;
	/** Inbound attachment inbox owned by this instance. */
	attachmentDir?: string;
	/** Membership notifications; called only when the capability is declared. */
	onMembershipChange?: ChannelMembershipListener;
	/** Login QR progress; only platforms with an interactive login call it. */
	onQrCode?: (payload: ChannelAdapterQrCode) => void;
	/** Persist one instance patch (credentials or options) without a global write. */
	persistInstance?: (patch: Partial<Pick<ChannelInstanceConfig, "credentials" | "options">>) => Promise<unknown>;
}

/** Builds the adapter for one instance; `undefined` means "not startable". */
export type ChannelAdapterFactory = (options: ChannelAdapterCreateOptions) => ChannelAdapter | undefined;

/**
 * A shipped or plugin adapter. Send/start behavior comes from `ChatChannel`;
 * discovery and identity are optional because not every platform exposes them.
 */
export interface ChannelAdapter extends ChatChannel {
	/** Bot identity on the platform, when the credential can discover it. */
	getIdentity?(): Promise<ChannelIdentity>;
	/** Entrances visible to this bot. */
	listConversations?(): Promise<readonly ChannelConversation[]>;
	/** One entrance by id; `undefined` when absent or not visible. */
	getConversation?(conversationId: string): Promise<ChannelConversation | undefined>;
}
