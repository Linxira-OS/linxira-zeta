/**
 * Ensure-machine-host: reuse a healthy `zetacode serve` instance or start the
 * hidden daemon. This is the one entry point CLI/TUI/Web/Desktop can share;
 * it never kills a live instance.
 *
 * The version rule mirrors `serve` discovery:
 * - same version + healthy identity → reuse;
 * - another version answers → raise a typed conflict, never take the port;
 * - nothing answers → start the daemon (which owns one instance per user).
 */
import { VERSION, ZETA_GATEWAY_PORT, ZETA_STATS_PORT } from "@linxiraos/pi-utils";
import { hostPortsFromEnv } from "./ports";
import { WebConfig } from "../config/web-config";
import { resolveServeAccess, type ServeAccess } from "../server/serve-access";
import {
	clearServeRegistration,
	isPidAlive,
	isServeRegistrationVisible,
	listServeRegistrations,
	pruneStaleServeRegistrations,
	probeServeIdentity,
	type ServeRegistration,
} from "../server/serve-registry";
import type { ServeIdentity } from "../server/web-gateway/identity";
import type { DaemonStartResult, startDaemon } from "../commands/daemon";
import { handoffBackend, restartBackend } from "./control";
import type { HandoffIdentity } from "./handoff";
import { portsFromIdentity, startOwnHost, terminateProcessTree } from "./own-host";

export interface EnsureHostOptions {
	cwd?: string;
	/**
	 * Start an isolated backend this invocation owns (`--backend-own`): unique
	 * ports and runtime root, no discovery, no reuse, and no attach to any
	 * existing host — including one of another version.
	 */
	own?: boolean;
	/** Force IM hosting even when web.yml leaves every instance disabled. */
	channels?: boolean;
	webPort?: number;
	statsPort?: number;
	gatewayPort?: number;
	env?: NodeJS.ProcessEnv;
	timeoutMs?: number;
	/** Test seam: replace the live-registry probe. */
	probe?: typeof probeServeIdentity;
	/** Test seam: registrations to consider instead of the on-disk registry. */
	registrations?: () => ServeRegistration[];
	/** Test seam: pid liveness check. */
	isAlive?: (pid: number) => boolean;
	/** Test seam: idle handoff / non-forced restart for an older backend. */
	handoff?: typeof handoffBackend;
	restart?: typeof restartBackend;
	/** Explicit CLI invocation for the spawned serve (tests/source runs). */
	cliInvocation?: string[];
	/** Test seam: replace the daemon starter. */
	start?: (options: Parameters<typeof startDaemon>[0]) => Promise<DaemonStartResult>;
	/**
	 * Launch-time recovery: replace a wedged registration or an idle
	 * different-version backend on its own ports with this CLI's version.
	 * Default false; explicit control surfaces keep the never-kill contract.
	 */
	recover?: boolean;
}

export interface EnsureHostResult {
	action: "reused" | "started";
	/** Present for an isolated own backend. */
	identity?: import("../server/web-gateway/identity").ServeIdentity;
	pid: number;
	webUrl: string;
	gatewayUrl: string | null;
	statsUrl: string | null;
	registration: ServeRegistration | null;
}

export class HostVersionConflictError extends Error {
	readonly identity: ServeIdentity;

	constructor(identity: ServeIdentity) {
		super(
			`A different Zeta host is already running (pid ${identity.pid}, version ${identity.version}); ` +
				`this CLI is ${VERSION}. Leave it running or start a separate instance on other ports.`,
		);
		this.name = "HostVersionConflictError";
		this.identity = identity;
	}
}

interface ProbedRegistrations {
	/** Registrations whose identity probe answered. */
	readonly live: Array<{ registration: ServeRegistration; identity: ServeIdentity }>;
	/** Registrations whose pid is alive but whose gateway never answered. */
	readonly unresponsive: ServeRegistration[];
}

