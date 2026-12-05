/**
 * Instance → agent-profile ownership:
 *
 * One channel instance is one bot credential owned by exactly one agent
 * profile. Every binding that enters through it must use that profile, while a
 * profile may still own several instances (one agent, many bots).
 */
import { describe, expect, test } from "bun:test";
import {
	type ChannelInstanceConfig,
	type ImAgentProfile,
	type ImBinding,
	validateImBindings,
} from "../src/channels/im-config";

function profile(id: string): ImAgentProfile {
	return {
		id,
		label: id,
		persona: { mode: "inline", text: "test" },
		location: { kind: "workspace", workspace: "main" },
		tools: { builtin: [], extensions: [], customTools: [], mcpServers: [], skills: [], commands: [] },
		memory: {},
	};
}

function instance(id: string, agentProfile: string): ChannelInstanceConfig {
	return {
		id,
		platform: "feishu",
		label: id,
		enabled: true,
		agentProfile,
		allow: { peers: ["chat1"] },
		credentials: {},
	};
}

function binding(overrides: Partial<ImBinding> = {}): ImBinding {
	return {
		id: `b_${"a".repeat(16)}`,
		instanceId: "feishu-main",
		platform: "feishu",
		chatId: "chat1",
		agentProfileId: "default",
		sessionId: "conversation-1",
		target: { kind: "workspace", workspace: "main" },
		role: "answer",
		createdAt: "2026-12-05T00:00:00.000Z",
		...overrides,
	};
}

describe("instance agent-profile ownership", () => {
	test("one instance cannot route two chats to different agent profiles", () => {
		expect(() =>
			validateImBindings(
				[
					binding({ chatId: "chat1" }),
					binding({ id: `b_${"b".repeat(16)}`, chatId: "chat2", agentProfileId: "other" }),
				],
				[instance("feishu-main", "default")],
				[profile("default"), profile("other")],
			),
		).toThrow(/instance feishu-main routes only to agent profile default/);
	});

	test("one instance may bind many chats to its own profile", () => {
		const rows = validateImBindings(
			[binding({ chatId: "chat1" }), binding({ id: `b_${"b".repeat(16)}`, chatId: "chat2" })],
			[instance("feishu-main", "default")],
			[profile("default")],
		);
		expect(rows.map(row => row.agentProfileId)).toEqual(["default", "default"]);
	});

	test("one agent profile may own several instances", () => {
		const rows = validateImBindings(
			[
				binding({ chatId: "chat1" }),
				binding({
					id: `b_${"b".repeat(16)}`,
					instanceId: "feishu-ops",
					chatId: "chat2",
					sessionId: "conversation-2",
				}),
			],
			[instance("feishu-main", "default"), instance("feishu-ops", "default")],
			[profile("default")],
		);
		expect(rows.map(row => row.instanceId)).toEqual(["feishu-main", "feishu-ops"]);
	});
});
