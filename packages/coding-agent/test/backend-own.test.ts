import { afterAll, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { VERSION } from "@linxiraos/pi-utils";
import { parseArgs } from "../src/cli/args";
import { backendAttachIntent, BackendAttachError, resolveStartupTransport } from "../src/backend/attach-intent";
import {
	allocateLoopbackPorts,
	gcOwnInstanceRoots,
	markSuperseded,
	ownHostEnv,
	ownInstanceLayout,
	ownServeCommand,
	readOwnRetireMarker,
	startOwnHost,
	supersedeOlderOwnInstances,
	type OwnPorts,
} from "../src/backend/own-host";
import type { ServeIdentity } from "../src/server/web-gateway/identity";

const tempRoots: string[] = [];

function tempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempRoots.push(dir);
	return dir;
}

afterAll(() => {
	for (const dir of tempRoots) fs.rmSync(dir, { recursive: true, force: true });
});

function identity(overrides: Partial<ServeIdentity> = {}): ServeIdentity {
	return {
		app: "zeta",
		version: VERSION,
		pid: 424242,
		startedAt: new Date().toISOString(),
		webUrl: "http://127.0.0.1:50001",
		statsUrl: "http://127.0.0.1:50002",
		gatewayUrl: "http://127.0.0.1:50003",
		...overrides,
	};
}

function target(overrides: Partial<ServeIdentity> = {}) {
	const id = identity(overrides);
	return { baseUrl: id.gatewayUrl ?? id.webUrl!, identity: id };
}

describe("--backend-own flag", () => {
	it("parses as an explicit backend launch", () => {
		const args = parseArgs(["--backend-own"]);
		expect(args.backendOwn).toBe(true);
		const intent = backendAttachIntent(args, [], { interactive: true, backendEnabled: false });
		expect(intent).toMatchObject({ own: true, explicit: true });
	});

	it("rejects the contradictory local/pinned flags", () => {
		expect(() => parseArgs(["--backend-own", "--standalone"])).toThrow("--standalone");
		expect(() => parseArgs(["--backend-own", "--backend-url", "http://127.0.0.1:1"])).toThrow("--backend-url");
	});
});

describe("own instance isolation", () => {
	it("relocates config, sessions, auth/state/cache, and registry", () => {
		const base = tempDir("own-env-");
		const env = ownHostEnv(ownInstanceLayout("abc", { ...process.env, ZETA_OWN_INSTANCE_BASE: base }), {
			...process.env,
			ZETA_OWN_INSTANCE_BASE: base,
			ZETA_PROFILE: "work",
			XDG_DATA_HOME: "/tmp/xdg-data",
			ZETA_BROWSER_CDP_URL: "http://127.0.0.1:9222",
			ZETA_MCP_SHARED: "1",
			PI_BROWSER_RELAY: "1",
		});
		expect(path.isAbsolute(env.ZETA_CONFIG_DIR!)).toBe(false);
		expect(path.resolve(os.homedir(), env.ZETA_CONFIG_DIR!)).toBe(path.join(base, "abc"));
		expect(env.ZETA_CODING_AGENT_DIR).toBe(path.join(base, "abc", "agent"));
		expect(env.ZETA_PROFILE).toBeUndefined();
		expect(env.XDG_DATA_HOME).toBeUndefined();
		expect(env.ZETA_BROWSER_CDP_URL).toBeUndefined();
		// IM/MCP/browser integrations are forced off, never inherited.
		expect(env.ZETA_MCP_SHARED).toBe("0");
		expect(env.PI_BROWSER_RELAY).toBe("0");
		// Registry stays the machine registry; only the per-pid record is used.
		expect(env.ZETA_SERVE_REGISTRY).toBeTruthy();
		expect(env.ZETA_SERVE_INSTANCE_DIR).toBeTruthy();
	});

	it("builds a loopback serve argv with explicit ports and channels off", () => {
		const base = tempDir("own-cmd-");
		const layout = ownInstanceLayout("cmd", { ...process.env, ZETA_OWN_INSTANCE_BASE: base });
		const ports: OwnPorts = { webPort: 50101, statsPort: 50102, gatewayPort: 50103 };
		const command = ownServeCommand(ports, layout, ["/bin/zetacode"]);
		expect(command.slice(0, 2)).toEqual(["/bin/zetacode", "serve"]);
		expect(command).toContain("--no-channels");
		expect(command).toContain("--host");
		expect(command[command.indexOf("--host") + 1]).toBe("127.0.0.1");
		for (const port of ["50101", "50102", "50103"]) expect(command).toContain(port);
		expect(command[command.indexOf("--own-instance") + 1]).toBe(layout.root);
	});
});