/** Probe every published registration once, newest first. */
async function probeRegistrations(
	probe: typeof probeServeIdentity,
	timeoutMs: number,
	registrations: readonly ServeRegistration[],
	isAlive: (pid: number) => boolean,
): Promise<ProbedRegistrations> {
	const live: Array<{ registration: ServeRegistration; identity: ServeIdentity }> = [];
	const unresponsive: ServeRegistration[] = [];
	for (const registration of registrations) {
		if (!isAlive(registration.pid)) continue;
		const identity = await probe(registration.webUrl, { timeoutMs });
		if (identity !== null) live.push({ registration, identity });
		else unresponsive.push(registration);
	}
	return { live, unresponsive };
}

interface HostPorts {
	readonly webPort: number;
	readonly statsPort: number;
	readonly gatewayPort: number;
}

function portOfUrl(url: string | null | undefined): number | undefined {
	if (!url) return undefined;
	try {
		const port = Number(new URL(url).port);
		return Number.isSafeInteger(port) && port > 0 ? port : undefined;
	} catch {
		return undefined;
	}
}

/** The ports a registration advertises; missing values fall back to the defaults. */
function portsFromRegistration(registration: ServeRegistration): HostPorts | null {
	const webPort = portOfUrl(registration.webUrl);
	if (webPort === undefined) return null;
	return {
		webPort,
		statsPort: portOfUrl(registration.statsUrl) ?? ZETA_STATS_PORT,
		gatewayPort: portOfUrl(registration.gatewayUrl) ?? ZETA_GATEWAY_PORT,
	};
}

/** True when a registration is old enough that a silent gateway is a wedge, not a boot. */
function isWedgeAged(registration: ServeRegistration): boolean {
	const started = Date.parse(registration.startedAt);
	return Number.isFinite(started) && Date.now() - started > 10_000;
}

/** Terminate one pid, wait for it to exit, then withdraw its registration. */
async function reapRegistration(pid: number): Promise<boolean> {
	if (pid === process.pid) return false;
	terminateProcessTree(pid);
	const deadline = Date.now() + 5_000;
	while (isPidAlive(pid) && Date.now() < deadline) await Bun.sleep(100);
	if (isPidAlive(pid)) return false;
	clearServeRegistration(pid);
	return true;
}

/** A live replacement identity as the reuse result. */
function reusedIdentity(identity: HandoffIdentity, registration: ServeRegistration | null): EnsureHostResult {
	return {
		action: "reused",
		pid: identity.pid,
		webUrl: identity.webUrl ?? registration?.webUrl ?? "",
		gatewayUrl: identity.gatewayUrl ?? registration?.gatewayUrl ?? null,
		statsUrl: identity.statsUrl ?? registration?.statsUrl ?? null,
		registration,
	};
}

/**
 * Ensure the local Host is available. Returns the live/started instance URL
 * and pid. By default it never terminates an existing process; `recover`
 * asks an idle different-version host to hand off (or performs a non-forced
 * restart when its handoff route is missing) and replaces only a wedged
 * registration whose gateway never answers.
 */
