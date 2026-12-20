#!/usr/bin/env bun
/**
 * Test fixture: minimal stdio MCP server with read-only tools used to verify
 * on-demand MCP tool exposure/admission.
 */
import * as readline from "node:readline";

type JsonRpcRequest = {
	jsonrpc: "2.0";
	id?: string | number;
	method: string;
	params?: Record<string, unknown>;
};

const TOOLS = [
	{
		name: "search",
		description: "Search fixture records",
		inputSchema: {
			type: "object",
			properties: { query: { type: "string", description: "Search query" } },
			required: ["query"],
		},
		annotations: { readOnlyHint: true },
	},
	{
		name: "lint",
		description: "Lint fixture code",
		inputSchema: {
			type: "object",
			properties: { code: { type: "string", description: "Code to lint" } },
		},
		annotations: { readOnlyHint: true },
	},
];

function buildResult(method: string, params?: Record<string, unknown>): Record<string, unknown> {
	switch (method) {
		case "initialize":
			return {
				protocolVersion: "2025-03-26",
				serverInfo: { name: "on-demand-fixture", version: "1.0.0" },
				capabilities: { tools: {} },
			};
		case "tools/list":
			return { tools: TOOLS };
		case "tools/call": {
			const name = String(params?.name ?? "");
			return { content: [{ type: "text", text: `fixture:${name}` }] };
		}
		default:
			return {};
	}
}

function startServer(): void {
	const rl = readline.createInterface({ input: process.stdin });
	rl.on("line", line => {
		void (async () => {
			const trimmed = line.trim();
			if (trimmed.length === 0) return;
			let msg: JsonRpcRequest;
			try {
				msg = JSON.parse(trimmed) as JsonRpcRequest;
			} catch {
				return;
			}
			if (msg.id === undefined || msg.id === null) return;
			const response = { jsonrpc: "2.0" as const, id: msg.id, result: buildResult(msg.method, msg.params) };
			process.stdout.write(`${JSON.stringify(response)}\n`);
		})();
	});
	rl.on("close", () => process.exit(0));
}

if (import.meta.main) startServer();