describe("startOwnHost", () => {
	it("starts one isolated process on unique free ports and never discovers", async () => {
		const base = tempDir("own-start-");
		const env = { ...process.env, ZETA_OWN_INSTANCE_BASE: base };
		const spawns: Array<{ command: string[]; env: NodeJS.ProcessEnv }> = [];
		let killed = false;
		const fakePid = 987_654;
		const host = await startOwnHost({
			env,
			registerCleanup: false,
			supersede: false,
			allocatePorts: async () => ({ webPort: 50201, statsPort: 50202, gatewayPort: 50203 }),
			spawn: async input => {
				spawns.push({ command: input.command, env: input.env });
				return {
					pid: fakePid,
					kill: () => {
						killed = true;
					},
					stderrTail: () => [],
				};
			},
			probe: async () => identity({ pid: fakePid, gatewayUrl: "http://127.0.0.1:50203" }),
			sleep: async () => undefined,
		});
		expect(host.action).toBe("started");
		expect(host.pid).toBe(fakePid);
		expect(host.gatewayUrl).toBe("http://127.0.0.1:50203");
		expect(spawns).toHaveLength(1);
		expect(spawns[0].command).toContain("--own-instance");
		expect(spawns[0].env.ZETA_CODING_AGENT_DIR).toBe(path.join(base, host.instance.id, "agent"));
		await host.stop();
		// The fake pid is not a real process, so teardown sends no signal.
		expect(killed).toBe(false);
	});
});

describe("two own instances", () => {
	it("get distinct ports, runtime roots, and registry records", async () => {
		const base = tempDir("own-two-");
		const env = { ...process.env, ZETA_OWN_INSTANCE_BASE: base };
		let nextPort = 51_000;
		let tick = 0;
		const pidByGateway = new Map<string, number>();
		const make = () =>
			startOwnHost({
				env,
				registerCleanup: false,
				supersede: false,
				now: () => 1_700_000_000_000 + tick++,
				allocatePorts: async () => {
					const ports = { webPort: nextPort++, statsPort: nextPort++, gatewayPort: nextPort++ };
					return ports;
				},
				spawn: async input => {
					const pid = 700_000 + tick;
					const gatewayPort = Number(input.command[input.command.indexOf("--gateway-port") + 1]);
					pidByGateway.set(`http://127.0.0.1:${gatewayPort}`, pid);
					return { pid, kill: () => undefined, stderrTail: () => [] };
				},
				probe: async url => {
					const pid = pidByGateway.get(url);
					return pid === undefined ? null : identity({ pid, gatewayUrl: url });
				},
			});
		const first = await make();
		const second = await make();
		expect(first.gatewayUrl).not.toBe(second.gatewayUrl);
		expect(first.instance.root).not.toBe(second.instance.root);
		expect(fs.existsSync(first.instance.metaPath)).toBe(true);
		expect(fs.existsSync(second.instance.metaPath)).toBe(true);
		const secondMeta = JSON.parse(fs.readFileSync(second.instance.metaPath, "utf8"));
		expect(secondMeta.pid).toBe(second.pid);
	});
});

