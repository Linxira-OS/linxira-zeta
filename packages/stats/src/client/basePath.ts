/**
 * Base path shared by the Stats dashboard client when Serve reverse-proxies
 * it under `/stats/` (ADR-0183).
 *
 * Standalone `zetacode stats` serves the dashboard at `/` and has no injected
 * base, so every helper degrades to the historical root path. Under the
 * same-origin proxy the server stamps `window.__ZETA_STATS_BASE__ = "/stats"`
 * and `<base href="/stats/">` into the HTML shell before this module runs.
 */
export const STATS_BASE_GLOBAL = "__ZETA_STATS_BASE__";

/** Validate and normalize an external mount path (`/stats` → `/stats`, `/` → ``). */
export function normalizeStatsBasePath(raw: unknown): string {
	if (typeof raw !== "string") return "";
	const trimmed = raw.trim();
	if (trimmed === "" || trimmed === "/") return "";
	if (!trimmed.startsWith("/")) return "";
	if (trimmed.includes("//") || /[\u0000-\u001f\u007f\\"'<>`]/.test(trimmed)) return "";
	const withoutTrailing = trimmed.replace(/\/+$/, "");
	if (withoutTrailing === "") return "";
	for (const segment of withoutTrailing.slice(1).split("/")) {
		if (segment === "" || segment === "." || segment === "..") return "";
	}
	return withoutTrailing;
}

/** External mount path without a trailing slash; empty when served standalone. */
export function statsBasePath(): string {
	const injected = Reflect.get(globalThis, STATS_BASE_GLOBAL);
	return injected === undefined ? "" : normalizeStatsBasePath(injected);
}

/** Prefix an absolute app path with the active base path. */
export function statsPath(path: string): string {
	const suffix = path.startsWith("/") ? path : `/${path}`;
	return `${statsBasePath()}${suffix}`;
}

/** Base for Stats API and SSE requests (`/api` standalone, `/stats/api` proxied). */
export function statsApiBase(): string {
	return `${statsBasePath()}/api`;
}
