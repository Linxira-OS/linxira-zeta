import { describe, expect, it } from "bun:test";
import { hostPortsFromEnv } from "../src/backend/ports";

describe("hostPortsFromEnv", () => {
	it("uses installed defaults when no port overrides are set", () => {
		expect(hostPortsFromEnv({})).toEqual({
			webPort: 43141,
			statsPort: 43147,
			gatewayPort: 43143,
		});
	});

	it("uses the dev profile port overrides", () => {
		expect(
			hostPortsFromEnv({
				ZETA_WEB_PORT: "44141",
				ZETA_STATS_PORT: "44147",
				ZETA_WEB_GATEWAY_PORT: "44143",
			}),
		).toEqual({
			webPort: 44141,
			statsPort: 44147,
			gatewayPort: 44143,
		});
	});

	it("rejects malformed or out-of-range ports instead of falling back to installed defaults", () => {
		expect(() => hostPortsFromEnv({ ZETA_WEB_PORT: "abc" })).toThrow(/ZETA_WEB_PORT/);
		expect(() => hostPortsFromEnv({ ZETA_STATS_PORT: "70000" })).toThrow(/ZETA_STATS_PORT/);
		expect(() => hostPortsFromEnv({ ZETA_WEB_GATEWAY_PORT: "0" })).toThrow(/ZETA_WEB_GATEWAY_PORT/);
	});
});
