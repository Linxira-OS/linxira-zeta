/**
 * `zetacode backend` — the machine-wide backend mode switch.
 *
 * This is deliberately a thin control surface over the existing daemon:
 * `on` starts the one hidden backend in the configured default workspace,
 * `off` disables new clients and drains active turns before stopping it.
 * A standalone launch never comes through here and never registers.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import chalk from "@linxiraos/pi-utils/chalk";
import { logger } from "@linxiraos/pi-utils";
import { Args, Command, Flags } from "@linxiraos/pi-utils/cli";
import { backendHelp } from "../cli/command-help";
import { Settings } from "../config/settings";
import { defaultCoordinatorWorkspace } from "../default-workspace";
import { WebConfig } from "../config/web-config";
import {
	readBackendEnabledSetting,
	readBackendWorkspaceSetting,
	writeBackendEnabledSetting,
	writeBackendWorkspaceSetting,
} from "../backend/setting";
import { resolveServeAccess } from "../server/serve-access";
import {
	handoffBackend,
	liveBackendTargets,
	migrateBackends,
	restartBackend,
	selectBackendTarget,
	type BackendTargetInfo,
	type ControlResult,
} from "../backend/control";
import { collectBackendDoctor } from "../backend/doctor";
import { fetchBackendWorkState } from "../backend/handoff";
import { recoverBackendReplicas, type BackendReplicaRecoveryResult } from "../session/backend-replica-recovery";
import { isPidAlive, listServeRegistrations, pruneStaleServeRegistrations } from "../server/serve-registry";
import {
	DAEMON_DEFAULT_GATEWAY_PORT,
	DAEMON_DEFAULT_STATS_PORT,
	DAEMON_DEFAULT_WEB_PORT,
	daemonStatus,
	readDaemonLogTail,
	startDaemon,
	stopDaemon,
	type DaemonStartResult,
	type DaemonStatus,
} from "./daemon";

const ACTIONS = ["status", "on", "off", "logs", "handoff", "restart", "migrate", "doctor"] as const;
type BackendAction = (typeof ACTIONS)[number];

function isAction(value: string): value is BackendAction {
	return ACTIONS.includes(value as BackendAction);
}

function printStatus(
	enabled: boolean,
	workspace: string,
	status: DaemonStatus,
	runningSessions: string[],
	liveBackends: number,
	ownBackends: number,
	draining: boolean | null,
): void {
	console.log(enabled ? chalk.green("Backend mode: enabled") : chalk.dim("Backend mode: disabled"));
	console.log(`Default workspace: ${workspace || "(not set)"}`);
	if (status.running) {
		console.log(chalk.green(`Backend running (pid ${status.pid})`));
		if (status.webUrl) console.log(`  Web UI:       ${status.webUrl}`);
		if (status.gatewayUrl) console.log(`  Gateway:      ${status.gatewayUrl}`);
		if (status.startedAt) console.log(chalk.dim(`  Started:      ${status.startedAt}`));
		console.log(chalk.dim(`  Running:      ${runningSessions.length} session(s)`));
		if (draining === true) console.log(chalk.yellow("  Draining:     waiting for active turns"));
	} else if (status.stale) {
		console.log(chalk.yellow(`Stale backend record (pid ${status.pid} is not running).`));
	} else {
		console.log(chalk.dim("Backend is not running."));
	}
	console.log(chalk.dim(`  Log:          ${status.logPath}`));
	if (liveBackends > 1) {
		console.log(chalk.red(`Warning: ${liveBackends} default backends are registered; keep exactly one.`));
	}
	if (ownBackends > 0) {
		console.log(chalk.dim(`  Owned:        ${ownBackends} isolated instance(s)`));
	}
}

function printStart(result: DaemonStartResult): void {
	if (result.action === "already-running") {
		console.log(chalk.dim(`Backend already running (pid ${result.status.pid}).`));
		return;
	}
	if (result.action === "failed") {
		process.stderr.write(chalk.red(`${result.message ?? "Failed to start the backend."}\n`));
		return;
	}
	console.log(chalk.green(`Started the hidden backend (pid ${result.status.pid}).`));
}

async function setDrainState(gatewayUrl: string, draining: boolean): Promise<void> {
	const response = await fetch(`${gatewayUrl.replace(/\/$/, "")}/api/server/drain`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ draining }),
		signal: AbortSignal.timeout(5_000),
	});
	if (!response.ok) throw new Error(`drain request failed: HTTP ${response.status}`);
}

async function drainState(gatewayUrl: string | null): Promise<boolean | null> {
	if (!gatewayUrl) return null;
	try {
		const response = await fetch(`${gatewayUrl.replace(/\/$/, "")}/api/server/drain`, {
			signal: AbortSignal.timeout(3_000),
		});
		if (!response.ok) return null;
		const body = (await response.json()) as { draining?: unknown };
		return body.draining === true;
	} catch {
		return null;
	}
}

async function runningSessions(gatewayUrl: string | null): Promise<string[]> {
	if (!gatewayUrl) return [];
	try {
		const response = await fetch(`${gatewayUrl.replace(/\/$/, "")}/api/agent/running`, {
			signal: AbortSignal.timeout(3_000),
		});
		if (!response.ok) return [];
		const body = (await response.json()) as { runningSessionIds?: unknown };
		return Array.isArray(body.runningSessionIds)
			? body.runningSessionIds.filter((id): id is string => typeof id === "string")
			: [];
	} catch {
		return [];
	}
}

export default class Backend extends Command {
	static description = backendHelp.description;

	static args = {
		action: Args.string({
			description: "status (default), on, off, logs, handoff, restart, migrate, or doctor",
			required: false,
			options: ACTIONS,
		}),
	};

	static flags = {
		json: Flags.boolean({ description: "Machine-readable JSON on stdout" }),
		workspace: Flags.string({
			description: "Default workspace for the backend (defaults to the stable ~/.zeta/workspace)",
		}),
		timeout: Flags.integer({
			description: "Seconds `off` waits for running turns before giving up; 0 waits forever (default 0)",
		}),
		force: Flags.boolean({
			description: "`off`/`restart`: stop without draining running turns (flushes transcripts first)",
		}),
		"gateway-url": Flags.string({
			description: "Target one backend by gateway URL (required when several are live)",
		}),
		wait: Flags.integer({
			description: "`migrate`: keep retrying busy hosts for this many seconds (0 = one sweep)",
		}),
	};

	async run(): Promise<void> {
		// A crash leaves a registration behind; every control surface sweeps
		// dead pids before counting or deciding which backend to talk to.
		const pruned = pruneStaleServeRegistrations();
		const { args, flags } = await this.parse(Backend);
		const action = (args.action ?? "status") as string;
		if (!isAction(action)) {
			process.stderr.write(chalk.red(`Unknown backend action: ${action}\n`));
			process.exitCode = 1;
			return;
		}

		if (action === "doctor") {
			const report = await collectBackendDoctor({ pruned });
			if (flags.json === true) {
				writeJson(report);
				return;
			}
			console.log(`hosts: ${report.hostCount}`);
			for (const host of report.live) {
				console.log(
					`  pid ${host.pid} v${host.version}${host.own ? " (own)" : ""} at ${host.gatewayUrl ?? host.webUrl ?? host.baseUrl}`,
				);
				if (host.instanceRoot) console.log(`    instance root: ${host.instanceRoot}`);
			}
			console.log(
				`daemon: ${report.daemon.running ? `running pid ${report.daemon.pid}` : report.daemon.stale ? "stale record" : "stopped"}`,
			);
			console.log(`config root:  ${report.roots.config}`);
			console.log(`sessions:     ${report.roots.sessions}`);
			console.log(`replicas:     ${report.roots.replicas} (${report.replicas.length})`);
			console.log(
				`models.yml:   ${report.roots.models}${report.roots.modelsMtimeMs === null ? " (missing)" : ` @ ${new Date(report.roots.modelsMtimeMs).toISOString()}`}`,
			);
			console.log(`stale removed: ${report.staleRemoved}`);
			if (report.modelsChangedAfterStart) {
				console.log(
					chalk.yellow(
						"models.yml changed after the live host started; run `backend migrate`/restart if new models do not appear.",
					),
				);
			}
			return;
		}

		if (action === "logs") {
			const status = await daemonStatus();
			const lines = await readDaemonLogTail(status.logPath);
			process.stdout.write(`${lines.join("\n")}\n`);
			return;
		}

		if (action === "on") {
			const live = listServeRegistrations({ includeOwn: true }).filter(entry => isPidAlive(entry.pid));
			if (live.length > 1) {
				process.stderr.write(
					chalk.red(
						`${live.length} backends are already running (${live.map(entry => `pid ${entry.pid}`).join(", ")}); stop all but one before enabling backend mode.\n`,
					),
				);
				process.exitCode = 1;
				return;
			}
			const configured = (flags.workspace ?? "").trim() || (await readBackendWorkspaceSetting());
			const stableDefault = defaultCoordinatorWorkspace();
			const usingStableDefault = configured.length === 0 || path.resolve(configured) === path.resolve(stableDefault);
			const workspace = path.resolve(configured || stableDefault);
			if (usingStableDefault) {
				await fs.mkdir(workspace, { recursive: true, mode: 0o700 }).catch(() => {});
			}
			const stat = await fs.stat(workspace).catch(() => null);
			if (!stat?.isDirectory()) {
				process.stderr.write(chalk.red(`Default workspace is not a directory: ${workspace}\n`));
				process.exitCode = 1;
				return;
			}
			await writeBackendWorkspaceSetting(workspace);
			await writeBackendEnabledSetting(true);
			const current = await daemonStatus();
			if (current.running && current.gatewayUrl) {
				// `on` during a drain cancels it; an older backend without the
				// endpoint is left alone and simply keeps serving.
				await setDrainState(current.gatewayUrl, false).catch(() => {});
			}
			const webConfig = await WebConfig.load();
			const access = resolveServeAccess({
				flags: {},
				config: webConfig.getData(),
				env: process.env,
			});
			if (!access.ok) {
				await writeBackendEnabledSetting(false);
				process.stderr.write(chalk.red(`Refusing to start backend: ${access.error}\n`));
				process.exitCode = 1;
				return;
			}
			const result = await startDaemon({
				access: access.access,
				cwd: workspace,
				webPort: DAEMON_DEFAULT_WEB_PORT,
				statsPort: DAEMON_DEFAULT_STATS_PORT,
				gatewayPort: DAEMON_DEFAULT_GATEWAY_PORT,
			});
			printStart(result);
			if (result.action === "failed") await writeBackendEnabledSetting(false);
			if (result.exitCode !== 0) process.exitCode = result.exitCode;
			return;
		}

		if (action === "off") {
			await writeBackendEnabledSetting(false);
			const current = await daemonStatus();
			if (flags.force !== true && current.running && !current.gatewayUrl) {
				await writeBackendEnabledSetting(true);
				process.stderr.write(
					chalk.red(
						"The backend has no gateway URL, so active turns cannot be drained; use --force to stop it.\n",
					),
				);
				process.exitCode = 1;
				return;
			}
			if (flags.force !== true && current.running && current.gatewayUrl) {
				try {
					await setDrainState(current.gatewayUrl, true);
				} catch (error) {
					await writeBackendEnabledSetting(true);
					process.stderr.write(
						chalk.red(
							`Could not put the backend into drain mode (${error instanceof Error ? error.message : String(error)}); use --force to stop it without draining.\n`,
						),
					);
					process.exitCode = 1;
					return;
				}
			}
			let lastWait = "";
			const result = await stopDaemon({
				drain: flags.force !== true,
				drainTimeoutSeconds: flags.timeout ?? 0,
				onDrainWait: ids => {
					const key = ids.join(",");
					if (flags.json !== true && key !== lastWait) {
						lastWait = key;
						console.log(chalk.dim(`Waiting for ${ids.length} running session(s): ${ids.join(", ")}`));
					}
				},
				shouldCancel: async () => await readBackendEnabledSetting({ settings: await Settings.loadReadOnly() }),
			});
			if (result.action === "drain-cancelled" && current.gatewayUrl) {
				await setDrainState(current.gatewayUrl, false).catch(() => {});
			} else if (result.action === "failed") {
				if (current.gatewayUrl) await setDrainState(current.gatewayUrl, false).catch(() => {});
				await writeBackendEnabledSetting(result.status.running);
			}
			let recovered: BackendReplicaRecoveryResult | undefined;
			if (result.action === "stopped" || result.action === "not-running" || result.action === "cleaned-stale") {
				recovered = await recoverBackendReplicas().catch(error => {
					logger.warn("Failed to recover backend session replicas", { error: String(error) });
					return undefined;
				});
			}
			if (flags.json === true) {
				writeJson({ ...result, recovered });
				if (result.exitCode !== 0) process.exitCode = result.exitCode;
				return;
			}
			if (recovered && recovered.imported + recovered.updated > 0) {
				console.log(
					chalk.dim(`Recovered ${recovered.imported + recovered.updated} backend session(s) into resume history.`),
				);
			}
			if (result.action === "stopped") console.log(chalk.green(`Stopped the backend (pid ${result.pid}).`));
			else if (result.action === "not-running") console.log(chalk.dim("Backend is not running."));
			else if (result.action === "cleaned-stale") console.log(chalk.dim("Removed a stale backend record."));
			else if (result.action === "drain-cancelled")
				console.log(chalk.dim("Backend mode was re-enabled; draining cancelled and the backend is still running."));
			else process.stderr.write(chalk.red(`${result.message ?? "Failed to stop the backend."}\n`));
			if (result.exitCode !== 0) process.exitCode = result.exitCode;
			return;
		}

		if (action === "migrate") {
			const results = await migrateBackends({
				cwd: process.cwd(),
				...(flags.wait !== undefined && flags.wait > 0 ? { timeoutMs: flags.wait * 1_000 } : {}),
			});
			const recovered = await recoverBackendReplicas().catch(error => {
				logger.warn("Failed to recover backend session replicas", { error: String(error) });
				return undefined;
			});
			if (flags.json === true) {
				writeJson({
					action,
					results: results.map(({ target, result }) => ({ target: summarizeTarget(target), result })),
					recovered,
				});
			} else {
				if (results.length === 0) console.log(chalk.dim("No live backend found."));
				for (const { target, result } of results) {
					if (result.status === "current" || result.status === "skipped") {
						console.log(chalk.dim(`pid ${target.identity.pid} v${target.identity.version}: ${result.message}`));
						continue;
					}
					printControlResult("migrate", target, result);
				}
				if (recovered && recovered.imported + recovered.updated > 0) {
					console.log(
						chalk.dim(
							`Recovered ${recovered.imported + recovered.updated} backend session(s) into resume history.`,
						),
					);
				}
			}
			if (results.some(({ result }) => result.status === "busy" || result.status === "failed")) {
				process.exitCode = 1;
			}
			return;
		}

		if (action === "handoff" || action === "restart") {
			const selected = await selectBackendTarget({ url: flags["gateway-url"] });
			if (!selected.target) {
				process.stderr.write(chalk.red(`${selected.error ?? "No live backend found."}\n`));
				process.exitCode = 1;
				return;
			}
			const target = selected.target;
			const result =
				action === "handoff"
					? await handoffBackend(target, process.cwd())
					: await restartBackend(target, {
							cwd: process.cwd(),
							force: flags.force === true,
							...(flags.timeout !== undefined && flags.timeout > 0 ? { timeoutMs: flags.timeout * 1_000 } : {}),
						});
			if (flags.json === true) {
				writeJson({ action, target: summarizeTarget(target), result });
				if (result.status !== "ok") process.exitCode = 1;
				return;
			}
			printControlResult(action, target, result);
			if (result.status !== "ok") process.exitCode = 1;
			return;
		}

		const enabled = await readBackendEnabledSetting();
		const workspace = await readBackendWorkspaceSetting();
		const status = await daemonStatus();
		const ids = await runningSessions(status.gatewayUrl);
		const draining = await drainState(status.gatewayUrl);
		const liveRegistrations = listServeRegistrations({ includeOwn: true }).filter(entry => isPidAlive(entry.pid));
		const liveBackends = liveRegistrations.filter(entry => entry.own !== true).length;
		const ownBackends = liveRegistrations.filter(entry => entry.own === true).length;
		const targets = await liveBackendTargets({ includeOwn: true });
		const targetStates = await Promise.all(
			targets.map(async target => ({ target, workState: await fetchBackendWorkState(target) })),
		);
		if (flags.json === true) {
			writeJson({
				enabled,
				workspace,
				status,
				runningSessions: ids,
				liveBackends,
				ownBackends,
				draining,
				targets: targetStates.map(({ target, workState }) => ({
					pid: target.identity.pid,
					version: target.identity.version,
					baseUrl: target.baseUrl,
					instanceRoot: target.instanceRoot ?? null,
					own: target.own,
					ports: {
						web: target.identity.webUrl ?? null,
						gateway: target.identity.gatewayUrl ?? null,
						stats: target.identity.statsUrl ?? null,
					},
					workState,
					handoffSafe: workState?.idle === true,
					restartSafe: workState?.idle === true,
				})),
			});
			return;
		}
		printStatus(enabled, workspace, status, ids, liveBackends, ownBackends, draining);
		for (const { target, workState } of targetStates) {
			printTarget(target, workState);
		}
	}
}

function summarizeTarget(target: BackendTargetInfo): Record<string, unknown> {
	return {
		pid: target.identity.pid,
		version: target.identity.version,
		baseUrl: target.baseUrl,
		instanceRoot: target.instanceRoot ?? null,
		own: target.own,
		ports: {
			web: target.identity.webUrl ?? null,
			gateway: target.identity.gatewayUrl ?? null,
			stats: target.identity.statsUrl ?? null,
		},
	};
}

function printTarget(
	target: BackendTargetInfo,
	workState: { idle: boolean; reasons: string[]; liveSessions: number } | null,
): void {
	console.log(
		chalk.dim(
			`  Instance:     pid ${target.identity.pid} v${target.identity.version}${
				target.own ? " (isolated own backend)" : ""
			}`,
		),
	);
	console.log(chalk.dim(`  Gateway:      ${target.identity.gatewayUrl ?? target.baseUrl}`));
	console.log(chalk.dim(`  Web:          ${target.identity.webUrl ?? "(none)"}`));
	console.log(chalk.dim(`  Stats:        ${target.identity.statsUrl ?? "(none)"}`));
	if (target.instanceRoot) console.log(chalk.dim(`  Root:         ${target.instanceRoot}`));
	if (workState) {
		console.log(
			chalk.dim(
				`  Active work:  ${workState.reasons.length} blocker(s), ${workState.liveSessions} live session(s) — ` +
					`${workState.idle ? "handoff/restart safe" : "busy"}`,
			),
		);
	} else {
		console.log(chalk.dim("  Active work:  unknown (work-state endpoint unavailable)"));
	}
}

function printControlResult(action: string, target: BackendTargetInfo, result: ControlResult): void {
	if (result.status === "ok") {
		console.log(chalk.green(result.message));
		return;
	}
	if (result.status === "busy") {
		console.log(chalk.yellow(`${action} refused: the backend is busy.`));
		for (const reason of result.reasons) console.log(chalk.dim(`  - ${reason}`));
		console.log(chalk.dim(`\n  Start a side-by-side backend:  zetacode --backend-own`));
		if (action === "restart")
			console.log(chalk.dim("  Force now (flushes sessions first): zetacode backend restart --force"));
		else console.log(chalk.dim("  Force restart:                zetacode backend restart --force"));
		return;
	}
	process.stderr.write(chalk.red(`${result.message}\n`));
	if (result.workState && !result.workState.idle) {
		for (const reason of result.workState.reasons) process.stderr.write(chalk.dim(`  - ${reason}\n`));
	}
}

function writeJson(value: unknown): void {
	process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
