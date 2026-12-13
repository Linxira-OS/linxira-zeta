/**
 * Fallback-pages host — the browser-facing semantic contract of `zeta serve`.
 *
 * The scoped fallback pages (Team/Rooms/IM/Models/Board) speak this contract;
 * it is answered in-process rather than by a retired desktop bridge: `GET /health`, `POST /api/v1/pair`, `POST /api/v1/session/revoke`,
 * `GET /api/v1/bootstrap`, `POST /api/v1/query`, `POST /api/v1/command` and the
 * `/api/v1/events` WebSocket.
 *
 * Split:
 * - `registry.ts` merges the operation families and shapes the envelopes;
 * - `bootstrap.ts` builds the mount payload (identity, runtime, surfaces);
 * - `ops/*.ts` map one fallback-page domain onto Zeta gateway routes;
 * - `gateway.ts` is the only path from an operation to Zeta state;
 * - `server.ts` owns auth (pairing, cookie, CSRF), routing and the socket.
 */
export {
	PagesHost,
	pagesHost,
	setPagesHostForTest,
	isPagesRequest,
	isPagesWsUpgradeRequest,
	PAGES_EVENTS_PATH,
	PAGES_SESSION_COOKIE,
	PAGES_CSRF_HEADER,
} from "./server.js";
export type { PagesWsData, PagesWsServer } from "./server.js";
export { PagesOperations, toClientError } from "./registry.js";
export type { PagesFamily, PagesHostContext, PagesQueryHandler, PagesCommandHandler } from "./registry.js";
export { buildBootstrap, commandManifestHash } from "./bootstrap.js";
export { PagesOpError, callGateway, gatewayJson, gatewayOk, invalid, unavailable } from "./gateway.js";
