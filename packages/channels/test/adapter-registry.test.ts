import { describe, expect, test } from "bun:test";
import {
	CHANNEL_PLATFORM_CAPABILITIES,
	DEFAULT_CHANNEL_ADAPTER_CAPABILITIES,
	DiscordChannel,
	FeishuChannel,
	OneBotChannel,
	SlackChannel,
	TelegramChannel,
	WeChatChannel,
	buildAdapter,
	getChannelAdapter,
	listChannelAdapters,
	registerChannelAdapter,
	resolveChannelAdapterCapabilities,
	type ChannelAdapter,
	type ChannelAdapterCapabilities,
	type ChannelConversation,
	type ChannelInstanceConfig,
	type ChannelPlatform,
	type ChannelsWebConfig,
	type ChatChannel,
	type ChatImage,
	type StartChannelsOptions,
} from "../src";

const BUILTIN_PLATFORMS = ["feishu", "discord", "wechat", "telegram", "qq", "slack"] as const;

const BUILTIN_CAPABILITIES: Record<ChannelPlatform, ChannelAdapterCapabilities> = {
	feishu: {
		dm: true,
		group: true,
		thread: true,
		mentions: true,
		replyTo: true,
		history: true,
		discovery: true,
		membershipEvents: true,
	},
	discord: {
		dm: true,
		group: true,
		thread: true,
		mentions: true,
		replyTo: true,
		history: true,
		discovery: true,
		membershipEvents: false,
	},
	wechat: { ...DEFAULT_CHANNEL_ADAPTER_CAPABILITIES, dm: true },
	telegram: { ...DEFAULT_CHANNEL_ADAPTER_CAPABILITIES, dm: true, group: true, replyTo: true },
	qq: { ...DEFAULT_CHANNEL_ADAPTER_CAPABILITIES, dm: true, group: true, replyTo: true },
	slack: {
		dm: true,
		group: true,
		thread: true,
		mentions: true,
		replyTo: true,
		history: true,
		discovery: true,
		membershipEvents: true,
	},
};

function instance(platform: ChannelPlatform, credentials: Record<string, unknown> = {}): ChannelInstanceConfig {
	return {
		id: `${platform}-main`,
		platform,
		label: "main",
		enabled: true,
		agentProfile: "main",
		allow: { peers: [] },
		credentials,
	};
}

function webConfig(): ChannelsWebConfig {
	return {
		getData: () => ({ channels: { instances: [] } }),
		set: async () => {},
	};
}

function construct(
	platform: ChannelPlatform,
	credentials: Record<string, unknown> = {},
	options?: StartChannelsOptions,
): ChatChannel | undefined {
	return buildAdapter(instance(platform, credentials), () => {}, options, webConfig(), "/tmp/inbox", undefined);
}

function fakeChannel(): ChatChannel {
	return {
		id: "custom",
		platform: "feishu",
		capabilities: {
			maxTextLength: Number.POSITIVE_INFINITY,
			supportsImages: false,
			supportsFiles: false,
			supportsTyping: false,
		},
		start: async () => {},
		stop: async () => {},
		sendText: async () => {},
		sendImage: async (_to: string, _image: ChatImage) => {},
	};
}

function createFakeAdapter(): ChannelAdapter {
	const conversations: ChannelConversation[] = [
		{ id: "oc_team", kind: "group", title: "Team room", external: false, memberCount: 7 },
		{
			id: "om_thread",
			kind: "thread",
			title: "Release thread",
			parentId: "oc_team",
			threadId: "om_thread",
			external: true,
		},
	];
	return {
		...fakeChannel(),
		id: "feishu-main",
		platform: "feishu",
		getIdentity: async () => ({ id: "ou_bot", idType: "open_id", name: "Zeta", isBot: true }),
		listConversations: async () => conversations,
		getConversation: async conversationId => conversations.find(conversation => conversation.id === conversationId),
	};
}

