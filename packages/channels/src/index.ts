/**
 * Channel bootstrapping shared by `zetacode serve` and normal CLI/TUI
 * sessions.
 *
 * One `channels.instances[]` entry = one platform account = one adapter
 * connection. Instance ids are the namespace for status, dedupe, allowlists,
 * QR state, inbox paths and outbound sends; the platform is not unique.
 */

import * as path from "node:path";
import { getAgentDir, logger, Snowflake } from "@linxiraos/pi-utils";
import {
	acquireChannelAccountLease,
	channelCredentialFingerprint,
	type ChannelAccountLeaseHandle,
	type ChannelAccountLeaseSnapshot,
} from "./account-lease";
import { CHANNEL_PEER_REFUSED_TEXT, isAllowlistEmpty, isPeerAllowedFor, type ChannelAllowlists } from "./auth";
import type { ChannelAdapter, ChannelConversation, ChannelIdentity, ChannelMembershipEvent } from "./adapter";
import "./builtins";
import type {
	ChannelHealthState,
	ChannelInstanceId,
	ChannelPlatform,
	ChannelSendOptions,
	ChatChannel,
	ChatImage,
	InboundAttachment,
	InboundMessage,
} from "./channel";
import { ChannelHost } from "./host";
import { getChannelAdapter } from "./registry";
import { ChannelSeenStore, channelSeenStatePath } from "./seen-store";
import type { ChannelInstanceConfig, ChannelSession, ChannelsWebConfig } from "./types";
import type { WeChatQrStatus } from "./wechat";

