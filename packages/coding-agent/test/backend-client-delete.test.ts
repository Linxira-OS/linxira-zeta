import { describe, expect, it } from "bun:test";
import { BackendClient, BackendHttpError } from "@linxiraos/zeta/backend/client";

describe("BackendClient.deleteSession", () => {
	it("sends DELETE for the selected session id", async () => {
		const calls: Array<{ url: string; method?: string }> = [];
		const client = new BackendClient("http://127.0.0.1:43155", (async (
			input: string | URL | Request,
			init?: RequestInit,
		) => {
			calls.push({ url: String(input), method: init?.method });
			return Response.json({ ok: true });
		}) as unknown as typeof fetch);

		await client.deleteSession("session/with space");

		expect(calls).toEqual([{ url: "http://127.0.0.1:43155/api/sessions/session%2Fwith%20space", method: "DELETE" }]);
	});

	it("surfaces the backend error", async () => {
		const client = new BackendClient("http://127.0.0.1:43155", (async () =>
			Response.json({ error: "session is busy" }, { status: 409 })) as unknown as typeof fetch);

		await expect(client.deleteSession("s1")).rejects.toThrow(BackendHttpError);
		await expect(client.deleteSession("s1")).rejects.toThrow("session is busy");
	});
});

describe("BackendClient.renameSession", () => {
	it("sends PATCH with the new title", async () => {
		const calls: Array<{ url: string; method?: string; body?: string }> = [];
		const client = new BackendClient("http://127.0.0.1:43155", (async (
			input: string | URL | Request,
			init?: RequestInit,
		) => {
			calls.push({ url: String(input), method: init?.method, body: String(init?.body ?? "") });
			return Response.json({ ok: true });
		}) as unknown as typeof fetch);

		await client.renameSession("session/with space", "New title");

		expect(calls).toEqual([
			{
				url: "http://127.0.0.1:43155/api/sessions/session%2Fwith%20space",
				method: "PATCH",
				body: JSON.stringify({ name: "New title" }),
			},
		]);
	});
});
