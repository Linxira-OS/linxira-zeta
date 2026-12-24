/**
 * Static serving for the scoped fallback pages (Resume/Team/Rooms/IM/Models/Board/Plugins).
 *
 * The pages are a bounded HTML fallback, not a general web renderer. `serve`
 * answers `/api/*` on the same origin and serves the built bundle at
 * `/pages/*`; hashed assets are cached immutably and `index.html` never is.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

/** Content-Security-Policy for the fallback pages. */
export const PAGES_CSP =
	"default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; " +
	"img-src 'self' data: blob: zeta-artifact: zeta-file:; media-src 'self' blob: zeta-artifact: zeta-file:; font-src 'self' data:; " +
	"connect-src 'self' zeta-artifact: zeta-file:; frame-src 'self' zeta-file: zeta-graphics://viewer; object-src 'none'; base-uri 'self'; form-action 'self'; " +
	"frame-ancestors 'none'";

const CONTENT_TYPES: Readonly<Record<string, string>> = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".map": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".avif": "image/avif",
	".ico": "image/x-icon",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".ttf": "font/ttf",
	".wasm": "application/wasm",
	".wav": "audio/wav",
	".mp3": "audio/mpeg",
	".webm": "video/webm",
	".mp4": "video/mp4",
};

/**
 * Canonical external-page surface table: route ownership for the static bundle
 * host, the ADR-0101 `/pages/*` aliases and the serve identity advertisement.
 * One list prevents identity/route drift (e.g. a page served but omitted from
 * discovery).
 */
export const PAGES_SURFACE_MANIFEST = [
	{ id: "home", path: "/home" },
	{ id: "resume", path: "/resume" },
	{ id: "team", path: "/team" },
	{ id: "rooms", path: "/rooms" },
	{ id: "im", path: "/im" },
	{ id: "models", path: "/models" },
	{ id: "board", path: "/board" },
	{ id: "plugins", path: "/plugins" },
	{ id: "settings", path: "/settings" },
	{ id: "remote", path: "/remote" },
] as const;

export type PagesSurfaceId = (typeof PAGES_SURFACE_MANIFEST)[number]["id"];

/** Short direct entries the main server classifies as pages-static. */
export const PAGES_DIRECT_ENTRY_PATHS: Readonly<Record<string, true>> = Object.fromEntries(
	PAGES_SURFACE_MANIFEST.map(entry => [entry.path, true]),
);

/** Stable ADR-0101 page path (`/pages/<id>/`). */
export function pagesSurfacePath(id: PagesSurfaceId): string {
	return `/pages/${id}/`;
}

/** Zeta-owned Team/Rooms bundle, mounted under `/zeta-pages/`. */
export function resolvePagesDir(): string | null {
	const explicit = process.env.ZETA_PAGES_DIR;
	const candidates = explicit
		? [explicit]
		: [
				fileURLToPath(new URL("../dist/zeta-pages", import.meta.url)),
				fileURLToPath(new URL("../../dist/zeta-pages", import.meta.url)),
				fileURLToPath(new URL("../../../../terminal/dist/zeta-pages", import.meta.url)),
			];
	for (const candidate of candidates) {
		try {
			if (fs.statSync(path.join(candidate, "index.html")).isFile()) return path.resolve(candidate);
		} catch {
			// absent candidate: try the next one
		}
	}
	return null;
}

/** Whether `requestPath` stays inside `root` (no traversal, no absolute escape). */
function resolveFile(root: string, requestPath: string): string | null {
	const decoded = decodeURIComponent(requestPath);
	if (decoded.includes("\0")) return null;
	const relative = path.posix.normalize(decoded).replace(/^\/+/, "");
	if (relative === "" || relative.startsWith("../") || relative.includes("/../")) return null;
	const target = path.resolve(root, relative);
	return target === root || target.startsWith(root + path.sep) ? target : null;
}

function headersFor(extension: string, immutable: boolean): Record<string, string> {
	return {
		"content-type": CONTENT_TYPES[extension] ?? "application/octet-stream",
		"content-security-policy": PAGES_CSP,
		"x-content-type-options": "nosniff",
		"referrer-policy": "no-referrer",
		"cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
		// The same URL can answer with identity, gzip, or brotli bytes.
		vary: "accept-encoding",
	};
}

const COMPRESSED_CODINGS = ["br", "gzip"] as const;
type CompressedCoding = (typeof COMPRESSED_CODINGS)[number];
const SIDECAR_SUFFIX: Readonly<Record<CompressedCoding, string>> = { br: ".br", gzip: ".gz" };

/**
 * Quality `header` assigns to `coding`, defaulting to the `*` entry then 0.
 * An absent header selects no compressed coding; the caller falls back to
 * identity bytes, which is what a client that omitted the field expects to
 * understand.
 */
function encodingQuality(header: string | null, coding: string): number {
	if (header === null) return 0;
	let explicit: number | undefined;
	let wildcard: number | undefined;
	for (const part of header.split(",")) {
		const [rawName, ...params] = part.split(";");
		const name = rawName?.trim().toLowerCase();
		if (!name) continue;
		let quality = 1;
		for (const param of params) {
			const [rawKey, rawValue] = param.split("=");
			if (rawKey?.trim().toLowerCase() !== "q") continue;
			const parsed = Number.parseFloat(rawValue?.trim() ?? "");
			quality = Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 0;
		}
		if (name === coding) explicit = quality;
		else if (name === "*") wildcard = quality;
	}
	return explicit ?? wildcard ?? 0;
}