export {
	acquireChannelAccountLease,
	channelAccountLeasePath,
	channelCredentialFingerprint,
	channelInstanceFingerprint,
	defaultChannelAccountLeaseDir,
	isAccountPidAlive,
	readChannelAccountLease,
	type AcquireChannelAccountLeaseResult,
	type ChannelAccountIdentity,
	type ChannelAccountLeaseHandle,
	type ChannelAccountLeaseOwner,
	type ChannelAccountLeaseSnapshot,
} from "./account-lease";
export {
	CHANNEL_PEER_REFUSED_TEXT,
	isAllowlistEmpty,
	isPeerAllowedFor,
	type ChannelAllowRule,
	type ChannelAllowlists,
	type PeerIdentity,
} from "./auth";
export {
	DENY_BY_DEFAULT_CHANNELS,
	CHANNEL_PLATFORM_CAPABILITIES,
	type AttachmentKind,
	type ChannelCapabilities,
	type ChannelHealth,
	type ChannelHealthState,
	type ChannelId,
	type ChannelInstanceId,
	type ChannelPlatform,
	type ChannelSendOptions,
	type ChatChannel,
	type ChatImage,
	type InboundAttachment,
	type InboundMention,
	type InboundMessage,
} from "./channel";
export {
	DEFAULT_CHANNEL_ADAPTER_CAPABILITIES,
	resolveChannelAdapterCapabilities,
	type ChannelAdapter,
	type ChannelAdapterCapabilities,
	type ChannelAdapterCreateOptions,
	type ChannelAdapterFactory,
	type ChannelAdapterQrCode,
	type ChannelConversation,
	type ChannelConversationKind,
	type ChannelIdentity,
	type ChannelMembershipChange,
	type ChannelMembershipEvent,
	type ChannelMembershipListener,
} from "./adapter";
export {
	getChannelAdapter,
	listChannelAdapters,
	registerBuiltinChannelAdapter,
	registerChannelAdapter,
	type ChannelAdapterDescriptor,
	type RegisteredChannelAdapterDescriptor,
} from "./registry";
export {
	DiscordChannel,
	type DiscordChannelOptions,
	type DiscordConversation,
	type DiscordConversationKind,
	type DiscordIdentity,
	type DiscordInboundHandler,
	type DiscordListConversationsOptions,
} from "./discord";
export {
	OneBotChannel,
	parseOneBotMessage,
	parseOneBotPeer,
	probeOneBotEndpoint,
	probeOneBotReversePort,
	type OneBotChannelOptions,
	type OneBotInboundHandler,
	type OneBotMode,
	type OneBotProbeResult,
	type ParsedOneBotMessage,
} from "./onebot";
export {
	bunReverseServerFactory,
	bunSocketFactory,
	socketOpen,
	type ReverseConnection,
	type ReverseServerFactory,
	type ReverseServerLike,
	type ReverseServerOptions,
	type SocketFactory,
	type SocketLike,
} from "./socket";
export { splitText } from "./text";
export {
	FeishuChannel,
	fetchFeishuThreadContext,
	sendFeishuText,
	type FeishuBotIdentity,
	type FeishuBotMembership,
	type FeishuBotMembershipAction,
	type FeishuBotMembershipEvent,
	type FeishuBotMembershipHandler,
	type FeishuChannelOptions,
	type FeishuConversation,
	type FeishuContextMessage,
	type FeishuContextRef,
	type FeishuContextResult,
	type FeishuGroupMode,
	type FeishuInboundHandler,
	type FeishuInboundOptions,
	type FeishuMessageEvent,
	type FeishuSdkClient,
} from "./feishu";
export { ChannelHost, type ChannelDeliveryResult, type ChannelSendFn } from "./host";
export {
	ReplyCorrelator,
	type ChatReplyTarget,
	type ReplyCorrelatorOptions,
	type ReplyTarget,
	type SinkReplyTarget,
} from "./reply-correlator";
export {
	CHANNEL_SEEN_FILENAME,
	ChannelSeenStore,
	channelSeenStatePath,
	type ChannelSeenStoreOptions,
} from "./seen-store";
export {
	SLACK_APP_TOKEN_PREFIX,
	SLACK_BOT_TOKEN_PREFIX,
	SlackApiError,
	SlackChannel,
	SlackWebApi,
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
	sendSlackFile,
	sendSlackText,
	validateSlackAppToken,
	validateSlackBotToken,
	validateSlackCredentials,
	type SlackAppTokenValidationOptions,
	type SlackAuthTestResponse,
	type SlackBotTokenValidationOptions,
	type SlackChannelOptions,
	type SlackChannelPayload,
	type SlackChatMeta,
	type SlackContextMessage,
	type SlackContextRef,
	type SlackContextResult,
	type SlackConversation,
	type SlackConversationListResponse,
	type SlackCredentialValidationOptions,
	type SlackOAuthExchangeOptions,
	type SlackOAuthTokenGrant,
	type SlackFileInput,
	type SlackFilePayload,
	type SlackGroupMode,
	type SlackHistoryApi,
	type SlackIdentity,
	type SlackInboundHandler,
	type SlackInboundOptions,
	type SlackMembershipOptions,
	type SlackMessageEvent,
	type SlackMessagePayload,
	type SlackSendOptions,
	type SlackSocketFrame,
	type SlackWebApiOptions,
} from "./slack";
export { TelegramChannel, type TelegramChannelOptions, type TelegramInboundHandler } from "./telegram";
export type {
	ChannelInstanceConfig,
	ChannelSession,
	ChannelSessionEvent,
	ChannelsWebConfig,
	IrcMessage,
} from "./types";
export {
	WeChatChannel,
	type WeChatChannelOptions,
	type WeChatCredentialSink,
	type WeChatInboundHandler,
	type WeChatQrStatus,
} from "./wechat";

const PEER_REFUSAL_COOLDOWN_MS = 60_000;

/** Per-instance QR login state (the gateway dispatches in-process). */
const pendingWechatQr = new Map<ChannelInstanceId, WeChatQrStatus>();
const reconnectWechat = new Map<ChannelInstanceId, () => Promise<void>>();
const unbindWechat = new Map<ChannelInstanceId, () => Promise<void>>();
let restartChannels: (() => Promise<void>) | null = null;
let mainSessionId: string | null = null;
let channelStatus: (() => ChannelStatus[]) | null = null;

/** Machine-wide holder of the external bot account behind one instance. */
export interface ChannelAccountHolder {
	pid: number;
	host: "serve" | "cli";
	channelInstanceId: string;
	startedAt: string;
	sessionId?: string;
	alive: boolean;
	stale: boolean;
}

