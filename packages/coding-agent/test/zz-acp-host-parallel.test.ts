import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { BackendClient } from "../src/backend/client";
import { HostAcpBridge } from "../src/modes/acp/host-bridge";

let server: ReturnType<typeof Bun.serve>;
let baseUrl = "";
let created = 0;

function sse(event: unknown): string {
	return `data: ${JSON.stringify(event)}\n\n`;
}

beforeAll(() => {
	server = Bun.serve({
		port: 0,
		async fetch(request) {
			const url = new URL(request.url);
			if (url.pathname === "/api/agent/new") {
				created += 1;
				return Response.json({ sessionId: "host-1" });
			}
			if (url.pathname === "/api/sessions/host-1") {
				return Response.json({ info: { id: "host-1", cwd: "/work" } });
			}
			if (url.pathname === "/api/sessions") {
				return Response.json({ sessions: [{ id: "host-1", cwd: "/work" }] });
			}
			if (url.pathname === "/api/agent/host-1" && request.method === "POST") {
				return Response.json({ success: true, data: {} });
			}
			if (url.pathname === "/api/agent/host-1/events") {
				const stream = new ReadableStream({
					start(controller) {
						controller.enqueue(
							sse({
								type: "message_update",
								message: { role: "assistant", content: [] },
								assistantMessageEvent: { type: "text_delta", delta: "hello" },
							}),
						);
						controller.enqueue(sse({ type: "agent_end", messages: [] }));
						controller.close();
					},
				});
				return new Response(stream, { headers: { "content-type": "text/event-stream" } });
			}
			return new Response("not found", { status: 404 });
		},
	});
	baseUrl = `http://127.0.0.1:${server.port}`;
});

afterAll(() => server.stop(true));

describe("parallel ACP clients on one host session", () => {
	test("both attach to the same id and stream the turn", async () => {
		const firstChunks: string[] = [];
		const secondChunks: string[] = [];
		const first = HostAcpBridge.fromClient(
			new BackendClient(baseUrl),
			{
				sessionUpdate: update => {
					const content = (update.update as { content?: { text?: string } }).content;
					if (content?.text) firstChunks.push(content.text);
				},
			},
			"/work",
		);
		const second = HostAcpBridge.fromClient(
			new BackendClient(baseUrl),
			{
				sessionUpdate: update => {
					const content = (update.update as { content?: { text?: string } }).content;
					if (content?.text) secondChunks.push(content.text);
				},
			},
			"/work",
		);
		expect(await first.resumeSession("host-1")).toBe("host-1");
		expect(await second.resumeSession("host-1")).toBe("host-1");
		await Promise.all([first.prompt("host-1", "one"), second.prompt("host-1", "two")]);
		expect(firstChunks).toEqual(["hello"]);
		expect(secondChunks).toEqual(["hello"]);
		expect(created).toBe(0);
	});
});
