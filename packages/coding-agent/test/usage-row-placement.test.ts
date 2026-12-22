/**
 * A turn's usage is one footer under its last answer: the tool loop's
 * requests sum into `zeta.turn.usage`, and no per-request `zeta.usage` or
 * `zeta.usage.turn` node is emitted live or on replay.
 */
import { afterAll, describe, expect, it } from "bun:test";
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { EventController } from "@linxiraos/zeta/modes/controllers/event-controller";
import type { AgentSessionEvent } from "@linxiraos/zeta/session/agent-session";
import type { SessionContext } from "@linxiraos/zeta/session/session-context";
import type { InteractiveModeContext } from "@linxiraos/zeta/modes/types";
import { UiHelpers } from "@linxiraos/zeta/modes/utils/ui-helpers";
import { untrack, type UiNode } from "@linxiraos/pi-tui";
import { formatNumber } from "@linxiraos/pi-utils";
import { createInteractiveModeContext, renderTranscript } from "./helpers/interactive-mode-context";

const AT = new Date(2026, 0, 2, 3, 4, 5).getTime();
const ELAPSED_MS = 60_000;
const STEP_TOKENS = [
	{ input: 1_000, output: 10 },
	{ input: 2_000, output: 20 },
	{ input: 3_000, output: 30 },
];
const TOTAL_INPUT = STEP_TOKENS.reduce((sum, step) => sum + step.input, 0);
const TOTAL_OUTPUT = STEP_TOKENS.reduce((sum, step) => sum + step.output, 0);
const TOTAL_TOKENS = TOTAL_INPUT + TOTAL_OUTPUT;
const TOKENS_LABEL = formatNumber(TOTAL_TOKENS);
const READ_TOKENS_LABEL = formatNumber(STEP_TOKENS[0]!.input + STEP_TOKENS[0]!.output);

afterAll(() => resetSettingsForTest());

function user(text = "check the repo", timestamp = AT): AgentMessage {
	return { role: "user", content: text, timestamp } as unknown as AgentMessage;
}

function assistant(
	content: unknown[],
	stopReason: "stop" | "toolUse",
	tokens: { input: number; output: number },
	timestamp: number,
	completedAt?: number,
): AgentMessage {
	return {
		role: "assistant",
		content,
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet-4-5",
		stopReason,
		usage: {
			...tokens,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: tokens.input + tokens.output,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		timestamp,
		...(completedAt !== undefined ? { completedAt } : {}),
	} as unknown as AgentMessage;
}

function toolResult(toolCallId: string, text: string): AgentMessage {
	return {
		role: "toolResult",
		toolCallId,
		toolName: "bash",
		content: [{ type: "text", text }],
		isError: false,
		timestamp: AT + 1_000,
	} as unknown as AgentMessage;
}

/** Three assistant requests: two tool steps and the answer that ends the turn. */
function threeStepTurn(): AgentMessage[] {
	return [
		user(),
		assistant(
			[{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "ls" } }],
			"toolUse",
			STEP_TOKENS[0]!,
			AT + 1_000,
		),
		toolResult("c1", "a.txt"),
		assistant(
			[{ type: "toolCall", id: "c2", name: "bash", arguments: { command: "pwd" } }],
			"toolUse",
			STEP_TOKENS[1]!,
			AT + 2_000,
		),
		toolResult("c2", "/repo"),
		assistant([{ type: "text", text: "All checked." }], "stop", STEP_TOKENS[2]!, AT + 3_000, AT + ELAPSED_MS),
	];
}

function readOnlyTurn(): AgentMessage[] {
	return [
		user("read foo"),
		assistant(
			[{ type: "toolCall", id: "r1", name: "read", arguments: { path: "src/foo.ts" } }],
			"stop",
			STEP_TOKENS[0]!,
			AT + 1_000,
			AT + ELAPSED_MS,
		),
		{
			role: "toolResult",
			toolCallId: "r1",
			toolName: "read",
			content: [{ type: "text", text: "line1\nline2" }],
			isError: false,
			timestamp: AT + 2_000,
		} as unknown as AgentMessage,
	];
}

function replayHarness(settings: Record<string, boolean> = {}): {
	ctx: InteractiveModeContext;
	helpers: UiHelpers;
} {
	const ctx = createInteractiveModeContext({ settings: Settings.isolated(settings) });
	const helpers = new UiHelpers(ctx);
	ctx.addMessageToChat = message => helpers.addMessageToChat(message);
	return { ctx, helpers };
}

/** Every node under `node` (itself included) with native role `role`. */
function withRole(node: UiNode, role: string): UiNode[] {
	return untrack(() => {
		const own = node.props().role === role ? [node] : [];
		return [...own, ...node.children().flatMap(child => withRole(child, role))];
	});
}

function footers(ctx: InteractiveModeContext): UiNode[] {
	return ctx.shell.transcript.blocks().flatMap(block => withRole(block.node, "zeta.turn.usage"));
}

function emptyUsageNodes(ctx: InteractiveModeContext): UiNode[] {
	return ctx.shell.transcript
		.blocks()
		.flatMap(block => [...withRole(block.node, "zeta.usage"), ...withRole(block.node, "zeta.usage.turn")]);
}

