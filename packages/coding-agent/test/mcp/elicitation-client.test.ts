import { describe, expect, it, vi } from "bun:test";
import { callTool } from "../../src/mcp/client";
import type { MCPInputRequestOptions, MCPServerConnection, MCPTransport } from "../../src/mcp/types";

type Call = { method: string; params: Record<string, unknown>; options: MCPInputRequestOptions | undefined };

/** A connection whose transport replays `answers`, recording every request. */
function connection(answers: unknown[], calls: Call[]): MCPServerConnection {
	const transport: MCPTransport = {
		connected: true,
		async request<T>(method: string, params?: Record<string, unknown>, options?: MCPInputRequestOptions) {
			calls.push({ method, params: params ?? {}, options });
			return answers.shift() as T;
		},
		async notify() {},
		async close() {},
	};
	return {
		name: "fixture",
		config: { type: "http", url: "https://mcp.example.test/mcp" },
		transport,
		serverInfo: { name: "fixture", version: "1" },
		capabilities: { tools: {} },
		roots: () => [{ uri: "file:///work/project", name: "project" }],
	} as MCPServerConnection;
}

const ASK = {
	resultType: "input_required",
	requestState: "opaque",
	inputRequests: {
		q: {
			method: "elicitation/create",
			params: {
				message: "Deploy?",
				requestedSchema: { type: "object", properties: { approve: { type: "boolean" } } },
			},
		},
	},
};

describe("MCP form elicitation through callTool", () => {
	it("declares roots always, and form elicitation only when the caller can ask", async () => {
		const plainCalls: Call[] = [];
		await callTool(connection([{ content: [] }], plainCalls), "deploy");
		expect(plainCalls[0]!.options?.capabilities).toEqual({ roots: {} });

		const askCalls: Call[] = [];
		const elicit = vi.fn(async () => ({ action: "accept" as const, content: { approve: true } }));
		const calling = callTool(connection([ASK, { content: [] }], askCalls), "deploy", {}, { elicit });
		expect(await calling).toEqual({ content: [] });

		expect(askCalls[0]!.options?.capabilities).toEqual({ roots: {}, elicitation: { form: {} } });
		expect(elicit).toHaveBeenCalledWith(
			"fixture",
			{
				message: "Deploy?",
				requestedSchema: { type: "object", properties: { approve: { type: "boolean" } } },
			},
			undefined,
		);
		expect(askCalls[1]!.params).toMatchObject({
			inputResponses: { q: { action: "accept", content: { approve: true } } },
			requestState: "opaque",
		});
	});

	it("rejects malformed asks with the server and reason, without asking the user", async () => {
		for (const [params, reason] of [
			[{ mode: "url", url: "https://example.test/auth", message: "Sign in" }, "url"],
			[
				{
					message: "Deploy?",
					requestedSchema: { type: "object", properties: { approve: { type: "boolean" } }, required: ["missing"] },
				},
				"missing",
			],
			[
				{
					message: "Deploy?",
					requestedSchema: {
						type: "object",
						properties: { env: { type: "string", oneOf: [{ const: "prod" }, { const: "prod" }] } },
					},
				},
				"repeats",
			],
		] as const) {
			const calls: Call[] = [];
			const elicit = vi.fn(async () => ({ action: "cancel" as const }));
			const calling = callTool(
				connection(
					[{ resultType: "input_required", inputRequests: { q: { method: "elicitation/create", params } } }],
					calls,
				),
				"deploy",
				{},
				{ elicit },
			);
			const error = await calling.catch((error: Error) => error);
			expect(error).toBeInstanceOf(Error);
			expect(String(error)).toContain('MCP server "fixture" sent a malformed elicitation on tools/call:');
			expect(String(error)).toContain(reason);
			expect(elicit).not.toHaveBeenCalled();
			expect(calls).toHaveLength(1);
		}
	});
});
