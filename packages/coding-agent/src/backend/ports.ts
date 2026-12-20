/**
 * Host loopback ports with optional environment overrides.
 *
 * Installed defaults live in `@linxiraos/pi-utils` (`ports.ts`). The isolated
 * dev profile pins `ZETA_WEB_PORT`, `ZETA_STATS_PORT`, and
 * `ZETA_WEB_GATEWAY_PORT` so auto-start paths (`ensureHost`, `backend on`,
 * `daemon start`, `serve`) bind the dev port block while an installed Zeta is
 * still running.
 */
import { ZETA_GATEWAY_PORT, ZETA_STATS_PORT, ZETA_WEB_PORT } from "@linxiraos/pi-utils";

export interface HostPorts {
	readonly webPort: number;
	readonly statsPort: number;
	readonly gatewayPort: number;
}

function portFromEnv(name: string, raw: string | undefined, fallback: number): number {
	const value = raw?.trim();
	if (!value) return fallback;
	if (!/^\d+$/.test(value)) {
		throw new Error(`${name} must be an integer TCP port between 1 and 65535 (got ${JSON.stringify(raw)})`);
	}
	const port = Number(value);
	if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
		throw new Error(`${name} must be an integer TCP port between 1 and 65535 (got ${JSON.stringify(raw)})`);
	}
	return port;
}

/** Resolve host ports from the environment, falling back to the installed defaults. */
export function hostPortsFromEnv(env: NodeJS.ProcessEnv = process.env): HostPorts {
	return {
		webPort: portFromEnv("ZETA_WEB_PORT", env.ZETA_WEB_PORT, ZETA_WEB_PORT),
		statsPort: portFromEnv("ZETA_STATS_PORT", env.ZETA_STATS_PORT, ZETA_STATS_PORT),
		gatewayPort: portFromEnv("ZETA_WEB_GATEWAY_PORT", env.ZETA_WEB_GATEWAY_PORT, ZETA_GATEWAY_PORT),
	};
}