export interface ChannelStatus {
	id: ChannelInstanceId;
	platform: ChannelPlatform;
	label: string;
	running: boolean;
	state?: ChannelHealthState;
	detail?: string;
	lastError?: string;
	since?: number;
	lastInboundAt?: number;
	/** Process currently holding this instance's external bot account lease. */
	accountHolder?: ChannelAccountHolder;
}

export function registerChannelStatus(fn: (() => ChannelStatus[]) | null): void {
	channelStatus = fn;
}

export function getChannelStatus(): ChannelStatus[] {
	return channelStatus?.() ?? [];
}

export function setPendingWechatQr(instanceId: ChannelInstanceId, payload: WeChatQrStatus | null): void {
	if (payload === null) pendingWechatQr.delete(instanceId);
	else pendingWechatQr.set(instanceId, payload);
}

export function getPendingWechatQr(instanceId: ChannelInstanceId): WeChatQrStatus | null {
	return pendingWechatQr.get(instanceId) ?? null;
}

export function clearPendingWechatQr(): void {
	pendingWechatQr.clear();
}

export function registerMainSessionId(id: string | null): void {
	mainSessionId = id;
}

export function getMainSessionId(): string | null {
	return mainSessionId;
}

export function registerWechatReconnect(instanceId: ChannelInstanceId, fn: (() => Promise<void>) | null): void {
	if (fn === null) reconnectWechat.delete(instanceId);
	else reconnectWechat.set(instanceId, fn);
}

export function triggerWechatReconnect(instanceId: ChannelInstanceId): Promise<void> | null {
	return reconnectWechat.get(instanceId)?.() ?? null;
}

export function registerWechatUnbind(instanceId: ChannelInstanceId, fn: (() => Promise<void>) | null): void {
	if (fn === null) unbindWechat.delete(instanceId);
	else unbindWechat.set(instanceId, fn);
}

export function triggerWechatUnbind(instanceId: ChannelInstanceId): Promise<void> | null {
	return unbindWechat.get(instanceId)?.() ?? null;
}

export function registerRestartChannels(fn: (() => Promise<void>) | null): void {
	restartChannels = fn;
}

export function triggerRestartChannels(): Promise<void> | null {
	return restartChannels?.() ?? null;
}

/** Live adapters available to read-only discovery surfaces. */
let discoveryRuntime: { readonly channels: ReadonlyMap<ChannelInstanceId, ChatChannel> } | null = null;

/** The host that currently owns live channel adapters (serve or CLI session). */
export function registerChannelDiscoveryRuntime(
	runtime: { readonly channels: ReadonlyMap<ChannelInstanceId, ChatChannel> } | null,
): void {
	discoveryRuntime = runtime;
}

function liveAdapter(instanceId: ChannelInstanceId): ChannelAdapter {
	const channel = discoveryRuntime?.channels.get(instanceId);
	if (!channel) throw new Error(`Channel instance not enabled: ${instanceId}`);
	return channel as ChannelAdapter;
}

/** Bot identity for one live instance; undefined when the adapter cannot discover it. */
export async function getChannelIdentity(instanceId: ChannelInstanceId): Promise<ChannelIdentity | undefined> {
	const adapter = liveAdapter(instanceId);
	return typeof adapter.getIdentity === "function" ? adapter.getIdentity() : undefined;
}

/** Entrances visible to one live adapter; an unsupported adapter returns none. */
export async function listChannelConversations(instanceId: ChannelInstanceId): Promise<readonly ChannelConversation[]> {
	const adapter = liveAdapter(instanceId);
	return typeof adapter.listConversations === "function" ? adapter.listConversations() : [];
}

/** One entrance by id; undefined when unsupported or absent. */
export async function getChannelConversation(
	instanceId: ChannelInstanceId,
	conversationId: string,
): Promise<ChannelConversation | undefined> {
	const adapter = liveAdapter(instanceId);
	return typeof adapter.getConversation === "function" ? adapter.getConversation(conversationId) : undefined;
}

