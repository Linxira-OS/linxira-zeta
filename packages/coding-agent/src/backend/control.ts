/**
 * Backend control used by `zetacode backend status|handoff|restart`.
 *
 * Target selection is deliberately explicit: a pinned `--gateway-url` wins;
 * otherwise every live registration is probed and ambiguity is an error rather
 * than a silent pick. Handoff is the safe path (the old process must be idle
 * and performs the swap itself); restart is the forced path (flush, terminate
 * only the selected pid, start the current installed version on its ports).
 */
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { CLI_BIN_NAME, getBaseConfigRoot, VERSION, ZETA_GATEWAY_PORT } from "@linxiraos/pi-utils";
import { resolveCliInvocation } from "../commands/daemon";
import { appendBackendAudit } from "./audit";
import { withoutUpstreamPreloads } from "./child-env";
import {
	flushBackendRemote,
	fetchBackendWorkState,
	requestBackendHandoff,
	type HandoffIdentity,
	type RemoteWorkState,
} from "./handoff";
import { portsFromIdentity, terminateProcessTree } from "./own-host";
import { isPidAlive, listServeRegistrations, probeServeIdentity } from "../server/serve-registry";
import type { ServeIdentity } from "../server/web-gateway/identity";

export interface BackendTargetInfo {
	identity: ServeIdentity;
	baseUrl: string;
	instanceRoot?: string;
	own: boolean;
}

export interface SelectTargetOptions {
	/** Explicit `--gateway-url` (or `--backend-url`). */
	url?: string;
	env?: NodeJS.ProcessEnv;
	probe?: typeof probeServeIdentity;
	/** Restrict to one pid (internal). */
	pid?: number;
}

export interface SelectTargetResult {
	target?: BackendTargetInfo;
	/** Every live backend found when selection was ambiguous. */
	candidates: BackendTargetInfo[];
	error?: string;
}

function normalizeOrigin(url: string): string | null {
	try {
		return new URL(url).origin;
	} catch {
		return null;
	}
}

/** Probe one URL; returns null when nothing Zeta answers there. */
async function targetAt(url: string, probe: typeof probeServeIdentity): Promise<BackendTargetInfo | null> {
	const identity = await probe(url, { timeoutMs: 2_000 });
	if (!identity) return null;
	const base = identity.gatewayUrl || identity.webUrl || url;
	return { identity, baseUrl: base, own: false };
}

/** Every live backend: registry records first, then the default gateway. */
export async function liveBackendTargets(
	options: { env?: NodeJS.ProcessEnv; probe?: typeof probeServeIdentity; includeDefaultPort?: boolean } = {},
): Promise<BackendTargetInfo[]> {
	const env = options.env ?? process.env;
	const probe = options.probe ?? probeServeIdentity;
	const found = new Map<number, BackendTargetInfo>();
	const urls: string[] = [];
	for (const registration of listServeRegistrations({ env })) {
		if (!isPidAlive(registration.pid)) continue;
		urls.push(registration.gatewayUrl || registration.webUrl);
	}
	if (options.includeDefaultPort !== false) urls.push(`http://127.0.0.1:${ZETA_GATEWAY_PORT}`);
	for (const url of urls) {
		const target = await targetAt(url, probe);
		if (!target || found.has(target.identity.pid)) continue;
		const record = listServeRegistrations({ env }).find(entry => entry.pid === target.identity.pid);
		found.set(target.identity.pid, {
			...target,
			...(record?.instanceRoot ? { instanceRoot: record.instanceRoot } : {}),
			own: record?.own === true,
		});
	}
	return [...found.values()].sort((a, b) => (b.identity.startedAt ?? "").localeCompare(a.identity.startedAt ?? ""));
}

