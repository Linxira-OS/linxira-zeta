/**
 * Vite dev-server proxy target resolution for the external pages.
 *
 * The isolated dev launcher exports both `ZETA_PAGES_PROXY_TARGET` (the
 * default dev front door) and `ZETA_SERVE_REGISTRY` (where the actually
 * running dev serve published itself). When a dev serve was started on
 * another port, the fixed env target would answer the page HTML but every
 * `/api` fetch would fail with the browser's "Failed to fetch". Resolve the
 * target against the live identity instead of trusting one static port.
 */
import * as fs from "node:fs";

export type PagesProxySource = "env" | "registry" | "gateway" | "default";

export interface PagesProxyCandidate {
	readonly target: string;
	readonly source: PagesProxySource;
}

const DEFAULT_GATEWAY_PORT = "43143";

function stripTrailingSlash(value: string): string {
	return value.replace(/\/+$/u, "");
}

function isHttpUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return (url.protocol === "http:" || url.protocol === "https:") && url.hostname.length > 0;
	} catch {
		return false;
	}
}

/** `webUrl` from a serve registry file, or undefined when absent/invalid. */
export function readRegisteredServeWebUrl(file: string): string | undefined {
	let raw: unknown;
	try {
		raw = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
	} catch {
		return undefined;
	}
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
	if (!("webUrl" in raw) || typeof raw.webUrl !== "string") return undefined;
	const trimmed = stripTrailingSlash(raw.webUrl.trim());
	return isHttpUrl(trimmed) ? trimmed : undefined;
}

/** Candidate proxy targets in preference order, de-duplicated. */
export function pagesProxyCandidates(env: NodeJS.ProcessEnv = process.env): readonly PagesProxyCandidate[] {
	const candidates: PagesProxyCandidate[] = [];
	const add = (value: string | undefined, source: PagesProxySource): void => {
		const raw = value?.trim();
		if (!raw) return;
		const target = stripTrailingSlash(raw);
		if (!isHttpUrl(target)) return;
		if (candidates.some(candidate => candidate.target === target)) return;
		candidates.push({ target, source });
	};
	add(env.ZETA_PAGES_PROXY_TARGET, "env");
	const registryFile = env.ZETA_SERVE_REGISTRY?.trim();
	if (registryFile) add(readRegisteredServeWebUrl(registryFile), "registry");
	const gatewayPort = env.ZETA_WEB_GATEWAY_PORT?.trim() || DEFAULT_GATEWAY_PORT;
	add(`http://127.0.0.1:${gatewayPort}`, "gateway");
	add(`http://127.0.0.1:${DEFAULT_GATEWAY_PORT}`, "default");
	return candidates;
}

export interface ResolvePagesProxyOptions {
	readonly fetchImpl?: typeof fetch;
	readonly timeoutMs?: number;
}

/**
 * Pick the first candidate whose `/api/server/identity` answers as a Zeta
 * Serve, falling back to the first configured candidate when none answers.
 */
export async function resolvePagesProxyTarget(
	env: NodeJS.ProcessEnv = process.env,
	options: ResolvePagesProxyOptions = {},
): Promise<string> {
	const candidates = pagesProxyCandidates(env);
	if (candidates.length === 0) return `http://127.0.0.1:${DEFAULT_GATEWAY_PORT}`;
	const fetchImpl = options.fetchImpl;
	if (!fetchImpl) return candidates[0]!.target;
	const timeoutMs = options.timeoutMs ?? 500;
	for (const candidate of candidates) {
		try {
			const response = await fetchImpl(`${candidate.target}/api/server/identity`, {
				headers: { accept: "application/json" },
				signal: AbortSignal.timeout(timeoutMs),
			});
			if (!response.ok) continue;
			const body: unknown = await response.json();
			if (body !== null && typeof body === "object" && "app" in body && body.app === "zeta") {
				return candidate.target;
			}
		} catch {
			// Connection refused, timeout, non-JSON: try the next candidate.
		}
	}
	return candidates[0]!.target;
}
