/**
 * TLS SPKI SHA-256 fingerprint canonicalization (ADR-0201).
 *
 * A serve endpoint is identified by the SHA-256 hash of its TLS certificate's
 * SubjectPublicKeyInfo. Operators copy that value from `openssl s_client`,
 * `openssl x509 -pubkey | openssl pkey -pubin -outform DER | sha256sum`, or a
 * certificate-pinning display, so the same digest arrives in one of three
 * common spellings. Registration and future pairing accept all of them and
 * persist/display exactly one canonical form: `sha256:<64 lowercase hex>`.
 */

/** Human-facing list of accepted inputs, shared by every error message. */
export const SPKI_FINGERPRINT_FORMS = "sha256:<64 hex>, SHA256:<base64>, or sha256/<base64>";

const PREFIX_PATTERN = /^sha256([:/])(.*)$/i;
const HEX_PATTERN = /^[0-9a-f]{64}$/i;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Decode a standard base64 SHA-256 digest. Returns `undefined` unless the
 * text is a canonical encoding of exactly 32 bytes, so junk near-misses do
 * not silently become a different endpoint identity.
 */
function decodeSpkiBase64(text: string): Buffer | undefined {
	if (!BASE64_PATTERN.test(text)) return undefined;
	const unpadded = text.replace(/=+$/, "");
	if (unpadded.length % 4 === 1) return undefined;
	const padded = unpadded.padEnd(Math.ceil(unpadded.length / 4) * 4, "=");
	const bytes = Buffer.from(padded, "base64");
	if (bytes.length !== 32) return undefined;
	if (bytes.toString("base64").replace(/=+$/, "") !== unpadded) return undefined;
	return bytes;
}

function invalid(value: string, reason: string): Error {
	return new Error(`Invalid TLS fingerprint "${value}": ${reason}. Expected ${SPKI_FINGERPRINT_FORMS}.`);
}

/**
 * Normalize a TLS SPKI SHA-256 fingerprint to its canonical stored form.
 *
 * @throws Error when the value is not a SHA-256 digest in one of the accepted
 * spellings; the message names the accepted forms.
 */
export function normalizeSpkiFingerprint(value: string): string {
	const raw = value.trim();
	const match = PREFIX_PATTERN.exec(raw);
	if (!match) throw invalid(value, "missing the sha256 prefix");
	const body = match[2]!.trim();
	if (!body) throw invalid(value, "the digest is empty");
	if (HEX_PATTERN.test(body)) return `sha256:${body.toLowerCase()}`;
	const bytes = decodeSpkiBase64(body);
	if (!bytes) throw invalid(value, "the base64 value is not a 32-byte SHA-256 digest");
	return `sha256:${bytes.toString("hex")}`;
}
