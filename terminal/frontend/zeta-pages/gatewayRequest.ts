/**
 * One JSON-over-gateway request, shared by the settings panes.
 *
 * The gateway owns every fact these panes show; this module only turns a
 * non-2xx answer into an `Error` carrying the gateway's own message, so a pane
 * can display the real reason instead of inventing one. The `fetcher` seam
 * keeps the response-shape tests free of a live server.
 *
 * The React entry installs one base-URL-aware, step-up-capable fetcher through
 * {@link configureGatewayTransport}; every gateway REST helper (board, models,
 * transcripts, Team Home sends) then shares the same Serve origin and auth
 * behavior as the Pages transport instead of calling `fetch` directly.
 */
import { isRecord } from "./typeGuards";
import { authFetch } from "./client";

export type GatewayFetch = (input: string, init?: RequestInit) => Promise<Response>;

let gatewayBaseUrl = "";
let gatewayFetchImpl: GatewayFetch = (input, init) => authFetch(input, init);

/** Resolve a root-relative gateway path against the configured Serve base. */
export function resolveGatewayUrl(input: string, baseUrl: string = gatewayBaseUrl): string {
	if (baseUrl === "" || !input.startsWith("/")) return input;
	return `${baseUrl.replace(/\/+$/u, "")}${input}`;
}

/**
 * Install the page's configured Serve base/fetcher for every gateway REST
 * helper. Returns an unsubscribe that restores the previous settings (tests).
 */
export function configureGatewayTransport(options: { baseUrl?: string; fetcher?: GatewayFetch }): () => void {
	const previous = { baseUrl: gatewayBaseUrl, fetcher: gatewayFetchImpl };
	if (options.baseUrl !== undefined) gatewayBaseUrl = options.baseUrl.replace(/\/+$/u, "");
	if (options.fetcher !== undefined) gatewayFetchImpl = options.fetcher;
	return () => {
		gatewayBaseUrl = previous.baseUrl;
		gatewayFetchImpl = previous.fetcher;
	};
}

/**
 * Default fetcher: the configured host fetch (step-up aware in the browser),
 * with relative gateway paths resolved against the configured Serve origin.
 */
export const defaultGatewayFetch: GatewayFetch = (input, init) =>
	gatewayFetchImpl(resolveGatewayUrl(input), init);

async function readPayload(response: Response): Promise<unknown> {
	try {
		return (await response.json()) as unknown;
	} catch {
		return null;
	}
}

export async function gatewayJson(
	fetcher: GatewayFetch,
	input: string,
	init?: RequestInit,
): Promise<unknown> {
	const response = await fetcher(input, init);
	const payload = await readPayload(response);
	if (!response.ok) {
		const detail = isRecord(payload) && typeof payload.error === "string" ? payload.error : `HTTP ${response.status}`;
		throw new Error(detail);
	}
	return payload;
}
