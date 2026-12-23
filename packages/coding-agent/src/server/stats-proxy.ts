/**
 * Same-origin Stats Dashboard ingress (ADR-0183).
 *
 * The main Serve listener owns `/stats` and `/stats/*` and reverse-proxies
 * them to the local Stats Dashboard origin (`identity.statsUrl`). The existing
 * `/api/stats/*` (plus `/api/sync` and `/api/request/*`) ingress shares the
 * same upstream and auth path so `--stats-only`/standalone Stats stays usable.
 *
 * Proxy invariants:
 * - the upstream Host is always the loopback Stats origin (the dashboard's
 *   DNS-rebinding Host guard rejects a forwarded public Host);
 * - the external mount is passed to the dashboard as `x-zeta-stats-base`, which
 *   stamps the HTML shell (`<base>` + `window.__ZETA_STATS_BASE__`) so relative
 *   assets and the client's API/SSE base resolve under `/stats/`;
 * - request paths are validated before forwarding (no traversal, backslashes,
 *   NUL/control bytes, or protocol-relative targets);
 * - hop-by-hop headers are dropped, method/body/headers are otherwise
 *   preserved, and response encoding is normalized for Bun's auto-decoding
 *   fetch (SSE streams pass through unbuffered).
 */
import { logger } from "@linxiraos/pi-utils";

/** External mount for the same-origin Stats Dashboard. */
export const STATS_PROXY_PREFIX = "/stats";

/** Header the proxy sends so the dashboard can stamp its base path. */
export const STATS_BASE_PATH_HEADER = "x-zeta-stats-base";

const HOP_BY_HOP_HEADERS = [
	"connection",
	"keep-alive",
	"proxy-authenticate",
	"proxy-authorization",
	"te",
	"trailer",
	"transfer-encoding",
	"upgrade",
] as const;

/** Whether `pathname` belongs to the `/stats` same-origin ingress. */
export function isStatsProxyPath(pathname: string): boolean {
	return pathname === STATS_PROXY_PREFIX || pathname.startsWith(`${STATS_PROXY_PREFIX}/`);
}

/** Whether `pathname` is one of the legacy/API Stats ingress routes. */
export function isStatsApiPath(pathname: string): boolean {
	return pathname.startsWith("/api/stats") || pathname === "/api/sync" || pathname.startsWith("/api/request/");
}

/**
 * Validate and normalize a pathname before it is appended to the loopback
 * Stats origin. Returns the original encoded path or `null` when it could
 * escape the origin/root or is not an absolute path.
 */
function safeUpstreamPath(raw: string): string | null {
	if (!raw.startsWith("/")) return null;
	if (/[\u0000-\u001f\u007f\\]/.test(raw)) return null;
	let decoded: string;
	try {
		decoded = decodeURIComponent(raw);
	} catch {
		return null;
	}
	if (decoded.includes("\0") || decoded.includes("\\")) return null;
	if (decoded.startsWith("//")) return null;
	for (const segment of decoded.split("/")) {
		if (segment === "." || segment === "..") return null;
	}
	return raw;
}

/**
 * Map a main-listener Stats path to the path requested from the dashboard.
 *
 * `/stats` and `/stats/` become `/`; `/stats/<rest>` becomes `/<rest>`.
 * The legacy `/api/stats*`, `/api/sync` and `/api/request/*` paths pass
 * through unchanged. Returns `null` for non-Stats or unsafe paths.
 */
export function resolveStatsUpstreamPath(pathname: string): string | null {
	if (isStatsProxyPath(pathname)) {
		const suffix = pathname.slice(STATS_PROXY_PREFIX.length);
		if (suffix === "" || suffix === "/") return "/";
		return safeUpstreamPath(suffix);
	}
	if (isStatsApiPath(pathname)) return safeUpstreamPath(pathname);
	return null;
}

/** Honest response when Serve runs with `--web-only` (no Stats Dashboard). */
export function statsDisabledResponse(): Response {
	return Response.json(
		{ error: "stats_disabled", message: "This serve instance was started with --web-only." },
		{ status: 503, headers: { "cache-control": "no-store" } },
	);
}

