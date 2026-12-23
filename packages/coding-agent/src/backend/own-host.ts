/**
 * Own-backend host: the isolated mode behind `zetacode --backend-own`.
 *
 * Unlike {@link ensureHost}, this never scans, reuses, or attaches to a live
 * `zetacode serve`. Each launch owns exactly one `serve` process with:
 *
 * - three freshly allocated loopback ports (`--web-port/--gateway-port/
 *   --stats-port`), so an existing backend of any version keeps its ports;
 * - a per-instance runtime root (`<config root>/instances/<id>`) that carries
 *   its own registry, sessions, auth/state/cache, and logs — two instances
 *   cannot collide on a session store or a SQLite database;
 * - IM channels, the daemon-shared MCP pool, and the browser relay forced off;
 * - a loopback-only web bind (`--host 127.0.0.1`).
 *
 * The registration is a unique per-pid record in the machine registry
 * (`serve/<pid>.json`); the compatibility `serve.json` pointer is left alone so
 * an older backend's discovery record is never rewritten. The process is
 * killed on this CLI's exit, and the instance root plus registry record are
 * removed only when they still describe this pid.
 */
import { spawnSync, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import {
	CLI_BIN_NAME,
	getBaseConfigRoot,
	VERSION,
	ZETA_GATEWAY_PORT,
	ZETA_STATS_PORT,
	ZETA_WEB_PORT,
} from "@linxiraos/pi-utils";
import { resolveCliInvocation } from "../commands/daemon";
import { spawnHostedProcess } from "./hosted-spawn";
import {
	clearServeRegistration,
	isPidAlive,
	probeServeIdentity,
	serveInstanceDir,
	serveRegistryPath,
	type ServeRegistration,
} from "../server/serve-registry";
import type { ServeIdentity } from "../server/web-gateway/identity";
import { withoutUpstreamPreloads } from "./child-env";

/** Directory under the config root that holds one runtime root per own instance. */
export const OWN_INSTANCE_DIR = "instances";
/** Marker a newer instance writes to ask an idle, superseded instance to retire. */
export const OWN_RETIRE_MARKER = "retire.json";
/** Instance metadata (ports, urls, pid, version). */
export const OWN_INSTANCE_META = "meta.json";
/** Serve log of an own instance. */
export const OWN_INSTANCE_LOG = "serve.log";
/** Marker identifying an instance as superseded by a newer version. */
export interface OwnRetireMarker {
	byPid: number;
	byVersion: string;
	at: string;
	/** How long the instance must stay idle before it exits. */
	ttlMs: number;
}

export interface OwnInstanceLayout {
	id: string;
	root: string;
	agentDir: string;
	metaPath: string;
	logPath: string;
	retirePath: string;
}

export interface OwnInstanceMeta {
	version: 1;
	id: string;
	pid: number;
	versionString: string;
	startedAt: string;
	cwd: string;
	webPort: number;
	statsPort: number;
	gatewayPort: number;
	webUrl: string;
	statsUrl: string;
	gatewayUrl: string;
}

export interface OwnPorts {
	webPort: number;
	statsPort: number;
	gatewayPort: number;
}

export interface OwnSpawnInput {
	command: string[];
	cwd: string;
	env: NodeJS.ProcessEnv;
}

/** Minimal child handle; tests inject their own. */
export interface OwnChild {
	pid: number;
	kill(signal?: NodeJS.Signals): void;
	/** Stderr tail collected for failure diagnostics. */
	stderrTail?(): string[];
}

export interface OwnHostOptions {
	cwd?: string;
	env?: NodeJS.ProcessEnv;
	/** Explicit CLI invocation for the spawned serve (tests/source runs). */
	cliInvocation?: string[];
	/** Readiness budget for the new instance to answer its identity probe. */
	timeoutMs?: number;
	/** Test seam: replace the live-registry probe. */
	probe?: typeof probeServeIdentity;
	/** Test seam: replace free-port allocation. */
	allocatePorts?: () => Promise<OwnPorts>;
	/** Test seam: replace process spawning. */
	spawn?: (input: OwnSpawnInput) => OwnChild | Promise<OwnChild>;
	sleep?: (ms: number) => Promise<unknown>;
	now?: () => number;
	/** Resolve a runtime root (tests point this at a temp dir). */
	instanceRoot?: (id: string) => string;
	/** Register the exit cleanup hook (default true). */
	registerCleanup?: boolean;
	/** Mark older own instances of another version as superseded (default true). */
	supersede?: boolean;
}

export interface OwnHostResult {
	action: "started";
	pid: number;
	webUrl: string;
	gatewayUrl: string;
	statsUrl: string | null;
	identity: ServeIdentity;
	instance: OwnInstanceLayout;
	/** Stop only this instance's process and registration records. */
	stop(): Promise<void>;
}

/** `<config root>/instances/<id>` — profile-independent on purpose. */
export function ownInstanceRoot(id: string, env: NodeJS.ProcessEnv = process.env): string {
	const base = env.ZETA_OWN_INSTANCE_BASE?.trim() || path.join(getBaseConfigRoot(), OWN_INSTANCE_DIR);
	return path.resolve(base, id);
}

export function ownInstanceId(now: number = Date.now(), pid: number = process.pid): string {
	return `${now.toString(36)}-${pid.toString(36)}`;
}

/** Every path one own instance writes. */
export function ownInstanceLayout(id: string, env: NodeJS.ProcessEnv = process.env): OwnInstanceLayout {
	const root = ownInstanceRoot(id, env);
	return {
		id,
		root,
		agentDir: path.join(root, "agent"),
		metaPath: path.join(root, OWN_INSTANCE_META),
		logPath: path.join(root, OWN_INSTANCE_LOG),
		retirePath: path.join(root, OWN_RETIRE_MARKER),
	};
}

/** Bind three loopback sockets at once so the OS cannot hand back duplicates. */
export async function allocateLoopbackPorts(): Promise<OwnPorts> {
	const servers: net.Server[] = [];
	const listen = (): Promise<number> =>
		new Promise((resolve, reject) => {
			const server = net.createServer();
			servers.push(server);
			server.once("error", reject);
			server.listen(0, "127.0.0.1", () => {
				const address = server.address();
				if (!address || typeof address === "string") {
					reject(new Error("could not read the allocated loopback port"));
					return;
				}
				resolve(address.port);
			});
		});
	try {
		const [webPort, statsPort, gatewayPort] = await Promise.all([listen(), listen(), listen()]);
		return { webPort, statsPort, gatewayPort };
	} finally {
		await Promise.all(servers.map(server => new Promise<void>(resolve => server.close(() => resolve()))));
	}
}

/** Map a URL to its port, or null. */
function portOf(url: string | null | undefined): number | null {
	if (!url) return null;
	try {
		const parsed = Number(new URL(url).port);
		return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
	} catch {
		return null;
	}
}

/**
 * The environment of the spawned backend. Everything is derived from the
 * parent env, then overridden so this instance cannot touch another one's
 * state:
 *
 * - `ZETA_CONFIG_DIR` relocates the whole config/runtime root under
 *   `instances/<id>` (relative because `dirs.ts` requires that);
 * - `ZETA_CODING_AGENT_DIR` pins sessions/auth/cache there explicitly;
 * - profiles and XDG redirections are cleared so they cannot point back at
 *   the shared tree;
 * - IM channels are off (`--no-channels` is also passed), the shared MCP pool
 *   is off, and the browser relay/CDP is disabled.
 */
export function ownHostEnv(layout: OwnInstanceLayout, baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = withoutUpstreamPreloads(baseEnv);
	env.ZETA_CONFIG_DIR = relativeConfigDir(layout.root, layout.id);
	env.ZETA_CODING_AGENT_DIR = layout.agentDir;
	env.ZETA_SERVE_REGISTRY = serveRegistryPath(baseEnv);
	env.ZETA_SERVE_INSTANCE_DIR = serveInstanceDir(baseEnv);
	env.ZETA_OWN_INSTANCE_ROOT = layout.root;
	env.ZETA_OWN_INSTANCE_ID = layout.id;
	// Never inherit another instance's instance-scope knobs.
	env.ZETA_MCP_SHARED = "0";
	env.PI_BROWSER_RELAY = "0";
	delete env.ZETA_BROWSER_CDP_URL;
	delete env.ZETA_PROFILE;
	delete env.PI_PROFILE;
	// XDG roots would otherwise redirect the isolated agent dir back at the
	// machine-wide tree (dirs.ts consults $XDG_* only for the default agent
	// dir, but clearing them keeps the child's roots unambiguous).
	delete env.XDG_DATA_HOME;
	delete env.XDG_STATE_HOME;
	delete env.XDG_CACHE_HOME;
	// A machine-level remote bind/TLS setting must not leak into an owned
	// loopback backend; the flags below pin the listener.
	delete env.ZETA_SERVE_HOSTNAME;
	delete env.ZETA_SERVE_TLS_CERT;
	delete env.ZETA_SERVE_TLS_KEY;
	return env;
}

/**
 * `ZETA_CONFIG_DIR` must be relative to the user's home. A production instance
 * root already sits under `<home>/.zeta/instances`, so mirror that relation; a
 * test-remapped root outside home uses a relative `..` path, which `dirs.ts`
 * explicitly permits because every consumer still joins it to home.
 */
function relativeConfigDir(root: string, id: string): string {
	const relative = path.relative(os.homedir(), root);
	if (relative && !path.isAbsolute(relative)) return relative;
	return path.join(".zeta", OWN_INSTANCE_DIR, id);
}

/** The exact `serve` argv for one instance (ports are explicit, host is loopback). */
export function ownServeCommand(
	ports: OwnPorts,
	layout: OwnInstanceLayout,
	invocation: string[] = resolveCliInvocation(),
): string[] {
	return [
		...invocation,
		"serve",
		"--no-browser",
		"--host",
		"127.0.0.1",
		"--web-port",
		String(ports.webPort),
		"--stats-port",
		String(ports.statsPort),
		"--gateway-port",
		String(ports.gatewayPort),
		"--no-channels",
		"--own-instance",
		layout.root,
	];
}

/** Spawn one serve process with its stderr tail captured and its pid known. */
function spawnServe(input: OwnSpawnInput): OwnChild {
	const tail: string[] = [];
	const child: ChildProcess = spawnHostedProcess({
		command: input.command,
		cwd: input.cwd,
		env: input.env,
		captureStderr: true,
	});
	const stderr = child.stderr;
	stderr?.setEncoding("utf8");
	stderr?.on("data", (chunk: string) => {
		for (const line of chunk.split(/\r?\n/)) {
			if (!line.trim()) continue;
			tail.push(line);
			if (tail.length > 20) tail.shift();
		}
	});
	return {
		pid: child.pid ?? 0,
		kill: signal => terminateProcessTree(child.pid ?? 0, signal),
		stderrTail: () => [...tail],
	};
}

/** Kill a process and its children. Windows has no console SIGTERM. */
export function terminateProcessTree(pid: number, signal: NodeJS.Signals = "SIGTERM"): void {
	if (!Number.isSafeInteger(pid) || pid <= 0) return;
	if (process.platform === "win32") {
		spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
		return;
	}
	try {
		process.kill(-pid, signal);
	} catch {
		try {
			process.kill(pid, signal);
		} catch {
			// Already gone.
		}
	}
}

interface OwnedProcess {
	pid: number;
	child: OwnChild;
	layout: OwnInstanceLayout;
	env: NodeJS.ProcessEnv;
}

const owned = new Map<number, OwnedProcess>();
let exitHookInstalled = false;

function installExitHook(): void {
	if (exitHookInstalled) return;
	exitHookInstalled = true;
	process.on("exit", () => {
		for (const entry of owned.values()) {
			try {
				entry.child.kill("SIGTERM");
			} catch {
				// Best effort: the process is leaving.
			}
		}
	});
}

/** Pids this CLI owns right now (tests and diagnostics). */
export function ownedHostPids(): number[] {
	return [...owned.keys()];
}

/** Stop every owned instance (test cleanup; the exit hook calls the same). */
export async function stopOwnedHosts(): Promise<void> {
	for (const pid of [...owned.keys()]) await stopOwnedHost(pid);
}

/** Stop one own instance: only its pid, only its registration. */
export async function stopOwnedHost(pid: number, timeoutMs = 5_000): Promise<void> {
	const entry = owned.get(pid);
	owned.delete(pid);
	if (isPidAlive(pid)) {
		try {
			entry?.child.kill("SIGTERM");
		} catch {
			// Fall back to the tree kill below.
		}
		const deadline = Date.now() + Math.max(0, timeoutMs);
		while (isPidAlive(pid) && Date.now() < deadline) await Bun.sleep(50);
		if (isPidAlive(pid)) terminateProcessTree(pid, "SIGKILL");
	}
	// The instance's registry lives beside the machine registry; remove only
	// records that still describe this pid. The runtime root is retained so its
	// sessions and log stay readable (own roots are GC'd by age, not on exit).
	const env = entry?.env ?? process.env;
	clearServeRegistration(pid, serveRegistryPath(env), serveInstanceDir(env));
}

/** Publish instance metadata (read by `backend status` and cleanup). */
function writeOwnMeta(layout: OwnInstanceLayout, meta: OwnInstanceMeta): void {
	fs.mkdirSync(layout.root, { recursive: true, mode: 0o700 });
	fs.writeFileSync(layout.metaPath, `${JSON.stringify(meta, null, "\t")}\n`, { mode: 0o600 });
}

/** Read one instance's metadata, or null. */
export function readOwnMeta(root: string): OwnInstanceMeta | null {
	try {
		const record = JSON.parse(fs.readFileSync(path.join(root, OWN_INSTANCE_META), "utf8")) as OwnInstanceMeta;
		return record?.version === 1 && typeof record.pid === "number" ? record : null;
	} catch {
		return null;
	}
}

/** Read the retire marker of an own instance, or null. */
export function readOwnRetireMarker(root: string): OwnRetireMarker | null {
	try {
		const record = JSON.parse(fs.readFileSync(path.join(root, OWN_RETIRE_MARKER), "utf8")) as OwnRetireMarker;
		return typeof record?.byPid === "number" ? record : null;
	} catch {
		return null;
	}
}

/** Ask an older own instance to retire once it is idle. Never restarts it. */
export function markSuperseded(root: string, byPid: number, ttlMs = 60_000): void {
	const marker: OwnRetireMarker = { byPid, byVersion: VERSION, at: new Date().toISOString(), ttlMs };
	try {
		fs.mkdirSync(root, { recursive: true, mode: 0o700 });
		fs.writeFileSync(path.join(root, OWN_RETIRE_MARKER), `${JSON.stringify(marker, null, "\t")}\n`, {
			mode: 0o600,
		});
	} catch {
		// A marker we cannot write only leaves the old instance running.
	}
}

/**
 * Mark live own instances of another version as superseded so they can
 * self-retire when idle. Reads the machine registry only; never signals a
 * process and never touches a non-own backend.
 */
export function supersedeOlderOwnInstances(byPid: number, env: NodeJS.ProcessEnv = process.env): void {
	const dir = serveInstanceDir(env);
	let entries: string[] = [];
	try {
		entries = fs.readdirSync(dir).filter(name => name.endsWith(".json"));
	} catch {
		return;
	}
	for (const name of entries) {
		try {
			const record = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) as Partial<ServeRegistration>;
			if (
				typeof record.pid !== "number" ||
				record.pid === byPid ||
				record.version === VERSION ||
				!record.instanceRoot ||
				!isPidAlive(record.pid)
			) {
				continue;
			}
			markSuperseded(record.instanceRoot, byPid);
		} catch {
			// Malformed foreign record: leave it alone.
		}
	}
}

