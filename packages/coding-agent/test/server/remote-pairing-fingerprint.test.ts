/**
 * ADR-0201 S2a: serve endpoint identity in pairing.
 *
 * The pairing display/payload carries the listener's own TLS SPKI SHA-256 when,
 * and only when, the advertised origin is the listener itself and the request
 * was not forwarded. The device record keeps the pin; a supplied pin that does
 * not match the listener is refused without spending the one-time code. The pin
 * is display/record metadata in S2 — post-pair enforcement is a later step.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests } from "@linxiraos/pi-utils";
import {
	clearActiveServeListener,
	resolveServeEndpointIdentity,
	setActiveServeListener,
	spkiFingerprintFromCertificatePem,
} from "../../src/server/auth/endpoint-identity";
import { DeviceRegistry, setDeviceRegistryForTest } from "../../src/server/auth/device-registry";
import { setSessionStoreForTest } from "../../src/server/auth/session-store";
import { resetTwoFactorGrantsForTests } from "../../src/server/auth/two-factor-auth";
import { PagesHost, PagesOperations, type PagesFamily } from "../../src/server/pages-host";
import {
	PAIRING_CODE_FRAGMENT_KEY,
	PAIRING_FINGERPRINT_FRAGMENT_KEY,
	buildPairPayload,
	parsePairingPayload,
} from "../../src/server/pairing";
import { handleRemotePairingGet } from "../../src/server/web-gateway/pairing";
import { resetRemoteAccessForTests } from "../../src/server/web-gateway/remote-access";

const CERT_PATH = path.resolve(import.meta.dir, "../fixtures/tls/zeta-test-cert.pem");
const ROTATED_CERT_PATH = path.resolve(import.meta.dir, "../fixtures/tls/zeta-test-other-cert.pem");
/** Computed independently: openssl x509 -pubkey | openssl pkey -pubin -outform DER | sha256sum. */
const EXPECTED = "sha256:14046dc080d574ef2c674a396dda9da70aff751d253e63c4c6fba0c2c53d306c";
const ROTATED = "sha256:616b192616e4bae4f10a7f55694754b02973d289ebb8ea529e5b14f7d622f068";
const OTHER = `sha256:${"0".repeat(64)}`;

const previousEnv: Record<string, string | undefined> = {};
const ENV_KEYS = ["HOME", "USERPROFILE", "ZETA_CODING_AGENT_DIR", "ZETA_DEFAULT_WORKSPACE"];
let tempRoot = "";
let agentDir = "";

function setEnv(key: string, value: string | undefined): void {
	if (previousEnv[key] === undefined) delete process.env[key];
	else process.env[key] = previousEnv[key];
	if (value !== undefined) process.env[key] = value;
}

function recordListener(tls: "tls" | "plaintext", options: { host?: string; port?: number } = {}): void {
	setActiveServeListener({
		tls: tls === "tls" ? { cert: CERT_PATH, key: "unused-by-fingerprint" } : null,
		host: options.host ?? "127.0.0.1",
		port: options.port ?? 43143,
		scheme: tls === "tls" ? "https" : "http",
	});
}

function testOperations(): PagesOperations {
	return new PagesOperations([
		{
			id: "test",
			queries: { "environment.get": async (input: unknown) => ({ received: input }) },
		},
	] as unknown as PagesFamily[]);
}

function pairRequest(
	host: PagesHost,
	body: unknown,
	options: { url?: string; headers?: Record<string, string> } = {},
): Promise<Response> {
	return host.handle(
		new Request(options.url ?? "https://127.0.0.1:43143/api/v1/pair", {
			method: "POST",
			headers: { "content-type": "application/json", ...options.headers },
			body: JSON.stringify(body),
		}),
		"127.0.0.1",
	);
}

async function pairingDisplay(url: string, headers: Record<string, string> = {}): Promise<Record<string, unknown>> {
	const response = await handleRemotePairingGet(new Request(url, { headers }), "127.0.0.1", { kind: "local" });
	expect(response.status).toBe(200);
	return (await response.json()) as Record<string, unknown>;
}

beforeEach(() => {
	for (const key of ENV_KEYS) previousEnv[key] = process.env[key];
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-s2-pairing-"));
	agentDir = path.join(tempRoot, "home", ".zeta", "agent");
	fs.mkdirSync(agentDir, { recursive: true });
	process.env.HOME = path.join(tempRoot, "home");
	process.env.USERPROFILE = process.env.HOME;
	process.env.ZETA_CODING_AGENT_DIR = agentDir;
	process.env.ZETA_DEFAULT_WORKSPACE = path.join(tempRoot, "workspace");
	__resetDirsFromEnvForTests();
	setDeviceRegistryForTest(undefined);
	setSessionStoreForTest(undefined);
	resetTwoFactorGrantsForTests();
	resetRemoteAccessForTests();
	clearActiveServeListener();
});

