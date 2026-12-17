import { describe, expect, test } from "bun:test";
import { convertMessageToLlm } from "@linxiraos/pi-agent-core/compaction/messages";
import type { UserMessage } from "@linxiraos/pi-ai";

describe("convertMessageToLlm", () => {
	test("strips analytics-only promptOrigin before a provider request", () => {
		const message: UserMessage = {
			role: "user",
			content: "run the commit command",
			promptOrigin: "command",
			timestamp: 1,
		};
		const converted = convertMessageToLlm(message) as Record<string, unknown> | undefined;

		expect(converted).toBeDefined();
		expect(converted?.role).toBe("user");
		expect(converted?.content).toBe(message.content);
		expect(converted?.attribution).toBe("user");
		expect("promptOrigin" in (converted ?? {})).toBe(false);
	});

	test("keeps ordinary user fields and attribution", () => {
		const message: UserMessage = {
			role: "user",
			content: "plain request",
			attribution: "agent",
			timestamp: 2,
		};
		const converted = convertMessageToLlm(message);

		expect(converted).toEqual({ ...message, attribution: "agent" });
	});
});