/**
 * Wait until the spawned instance answers its identity on the gateway URL with
 * the expected pid, or report failure. Never trusts a version-only probe.
 */
async function waitForOwnIdentity(
	pid: number,
	gatewayUrl: string,
	options: {
		probe: typeof probeServeIdentity;
		timeoutMs: number;
		sleep: (ms: number) => Promise<unknown>;
		childAlive: () => boolean;
		stderrTail: () => string[];
	},
): Promise<ServeIdentity> {
	const deadline = Date.now() + Math.max(100, options.timeoutMs);
	for (;;) {
		const identity = await options.probe(gatewayUrl, { timeoutMs: 1_000 });
		// The standalone gateway answers identity before the main proxy and the
		// registry are published; require the URLs that a fully started serve
		// registers, so we never hand back a half-booted instance.
		if (identity && identity.pid === pid && identity.webUrl && identity.gatewayUrl) return identity;
		if (!options.childAlive()) {
			const tail = options.stderrTail();
			throw new Error(
				`The isolated backend exited before it was ready${tail.length ? `:\n${tail.join("\n")}` : "."}`,
			);
		}
		if (Date.now() >= deadline) {
			const tail = options.stderrTail();
			throw new Error(
				`The isolated backend did not become ready within ${options.timeoutMs}ms${
					tail.length ? `:\n${tail.join("\n")}` : "."
				}`,
			);
		}
		await options.sleep(100);
	}
}

