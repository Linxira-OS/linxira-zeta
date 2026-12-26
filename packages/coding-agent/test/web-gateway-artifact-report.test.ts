import { describe, expect, it } from "bun:test";
import { ARTIFACT_REPORT_CSP, artifactReadHeaders } from "@linxiraos/zeta/server/web-gateway/artifacts";

describe("artifact report view", () => {
	it("serves an HTML artifact as a document under the strict report CSP", () => {
		const headers = artifactReadHeaders("audit-release.html", "report", 42);
		expect(headers).not.toBeNull();
		expect(headers!.get("content-type")).toBe("text/html; charset=utf-8");
		expect(headers!.get("content-security-policy")).toBe(ARTIFACT_REPORT_CSP);
		expect(headers!.get("content-security-policy")).toContain("default-src 'none'");
		expect(headers!.get("content-security-policy")).toContain("style-src 'unsafe-inline'");
		expect(headers!.get("content-security-policy")).toContain("frame-ancestors 'self'");
		expect(headers!.get("x-content-type-options")).toBe("nosniff");
		expect(headers!.get("referrer-policy")).toBe("no-referrer");
		expect(headers!.get("content-length")).toBe("42");
		expect(headers!.get("content-disposition")).toBeNull();
	});

	it("refuses a report view of a non-HTML artifact", () => {
		expect(artifactReadHeaders("audit-release.md", "report")).toBeNull();
		expect(artifactReadHeaders("audit-release", "report")).toBeNull();
	});

	it("keeps the raw download contract by default and for unknown formats", () => {
		for (const format of [undefined, null, "", "raw"]) {
			const headers = artifactReadHeaders("audit-release.html", format, 7);
			expect(headers!.get("content-type")).toBe("application/octet-stream");
			expect(headers!.get("content-security-policy")).toBeNull();
			expect(headers!.get("content-length")).toBe("7");
		}
	});
});
