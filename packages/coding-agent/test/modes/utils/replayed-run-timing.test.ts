/**
 * Contract: a transcript rebuild times what ran from history, as live: a tool card from its
 * persisted `tool_execution_start` to its result's time (playing none of the live result's
 * effects), an in-flight call keeps its persisted start, and a thought reads the duration the
 * stream stamped on its block (else `Thought`).
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import type { Usage } from "@linxiraos/pi-ai";
import { isSettled, untrack, type UiNode } from "@linxiraos/pi-tui";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { EventController } from "@linxiraos/zeta/modes/controllers/event-controller";
import type { InteractiveModeContext, PendingTool } from "@linxiraos/zeta/modes/types";
import { UiHelpers } from "@linxiraos/zeta/modes/utils/ui-helpers";
import type { SessionContext } from "@linxiraos/zeta/session/session-context";
import { TOOL_EXECUTION_START_CUSTOM_TYPE, toolExecutionStartTimes } from "@linxiraos/zeta/session/exit-diagnostics";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { createInteractiveModeContext } from "../../helpers/interactive-mode-context";

const STARTED = Date.parse("2026-12-01T07:57:31.070Z");

const ZERO_USAGE: Usage = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

beforeAll(async () => {
	resetSettingsForTest();
	await Settings.init({ inMemory: true });
});

afterAll(() => resetSettingsForTest());

/** One call of `name` and its result 1.5s after `STARTED`, the request having begun 4s before it. */
function turn(name: string, args: Record<string, unknown>, details?: unknown): AgentMessage[] {
	return [
		{
			role: "assistant",
			content: [{ type: "toolCall", id: "call-1", name, arguments: args }],
			api: "anthropic-messages",
			provider: "anthropic",
			model: "claude-sonnet",
			usage: ZERO_USAGE,
			stopReason: "toolUse",
			timestamp: STARTED - 4_000,
		} as AgentMessage,
		{
			role: "toolResult",
			toolCallId: "call-1",
			toolName: name,
			content: [{ type: "text", text: "ok" }],
			details,
			isError: false,
			timestamp: STARTED + 1_500,
		} as AgentMessage,
	];
}

/** Rebuilds `messages`, the session holding the call's start marker when `started`. */
function replay(
	messages: AgentMessage[],
	started: boolean,
	options: { streaming?: boolean } = {},
): { ctx: InteractiveModeContext; card: PendingTool | undefined } {
	const ctx = createInteractiveModeContext(options.streaming ? { session: { isStreaming: true } } : {});
	if (started) {
		ctx.viewSession.sessionManager.appendCustomEntry(TOOL_EXECUTION_START_CUSTOM_TYPE, {
			toolCallId: "call-1",
			toolName: "bash",
			startedAt: new Date(STARTED).toISOString(),
		});
	}
	if (options.streaming) {
		const controller = new EventController(ctx);
		ctx.eventController = controller;
		// The persisted marker is the live execution-start signal a rebuild would have seen.
		controller.hasToolExecutionStarted = () => true;
	}
	new UiHelpers(ctx).renderSessionContext({ messages } as SessionContext);
	for (const block of ctx.shell.transcript.blocks()) {
		const entry = ctx.transcriptEntry(block);
		if (entry?.kind === "tool") return { ctx, card: entry.tool };
	}
	return { ctx, card: undefined };
}

/** The `took` the replayed thought's section sends Tern, or undefined when it has none. */
function replayedThinkingTook(message: AgentMessage): unknown {
	const ctx = createInteractiveModeContext();
	new UiHelpers(ctx).renderSessionContext({ messages: [message] } as SessionContext);
	const find = (node: UiNode): UiNode | undefined => {
		const props = untrack(() => node.props());
		if ("role" in props && props.role === "zeta.thinking") return node;
		return node.children().reduce<UiNode | undefined>((found, child) => found ?? find(child), undefined);
	};
	for (const block of ctx.shell.transcript.blocks()) {
		const props = untrack(() => find(block.node)?.props());
		if (props) return "took" in props ? props.took : undefined;
	}
	throw new Error("The rebuild drew no thought");
}

describe("replayed tool cards", () => {
	it("time their run from the persisted start to the result, and go untimed without a start", () => {
		const timed = replay(turn("bash", { command: "make" }), true).card;
		expect(timed?.call?.state().elapsedMs).toBe(1_500);
		const untimed = replay(turn("bash", { command: "make" }), false).card;
		expect(untimed?.call?.state().elapsedMs).toBeUndefined();
	});

	it("map only valid persisted starts", () => {
		const manager = SessionManager.inMemory(process.cwd());
		manager.appendCustomEntry(TOOL_EXECUTION_START_CUSTOM_TYPE, {
			toolCallId: "call-1",
			toolName: "bash",
			startedAt: new Date(STARTED).toISOString(),
		});
		manager.appendCustomEntry(TOOL_EXECUTION_START_CUSTOM_TYPE, {
			toolCallId: "call-2",
			toolName: "bash",
			startedAt: "not a time",
		});
		expect([...toolExecutionStartTimes(manager.getEntries())]).toEqual([["call-1", STARTED]]);
	});

	it("continue an in-flight call's timer from its persisted start instead of restarting it", () => {
		const startedAt = Date.now() - 5_000;
		const ctx = createInteractiveModeContext({ session: { isStreaming: true } });
		ctx.viewSession.sessionManager.appendCustomEntry(TOOL_EXECUTION_START_CUSTOM_TYPE, {
			toolCallId: "call-1",
			toolName: "bash",
			startedAt: new Date(startedAt).toISOString(),
		});
		const controller = new EventController(ctx);
		ctx.eventController = controller;
		controller.hasToolExecutionStarted = () => true;
		new UiHelpers(ctx).renderSessionContext({
			messages: [turn("bash", { command: "sleep 30" })[0]!],
		} as SessionContext);
		const card = ctx.pendingTools.get("call-1");
		expect(card).toBeDefined();
		expect(untrack(card!.call!.facts.startedAt)).toBe(startedAt);
		const elapsed = card?.call?.state().elapsedMs;
		expect(elapsed).toBeGreaterThanOrEqual(4_000);
	});

	it("settle a todo that completed tasks at once, striking nothing", () => {
		const details = { phases: [], completedTasks: [{ content: "Ship it" }] };
		const todo = replay(turn("todo", { ops: [] }, details), true).card;
		expect(todo?.call?.state().elapsedMs).toBe(1_500);
		expect(isSettled(todo!.block.node)).toBe(true);
	});
});

describe("replayed thoughts", () => {
	it("read the time the stream stamped on them, and none without a stamp", () => {
		const reply = (duration?: number): AgentMessage =>
			({
				role: "assistant",
				content: [
					{
						type: "thinking",
						thinking: "Weighing the options.",
						...(duration === undefined ? {} : { duration }),
					},
					{ type: "text", text: "Done." },
				],
				api: "anthropic-messages",
				provider: "anthropic",
				model: "claude-sonnet",
				usage: ZERO_USAGE,
				stopReason: "stop",
				timestamp: STARTED,
			}) as AgentMessage;
		expect(replayedThinkingTook(reply(12_400))).toBe(12_400);
		expect(replayedThinkingTook(reply())).toBeUndefined();
	});
});
