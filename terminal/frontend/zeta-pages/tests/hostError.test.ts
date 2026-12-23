/**
 * Honest Host error text: browser network rejections name the unreachable
 * Serve origin instead of collapsing to a bare "Failed to fetch", while server
 * errors keep their own message.
 */
import { describe, expect, test } from "vitest";
import { isNetworkFetchFailure } from "../fetchError";
import { hostErrorMessage } from "../hostError";

describe("fetch failure classification", () => {
	test("recognizes engine network messages and ignores HTTP/abort errors", () => {
		expect(isNetworkFetchFailure(new TypeError("Failed to fetch"))).toBe(true);
		expect(isNetworkFetchFailure({ code: "TRANSPORT_ERROR", message: "Failed to fetch" })).toBe(true);
		expect(isNetworkFetchFailure(new TypeError("NetworkError when attempting to fetch resource."))).toBe(true);
		expect(isNetworkFetchFailure(new TypeError("Load failed"))).toBe(true);
		expect(isNetworkFetchFailure(new Error("unauthenticated"))).toBe(false);
		expect(isNetworkFetchFailure(new DOMException("aborted", "AbortError"))).toBe(false);
		expect(isNetworkFetchFailure(null)).toBe(false);
	});
});

describe("hostErrorMessage", () => {
	test("explains an unreachable Host and keeps the original detail", () => {
		const message = hostErrorMessage({ code: "TRANSPORT_ERROR", message: "Failed to fetch" }, "fallback");
		expect(message).toContain("Zeta Host");
		expect(message).toContain("zetacode serve");
		expect(message).toContain("Failed to fetch");
		expect(message).not.toBe("fallback");
	});

	test("keeps Host/server messages and falls back only for unknown values", () => {
		expect(hostErrorMessage({ code: "forbidden", message: "binding_scope" }, "fallback")).toBe("binding_scope");
		expect(hostErrorMessage(new Error("GET /api/agents → 500"), "fallback")).toBe("GET /api/agents → 500");
		expect(hostErrorMessage(undefined, "fallback")).toBe("fallback");
	});
});
