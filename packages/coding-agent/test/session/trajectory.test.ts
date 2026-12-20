import { describe, expect, it } from "bun:test";
import type { AssistantMessage, ImageContent, ToolResultMessage, UserMessage } from "@linxiraos/pi-ai";
import { COLLAB_PROMPT_MESSAGE_TYPE } from "@linxiraos/pi-wire";
import type {
	CompactionEntry,
	CustomMessageEntry,
	SessionEntry,
	SessionMessageEntry,
} from "../../src/session/session-entries";
import { buildSessionTrajectory } from "../../src/session/trajectory";

function makeUsage(overrides: Partial<AssistantMessage["usage"]> = {}): AssistantMessage["usage"] {
	return {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		...overrides,
	};
}

function userEntry(id: string, content: UserMessage["content"], timestamp: number): SessionMessageEntry {
	return {
		type: "message",
		id,
		parentId: null,
		timestamp: new Date(timestamp).toISOString(),
		message: { role: "user", content, timestamp },
	};
}

function assistantEntry(
	id: string,
	timestamp: number,
	overrides: Partial<AssistantMessage> & Pick<AssistantMessage, "content">,
): SessionMessageEntry {
	return {
		type: "message",
		id,
		parentId: null,
		timestamp: new Date(timestamp).toISOString(),
		message: {
			role: "assistant",
			api: "anthropic-messages",
			provider: "anthropic",
			model: "claude-test",
			usage: makeUsage(),
			stopReason: "stop",
			timestamp,
			...overrides,
		},
	};
}

function toolResultEntry(
	id: string,
	timestamp: number,
	toolCallId: string,
	content: ToolResultMessage["content"],
	isError = false,
): SessionMessageEntry {
	return {
		type: "message",
		id,
		parentId: null,
		timestamp: new Date(timestamp).toISOString(),
		message: {
			role: "toolResult",
			toolCallId,
			toolName: "read",
			content,
			isError,
			timestamp,
		},
	};
}

function compactionEntry(
	id: string,
	timestamp: number,
	overrides: Partial<
		Pick<CompactionEntry, "summary" | "shortSummary" | "tokensBefore" | "tokensAfter" | "method">
	> = {},
): CompactionEntry {
	return {
		type: "compaction",
		id,
		parentId: null,
		timestamp: new Date(timestamp).toISOString(),
		summary: overrides.summary ?? "Compacted summary",
		firstKeptEntryId: "kept-entry",
		tokensBefore: overrides.tokensBefore ?? 1000,
		...(overrides.shortSummary !== undefined ? { shortSummary: overrides.shortSummary } : {}),
		...(overrides.tokensAfter !== undefined ? { tokensAfter: overrides.tokensAfter } : {}),
		...(overrides.method !== undefined ? { method: overrides.method } : {}),
	};
}

function customUserRequest(
	id: string,
	timestamp: number,
	content: string,
	customType = COLLAB_PROMPT_MESSAGE_TYPE,
): CustomMessageEntry {
	return {
		type: "custom_message",
		id,
		parentId: null,
		timestamp: new Date(timestamp).toISOString(),
		customType,
		content,
		display: true,
		attribution: "user",
	};
}

const IMAGE: ImageContent = { type: "image", data: "aGVsbG8=", mimeType: "image/png" };