function statsUnavailableResponse(message: string): Response {
	return Response.json(
		{ error: "stats_unavailable", message },
		{ status: 502, headers: { "cache-control": "no-store" } },
	);
}

/**
 * Bun transparently decodes compressed fetch responses but retains their
 * Content-Encoding header. Passing that stale header to Chromium makes it try
 * to decode the already-plain bytes a second time.
 */
export function normalizeProxiedResponse(response: Response): Response {
	if (!response.headers.has("content-encoding")) return response;

	const headers = new Headers(response.headers);
	headers.delete("content-encoding");
	headers.delete("content-length");
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}

export interface StatsProxyOptions {
	/** External mount stamped into the dashboard shell; defaults to `/stats`. */
	basePath?: string;
}

/**
 * Reverse-proxy one Stats request to `statsOrigin` (the local dashboard
 * origin, e.g. `http://127.0.0.1:43147`).
 */
export async function proxyStatsRequest(
	req: Request,
	statsOrigin: string,
	options: StatsProxyOptions = {},
): Promise<Response> {
	const url = new URL(req.url);
	const upstreamPath = resolveStatsUpstreamPath(url.pathname);
	if (upstreamPath === null) {
		return new Response("Not Found", { status: 404, headers: { "cache-control": "no-store" } });
	}

	let origin: URL;
	try {
		origin = new URL(statsOrigin);
		if (origin.protocol !== "http:" && origin.protocol !== "https:") throw new Error("unsupported protocol");
	} catch (error) {
		logger.debug("Invalid Stats Dashboard origin", {
			origin: statsOrigin,
			error: error instanceof Error ? error.message : String(error),
		});
		return statsUnavailableResponse("The Stats Dashboard origin is not a valid HTTP(S) URL.");
	}

	const proxied = isStatsProxyPath(url.pathname);
	const basePath = proxied ? (options.basePath ?? STATS_PROXY_PREFIX).replace(/\/+$/, "") || "/" : undefined;
	const targetUrl = `${origin.origin}${upstreamPath}${url.search}`;

	const headers = new Headers(req.headers);
	// Drop hop-by-hop headers, including any named in Connection.
	const connection = headers.get("connection");
	if (connection) {
		for (const token of connection.split(",")) {
			const name = token.trim().toLowerCase();
			if (name) headers.delete(name);
		}
	}
	for (const name of HOP_BY_HOP_HEADERS) headers.delete(name);
	// The upstream Host must be the loopback Stats listener, never the public
	// host a reverse proxy or browser sent us (DNS-rebinding guard + isolation).
	headers.delete("host");
	// The dashboard is an internal loopback service: do not hand the browser
	// origin to it (mirrors the retired web-ui proxy contract).
	headers.delete("origin");
	headers.delete(STATS_BASE_PATH_HEADER);
	if (basePath !== undefined) headers.set(STATS_BASE_PATH_HEADER, basePath);

	const hasBody = req.method !== "GET" && req.method !== "HEAD";
	try {
		const upstreamRequest = new Request(targetUrl, {
			method: req.method,
			headers,
			...(hasBody ? { body: req.body } : {}),
			redirect: "manual",
			signal: req.signal,
		});
		const response = await fetch(upstreamRequest);
		return normalizeProxiedResponse(response);
	} catch (error) {
		logger.debug("Stats proxy request failed", {
			target: targetUrl,
			error: error instanceof Error ? error.message : String(error),
		});
		return statsUnavailableResponse("The Stats Dashboard is unreachable.");
	}
}

export interface StatsIngressOptions {
	/** False for `--web-only`: answer an explicit disabled error instead of dialing. */
	enabled: boolean;
	/** Loopback Stats Dashboard origin. */
	origin: string;
}

/** Main-listener Stats handler: disabled check, then same-origin proxy. */
export async function handleStatsRequest(req: Request, options: StatsIngressOptions): Promise<Response> {
	if (!options.enabled) return statsDisabledResponse();
	return proxyStatsRequest(req, options.origin);
}
