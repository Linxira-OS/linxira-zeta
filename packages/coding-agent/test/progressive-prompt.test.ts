import { afterEach, describe, expect, it } from "bun:test";
import type { Api, AssistantMessage, Context, Model, ModelSpec } from "@linxiraos/pi-ai";
import { clearCustomApis, registerCustomApi } from "@linxiraos/pi-ai";
import { AssistantMessageEventStream } from "@linxiraos/pi-ai/utils/event-stream";
import { buildModel } from "@linxiraos/pi-catalog/build";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import type { Skill } from "@linxiraos/zeta/extensibility/skills";
import { createAgentSession } from "@linxiraos/zeta/sdk";
import type { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { TempDir } from "@linxiraos/pi-utils";
import { createAssistantMessage } from "./helpers/agent-session-setup";

const AGENTS_MARKER = "PROGRESSIVE_AGENTS_MARKER";
const SKILL_NAME = "progressive-probe-skill";
const SKILL_MARKER = "PROGRESSIVE_SKILL_MARKER";

interface CapturedRequest {
	systemPrompt: string;
	toolNames: string[];
}

interface ProgressiveSession {
	session: AgentSession;
	requests: CapturedRequest[];
	close(): Promise<void>;
}

interface ProgressiveSessionOptions {
	settings?: Readonly<Record<string, unknown>>;
	hasUI?: boolean;
	/** `true` (default) answers every request with text; `"tool-then-text"` calls `read` first. */
	replies?: "text" | "tool-then-text";
	thinking?: Model["thinking"];
	/** Pre-populated transcript; a non-empty branch makes the sdk treat the session as resumed. */
	resume?: (sessionManager: SessionManager) => void;
}

function providerText(context: Context): string {
	return (context.systemPrompt ?? []).join("\n");
}

function toolCallReply(text = ""): AssistantMessage {
	return {
		...createAssistantMessage(text),
		content: [{ type: "toolCall", id: "call-1", name: "read", arguments: { path: "probe.txt" } }],
		stopReason: "toolUse",
	};
}

/**
 * Opens a real sdk session with a custom provider api, a project AGENTS file,
 * one skill, and the default tool roster. Every request is captured so the
 * test can assert the exact prompt and wire roster each phase sent.
 */
async function openProgressiveSession(
	tempDir: TempDir,
	options: ProgressiveSessionOptions = {},
): Promise<ProgressiveSession> {
	const api = `test-progressive-${Bun.nanoseconds().toString(36)}`;
	const requests: CapturedRequest[] = [];
	const replies = options.replies ?? "text";
	let requestCount = 0;
	registerCustomApi(api, (_model, context) => {
		requests.push({
			systemPrompt: providerText(context),
			toolNames: (context.tools ?? []).map(tool => tool.name).sort(),
		});
		requestCount++;
		const stream = new AssistantMessageEventStream();
		queueMicrotask(() => {
			if (replies === "tool-then-text" && requestCount === 1) {
				const message = toolCallReply();
				const toolCall = message.content[0]!;
				stream.push({ type: "start", partial: message });
				stream.push({ type: "toolcall_start", contentIndex: 0, partial: message });
				stream.push({
					type: "toolcall_end",
					contentIndex: 0,
					toolCall: toolCall as never,
					partial: message,
				});
				stream.push({ type: "done", reason: "toolUse", message });
				return;
			}
			const message = createAssistantMessage("ok");
			stream.push({ type: "text_delta", contentIndex: 0, delta: "ok", partial: message });
			stream.push({ type: "done", reason: "stop", message });
		});
		return stream;
	});
	const model = {
		...buildModel({
			id: "progressive-probe",
			name: "Progressive Probe",
			api,
			provider: "managed-primary",
			baseUrl: "http://127.0.0.1:8080/v1",
			reasoning: false,
			input: ["text"],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 32_768,
			maxTokens: 4096,
		} as ModelSpec<Api>),
		...(options.thinking === undefined ? {} : { thinking: options.thinking }),
	} as Model<Api>;

	const skill: Skill = {
		name: SKILL_NAME,
		description: `${SKILL_MARKER} description`,
		filePath: `${tempDir.path()}/skills/${SKILL_NAME}.md`,
		baseDir: `${tempDir.path()}/skills`,
		source: "test",
	};
	const authStorage = await AuthStorage.create(tempDir.join("auth.db"));
	authStorage.keys.setRuntime(model.provider, "test-key");
	const modelRegistry = new ModelRegistry(authStorage, tempDir.join("models.yml"));
	const sessionManager = SessionManager.inMemory(tempDir.path());
	options.resume?.(sessionManager);
	const { session } = await createAgentSession({
		cwd: tempDir.path(),
		agentDir: tempDir.path(),
		sessionManager,
		authStorage,
		modelRegistry,
		settings: Settings.isolated({ "compaction.enabled": false, ...options.settings }),
		model,
		hasUI: options.hasUI ?? true,
		deferInteractiveStartupWork: true,
		disableExtensionDiscovery: true,
		skills: [skill],
		contextFiles: [{ path: `${tempDir.path()}/AGENTS.md`, content: `${AGENTS_MARKER}\n` }],
		promptTemplates: [],
		slashCommands: [],
		enableMCP: false,
		enableLsp: false,
		skipPythonPreflight: true,
	});
	return {
		session,
		requests,
		async close() {
			await session.dispose();
			authStorage.close();
		},
	};
}

describe("prompt.progressive", () => {
	const sessions: ProgressiveSession[] = [];

	afterEach(async () => {
		clearCustomApis();
		for (const session of sessions.splice(0)) await session.close();
	});

	it("starts with the core prompt and roster, then injects skills, AGENTS files and the full roster", async () => {
		using tempDir = TempDir.createSync("@pi-progressive-");
		await Bun.write(`${tempDir.path()}/AGENTS.md`, `${AGENTS_MARKER}\n`);
		await Bun.write(`${tempDir.path()}/probe.txt`, "probe\n");
		const harness = await openProgressiveSession(tempDir);
		sessions.push(harness);

		await harness.session.sendUserMessage("first");
		expect(harness.requests).toHaveLength(1);
		const first = harness.requests[0]!;
		expect(first.toolNames).toEqual(["bash", "edit", "read", "write"]);
		expect(first.systemPrompt).not.toContain(AGENTS_MARKER);
		expect(first.systemPrompt).not.toContain(SKILL_NAME);
		// Core policy stays: the harness prompt and tool policy are always present.
		expect(first.systemPrompt).toContain("You are Zeta's trusted coding assistant.");

		await harness.session.sendUserMessage("second");
		expect(harness.requests).toHaveLength(2);
		const second = harness.requests[1]!;
		expect(second.toolNames.length).toBeGreaterThan(first.toolNames.length);
		expect(second.systemPrompt).toContain(AGENTS_MARKER);
		expect(second.systemPrompt).toContain(SKILL_NAME);
	});

	it("escalates mid-turn: the request after the first reply carries the full prompt", async () => {
		using tempDir = TempDir.createSync("@pi-progressive-midturn-");
		await Bun.write(`${tempDir.path()}/AGENTS.md`, `${AGENTS_MARKER}\n`);
		await Bun.write(`${tempDir.path()}/probe.txt`, "probe\n");
		const harness = await openProgressiveSession(tempDir, { replies: "tool-then-text" });
		sessions.push(harness);

		await harness.session.sendUserMessage("read the probe");
		expect(harness.requests).toHaveLength(2);
		expect(harness.requests[0]!.toolNames).toEqual(["bash", "edit", "read", "write"]);
		expect(harness.requests[0]!.systemPrompt).not.toContain(AGENTS_MARKER);
		expect(harness.requests[1]!.toolNames.length).toBeGreaterThan(4);
		expect(harness.requests[1]!.systemPrompt).toContain(AGENTS_MARKER);
		expect(harness.requests[1]!.systemPrompt).toContain(SKILL_NAME);
	});

	it("renders the full prompt from the first request when the setting is off", async () => {
		using tempDir = TempDir.createSync("@pi-progressive-off-");
		const harness = await openProgressiveSession(tempDir, { settings: { "prompt.progressive": false } });
		sessions.push(harness);

		await harness.session.sendUserMessage("first");
		expect(harness.requests[0]!.toolNames.length).toBeGreaterThan(4);
		expect(harness.requests[0]!.systemPrompt).toContain(SKILL_NAME);
	});

	it("leaves SDK sessions (no interactive UI) on the full prompt", async () => {
		using tempDir = TempDir.createSync("@pi-progressive-sdk-");
		const harness = await openProgressiveSession(tempDir, { hasUI: false });
		sessions.push(harness);

		await harness.session.sendUserMessage("first");
		expect(harness.requests[0]!.toolNames.length).toBeGreaterThan(4);
		expect(harness.requests[0]!.systemPrompt).toContain(SKILL_NAME);
	});

	it("never starts a prefix-bound model on the core prompt", async () => {
		using tempDir = TempDir.createSync("@pi-progressive-prefix-");
		const harness = await openProgressiveSession(tempDir, {
			thinking: { prefixBinding: true } as Model["thinking"],
		});
		sessions.push(harness);

		await harness.session.sendUserMessage("first");
		expect(harness.requests[0]!.toolNames.length).toBeGreaterThan(4);
		expect(harness.requests[0]!.systemPrompt).toContain(SKILL_NAME);
	});

	it("never starts a resumed transcript on the core prompt", async () => {
		using tempDir = TempDir.createSync("@pi-progressive-resume-");
		const harness = await openProgressiveSession(tempDir, {
			resume: sessionManager => {
				sessionManager.appendMessage({ role: "user", content: "earlier", timestamp: 1 });
				sessionManager.appendMessage(createAssistantMessage("earlier reply"));
			},
		});
		sessions.push(harness);

		await harness.session.sendUserMessage("next");
		expect(harness.requests[0]!.toolNames.length).toBeGreaterThan(4);
		expect(harness.requests[0]!.systemPrompt).toContain(SKILL_NAME);
	});
});
