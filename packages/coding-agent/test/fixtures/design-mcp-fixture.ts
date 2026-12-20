#!/usr/bin/env bun
/**
 * Test fixture: minimal OpenDesign-like stdio MCP server. Writes pid markers so
 * tests can verify the cached MCP child is actually closed on design disable.
 */
import * as fs from "node:fs";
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
		description: "Search fixture design records",
		inputSchema: {
			type: "object",
			properties: { query: { type: "string", description: "Search query" } },
			required: ["query"],
		},
		annotations: { readOnlyHint: true },
	},
];

function buildResult(method: string, params?: Record<string, unknown>): Record<string, unknown> {
	switch (method) {
		case "initialize":
			return {
				protocolVersion: "2025-03-26",
				serverInfo: { name: "design-fixture", version: "1.0.0" },
				capabilities: { tools: {} },
			};
		case "tools/list":
			return { tools: TOOLS };
		case "tools/call":
			return { content: [{ type: "text", text: `design-fixture:${String(params?.name ?? "")}` }] };
		default:
			return {};
	}
}

function startServer(): void {
	const startedDir = process.argv[2];
	const exitedDir = process.argv[3];
	let exited = false;
	const markExited = () => {
		if (exited) return;
		exited = true;
		if (!exitedDir) return;
		try {
			fs.writeFileSync(`${exitedDir}/${process.pid}.exited`, `${process.pid}\n`);
		} catch {
			// Best-effort test marker.
		}
	};
	process.on("exit", markExited);
	process.on("SIGTERM", () => {
		markExited();
		process.exit(0);
	});
	process.on("SIGINT", () => {
		markExited();
		process.exit(0);
	});
	if (startedDir) {
		try {
			fs.writeFileSync(`${startedDir}/${process.pid}.started`, `${process.pid}\n`);
		} catch {
			// Best-effort test marker.
		}
	}
	const rl = readline.createInterface({ input: process.stdin });
	rl.on("line", line => {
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
	});
	rl.on("close", () => {
		markExited();
		process.exit(0);
	});
}

if (import.meta.main) startServer();
