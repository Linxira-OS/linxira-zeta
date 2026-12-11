import { afterEach, describe, expect, it, vi } from "bun:test";
import { ZETA_STATS_PORT } from "@linxiraos/pi-utils";
import * as statsCli from "../src/cli/stats-cli";
import Stats from "../src/commands/stats";
import * as themeService from "../src/ui/theme/service";
import { DEFAULT_STATS_DASHBOARD_PORT, parseStatsDashboardArgs } from "../src/slash-commands/helpers/stats-dashboard";

const TEST_CONFIG = { bin: "zetacode", version: "0.0.0-test", commands: new Map() };

afterEach(() => {
	vi.restoreAllMocks();
});

describe("stats dashboard host arguments", () => {
	it("forwards the real zetacode stats flags to the dashboard runner", async () => {
		vi.spyOn(themeService, "initTheme").mockImplementation(() => {});
		const runStatsCommand = vi.spyOn(statsCli, "runStatsCommand").mockResolvedValue();
		const command = new Stats(["--host", "::", "--port", "3850"], TEST_CONFIG);

		await command.run();

		expect(runStatsCommand).toHaveBeenCalledWith({
			port: 3850,
			host: "::",
			json: false,
			summary: false,
		});
	});

	it("keeps both dashboard entry points on the canonical Zeta stats port", () => {
		expect(Stats.flags.port.default).toBe(ZETA_STATS_PORT);
		expect(DEFAULT_STATS_DASHBOARD_PORT).toBe(ZETA_STATS_PORT);
	});

	it("keeps the slash command loopback-only unless a host is requested", () => {
		expect(parseStatsDashboardArgs("")).toEqual({ port: ZETA_STATS_PORT, host: "127.0.0.1" });
		expect(parseStatsDashboardArgs("--host 0.0.0.0")).toEqual({ port: ZETA_STATS_PORT, host: "0.0.0.0" });
	});
});
