import { describe, expect, test } from "bun:test";
import type { ImAgentProfileConfig } from "../src/agent-profile";
import { resolveImAgentProfileRuntime, resolveImMemoryScopes } from "../src/agent-profile";

describe("resolveImMemoryScopes", () => {
	test("shares one persona scope across conversations of one instance and profile", () => {
		const first = resolveImMemoryScopes({
			instanceId: "feishu-main",
			profileId: "companion",
			conversationId: "conv-a",
			kind: "group",
		});
		const second = resolveImMemoryScopes({
			instanceId: "feishu-main",
			profileId: "companion",
			conversationId: "conv-b",
			kind: "group",
		});

		expect(first.persona).toEqual(second.persona);
		expect(first.persona.kind).toBe("persona");
		expect(first.conversation.key).not.toBe(second.conversation.key);
	});

	test("separates instances and profiles that reuse a conversation id", () => {
		const base = resolveImMemoryScopes({
			instanceId: "feishu-main",
			profileId: "companion",
			conversationId: "chat-1",
		});
		const otherInstance = resolveImMemoryScopes({
			instanceId: "discord-main",
			profileId: "companion",
			conversationId: "chat-1",
		});
		const otherProfile = resolveImMemoryScopes({
			instanceId: "feishu-main",
			profileId: "worker",
			conversationId: "chat-1",
		});

		expect(base.persona.key).not.toBe(otherInstance.persona.key);
		expect(base.persona.key).not.toBe(otherProfile.persona.key);
		expect(base.conversation.key).not.toBe(otherInstance.conversation.key);
		expect(base.conversation.key).not.toBe(otherProfile.conversation.key);
	});

	test("reads persona then the current conversation and writes to the conversation", () => {
		const scopes = resolveImMemoryScopes({
			instanceId: "feishu-main",
			profileId: "companion",
			conversationId: "group-7",
			kind: "group",
		});

		expect(scopes.read).toEqual([scopes.persona, scopes.conversation]);
		expect(scopes.read).toHaveLength(2);
		expect(scopes.write).toEqual(scopes.conversation);
	});

	test("threads stay inside their conversation", () => {
		const root = resolveImMemoryScopes({
			instanceId: "feishu-main",
			profileId: "companion",
			conversationId: "group-7",
			kind: "group",
		});
		const thread = resolveImMemoryScopes({
			instanceId: "feishu-main",
			profileId: "companion",
			conversationId: "group-7",
			kind: "group",
			threadId: "thread-2",
		});

		expect(thread.persona).toEqual(root.persona);
		expect(thread.conversation.key).not.toBe(root.conversation.key);
		expect(thread.conversation.key).toContain(":thread:thread-2");
	});

	test("a direct message resolves to a private scope", () => {
		const dm = resolveImMemoryScopes({
			instanceId: "feishu-main",
			profileId: "companion",
			conversationId: "dm-9",
			kind: "dm",
		});

		expect(dm.conversation.kind).toBe("private-dm");
		expect(dm.conversation.key).toBe("im-dm:feishu-main:companion:dm-9");
		expect(dm.write).toEqual(dm.conversation);
	});

	test("an unclassified entrance resolves as a non-private conversation", () => {
		const scopes = resolveImMemoryScopes({
			instanceId: "feishu-main",
			profileId: "companion",
			conversationId: "chat-1",
		});

		expect(scopes.conversation.kind).toBe("conversation");
		expect(scopes.conversation.key).not.toContain("im-dm:");
	});

	test("sanitizes every component so separators cannot merge scopes", () => {
		const scopes = resolveImMemoryScopes({
			instanceId: "team/main",
			profileId: "agent:one",
			conversationId: "chat/1",
			kind: "group",
			threadId: "thread#7",
		});

		expect(scopes.persona.key).toBe("im-persona:team~2Fmain:agent~3Aone");
		expect(scopes.conversation.key).toBe("im-conversation:team~2Fmain:agent~3Aone:chat~2F1:thread:thread~237");
	});

	test("rejects an empty identity and a thread on a direct message", () => {
		expect(() =>
			resolveImMemoryScopes({ instanceId: " ", profileId: "companion", conversationId: "chat-1" }),
		).toThrow("instanceId");
		expect(() =>
			resolveImMemoryScopes({ instanceId: "feishu-main", profileId: "companion", conversationId: "" }),
		).toThrow("conversationId");
		expect(() =>
			resolveImMemoryScopes({
				instanceId: "feishu-main",
				profileId: "companion",
				conversationId: "dm-9",
				kind: "dm",
				threadId: "thread-2",
			}),
		).toThrow("thread");
	});
});

describe("resolveImAgentProfileRuntime memory scopes", () => {
	const profile: ImAgentProfileConfig = {
		id: "companion",
		tools: { builtin: [], extensions: [], mcpServers: [] },
	};

	test("populates advisory scopes without changing the existing memory namespace", () => {
		const options = resolveImAgentProfileRuntime(profile, {
			instanceId: "feishu-main",
			profileId: "companion",
			bindingId: "chat-42",
			agentDir: "/tmp/agent",
			cwd: "/tmp/work",
		});

		expect(options.memoryNamespace).toBe("im:feishu-main:companion:chat-42");
		expect(options.memoryScopes.persona.key).toBe("im-persona:feishu-main:companion");
		expect(options.memoryScopes.conversation.key).toBe("im-conversation:feishu-main:companion:chat-42");
		expect(options.memoryScopes.read.map(scope => scope.key)).toEqual([
			"im-persona:feishu-main:companion",
			"im-conversation:feishu-main:companion:chat-42",
		]);
		expect(options.memoryScopes.write).toBe(options.memoryScopes.conversation);
	});

	test("keeps the configured namespace label while scopes stay identity-derived", () => {
		const named: ImAgentProfileConfig = { ...profile, memory: { namespace: "companion-main" } };
		const options = resolveImAgentProfileRuntime(named, {
			instanceId: "feishu-main",
			profileId: "companion",
			bindingId: "chat-42",
			agentDir: "/tmp/agent",
			cwd: "/tmp/work",
		});

		expect(options.memoryNamespace).toBe("companion-main@chat-42");
		expect(options.memoryScopes.conversation.key).toBe("im-conversation:feishu-main:companion:chat-42");
	});
});
