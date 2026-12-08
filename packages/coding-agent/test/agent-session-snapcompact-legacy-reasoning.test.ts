import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "bun:test";
import { Agent } from "@linxiraos/pi-agent-core";
import type { AssistantMessage } from "@linxiraos/pi-ai";
import { createMockModel } from "@linxiraos/pi-ai/providers/mock";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { convertToLlm } from "@linxiraos/zeta/session/messages";
import { resolveThresholdTokens } from "@linxiraos/pi-agent-core/compaction";
import { cfgCompaction } from "@linxiraos/zeta/session/context-settings";
import * as snapcompact from "@linxiraos/zeta-compact";

const UNRENDERABLE = "\u{10FFFF}";

function textFrom(messages: readonly { content: unknown }[]): string {
	return messages
		.flatMap(message => {
			if (typeof message.content === "string") return [message.content];
			if (!Array.isArray(message.content)) return [];
			return message.content.flatMap(part =>
				typeof part === "object" && part !== null && "type" in part && part.type === "text" && "text" in part
					? [String(part.text)]
					: [],
			);
		})
		.join("\n");
}

describe("threshold snapcompact with a legacy reasoning archive", () => {
	let authStorage: AuthStorage;
	let modelRegistry: ModelRegistry;
	let session: AgentSession | undefined;

	beforeAll(async () => {
		authStorage = await AuthStorage.create(":memory:");
		authStorage.keys.setRuntime("anthropic", "test-key");
		modelRegistry = new ModelRegistry(authStorage, undefined, { settings: Settings.isolated() });
	});

	afterEach(async () => {
		await session?.dispose();
		session = undefined;
		vi.restoreAllMocks();
	});

	afterAll(() => authStorage.close());

	it("filters unsupported reasoning before font preflight and resumes from the committed archive", async () => {
		const model = getBundledModel("anthropic", "claude-sonnet-4-5-20250929");
		if (!model) throw new Error("Expected bundled Claude vision model");
		expect(snapcompact.readerIncludesThinking(model)).toBe(false);

		const sessionManager = SessionManager.inMemory();
		const request = {
			role: "user" as const,
			content: [{ type: "text" as const, text: "Carry forward the prior task." }],
			timestamp: 1,
		};
		const reply: AssistantMessage = {
			role: "assistant",
			content: [
				{ type: "thinking", thinking: UNRENDERABLE },
				{ type: "text", text: "Readable prior result. ".repeat(2000) },
			],
			api: model.api,
			provider: model.provider,
			model: model.id,
			stopReason: "stop",
			usage: {
				input: 10_000,
				output: 2_000,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 12_000,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			timestamp: 2,
		};
		sessionManager.appendMessage(request);
		sessionManager.appendMessage(reply);
		const latestRequest = {
			role: "user" as const,
			content: [{ type: "text" as const, text: "Continue the archived task." }],
			timestamp: 3,
		};
		sessionManager.appendMessage(latestRequest);

		const legacy = await snapcompact.compact(
			{
				firstKeptEntryId: "legacy-kept",
				messagesToSummarize: [request, reply],
				turnPrefixMessages: [],
				tokensBefore: 12_000,
				fileOps: snapcompact.createFileOps(),
			},
			{ model, includeThinking: true, frameSize: 256, maxFrames: 2 },
		);
		const oldArchive = snapcompact.getPreservedArchive(legacy.preserveData);
		if (!oldArchive) throw new Error("Expected the old archive fixture");
		expect(oldArchive.text).toContain(UNRENDERABLE);
		expect(oldArchive.frames).toHaveLength(0);
		sessionManager.appendCompaction(
			legacy.summary,
			legacy.shortSummary,
			latestRequest === undefined ? "" : sessionManager.getBranch().at(-1)!.id,
			12_000,
			{
				details: legacy.details,
				preserveData: legacy.preserveData,
				method: "snapcompact",
			},
		);

		const mock = createMockModel({ handler: { content: ["The prior task remains understood."] } });
		const agent = new Agent({
			initialState: {
				model,
				systemPrompt: ["Test"],
				tools: [],
				messages: sessionManager.buildSessionContext().messages,
			},
			convertToLlm,
			streamFn: mock.stream,
		});
		const settings = Settings.isolated({
			"compaction.enabled": true,
			"compaction.asyncEnabled": false,
			"compaction.autoContinue": false,
			"compaction.thresholdPercent": 50,
			"compaction.thresholdTokens": -1,
			"compaction.methodOrder": ["snapcompact", "soft"],
			"compaction.keepRecentTokens": 1,
		});
		session = new AgentSession({ agent, sessionManager, settings, modelRegistry });
		const result = Promise.withResolvers<{ committed: boolean; action: string }>();
		session.subscribe(event => {
			if (event.type === "auto_compaction_end") {
				result.resolve({ committed: event.result !== undefined, action: event.action });
			}
		});

		const contextWindow = model.contextWindow ?? 0;
		const threshold = resolveThresholdTokens(contextWindow, cfgCompaction.get(settings));
		const promptTokens = Math.min(contextWindow - 1, threshold + 8_192);
		expect(promptTokens).toBeGreaterThan(threshold);
		const turn: AssistantMessage = {
			role: "assistant",
			content: [{ type: "text", text: "One more response." }],
			api: model.api,
			provider: model.provider,
			model: model.id,
			stopReason: "stop",
			usage: {
				input: promptTokens,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: promptTokens,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			timestamp: Date.now() + 1,
		};
		agent.emitExternalEvent({ type: "message_end", message: turn });
		agent.emitExternalEvent({ type: "agent_end", messages: [turn] });
		const timeout = setTimeout(
			() => result.reject(new Error("Automatic threshold compaction did not finish")),
			8_000,
		);
		try {
			expect(await result.promise).toEqual({ committed: true, action: "snapcompact" });
		} finally {
			clearTimeout(timeout);
		}

		const latest = sessionManager.getBranch().findLast(entry => entry.type === "compaction");
		if (latest?.type !== "compaction") throw new Error("Expected the committed archive");
		expect(latest.method).toBe("snapcompact");
		const archive = snapcompact.getPreservedArchive(latest.preserveData);
		if (!archive) throw new Error("Expected the re-rendered archive");
		expect(archive.text).not.toContain(UNRENDERABLE);
		expect(snapcompact.archiveSourceText(archive)).toContain("Readable prior result.");

		await session.prompt("Continue after compaction.");
		expect(mock.calls).toHaveLength(1);
		const sent = textFrom(mock.calls[0]!.context.messages);
		expect(sent).toContain("Continue after compaction.");
		expect(sent).not.toContain(UNRENDERABLE);
		expect(
			mock.calls[0]!.context.messages.some(
				message => Array.isArray(message.content) && message.content.some(part => part.type === "image"),
			),
		).toBe(true);
	});
});
