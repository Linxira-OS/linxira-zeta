/**
 * Shipped adapter descriptors.
 *
 * Imported for its side effect by the package entry point: every built-in
 * registers exactly once through the same seam plugins use, before `startChannels`
 * can construct an adapter. This module never imports `index.ts` (which would
 * cycle); the registry owns lookup and duplicate policy.
 */

import type { ChannelAdapterCreateOptions } from "./adapter";
import { DiscordChannel } from "./discord";
import { FeishuChannel } from "./feishu";
import { OneBotChannel } from "./onebot";
import { registerBuiltinChannelAdapter, type ChannelAdapterDescriptor } from "./registry";
import { SlackChannel } from "./slack";
import { TelegramChannel } from "./telegram";
import type { ChannelInstanceConfig } from "./types";
import { WeChatChannel } from "./wechat";

function credential(instance: Readonly<ChannelInstanceConfig>, key: string): string | undefined {
	const value = instance.credentials[key];
	return typeof value === "string" && value !== "" ? value : undefined;
}

function createTelegram(options: ChannelAdapterCreateOptions): TelegramChannel | undefined {
	const botToken = credential(options.instance, "botToken");
	if (!botToken) return undefined;
	return new TelegramChannel({ instanceId: options.instance.id, botToken, onMessage: options.onInbound });
}

function createWeChat(options: ChannelAdapterCreateOptions): WeChatChannel {
	const { instance } = options;
	const persist = options.persistInstance;
	const credentialSink = persist
		? {
				setField: (field: string, value: string) =>
					persist({ credentials: { ...instance.credentials, [field]: value } }),
				setPeerTokens: (peerTokens: Record<string, string>) =>
					persist({ options: { ...instance.options, peerTokens } }),
				clear: () => persist({ credentials: {}, options: { ...instance.options, peerTokens: {} } }),
			}
		: undefined;
	return new WeChatChannel({
		instanceId: instance.id,
		config: {
			botToken: credential(instance, "botToken"),
			ilinkBotId: credential(instance, "ilinkBotId"),
			ilinkUserId: credential(instance, "ilinkUserId"),
			baseUrl: credential(instance, "baseUrl"),
			endpoint: credential(instance, "endpoint"),
			peerTokens: instance.options?.peerTokens,
		},
		...(credentialSink ? { credentialSink } : {}),
		onMessage: options.onInbound,
		...(options.onQrCode ? { onQrCode: options.onQrCode } : {}),
	});
}

function createFeishu(options: ChannelAdapterCreateOptions): FeishuChannel | undefined {
	const { instance } = options;
	const appId = credential(instance, "appId");
	const appSecret = credential(instance, "appSecret");
	if (!appId || !appSecret) return undefined;
	const domain = instance.credentials.domain === "lark" ? "lark" : "feishu";
	const onMembershipChange = options.onMembershipChange;
	return new FeishuChannel({
		instanceId: instance.id,
		appId,
		appSecret,
		domain,
		onMessage: options.onInbound,
		attachmentDir: options.attachmentDir,
		...(instance.options?.groupMode ? { groupMode: instance.options.groupMode } : {}),
		...(instance.options?.respondToBots ? { respondToBots: true } : {}),
		...(onMembershipChange
			? {
					onBotMembership: membership =>
						onMembershipChange({
							conversationId: membership.chatId,
							kind: "group",
							change: membership.action,
							self: true,
							...(membership.name ? { memberName: membership.name } : {}),
							ts: Date.now(),
						}),
				}
			: {}),
	});
}

function createDiscord(options: ChannelAdapterCreateOptions): DiscordChannel | undefined {
	const botToken = credential(options.instance, "botToken");
	if (!botToken) return undefined;
	return new DiscordChannel({
		instanceId: options.instance.id,
		botToken,
		onMessage: options.onInbound,
		attachmentDir: options.attachmentDir,
	});
}

function createSlack(options: ChannelAdapterCreateOptions): SlackChannel | undefined {
	const { instance } = options;
	const botToken = credential(instance, "botToken");
	const appToken = credential(instance, "appToken");
	if (!botToken || !appToken) return undefined;
	const onMembershipChange = options.onMembershipChange;
	return new SlackChannel({
		instanceId: instance.id,
		botToken,
		appToken,
		onMessage: options.onInbound,
		attachmentDir: options.attachmentDir,
		...(instance.options?.groupMode ? { groupMode: instance.options.groupMode } : {}),
		...(instance.options?.respondToBots ? { respondToBots: true } : {}),
		...(onMembershipChange ? { onMembershipChange } : {}),
	});
}

function createOneBot(options: ChannelAdapterCreateOptions): OneBotChannel | undefined {
	const { instance } = options;
	const mode = instance.credentials.mode === "reverse" ? "reverse" : "forward";
	const endpoint = credential(instance, "endpoint");
	const token = credential(instance, "token");
	if (mode === "forward" && !endpoint) return undefined;
	if (mode === "reverse" && !token) return undefined;
	const port = typeof instance.credentials.port === "number" ? instance.credentials.port : undefined;
	const selfId = credential(instance, "selfId");
	return new OneBotChannel({
		instanceId: instance.id,
		mode,
		...(endpoint ? { endpoint } : {}),
		...(token ? { token } : {}),
		...(port === undefined ? {} : { reversePort: port }),
		...(selfId ? { selfId } : {}),
		onMessage: options.onInbound,
		attachmentDir: options.attachmentDir,
	});
}

const descriptors: readonly ChannelAdapterDescriptor[] = [
	{
		platform: "wechat",
		label: "WeChat iLink",
		capabilities: { dm: true },
		create: createWeChat,
	},
	{
		platform: "feishu",
		label: "Feishu / Lark",
		capabilities: {
			dm: true,
			group: true,
			thread: true,
			mentions: true,
			replyTo: true,
			history: true,
			discovery: true,
			membershipEvents: true,
		},
		create: createFeishu,
	},
	{
		platform: "telegram",
		label: "Telegram Bot API",
		capabilities: { dm: true, group: true, replyTo: true },
		create: createTelegram,
	},
	{
		platform: "discord",
		label: "Discord Bot API",
		capabilities: {
			dm: true,
			group: true,
			thread: true,
			mentions: true,
			replyTo: true,
			history: true,
			discovery: true,
		},
		create: createDiscord,
	},
	{
		platform: "qq",
		label: "QQ over OneBot v11",
		capabilities: { dm: true, group: true, replyTo: true },
		create: createOneBot,
	},
	{
		platform: "slack",
		label: "Slack Socket Mode",
		capabilities: {
			dm: true,
			group: true,
			thread: true,
			mentions: true,
			replyTo: true,
			history: true,
			discovery: true,
			membershipEvents: true,
		},
		create: createSlack,
	},
];

for (const descriptor of descriptors) registerBuiltinChannelAdapter(descriptor);
