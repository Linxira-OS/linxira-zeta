import { describe, expect, test } from "bun:test";
import { formatImUserInput, type ImUserMessageMetadata } from "../../src/session/session-im";

function metadata(patch: Partial<ImUserMessageMetadata> = {}): ImUserMessageMetadata {
	return {
		source: "im",
		platform: "feishu",
		instance: "fs",
		chatId: "oc-chat",
		senderId: "ou-user",
		senderName: "Alice",
		messageId: "om-message",
		sentAt: "2026-12-04T14:03:22.000Z",
		route: {},
		...patch,
	};
}

describe("formatImUserInput", () => {
	test("always exposes the platform send time and sender", () => {
		const text = formatImUserInput("hello", metadata());
		expect(text).toContain("at 2026-12-04T14:03:22.000Z");
		expect(text).toContain('"Alice"');
		expect(text).toContain("via \"feishu\" (fs)");
		expect(text).toContain("chat oc-chat");
		expect(text).toContain("hello");
	});

	test("adds a thread label for threaded IM messages", () => {
		const text = formatImUserInput("hello", metadata({ threadId: "omt-thread" }));
		expect(text).toContain("thread omt-thread");
	});
});
