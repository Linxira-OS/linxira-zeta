/**
 * Same-origin Stats ingress (ADR-0183): route classification, path safety,
 * proxy method/body/header/SSE behavior, honest disabled/unreachable errors,
 * base-path-aware dashboard HTML/assets, and the client base helper.
 */
import { afterEach, describe, expect, test } from "bun:test";
import type { Server } from "bun";
import { startServer as startStatsServer } from "@linxiraos/pi-stats/server";
import {
	normalizeStatsBasePath as normalizeClientBasePath,
	statsApiBase,
	statsPath,
	STATS_BASE_GLOBAL,
} from "../../../stats/src/client/basePath";
import {
	handleStatsRequest,
	isStatsProxyPath,
	normalizeProxiedResponse,
	proxyStatsRequest,
	resolveStatsUpstreamPath,
	statsDisabledResponse,
} from "../../src/server/stats-proxy";
import { classifyRequest } from "../../src/server/zeta-server";

const servers: Array<{ stop: (closeActive?: boolean) => unknown }> = [];

function listen(fetch: (req: Request) => Response | Promise<Response>): {
	server: Server<undefined>;
	origin: string;
} {
	const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch });
	servers.push(server);
	return { server, origin: `http://127.0.0.1:${server.port}` };
}

afterEach(() => {
	for (const server of servers.splice(0)) {
		try {
			server.stop(true);
		} catch {
			// already stopped
		}
	}
	Reflect.deleteProperty(globalThis, STATS_BASE_GLOBAL);
});

describe("stats route classification and path mapping", () => {
	test("routes /stats and /stats/* to stats ahead of gateway and pages fallbacks", () => {
		const paths = ["/stats", "/stats/", "/stats/index.js", "/stats/api/events", "/stats/api/stats/models"];
		for (const pathname of paths) {
			expect(classifyRequest(new Request(`http://127.0.0.1:43141${pathname}`), true, true), pathname).toEqual({
				type: "stats",
			});
			expect(classifyRequest(new Request(`http://127.0.0.1:43141${pathname}`), false, false), pathname).toEqual({
				type: "stats",
			});
		}
		expect(classifyRequest(new Request("http://127.0.0.1:43141/api/stats/models"), true, true)).toEqual({
			type: "stats",
		});
		expect(classifyRequest(new Request("http://127.0.0.1:43141/api/sync"), true, true)).toEqual({ type: "stats" });
		expect(classifyRequest(new Request("http://127.0.0.1:43141/api/request/42"), true, true)).toEqual({
			type: "stats",
		});
		expect(classifyRequest(new Request("http://127.0.0.1:43141/statsx"), true, true)).not.toEqual({ type: "stats" });
		// URL normalization happens before classification; the resulting page
		// route is still not a stats path.
		expect(classifyRequest(new Request("http://127.0.0.1:43141/stats/../home"), true, true)).toEqual({
			type: "pages-static",
		});
	});

	test("maps the external mount to the dashboard root and keeps API paths", () => {
		expect(isStatsProxyPath("/stats")).toBe(true);
		expect(isStatsProxyPath("/stats/")).toBe(true);
		expect(isStatsProxyPath("/stats/index.js")).toBe(true);
		expect(isStatsProxyPath("/statsx")).toBe(false);
		expect(resolveStatsUpstreamPath("/stats")).toBe("/");
		expect(resolveStatsUpstreamPath("/stats/")).toBe("/");
		expect(resolveStatsUpstreamPath("/stats/index.js")).toBe("/index.js");
		expect(resolveStatsUpstreamPath("/stats/api/events")).toBe("/api/events");
		expect(resolveStatsUpstreamPath("/api/stats/models")).toBe("/api/stats/models");
		expect(resolveStatsUpstreamPath("/api/sync")).toBe("/api/sync");
		expect(resolveStatsUpstreamPath("/api/request/42")).toBe("/api/request/42");
	});

	test("rejects traversal, backslash, NUL and protocol-relative targets", () => {
		for (const pathname of [
			"/stats/..%2fsecret",
			"/stats/%2e%2e/secret",
			"/stats/%2E%2E/secret",
			"/stats/%5c..%5csecret",
			"/stats//evil",
			"/stats/./secret",
			"/stats/%00",
			"/stats/%zz",
		]) {
			expect(resolveStatsUpstreamPath(pathname), pathname).toBeNull();
		}
		expect(resolveStatsUpstreamPath("/api/stats/%2e%2e/secret")).toBeNull();
		expect(resolveStatsUpstreamPath("/api/other")).toBeNull();
		expect(resolveStatsUpstreamPath("/plugins/view/x")).toBeNull();
	});
});

