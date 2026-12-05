import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as path from "node:path";
import { YAML } from "bun";
import { TempDir } from "@linxiraos/pi-utils";
import {
	imBindingRoom,
	imRoomModeLabel,
	validateImBindings,
	type ChannelInstanceConfig,
	type ImAgentProfile,
	type ImBinding,
} from "../src/channels/im-config";
import { WebConfig } from "../src/config/web-config";

const instance: ChannelInstanceConfig = {
	id: "tg",
	platform: "telegram",
	label: "Telegram",
	enabled: true,
	agentProfile: "default",
	allow: { peers: ["chat1"] },
	credentials: { botToken: "test-token" },
};

const profile: ImAgentProfile = {
	id: "default",
	label: "Default",
	persona: { mode: "inline", text: "test" },
	location: { kind: "workspace", workspace: "main" },
	tools: { builtin: [], extensions: [], customTools: [], mcpServers: [], skills: [], commands: [] },
	memory: {},
};

function binding(overrides: Partial<ImBinding> = {}): ImBinding {
	return {
		id: `b_${"a".repeat(16)}`,
		instanceId: "tg",
		platform: "telegram",
		chatId: "chat1",
		agentProfileId: "default",
		sessionId: "conversation-1",
		target: { kind: "workspace", workspace: "main" },
		role: "answer",
		createdAt: "2026-12-04T00:00:00.000Z",
		...overrides,
	};
}

describe("IM binding room schema", () => {
	test("absent room validates as main-only and adds no room field", () => {
		const [row] = validateImBindings([binding()], [instance], [profile]);
		expect(row?.room).toBeUndefined();
		expect(imRoomModeLabel(row?.room)).toBe("Main only");
	});

	test("team and mains round-trip through validation", () => {
		const rows = validateImBindings(
			[binding({ room: "team" }), binding({ id: `b_${"b".repeat(16)}`, chatId: "chat2", room: "mains" })],
			[instance],
			[profile],
		);
		expect(rows.map(row => row.room)).toEqual(["team", "mains"]);
		expect(rows.map(row => row.delivery)).toEqual([undefined, undefined]);
		expect(imRoomModeLabel("team")).toBe("Team group");
		expect(imRoomModeLabel("mains")).toBe("Main peers");
	});

	test("main, first-level and room delivery targets round-trip in a Team room", () => {
		const rows = validateImBindings(
			[
				binding({ room: "team", delivery: { kind: "main" } }),
				binding({
					id: `b_${"b".repeat(16)}`,
					chatId: "chat2",
					room: "team",
					delivery: { kind: "room" },
				}),
				binding({
					id: `b_${"c".repeat(16)}`,
					chatId: "chat3",
					room: "team",
					delivery: { kind: "agent", agentId: "Worker-1" },
				}),
			],
			[instance],
			[profile],
		);
		expect(rows.map(row => row.delivery)).toEqual([
			{ kind: "main" },
			{ kind: "room" },
			{ kind: "agent", agentId: "Worker-1" },
		]);
	});

	test("string delivery shorthand is accepted for main and room", () => {
		const rows = validateImBindings(
			[
				binding({ room: "team", delivery: "main" as never }),
				binding({ id: `b_${"d".repeat(16)}`, chatId: "chat2", room: "mains", delivery: "room" as never }),
			],
			[instance],
			[profile],
		);
		expect(rows.map(row => row.delivery)).toEqual([{ kind: "main" }, { kind: "room" }]);
	});

	test("a first-level target requires the team room, not the mains room", () => {
		expect(() =>
			validateImBindings(
				[
					binding({
						room: "mains",
						delivery: { kind: "agent", agentId: "Worker-1" },
					}),
				],
				[instance],
				[profile],
			),
		).toThrow(/first-level target requires room: "team"/);
	});

	test("delivery without a room implies the bound main's Team room", () => {
		const rows = validateImBindings(
			[
				binding({ delivery: { kind: "main" } }),
				binding({
					id: `b_${"b".repeat(16)}`,
					chatId: "chat2",
					delivery: { kind: "room" },
				}),
				binding({
					id: `b_${"c".repeat(16)}`,
					chatId: "chat3",
					delivery: { kind: "agent", agentId: "Worker-1" },
				}),
			],
			[instance],
			[profile],
		);
		expect(rows.map(row => row.room)).toEqual(["team", "team", "team"]);
		expect(rows.map(row => row.delivery)).toEqual([
			{ kind: "main" },
			{ kind: "room" },
			{ kind: "agent", agentId: "Worker-1" },
		]);
	});

	test("delivery resolves the effective room, while old rows stay Main only", () => {
		expect(imBindingRoom({ room: undefined, delivery: { kind: "agent", agentId: "Worker-1" } })).toBe("team");
		expect(imBindingRoom({ room: "mains", delivery: { kind: "main" } })).toBe("mains");
		expect(imBindingRoom({ room: undefined })).toBeUndefined();
	});

	test("a delivery target cannot use the relay pseudo-session", () => {
		expect(() =>
			validateImBindings([binding({ sessionId: "relay", delivery: { kind: "main" } })], [instance], [profile]),
		).toThrow(/registered main conversation/);
	});

	test("an unknown or id-less delivery target is rejected", () => {
		expect(() =>
			validateImBindings([binding({ room: "team", delivery: "worker" as never })], [instance], [profile]),
		).toThrow(/delivery/);
		expect(() =>
			validateImBindings([binding({ room: "team", delivery: { kind: "agent" } as never })], [instance], [profile]),
		).toThrow(/agentId is required/);
	});

	test("an unknown room mode is rejected instead of silently becoming main-only", () => {
		expect(() => validateImBindings([{ ...binding(), room: "pm" }], [instance], [profile])).toThrow(/room/);
		expect(() => validateImBindings([{ ...binding(), room: "engineer" }], [instance], [profile])).toThrow(/room/);
	});

	test("a room binding cannot select the relay pseudo-session", () => {
		expect(() => validateImBindings([binding({ sessionId: "relay", room: "team" })], [instance], [profile])).toThrow(
			/registered main conversation/,
		);
	});
});

