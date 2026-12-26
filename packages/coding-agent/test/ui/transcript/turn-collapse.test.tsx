/** @jsxImportSource @linxiraos/pi-tui */
/**
 * A completed turn folds the steps between its standard user prompt and its
 * final body — tool cards, intermediate replies and mid-turn user messages —
 * into one header above the answer. A click on the header opens the steps.
 */
import { beforeAll, describe, expect, test } from "bun:test";
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import type { AssistantMessage, Usage } from "@linxiraos/pi-ai";
import { Settings } from "@linxiraos/zeta/config/settings";
import { createTestTerminal } from "@linxiraos/pi-tui/testing/terminal";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import { initTheme } from "../../../src/ui/theme/service";
import {
	contextDisplay,
	createInteractiveModeContext,
	renderTranscript,
} from "../../helpers/interactive-mode-context";

const THEME = loadThemeSync("dark");
const USAGE: Usage = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function assistant(content: AssistantMessage["content"], stopReason: AssistantMessage["stopReason"], at: number) {
	return {
		role: "assistant",
		content,
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet",
		usage: USAGE,
		stopReason,
		timestamp: at,
	} satisfies AssistantMessage;
}

function user(text: string, at: number): AgentMessage {
	return { role: "user", content: [{ type: "text", text }], timestamp: at } as AgentMessage;
}

function buildTurn() {
	const ctx = createInteractiveModeContext({ settings: Settings.isolated() });
	contextDisplay(ctx).toolOutputExpanded.set(false);
	ctx.presentMessage(user("PROMPT-MARKER", 1));
	ctx.presentAssistant(assistant([{ type: "toolCall", id: "call-1", name: "probe", arguments: {} }], "toolUse", 2));
	const pending = ctx.presentToolCall({
		id: "call-1",
		name: "probe",
		args: {},
		tool: undefined,
		cwd: process.cwd(),
		timestamp: 2,
	});
	pending.updateResult({ content: [{ type: "text", text: "TOOL-MARKER" }], isError: false }, false, "call-1");
	pending.seal();
	ctx.presentMessage(user("MID-MARKER", 3));
	const final = ctx.presentAssistant(assistant([{ type: "text", text: "FINAL-MARKER" }], "stop", 4));
	final.turnUsage.set({
		elapsedMs: 1200,
		input: 10,
		output: 20,
		cost: 0,
		requests: 2,
		tokensPerSecond: 10,
		requestOutput: 20,
		turnTokensPerSecond: 10,
		contextTokens: 30,
		requestMs: 500,
	});
	return ctx;
}

describe("whole-turn collapse", () => {
	beforeAll(() => {
		initTheme();
	});

	test("folds tools, intermediate replies and mid-turn user messages under one header", () => {
		const ctx = buildTurn();
		const text = renderTranscript(ctx).join("\n");
		expect(text).toContain("PROMPT-MARKER");
		expect(text).toContain("FINAL-MARKER");
		expect(text).toContain("3 steps");
		expect(text).toContain("1 tool");
		expect(text).not.toContain("TOOL-MARKER");
		expect(text).not.toContain("MID-MARKER");
	});

	test("clicking the header unfolds the turn and clicking again folds it", () => {
		const ctx = buildTurn();
		const term = createTestTerminal(() => ({ main: ctx.shell.transcript.nodes }), {
			columns: 100,
			rows: 40,
			theme: THEME,
		});
		try {
			const header = term.screen().findIndex(line => line.includes("steps"));
			expect(header).toBeGreaterThanOrEqual(0);
			expect(term.screen().join("\n")).not.toContain("TOOL-MARKER");
			term.mouse({ row: header, col: 4, button: "left", action: "press", mods: [] });
			const opened = term.screen().join("\n");
			expect(opened).toContain("TOOL-MARKER");
			expect(opened).toContain("MID-MARKER");
			term.mouse({ row: term.screen().findIndex(line => line.includes("steps")), col: 4, button: "left", action: "press", mods: [] });
			expect(term.screen().join("\n")).not.toContain("TOOL-MARKER");
		} finally {
			term.dispose();
		}
	});

	test("Ctrl+O opens every folded turn with the other tool cards", () => {
		const ctx = buildTurn();
		contextDisplay(ctx).toolOutputExpanded.set(true);
		const text = renderTranscript(ctx).join("\n");
		expect(text).toContain("TOOL-MARKER");
		expect(text).toContain("MID-MARKER");
	});
});