describe("same-origin Stats proxy", () => {
	test("preserves method, body, query, custom headers, MIME and loopback Host", async () => {
		let seen:
			| {
					method: string;
					pathname: string;
					search: string;
					host: string | null;
					base: string | null;
					custom: string | null;
					hop: string | null;
					body: string;
			  }
			| undefined;
		const upstream = listen(async req => {
			const url = new URL(req.url);
			seen = {
				method: req.method,
				pathname: url.pathname,
				search: url.search,
				host: req.headers.get("host"),
				base: req.headers.get("x-zeta-stats-base"),
				custom: req.headers.get("x-custom"),
				hop: req.headers.get("x-hop"),
				body: req.method === "GET" || req.method === "HEAD" ? "" : await req.text(),
			};
			return Response.json({ ok: true }, { headers: { "x-upstream": "1", "cache-control": "no-store" } });
		});

		const response = await proxyStatsRequest(
			new Request("http://127.0.0.1:43141/stats/api/echo?range=7d", {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"x-custom": "yes",
					host: "public.example",
					connection: "keep-alive, x-hop",
					"x-hop": "drop",
				},
				body: '{"hello":"world"}',
			}),
			upstream.origin,
		);
		expect(response.status).toBe(200);
		expect(response.headers.get("x-upstream")).toBe("1");
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(await response.json()).toEqual({ ok: true });
		expect(seen).toEqual({
			method: "POST",
			pathname: "/api/echo",
			search: "?range=7d",
			host: `127.0.0.1:${upstream.server.port}`,
			base: "/stats",
			custom: "yes",
			hop: null,
			body: '{"hello":"world"}',
		});

		// Legacy API ingress passes through unchanged and does not claim a page base.
		const api = await proxyStatsRequest(
			new Request("http://127.0.0.1:43141/api/stats/models?range=24h"),
			upstream.origin,
		);
		expect(api.status).toBe(200);
		await api.body?.cancel();
		expect(seen?.pathname).toBe("/api/stats/models");
		expect(seen?.search).toBe("?range=24h");
		expect(seen?.base).toBeNull();
	});

	test("re-normalizes compressed asset responses instead of forwarding a stale Content-Encoding", async () => {
		const js = "export const ready = true;\n";
		const compressed = Bun.gzipSync(js);
		const upstream = listen(
			() =>
				new Response(compressed, {
					headers: {
						"content-type": "text/javascript; charset=utf-8",
						"content-encoding": "gzip",
						"content-length": String(compressed.length),
						"cache-control": "public, max-age=60",
					},
				}),
		);

		const response = await proxyStatsRequest(
			new Request("http://127.0.0.1:43141/stats/index.js", { headers: { "accept-encoding": "gzip" } }),
			upstream.origin,
		);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toContain("text/javascript");
		expect(response.headers.get("content-encoding")).toBeNull();
		expect(response.headers.get("cache-control")).toBe("public, max-age=60");
		expect(await response.text()).toBe(js);

		const plain = new Response("plain", { headers: { "content-type": "text/plain" } });
		expect(normalizeProxiedResponse(plain)).toBe(plain);
	});

	test("streams Server-Sent Events without buffering until the stream ends", async () => {
		const gate = Promise.withResolvers<void>();
		const encoder = new TextEncoder();
		const upstream = listen(req => {
			if (new URL(req.url).pathname !== "/api/events") return new Response("missing", { status: 404 });
			const stream = new ReadableStream<Uint8Array>({
				async start(controller) {
					controller.enqueue(encoder.encode('data: {"version":1}\n\n'));
					await gate.promise;
					try {
						controller.close();
					} catch {
						// client cancelled
					}
				},
			});
			return new Response(stream, {
				headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
			});
		});

		const response = await proxyStatsRequest(new Request("http://127.0.0.1:43141/stats/api/events"), upstream.origin);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type") ?? "").toContain("text/event-stream");
		const reader = response.body?.getReader();
		expect(reader).toBeDefined();
		// The read only resolves if the proxy streams headers/chunks before the
		// upstream gate closes; a buffering proxy deadlocks and hits the test timeout.
		const first = await reader!.read();
		expect(new TextDecoder().decode(first.value)).toBe('data: {"version":1}\n\n');
		await reader!.cancel();
		gate.resolve();
	}, 5_000);

	test("answers explicit disabled and unreachable errors, and rejects unsafe paths before dialing", async () => {
		const disabled = await handleStatsRequest(new Request("http://127.0.0.1:43141/stats/"), {
			enabled: false,
			origin: "http://127.0.0.1:1",
		});
		expect(disabled.status).toBe(503);
		expect(disabled.headers.get("cache-control")).toBe("no-store");
		expect(disabled.headers.get("content-type") ?? "").toContain("application/json");
		expect(await disabled.json()).toMatchObject({ error: "stats_disabled" });
		expect(statsDisabledResponse().status).toBe(503);

		let hits = 0;
		const upstream = listen(() => {
			hits++;
			return new Response("unexpected");
		});
		for (const pathname of ["/stats/..%2fsecret", "/stats/%2e%2e/secret", "/stats/%5c..%5csecret", "/stats//evil"]) {
			const rejected = await proxyStatsRequest(new Request(`http://127.0.0.1:43141${pathname}`), upstream.origin);
			expect(rejected.status, pathname).toBe(404);
			await rejected.body?.cancel();
		}
		expect(hits).toBe(0);

		const reserved = Bun.serve({
			port: 0,
			hostname: "127.0.0.1",
			fetch: () => new Response("reserved"),
		});
		const deadPort = reserved.port;
		reserved.stop(true);
		const unavailable = await handleStatsRequest(
			new Request("http://127.0.0.1:43141/stats/", { signal: AbortSignal.timeout(2_000) }),
			{ enabled: true, origin: `http://127.0.0.1:${deadPort}` },
		);
		expect(unavailable.status).toBe(502);
		expect(unavailable.headers.get("cache-control")).toBe("no-store");
		expect(await unavailable.json()).toMatchObject({ error: "stats_unavailable" });
	});
});