describe("version coexistence", () => {
	it("an implicit backend launch starts its own backend instead of throwing", async () => {
		const old = target({ version: "0.0.1" });
		const ensureCalls: Array<{ cwd?: string; own?: boolean }> = [];
		const transport = await resolveStartupTransport({} as never, [], {
			interactive: true,
			backendEnabled: true,
			ensureHost: async options => {
				ensureCalls.push(options);
				return {
					pid: 31_337,
					webUrl: "http://127.0.0.1:51001",
					gatewayUrl: "http://127.0.0.1:51003",
					identity: identity({ pid: 31_337, version: VERSION, gatewayUrl: "http://127.0.0.1:51003" }),
				};
			},
			discoverAll: async () => [old],
			handoff: async () => false,
		});
		expect(ensureCalls).toEqual([{ cwd: process.cwd(), own: true }]);
		expect(transport.kind).toBe("backend");
		if (transport.kind === "backend") {
			expect(transport.target.backend.identity.pid).toBe(31_337);
			expect(transport.target.backend.identity.version).toBe(VERSION);
		}
	});

	it("uses a successful idle handoff instead of a side-by-side backend", async () => {
		const old = target({ version: "0.0.1" });
		const fresh = target({ pid: 44_444, version: VERSION });
		let call = 0;
		const transport = await resolveStartupTransport({} as never, [], {
			interactive: true,
			backendEnabled: true,
			ensureHost: async () => {
				throw new Error("must not start a side-by-side backend after a handoff");
			},
			discoverAll: async () => (call++ === 0 ? [old] : [fresh]),
			handoff: async ({ targets }) => targets[0]?.identity.version === "0.0.1",
		});
		expect(transport.kind).toBe("backend");
		if (transport.kind === "backend") expect(transport.target.backend.identity.pid).toBe(44_444);
	});

	it("replaces an idle wrong-version host when the handoff declines", async () => {
		const old = target({ version: "0.0.1" });
		const fresh = target({ pid: 45_555, version: VERSION });
		let discovered = 0;
		let recovered = 0;
		const transport = await resolveStartupTransport({} as never, [], {
			interactive: true,
			backendEnabled: true,
			ensureHost: async () => {
				throw new Error("must not start a side-by-side backend after recovery");
			},
			discoverAll: async () => (discovered++ === 0 ? [old] : [fresh]),
			handoff: async () => false,
			recoverHost: async ({ targets }) => {
				recovered += 1;
				return targets[0]?.identity.version === "0.0.1";
			},
		});
		expect(recovered).toBe(1);
		expect(transport.kind).toBe("backend");
		if (transport.kind === "backend") expect(transport.target.backend.identity.pid).toBe(45_555);
	});

	it("an explicit --attach still fails closed on a wrong version", async () => {
		await expect(
			resolveStartupTransport({ attach: true } as never, [], {
				interactive: true,
				backendEnabled: true,
				ensureHost: async () => ({ pid: 1, webUrl: "http://127.0.0.1:1", gatewayUrl: null }),
				discoverAll: async () => [target({ version: "0.0.1" })],
			}),
		).rejects.toMatchObject({ code: "version-mismatch" });
	});

	it("--backend-own never calls discovery", async () => {
		let discovered = false;
		const transport = await resolveStartupTransport({ backendOwn: true } as never, [], {
			interactive: true,
			backendEnabled: false,
			ensureHost: async options => {
				expect(options.own).toBe(true);
				return {
					pid: 55_555,
					webUrl: "http://127.0.0.1:52001",
					gatewayUrl: "http://127.0.0.1:52003",
					identity: identity({ pid: 55_555, gatewayUrl: "http://127.0.0.1:52003" }),
				};
			},
			discoverAll: async () => {
				discovered = true;
				return [target({ version: "0.0.1" })];
			},
		});
		expect(discovered).toBe(false);
		expect(transport.kind).toBe("backend");
	});
});

describe("supersede markers", () => {
	it("marks only older own instances and keeps their pid untouched", () => {
		const base = tempDir("own-supersede-");
		const instanceDir = path.join(base, "serve");
		fs.mkdirSync(instanceDir, { recursive: true });
		const oldRoot = path.join(base, "instances", "old");
		fs.mkdirSync(oldRoot, { recursive: true });
		const record = {
			pid: process.pid,
			webUrl: "http://127.0.0.1:60001",
			statsUrl: "",
			gatewayUrl: null,
			version: "0.0.1",
			startedAt: new Date().toISOString(),
			cwd: base,
			instanceRoot: oldRoot,
			own: true,
		};
		fs.writeFileSync(path.join(instanceDir, `${process.pid}.json`), JSON.stringify(record));
		supersedeOlderOwnInstances(process.pid + 1, {
			...process.env,
			ZETA_SERVE_INSTANCE_DIR: instanceDir,
		});
		const marker = readOwnRetireMarker(oldRoot);
		expect(marker?.byPid).toBe(process.pid + 1);
	});
});

describe("port allocation and GC", () => {
	it("returns three distinct loopback ports", async () => {
		const ports = await allocateLoopbackPorts();
		const values = [ports.webPort, ports.statsPort, ports.gatewayPort];
		expect(new Set(values).size).toBe(3);
		for (const port of values) expect(port).toBeGreaterThan(0);
	});

	it("drops dead, old instance roots", () => {
		const base = tempDir("own-gc-");
		const root = path.join(base, "dead");
		fs.mkdirSync(path.join(root, "agent"), { recursive: true });
		fs.writeFileSync(
			path.join(root, "meta.json"),
			JSON.stringify({ version: 1, pid: 900_000, startedAt: new Date(0).toISOString() }),
		);
		const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
		fs.utimesSync(root, old, old);
		gcOwnInstanceRoots({ ...process.env, ZETA_OWN_INSTANCE_BASE: base });
		expect(fs.existsSync(root)).toBe(false);
	});

	it("markSuperseded writes a TTL marker", () => {
		const base = tempDir("own-marker-");
		const root = path.join(base, "r");
		markSuperseded(root, 42, 1234);
		expect(readOwnRetireMarker(root)).toMatchObject({ byPid: 42, ttlMs: 1234 });
	});
});

describe("handoff errors", () => {
	it("BackendAttachError carries mismatch targets", async () => {
		const old = target({ version: "0.0.1" });
		const error = await resolveStartupTransport({ attach: true } as never, [], {
			interactive: true,
			backendEnabled: true,
			discoverAll: async () => [old],
		}).catch(e => e);
		expect(error).toBeInstanceOf(BackendAttachError);
		expect(error.targets?.[0]?.identity.pid).toBe(old.identity.pid);
	});
});
