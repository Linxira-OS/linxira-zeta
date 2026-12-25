/**
 * Phone pairing: one payload that carries both the served origin and the
 * remote token, rendered as a QR the settings panel can display.
 *
 * The payload is a URL with the token in the fragment
 * (`https://host:port/#zeta-token=…`). A fragment is never sent to the server
 * and never lands in proxy logs, and the web UI consumes it on boot into
 * `localStorage` (see `web-ui/lib/pairing.ts`), so scanning a code is the whole
 * pairing flow. The QR encoder is the dependency-free one the TUI already uses
 * for `/collab` join codes.
 */

import type { NetworkInterfaceInfo } from "node:os";
import { networkInterfaces } from "node:os";
import { QrCode } from "@linxiraos/pi-tui/chrome/qrcode";
import type { WebConfigData } from "../config/web-config";
import { normalizeSpkiFingerprint } from "../remote/fingerprint";

/**
 * Fragment parameter carrying the one-time pairing **code**.
 *
 * The code (not the machine token) is what a scanned link carries: it is
 * single-use, expires in 60 s, and only mints the device that scans it. The
 * machine token never appears in a URL.
 */
export const PAIRING_CODE_FRAGMENT_KEY = "zeta-pair";

/**
 * Fragment parameter carrying the serve endpoint's TLS SPKI fingerprint
 * (ADR-0201 S2). It is observation/pinning metadata, never a secret: the
 * phone may compare it with the value printed by the settings panel and can
 * send it back with `POST /api/v1/pair` so the server refuses a substitution.
 */
export const PAIRING_FINGERPRINT_FRAGMENT_KEY = "zeta-fingerprint";

/**
 * Legacy fragment key that carried the machine token. It is still **parsed** so
 * an operator can tell an old link apart, but nothing builds or consumes it.
 */
export const PAIRING_FRAGMENT_KEY = "zeta-token";

export interface PairingPayloadOptions {
	/** Base origin the phone should open, e.g. `https://zeta.example.com:43141`. */
	url: string;
	token: string;
}

/** Build the scanned payload; throws on a missing token or non-HTTP base. */
export function buildPairingPayload({ url, token }: PairingPayloadOptions): string {
	const trimmedToken = token.trim();
	if (trimmedToken === "") throw new Error("Cannot build a pairing payload without a remote token");
	let base: URL;
	try {
		base = new URL(url.trim());
	} catch {
		throw new Error(`Invalid pairing URL: ${url}`);
	}
	if (base.protocol !== "http:" && base.protocol !== "https:") {
		throw new Error(`Pairing URL must be http(s): ${url}`);
	}
	base.hash = "";
	base.search = "";
	return `${base.origin}${base.pathname.replace(/\/+$/, "")}/#${PAIRING_FRAGMENT_KEY}=${encodeURIComponent(trimmedToken)}`;
}

export interface ParsedPairingPayload {
	/** Origin (plus any base path) the phone should load. */
	url: string;
	/** Machine token from a legacy link, when one was supplied. */
	token?: string;
	/** One-time pairing code from a current link. */
	code?: string;
	/** Canonical endpoint pin carried by the link, when it was valid. */
	endpointFingerprint?: string;
}

/**
 * Build the payload a phone scans: origin + one-time code in the fragment,
 * plus the serve endpoint's TLS fingerprint when one is available (ADR-0201 S2).
 *
 * The fragment is never sent to the server and never lands in proxy logs. A
 * folded/normalized code is rejected because the code is compared verbatim.
 */
export function buildPairPayload({
	url,
	code,
	endpointFingerprint,
}: {
	url: string;
	code: string;
	endpointFingerprint?: string | null;
}): string {
	const trimmed = code.trim();
	if (trimmed === "") throw new Error("Cannot build a pairing payload without a pairing code");
	let base: URL;
	try {
		base = new URL(url.trim());
	} catch {
		throw new Error(`Invalid pairing URL: ${url}`);
	}
	if (base.protocol !== "http:" && base.protocol !== "https:") {
		throw new Error(`Pairing URL must be http(s): ${url}`);
	}
	base.hash = "";
	base.search = "";
	const rawFingerprint = (endpointFingerprint ?? "").trim();
	const fingerprint = rawFingerprint === "" ? undefined : normalizeSpkiFingerprint(rawFingerprint);
	const fragment = `${PAIRING_CODE_FRAGMENT_KEY}=${encodeURIComponent(trimmed)}${
		fingerprint === undefined ? "" : `&${PAIRING_FINGERPRINT_FRAGMENT_KEY}=${encodeURIComponent(fingerprint)}`
	}`;
	return `${base.origin}${base.pathname.replace(/\/+$/, "")}/#${fragment}`;
}

