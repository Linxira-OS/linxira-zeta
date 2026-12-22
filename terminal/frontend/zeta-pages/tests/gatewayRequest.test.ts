/**
 * Gateway REST transport: one configured Serve base + step-up fetch shared by
 * pages; relative paths resolve against the configured origin.
 */
import { describe, expect, test } from "vitest";
import {
	configureGatewayTransport,
	defaultGatewayFetch,
	gatewayJson,
	resolveGatewayUrl,
} from "../gatewayRequest";

describe("gateway transport configuration", () => {
	test("resolves relative paths against the configured base only", () => {
		expect(resolveGatewayUrl("/api/board/list", "http://127.0.0.1:44141/")).toBe(
			"http://127.0.0.1:44141/api/board/list",
		);
		expect(resolveGatewayUrl("http://127.0.0.1:9000/api/models/control", "http://127.0.0.1:44141")).toBe(
			"http://127.0.0.1:9000/api/models/control",
		);
		expect(resolveGatewayUrl("/api/board/list", "")).toBe("/api/board/list");
	});

	test("defaultGatewayFetch and gatewayJson use the installed fetcher/base until restored", async () => {
		const calls: Array<{ input: string; credentials?: RequestCredentials }> = [];
		const restore = configureGatewayTransport({
			baseUrl: "http://127.0.0.1:45000/",
			fetcher: async (input, init) => {
				calls.push({ input, credentials: init?.credentials });
				return new Response(JSON.stringify({ ok: true }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			},
		});
		try {
			const response = await defaultGatewayFetch("/api/im/sessions", { credentials: "include" });
			expect(response.ok).toBe(true);
			expect(calls[0]).toEqual({ input: "http://127.0.0.1:45000/api/im/sessions", credentials: "include" });

			await expect(gatewayJson(defaultGatewayFetch, "/api/models/control")).resolves.toEqual({ ok: true });
			expect(calls[1]?.input).toBe("http://127.0.0.1:45000/api/models/control");
		} finally {
			restore();
		}
		expect(resolveGatewayUrl("/api/after-restore")).toBe("/api/after-restore");
	});
});