describe("buildSessionTrajectory", () => {
	it("returns an empty projection for no entries", () => {
		const result = buildSessionTrajectory([]);
		expect(result.turns).toEqual([]);
		expect(result.entryCount).toBe(0);
		expect(result.usage).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 });
		expect(result.startedAt).toBeUndefined();
		expect(result.endedAt).toBeUndefined();
		expect(result.durationMs).toBeUndefined();
	});

	it("projects multiple turns with usage, timing, ttft and totals", () => {
		const entries: SessionEntry[] = [
			userEntry("u1", "  Fix   the bug\n now ", 1000),
			assistantEntry("a1", 1500, {
				content: [
					{ type: "text", text: "Let me look." },
					{ type: "toolCall", id: "call_1", name: "read", arguments: { path: "a.ts" } },
				],
				stopReason: "toolUse",
				duration: 400,
				ttft: 120,
				completedAt: 2000,
				usage: makeUsage({ input: 100, output: 20, cacheRead: 10, cacheWrite: 5, totalTokens: 135 }),
			}),
			toolResultEntry("tr1", 2200, "call_1", [{ type: "text", text: "file contents" }]),
			assistantEntry("a2", 2500, {
				content: [{ type: "text", text: "Done." }],
				stopReason: "stop",
				duration: 300,
				ttft: 80,
				usage: makeUsage({ input: 200, output: 30, cacheRead: 0, cacheWrite: 0, totalTokens: Number.NaN }),
			}),
			userEntry("u2", "Second request", 3000),
			assistantEntry("a3", 3100, {
				content: [{ type: "text", text: "Second answer" }],
				stopReason: "stop",
				duration: 100,
				usage: makeUsage({ input: 10, output: 5, totalTokens: 15 }),
			}),
		];

		const trajectory = buildSessionTrajectory(entries);
		expect(trajectory.entryCount).toBe(6);
		expect(trajectory.turns).toHaveLength(2);

		const [first, second] = trajectory.turns;
		expect(first!.id).toBe("u1");
		expect(first!.promptId).toBe("u1");
		expect(first!.promptPreview).toBe("Fix the bug now");
		expect(first!.promptMessage).toEqual({ role: "user", at: 1000 });
		expect(first!.attachmentCount).toBe(0);
		expect(first!.startedAt).toBe(1000);
		expect(first!.endedAt).toBe(2800);
		expect(first!.durationMs).toBe(1800);
		expect(first!.status).toBe("complete");
		expect(first!.toolCalls).toBe(1);
		expect(first!.toolErrors).toBe(0);
		expect(first!.compactions).toBe(0);
		expect(first!.usage).toEqual({ input: 300, output: 50, cacheRead: 10, cacheWrite: 5, total: 365 });

		expect(first!.steps).toHaveLength(3);
		const assistantStep = first!.steps[0]!;
		expect(assistantStep).toMatchObject({
			id: "a1",
			kind: "assistant",
			label: "Assistant",
			timestamp: 1500,
			durationMs: 400,
			ttftMs: 120,
			status: "ok",
			preview: "Let me look.",
			model: "anthropic/claude-test",
			stopReason: "toolUse",
			inputTokens: 100,
			outputTokens: 20,
			cacheReadTokens: 10,
			cacheWriteTokens: 5,
			totalTokens: 135,
		});
		const toolStep = first!.steps[1]!;
		expect(toolStep).toMatchObject({
			kind: "tool",
			label: "read",
			toolName: "read",
			toolCallId: "call_1",
			status: "ok",
			toolError: false,
			timestamp: 1500,
			durationMs: 700,
			preview: "file contents",
		});
		expect(toolStep.toolArguments).toContain('"path":"a.ts"');
		const secondAssistant = first!.steps[2]!;
		expect(secondAssistant).toMatchObject({
			id: "a2",
			kind: "assistant",
			status: "ok",
			durationMs: 300,
			ttftMs: 80,
			totalTokens: 230,
			preview: "Done.",
		});
		expect(secondAssistant.toolCallId).toBeUndefined();

		expect(second!.id).toBe("u2");
		expect(second!.promptPreview).toBe("Second request");
		expect(second!.startedAt).toBe(3000);
		expect(second!.endedAt).toBe(3200);
		expect(second!.durationMs).toBe(200);
		expect(second!.status).toBe("complete");

		expect(trajectory.usage).toEqual({ input: 310, output: 55, cacheRead: 10, cacheWrite: 5, total: 380 });
		expect(trajectory.startedAt).toBe(1000);
		expect(trajectory.endedAt).toBe(3200);
		expect(trajectory.durationMs).toBe(2200);
	});

	it("counts attachments and truncates prompts", () => {
		const longPrompt = "a".repeat(200);
		const entries: SessionEntry[] = [
			userEntry(
				"u1",
				[{ type: "text", text: longPrompt }, IMAGE, { type: "audio", data: "", mimeType: "audio/wav" }],
				1000,
			),
		];

		const trajectory = buildSessionTrajectory(entries);
		const turn = trajectory.turns[0]!;
		expect(turn.attachmentCount).toBe(2);
		expect(turn.promptPreview.length).toBeLessThanOrEqual(160);
		expect(turn.promptPreview.endsWith("…")).toBe(true);
		expect(turn.status).toBe("open");
	});

	it("attaches entries before the first user request to a session-start turn", () => {
		const preamble: SessionEntry = {
			type: "model_change",
			id: "m0",
			parentId: null,
			timestamp: new Date(500).toISOString(),
			model: "anthropic/claude-test",
		};
		const entries: SessionEntry[] = [
			preamble,
			userEntry("u1", "Hello", 1000),
			assistantEntry("a1", 1200, { content: [{ type: "text", text: "Hi" }], duration: 100 }),
		];

		const trajectory = buildSessionTrajectory(entries);
		expect(trajectory.turns).toHaveLength(2);
		const startTurn = trajectory.turns[0]!;
		expect(startTurn.id).toBe("m0");
		expect(startTurn.promptPreview).toBe("Session start");
		expect(startTurn.promptId).toBeUndefined();
		expect(startTurn.promptMessage).toBeUndefined();
		expect(startTurn.steps).toEqual([]);
		expect(startTurn.startedAt).toBe(500);
		expect(startTurn.endedAt).toBeUndefined();
		expect(startTurn.status).toBe("complete");
		expect(trajectory.turns[1]!.id).toBe("u1");
		expect(trajectory.turns[1]!.status).toBe("complete");
	});

	it("marks failed and aborted assistant turns with detail", () => {
		const entries: SessionEntry[] = [
			userEntry("u1", "Fail please", 1000),
			assistantEntry("a1", 1100, {
				content: [{ type: "text", text: "" }],
				stopReason: "error",
				errorMessage: "provider exploded",
			}),
			userEntry("u2", "Abort please", 2000),
			assistantEntry("a2", 2100, {
				content: [],
				stopReason: "aborted",
			}),
			userEntry("u3", "Error message only", 3000),
			assistantEntry("a3", 3100, {
				content: [{ type: "text", text: "partial" }],
				stopReason: "stop",
				errorMessage: "late failure",
			}),
		];

		const trajectory = buildSessionTrajectory(entries);
		expect(trajectory.turns).toHaveLength(3);

		const failed = trajectory.turns[0]!;
		expect(failed.status).toBe("failed");
		expect(failed.steps[0]!.status).toBe("error");
		expect(failed.steps[0]!.stopReason).toBe("error");
		expect(failed.steps[0]!.detail).toContain("provider exploded");
		expect(failed.steps[0]!.preview).toBeUndefined();

		const aborted = trajectory.turns[1]!;
		expect(aborted.status).toBe("aborted");
		expect(aborted.steps[0]!.status).toBe("aborted");

		const lateError = trajectory.turns[2]!;
		expect(lateError.status).toBe("failed");
		expect(lateError.steps[0]!.status).toBe("error");
		expect(lateError.steps[0]!.detail).toContain("late failure");
	});

	it("pairs tool results with calls including error status and non-text detail", () => {
		const entries: SessionEntry[] = [
			userEntry("u1", "Run a tool", 1000),
			assistantEntry("a1", 1500, {
				content: [
					{ type: "text", text: "Running" },
					{ type: "toolCall", id: "call_err", name: "bash", arguments: { command: "exit 1" } },
				],
				stopReason: "toolUse",
			}),
			toolResultEntry("tr1", 1900, "call_err", [{ type: "text", text: "boom\nfailed" }, IMAGE], true),
			assistantEntry("a2", 2200, {
				content: [{ type: "text", text: "Recovered" }],
				stopReason: "stop",
			}),
		];

		const trajectory = buildSessionTrajectory(entries);
		const turn = trajectory.turns[0]!;
		expect(turn.status).toBe("complete");
		expect(turn.toolCalls).toBe(1);
		expect(turn.toolErrors).toBe(1);
		const toolStep = turn.steps[1]!;
		expect(toolStep).toMatchObject({
			kind: "tool",
			label: "bash",
			toolName: "bash",
			toolCallId: "call_err",
			status: "error",
			toolError: true,
			timestamp: 1500,
			durationMs: 400,
			preview: "boom failed",
		});
		expect(toolStep.detail).toContain("boom");
		expect(toolStep.detail).toContain("failed");
		expect(toolStep.detail).toContain("Non-text content: image");
	});

	it("pairs a tool result in a later turn with the earlier open call", () => {
		const entries: SessionEntry[] = [
			userEntry("u1", "First", 1000),
			assistantEntry("a1", 1500, {
				content: [{ type: "toolCall", id: "call_cross", name: "read", arguments: { path: "x" } }],
				stopReason: "toolUse",
			}),
			userEntry("u2", "Second", 2000),
			toolResultEntry("tr1", 2400, "call_cross", [{ type: "text", text: "late result" }]),
			assistantEntry("a2", 2500, {
				content: [{ type: "text", text: "Finished" }],
				stopReason: "stop",
			}),
		];

		const trajectory = buildSessionTrajectory(entries);
		expect(trajectory.turns).toHaveLength(2);
		const firstTool = trajectory.turns[0]!.steps.find(step => step.kind === "tool")!;
		expect(firstTool.kind).toBe("tool");
		expect(firstTool.toolCallId).toBe("call_cross");
		expect(firstTool.status).toBe("ok");
		expect(firstTool.toolError).toBe(false);
		expect(firstTool.durationMs).toBe(900);
		expect(firstTool.preview).toBe("late result");
	});

	it("leaves an unresolved tool call open without a fabricated duration", () => {
		const entries: SessionEntry[] = [
			userEntry("u1", "Call a tool", 1000),
			assistantEntry("a1", 5000, {
				content: [{ type: "toolCall", id: "call_open", name: "read", arguments: { path: "src/index.ts" } }],
				stopReason: "toolUse",
				duration: 250,
			}),
		];

		const trajectory = buildSessionTrajectory(entries);
		const turn = trajectory.turns[0]!;
		expect(turn.status).toBe("open");
		expect(turn.toolCalls).toBe(1);
		expect(turn.toolErrors).toBe(0);
		const toolStep = turn.steps.find(step => step.kind === "tool")!;
		expect(toolStep.status).toBe("open");
		expect(toolStep.toolCallId).toBe("call_open");
		expect(toolStep.timestamp).toBe(5000);
		expect(toolStep.durationMs).toBeUndefined();
		expect(toolStep.preview).toBeUndefined();
		expect(turn.steps[0]!.durationMs).toBe(250);
	});

	it("projects compaction entries with method, token counts and truncated summary", () => {
		const summary = `Summary ${"x".repeat(300)}`;
		const entries: SessionEntry[] = [
			userEntry("u1", "Long conversation", 1000),
			assistantEntry("a1", 1200, {
				content: [{ type: "text", text: "Answer" }],
				duration: 100,
			}),
			compactionEntry("c1", 2000, {
				summary,
				tokensBefore: 1000,
				tokensAfter: 300,
				method: "soft",
			}),
		];

		const trajectory = buildSessionTrajectory(entries);
		const turn = trajectory.turns[0]!;
		expect(turn.compactions).toBe(1);
		expect(turn.endedAt).toBe(2000);
		expect(turn.durationMs).toBe(1000);
		expect(turn.status).toBe("complete");
		const compaction = turn.steps.find(step => step.kind === "compaction")!;
		expect(compaction.kind).toBe("compaction");
		expect(compaction.id).toBe("c1");
		expect(compaction.label).toBe("Compaction");
		expect(compaction.status).toBe("ok");
		expect(compaction.timestamp).toBe(2000);
		expect(compaction.detail).toContain("method: soft");
		expect(compaction.detail).toContain("tokensBefore: 1000");
		expect(compaction.detail).toContain("tokensAfter: 300");
		expect(compaction.preview?.length).toBeLessThanOrEqual(160);
		expect(compaction.preview?.endsWith("…")).toBe(true);
	});

	it("keeps a user-only turn open", () => {
		const trajectory = buildSessionTrajectory([userEntry("u1", "Just a prompt", 1000)]);
		const turn = trajectory.turns[0]!;
		expect(turn.status).toBe("open");
		expect(turn.steps).toEqual([]);
		expect(turn.startedAt).toBe(1000);
		expect(turn.endedAt).toBeUndefined();
		expect(turn.durationMs).toBeUndefined();
	});

	it("starts turns for custom user-request messages without promptMessage", () => {
		const entries: SessionEntry[] = [
			customUserRequest("c1", 1000, "Custom collab request"),
			assistantEntry("a1", 1200, {
				content: [{ type: "text", text: "Handled" }],
				duration: 100,
			}),
		];

		const trajectory = buildSessionTrajectory(entries, { live: true });
		expect(trajectory.turns).toHaveLength(1);
		const turn = trajectory.turns[0]!;
		expect(turn.id).toBe("c1");
		expect(turn.promptId).toBe("c1");
		expect(turn.promptPreview).toBe("Custom collab request");
		expect(turn.promptMessage).toBeUndefined();
		expect(turn.attachmentCount).toBe(0);
		expect(turn.startedAt).toBe(1000);
		expect(turn.endedAt).toBe(1300);
		expect(turn.status).toBe("complete");
	});

	it("does not mutate input entries and treats live as harmless", () => {
		const entries: SessionEntry[] = [
			userEntry("u1", "Hello", 1000),
			assistantEntry("a1", 1200, {
				content: [{ type: "text", text: "World" }],
				duration: 100,
			}),
		];
		const snapshot = structuredClone(entries);
		const withoutLive = buildSessionTrajectory(entries);
		const withLive = buildSessionTrajectory(entries, { live: true });
		expect(entries).toEqual(snapshot);
		expect(withLive.turns[0]!.status).toBe("complete");
		expect(withLive).toEqual(withoutLive);
	});
});