/** Resolve the one backend a control command addresses. */
export async function selectBackendTarget(options: SelectTargetOptions = {}): Promise<SelectTargetResult> {
	const probe = options.probe ?? probeServeIdentity;
	if (options.url) {
		const origin = normalizeOrigin(options.url);
		const target = origin ? await targetAt(origin, probe) : null;
		return target
			? { target, candidates: [target] }
			: {
					candidates: [],
					error: `No Zeta backend answers at ${options.url}.`,
				};
	}
	const candidates = await liveBackendTargets({ env: options.env, probe });
	const filtered = options.pid === undefined ? candidates : candidates.filter(t => t.identity.pid === options.pid);
	if (filtered.length === 1) return { target: filtered[0], candidates };
	if (filtered.length === 0) return { candidates, error: "No live Zeta backend is registered." };
	return {
		candidates: filtered,
		error:
			`${filtered.length} backends are live:\n` +
			filtered
				.map(t => `  - pid ${t.identity.pid} v${t.identity.version} at ${t.identity.gatewayUrl ?? t.baseUrl}`)
				.join("\n") +
			"\nSelect one with --gateway-url <url>.",
	};
}

export type ControlResult =
	| { status: "ok"; message: string; newIdentity?: HandoffIdentity; workState?: RemoteWorkState }
	| { status: "busy"; reasons: string[]; workState: RemoteWorkState }
	| { status: "failed"; message: string; workState?: RemoteWorkState };

/** One target's outcome in a machine-wide migration. */
export interface BackendMigration {
	readonly target: BackendTargetInfo;
	readonly result:
		| ControlResult
		| { readonly status: "current"; readonly message: string }
		| { readonly status: "skipped"; readonly message: string };
}

export interface MigrateBackendsOptions {
	cwd: string;
	targets?: readonly BackendTargetInfo[];
	version?: string;
	handoff?: typeof handoffBackend;
	restart?: typeof restartBackend;
	workState?: typeof fetchBackendWorkState;
	/** Total time to keep retrying busy hosts; 0 (default) runs one sweep. */
	timeoutMs?: number;
	/** Delay between retries while waiting; default 5s. */
	retryDelayMs?: number;
	/** Whether a handoff may wait for a busy host; default true. */
	waitForIdle?: boolean;
	/** Whether a failed handoff may fall back to a restart; default true. */
	allowRestart?: boolean;
	sleep?: (ms: number) => Promise<unknown>;
	now?: () => number;
}

/**
 * Replace every idle older-version backend with this CLI's version on the same
 * ports. Busy hosts and isolated `--backend-own` instances stay untouched.
 * Handoff runs first (it flushes and re-execs itself); a non-forced restart is
 * the fallback for an old host whose handoff route is missing or unhealthy.
 */
export async function migrateBackends(options: MigrateBackendsOptions): Promise<BackendMigration[]> {
	const targets = options.targets ?? (await liveBackendTargets());
	const version = options.version ?? VERSION;
	const handoff = options.handoff ?? handoffBackend;
	const restart = options.restart ?? restartBackend;
	const workState = options.workState ?? fetchBackendWorkState;
	const results: BackendMigration[] = [];
	const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
	const now = options.now ?? Date.now;
	const deadline = now() + Math.max(0, options.timeoutMs ?? 0);
	const retryDelay = Math.max(0, options.retryDelayMs ?? 5_000);
	for (const target of targets) {
		if (target.identity.version === version) {
			results.push({ target, result: { status: "current", message: `Already on v${version}.` } });
			continue;
		}
		if (target.own) {
			results.push({ target, result: { status: "skipped", message: "Isolated backend left alone." } });
			continue;
		}
		let result: ControlResult;
		for (;;) {
			result = await handoff(target, options.cwd, {
				waitForIdle: options.waitForIdle ?? true,
				allowRestart: options.allowRestart ?? true,
			});
			if (result.status === "failed" && (options.allowRestart ?? true)) {
				const work = await workState(target);
				// Never restart a host that is busy or whose work state is unknown.
				if (work?.idle === true) result = await restart(target, { cwd: options.cwd, force: false });
			}
			// Only busy/failed hosts are worth retrying. A failed restart can
			// still become possible after its work settles.
			if (result.status === "ok" || now() >= deadline || retryDelay === 0) break;
			await sleep(retryDelay);
		}
		results.push({ target, result });
	}
	return results;
}

export interface HandoffBackendOptions {
	request?: typeof requestBackendHandoff;
	workState?: typeof fetchBackendWorkState;
	restart?: typeof restartBackend;
	sleep?: (ms: number) => Promise<unknown>;
	now?: () => number;
	/** How long to let an older host drain before giving up. */
	timeoutMs?: number;
	/** Whether the request may wait for a busy host; default true. */
	waitForIdle?: boolean;
	/** Whether an old host may be restarted after it goes idle; default true. */
	allowRestart?: boolean;
}

