/**
 * IM account ownership (IM-3):
 *
 * - one external bot credential has one machine-wide owner across config
 *   roots, enforced by per-credential leases under the machine run dir;
 * - duplicate enabled credentials inside one config are rejected at
 *   validation (a disabled replacement stays legal);
 * - `channels status` exposes the current holder (and stale holders).
 *
 * Every directory is an isolated temp dir; the real user profile/config is
 * never touched.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as path from "node:path";
import { YAML } from "bun";
import { __resetDirsFromEnvForTests, TempDir } from "@linxiraos/pi-utils";
import type {
	ChannelCapabilities,
	ChannelHealth,
	ChannelInstanceId,
	ChannelPlatform,
	ChannelSendOptions,
	ChatChannel,
	ChatImage,
	InboundMessage,
} from "@linxiraos/pi-channels";
import {
	acquireChannelAccountLease,
	channelCredentialFingerprint,
	startChannels,
	type ChannelInstanceConfig,
	type ChannelSession,
	type ChannelsWebConfig,
	type IrcMessage,
} from "../src/channels";
import { collectChannelStatus } from "../src/channels/channel-status";
import { validateChannelInstances, type ImAgentProfile } from "../src/channels/im-config";
import { WebConfig } from "../src/config/web-config";

const profile: ImAgentProfile = {
	id: "default",
	label: "Default",
	persona: { mode: "inline", text: "test" },
	location: { kind: "workspace", workspace: "main" },
	tools: { builtin: [], extensions: [], customTools: [], mcpServers: [], skills: [], commands: [] },
	memory: {},
};

class FakeChannel implements ChatChannel {
	readonly id: ChannelInstanceId;
	readonly platform: ChannelPlatform;
	readonly capabilities: ChannelCapabilities = {
		maxTextLength: 2_000,
		supportsImages: false,
		supportsFiles: false,
		supportsTyping: false,
	};
	started = false;
	constructor(
		instance: ChannelInstanceConfig,
		private readonly emit: (message: InboundMessage) => void,
	) {
		this.id = instance.id;
		this.platform = instance.platform;
	}
	async start(): Promise<void> {
		this.started = true;
	}
	async stop(): Promise<void> {
		this.started = false;
	}
	async sendText(_to: string, _text: string, _options?: ChannelSendOptions): Promise<void> {}
	async sendImage(_to: string, _image: ChatImage): Promise<void> {}
	getHealth(): ChannelHealth {
		return { state: "ready", since: 1 };
	}
	publish(message: InboundMessage): void {
		this.emit(message);
	}
}

function session(): ChannelSession {
	return {
		getAgentId: () => "agent-1",
		deliverIrcMessage: async (_message: IrcMessage) => {},
		subscribe: () => () => {},
		setIrcAutoReplyListener: () => {},
	};
}

function instance(id: string, overrides: Partial<ChannelInstanceConfig> = {}): ChannelInstanceConfig {
	return {
		id,
		platform: "telegram",
		label: id,
		enabled: true,
		agentProfile: "default",
		allow: { peers: ["chat-1"] },
		credentials: { botToken: "shared-bot-token-1" },
		...overrides,
	};
}

function config(instances: ChannelInstanceConfig[]): ChannelsWebConfig {
	const data = { channels: { instances } };
	return { getData: () => structuredClone(data), set: async () => {} };
}

let tempDir: TempDir;
let leaseDir: string;
let stateDir: string;
let previousAgentDir: string | undefined;
let previousTestAccountsDir: string | undefined;

beforeEach(() => {
	tempDir = TempDir.createSync("@pi-channel-account-owner-");
	leaseDir = path.join(tempDir.path(), "machine-accounts");
	stateDir = path.join(tempDir.path(), "state");
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	previousTestAccountsDir = process.env.ZETA_TEST_CHANNEL_ACCOUNTS_DIR;
	process.env.ZETA_CODING_AGENT_DIR = path.join(tempDir.path(), "agent");
	process.env.ZETA_TEST_CHANNEL_ACCOUNTS_DIR = leaseDir;
	__resetDirsFromEnvForTests();
});

afterEach(() => {
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	if (previousTestAccountsDir === undefined) delete process.env.ZETA_TEST_CHANNEL_ACCOUNTS_DIR;
	else process.env.ZETA_TEST_CHANNEL_ACCOUNTS_DIR = previousTestAccountsDir;
	__resetDirsFromEnvForTests();
	tempDir.removeSync();
});

function runtimeOptions(): Parameters<typeof startChannels>[4] {
	return {
		stateDir,
		accountLeaseDir: leaseDir,
		host: "serve",
		ownerPid: process.pid,
		createAdapter: inst => new FakeChannel(inst, () => {}),
	};
}

describe("credential fingerprints", () => {
	test("same account hashes identically across instances and config roots", () => {
		const a = channelCredentialFingerprint({ platform: "telegram", credentials: { botToken: " tok " } });
		const b = channelCredentialFingerprint({ platform: "telegram", credentials: { botToken: "tok" } });
		const discord = channelCredentialFingerprint({ platform: "discord", credentials: { botToken: "tok" } });
		const feishuA = channelCredentialFingerprint({
			platform: "feishu",
			credentials: { appId: "cli_1", appSecret: "s1" },
		});
		const feishuB = channelCredentialFingerprint({
			platform: "feishu",
			credentials: { appId: "cli_1", appSecret: "s2" },
		});
		expect(a).not.toBeNull();
		expect(a).toBe(b);
		expect(a).not.toBe(discord);
		expect(feishuA).toBe(feishuB);
		expect(feishuA).not.toBe(a);
		expect(channelCredentialFingerprint({ platform: "telegram", credentials: {} })).toBeNull();
	});
});

describe("duplicate enabled credentials validation", () => {
	test("rejects two enabled instances with the same bot credential", () => {
		expect(() => validateChannelInstances([instance("tg-a"), instance("tg-b")], [profile])).toThrow(
			/duplicate enabled credentials: same telegram bot account as instance "tg-a"/,
		);
	});

	test("a disabled replacement with the same credential is allowed", () => {
		const rows = validateChannelInstances([instance("tg-a"), instance("tg-b", { enabled: false })], [profile]);
		expect(rows.map(row => row.id)).toEqual(["tg-a", "tg-b"]);
	});

	test("WebConfig.load rejects duplicate enabled credentials from web.yml", async () => {
		const file = path.join(tempDir.path(), "web.yml");
		await Bun.write(
			file,
			YAML.stringify({
				channels: { instances: [instance("tg-a"), instance("tg-b")] },
				imAgents: [profile],
			}),
		);
		await expect(WebConfig.load(file)).rejects.toThrow(/duplicate enabled credentials/);
	});
});

describe("machine-wide account leases", () => {
	test("two config roots cannot start the same bot; second reports the live holder", async () => {
		const first = await startChannels(
			session(),
			config([instance("tg-root1")]),
			() => {},
			undefined,
			runtimeOptions(),
		);
		expect(first.channels.has("tg-root1")).toBe(true);
		expect(first.status()).toContainEqual(
			expect.objectContaining({
				id: "tg-root1",
				running: true,
				accountHolder: expect.objectContaining({ pid: process.pid, host: "serve", channelInstanceId: "tg-root1" }),
			}),
		);

		const second = await startChannels(
			session(),
			config([instance("tg-root2")]),
			() => {},
			undefined,
			runtimeOptions(),
		);
		try {
			expect(second.channels.has("tg-root2")).toBe(false);
			expect(second.status()).toContainEqual(
				expect.objectContaining({
					id: "tg-root2",
					running: false,
					detail: expect.stringContaining('already owned by instance "tg-root1"'),
					accountHolder: expect.objectContaining({ pid: process.pid, channelInstanceId: "tg-root1", alive: true }),
				}),
			);
		} finally {
			await second.stop();
		}

		await first.stop();
		const third = await startChannels(
			session(),
			config([instance("tg-root2")]),
			() => {},
			undefined,
			runtimeOptions(),
		);
		try {
			expect(third.channels.has("tg-root2")).toBe(true);
		} finally {
			await third.stop();
		}
	});

	test("one config with the same credentials refuses the duplicate even before config validation", async () => {
		const runtime = await startChannels(
			session(),
			config([instance("tg-a"), instance("tg-b")]),
			() => {},
			undefined,
			runtimeOptions(),
		);
		try {
			expect(runtime.channels.has("tg-a")).toBe(true);
			expect(runtime.channels.has("tg-b")).toBe(false);
			expect(runtime.status()).toContainEqual(
				expect.objectContaining({
					id: "tg-b",
					running: false,
					detail: expect.stringContaining(
						'duplicate enabled credentials: same telegram bot account as instance "tg-a"',
					),
				}),
			);
		} finally {
			await runtime.stop();
		}
	});

	test("a stale lease from a dead pid does not block a new owner", async () => {
		const fp = channelCredentialFingerprint({
			platform: "telegram",
			credentials: { botToken: "shared-bot-token-1" },
		})!;
		const stale = await acquireChannelAccountLease({
			fingerprint: fp,
			platform: "telegram",
			channelInstanceId: "tg-dead",
			ownerDir: leaseDir,
			pid: 999_999,
			host: "serve",
			isAlive: () => false,
		});
		expect(stale.ok).toBe(true);
		if (!stale.ok) throw new Error("expected lease acquisition to succeed");
		// Simulate the dead owner having left the file without releasing it.
		const runtime = await startChannels(session(), config([instance("tg-live")]), () => {}, undefined, {
			...runtimeOptions(),
			isAlive: pid => pid !== 999_999,
		});
		try {
			expect(runtime.channels.has("tg-live")).toBe(true);
		} finally {
			await runtime.stop();
		}
	});

	test("channels status exposes the holder and marks a dead holder stale", async () => {
		const file = path.join(tempDir.path(), "web.yml");
		await Bun.write(
			file,
			YAML.stringify({
				channels: { instances: [instance("tg-status")] },
				imAgents: [profile],
			}),
		);
		const webConfig = await WebConfig.load(file);
		const fp = channelCredentialFingerprint({
			platform: "telegram",
			credentials: { botToken: "shared-bot-token-1" },
		})!;
		const acquired = await acquireChannelAccountLease({
			fingerprint: fp,
			platform: "telegram",
			channelInstanceId: "tg-status",
			ownerDir: leaseDir,
			pid: 4242,
			host: "serve",
			startedAt: "2026-12-19T00:00:00.000Z",
			sessionId: "session-1",
			isAlive: () => true,
		});
		expect(acquired.ok).toBe(true);
		const live = await collectChannelStatus(webConfig, {
			lock: null,
			accountLeaseDir: leaseDir,
			isAlive: () => true,
		});
		expect(live.instances[0]?.accountHolder).toMatchObject({
			pid: 4242,
			host: "serve",
			channelInstanceId: "tg-status",
			startedAt: "2026-12-19T00:00:00.000Z",
			sessionId: "session-1",
			alive: true,
			stale: false,
		});
		const stale = await collectChannelStatus(webConfig, {
			lock: null,
			accountLeaseDir: leaseDir,
			isAlive: () => false,
		});
		expect(stale.instances[0]?.accountHolder).toMatchObject({ pid: 4242, alive: false, stale: true });
	});
});