afterEach(() => {
	clearActiveServeListener();
	setDeviceRegistryForTest(undefined);
	setSessionStoreForTest(undefined);
	resetTwoFactorGrantsForTests();
	resetRemoteAccessForTests();
	for (const key of ENV_KEYS) setEnv(key, undefined);
	__resetDirsFromEnvForTests();
	if (tempRoot) fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe("serve endpoint SPKI identity", () => {
	test("computes the canonical sha256:<hex> SPKI from a certificate", () => {
		expect(spkiFingerprintFromCertificatePem(fs.readFileSync(CERT_PATH, "utf8"))).toBe(EXPECTED);
		expect(spkiFingerprintFromCertificatePem(fs.readFileSync(ROTATED_CERT_PATH, "utf8"))).toBe(ROTATED);
	});

	test("an explicit plaintext listener means no_tls and never falls back", () => {
		expect(resolveServeEndpointIdentity({ tls: null })).toEqual({ fingerprint: null, reason: "no_tls" });
		expect(resolveServeEndpointIdentity({ tls: { cert: CERT_PATH, key: "unused" } })).toEqual({
			fingerprint: EXPECTED,
			reason: null,
		});
	});

	test("pairing payload carries the canonical pin and parses it back", () => {
		const base64 = Buffer.from(EXPECTED.slice("sha256:".length), "hex").toString("base64");
		const payload = buildPairPayload({
			url: "https://zeta.example:43141/",
			code: "123456",
			endpointFingerprint: `SHA256:${base64}`,
		});
		expect(payload).toBe(
			`https://zeta.example:43141/#${PAIRING_CODE_FRAGMENT_KEY}=123456&${PAIRING_FINGERPRINT_FRAGMENT_KEY}=${encodeURIComponent(EXPECTED)}`,
		);
		const parsed = parsePairingPayload(payload);
		expect(parsed?.code).toBe("123456");
		expect(parsed?.endpointFingerprint).toBe(EXPECTED);
	});

	test("a payload without a pin stays valid and an invalid pin is ignored", () => {
		const plain = buildPairPayload({ url: "http://127.0.0.1:43141", code: "abcdef" });
		expect(plain).not.toContain(PAIRING_FINGERPRINT_FRAGMENT_KEY);
		expect(parsePairingPayload(plain)).toMatchObject({ code: "abcdef", url: "http://127.0.0.1:43141" });

		const tampered = `${plain}&${PAIRING_FINGERPRINT_FRAGMENT_KEY}=${encodeURIComponent("sha256:not-a-digest")}`;
		expect(parsePairingPayload(tampered)?.endpointFingerprint).toBeUndefined();
	});
});

describe("pairing display", () => {
	test("includes the listener fingerprint only for its own origin", async () => {
		recordListener("tls");
		const body = await pairingDisplay("https://127.0.0.1:43143/api/remote/pairing?url=https://127.0.0.1:43143");
		expect(body.endpointFingerprint).toBe(EXPECTED);
		expect(body.endpointFingerprintReason).toBeNull();
		expect(parsePairingPayload(String(body.payload))?.endpointFingerprint).toBe(EXPECTED);
	});

	test("omits the fingerprint for plain HTTP, even when web.yml has TLS", async () => {
		fs.writeFileSync(
			path.join(agentDir, "web.yml"),
			`remote:\n  tls:\n    cert: ${JSON.stringify(CERT_PATH)}\n    key: "unused"\n`,
			"utf8",
		);
		recordListener("plaintext");
		const body = await pairingDisplay("http://127.0.0.1:43143/api/remote/pairing?url=http://127.0.0.1:43143");
		expect(body.endpointFingerprint).toBeNull();
		expect(body.endpointFingerprintReason).toBe("no_tls");
		expect(parsePairingPayload(String(body.payload))?.endpointFingerprint).toBeUndefined();
	});

	test("omits the fingerprint when the advertised origin is a proxy or override", async () => {
		recordListener("tls");
		fs.writeFileSync(path.join(agentDir, "web.yml"), "remote:\n  publicUrl: https://proxy.example\n", "utf8");
		const configured = await pairingDisplay("https://127.0.0.1:43143/api/remote/pairing");
		expect(configured.endpointFingerprint).toBeNull();
		expect(configured.endpointFingerprintReason).toBe("proxy_unverified");
		expect(parsePairingPayload(String(configured.payload))?.endpointFingerprint).toBeUndefined();

		const overridden = await pairingDisplay(
			"https://127.0.0.1:43143/api/remote/pairing?url=https%3A%2F%2Fproxy.example",
		);
		expect(overridden.endpointFingerprint).toBeNull();
		expect(overridden.endpointFingerprintReason).toBe("proxy_unverified");
		expect(parsePairingPayload(String(overridden.payload))?.endpointFingerprint).toBeUndefined();
	});

	test("omits the fingerprint behind a forwarding proxy", async () => {
		recordListener("tls");
		const body = await pairingDisplay("https://127.0.0.1:43143/api/remote/pairing", {
			"x-forwarded-for": "198.51.100.9",
		});
		expect(body.endpointFingerprint).toBeNull();
		expect(body.endpointFingerprintReason).toBe("proxy_unverified");
	});

	test("the recorded pin is the startup snapshot, not a later file rotation", async () => {
		const rotatedPath = path.join(tempRoot, "served-cert.pem");
		fs.copyFileSync(CERT_PATH, rotatedPath);
		setActiveServeListener({
			tls: { cert: rotatedPath, key: "unused" },
			host: "127.0.0.1",
			port: 43143,
			scheme: "https",
		});
		fs.copyFileSync(ROTATED_CERT_PATH, rotatedPath);
		expect(resolveServeEndpointIdentity({ origin: "https://127.0.0.1:43143" })).toEqual({
			fingerprint: EXPECTED,
			reason: null,
		});
	});
});

describe("device record endpoint pin", () => {
	test("round-trips a normalized fingerprint and defaults the policy to inherit", async () => {
		const filePath = path.join(tempRoot, "devices.json");
		const registry = new DeviceRegistry(filePath);
		const issued = await registry.issue({ label: "phone", endpointFingerprint: EXPECTED.toUpperCase() });
		expect(issued.device.endpointFingerprint).toBe(EXPECTED);
		expect(issued.device.twoFactor).toBe("inherit");

		const stored = JSON.parse(await fs.promises.readFile(filePath, "utf8")) as {
			devices: Array<Record<string, unknown>>;
		};
		expect(stored.devices[0]?.endpointFingerprint).toBe(EXPECTED);
		// `inherit` is implicit so an old reader sees the same file shape.
		expect(stored.devices[0]).not.toHaveProperty("twoFactor");

		const reread = await new DeviceRegistry(filePath).list();
		expect(reread[0]?.endpointFingerprint).toBe(EXPECTED);
		expect(reread[0]?.twoFactor).toBe("inherit");
	});
});

describe("pairing request pin verification", () => {
	test("records the live endpoint pin with the issued device", async () => {
		recordListener("tls");
		const host = new PagesHost(testOperations());
		const response = await pairRequest(host, { code: host.pairingCode, device: { label: "phone" } });
		expect(response.status).toBe(200);
		const body = (await response.json()) as { device: { id: string; endpointFingerprint?: string } };
		expect(body.device.endpointFingerprint).toBe(EXPECTED);

		const stored = await new DeviceRegistry(path.join(agentDir, "auth", "devices.json")).get(body.device.id);
		expect(stored?.endpointFingerprint).toBe(EXPECTED);
	});

	test("refuses a substituted pin without spending the pairing code", async () => {
		recordListener("tls");
		const host = new PagesHost(testOperations());
		const code = host.pairingCode;

		const tampered = await pairRequest(host, { code, device: { endpointFingerprint: OTHER } });
		expect(tampered.status).toBe(409);
		expect(await tampered.json()).toMatchObject({ error: "endpoint_fingerprint_mismatch" });

		const valid = await pairRequest(host, { code, device: { endpointFingerprint: EXPECTED } });
		expect(valid.status).toBe(200);
		expect(await valid.json()).toMatchObject({ device: { endpointFingerprint: EXPECTED } });
	});

	test("a malformed claimed pin is a 400 that leaves the code usable", async () => {
		recordListener("tls");
		const host = new PagesHost(testOperations());
		const code = host.pairingCode;

		const malformed = await pairRequest(host, { code, device: { endpointFingerprint: "sha256:not-a-digest" } });
		expect(malformed.status).toBe(400);
		expect(await malformed.json()).toMatchObject({ error: "endpoint_fingerprint_invalid" });

		const valid = await pairRequest(host, { code });
		expect(valid.status).toBe(200);
		expect(await valid.json()).toMatchObject({ device: { endpointFingerprint: EXPECTED } });
	});

	test("a forwarded pairing request records no pin and refuses a claimed one", async () => {
		recordListener("tls");
		const host = new PagesHost(testOperations());
		const code = host.pairingCode;

		const claimed = await pairRequest(
			host,
			{ code, device: { endpointFingerprint: EXPECTED } },
			{ headers: { "x-forwarded-for": "198.51.100.9" } },
		);
		expect(claimed.status).toBe(409);
		expect(await claimed.json()).toMatchObject({
			error: "endpoint_fingerprint_unavailable",
			reason: "proxy_unverified",
		});

		const plain = await pairRequest(host, { code }, { headers: { "x-forwarded-for": "198.51.100.9" } });
		expect(plain.status).toBe(200);
		const body = (await plain.json()) as { device: { endpointFingerprint?: string } };
		expect(body.device.endpointFingerprint).toBeUndefined();
	});

	test("refuses a pin when the listener is plaintext, then pairs without one", async () => {
		recordListener("plaintext");
		const host = new PagesHost(testOperations());
		const code = host.pairingCode;
		const url = "http://127.0.0.1:43143/api/v1/pair";

		const claimed = await pairRequest(host, { code, device: { endpointFingerprint: EXPECTED } }, { url });
		expect(claimed.status).toBe(409);
		expect(await claimed.json()).toMatchObject({ error: "endpoint_fingerprint_unavailable", reason: "no_tls" });

		const plain = await pairRequest(host, { code }, { url });
		expect(plain.status).toBe(200);
		const body = (await plain.json()) as { device: { endpointFingerprint?: string } };
		expect(body.device.endpointFingerprint).toBeUndefined();
	});
});