/**
 * Wait for an older host that cannot drain: 1.5.27 and earlier reject the
 * newer binary argv (or the drain fields) with 400, so the only safe upgrade
 * is to let its active work settle, then restart it with this CLI. Never kill
 * a running turn.
 */
async function restartAfterOldHostIdle(
	target: BackendTargetInfo,
	cwd: string,
	initial: RemoteWorkState | null,
	options: HandoffBackendOptions,
): Promise<ControlResult> {
	const now = options.now ?? Date.now;
	const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
	const workState = options.workState ?? fetchBackendWorkState;
	const restart = options.restart ?? restartBackend;
	if (options.allowRestart === false) {
		return {
			status: "failed",
			message: "The older backend needs a restart, but this sweep is not allowed to restart it.",
		};
	}
	const deadline = now() + Math.max(1_000, options.timeoutMs ?? 30 * 60_000);
	let state = initial;
	while (state !== null && !state.idle) {
		if (now() >= deadline) {
			return { status: "busy", reasons: state.reasons, workState: state };
		}
		await sleep(1_000);
		state = await workState(target);
	}
	if (state === null) {
		return { status: "failed", message: "Could not read the older backend's work state; handoff not attempted." };
	}
	return restart(target, { cwd, force: false });
}

/** Ask the selected backend for an idle handoff to this CLI's version. */
export async function handoffBackend(
	target: BackendTargetInfo,
	cwd: string,
	options: HandoffBackendOptions = {},
): Promise<ControlResult> {
	const fetchWorkState = options.workState ?? fetchBackendWorkState;
	const request = options.request ?? requestBackendHandoff;
	const workState = await fetchWorkState(target);
	// A busy host is not a refusal: the replacement asks it to stop admitting
	// new prompts and waits for the active turn/dialog/subagent to finish.
	const outcome = await request({
		identity: target.identity,
		baseUrl: target.baseUrl,
		cwd,
		waitForIdle: options.waitForIdle ?? true,
	});
	if (outcome.status === "busy") {
		return {
			status: "busy",
			reasons: outcome.reasons,
			workState: workState ?? { idle: false, reasons: outcome.reasons, liveSessions: 0, busySessions: 0 },
		};
	}
	if (outcome.status === "unavailable") {
		// 1.5.27 and older do not understand the newer argv/drain request.
		// Wait for their active work to finish, then use the compatible
		// restart path instead of failing the update.
		return restartAfterOldHostIdle(target, cwd, workState, options);
	}
	appendBackendAudit({
		action: "handoff",
		result: "handed-off",
		nonce: outcome.nonce,
		from: { pid: target.identity.pid, version: target.identity.version },
		to: { pid: outcome.newIdentity?.pid ?? null, version: outcome.newIdentity?.version },
	});
	return {
		status: "ok",
		message: `Handed off pid ${target.identity.pid} (v${target.identity.version}) to pid ${
			outcome.newIdentity?.pid ?? "?"
		} (v${outcome.newIdentity?.version ?? "?"}).`,
		...(outcome.newIdentity ? { newIdentity: outcome.newIdentity } : {}),
		workState: workState ?? undefined,
	};
}

/** Flush transcripts, terminate only this pid, then start this CLI on its ports. */
export interface RestartOptions {
	cwd: string;
	force?: boolean;
	env?: NodeJS.ProcessEnv;
	timeoutMs?: number;
	fetchImpl?: typeof fetch;
	/** Test seams. */
	kill?: (pid: number) => void;
	isAlive?: (pid: number) => boolean;
	spawn?: (command: string[], cwd: string, env: NodeJS.ProcessEnv, logPath: string) => number;
	probe?: typeof probeServeIdentity;
	logPath?: string;
	sleep?: (ms: number) => Promise<unknown>;
	now?: () => number;
}