describe("IM binding room persistence", () => {
	let tempDir: TempDir;
	let file: string;

	beforeEach(() => {
		tempDir = TempDir.createSync("@pi-im-room-binding-");
		file = path.join(tempDir.path(), "web.yml");
	});

	afterEach(() => {
		tempDir.removeSync();
	});

	async function configFile(): Promise<string> {
		await Bun.write(file, YAML.stringify({ channels: { instances: [instance] }, imAgents: [profile] }));
		return file;
	}

	test("patchImBinding persists the room mode and validates the reload", async () => {
		const config = await WebConfig.load(await configFile());
		const created = await config.patchImBinding("tg", "chat1", { room: "team" });
		expect(created.room).toBe("team");

		const reloaded = await WebConfig.load(file);
		const stored = reloaded.findImBinding("tg", "chat1");
		expect(stored?.room).toBe("team");
		expect(imRoomModeLabel(stored?.room)).toBe("Team group");
	});

	test("clearing the room keeps the binding main-only", async () => {
		const config = await WebConfig.load(await configFile());
		await config.patchImBinding("tg", "chat1", { room: "mains" });
		const cleared = await config.patchImBinding("tg", "chat1", { room: undefined });
		expect(cleared.room).toBeUndefined();

		const reloaded = await WebConfig.load(file);
		expect(reloaded.findImBinding("tg", "chat1")?.room).toBeUndefined();
	});

	test("patchImBinding persists a first-level delivery target", async () => {
		const config = await WebConfig.load(await configFile());
		await config.patchImBinding("tg", "chat1", {
			room: "team",
			delivery: { kind: "agent", agentId: "Worker-1" },
		});

		const reloaded = await WebConfig.load(file);
		const stored = reloaded.findImBinding("tg", "chat1");
		expect(stored?.room).toBe("team");
		expect(stored?.delivery).toEqual({ kind: "agent", agentId: "Worker-1" });
	});

	test("clearing delivery keeps the room main target", async () => {
		const config = await WebConfig.load(await configFile());
		await config.patchImBinding("tg", "chat1", {
			room: "team",
			delivery: { kind: "room" },
		});
		const cleared = await config.patchImBinding("tg", "chat1", { delivery: undefined });
		expect(cleared.room).toBe("team");
		expect(cleared.delivery).toBeUndefined();
	});
});