export interface ChannelRuntime {
	/** Started instances keyed by instance id. */
	readonly channels: ReadonlyMap<ChannelInstanceId, ChatChannel>;
	readonly host: ChannelHost;
	readonly seen: ChannelSeenStore;
	status(): ChannelStatus[];
	sendText(instanceId: ChannelInstanceId, to: string, text: string, options?: ChannelSendOptions): Promise<void>;
	sendImage(instanceId: ChannelInstanceId, to: string, image: ChatImage, caption?: string): Promise<void>;
	sendFile(
		instanceId: ChannelInstanceId,
		to: string,
		file: { data: Uint8Array; name: string; mime?: string },
		caption?: string,
	): Promise<void>;
	stop(): Promise<void>;
}

/** Rich inbound context handed to an `onInbound` consumer alongside the text. */
export interface ChannelInboundContext {
	/** Conversation surface the adapter reported; `dm` is the only private surface. */
	chatType?: InboundMessage["chatType"];
	threadId?: string;
	userId?: string;
	/** Display name the platform attached to the sender, when known. */
	senderName?: string;
	/** Cached human-readable conversation name, when the adapter knows one. */
	chatName?: string;
	/** True when the platform reports the conversation as external/guest-owned. */
	chatExternal?: boolean;
	/** Platform event time in epoch ms (falls back to receive time). */
	sentAt?: number;
	attachments?: readonly InboundAttachment[];
	/** Platform id this message replies to, when it is a reply. */
	replyToMessageId?: string;
}

export type ChannelInboundHandler = (
	instanceId: ChannelInstanceId,
	peer: string,
	body: string,
	messageId?: string,
	context?: ChannelInboundContext,
) => void;

export interface StartChannelsOptions {
	stateDir?: string;
	seenStore?: ChannelSeenStore;
	/** Test/host seam: build an adapter around the runtime's inbound handler. */
	createAdapter?: (
		instance: ChannelInstanceConfig,
		onMessage: (message: InboundMessage) => void,
	) => ChatChannel | undefined;
	/** Adapter membership notifications (Feishu bot added/removed). */
	onMembershipChange?: (instanceId: ChannelInstanceId, event: ChannelMembershipEvent) => void;
	/** Host surface recorded in the machine-wide account lease. Defaults to `serve`. */
	host?: "serve" | "cli";
	/** Session id recorded in the account lease for status surfaces. */
	sessionId?: string;
	/** Machine-wide account lease directory (defaults to the machine run dir). */
	accountLeaseDir?: string;
	/** Test seams for lease acquisition. */
	ownerPid?: number;
	isAlive?: (pid: number) => boolean;
}

/** Flatten an inbound platform message into the text the agent sees. */
export function inboundBody(message: InboundMessage): string {
	const lines: string[] = [];
	if (message.replyContext?.trim()) lines.push(message.replyContext.trim(), "");
	if (message.body.trim() !== "") lines.push(message.body.trim());
	const attachments = message.attachments ?? [];
	if (attachments.length > 0) {
		lines.push("", "[attachments]");
		for (const attachment of attachments) {
			const label = attachment.name ?? attachment.kind;
			const size = attachment.size === undefined ? "" : ` (${attachment.size} bytes)`;
			if (attachment.path) lines.push(`- ${attachment.kind}: ${attachment.path}${size} — ${label}`);
			else if (attachment.url) lines.push(`- ${attachment.kind}: ${attachment.url}${size} — ${label}`);
			else
				lines.push(
					`- ${attachment.kind}: ${label}${attachment.error ? ` (unavailable: ${attachment.error})` : ""}`,
				);
		}
	}
	return lines.join("\n").trim();
}

function channelAllowlists(instances: readonly ChannelInstanceConfig[]): ChannelAllowlists {
	const perInstance: ChannelAllowlists["perInstance"] = {};
	for (const instance of instances) {
		perInstance[instance.id] = {
			peers: instance.allow.peers ?? [],
			users: instance.allow.users ?? [],
			...(instance.allow.mode === "all" ? { mode: "all" as const } : {}),
		};
	}
	return { perInstance };
}

/**
 * Build the adapter for one instance from the registry.
 *
 * The host's `createAdapter` seam wins; otherwise the descriptor registered for
 * `instance.platform` constructs the adapter with its credentials, attachment
 * inbox, and optional QR/membership callbacks. `undefined` means "not
 * startable": unregistered platform, or required credentials missing.
 */