export async function restartBackend(target: BackendTargetInfo, options: RestartOptions): Promise<ControlResult> {
	const env = options.env ?? process.env;
	const workState = await fetchBackendWorkState(target, options.fetchImpl);
	// An older backend may predate the work-state endpoint. A forced restart is
	// the explicit operator override for exactly that case; without it, fail
	// closed rather than kill work blindly.
	if (!workState && options.force !== true) {
		return {
			status: "failed",
			message: "Could not read the backend's work state; restart not attempted (use --force to override).",
		};
	}
	if (workState && !workState.idle && options.force !== true) {
		return { status: "busy", reasons: workState.reasons, workState };
	}
	if (options.force === true) await flushBackendRemote(target, options.fetchImpl);

	const ports = portsFromIdentity(target.identity);
	const baseAudit = {
		action: "restart" as const,
		from: { pid: target.identity.pid, version: target.identity.version },
		force: options.force === true,
		ports: ports ? { gateway: ports.gatewayPort } : undefined,
	};

	const isAlive = options.isAlive ?? isPidAlive;
	const now = options.now ?? Date.now;
	const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
	(options.kill ?? terminateProcessTree)(target.identity.pid);
	const exitDeadline = now() + 10_000;
	while (isAlive(target.identity.pid) && now() < exitDeadline) await sleep(100);
	if (isAlive(target.identity.pid)) {
		appendBackendAudit({ ...baseAudit, result: "stop-failed" });
		return {
			status: "failed",
			message: `pid ${target.identity.pid} did not exit; nothing new was started.`,
			workState: workState ?? undefined,
		};
	}

	const invocation = resolveCliInvocation();
	const command = [...invocation, "serve", "--no-browser"];
	if (ports) {
		command.push(
			"--web-port",
			String(ports.webPort),
			"--stats-port",
			String(ports.statsPort),
			"--gateway-port",
			String(ports.gatewayPort),
		);
	}
	const logPath = options.logPath ?? path.join(getBaseConfigRoot(), "run", "backend-restart.log");
	let pid: number;
	try {
		pid = (options.spawn ?? spawnDetached)(command, options.cwd, env, logPath);
	} catch (error) {
		appendBackendAudit({ ...baseAudit, result: "spawn-failed", error: String(error) });
		return {
			status: "failed",
			message: `The old backend stopped, but \`${CLI_BIN_NAME} serve\` could not start: ${
				error instanceof Error ? error.message : String(error)
			}`,
			workState: workState ?? undefined,
		};
	}
	const probe = options.probe ?? probeServeIdentity;
	const gateway = target.identity.gatewayUrl || target.baseUrl;
	const deadline = now() + (options.timeoutMs ?? 30_000);
	for (;;) {
		const identity = await probe(gateway, { timeoutMs: 1_000 });
		if (identity && identity.pid === pid) {
			appendBackendAudit({ ...baseAudit, to: { pid, version: identity.version }, result: "started" });
			return {
				status: "ok",
				message: `Restarted backend: pid ${target.identity.pid} -> ${pid} (v${identity.version}).`,
				newIdentity: identity,
				workState: workState ?? undefined,
			};
		}
		if (!isAlive(pid)) {
			appendBackendAudit({ ...baseAudit, to: { pid, version: VERSION }, result: "health-failed" });
			return {
				status: "failed",
				message: `The replacement (pid ${pid}) exited before it was healthy. See ${logPath}.`,
				workState: workState ?? undefined,
			};
		}
		if (now() >= deadline) {
			appendBackendAudit({ ...baseAudit, to: { pid, version: VERSION }, result: "health-timeout" });
			return {
				status: "failed",
				message: `The replacement (pid ${pid}) did not answer within the health timeout. See ${logPath}.`,
				workState: workState ?? undefined,
			};
		}
		await sleep(150);
	}
}

/** Spawn `serve` detached, appending its output to `logPath`. */
export function spawnDetached(command: string[], cwd: string, env: NodeJS.ProcessEnv, logPath: string): number {
	fs.mkdirSync(path.dirname(logPath), { recursive: true, mode: 0o700 });
	const fd = fs.openSync(logPath, "a", 0o600);
	try {
		const child = spawn(command[0]!, command.slice(1), {
			cwd,
			env: withoutUpstreamPreloads(env),
			detached: true,
			stdio: ["ignore", fd, fd],
			windowsHide: true,
		});
		child.unref();
		const pid = child.pid ?? 0;
		if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error("the child did not report a pid");
		return pid;
	} finally {
		fs.closeSync(fd);
	}
}