describe("Stats dashboard base-path awareness", () => {
	test("stamps base/global for proxied HTML and serves relative assets with correct MIME", async () => {
		const server = await startStatsServer(0);
		servers.push(server);
		const origin = `http://127.0.0.1:${server.port}`;

		const standaloneResponse = await fetch(`${origin}/`);
		expect(standaloneResponse.status).toBe(200);
		const standaloneHtml = await standaloneResponse.text();
		expect(standaloneHtml).toContain('src="./index.js"');
		expect(standaloneHtml).toContain('href="./index.css"');
		expect(standaloneHtml).not.toContain("__ZETA_STATS_BASE__");
		expect(standaloneHtml).not.toMatch(/(?:src|href)="https?:/);

		for (const pathname of ["/stats/", "/stats"]) {
			const proxied = await proxyStatsRequest(new Request(`http://127.0.0.1:43141${pathname}`), origin);
			expect(proxied.status, pathname).toBe(200);
			expect(proxied.headers.get("content-type") ?? "").toContain("text/html");
			const html = await proxied.text();
			expect(html, pathname).toContain('<base href="/stats/">');
			expect(html, pathname).toContain('window.__ZETA_STATS_BASE__="/stats"');
			expect(html, pathname).toContain('src="./index.js"');
			expect(html, pathname).toContain('href="./index.css"');
			expect(html, pathname).not.toMatch(/(?:src|href)="https?:/);
		}

		const deep = await proxyStatsRequest(new Request("http://127.0.0.1:43141/stats/traces/session"), origin);
		expect(deep.status).toBe(200);
		expect(await deep.text()).toContain('<base href="/stats/">');

		const js = await proxyStatsRequest(new Request("http://127.0.0.1:43141/stats/index.js"), origin);
		expect(js.status).toBe(200);
		expect(js.headers.get("content-type") ?? "").toContain("javascript");
		expect((await js.text()).length).toBeGreaterThan(0);

		const css = await proxyStatsRequest(new Request("http://127.0.0.1:43141/stats/index.css"), origin);
		expect(css.status).toBe(200);
		expect(css.headers.get("content-type") ?? "").toContain("text/css");
		expect((await css.text()).length).toBeGreaterThan(0);

		const missing = await fetch(`${origin}/assets/missing.js`);
		expect(missing.status).toBe(404);
		await missing.body?.cancel();

		const traversal = await fetch(`${origin}/..%2fpackage.json`);
		expect(traversal.status).toBe(404);
		await traversal.body?.cancel();
	});

	test("client API and asset paths honor the injected base path", () => {
		expect(normalizeClientBasePath("/stats")).toBe("/stats");
		expect(normalizeClientBasePath("/stats/")).toBe("/stats");
		expect(normalizeClientBasePath("/")).toBe("");
		expect(normalizeClientBasePath("stats")).toBe("");
		expect(normalizeClientBasePath("https://evil.example")).toBe("");
		expect(normalizeClientBasePath("/stats/../evil")).toBe("");
		expect(normalizeClientBasePath('/stats" onload="x')).toBe("");

		Reflect.deleteProperty(globalThis, STATS_BASE_GLOBAL);
		expect(statsApiBase()).toBe("/api");
		expect(statsPath("/index.js")).toBe("/index.js");

		Reflect.set(globalThis, STATS_BASE_GLOBAL, "/stats");
		expect(statsApiBase()).toBe("/stats/api");
		expect(statsPath("/index.js")).toBe("/stats/index.js");
		expect(statsPath("api/events")).toBe("/stats/api/events");

		Reflect.deleteProperty(globalThis, STATS_BASE_GLOBAL);
		expect(statsApiBase()).toBe("/api");
	});
});