export function buildAdapter(
	instance: ChannelInstanceConfig,
	onMessage: (message: InboundMessage) => void,
	options: StartChannelsOptions | undefined,
	webConfig: ChannelsWebConfig,
	inboxRoot: string,
	qrHandler: ((instanceId: ChannelInstanceId, payload: WeChatQrStatus) => void) | undefined,
): ChatChannel | undefined {
	const custom = options?.createAdapter?.(instance, onMessage);
	if (custom) return custom;
	const descriptor = getChannelAdapter(instance.platform);
	if (!descriptor) return undefined;
	const onMembershipChange = options?.onMembershipChange;
	return descriptor.create({
		instance,
		onInbound: onMessage,
		attachmentDir: path.join(inboxRoot, instance.id),
		...(onMembershipChange ? { onMembershipChange: event => onMembershipChange(instance.id, event) } : {}),
		...(qrHandler ? { onQrCode: payload => qrHandler(instance.id, payload) } : {}),
		...(webConfig.setInstance
			? {
					persistInstance: (patch: Partial<Pick<ChannelInstanceConfig, "credentials" | "options">>) =>
						webConfig.setInstance!(instance.id, patch),
				}
			: {}),
	});
}

function holderFromSnapshot(snapshot: ChannelAccountLeaseSnapshot): ChannelAccountHolder {
	const owner = snapshot.owner;
	return {
		pid: owner.pid,
		host: owner.host,
		channelInstanceId: owner.channelInstanceId,
		startedAt: owner.startedAt,
		...(owner.sessionId ? { sessionId: owner.sessionId } : {}),
		alive: snapshot.alive,
		stale: snapshot.stale,
	};
}

/**
 * Start every enabled instance. A misconfigured instance is skipped with a
 * status reason; it never prevents the host from starting.
 */
