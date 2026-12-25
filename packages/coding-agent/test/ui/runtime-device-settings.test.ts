/**
 * Focused UI/client coverage for the ADR-0201 S2 device surface:
 * the runtime settings page shows each device's recorded endpoint pin and
 * per-device 2FA policy, and the pairing view shows the pin or the reason it
 * is unavailable.
 */
import { describe, expect, test } from "bun:test";
import { RuntimeSettingsClient, type RuntimeDevice } from "../../src/modes/components/runtime-settings-client";
import {
	DEVICE_POLICY_CHOICES,
	devicePolicyLabel,
	endpointFingerprintReasonLabel,
	pairedDeviceRow,
} from "../../src/ui/overlays/settings/runtime-settings-view";

const PIN = "sha256:14046dc080d574ef2c674a396dda9da70aff751d253e63c4c6fba0c2c53d306c";

function device(overrides: Partial<RuntimeDevice> = {}): RuntimeDevice {
	return {
		id: "dev_phone",
		label: "Phone",
		scopes: ["read", "write"],
		revoked: false,
		twoFactor: "required",
		endpointFingerprint: PIN,
		...overrides,
	};
}

class StubRuntimeSettingsClient extends RuntimeSettingsClient {
	readonly calls: Array<{ path: string; method: string; body: unknown }> = [];

	constructor(
		private readonly rows: {
			inventory: Record<string, unknown>;
			pairing: Record<string, unknown>;
		},
	) {
		super({ baseUrl: "http://127.0.0.1:43141" });
	}

	override async request(path: string, method = "GET", body?: unknown): Promise<Record<string, unknown>> {
		this.calls.push({ path, method, body });
		if (path === "/api/remote/devices") return this.rows.inventory;
		if (path === "/api/remote/pairing") return this.rows.pairing;
		return { device: device({ twoFactor: "required" }) };
	}
}

describe("device settings rows", () => {
	test("shows the recorded pin, scopes and policy, and marks the current device", () => {
		const row = pairedDeviceRow(device(), "dev_phone");
		expect(row.label).toBe("Phone · this device");
		expect(row.hint).toContain(PIN);
		expect(row.hint).toContain("read+write");
		expect(row.control).toEqual({ k: "action", label: "Required for this device", act: "none" });
		expect(devicePolicyLabel("inherit")).toBe("Inherit global 2FA");
	});

	test("revoked devices stay listed with their pin and a revoke warning", () => {
		const row = pairedDeviceRow(device({ revoked: true, twoFactor: "inherit" }), null);
		expect(row.label).toBe("Phone");
		expect(row.hint).toContain(PIN);
		expect(row.warning).toContain("Revoked");
		expect(row.control).toEqual({ k: "action", label: "Revoked", act: "none" });
	});

	test("explains why a pairing response has no pin", () => {
		expect(endpointFingerprintReasonLabel(null)).toBe("Not available");
		expect(endpointFingerprintReasonLabel("no_tls")).toBe("No TLS on this listener");
		expect(endpointFingerprintReasonLabel("proxy_unverified")).toContain("Proxy");
		expect(endpointFingerprintReasonLabel("certificate_unreadable")).toContain("Certificate");
	});

	test("offers only inherit and required", () => {
		expect(DEVICE_POLICY_CHOICES.map(choice => choice.value)).toEqual(["inherit", "required"]);
	});
});

describe("runtime settings client device surface", () => {
	test("parses inventory policy/pin and sends the policy PUT", async () => {
		const client = new StubRuntimeSettingsClient({
			inventory: {
				devices: [
					{
						id: "dev_phone",
						label: "Phone",
						scopes: ["read", "write"],
						twoFactor: "required",
						endpointFingerprint: PIN,
						revokedAt: null,
					},
				],
				currentDeviceId: "dev_phone",
			},
			pairing: {
				code: "123456",
				payload: "https://127.0.0.1:43141/#zeta-pair=123456",
				expiresAt: "2026-12-25T00:01:00.000Z",
				endpointFingerprint: PIN,
				endpointFingerprintReason: null,
			},
		});

		const inventory = await client.deviceInventory();
		expect(inventory.currentDeviceId).toBe("dev_phone");
		expect(inventory.devices[0]).toMatchObject({ twoFactor: "required", endpointFingerprint: PIN });

		const pairing = await client.pairing();
		expect(pairing.endpointFingerprint).toBe(PIN);
		expect(pairing.endpointFingerprintReason).toBeNull();

		const updated = await client.setDeviceTwoFactor("dev_phone", "required");
		expect(updated.twoFactor).toBe("required");
		expect(client.calls.at(-1)).toEqual({
			path: "/api/remote/devices/dev_phone/two-factor",
			method: "PUT",
			body: { policy: "required" },
		});
	});
});