function footerTitle(node: UiNode): unknown {
	return node.props().title;
}

describe("turn footer placement", () => {
	it("renders one summed footer for a three-step tool turn and no per-request usage nodes", () => {
		const { ctx, helpers } = replayHarness({ "display.showTokenUsage": true, "display.showTurnTime": true });
		helpers.renderSessionContext({ messages: threeStepTurn() } as SessionContext);

		const rendered = renderTranscript(ctx).join("\n");
		const rows = footers(ctx);
		expect(rows).toHaveLength(1);
		expect(emptyUsageNodes(ctx)).toHaveLength(0);
		expect(footerTitle(rows[0]!)).toBe(
			`This turn: 1m · ${TOTAL_TOKENS.toLocaleString("en-US")} tokens (${TOTAL_INPUT.toLocaleString("en-US")} in · ${TOTAL_OUTPUT.toLocaleString("en-US")} out) · 3 steps`,
		);
		expect(rendered).toContain(`${TOKENS_LABEL} tok`);
		expect(rendered).toContain("3 steps this turn");
		expect(rendered).toContain("Δ 1m");
	});

	it("shows only the time when token usage is off", () => {
		const { ctx, helpers } = replayHarness({ "display.showTurnTime": true });
		helpers.renderSessionContext({ messages: threeStepTurn() } as SessionContext);

		const rendered = renderTranscript(ctx).join("\n");
		expect(rendered).toContain("Δ 1m");
		expect(rendered).not.toContain(" tok");
		expect(rendered).not.toContain("steps this turn");
	});

	it("shows tokens, cost and steps but no elapsed when turn time is off", () => {
		const { ctx, helpers } = replayHarness({ "display.showTokenUsage": true });
		helpers.renderSessionContext({ messages: threeStepTurn() } as SessionContext);

		const rendered = renderTranscript(ctx).join("\n");
		expect(rendered).toContain(`${TOKENS_LABEL} tok`);
		expect(rendered).toContain("3 steps this turn");
		expect(rendered).not.toContain("Δ ");
	});

	it("renders the footer with no metrics when both settings are off, keeping the exact title", () => {
		const { ctx, helpers } = replayHarness();
		helpers.renderSessionContext({ messages: threeStepTurn() } as SessionContext);

		const rows = footers(ctx);
		const rendered = renderTranscript(ctx).join("\n");
		expect(rows).toHaveLength(1);
		expect(rendered).not.toContain(" tok");
		expect(rendered).not.toContain("steps this turn");
		expect(rendered).not.toContain("Δ ");
		expect(footerTitle(rows[0]!)).toContain(`${TOTAL_TOKENS.toLocaleString("en-US")} tokens`);
	});

	it("suppresses the footer when a clipped replay opens partway through the run", () => {
		const { ctx, helpers } = replayHarness({ "display.showTokenUsage": true, "display.showTurnTime": true });
		helpers.renderSessionContext({
			messages: threeStepTurn().slice(3),
			clipped: true,
		} as unknown as SessionContext);

		expect(footers(ctx)).toHaveLength(0);
		expect(emptyUsageNodes(ctx)).toHaveLength(0);
	});

	it("puts the footer under a read-only turn without a read-group usage line", () => {
		const { ctx, helpers } = replayHarness({ "display.showTokenUsage": true, "display.showTurnTime": true });
		helpers.renderSessionContext({ messages: readOnlyTurn() } as SessionContext);

		const rendered = renderTranscript(ctx).join("\n");
		expect(footers(ctx)).toHaveLength(1);
		expect(emptyUsageNodes(ctx)).toHaveLength(0);
		expect(rendered).toContain("src/foo.ts");
		expect(rendered).toContain(`${READ_TOKENS_LABEL} tok`);
	});

	it("draws the same footer live as on replay", async () => {
		await Settings.init({ inMemory: true });
		const { ctx, helpers } = replayHarness({ "display.showTokenUsage": true, "display.showTurnTime": true });
		helpers.renderSessionContext({ messages: threeStepTurn() } as SessionContext);
		const replayed = renderTranscript(ctx)
			.filter(row => row.includes("3 steps this turn"))
			.join("\n");

		const liveCtx = createInteractiveModeContext({
			settings: Settings.isolated({ "display.showTokenUsage": true, "display.showTurnTime": true }),
		});
		const controller = new EventController(liveCtx);
		const messages = threeStepTurn();
		await controller.handleEvent({
			type: "message_start",
			message: messages[0],
		} as Extract<AgentSessionEvent, { type: "message_start" }>);
		for (const message of messages.slice(1).filter(item => item.role === "assistant")) {
			await controller.handleEvent({
				type: "message_start",
				message,
			} as Extract<AgentSessionEvent, { type: "message_start" }>);
			await controller.handleEvent({
				type: "message_end",
				message,
			} as Extract<AgentSessionEvent, { type: "message_end" }>);
		}

		const rows = footers(liveCtx);
		expect(rows).toHaveLength(1);
		expect(emptyUsageNodes(liveCtx)).toHaveLength(0);
		const live = renderTranscript(liveCtx)
			.filter(row => row.includes("3 steps this turn"))
			.join("\n");
		expect(live).toBe(replayed);
	});
});
