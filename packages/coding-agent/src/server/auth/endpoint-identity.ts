/**
 * Serve endpoint identity for pairing (ADR-0201 S2).
 *
 * A direct-HTTPS serve endpoint is identified by the SHA-256 digest of its TLS
 * certificate's SubjectPublicKeyInfo. The digest is shown in the pairing QR and
 * response so a phone can pin the endpoint, and it is recorded with the device
 * it paired. Only the certificate is read; the private key never leaves its
 * configured path and is never parsed here.
 *
 * The pin must describe the certificate the listener actually serves, so the
 * listener snapshots its TLS material and local origins at startup. The
 * pairing surface never falls back to `remote.tls` from `web.yml`: that file is
 * writable at runtime and may describe a certificate the listener did not
 * load. A plaintext listener records `null` and reports `no_tls`; a request
 * whose advertised origin is not a listener origin is `proxy_unverified`.
 *
 * Enforcement after pairing is a later hardening step: S2 displays and records
 * the pin, and refuses a substituted pin at pair time.
 */

import { createHash, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import type { ServeTlsPaths } from "../serve-access";

/** Why a pairing display/payload carries no endpoint fingerprint. */
export type EndpointFingerprintUnavailableReason = "no_tls" | "proxy_unverified" | "certificate_unreadable";

export interface ServeEndpointIdentity {
	/** Canonical `sha256:<64 hex>`, or null when this endpoint cannot be pinned. */
	readonly fingerprint: string | null;
	/** Null only when `fingerprint` is present. */
	readonly reason: EndpointFingerprintUnavailableReason | null;
}

export interface ServeListener {
	/** `null` is a plaintext listener; the paths feed the TLS listener otherwise. */
	readonly tls: ServeTlsPaths | null;
	readonly host: string;
	readonly port: number;
	readonly scheme: "http" | "https";
}

interface RecordedListener {
	readonly scheme: "http" | "https";
	readonly port: number;
	/** Hostnames this listener answers on (configured host, loopback, local NICs). */
	readonly hosts: ReadonlySet<string>;
	/**
	 * Snapshot taken at listener startup. It is `undefined` when the listener is
	 * not yet known, `null` when it is plaintext, and the parsed identity otherwise.
	 */
	readonly identity: ServeEndpointIdentity | null;
}

let recorded: RecordedListener | null = null;

function normalizeHost(host: string): string {
	return host
		.trim()
		.replace(/^\[|\]$/g, "")
		.toLowerCase();
}

/** Whether a bind host is loopback (IPv4 127/8, localhost, IPv6 ::1). */
function isLoopbackHost(host: string): boolean {
	if (host === "localhost" || host === "::1") return true;
	const match = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(host);
	return match !== null && match.slice(1).every(part => Number(part) <= 255);
}

/** Hostnames the listener can legitimately answer on. */
function listenerHosts(host: string): ReadonlySet<string> {
	const hosts = new Set<string>();
	const normalized = normalizeHost(host);
	const wildcard = normalized === "0.0.0.0" || normalized === "::";
	if (wildcard) {
		for (const entries of Object.values(networkInterfaces())) {
			for (const entry of entries ?? []) hosts.add(normalizeHost(entry.address));
		}
	}
	if (wildcard || isLoopbackHost(normalized)) {
		hosts.add("127.0.0.1");
		hosts.add("localhost");
		hosts.add("::1");
	}
	if (!wildcard && normalized !== "") hosts.add(normalized);
	return hosts;
}

/** Effective port of an http(s) URL (`URL.port` is empty for scheme defaults). */
function effectivePort(url: URL): number {
	if (url.port !== "") return Number(url.port);
	return url.protocol === "https:" ? 443 : 80;
}

/**
 * SPKI SHA-256 of one PEM certificate (chain order: the first certificate is
 * the leaf). Throws when the PEM cannot be parsed; callers turn that into an
 * explicit "unavailable" reason instead of a partial identity.
 */
export function spkiFingerprintFromCertificatePem(pem: string): string {
	const certificate = new X509Certificate(pem);
	const der = certificate.publicKey.export({ type: "spki", format: "der" });
	const digest = createHash("sha256").update(der).digest("hex");
	return `sha256:${digest}`;
}

function snapshotTls(tls: ServeTlsPaths | null): ServeEndpointIdentity {
	if (tls === null) return { fingerprint: null, reason: "no_tls" };
	try {
		return { fingerprint: spkiFingerprintFromCertificatePem(readFileSync(tls.cert, "utf8")), reason: null };
	} catch {
		return { fingerprint: null, reason: "certificate_unreadable" };
	}
}

/**
 * Record the listener that is about to serve. The certificate is read and
 * hashed now, so a later in-place rotation cannot change the pin until the
 * listener restarts with the new material.
 */
export function setActiveServeListener(input: ServeListener): void {
	recorded = {
		scheme: input.scheme,
		port: input.port,
		hosts: listenerHosts(input.host),
		identity: snapshotTls(input.tls),
	};
}

/** Forget the recorded listener (shutdown/tests). */
export function clearActiveServeListener(): void {
	recorded = null;
}

/**
 * Whether an advertised origin is this listener's own origin: same scheme and
 * port, and a hostname the listener answers on. Proxy/tunnel origins and
 * explicit `?url=` overrides therefore do not receive a pin.
 */
export function listenerOwnsOrigin(origin: string): boolean {
	if (recorded === null) return false;
	let url: URL;
	try {
		url = new URL(origin);
	} catch {
		return false;
	}
	if (url.protocol !== `${recorded.scheme}:`) return false;
	if (effectivePort(url) !== recorded.port) return false;
	return recorded.hosts.has(normalizeHost(url.hostname));
}

/**
 * Resolve the identity this serve endpoint can honestly display at pairing.
 *
 * `tls` is an explicit override for tests/embeds (`null` means plaintext and
 * must not fall through to any recorded/config value). Otherwise the startup
 * snapshot is authoritative; no listener recorded means `no_tls` rather than
 * guessing from `web.yml`.
 */
export function resolveServeEndpointIdentity(
	input: { tls?: ServeTlsPaths | null; forwarded?: boolean; origin?: string } = {},
): ServeEndpointIdentity {
	if (input.forwarded === true) return { fingerprint: null, reason: "proxy_unverified" };
	if (input.origin !== undefined && !listenerOwnsOrigin(input.origin)) {
		return { fingerprint: null, reason: "proxy_unverified" };
	}
	if (input.tls !== undefined) return snapshotTls(input.tls);
	return recorded?.identity ?? { fingerprint: null, reason: "no_tls" };
}