describe("channel adapter registry", () => {
	test("lists every shipped adapter as a built-in descriptor", () => {
		const listed = listChannelAdapters();
		expect(new Set(listed.map(descriptor => descriptor.platform))).toEqual(new Set(BUILTIN_PLATFORMS));
		expect(listed.filter(descriptor => descriptor.builtin)).toHaveLength(BUILTIN_PLATFORMS.length);

		for (const platform of BUILTIN_PLATFORMS) {
			const descriptor = getChannelAdapter(platform);
			expect(descriptor).toBeDefined();
			expect(descriptor!.builtin).toBe(true);
			expect(descriptor!.platform).toBe(platform);
			expect(descriptor!.label.length).toBeGreaterThan(0);
		}
	});

	test("declares an accurate capability matrix for every built-in", () => {
		for (const platform of BUILTIN_PLATFORMS) {
			expect(getChannelAdapter(platform)!.capabilities).toEqual(BUILTIN_CAPABILITIES[platform]);
		}
		expect(getChannelAdapter("feishu")!.capabilities.discovery).toBe(true);
		expect(getChannelAdapter("feishu")!.capabilities.membershipEvents).toBe(true);
		expect(getChannelAdapter("discord")!.capabilities.discovery).toBe(true);
		expect(getChannelAdapter("discord")!.capabilities.membershipEvents).toBe(false);
		expect(getChannelAdapter("wechat")!.capabilities.discovery).toBe(false);
	});

	test("builds every shipped platform through its registered descriptor", () => {
		const cases: Array<{
			platform: ChannelPlatform;
			credentials: Record<string, unknown>;
			create:
				| typeof FeishuChannel
				| typeof DiscordChannel
				| typeof WeChatChannel
				| typeof TelegramChannel
				| typeof OneBotChannel
				| typeof SlackChannel;
		}> = [
			{ platform: "feishu", credentials: { appId: "cli_test", appSecret: "secret" }, create: FeishuChannel },
			{ platform: "discord", credentials: { botToken: "token" }, create: DiscordChannel },
			{ platform: "wechat", credentials: {}, create: WeChatChannel },
			{ platform: "telegram", credentials: { botToken: "123:abc" }, create: TelegramChannel },
			{
				platform: "qq",
				credentials: { mode: "forward", endpoint: "ws://127.0.0.1:3001" },
				create: OneBotChannel,
			},
			{
				platform: "slack",
				credentials: { botToken: "xoxb-test", appToken: "xapp-test" },
				create: SlackChannel,
			},
		];

		for (const entry of cases) {
			const adapter = construct(entry.platform, entry.credentials);
			expect(adapter).toBeInstanceOf(entry.create);
			expect(adapter!.id).toBe(`${entry.platform}-main`);
			expect(adapter!.platform).toBe(entry.platform);
			expect(adapter!.capabilities).toEqual(CHANNEL_PLATFORM_CAPABILITIES[entry.platform]);
		}

		expect(construct("qq", { mode: "reverse", token: "secret" })).toBeInstanceOf(OneBotChannel);
	});

	test("reports missing credentials as not startable", () => {
		expect(construct("feishu", { appId: "cli_test" })).toBeUndefined();
		expect(construct("feishu", { appSecret: "secret" })).toBeUndefined();
		expect(construct("discord", {})).toBeUndefined();
		expect(construct("telegram", {})).toBeUndefined();
		expect(construct("qq", { mode: "forward" })).toBeUndefined();
		expect(construct("qq", { mode: "reverse" })).toBeUndefined();
		expect(construct("slack", { botToken: "xoxb-test" })).toBeUndefined();
		expect(construct("slack", { appToken: "xapp-test" })).toBeUndefined();
		expect(construct("wechat", {})).toBeInstanceOf(WeChatChannel);
	});

	test("a custom factory wins over the registered descriptor", () => {
		const custom = fakeChannel();
		const options: StartChannelsOptions = { createAdapter: () => custom };
		expect(construct("feishu", { appId: "cli_test", appSecret: "secret" }, options)).toBe(custom);
	});

	test("a plugin cannot replace a built-in descriptor", () => {
		for (const platform of BUILTIN_PLATFORMS) {
			const existing = getChannelAdapter(platform)!;
			expect(() =>
				registerChannelAdapter({
					platform,
					label: "Plugin clone",
					capabilities: {},
					create: () => undefined,
				}),
			).toThrow(/already registered as .*\(built-in\)/);
			expect(getChannelAdapter(platform)).toBe(existing);
		}
	});

	test("omitted capabilities default to false", () => {
		expect(DEFAULT_CHANNEL_ADAPTER_CAPABILITIES).toEqual({
			dm: false,
			group: false,
			thread: false,
			mentions: false,
			replyTo: false,
			history: false,
			discovery: false,
			membershipEvents: false,
		});
		expect(resolveChannelAdapterCapabilities()).toEqual(DEFAULT_CHANNEL_ADAPTER_CAPABILITIES);
		expect(resolveChannelAdapterCapabilities({ dm: true })).toEqual({
			...DEFAULT_CHANNEL_ADAPTER_CAPABILITIES,
			dm: true,
		});
	});

	test("identity and conversations expose the contract shapes", async () => {
		const adapter = createFakeAdapter();

		await expect(adapter.getIdentity!()).resolves.toEqual({
			id: "ou_bot",
			idType: "open_id",
			name: "Zeta",
			isBot: true,
		});

		const conversations = await adapter.listConversations!();
		expect(conversations).toHaveLength(2);
		expect(conversations[0]).toMatchObject({
			id: "oc_team",
			kind: "group",
			title: "Team room",
			external: false,
			memberCount: 7,
		});
		await expect(adapter.getConversation!("om_thread")).resolves.toMatchObject({
			id: "om_thread",
			kind: "thread",
			parentId: "oc_team",
			threadId: "om_thread",
			external: true,
		});
		await expect(adapter.getConversation!("missing")).resolves.toBeUndefined();
	});
});
