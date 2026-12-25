/**
 * ADR-0201 S2a: serve endpoint identity in pairing.
 *
 * The pairing display/payload carries the listener's own TLS SPKI SHA-256 so a
 * phone can pin it; the device record keeps it; a supplied pin that does not
 * match the live endpoint is refused without spending the one-time code. A
 * plaintext or proxy-terminated endpoint omits the pin and says why.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests } from "@linxiraos/pi-utils";
import { setActiveServeTls, spkiFingerprintFromCertificatePem } from "../../src/server/auth/endpoint-identity";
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
/** Computed independently: openssl x509 -pubkey | openssl pkey -pubin -outform DER | sha256sum. */
const EXPECTED = "sha256:14046dc080d574ef2c674a396dda9da70aff751d253e63c4c6fba0c2c53d306c";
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

function testOperations(): PagesOperations {
	return new PagesOperations([
		{
			id: "test",
			queries: { "environment.get": async (input: unknown) => ({ received: input }) },
		},
	] as unknown as PagesFamily[]);
}

function pairRequest(host: PagesHost, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
	return host.handle(
		new Request("http://127.0.0.1:43143/api/v1/pair", {
			method: "POST",
			headers: { "content-type": "application/json", ...headers },
			body: JSON.stringify(body),
		}),
		"127.0.0.1",
	);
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
	setActiveServeTls(null);
});

afterEach(() => {
	setActiveServeTls(null);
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
		const pem = fs.readFileSync(CERT_PATH, "utf8");
		expect(spkiFingerprintFromCertificatePem(pem)).toBe(EXPECTED);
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
	test("includes the listener fingerprint only when TLS is configured", async () => {
		setActiveServeTls({ cert: CERT_PATH, key: "unused-by-fingerprint" });
		const response = await handleRemotePairingGet(
			new Request("http://127.0.0.1:43143/api/remote/pairing"),
			"127.0.0.1",
			{ kind: "local" },
		);
		expect(response.status).toBe(200);
		const body = (await response.json()) as Record<string, unknown>;
		expect(body.endpointFingerprint).toBe(EXPECTED);
		expect(body.endpointFingerprintReason).toBeNull();
		expect(parsePairingPayload(String(body.payload))?.endpointFingerprint).toBe(EXPECTED);
	});

	test("omits the fingerprint for plain HTTP and says why", async () => {
		const response = await handleRemotePairingGet(
			new Request("http://127.0.0.1:43143/api/remote/pairing"),
			"127.0.0.1",
			{ kind: "local" },
		);
		const body = (await response.json()) as Record<string, unknown>;
		expect(body.endpointFingerprint).toBeNull();
		expect(body.endpointFingerprintReason).toBe("no_tls");
		expect(parsePairingPayload(String(body.payload))?.endpointFingerprint).toBeUndefined();
	});

	test("omits the fingerprint behind a forwarding proxy", async () => {
		setActiveServeTls({ cert: CERT_PATH, key: "unused-by-fingerprint" });
		const response = await handleRemotePairingGet(
			new Request("https://zeta.example/api/remote/pairing", {
				headers: { "x-forwarded-for": "198.51.100.9" },
			}),
			"198.51.100.9",
			{ kind: "machine" },
		);
		const body = (await response.json()) as Record<string, unknown>;
		expect(body.endpointFingerprint).toBeNull();
		expect(body.endpointFingerprintReason).toBe("proxy_unverified");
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
		setActiveServeTls({ cert: CERT_PATH, key: "unused-by-fingerprint" });
		const host = new PagesHost(testOperations());
		const response = await pairRequest(host, { code: host.pairingCode, device: { label: "phone" } });
		expect(response.status).toBe(200);
		const body = (await response.json()) as { device: { id: string; endpointFingerprint?: string } };
		expect(body.device.endpointFingerprint).toBe(EXPECTED);

		const stored = await new DeviceRegistry(path.join(agentDir, "auth", "devices.json")).get(body.device.id);
		expect(stored?.endpointFingerprint).toBe(EXPECTED);
	});

	test("refuses a substituted pin without spending the pairing code", async () => {
		setActiveServeTls({ cert: CERT_PATH, key: "unused-by-fingerprint" });
		const host = new PagesHost(testOperations());
		const code = host.pairingCode;

		const tampered = await pairRequest(host, { code, device: { endpointFingerprint: OTHER } });
		expect(tampered.status).toBe(409);
		expect(await tampered.json()).toMatchObject({ error: "endpoint_fingerprint_mismatch" });

		const valid = await pairRequest(host, { code, device: { endpointFingerprint: EXPECTED } });
		expect(valid.status).toBe(200);
		expect(await valid.json()).toMatchObject({ device: { endpointFingerprint: EXPECTED } });
	});

	test("refuses a pin when the endpoint has no TLS identity, then pairs without one", async () => {
		const host = new PagesHost(testOperations());
		const code = host.pairingCode;

		const claimed = await pairRequest(host, { code, device: { endpointFingerprint: EXPECTED } });
		expect(claimed.status).toBe(409);
		expect(await claimed.json()).toMatchObject({ error: "endpoint_fingerprint_unavailable", reason: "no_tls" });

		const plain = await pairRequest(host, { code });
		expect(plain.status).toBe(200);
		const body = (await plain.json()) as { device: { endpointFingerprint?: string } };
		expect(body.device.endpointFingerprint).toBeUndefined();
	});
});