/**
 * Start a backend this invocation owns. Discovery is never consulted: the
 * returned target is the process this call spawned, on its own ports and under
 * its own runtime root.
 */
export async function startOwnHost(options: OwnHostOptions = {}): Promise<OwnHostResult> {
	const env = options.env ?? process.env;
	const now = options.now ?? (() => Date.now());
	const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
	const probe = options.probe ?? probeServeIdentity;
	const allocate = options.allocatePorts ?? allocateLoopbackPorts;
	const spawnImpl = options.spawn ?? spawnServe;
	const id = ownInstanceId(now());
	const root = options.instanceRoot ? options.instanceRoot(id) : ownInstanceRoot(id, env);
	const layout: OwnInstanceLayout = { id, root, ...deriveChildPaths(root) };
	gcOwnInstanceRoots(env);
	const ports = await allocate();
	const childEnv = ownHostEnv(layout, env);
	const invocation = options.cliInvocation ?? resolveCliInvocation();
	const command = ownServeCommand(ports, layout, invocation);

	let child: OwnChild;
	try {
		child = await spawnImpl({ command, cwd: options.cwd ?? process.cwd(), env: childEnv });
	} catch (error) {
		await fs.promises.mkdir(layout.root, { recursive: true, mode: 0o700 }).catch(() => {});
		throw new Error(
			`Could not start \`${CLI_BIN_NAME} serve\` for the isolated backend: ${
				error instanceof Error ? error.message : String(error)
			}`,
		);
	}
	if (!Number.isSafeInteger(child.pid) || child.pid <= 0) {
		terminateProcessTree(child.pid);
		throw new Error("The isolated backend did not report a pid.");
	}

	const gatewayUrl = `http://127.0.0.1:${ports.gatewayPort}`;
	let identity: ServeIdentity;
	try {
		identity = await waitForOwnIdentity(child.pid, gatewayUrl, {
			probe,
			timeoutMs: options.timeoutMs ?? 30_000,
			sleep,
			childAlive: () => isPidAlive(child.pid),
			stderrTail: () => child.stderrTail?.() ?? [],
		});
	} catch (error) {
		terminateProcessTree(child.pid);
		await fs.promises.rm(layout.root, { recursive: true, force: true }).catch(() => {});
		throw error;
	}

	if (identity.version !== VERSION) {
		terminateProcessTree(child.pid);
		await fs.promises.rm(layout.root, { recursive: true, force: true }).catch(() => {});
		throw new Error(`The isolated backend reported version ${identity.version}; this CLI is ${VERSION}.`);
	}

	const webUrl = identity.webUrl ?? `http://127.0.0.1:${ports.webPort}`;
	const statsUrl = identity.statsUrl ?? `http://127.0.0.1:${ports.statsPort}`;
	writeOwnMeta(layout, {
		version: 1,
		id,
		pid: child.pid,
		versionString: VERSION,
		startedAt: new Date(now()).toISOString(),
		cwd: options.cwd ?? process.cwd(),
		webPort: ports.webPort,
		statsPort: ports.statsPort,
		gatewayPort: ports.gatewayPort,
		webUrl,
		statsUrl,
		gatewayUrl,
	});

	owned.set(child.pid, { pid: child.pid, child, layout, env });
	if (options.registerCleanup !== false) installExitHook();

	if (options.supersede !== false) {
		try {
			supersedeOlderOwnInstances(child.pid, env);
		} catch {
			// Superseding is advisory; the old instance keeps serving if it fails.
		}
	}

	return {
		action: "started",
		pid: child.pid,
		webUrl,
		gatewayUrl,
		statsUrl,
		identity,
		instance: layout,
		stop: () => stopOwnedHost(child.pid),
	};
}

