/**
 * `ask_session` tool contract:
 * - discovery of a live serve and delivery through /api/sessions/ask;
 * - explicit Deny / Allow once / Always allow per message, including a
 *   remembered per-repository grant and a headless refusal;
 * - a missing serve is a clear failure, never a queued/partial claim.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import type { AgentToolContext, AgentToolResult } from "@linxiraos/pi-agent-core";
import { __resetDirsFromEnvForTests, setAgentDir, TempDir } from "@linxiraos/pi-utils";
import { Settings } from "@linxiraos/zeta/config/settings";
import { askSessionViaServe } from "../src/server/web-gateway/session-ask-client";
import { clearServeRegistration, writeServeRegistration } from "../src/server/serve-registry";
import { AskSessionTool, type AskSessionToolDetails } from "../src/tools/ask-session";
import type { ToolSession } from "../src/tools/registry";
import { ToolError } from "../src/tools/tool-errors";

let tempDir: TempDir;
let previousAgentDir: string | undefined;
let previousRegistry: string | undefined;
let previousInstanceDir: string | undefined;
let workspace: string;
let server: Bun.Server<undefined> | undefined;
let asks: Record<string, unknown>[] = [];
let serverAnswer = "The answer from the other session.";
let serverStatus = 200;
let serverFailure: Record<string, unknown> | undefined;

function startServe(): Bun.Server<undefined> {
	return Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(req) {
			const url = new URL(req.url);
			if (url.pathname === "/api/server/identity") {
				return Response.json({
					app: "zeta",
					version: "test",
					pid: process.pid,
					startedAt: new Date().toISOString(),
				});
			}
			if (url.pathname === "/api/sessions/ask" && req.method === "POST") {
				asks.push((await req.json()) as Record<string, unknown>);
				if (serverFailure) return Response.json(serverFailure, { status: serverStatus });
				return Response.json({
					success: true,
					sessionId: "target-1",
					sessionFile: "/tmp/target-1.jsonl",
					cwd: workspace,
					title: "Target session",
					activated: true,
					answer: serverAnswer,
				});
			}
			return new Response("not found", { status: 404 });
		},
	});
}

function registration(): void {
	writeServeRegistration({
		pid: process.pid,
		webUrl: server!.url.origin,
		statsUrl: "",
		gatewayUrl: null,
		version: "test",
		startedAt: new Date().toISOString(),
		cwd: workspace,
	});
}

function toolSession(): ToolSession {
	return {
		cwd: workspace,
		hasUI: true,
		settings: Settings.isolated(),
		getSessionFile: () => null,
		getSessionSpawns: () => "*",
		getSessionId: () => "asker-1",
		getAgentId: () => "Main",
	};
}

interface PromptCall {
	title: string;
	options: readonly string[];
}

function uiContext(choice: string | undefined, calls: PromptCall[]): AgentToolContext {
	return {
		hasUI: true,
		ui: {
			async select(title: string, options: readonly string[]) {
				calls.push({ title, options });
				return choice;
			},
		},
	} as unknown as AgentToolContext;
}

async function run(
	tool: AskSessionTool,
	params: { cwd?: string; sessionId?: string; message: string },
	context: AgentToolContext,
): Promise<AgentToolResult<AskSessionToolDetails>> {
	return tool.execute("call-1", params, undefined, undefined, context);
}

beforeEach(() => {
	tempDir = TempDir.createSync("@pi-ask-session-");
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	previousRegistry = process.env.ZETA_SERVE_REGISTRY;
	previousInstanceDir = process.env.ZETA_SERVE_INSTANCE_DIR;
	setAgentDir(tempDir.join("agent"));
	process.env.ZETA_SERVE_REGISTRY = tempDir.join("serve.json");
	process.env.ZETA_SERVE_INSTANCE_DIR = tempDir.join("serve");
	workspace = tempDir.join("repo");
	fs.mkdirSync(workspace, { recursive: true });
	asks = [];
	serverAnswer = "The answer from the other session.";
	serverStatus = 200;
	serverFailure = undefined;
	server = startServe();
	registration();
});

afterEach(() => {
	if (server) server.stop(true);
	server = undefined;
	clearServeRegistration(process.pid);
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	if (previousRegistry === undefined) delete process.env.ZETA_SERVE_REGISTRY;
	else process.env.ZETA_SERVE_REGISTRY = previousRegistry;
	if (previousInstanceDir === undefined) delete process.env.ZETA_SERVE_INSTANCE_DIR;
	else process.env.ZETA_SERVE_INSTANCE_DIR = previousInstanceDir;
	__resetDirsFromEnvForTests();
	tempDir.removeSync();
});

describe("ask_session permission", () => {
	it("asks through the discovered serve after Allow once and shows origin plus shared content", async () => {
		const prompts: PromptCall[] = [];
		const result = await run(
			new AskSessionTool(toolSession()),
			{ cwd: workspace, message: "What changed in auth?" },
			uiContext("Allow once", prompts),
		);
		expect(prompts).toHaveLength(1);
		expect(prompts[0]!.options).toEqual(["Allow once", "Always allow", "Deny"]);
		expect(prompts[0]!.title).toContain("From: Main (session asker-1)");
		expect(prompts[0]!.title).toContain(`at ${workspace}`);
		expect(prompts[0]!.title).toContain("Shared message");
		expect(prompts[0]!.title).toContain("What changed in auth?");
		expect(result.content[0]).toMatchObject({
			type: "text",
			text: expect.stringContaining("The answer from the other session."),
		});
		expect(result.details).toMatchObject({
			sessionId: "target-1",
			cwd: workspace,
			activated: true,
			answer: "The answer from the other session.",
			requester: { sessionId: "asker-1", cwd: workspace, agentId: "Main" },
		});
		expect(asks).toHaveLength(1);
		expect(asks[0]).toMatchObject({
			cwd: workspace,
			message: "What changed in auth?",
			requester: { sessionId: "asker-1", cwd: workspace, agentId: "Main" },
		});
	});

	it("denies without sending or queueing anything", async () => {
		const prompts: PromptCall[] = [];
		await expect(
			run(new AskSessionTool(toolSession()), { cwd: workspace, message: "hello" }, uiContext("Deny", prompts)),
		).rejects.toMatchObject({
			message: expect.stringContaining("denied by user; no message was sent"),
		});
		expect(prompts).toHaveLength(1);
		expect(asks).toHaveLength(0);
	});

	it("remembers Always allow per target repository and skips later prompts", async () => {
		const prompts: PromptCall[] = [];
		const tool = new AskSessionTool(toolSession());
		await run(tool, { cwd: workspace, message: "first" }, uiContext("Always allow", prompts));
		await run(tool, { cwd: workspace, message: "second" }, uiContext("Deny", prompts));
		expect(prompts).toHaveLength(1);
		expect(asks.map(ask => ask.message)).toEqual(["first", "second"]);
	});

	it("refuses a headless session before any request", async () => {
		const context = { hasUI: false } as unknown as AgentToolContext;
		await expect(
			run(new AskSessionTool(toolSession()), { cwd: workspace, message: "hello" }, context),
		).rejects.toBeInstanceOf(ToolError);
		expect(asks).toHaveLength(0);
	});

	it("refuses to ask the calling session before prompting", async () => {
		const prompts: PromptCall[] = [];
		await expect(
			run(
				new AskSessionTool(toolSession()),
				{ sessionId: "asker-1", message: "hello" },
				uiContext("Allow once", prompts),
			),
		).rejects.toMatchObject({ message: expect.stringContaining("cannot ask the calling session") });
		expect(prompts).toHaveLength(0);
		expect(asks).toHaveLength(0);
	});
});

describe("ask_session delivery", () => {
	it("fails clearly when no serve is running", async () => {
		clearServeRegistration(process.pid);
		server!.stop(true);
		server = undefined;
		const prompts: PromptCall[] = [];
		await expect(
			run(new AskSessionTool(toolSession()), { cwd: workspace, message: "hello" }, uiContext("Allow once", prompts)),
		).rejects.toMatchObject({
			message: expect.stringContaining("No running zetacode serve was found"),
		});
		expect(asks).toHaveLength(0);
	});

	it("reports the serve's typed failure without a partial answer", async () => {
		serverStatus = 409;
		serverFailure = { error: "Session is owned by another process", code: "session-owned-elsewhere" };
		const prompts: PromptCall[] = [];
		await expect(
			run(new AskSessionTool(toolSession()), { cwd: workspace, message: "hello" }, uiContext("Allow once", prompts)),
		).rejects.toMatchObject({ message: "Session is owned by another process" });
		expect(asks).toHaveLength(1);
	});

	it("routes a serve-owned live target past another serve's ownership refusal", async () => {
		const calls: string[] = [];
		const result = await askSessionViaServe(
			{ cwd: workspace, message: "hello" },
			{
				registrations: () => [
					{
						pid: 4100,
						webUrl: "http://127.0.0.1:4100",
						statsUrl: "",
						gatewayUrl: null,
						version: "test",
						startedAt: new Date().toISOString(),
						cwd: workspace,
					},
					{
						pid: 4200,
						webUrl: "http://127.0.0.1:4200",
						statsUrl: "",
						gatewayUrl: null,
						version: "test",
						startedAt: new Date().toISOString(),
						cwd: tempDir.path(),
					},
				],
				probe: async url => ({ pid: url.includes(":4100") ? 4100 : 4200 }),
				fetchImpl: (async input => {
					const url = String(input);
					calls.push(url);
					if (url.includes(":4100")) {
						return Response.json(
							{ error: "Session is owned by another process", code: "session-owned-elsewhere" },
							{ status: 409 },
						);
					}
					return Response.json({
						success: true,
						sessionId: "target-2",
						sessionFile: "/tmp/target-2.jsonl",
						cwd: workspace,
						activated: false,
						answer: "answer from the owning serve",
					});
				}) as typeof fetch,
			},
		);
		expect(calls).toHaveLength(2);
		expect(calls[0]).toContain(":4100");
		expect(calls[1]).toContain(":4200");
		expect(result).toMatchObject({ sessionId: "target-2", activated: false, answer: "answer from the owning serve" });
	});

	it("keeps the client free of a queue claim when discovery finds nothing", async () => {
		const previous = process.env.ZETA_SERVE_REGISTRY;
		process.env.ZETA_SERVE_REGISTRY = tempDir.join("empty", "serve.json");
		process.env.ZETA_SERVE_INSTANCE_DIR = tempDir.join("empty", "serve");
		try {
			await expect(askSessionViaServe({ cwd: workspace, message: "hello" })).rejects.toMatchObject({
				code: "no-serve",
			});
		} finally {
			process.env.ZETA_SERVE_REGISTRY = previous;
			process.env.ZETA_SERVE_INSTANCE_DIR = tempDir.join("serve");
		}
	});
});
