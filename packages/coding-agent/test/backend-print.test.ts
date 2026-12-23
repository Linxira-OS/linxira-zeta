/**
 * `--backend` print/json transport: prompts go over the gateway RPC and a
 * missing explicit backend fails closed with a visible non-zero error.
 */
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { VERSION } from "@linxiraos/pi-utils";
import { BackendAttachError, backendAttachIntent, resolveStartupTransport } from "../src/backend/attach-intent";
import { runBackendPrintMode } from "../src/backend/print";
import { parseArgs } from "../src/cli/args";
import type { ServeIdentity } from "../src/server/web-gateway/identity";

const tempRoots: string[] = [];

afterEach(() => {
	for (const dir of tempRoots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempRoots.push(dir);
	return dir;
}

function identity(baseUrl: string): ServeIdentity {
	return {
		app: "zeta",
		version: VERSION,
		pid: process.pid,
		startedAt: new Date().toISOString(),
		webUrl: baseUrl,
		statsUrl: baseUrl,
		gatewayUrl: baseUrl,
	};
}

function writeRegistry(file: string, baseUrl: string): void {
	fs.writeFileSync(
		file,
		JSON.stringify({
			pid: process.pid,
			webUrl: baseUrl,
			statsUrl: baseUrl,
			gatewayUrl: baseUrl,
			version: VERSION,
			startedAt: new Date().toISOString(),
			cwd: process.cwd(),
		}),
	);
}

function explicitPrintIntent() {
	const args = parseArgs(["-p", "--backend", "hello"]);
	return backendAttachIntent(args, ["-p", "--backend", "hello"], {
		interactive: false,
		print: true,
		backendEnabled: false,
	})!;
}

describe("backend print transport", () => {
	it("routes a prompt through the fake serve registry over gateway HTTP/SSE", async () => {
		const dir = tempDir("zeta-backend-print-");
		const registryFile = path.join(dir, "serve.json");
		const baseUrl = "http://127.0.0.1:45991";
		writeRegistry(registryFile, baseUrl);

		const encoder = new TextEncoder();
		let sse: ReadableStreamDefaultController<Uint8Array> | undefined;
		const requests: Array<{ url: string; method: string; body?: string }> = [];
		const fetchImpl = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const method = init?.method ?? "GET";
			const body = init?.body === undefined ? undefined : String(init.body);
			requests.push({ url, method, ...(body === undefined ? {} : { body }) });
			if (url.endsWith("/api/server/identity")) return Response.json(identity(baseUrl));
			if (url.endsWith("/api/agent/new")) return Response.json({ success: true, sessionId: "sess-print" });
			if (url.endsWith("/api/agent/sess-print/events")) {
				const stream = new ReadableStream<Uint8Array>({
					start(controller) {
						sse = controller;
						controller.enqueue(
							encoder.encode(`data: ${JSON.stringify({ type: "connected", sessionId: "sess-print" })}\n\n`),
						);
					},
				});
				return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
			}
			if (url.endsWith("/api/agent/sess-print") && method === "POST") {
				const messageEnd = {
					type: "message_end",
					message: { role: "assistant", content: [{ type: "text", text: "pong" }] },
				};
				sse?.enqueue(encoder.encode(`data: ${JSON.stringify(messageEnd)}\n\n`));
				sse?.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "agent_end" })}\n\n`));
				return Response.json({ success: true, data: null });
			}
			return new Response("not found", { status: 404 });
		}) as unknown as typeof fetch;

		let stdout = "";
		let stderr = "";
		const outSpy = spyOn(process.stdout, "write").mockImplementation(chunk => {
			stdout += String(chunk);
			return true;
		});
		const errSpy = spyOn(process.stderr, "write").mockImplementation(chunk => {
			stderr += String(chunk);
			return true;
		});
		let notice = "";
		try {
			const exitCode = await runBackendPrintMode({
				intent: explicitPrintIntent(),
				cwd: dir,
				messages: ["hello"],
				mode: "text",
				onNotice: line => {
					notice += `${line}\n`;
				},
				env: {},
				fetchImpl,
				timeoutMs: 100,
				registryFile,
			});
			expect(exitCode).toBe(0);
			expect(stdout).toContain("pong");
			expect(stderr).toBe("");
			expect(notice).toContain("Attached to backend session sess-print");
			const prompt = requests.find(request => request.url.endsWith("/api/agent/sess-print"));
			expect(prompt?.method).toBe("POST");
			expect(JSON.parse(prompt?.body ?? "{}")).toMatchObject({ type: "prompt", message: "hello" });
		} finally {
			outSpy.mockRestore();
			errSpy.mockRestore();
		}
	});

	it("fails closed non-zero with a visible error when an explicit backend is missing", async () => {
		const dir = tempDir("zeta-backend-print-missing-");
		const registryFile = path.join(dir, "missing.json");
		const requests: string[] = [];
		const fetchImpl = (async (input: string | URL | Request): Promise<Response> => {
			requests.push(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
			return new Response("not found", { status: 404 });
		}) as unknown as typeof fetch;

		let stderr = "";
		const errSpy = spyOn(process.stderr, "write").mockImplementation(chunk => {
			stderr += String(chunk);
			return true;
		});
		try {
			const exitCode = await runBackendPrintMode({
				intent: explicitPrintIntent(),
				cwd: dir,
				messages: ["hello"],
				mode: "json",
				env: { ZETA_WEB_GATEWAY_PORT: "45992" },
				fetchImpl,
				timeoutMs: 25,
				registryFile,
			});
			expect(exitCode).toBe(1);
			expect(stderr).toContain("--backend");
			expect(stderr).toContain("no running `zetacode serve` backend");
			expect(requests.some(url => url.includes("/api/agent"))).toBe(false);
		} finally {
			errSpy.mockRestore();
		}
	});

	it("selects print transport for explicit flags, implicit reachable backends, and falls back locally otherwise", async () => {
		const intent = explicitPrintIntent();
		expect(intent).toMatchObject({ explicit: true, newSession: true });

		const implicit = backendAttachIntent(parseArgs(["-p", "hello"]), [], {
			interactive: false,
			print: true,
			backendEnabled: true,
		});
		expect(implicit).toMatchObject({ explicit: false, newSession: false });

		const local = await resolveStartupTransport(parseArgs(["-p", "hello"]), [], {
			interactive: false,
			print: true,
			backendEnabled: true,
			discoverAll: async () => [],
		});
		expect(local).toEqual({ kind: "in-process" });

		await expect(
			resolveStartupTransport(parseArgs(["-p", "--backend", "hello"]), [], {
				interactive: false,
				print: true,
				backendEnabled: false,
				discoverAll: async () => [],
			}),
		).rejects.toBeInstanceOf(BackendAttachError);
	});

	it("rejects standalone combined with explicit backend flags instead of silently going local", () => {
		expect(() =>
			backendAttachIntent({ standalone: true, attach: true } as never, [], {
				interactive: false,
				print: true,
				backendEnabled: true,
			}),
		).toThrow(/zetacode/);
		expect(() => parseArgs(["--standalone", "--attach"])).toThrow(/zetacode/);
		expect(() => parseArgs(["--mode", "rpc", "--backend"])).toThrow(/RPC mode/);
	});
});
