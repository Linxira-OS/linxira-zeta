import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import type { FetchImpl } from "@linxiraos/pi-ai";
import type { SearchParams } from "@linxiraos/zeta/web/search/providers/base";
import { DeepSeekProvider, searchDeepSeek } from "@linxiraos/zeta/web/search/providers/deepseek";
import { BraveProvider } from "@linxiraos/zeta/web/search/providers/brave";
import { imageSearchParams } from "@linxiraos/zeta/web/search/index";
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

describe("DeepSeek image search", () => {
	const savedKey = process.env.DEEPSEEK_API_KEY;

	beforeEach(() => {
		process.env.DEEPSEEK_API_KEY = DEEPSEEK_ENV_KEY;
	});

	afterEach(() => {
		vi.restoreAllMocks();
		if (savedKey === undefined) delete process.env.DEEPSEEK_API_KEY;
		else process.env.DEEPSEEK_API_KEY = savedKey;
	});

	it("sends text_to_image for an images request", async () => {
		const request = captureRequests();
		await searchDeepSeek({
			...makeParams("red fox", request.fetch),
			imageSearch: { type: "text_to_image" },
		});
		expect(request.bodies[0]).toMatchObject({ query: "red fox", type: "text_to_image" });
		expect(request.bodies[0]?.image).toBeUndefined();
	});

	it("sends image_to_image with the source image and allows an empty query", async () => {
		const request = captureRequests();
		await searchDeepSeek({
			...makeParams("", request.fetch),
			imageSearch: { type: "image_to_image", image: { url: "https://example.com/fox.png" } },
		});
		expect(request.bodies[0]).toEqual({
			query: "",
			count: 10,
			type: "image_to_image",
			image: { url: "https://example.com/fox.png" },
		});
	});

	it("maps image fields into the search source", async () => {
		const fetchMock: FetchImpl = async () =>
			new Response(
				JSON.stringify({
					results: [
						{
							image: {
								originurl: "https://example.com/post",
								image_alt: "A red fox",
								url: "https://cdn.example.com/fox.png",
								thumbnail_url: "https://cdn.example.com/fox-thumb.png",
							},
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		const response = await searchDeepSeek({
			...makeParams("red fox", fetchMock),
			imageSearch: { type: "text_to_image" },
		});
		expect(response.sources).toHaveLength(1);
		expect(response.sources[0]?.image).toEqual({
			url: "https://cdn.example.com/fox.png",
			thumbnailUrl: "https://cdn.example.com/fox-thumb.png",
			alt: "A red fox",
			originUrl: "https://example.com/post",
		});
		// No page URL: the image is the result's URL.
		expect(response.sources[0]?.url).toBe("https://cdn.example.com/fox.png");
	});

	it("rejects an input image on text_to_image before calling the API", async () => {
		const request = captureRequests();
		const error = await searchDeepSeek({
			...makeParams("red fox", request.fetch),
			imageSearch: { type: "text_to_image", image: { url: "https://example.com/x.png" } },
		}).catch((cause: unknown) => cause);
		expect(error).toBeInstanceOf(SearchProviderError);
		expect((error as SearchProviderError).status).toBe(400);
		expect(request.bodies).toHaveLength(0);
	});

	it("rejects image_to_image without an image and a non-http image URL", async () => {
		const request = captureRequests();
		await expect(
			searchDeepSeek({ ...makeParams("", request.fetch), imageSearch: { type: "image_to_image" } }),
		).rejects.toThrow(/requires an image/);
		await expect(
			searchDeepSeek({
				...makeParams("", request.fetch),
				imageSearch: { type: "image_to_image", image: { url: "file:///etc/passwd" } },
			}),
		).rejects.toThrow(/http\(s\) image URL/);
		expect(request.bodies).toHaveLength(0);
	});

	it("rejects an empty query for a text search", async () => {
		const request = captureRequests();
		await expect(searchDeepSeek(makeParams("", request.fetch))).rejects.toThrow(/non-empty query/);
		expect(request.bodies).toHaveLength(0);
	});

	it("advertises the capability only on the DeepSeek provider", () => {
		expect(new DeepSeekProvider().supportsImageSearch).toBe(true);
		expect(new BraveProvider().supportsImageSearch ?? false).toBe(false);
	});
});

describe("web_search image inputs", () => {
	it("projects images/image onto the provider request", () => {
		expect(imageSearchParams({})).toBeUndefined();
		expect(imageSearchParams({ images: false })).toBeUndefined();
		expect(imageSearchParams({ images: true })).toEqual({ type: "text_to_image" });
		expect(imageSearchParams({ images: true, image: "https://example.com/a.png" })).toEqual({
			type: "image_to_image",
			image: { url: "https://example.com/a.png" },
		});
	});
});
