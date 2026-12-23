/**
 * Classification of browser fetch rejections.
 *
 * `fetch` rejects with a TypeError for network/CSP/CORS failures (unlike a
 * non-2xx HTTP answer, which is a Response). The wording differs per engine;
 * this module names the common exact messages so transports can retry
 * idempotent reads and the UI can explain that the Serve listener is
 * unreachable instead of echoing a bare "Failed to fetch".
 */
const NETWORK_MESSAGES: Readonly<Record<string, true>> = {
	"Failed to fetch": true,
	"TypeError: Failed to fetch": true,
	"NetworkError when attempting to fetch resource.": true,
	"NetworkError when attempting to fetch resource": true,
	"Load failed": true,
	"fetch failed": true,
	"Network request failed": true,
	"Unable to connect. Is the computer able to access the url?": true,
	"Importing a module script failed.": true,
};

function isNetworkMessage(message: string): boolean {
	return NETWORK_MESSAGES[message.trim()] === true;
}

export function isNetworkFetchFailure(error: unknown): boolean {
	if (error === null || error === undefined) return false;
	if (error instanceof Error) {
		if (error.name === "AbortError" || error.name === "TimeoutError") return false;
		return isNetworkMessage(error.message);
	}
	if (typeof error === "string") return isNetworkMessage(error);
	if (typeof error === "object" && "message" in error && typeof error.message === "string") {
		return isNetworkMessage(error.message);
	}
	return false;
}
