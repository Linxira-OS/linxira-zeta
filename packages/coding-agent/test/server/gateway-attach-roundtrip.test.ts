/**
 * Real gateway + AgentSessionWrapper + AttachWire roundtrip.
 *
 * Boots the genuine `startWebGateway` listener and an AttachWire WebSocket
 * client against a scripted loopback OpenAI-compatible provider (no network).
 * Covers session creation, HTTP get_state, SSE subscription + durable-entry
 * replay after reconnect, a real prompt turn with the mock model, and
 * AttachWire state/prompt roundtrips including model/thinking sync.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, setAgentDir } from "@linxiraos/pi-utils";
import { AttachWire } from "../../src/backend/attach-wire";
import { allocateLoopbackPorts } from "../../src/backend/own-host";
import { resetSettingsForTest } from "../../src/config/settings";
import { WebConfig } from "../../src/config/web-config";
import { startWebGateway, type WebGatewayInstance } from "../../src/server/web-gateway";
import { sessions } from "../../src/server/web-gateway/agents";

const ENV_KEYS = [
	"HOME",
	"USERPROFILE",
	"ZETA_CONFIG_DIR",
	"ZETA_CODING_AGENT_DIR",
	"ZETA_TRASH_DIR",
	"ZETA_BUILTIN_PLUGINS_DIR",
] as const;

const previousEnv = new Map<string, string | undefined>();
let tempRoot = "";
let agentDir = "";
let cwd = "";
let providerPort = 0;
let stopProvider: (() => void) | undefined;
let gateway: WebGatewayInstance | null = null;
let sessionId = "";
const promptsReceived: string[] = [];

function completionChunks(text: string): object[] {
	const base = { id: "chatcmpl-roundtrip", object: "chat.completion.chunk", created: 0, model: "mock-model" };
	return [
		{ ...base, choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] },
		{ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
		{
			...base,
			choices: [],
			usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
		},
	];
}

beforeAll(async () => {
	for (const key of ENV_KEYS) previousEnv.set(key, process.env[key]);
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-gateway-attach-roundtrip-"));
	const home = path.join(tempRoot, "home");
	agentDir = path.join(tempRoot, "agent");
	cwd = path.join(tempRoot, "repo");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(agentDir, { recursive: true });
	fs.mkdirSync(cwd, { recursive: true });
	process.env.HOME = home;
	process.env.USERPROFILE = home;
	delete process.env.ZETA_CONFIG_DIR;
	process.env.ZETA_CODING_AGENT_DIR = agentDir;
	process.env.ZETA_TRASH_DIR = path.join(tempRoot, "trash");
	process.env.ZETA_BUILTIN_PLUGINS_DIR = path.join(tempRoot, "no-builtin-plugins");
	setAgentDir(agentDir);
	__resetDirsFromEnvForTests();
	resetSettingsForTest();
	WebConfig.resetShared();

	const providerServer = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(req) {
			const url = new URL(req.url);
			if (url.pathname.endsWith("/models")) {
				return Response.json({
					object: "list",
					data: [
						{ id: "mock-model", object: "model", owned_by: "fake" },
						{ id: "mock-model-2", object: "model", owned_by: "fake" },
					],
				});
			}
			if (!url.pathname.endsWith("/chat/completions")) return new Response("not found", { status: 404 });
			const body = (await req.json()) as {
				stream?: boolean;
				messages?: Array<{ role?: string; content?: unknown }>;
			};
			const last = body.messages?.at(-1);
			promptsReceived.push(typeof last?.content === "string" ? last.content : JSON.stringify(last?.content ?? ""));
			const reply = "roundtrip reply";
			if (!body.stream) {
				return Response.json({
					id: "chatcmpl-roundtrip",
					object: "chat.completion",
					created: 0,
					model: "mock-model",
					choices: [{ index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" }],
					usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
				});
			}
			const events = completionChunks(reply).map(chunk => `data: ${JSON.stringify(chunk)}\n\n`);
			return new Response(`${events.join("")}data: [DONE]\n\n`, {
				headers: { "content-type": "text/event-stream" },
			});
		},
	});
	providerPort = providerServer.port ?? 0;
	if (!providerPort) throw new Error("provider server did not bind");
	stopProvider = () => {
		providerServer.stop(true);
	};

	await Bun.write(
		path.join(agentDir, "models.yml"),
		[
			"providers:",
			"  fake:",
			`    baseUrl: http://127.0.0.1:${providerPort}/v1`,
			"    auth: none",
			"    api: openai-completions",
			"    models:",
			"      - id: mock-model",
			"        name: Mock Model",
			"        reasoning: false",
			"      - id: mock-model-2",
			"        name: Mock Model 2",
			"        reasoning: true",
			"",
		].join("\n"),
	);
	await Bun.write(
		path.join(agentDir, "config.yml"),
		["models:", "  offline: true", "compaction:", "  enabled: false", ""].join("\n"),
	);

	const ports = await allocateLoopbackPorts();
	gateway = await startWebGateway(ports.gatewayPort);
});

afterAll(async () => {
	await gateway?.shutdown().catch(() => {});
	gateway = null;
	stopProvider?.();
	stopProvider = undefined;
	for (const [key, wrapper] of Array.from(sessions.entries())) {
		sessions.delete(key);
		await wrapper?.destroy().catch(() => undefined);
	}
	resetSettingsForTest();
	WebConfig.resetShared();
	for (const key of ENV_KEYS) {
		const value = previousEnv.get(key);
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	__resetDirsFromEnvForTests();
	try {
		fs.rmSync(tempRoot, { recursive: true, force: true });
	} catch {
		// Background handles can outlive shutdown briefly on Windows.
	}
});

interface HttpAgentState {
	sessionId?: string;
	model?: { provider?: string; modelId?: string } | null;
	thinkingLevel?: string;
	isStreaming?: boolean;
	planModeEnabled?: boolean;
	modes?: Record<string, unknown>;
	stateVersion?: number;
}

async function gatewayJson(url: string, init?: RequestInit): Promise<{ status: number; body: unknown }> {
	const response = await fetch(url, init);
	const text = await response.text();
	return { status: response.status, body: text.length > 0 ? JSON.parse(text) : null };
}

async function createSession(): Promise<string> {
	if (!gateway) throw new Error("gateway not started");
	const created = await gatewayJson(`${gateway.url}/api/agent/new`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			type: "ensure_session",
			cwd,
			provider: "fake",
			modelId: "mock-model",
		}),
	});
	const payload = created.body as { success?: boolean; sessionId?: string } | null;
	if (created.status !== 200 || payload?.success !== true || typeof payload.sessionId !== "string") {
		throw new Error(`agent/new failed: ${created.status} ${JSON.stringify(created.body)}`);
	}
	return payload.sessionId;
}

function parseSseFrames(chunk: string): Array<Record<string, unknown>> {
	return chunk
		.split("\n\n")
		.map(block =>
			block
				.split("\n")
				.filter(line => line.startsWith("data: "))
				.map(line => line.slice(6))
				.join(""),
		)
		.filter(text => text.length > 0)
		.map(text => JSON.parse(text) as Record<string, unknown>);
}

interface SseByteReader {
	read(): Promise<{ done: boolean; value?: Uint8Array }>;
}

async function readSseUntil(
	reader: SseByteReader,
	predicate: (frames: Array<Record<string, unknown>>) => boolean,
): Promise<Array<Record<string, unknown>>> {
	const decoder = new TextDecoder();
	const frames: Array<Record<string, unknown>> = [];
	let pending = "";
	while (!predicate(frames)) {
		const read = await reader.read();
		if (read.done) break;
		if (read.value) pending += decoder.decode(read.value, { stream: true });
		const complete = pending.split("\n\n");
		pending = complete.pop() ?? "";
		for (const block of complete) frames.push(...parseSseFrames(block));
	}
	return frames;
}

function assistantMessageText(frame: Record<string, unknown>): string | undefined {
	if (frame.type !== "message_end" || !("message" in frame)) return undefined;
	const message = frame.message;
	if (!message || typeof message !== "object" || !("role" in message) || message.role !== "assistant") {
		return undefined;
	}
	if (!("content" in message) || !Array.isArray(message.content)) return undefined;
	const text: string[] = [];
	for (const part of message.content) {
		if (
			part &&
			typeof part === "object" &&
			"type" in part &&
			part.type === "text" &&
			"text" in part &&
			typeof part.text === "string"
		) {
			text.push(part.text);
		}
	}
	return text.join("");
}

describe("real gateway + AttachWire roundtrip", () => {
	test("session state, SSE replay, mock-model prompt, and AttachWire sync", async () => {
		if (!gateway) throw new Error("gateway not started");
		sessionId = await createSession();

		// HTTP state hydration after creation.
		const initial = await gatewayJson(`${gateway.url}/api/agent/${sessionId}`);
		expect(initial.status).toBe(200);
		const initialEnvelope = initial.body as { running?: boolean; state?: HttpAgentState } | null;
		expect(initialEnvelope?.running).toBe(true);
		const initialState = initialEnvelope?.state as HttpAgentState;
		expect(initialState.sessionId).toBe(sessionId);
		expect(initialState.model).toEqual({ provider: "fake", modelId: "mock-model" });
		expect(initialState.isStreaming).toBe(false);

		// Live SSE subscription receives the connected frame.
		const abort = new AbortController();
		const sseResponse = await fetch(`${gateway.url}/api/agent/${sessionId}/events`, { signal: abort.signal });
		expect(sseResponse.status).toBe(200);
		expect(sseResponse.headers.get("content-type") ?? "").toContain("text/event-stream");
		const sseReader = sseResponse.body!.getReader();
		const connected = await readSseUntil(sseReader, frames => frames.some(frame => frame.type === "connected"));
		expect(connected).toContainEqual({ type: "connected", sessionId });

		// A prompt executes a full turn against the local mock provider.
		const prompt = await gatewayJson(`${gateway.url}/api/agent/${sessionId}`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ type: "prompt", message: "hello over http" }),
		});
		expect(prompt.status).toBe(200);
		expect((prompt.body as { success?: boolean } | null)?.success).toBe(true);

		const liveFrames = await readSseUntil(sseReader, frames => frames.some(frame => frame.type === "agent_end"));
		expect(liveFrames.some(frame => assistantMessageText(frame) === "roundtrip reply")).toBe(true);
		expect(promptsReceived.some(text => text.includes("hello over http"))).toBe(true);

		// Buffer a durable-entry cursor from the live SSE stream for reconnect replay.
		const entryFrames = liveFrames.filter(
			frame => frame.type === "session_entry" && typeof frame.seq === "number",
		) as Array<{ seq: number; entry?: { type?: string } }>;
		expect(entryFrames.length).toBeGreaterThan(0);
		const replayCursor = entryFrames[0]!.seq;
		const expectedReplay = entryFrames.filter(frame => frame.seq > replayCursor);
		abort.abort();
		await sseReader.cancel().catch(() => undefined);

		// Reconnect with `?since=` replays durable entries instead of resyncing.
		const replayAbort = new AbortController();
		const replayResponse = await fetch(`${gateway.url}/api/agent/${sessionId}/events?since=${replayCursor}`, {
			signal: replayAbort.signal,
		});
		expect(replayResponse.status).toBe(200);
		const replayReader = replayResponse.body!.getReader();
		const replayed = await readSseUntil(
			replayReader,
			frames => frames.filter(frame => frame.type === "session_entry").length >= expectedReplay.length,
		);
		expect(replayed.some(frame => frame.type === "resync")).toBe(false);
		expect(replayed).toContainEqual(expect.objectContaining({ type: "session_entry", seq: expectedReplay[0]!.seq }));
		replayAbort.abort();
		await replayReader.cancel().catch(() => undefined);

		// AttachWire connects to the real WebSocket plane and reads the same state.
		const wire = await AttachWire.connect({
			baseUrl: gateway.url,
			sessionId,
			onDialog: () => {},
			onDialogResolved: () => {},
		});
		try {
			const wireState = (await wire.getState()) as {
				sessionId?: string;
				model?: { provider?: string; id?: string } | null;
				thinkingLevel?: string;
				messageCount?: number;
			};
			expect(wireState.sessionId).toBe(sessionId);
			expect(wireState.model).toMatchObject({ provider: "fake", id: "mock-model" });
			expect(wireState.messageCount).toBeGreaterThanOrEqual(2);

			// Prompt over the attach control plane and observe completion over SSE.
			const attachAbort = new AbortController();
			const attachEvents = await fetch(`${gateway.url}/api/agent/${sessionId}/events`, {
				signal: attachAbort.signal,
			});
			const attachReader = attachEvents.body!.getReader();
			const attachConnected = await readSseUntil(attachReader, frames =>
				frames.some(frame => frame.type === "connected"),
			);
			expect(attachConnected).toContainEqual({ type: "connected", sessionId });
			await wire.sendPrompt("hello from attach");
			const attachFrames = await readSseUntil(attachReader, frames =>
				frames.some(frame => frame.type === "agent_end"),
			);
			expect(attachFrames.some(frame => assistantMessageText(frame) === "roundtrip reply")).toBe(true);
			expect(promptsReceived.some(text => text.includes("hello from attach"))).toBe(true);
			attachAbort.abort();
			await attachReader.cancel().catch(() => undefined);

			// Model + thinking changes made through AttachWire are visible to HTTP get_state.
			await wire.setModel("fake", "mock-model-2");
			await wire.setThinking("low");
			const wireSynced = (await wire.getState()) as {
				model?: { provider?: string; id?: string } | null;
				thinkingLevel?: string;
				configuredThinkingLevel?: string;
			};
			expect(wireSynced.model).toMatchObject({ provider: "fake", id: "mock-model-2" });
			expect(wireSynced.thinkingLevel).toBe("low");

			const httpSynced = await gatewayJson(`${gateway.url}/api/agent/${sessionId}`);
			expect(httpSynced.status).toBe(200);
			const syncedEnvelope = httpSynced.body as { running?: boolean; state?: HttpAgentState } | null;
			expect(syncedEnvelope?.running).toBe(true);
			const syncedState = syncedEnvelope?.state as HttpAgentState;
			expect(syncedState.model).toEqual({ provider: "fake", modelId: "mock-model-2" });
			expect(syncedState.thinkingLevel).toBe("low");
			expect(syncedState.planModeEnabled).toBe(false);
			expect(syncedState.modes).toBeTypeOf("object");
		} finally {
			wire.close();
		}
	}, 30_000);
});
