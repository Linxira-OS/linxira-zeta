import { describe, expect, test } from "bun:test";
import type { SessionNotification } from "@linxiraos/pi-utils/acp";
import { HostAcpBridge } from "../src/modes/acp/host-bridge";

function fakeClient(events: Array<Record<string, unknown>>) {
	const sent: Array<{ sessionId: string; command: Record<string, unknown> }> = [];
	const client = {
		async send(sessionId: string, command: Record<string, unknown>) {
			sent.push({ sessionId, command });
		},
		async *events() {
			for (const event of events) yield event;
		},
		async createSession() {
			return "host-session";
		},
		async getSession() {
			return {};
		},
		async listSessions() {
			return { sessions: [] };
		},
	};
	return { client, sent };
}

describe("ACP host bridge", () => {
	test("forwards the prompt to the host session", async () => {
		const { client, sent } = fakeClient([{ type: "agent_end", messages: [] }]);
		const bridge = HostAcpBridge.fromClient(client as never, { sessionUpdate: () => {} }, "/work");
		await bridge.prompt("s1", "hello", {});
		expect(sent).toEqual([{ sessionId: "s1", command: { type: "prompt", message: "hello" } }]);
	});

	test("two clients resuming one session keep the same host id", async () => {
		const { client } = fakeClient([{ type: "agent_end", messages: [] }]);
		const first = HostAcpBridge.fromClient(client as never, { sessionUpdate: () => {} }, "/work");
		const second = HostAcpBridge.fromClient(client as never, { sessionUpdate: () => {} }, "/work");
		expect(await first.resumeSession("s1")).toBe("s1");
		expect(await second.resumeSession("s1")).toBe("s1");
	});

	test("answers host confirmations through ACP permissions", async () => {
		const { client, sent } = fakeClient([
			{ type: "extension_ui_request", id: "d1", method: "confirm", title: "Run it?" },
			{ type: "agent_end", messages: [] },
		]);
		const bridge = HostAcpBridge.fromClient(
			client as never,
			{
				sessionUpdate: () => {},
				requestPermission: async () => ({ outcome: { outcome: "selected", optionId: "allow" } }),
			},
			"/work",
		);
		await bridge.prompt("s1", "hi", {});
		expect(sent).toContainEqual({
			sessionId: "s1",
			command: { type: "extension_ui_response", id: "d1", confirmed: true },
		});
	});

	test("maps host text events to ACP chunks and stops at agent_end", async () => {
		const updates: SessionNotification[] = [];
		const { client } = fakeClient([
			{
				type: "message_update",
				message: { role: "assistant", content: [] },
				assistantMessageEvent: { type: "text_delta", delta: "hello" },
			},
			{ type: "agent_end", messages: [] },
			{
				type: "message_update",
				message: { role: "assistant", content: [] },
				assistantMessageEvent: { type: "text_delta", delta: "after-end" },
			},
		]);
		const bridge = HostAcpBridge.fromClient(
			client as never,
			{ sessionUpdate: update => updates.push(update) },
			"/work",
		);
		await bridge.prompt("s1", "hi", {});
		const chunks = updates.filter(update => update.update.sessionUpdate === "agent_message_chunk");
		expect(chunks).toHaveLength(1);
		expect((chunks[0].update as { content: { text: string } }).content.text).toBe("hello");
	});
});
