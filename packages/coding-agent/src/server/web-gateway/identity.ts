/**
 * GET /api/server/identity — the lightweight "is this port a Zeta serve, and
 * which version is it" probe that backs serve discovery and reuse
 * (`../serve-registry.ts`, plus the desktop shell's own copy).
 *
 * The gateway answers from process facts (version/pid/start time) plus the URLs
 * the hosting `ZetaServer` registers once its listeners are up. No new
 * transport and no new auth model: it is a read-only identity probe reached
 * through the same `/api/*` surface, so the gateway's existing loopback/token
 * access gate and CSRF Origin guard apply unchanged.
 */

import * as os from "node:os";
import { VERSION } from "@linxiraos/pi-utils";
import { resolvePagesDir, pagesSurfacePath, type PagesSurfaceId } from "../pages-web-app";

/** Value of `app` — a non-Zeta server on the port must not be mistaken for ours. */
export const SERVE_IDENTITY_APP = "zeta";

/** Identity endpoint path, shared by the CLI and the desktop shell. */
export const SERVE_IDENTITY_PATH = "/api/server/identity";

/** URLs the hosting server publishes for discovery. */
export interface ServeInstanceUrls {
	/** User-facing proxy URL (Web UI + `/api/*`). */
	webUrl: string;
	/** Stats Dashboard URL. */
	statsUrl: string;
	/** Standalone gateway listener URL (null when it did not bind). */
	gatewayUrl: string | null;
}

/** The identity payload served on {@link SERVE_IDENTITY_PATH}. */
export interface ServeIdentity {
	app: string;
	version: string;
	pid: number;
	/**
	 * Machine name of the serving host. A client reached through a loopback
	 * tunnel (Remote SSH) cannot tell a remote host from a local one by its URL,
	 * so the host names itself; absent on a server older than this field.
	 */
	hostname?: string;
	/** ISO timestamp the serving process started (registered start when known). */
	startedAt: string;
	webUrl?: string;
	statsUrl?: string;
	gatewayUrl?: string | null;
	/** ADR-0101 external page entries on this server. */
	pages?: {
		home?: string;
		/** Session history page; absent on a serve older than this field. */
		resume?: string;
		team: string;
		rooms: string;
		im: string;
		models: string;
		board: string;
		plugins: string;
		settings: string;
		remote: string;
	};
}

let instanceUrls: ServeInstanceUrls | null = null;
let registeredStartedAt: string | null = null;

/**
 * Publish (or clear, with `null`) the hosting server's URLs. Called by
 * `ZetaServer.start()` once the listeners are bound and by `shutdown()`.
 */
export function registerServeInstanceUrls(urls: ServeInstanceUrls | null, startedAt: Date = new Date()): void {
	instanceUrls = urls;
	registeredStartedAt = urls ? startedAt.toISOString() : null;
}

/** The identity this process serves. */
export function serveIdentity(): ServeIdentity {
	// Before any registration (dev, tests) fall back to this process's real
	// start time rather than "now", so a probe never reads a fresh boot.
	const startedAt = registeredStartedAt ?? new Date(Date.now() - process.uptime() * 1000).toISOString();
	const pageBase = instanceUrls ? instanceUrls.webUrl.replace(/\/+$/, "") : undefined;
	// Only advertise `/pages/*` when the scoped bundle is actually servable; an
	// identity that promises pages the host cannot answer sends clients to a
	// placeholder instead of letting them know the surface is absent.
	const pagesAvailable = pageBase !== undefined && resolvePagesDir() !== null;
	const page = (id: PagesSurfaceId): string => `${pageBase}${pagesSurfacePath(id)}`;
	return {
		app: SERVE_IDENTITY_APP,
		version: VERSION,
		pid: process.pid,
		hostname: os.hostname(),
		startedAt,
		...(instanceUrls
			? { webUrl: instanceUrls.webUrl, statsUrl: instanceUrls.statsUrl, gatewayUrl: instanceUrls.gatewayUrl }
			: {}),
		...(pagesAvailable
			? {
					pages: {
						home: page("home"),
						resume: page("resume"),
						team: page("team"),
						rooms: page("rooms"),
						im: page("im"),
						models: page("models"),
						board: page("board"),
						plugins: page("plugins"),
						settings: page("settings"),
						remote: page("remote"),
					},
				}
			: {}),
	};
}

/** Handles the identity route (already access-gated by the caller). */
export function handleServeIdentityGet(_req?: Request): Response {
	return Response.json(serveIdentity(), { headers: { "Cache-Control": "no-store" } });
}