/**
 * Drop leftovers of own instances whose pid is gone and whose root was last
 * touched more than a week ago. Live instances and recent sessions survive.
 */
export function gcOwnInstanceRoots(env: NodeJS.ProcessEnv = process.env, maxAgeMs = 7 * 24 * 60 * 60 * 1000): void {
	const dir = path.dirname(ownInstanceRoot("placeholder", env));
	let entries: fs.Dirent[] = [];
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return;
	}
	const cutoff = Date.now() - maxAgeMs;
	for (const entry of entries) {
		if (!entry.isDirectory()) continue;
		const root = path.join(dir, entry.name);
		const meta = readOwnMeta(root);
		if (meta) {
			if (isPidAlive(meta.pid)) continue;
			const started = Date.parse(meta.startedAt);
			if (Number.isFinite(started) && started > cutoff) continue;
		}
		try {
			if (fs.statSync(root).mtimeMs > cutoff) continue;
		} catch {
			continue;
		}
		fs.rmSync(root, { recursive: true, force: true });
	}
}

/** Derive child paths when a test remaps the runtime root. */
function deriveChildPaths(root: string): Omit<OwnInstanceLayout, "id" | "root"> {
	return {
		agentDir: path.join(root, "agent"),
		metaPath: path.join(root, OWN_INSTANCE_META),
		logPath: path.join(root, OWN_INSTANCE_LOG),
		retirePath: path.join(root, OWN_RETIRE_MARKER),
	};
}

/** Ports read from a serving instance's identity (for handoff/restart). */
export function portsFromIdentity(identity: ServeIdentity): OwnPorts | null {
	const webPort = portOf(identity.webUrl);
	const gatewayPort = portOf(identity.gatewayUrl) ?? ZETA_GATEWAY_PORT;
	if (webPort === null) return null;
	return {
		webPort,
		statsPort: portOf(identity.statsUrl) ?? ZETA_STATS_PORT,
		gatewayPort,
	};
}

export const OWN_DEFAULT_PORTS: OwnPorts = {
	webPort: ZETA_WEB_PORT,
	statsPort: ZETA_STATS_PORT,
	gatewayPort: ZETA_GATEWAY_PORT,
};
