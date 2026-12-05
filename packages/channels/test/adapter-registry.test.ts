import { describe, expect, test } from "bun:test";
import {
	DEFAULT_CHANNEL_ADAPTER_CAPABILITIES,
	getChannelAdapter,
	listChannelAdapters,
	registerBuiltinChannelAdapter,
	registerChannelAdapter,
	resolveChannelAdapterCapabilities,
	type ChannelAdapter,
	type ChannelAdapterCreateOptions,
	type ChannelConversation,
	type ChannelInstanceConfig,
	type ChannelPlatform,
} from "../src";

function instance(platform: ChannelPlatform): ChannelInstanceConfig {
	return {
		id: `${platform}-main`,
		platform,
		label: "main",
		enabled: true,
		agentProfile: "main",
		allow: { peers: [] },
		credentials: {},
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
		id: "feishu-main",
		platform: "feishu",
		capabilities: {
			maxTextLength: Number.POSITIVE_INFINITY,
			supportsImages: true,
			supportsFiles: false,
			supportsTyping: false,
		},
		start: async () => {},
		stop: async () => {},
		sendText: async () => {},
		sendImage: async () => {},
		getIdentity: async () => ({ id: "ou_bot", idType: "open_id", name: "Zeta", isBot: true }),
		listConversations: async () => conversations,
		getConversation: async conversationId => conversations.find(conversation => conversation.id === conversationId),
	};
}

describe("channel adapter registry", () => {
	test("registers a descriptor and exposes it through lookup and listing", () => {
		const adapter = createFakeAdapter();
		const calls: ChannelAdapterCreateOptions[] = [];
		const registered = registerChannelAdapter({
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
			create: options => {
				calls.push(options);
				return adapter;
			},
		});

		expect(registered.platform).toBe("feishu");
		expect(registered.label).toBe("Feishu / Lark");
		expect(registered.builtin).toBe(false);
		expect(getChannelAdapter("feishu")).toBe(registered);
		expect(listChannelAdapters()).toContain(registered);

		expect(registered.create({ instance: instance("feishu"), onInbound: () => {} })).toBe(adapter);
		expect(calls).toHaveLength(1);
		expect(calls[0]?.instance.agentProfile).toBe("main");
	});

	test("rejects a second descriptor for the same platform", () => {
		const first = registerChannelAdapter({
			platform: "discord",
			label: "Discord",
			capabilities: {},
			create: () => undefined,
		});
		expect(() =>
			registerChannelAdapter({
				platform: "discord",
				label: "Discord clone",
				capabilities: {},
				create: () => undefined,
			}),
		).toThrow(/discord.*already registered/);
		expect(getChannelAdapter("discord")).toBe(first);
	});

	test("lookup is undefined for an unregistered platform", () => {
		expect(getChannelAdapter("telegram")).toBeUndefined();
		const registered = registerChannelAdapter({
			platform: "telegram",
			label: "Telegram",
			capabilities: { dm: true },
			create: () => undefined,
		});
		expect(getChannelAdapter("telegram")).toBe(registered);
		expect(listChannelAdapters().filter(adapter => adapter.platform === "telegram")).toHaveLength(1);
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

		const registered = registerChannelAdapter({
			platform: "wechat",
			label: "WeChat",
			capabilities: { dm: true },
			create: () => undefined,
		});
		expect(registered.capabilities).toEqual({ ...DEFAULT_CHANNEL_ADAPTER_CAPABILITIES, dm: true });
	});

	test("built-in descriptors register through the same seam", () => {
		const registered = registerBuiltinChannelAdapter({
			platform: "qq",
			label: "QQ over OneBot v11",
			capabilities: { dm: true, group: true },
			create: () => undefined,
		});
		expect(registered.builtin).toBe(true);
		expect(getChannelAdapter("qq")).toBe(registered);
		expect(registered.capabilities).toEqual({
			...DEFAULT_CHANNEL_ADAPTER_CAPABILITIES,
			dm: true,
			group: true,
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
