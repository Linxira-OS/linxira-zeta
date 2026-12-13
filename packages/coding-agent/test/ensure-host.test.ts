import { describe, expect, it } from "bun:test";
import { VERSION } from "@linxiraos/pi-utils";
import { ensureHost, HostVersionConflictError } from "@linxiraos/zeta/backend/ensure-host";
import type { ControlResult } from "@linxiraos/zeta/backend/control";
import type { ServeRegistration } from "@linxiraos/zeta/server/serve-registry";
import type { ServeIdentity } from "@linxiraos/zeta/server/web-gateway/identity";

const OLD_VERSION = "0.0.1";

function identity(pid: number, version: string): ServeIdentity {
	return {
		app: "zeta",
		version,
		pid,
		startedAt: new Date().toISOString(),
		webUrl: "http://127.0.0.1:43141",
		statsUrl: "http://127.0.0.1:43147",
		gatewayUrl: "http://127.0.0.1:43143",
	};
}

function registration(pid: number, version: string): ServeRegistration {
	return {
		pid,
		version,
		webUrl: "http://127.0.0.1:43141",
		statsUrl: "http://127.0.0.1:43147",
		gatewayUrl: "http://127.0.0.1:43143",
		startedAt: new Date().toISOString(),
		cwd: "/repo",
	};
}

function harness(handoff: () => Promise<ControlResult>) {
	const restarts: unknown[] = [];
	const starts: unknown[] = [];
	return {
		restarts,
		starts,
		options: {
			cwd: "/repo",
			recover: true,
			registrations: () => [registration(100, OLD_VERSION)],
			probe: async () => identity(100, OLD_VERSION),
			isAlive: () => true,
			handoff: async () => handoff(),
			restart: async (target: unknown, options: unknown) => {
				restarts.push({ target, options });
				return { status: "failed", message: "restart unavailable" } as ControlResult;
			},
			start: async (input: unknown) => {
				starts.push(input);
				throw new Error("must not start a side-by-side backend");
			},
		},
	};
}

describe("ensureHost version skew", () => {
	it("a second TUI launch reuses the one same-version host", async () => {
		const h = harness(async () => {
			throw new Error("handoff must not run for the same version");
		});
		h.options.registrations = () => [registration(100, VERSION)];
		h.options.probe = async () => identity(100, VERSION);

		const result = await ensureHost(h.options as never);

		expect(result).toMatchObject({ action: "reused", pid: 100 });
		expect(h.restarts).toEqual([]);
		expect(h.starts).toEqual([]);
	});

	it("hands off an idle old host instead of killing it or starting beside it", async () => {
		const h = harness(async () => ({
			status: "ok",
			message: "handed off",
			newIdentity: identity(200, VERSION),
		}));

		const result = await ensureHost(h.options as never);

		expect(result).toMatchObject({ action: "reused", pid: 200 });
		expect(h.restarts).toEqual([]);
		expect(h.starts).toEqual([]);
	});

	it("uses a non-forced restart only when the handoff route is unavailable", async () => {
		const h = harness(async () => ({ status: "failed", message: "no handoff route" }));
		h.options.restart = async (target: unknown, options: unknown) => {
			h.restarts.push({ target, options });
			return { status: "ok", message: "restarted", newIdentity: identity(201, VERSION) } as ControlResult;
		};

		const result = await ensureHost(h.options as never);

		expect(result).toMatchObject({ action: "reused", pid: 201 });
		expect(h.restarts).toHaveLength(1);
		expect(h.starts).toEqual([]);
	});

	it("fails closed when the old host is busy", async () => {
		const h = harness(async () => ({
			status: "busy",
			reasons: ["turn"],
			workState: { idle: false, reasons: ["turn"], liveSessions: 1, busySessions: 1 },
		}));

		await expect(ensureHost(h.options as never)).rejects.toBeInstanceOf(HostVersionConflictError);
		expect(h.restarts).toEqual([]);
		expect(h.starts).toEqual([]);
	});
});
