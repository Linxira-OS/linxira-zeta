/**
 * Serve endpoint identity for pairing (ADR-0201 S2).
 *
 * A direct-HTTPS serve endpoint is identified by the SHA-256 digest of its TLS
 * certificate's SubjectPublicKeyInfo. The digest is shown in the pairing QR and
 * response so a phone can pin the endpoint, and it is recorded with the device
 * it paired. Only the certificate is read; the private key never leaves its
 * configured path and is never parsed here.
 *
 * Plain HTTP / loopback endpoints have no TLS identity, and a reverse proxy or
 * tunnel that terminates TLS elsewhere is not the endpoint we can attest. Both
 * cases return `fingerprint: null` with a reason, and pairing still works —
 * omission is explicit rather than silently claiming an identity.
 */

import { createHash, X509Certificate } from "node:crypto";
import * as fs from "node:fs/promises";
import type { WebConfigData } from "../../config/web-config";
import { normalizeSpkiFingerprint } from "../../remote/fingerprint";
import type { ServeTlsPaths } from "../serve-access";

/** Why a pairing display/payload carries no endpoint fingerprint. */
export type EndpointFingerprintUnavailableReason = "no_tls" | "proxy_unverified" | "certificate_unreadable";

export interface ServeEndpointIdentity {
	/** Canonical `sha256:<64 hex>`, or null when this endpoint cannot be pinned. */
	readonly fingerprint: string | null;
	/** Null only when `fingerprint` is present. */
	readonly reason: EndpointFingerprintUnavailableReason | null;
}

/**
 * TLS paths the running listener actually uses. `--tls-cert/--tls-key` and
 * `ZETA_SERVE_TLS_CERT/KEY` never enter `web.yml`, so the pairing surface
 * cannot resolve them from config alone; `ZetaServer.start` records them here.
 */
let activeTls: ServeTlsPaths | null = null;

/** Record (or clear) the TLS paths of the active listener. */
export function setActiveServeTls(paths: ServeTlsPaths | null): void {
	activeTls = paths;
}

/** The recorded listener TLS paths (`null` for plaintext HTTP). */
export function activeServeTls(): ServeTlsPaths | null {
	return activeTls;
}

/**
 * SPKI SHA-256 of one PEM certificate (chain order: the first certificate is
 * the leaf). Throws when the PEM cannot be parsed; callers turn that into an
 * explicit "unavailable" reason instead of a partial identity.
 */
export function spkiFingerprintFromCertificatePem(pem: string): string {
	const certificate = new X509Certificate(pem);
	const der = certificate.publicKey.export({ type: "spki", format: "der" });
	if (!Buffer.isBuffer(der)) throw new Error("certificate public key is not exportable as DER");
	return normalizeSpkiFingerprint(`sha256:${createHash("sha256").update(der).digest("hex")}`);
}

/** {@link spkiFingerprintFromCertificatePem} for a certificate file on disk. */
export async function spkiFingerprintFromCertificateFile(certPath: string): Promise<string> {
	return spkiFingerprintFromCertificatePem(await fs.readFile(certPath, "utf8"));
}

/**
 * Resolve the identity this serve endpoint can honestly display at pairing.
 *
 * `tls` wins (the listener's resolved paths); otherwise `remote.tls` from
 * `web.yml` is used, which matches the exposure resolver's fallback chain.
 * A forwarded request is always "unverified proxy": the socket's certificate
 * does not describe the TLS boundary the phone is actually talking to.
 */
export async function resolveServeEndpointIdentity(
	input: {
		config?: WebConfigData;
		tls?: ServeTlsPaths | null;
		forwarded?: boolean;
	} = {},
): Promise<ServeEndpointIdentity> {
	if (input.forwarded === true) return { fingerprint: null, reason: "proxy_unverified" };
	const configured = input.config?.remote.tls;
	const tls =
		input.tls ??
		activeTls ??
		(configured?.cert && configured.key ? { cert: configured.cert, key: configured.key } : null);
	if (tls === null) return { fingerprint: null, reason: "no_tls" };
	try {
		return { fingerprint: await spkiFingerprintFromCertificateFile(tls.cert), reason: null };
	} catch {
		return { fingerprint: null, reason: "certificate_unreadable" };
	}
}
