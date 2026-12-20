import { describe, expect, it } from "bun:test";
import { type AgentMessage, Tokenizer } from "@linxiraos/pi-agent-core";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { Settings } from "../../src/config/settings";
import { buildSessionContextView, type ContextViewSession } from "../../src/session/context-view";
import { type ContextBreakdownSession, computeSessionContextBreakdown } from "../../src/session/context-usage-runtime";

const model = getBundledModel("anthropic", "claude-sonnet-4-5")!;

/** Minimal focused-subagent view: no AgentSession internals or optional metadata helpers. */
function focusedAdapter(): ContextBreakdownSession & ContextViewSession {
	const messages: AgentMessage[] = [
		{
			role: "user",
			content: [{ type: "text", text: "inspect the focused subagent" }],
			timestamp: 1,
		},
	];
	return {
		model,
		settings: Settings.isolated({ "compaction.enabled": false, "todo.enabled": false }),
		sessionManager: {
			getSessionId: () => "focused-subagent",
			getEntries: () => [],
		},
		systemPrompt: ["Focused system prompt"],
		agent: {
			tokenizer: new Tokenizer(model),
			state: {
				tools: [
					{
						name: "read",
						description: "Read a file",
						parameters: { type: "object", properties: { path: { type: "string" } } },
					},
					{
						name: "focused_custom",
						description: "A custom focused tool",
						parameters: { type: "object", properties: { value: { type: "string" } } },
					},
				],
				messages,
			},
		},
	};
}

describe("focused context view", () => {
	it("computes a finite context breakdown without AgentSession internals", () => {
		const adapter = focusedAdapter();
		const breakdown = computeSessionContextBreakdown(adapter);
		expect(Number.isFinite(breakdown.contextWindow)).toBe(true);
		expect(breakdown.contextWindow).toBeGreaterThan(0);
		expect(Number.isFinite(breakdown.usedTokens)).toBe(true);
		expect(breakdown.usedTokens).toBeGreaterThan(0);
	});

	it("builds a snapshot with custom tool and system-prompt fallbacks when metadata helpers are absent", () => {
		const adapter = focusedAdapter();
		const breakdown = computeSessionContextBreakdown(adapter);
		const data = buildSessionContextView(adapter, breakdown);
		expect(data.breakdown).toBe(breakdown);

		const category = (id: string) => data.categories.find(category => category.id === id)!;

		expect(category("system-prompt").entries).toEqual([
			expect.objectContaining({ label: "System Block 1", text: "Focused system prompt" }),
		]);
		expect(category("system-prompt").tokens).toBeGreaterThan(0);

		expect(category("user-messages").entries).toEqual([
			expect.objectContaining({ text: "inspect the focused subagent" }),
		]);

		// Without hasBuiltInTool/getAllToolInfos every tool is custom with unknown provenance.
		expect(category("built-in-tools").entries).toEqual([]);
		expect(category("custom-tools").entries.map(entry => entry.label)).toEqual(["read", "focused_custom"]);
		for (const entry of category("custom-tools").entries) expect(entry.info).toBe("unknown");

		// Without systemPromptSources no instruction-file or skill fragments are claimed.
		expect(category("instruction-files").entries).toEqual([]);
		expect(category("skills").entries).toEqual([]);
		expect(data.notices).toEqual([]);
	});
});
