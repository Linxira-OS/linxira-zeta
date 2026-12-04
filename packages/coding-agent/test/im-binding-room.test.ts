import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as path from "node:path";
import { YAML } from "bun";
import { TempDir } from "@linxiraos/pi-utils";
import {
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
		expect(imRoomModeLabel("team")).toBe("Team group");
		expect(imRoomModeLabel("mains")).toBe("Main peers");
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
});