/**
 * Pick the coding to serve for `request` when `target` has a sidecar.
 *
 * `br` wins ties with `gzip` (it is smaller), but an explicit higher `q` for
 * `gzip` is honoured. A coding whose sidecar is missing is skipped, so a build
 * staged without precompression still answers identity bytes.
 */
function negotiateEncoding(
	req: Request,
	target: string,
): { coding: CompressedCoding; file: string; size: number } | null {
	if (req.headers.has("range")) return null;
	const header = req.headers.get("accept-encoding");
	if (header === null) return null;
	const ranked = COMPRESSED_CODINGS.map(coding => ({ coding, quality: encodingQuality(header, coding) }))
		.filter(candidate => candidate.quality > 0)
		.sort(
			(a, b) => b.quality - a.quality || COMPRESSED_CODINGS.indexOf(a.coding) - COMPRESSED_CODINGS.indexOf(b.coding),
		);
	for (const { coding } of ranked) {
		const file = target + SIDECAR_SUFFIX[coding];
		try {
			const stat = fs.statSync(file);
			if (stat.isFile()) return { coding, file, size: stat.size };
		} catch {
			// absent sidecar: try the next acceptable coding
		}
	}
	return null;
}

/**
 * Serve one file, preferring a precompressed sidecar when the client accepts
 * it and this build has one. The body is streamed straight from disk
 * (`Bun.file`) so the encoded chunk never enters the JS heap.
 */
function fileResponse(req: Request, target: string, extension: string, immutable: boolean): Response {
	const common = headersFor(extension, immutable);
	const encoded = negotiateEncoding(req, target);
	if (encoded) {
		return new Response(req.method === "HEAD" ? null : Bun.file(encoded.file), {
			headers: {
				...common,
				"content-encoding": encoded.coding,
				"content-length": String(encoded.size),
			},
		});
	}
	const size = fs.statSync(target).size;
	return new Response(req.method === "HEAD" ? null : Bun.file(target), {
		headers: { ...common, "content-length": String(size) },
	});
}

/**
 * The Resume/Team/Rooms/IM/Models/Board/Plugins/Settings/Remote client route a
 * request names, or `null` for another path.
 *
 * `/zeta-pages/*` is the mounted bundle path; `/home`, `/resume`, `/team`,
 * `/rooms`, `/im`, `/models`, `/board`, `/plugins`, `/settings` and `/remote` are the
 * direct entries; `/pages/*` is the ADR-0101 stable alias.
 * Trailing slashes collapse to the same client route, and the bundle's
 * `/assets/*` files are returned with the mount stripped.
 */
export function resolvePagesSurfacePath(pathname: string): string | null {
	const route = (suffix: string): string | null => {
		const normalized = `/${suffix.replace(/^\/+|\/+$/g, "")}`;
		if (normalized === "/") return "/home";
		return PAGES_DIRECT_ENTRY_PATHS[normalized] === true ? normalized : null;
	};
	const direct = pathname.replace(/\/+$/, "") || "/";
	if (direct === "/") return "/home";
	if (PAGES_DIRECT_ENTRY_PATHS[direct] === true) return direct;
	// The bundle's Vite base is `/zeta-pages/`, so hashed assets arrive under
	// that prefix. Strip the mount and serve them from the pages build; without
	// this the HTML boots but every asset URL falls through to the Pages build.
	if (pathname.startsWith("/zeta-pages/assets/")) return pathname.slice("/zeta-pages".length);
	if (pathname.startsWith("/pages/assets/")) return pathname.slice("/pages".length);
	if (pathname === "/pages" || pathname.startsWith("/pages/")) return route(pathname.slice("/pages".length));
	if (pathname === "/zeta-pages" || pathname.startsWith("/zeta-pages/"))
		return route(pathname.slice("/zeta-pages".length));
	return null;
}

/**
 * Answer one fallback-pages request from `dir`.
 *
 * Only `GET`/`HEAD` are served. A path that resolves to a real file is served
 * as that file; anything else is the single-page entry (`index.html`) so a
 * deep link such as `/settings` boots the app instead of 404ing. A request
 * that *looks* like an asset (`/assets/…`, or any path with an extension) and
 * is missing is a 404 — a broken bundle reference must not silently become
 * HTML.
 */
export async function servePagesWebApp(req: Request, dir: string): Promise<Response> {
	if (req.method !== "GET" && req.method !== "HEAD") {
		return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
	}
	const pathname = new URL(req.url).pathname;
	const target = resolveFile(dir, pathname);
	if (target) {
		const extension = path.extname(target).toLowerCase();
		try {
			const stat = fs.statSync(target);
			if (stat.isFile()) return fileResponse(req, target, extension, pathname.startsWith("/assets/"));
		} catch {
			// missing: fall through to the entry or the 404 below
		}
	}
	const looksLikeAsset = pathname.startsWith("/assets/") || path.extname(pathname) !== "";
	if (looksLikeAsset) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
	const entry = path.join(dir, "index.html");
	return fileResponse(req, entry, ".html", false);
}