export async function ensureHost(options: EnsureHostOptions = {}): Promise<EnsureHostResult> {
	const env = options.env ?? process.env;
	if (options.own === true) {
		// Isolated mode: never read another registration. The returned identity
		// is the process this call spawned, on this call's ports.
		const own = await startOwnHost({
			cwd: options.cwd,
			env,
			...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
			...(options.cliInvocation ? { cliInvocation: options.cliInvocation } : {}),
			...(options.probe ? { probe: options.probe } : {}),
			// Channels are off for an owned backend; it must never answer an IM
			// bot's updates for the long-lived host.
			supersede: true,
		});
		return {
			action: "started",
			pid: own.pid,
			webUrl: own.webUrl,
			gatewayUrl: own.gatewayUrl,
			statsUrl: own.statsUrl,
			registration: null,
			identity: own.identity,
		};
	}
	const probe = options.probe ?? probeServeIdentity;
	const wanted = options.timeoutMs ?? 1_500;
	if (!options.registrations) pruneStaleServeRegistrations();
	// Injected registries get the same own-visibility rule as the on-disk list:
	// an unrelated launch must never probe/reuse/handoff another pid's own backend.
	const registrations = (options.registrations?.() ?? listServeRegistrations()).filter(registration =>
		isServeRegistrationVisible(registration),
	);
	const { live, unresponsive } = await probeRegistrations(probe, wanted, registrations, options.isAlive ?? isPidAlive);
	const sameVersion = live.find(entry => entry.identity.version === VERSION);
	if (sameVersion) {
		const { registration, identity } = sameVersion;
		return {
			action: "reused",
			pid: identity.pid,
			webUrl: identity.webUrl ?? registration.webUrl,
			gatewayUrl: identity.gatewayUrl ?? registration.gatewayUrl,
			statsUrl: identity.statsUrl ?? (registration.statsUrl || null),
			registration,
		};
	}

	let recoveredPorts: HostPorts | null = null;
	const busyConflicts: ServeIdentity[] = [];
	const handoff = options.handoff ?? handoffBackend;
	const restart = options.restart ?? restartBackend;
	const cwd = options.cwd ?? process.cwd();
	for (const { registration, identity } of live) {
		if (options.recover !== true) {
			busyConflicts.push(identity);
			continue;
		}
		// Handoff is the only path that flushes the old instance and lets it
		// re-exec this CLI on its own ports. Never signal a live host first.
		const target = {
			identity,
			baseUrl: identity.gatewayUrl ?? registration.gatewayUrl ?? registration.webUrl,
			own: false,
		};
		const handedOff = await handoff(target, cwd);
		if (handedOff.status === "ok" && handedOff.newIdentity) {
			return reusedIdentity(handedOff.newIdentity, registration);
		}
		// A missing/broken handoff route on an idle host is recoverable with the
		// same non-forced restart `backend migrate` uses; BUSY stays untouched.
		if (handedOff.status === "failed") {
			const restarted = await restart(target, { cwd, force: false });
			if (restarted.status === "ok" && restarted.newIdentity) {
				return reusedIdentity(restarted.newIdentity, registration);
			}
		}
		busyConflicts.push(identity);
	}
	if (busyConflicts.length > 0 && recoveredPorts === null) throw new HostVersionConflictError(busyConflicts[0]!);

	if (options.recover === true) {
		for (const registration of unresponsive) {
			// A freshly started instance may still be compiling its first page.
			// Only an aged silent pid is a wedge worth replacing.
			if (!isWedgeAged(registration)) continue;
			const ports = portsFromRegistration(registration);
			if (!ports) continue;
			if (await reapRegistration(registration.pid)) recoveredPorts ??= ports;
		}
	}

	const config = await WebConfig.load();
	const access = resolveServeAccess({ flags: {}, config: config.getData(), env });
	if (!access.ok) throw new Error(`Cannot start Zeta Host: ${access.error}`);
	const defaults = hostPortsFromEnv(env);
	const ports = {
		webPort: options.webPort ?? recoveredPorts?.webPort ?? defaults.webPort,
		statsPort: options.statsPort ?? recoveredPorts?.statsPort ?? defaults.statsPort,
		gatewayPort: options.gatewayPort ?? recoveredPorts?.gatewayPort ?? defaults.gatewayPort,
	};
	// Lazy: a reuse path must not load the daemon command graph. The module
	// specifier is static, so the bundler still checks it.
	const start: (input: Parameters<typeof startDaemon>[0]) => Promise<DaemonStartResult> =
		options.start ?? (async input => (await import("../commands/daemon")).startDaemon(input));
	const result = await start({
		...ports,
		access: access.access satisfies ServeAccess,
		cwd: options.cwd ?? process.cwd(),
		env,
		// IM channels are an explicit opt-in: only `serve --channels` (or an
		// enabled web.yml instance inside serve) owns adapters. Callers that do
		// want a forced channel start pass `channels: true` deliberately.
		channels: options.channels === true,
		...(options.cliInvocation ? { cliInvocation: options.cliInvocation } : {}),
	});
	if (result.action === "failed" || result.status.pid === null || result.status.webUrl === null) {
		throw new Error(result.message ?? "Zeta Host did not start");
	}
	return {
		action: result.action === "already-running" ? "reused" : "started",
		pid: result.status.pid,
		webUrl: result.status.webUrl,
		gatewayUrl: result.status.gatewayUrl,
		statsUrl: result.status.statsUrl,
		registration: null,
	};
}
