import { describe, expect, it } from "bun:test";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils/temp";
import {
	AUTOSTART_DELAY_MINUTES,
	daemonStatus,
	planAutostart,
	resolveDaemonPaths,
	writeDaemonState,
	type DaemonAutostartStatus,
	type DaemonState,
} from "../../src/commands/daemon";

const autostart: DaemonAutostartStatus = {
	platform: "linux",
	supported: true,
	installed: true,
	enabled: true,
	active: false,
	path: "/tmp/daemon.timer",
	setting: true,
	installForm: "bundled",
};

function state(overrides: Partial<DaemonState> = {}): DaemonState {
	return {
		version: 1,
		instanceId: "instance-1",
		pid: 4242,
		startedAt: "2026-12-12T00:00:00.000Z",
		cwd: "/tmp/project",
		webPort: 43141,
		statsPort: 43147,
		gatewayPort: 43143,
		webUrl: "http://127.0.0.1:43141",
		statsUrl: "http://127.0.0.1:43147",
		gatewayUrl: "http://127.0.0.1:43143",
		logPath: "/tmp/daemon.log",
		cliVersion: "1.5.27",
		...overrides,
	};
}

describe("daemon supervisor", () => {
	it("reports a live recorded backend with its ports and version", async () => {
		using dir = TempDir.createSync("@zeta-daemon-status-");
		const paths = resolveDaemonPaths({ root: dir.join("run") });
		await writeDaemonState(paths.state, state());
		const status = await daemonStatus({
			paths,
			autostart,
			runtime: { isAlive: pid => pid === 4242, platform: "linux", readRegistry: () => null },
		});

		expect(status).toMatchObject({
			running: true,
			stale: false,
			pid: 4242,
			source: "daemon",
			cliVersion: "1.5.27",
			webPort: 43141,
			gatewayPort: 43143,
			statsPort: 43147,
		});
	});

	it("treats a dead recorded pid as stale instead of running", async () => {
		using dir = TempDir.createSync("@zeta-daemon-stale-");
		const paths = resolveDaemonPaths({ root: dir.join("run") });
		await writeDaemonState(paths.state, state());
		const status = await daemonStatus({
			paths,
			autostart,
			runtime: { isAlive: () => false, platform: "linux", readRegistry: () => null },
		});

		expect(status).toMatchObject({ running: false, stale: true, pid: 4242, source: null });
	});

	it("plans a systemd user timer and service that run the invoking CLI", () => {
		const plan = planAutostart({
			platform: "linux",
			installForm: "bundled",
			execPath: "/opt/zeta/zetacode",
			argv: [],
			homeDir: "/home/user",
			env: { XDG_CONFIG_HOME: "/home/user/.config" },
			ports: { webPort: 43141, statsPort: 43147, gatewayPort: 43143 },
		});

		expect(plan.supported).toBe(true);
		expect(plan.files).toHaveLength(2);
		const service = plan.files.find(file => file.path.endsWith(".service"))?.content ?? "";
		const timer = plan.files.find(file => file.path.endsWith(".timer"))?.content ?? "";
		expect(service).toContain("ExecStart=/opt/zeta/zetacode serve");
		expect(service).toContain("ExecCondition=/opt/zeta/zetacode daemon autostart-enabled");
		expect(timer).toContain(`OnBootSec=${AUTOSTART_DELAY_MINUTES}min`);
		expect(timer).toContain(`OnStartupSec=${AUTOSTART_DELAY_MINUTES}min`);
	});

	it("plans a Windows logon task with the current CLI and an autostart marker", () => {
		const plan = planAutostart({
			platform: "win32",
			installForm: "bundled",
			execPath: "C:\\Zeta\\zetacode.exe",
			argv: [],
			homeDir: "C:\\Users\\user",
			env: { LOCALAPPDATA: "C:\\Users\\user\\AppData\\Local", USERPROFILE: "C:\\Users\\user", USERNAME: "user" },
			ports: { webPort: 43141, statsPort: 43147, gatewayPort: 43143 },
		});

		expect(plan.supported).toBe(true);
		const xml = plan.files[0]?.content ?? "";
		expect(xml).toContain("<LogonTrigger>");
		expect(xml).toContain(`<Delay>PT${AUTOSTART_DELAY_MINUTES}M</Delay>`);
		expect(xml).toContain("<Command>C:\\Zeta\\zetacode.exe</Command>");
		expect(xml).toContain("serve --no-browser");
		expect(xml).toContain("--autostart");
	});

	it("refuses autostart for an npm/source install", () => {
		const plan = planAutostart({
			platform: "win32",
			installForm: "npm",
			execPath: "C:\\Zeta\\bun.exe",
			argv: [],
			homeDir: "C:\\Users\\user",
			env: { LOCALAPPDATA: "C:\\Users\\user\\AppData\\Local" },
		});

		expect(plan.supported).toBe(false);
		expect(plan.reason).toContain("bundled Zeta desktop app");
	});
});