export async function startChannels(
	session: ChannelSession,
	webConfig: ChannelsWebConfig,
	onInbound?: ChannelInboundHandler,
	wechatQrHandler?: (instanceId: ChannelInstanceId, payload: WeChatQrStatus) => void,
	options?: StartChannelsOptions,
): Promise<ChannelRuntime> {
	const data = webConfig.getData();
	const instances = data.channels.instances ?? [];
	const allow = channelAllowlists(instances);
	const inboxRoot = options?.stateDir
		? path.join(options.stateDir, "channels-inbox")
		: path.join(getAgentDir(), "run", "channels-inbox");
	const seen =
		options?.seenStore ??
		(await ChannelSeenStore.open(options?.stateDir ? { filePath: channelSeenStatePath(options.stateDir) } : {}));
	const channels = new Map<ChannelInstanceId, ChatChannel>();
	const refused: ChannelStatus[] = [];
	const platformOf = new Map(instances.map(instance => [instance.id, instance.platform]));

	const sendText = async (
		instanceId: ChannelInstanceId,
		to: string,
		text: string,
		sendOptions?: ChannelSendOptions,
	): Promise<void> => {
		const channel = channels.get(instanceId);
		if (!channel) throw new Error(`Channel instance not enabled: ${instanceId}`);
		await channel.sendText(to, text, sendOptions);
	};

	const host = new ChannelHost(
		session,
		(instanceId, to, text, sendOptions) => sendText(instanceId, to, text, sendOptions),
		allow,
	);
	const refusedAt = new Map<string, number>();

	const refusePeer = (instanceId: ChannelInstanceId, peer: string): void => {
		const key = `${instanceId}\u0000${peer}`;
		const now = Date.now();
		if (now - (refusedAt.get(key) ?? 0) < PEER_REFUSAL_COOLDOWN_MS) return;
		refusedAt.set(key, now);
		void sendText(instanceId, peer, CHANNEL_PEER_REFUSED_TEXT).catch(error => {
			logger.warn("Channel refusal delivery failed", {
				instance: instanceId,
				error: error instanceof Error ? error.message : String(error),
			});
		});
	};

	const routeInbound = (instanceId: ChannelInstanceId, message: InboundMessage): void => {
		const identity = {
			peer: message.peer,
			...(message.senderId ? { senderId: message.senderId } : {}),
			...(message.allowKeys ? { allowKeys: message.allowKeys } : {}),
		};
		if (!isPeerAllowedFor(instanceId, identity, allow, platformOf.get(instanceId))) {
			logger.warn("Channel message refused: peer not in instance allowlist", {
				instance: instanceId,
				peer: message.peer,
			});
			refusePeer(instanceId, message.peer);
			return;
		}
		if (message.messageId) {
			if (seen.has(instanceId, message.messageId)) {
				logger.debug("Duplicate channel message ignored", { instance: instanceId, messageId: message.messageId });
				return;
			}
			seen.record(instanceId, message.messageId);
		}
		const body = inboundBody(message);
		if (body === "") return;
		if (onInbound) {
			onInbound(instanceId, message.peer, body, message.messageId, {
				...(message.chatType ? { chatType: message.chatType } : {}),
				...(message.threadId ? { threadId: message.threadId } : {}),
				...(message.senderId ? { userId: message.senderId } : {}),
				...(message.senderName ? { senderName: message.senderName } : {}),
				...(message.chatName ? { chatName: message.chatName } : {}),
				...(message.chatExternal === undefined ? {} : { chatExternal: message.chatExternal }),
				...(message.ts !== undefined ? { sentAt: message.ts } : {}),
				...(message.attachments && message.attachments.length > 0 ? { attachments: message.attachments } : {}),
				...(message.replyToMessageId ? { replyToMessageId: message.replyToMessageId } : {}),
			});
			return;
		}
		const platform = platformOf.get(instanceId);
		const metadata = {
			source: "im",
			platform: platform ?? "unknown",
			instance: instanceId,
			chatId: message.peer,
			...(message.threadId ? { threadId: message.threadId } : {}),
			...(message.senderId ? { senderId: message.senderId } : {}),
			...(message.senderName ? { senderName: message.senderName } : {}),
			...(message.chatName ? { chatName: message.chatName } : {}),
			...(message.chatExternal === undefined ? {} : { chatExternal: message.chatExternal }),
			messageId: message.messageId ?? Snowflake.next(),
			sentAt: new Date(message.ts ?? Date.now()).toISOString(),
			...(message.attachments && message.attachments.length > 0
				? {
						attachments: message.attachments.map(attachment => ({
							...(attachment.name ? { name: attachment.name } : {}),
							...(attachment.mime ? { mimeType: attachment.mime } : {}),
							...(attachment.size === undefined ? {} : { size: attachment.size }),
						})),
					}
				: {}),
			route: {},
		};
		void host.deliver(instanceId, message.peer, body, message.messageId, identity, metadata).catch(error => {
			logger.warn("Channel message injection failed", {
				instance: instanceId,
				error: error instanceof Error ? error.message : String(error),
			});
		});
	};

	const refuseStart = (
		instance: ChannelInstanceConfig,
		detail: string,
		holder?: ChannelAccountLeaseSnapshot | null,
	): void => {
		logger.error("Channel instance not started", { instance: instance.id, platform: instance.platform, detail });
		refused.push({
			id: instance.id,
			platform: instance.platform,
			label: instance.label,
			running: false,
			state: "auth-failed",
			detail,
			since: Date.now(),
			...(holder ? { accountHolder: holderFromSnapshot(holder) } : {}),
		});
	};

	const accountLeases = new Map<ChannelInstanceId, ChannelAccountLeaseHandle>();
	const claimedFingerprints = new Map<string, ChannelInstanceId>();

	for (const instance of instances) {
		if (!instance.enabled) continue;
		if (isAllowlistEmpty(instance.id, allow, instance.platform)) {
			refuseStart(instance, "allow.peers is empty (deny-by-default)");
			continue;
		}
		const fingerprint = channelCredentialFingerprint(instance);
		if (fingerprint !== null) {
			const claimedBy = claimedFingerprints.get(fingerprint);
			if (claimedBy !== undefined) {
				refuseStart(
					instance,
					`duplicate enabled credentials: same ${instance.platform} bot account as instance "${claimedBy}"`,
				);
				continue;
			}
			claimedFingerprints.set(fingerprint, instance.id);
		}
		const channel = buildAdapter(
			instance,
			message => routeInbound(instance.id, message),
			options,
			webConfig,
			inboxRoot,
			wechatQrHandler,
		);
		if (!channel) {
			refuseStart(instance, "required credentials are missing");
			continue;
		}
		if (fingerprint !== null) {
			const acquired = await acquireChannelAccountLease({
				fingerprint,
				platform: instance.platform,
				channelInstanceId: instance.id,
				...(options?.accountLeaseDir ? { ownerDir: options.accountLeaseDir } : {}),
				...(options?.ownerPid !== undefined ? { pid: options.ownerPid } : {}),
				...(options?.host ? { host: options.host } : {}),
				...(options?.sessionId ? { sessionId: options.sessionId } : {}),
				...(options?.isAlive ? { isAlive: options.isAlive } : {}),
			});
			if (!acquired.ok) {
				refuseStart(instance, acquired.message, acquired.holder);
				continue;
			}
			accountLeases.set(instance.id, acquired.lease);
		}
		channels.set(instance.id, channel);
	}

	host.start();

	for (const [instanceId, channel] of [...channels]) {
		try {
			await channel.start();
		} catch (error) {
			const detail = error instanceof Error ? error.message : String(error);
			logger.warn(`Channel instance ${instanceId} failed to start`, { error: detail });
			channels.delete(instanceId);
			const lease = accountLeases.get(instanceId);
			if (lease) {
				accountLeases.delete(instanceId);
				await lease.release().catch(() => {});
			}
			const instance = instances.find(candidate => candidate.id === instanceId);
			refused.push({
				id: instanceId,
				platform: channel.platform,
				label: instance?.label ?? instanceId,
				running: false,
				state: "degraded",
				lastError: detail,
				since: Date.now(),
			});
		}
	}

	const status = (): ChannelStatus[] => {
		const live = [...channels.entries()].map(([id, channel]): ChannelStatus => {
			const health = channel.getHealth?.();
			const instance = instances.find(candidate => candidate.id === id);
			const lease = accountLeases.get(id);
			return {
				id,
				platform: channel.platform,
				label: instance?.label ?? id,
				running: true,
				...(lease
					? {
							accountHolder: {
								pid: lease.owner.pid,
								host: lease.owner.host,
								channelInstanceId: lease.owner.channelInstanceId,
								startedAt: lease.owner.startedAt,
								...(lease.owner.sessionId ? { sessionId: lease.owner.sessionId } : {}),
								alive: true,
								stale: false,
							},
						}
					: {}),
				...(health
					? {
							state: health.state,
							...(health.detail ? { detail: health.detail } : {}),
							...(health.lastError ? { lastError: health.lastError } : {}),
							since: health.since,
							...(health.lastInboundAt ? { lastInboundAt: health.lastInboundAt } : {}),
						}
					: {}),
			};
		});
		return [...live, ...refused].sort((a, b) => a.id.localeCompare(b.id));
	};

	const runtime: ChannelRuntime = {
		channels,
		host,
		seen,
		status,
		sendText,
		sendImage: async (instanceId, to, image, caption) => {
			const channel = channels.get(instanceId);
			if (!channel) throw new Error(`Channel instance not enabled: ${instanceId}`);
			await channel.sendImage(to, image, caption);
		},
		sendFile: async (instanceId, to, file, caption) => {
			const channel = channels.get(instanceId);
			if (!channel) throw new Error(`Channel instance not enabled: ${instanceId}`);
			if (!channel.sendFile) throw new Error(`Channel instance ${instanceId} does not support files`);
			await channel.sendFile(to, file, caption);
		},
		stop: async () => {
			host.stop();
			await Promise.allSettled([...channels.values()].map(channel => channel.stop()));
			channels.clear();
			const leases = [...accountLeases.values()];
			accountLeases.clear();
			await Promise.allSettled(leases.map(lease => lease.release()));
			if (discoveryRuntime === runtime) discoveryRuntime = null;
			await seen.close().catch(error => {
				logger.warn("Channel seen-state flush failed", {
					error: error instanceof Error ? error.message : String(error),
				});
			});
		},
	};
	registerChannelDiscoveryRuntime(runtime);
	return runtime;
}