/** Inverse of {@link buildPairingPayload}; `null` for anything else. */
export function parsePairingPayload(payload: string): ParsedPairingPayload | null {
	let parsed: URL;
	try {
		parsed = new URL(payload.trim());
	} catch {
		return null;
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
	const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ""));
	const code = fragment.get(PAIRING_CODE_FRAGMENT_KEY)?.trim() ?? "";
	const token = fragment.get(PAIRING_FRAGMENT_KEY)?.trim() ?? "";
	if (code === "" && token === "") return null;
	const rawFingerprint = fragment.get(PAIRING_FINGERPRINT_FRAGMENT_KEY)?.trim() ?? "";
	let endpointFingerprint: string | undefined;
	if (rawFingerprint !== "") {
		try {
			endpointFingerprint = normalizeSpkiFingerprint(rawFingerprint);
		} catch {
			// A tampered/invalid pin is ignored; the pairing panel uses the
			// server-computed value, and the server re-checks a supplied pin.
			endpointFingerprint = undefined;
		}
	}
	const url = `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
	return {
		url,
		...(code !== "" ? { code } : {}),
		...(token !== "" ? { token } : {}),
		...(endpointFingerprint !== undefined ? { endpointFingerprint } : {}),
	};
}

/**
 * Render a payload as a self-contained SVG QR symbol. Settings panels drop the
 * markup into their own container; there is no script or external reference in
 * it, and module coordinates are integers so the browser can scale it crisply.
 * Throws when the payload does not fit a version-40 symbol.
 */
export function renderQrSvg(payload: string, options: { margin?: number; label?: string } = {}): string {
	const qr = QrCode.encodeText(payload, "M");
	const margin = Math.max(0, Math.trunc(options.margin ?? 4));
	const size = qr.size + margin * 2;
	const segments: string[] = [];
	for (let y = 0; y < qr.size; y++) {
		for (let x = 0; x < qr.size; x++) {
			if (qr.module(x, y)) segments.push(`M${x + margin} ${y + margin}h1v1h-1z`);
		}
	}
	return [
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="${options.label ?? "QR code"}" shape-rendering="crispEdges">`,
		`<rect width="${size}" height="${size}" fill="#ffffff"/>`,
		`<path fill="#111827" d="${segments.join("")}"/>`,
		"</svg>",
	].join("");
}

/** QR for a pairing payload (code), with the label the settings panel shows. */
export function renderPairingQrSvg(payload: string, options: { margin?: number } = {}): string {
	return renderQrSvg(payload, { ...options, label: "Zeta pairing code" });
}

/** First non-internal IPv4 address — the LAN address a phone can dial. */
export function firstLanAddress(interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces()): string | null {
	for (const entries of Object.values(interfaces)) {
		for (const entry of entries ?? []) {
			if (!entry.internal && entry.family === "IPv4" && entry.address !== "") return entry.address;
		}
	}
	return null;
}

/**
 * Pick the origin the QR should carry, most specific first:
 * 1. an explicit `url` (the settings panel asks the server to derive it, but a
 *    reverse-proxy user can override);
 * 2. `remote.publicUrl` from web.yml (proxy / tunnel / stable hostname);
 * 3. the request's own origin when it is not loopback (the phone is already
 *    using the reachable URL);
 * 4. the machine's first LAN IPv4 with the request's port;
 * 5. the request origin (last resort: useful only for same-machine pairing).
 */
export function resolvePairingBaseUrl(input: {
	requestUrl: string;
	config?: WebConfigData;
	explicitUrl?: string | null;
	lanAddress?: string | null;
}): string {
	const request = new URL(input.requestUrl);
	if (input.explicitUrl) return input.explicitUrl.trim();
	const configured = input.config?.remote?.publicUrl?.trim();
	if (configured) return configured;
	const requestHost = request.hostname;
	if (requestHost !== "127.0.0.1" && requestHost !== "localhost" && requestHost !== "::1" && requestHost !== "[::1]") {
		return `${request.origin}`;
	}
	// `undefined` asks for probe; explicit `null` means "no LAN address".
	const lan = input.lanAddress === undefined ? firstLanAddress() : input.lanAddress;
	if (lan) return `${request.protocol}//${lan}${request.port ? `:${request.port}` : ""}`;
	return `${request.origin}`;
}
