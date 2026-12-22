/**
 * Vite proxy resolution: the live registered dev serve wins over a dead
 * default target, so `/api` on the Vite origin never fails with
 * "Failed to fetch" after starting serve on another port.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, test } from "vitest";
import { pagesProxyCandidates, readRegisteredServeWebUrl, resolvePagesProxyTarget } from "../devProxy";

function registryFile(webUrl: string): { dir: string; file: string } {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-pages-proxy-"));
	const file = path.join(dir, "serve.json");
	fs.writeFileSync(file, JSON.stringify({ pid: 123, webUrl }), "utf8");
	return { dir, file };
}

describe("pages dev proxy target", () => {
	test("reads the registered webUrl and ignores invalid protocol values", () => {
		const { dir, file } = registryFile("http://127.0.0.1:45000/");
		try {
			expect(readRegisteredServeWebUrl(file)).toBe("http://127.0.0.1:45000");
			expect(readRegisteredServeWebUrl(path.join(dir, "missing.json"))).toBeUndefined();
			fs.writeFileSync(file, JSON.stringify({ webUrl: "file:///etc/passwd" }), "utf8");
			expect(readRegisteredServeWebUrl(file)).toBeUndefined();
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("orders env, registry, gateway and default candidates without duplicates", () => {
		const { dir, file } = registryFile("http://127.0.0.1:45000");
		try {
			const candidates = pagesProxyCandidates({
				ZETA_PAGES_PROXY_TARGET: "http://127.0.0.1:44141/",
				ZETA_SERVE_REGISTRY: file,
				ZETA_WEB_GATEWAY_PORT: "44143",
			});
			expect(candidates.map(candidate => candidate.target)).toEqual([
				"http://127.0.0.1:44141",
				"http://127.0.0.1:45000",
				"http://127.0.0.1:44143",
				"http://127.0.0.1:43143",
			]);
			expect(pagesProxyCandidates({ ZETA_WEB_GATEWAY_PORT: "43143" }).map(candidate => candidate.target)).toEqual([
				"http://127.0.0.1:43143",
			]);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("selects the registered live serve when the static env target is dead", async () => {
		const { dir, file } = registryFile("http://127.0.0.1:45000");
		try {
			const env = {
				ZETA_PAGES_PROXY_TARGET: "http://127.0.0.1:44141",
				ZETA_SERVE_REGISTRY: file,
				ZETA_WEB_GATEWAY_PORT: "44143",
			};
			const probed: string[] = [];
			const fetchImpl = (async (input: RequestInfo | URL) => {
				const url = String(input);
				probed.push(url);
				if (url.startsWith("http://127.0.0.1:45000/")) {
					return Response.json({ app: "zeta", version: "1.5.35", pid: 1, startedAt: "" });
				}
				throw new TypeError("Failed to fetch");
			}) as unknown as typeof fetch;
			await expect(resolvePagesProxyTarget(env, { fetchImpl })).resolves.toBe("http://127.0.0.1:45000");
			expect(probed[0]).toContain("http://127.0.0.1:44141/api/server/identity");
			expect(probed[1]).toContain("http://127.0.0.1:45000/api/server/identity");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("falls back to the first configured target when nothing answers", async () => {
		const fetchImpl = (async () => {
			throw new TypeError("Failed to fetch");
		}) as unknown as typeof fetch;
		await expect(
			resolvePagesProxyTarget({ ZETA_PAGES_PROXY_TARGET: "http://127.0.0.1:44141" }, { fetchImpl }),
		).resolves.toBe("http://127.0.0.1:44141");
	});
});
