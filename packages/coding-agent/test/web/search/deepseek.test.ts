import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import type { FetchImpl } from "@linxiraos/pi-ai";
import type { SearchParams } from "@linxiraos/zeta/web/search/providers/base";
import { searchDeepSeek } from "@linxiraos/zeta/web/search/providers/deepseek";
import { SearchProviderError } from "@linxiraos/zeta/web/search/types";
import { createInMemoryAuthStorage } from "../../helpers/agent-session-setup";

const DEEPSEEK_SEARCH_URL = "https://api.deepseek.com/v1/tools/search";
const DEEPSEEK_ENV_KEY = "deepseek-env-test-key";

const authStorage = createInMemoryAuthStorage();

afterAll(() => {
	authStorage.close();
});

function makeParams(query: string, fetch: FetchImpl): SearchParams {
	return {
		query,
		authStorage,
		systemPrompt: "DeepSeek web search test prompt",
		// The provider resolves credentials from authStorage and never consults the selected model.
		model: {} as SearchParams["model"],
		modelRegistry: {} as SearchParams["modelRegistry"],
		fetch,
	};
}

/** Capture DeepSeek search request bodies and headers; only that endpoint is mocked. */
function captureRequests(): { fetch: FetchImpl; bodies: Record<string, unknown>[]; headers: Headers[] } {
	const bodies: Record<string, unknown>[] = [];
	const headers: Headers[] = [];
	const fetchMock: FetchImpl = async (input, init) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
		if (url !== DEEPSEEK_SEARCH_URL) return new Response("not mocked", { status: 500 });
		bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
		headers.push(new Headers(init?.headers));
		return new Response(JSON.stringify({ results: [] }), {
			status: 200,
			headers: { "Content-Type": "application/json" },
		});
	};
	return { fetch: fetchMock, bodies, headers };
}

describe("DeepSeek search query limit", () => {
	const savedKey = process.env.DEEPSEEK_API_KEY;

	beforeEach(() => {
		process.env.DEEPSEEK_API_KEY = DEEPSEEK_ENV_KEY;
	});

	afterEach(() => {
		vi.restoreAllMocks();
		if (savedKey === undefined) delete process.env.DEEPSEEK_API_KEY;
		else process.env.DEEPSEEK_API_KEY = savedKey;
	});

	it("sends a >128-character query with the shared deepseek key instead of rejecting it locally", async () => {
		// 200 Unicode characters (400 UTF-16 code units) — well past the old 128 cap.
		const query = "🚀".repeat(200);
		const resolverSpy = vi.spyOn(authStorage.keys, "resolver");
		const request = captureRequests();

		const response = await searchDeepSeek(makeParams(query, request.fetch));

		expect(request.bodies).toHaveLength(1);
		expect(request.bodies[0]?.query).toBe(query);
		expect(resolverSpy.mock.calls[0]?.[0]).toBe("deepseek");
		expect(request.headers[0]?.get("authorization")).toBe(`Bearer ${DEEPSEEK_ENV_KEY}`);
		expect(response.provider).toBe("deepseek");
	});

	it("accepts 10000 Unicode characters and rejects 10001 before calling the API", async () => {
		const request = captureRequests();

		await searchDeepSeek(makeParams("a".repeat(10_000), request.fetch));
		expect(request.bodies[0]?.query).toHaveLength(10_000);

		const error = await searchDeepSeek(makeParams("a".repeat(10_001), request.fetch)).catch(
			(cause: unknown) => cause,
		);
		expect(error).toBeInstanceOf(SearchProviderError);
		const providerError = error as SearchProviderError;
		expect(providerError.message).toBe("DeepSeek search queries cannot exceed 10000 characters");
		expect(providerError.status).toBe(400);
		expect(request.bodies).toHaveLength(1);
	});
});
