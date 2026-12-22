/**
 * `zetacode serve` — 一键启动 Stats Dashboard + 兜底页面
 *
 * 使用 ZetaServer 统一 HTTP 反向代理，将 Stats Dashboard、Web Gateway 和
 * Team/Rooms/IM/Models/Board 兜底页面放在同一个端口。
 *
 * 启动前先做实例发现（见 `../server/serve-registry.ts`）：本机已有健康且
 * **同版本**的实例占着目标端口时，复用而不重复监听；版本不符时明确拒绝并
 * 给出选项，绝不静默抢占。
 */

import { CLI_BIN_NAME, logger, VERSION } from "@linxiraos/pi-utils";
import { Command, Flags } from "@linxiraos/pi-utils/cli";
import chalk from "chalk";
import { hostPortsFromEnv } from "../backend/ports";
import { WebConfig } from "../config/web-config";
import { readBackendAutostartSetting } from "../autostart/setting";
import { readBackendEnabledSetting } from "../backend/setting";
import { formatAccessUrl, resolveServeAccess } from "../server/serve-access";
import { discoverServeInstance, planServeStart, serveRegistryPath } from "../server/serve-registry";
import { registerServeHandoffHandler, registerServeRestartHandler } from "../server/serve-control";
import { ensureAgentDirEnv } from "../server/web-gateway";
import type { ServeIdentity } from "../server/web-gateway/identity";
import { startZetaServer, type ZetaServerInstance } from "../server/zeta-server";
import { backendWorkState, flushBackendSessions, waitForBackendIdle } from "../server/idle-state";
import { setGatewayDraining } from "../server/web-gateway/draining";
import * as fs from "node:fs";
import { runHandoffSwap } from "../server/serve-handoff";
import { appendBackendAudit } from "../backend/audit";
import { spawnHostedProcess } from "../backend/hosted-spawn";
import * as path from "node:path";
import { OWN_RETIRE_MARKER } from "../backend/own-host";
import { configureProcessExecutionHost } from "../exec/execution-layout";

/** Identity lines shared by the reuse / mismatch reports. */
function reportInstance(identity: ServeIdentity): void {
	const detail = [
		`pid ${identity.pid}`,
		`version ${identity.version}`,
		identity.startedAt ? `started ${identity.startedAt}` : null,
	]
		.filter(Boolean)
		.join(", ");
	console.log(chalk.dim(`    ${detail}`));
	if (identity.webUrl) console.log(chalk.dim(`    Pages:       ${identity.webUrl}`));
	if (identity.gatewayUrl) console.log(chalk.dim(`    Web Gateway: ${identity.gatewayUrl}`));
	if (identity.statsUrl) console.log(chalk.dim(`    Stats:       ${identity.statsUrl}`));
}

const SERVE_DEFAULT_PORTS = hostPortsFromEnv();

export default class Serve extends Command {
	static description = "Start the Stats Dashboard and Zeta pages (no browser)";

	static flags = {
		"stats-port": Flags.integer({
			char: "s",
			description: "Port for the Stats Dashboard",
			default: SERVE_DEFAULT_PORTS.statsPort,
		}),
		"web-port": Flags.integer({
			char: "w",
			description: "HTTP front-door port (pages and API)",
			default: SERVE_DEFAULT_PORTS.webPort,
		}),
		host: Flags.string({
			description: "Public bind hostname (non-loopback requires remote.token + TLS or --allow-plain-http)",
		}),
		tls: Flags.boolean({
			description: "Force the built-in TLS listener (requires --tls-cert and --tls-key)",
			default: false,
		}),
		"tls-cert": Flags.string({
			description: "PEM certificate chain for the built-in TLS listener",
		}),
		"tls-key": Flags.string({
			description: "PEM private key for the built-in TLS listener",
		}),
		"allow-plain-http": Flags.boolean({
			description: "Allow a plaintext non-loopback bind (default: refused; use TLS or a TLS reverse proxy)",
			default: false,
		}),
		"gateway-port": Flags.integer({
			char: "g",
			description: "Port for the Web Gateway (127.0.0.1 only)",
			default: SERVE_DEFAULT_PORTS.gatewayPort,
		}),
		"no-browser": Flags.boolean({
			description: "Don't open the browser automatically (default)",
			default: true,
		}),
		"stats-only": Flags.boolean({
			description: "Start only the Stats Dashboard (no pages/front door)",
			default: false,
		}),
		"web-only": Flags.boolean({
			description: "Start only the HTTP front door (no Stats Dashboard)",
			default: false,
		}),
		channels: Flags.boolean({
			description:
				"Start IM channels (WeChat/Feishu/Telegram/Discord/QQ); also enabled when any channel is enabled in web.yml",
			default: false,
		}),
		"no-channels": Flags.boolean({
			description: "Force IM channels off even when web.yml enables one (isolated instances)",
			default: false,
		}),
		"own-instance": Flags.string({
			description:
				"Isolated instance runtime root: publish a per-pid registration with own/instanceRoot and allow idle self-retire",
		}),
		"idle-retire-ms": Flags.integer({
			description: "Idle time before a superseded isolated instance exits (default 60000ms)",
			default: 60_000,
		}),
		autostart: Flags.boolean({
			description:
				"Installed OS component entry point: exit quietly unless backend.autostart is enabled in the global user config",
			default: false,
		}),
	};

	async run(): Promise<void> {
		ensureAgentDirEnv();
		// A backend host has no terminal surface: every session it creates gets
		// the hosted execution host and hidden console layout explicitly. No
		// ambient hosted-shell or PTY kill-switch environment variable is needed.
		configureProcessExecutionHost("hosted");

		const { flags } = await this.parse(Serve);

		// The OS component (systemd timer / Task Scheduler) launches `serve`
		// with this flag. The global config is the single decision; the unit
		// never starts a backend the user turned off, and an OS-disabled unit
		// cannot be re-enabled by this process.
		if (flags.autostart && !(await readBackendEnabledSetting())) {
			console.log(
				chalk.dim(
					`  ${CLI_BIN_NAME}: backend.enabled is off in the global config; not starting the background backend.`,
				),
			);
			return;
		}
		if (flags.autostart && !(await readBackendAutostartSetting())) {
			console.log(
				chalk.dim(
					`  ${CLI_BIN_NAME}: backend.autostart is off in the global config; not starting the background backend.`,
				),
			);
			return;
		}

		const statsPort = flags["stats-port"];
		const webPort = flags["web-port"];
		const gatewayPort = flags["gateway-port"];
		const noBrowser = flags["no-browser"];
		const statsOnly = flags["stats-only"];
		const webOnly = flags["web-only"];

		console.log(chalk.bold(`\n  ${CLI_BIN_NAME} Serve\n`));

		// Exposure before discovery: host/TLS come from the flag > web.yml >
		// env chain, and a configuration that would expose the control plane
		// unsafely is refused here, before any child process or socket.
		const webConfig = await WebConfig.load();
		const access = resolveServeAccess({
			flags: {
				host: flags.host,
				tls: flags.tls,
				tlsCert: flags["tls-cert"],
				tlsKey: flags["tls-key"],
				allowPlainHttp: flags["allow-plain-http"],
			},
			config: webConfig.getData(),
			env: process.env,
		});
		if (!access.ok) {
			console.log(chalk.red(`  Refusing to start: ${access.error}\n`));
			process.exitCode = 1;
			return;
		}
		for (const warning of access.warnings) {
			console.log(chalk.yellow(`  Warning: ${warning}`));
		}

		// Discovery before binding: one machine profile runs one Serve instance
		// (ADR-0180). A live instance anywhere in this registry root is the
		// owner — same version is reused, a different version is refused with
		// options; only explicit `--own-instance` launches bind their own ports.
		// `--stats-only` has no HTTP front door, so it skips discovery and the
		// server-side ownership lock decides whether another Serve already owns
		// the profile.
		const isolatedOwn = flags["own-instance"] !== undefined;
		const targetUrl = formatAccessUrl(access.access, webPort);
		const plan = statsOnly
			? ({ action: "start", stale: null, other: null } as const)
			: planServeStart({
					discovery: await discoverServeInstance({ targetUrl }),
					targetUrl,
					currentVersion: VERSION,
					isolated: isolatedOwn,
				});

		if (plan.stale) {
			console.log(chalk.dim(`  Removed a stale registration (pid ${plan.stale.pid} is no longer running).`));
		}

		if (plan.action === "reuse") {
			console.log(chalk.green(`  A running ${CLI_BIN_NAME} serve instance already owns this machine profile.\n`));
			reportInstance(plan.identity);
			console.log(chalk.dim(`\n  Reusing it — this process exits without a second listener.`));
			console.log(
				chalk.dim(
					`  Isolated own instance:      ${CLI_BIN_NAME} serve --own-instance <empty-dir> --web-port 30241 --gateway-port 30242`,
				),
			);
			console.log(chalk.dim(`  Restart it:                 stop pid ${plan.identity.pid}, then start serve again`));
			console.log(chalk.dim(`  Registry:                   ${serveRegistryPath()}\n`));
			return;
		}

		if (plan.action === "version-mismatch") {
			console.log(
				chalk.yellow(
					`  A different ${CLI_BIN_NAME} version already owns this machine profile — refusing to start a second Serve.\n`,
				),
			);
			reportInstance(plan.identity);
			console.log(chalk.dim(`    This CLI:    version ${VERSION}`));
			console.log(chalk.dim(`\n  Options:`));
			console.log(chalk.dim(`    • stop the running instance (pid ${plan.identity.pid}), then start serve again`));
			console.log(
				chalk.dim(
					`    • start an isolated own instance: ${CLI_BIN_NAME} serve --own-instance <empty-dir> --web-port 30241 --gateway-port 30242`,
				),
			);
			if (plan.identity.webUrl) {
				console.log(chalk.dim(`    • keep using the running one:     open ${plan.identity.webUrl}`));
			}
			console.log(chalk.dim(`    Registry:                         ${serveRegistryPath()}\n`));
			process.exitCode = 1;
			return;
		}

		if (plan.other) {
			console.log(
				chalk.dim(
					`  Another ${CLI_BIN_NAME} serve (pid ${plan.other.pid}, version ${plan.other.version}) is running${
						plan.other.webUrl ? ` at ${plan.other.webUrl}` : ""
					}; starting the isolated instance on ${targetUrl}.`,
				),
			);
		}

		let instance: ZetaServerInstance | null = null;
		try {
			instance = await startZetaServer({
				port: webPort,
				host: access.access.host,
				tls: access.access.tls,
				allowPlainHttp: access.access.allowPlainHttp,
				statsPort,
				gatewayPort,
				noBrowser,
				statsOnly,
				webOnly,
				channels: flags.channels,
				noChannels: flags["no-channels"],
				...(flags["own-instance"] ? { instanceRoot: path.resolve(flags["own-instance"]) } : {}),
			});

			// `/restart` from any attached client lands here. Shut the listeners
			// down first (withdrawing discovery) and replace the process with the
			// same argv, so the operator's launch flags and service manager
			// contract survive the restart.
			const spawnServeReplacement = (): void => {
				// A background/hosted replacement never inherits this process's
				// stdio or console: output appends to the daemon log, Windows uses
				// CREATE_NO_WINDOW (not a bare DETACHED_PROCESS), POSIX setsids.
				const child = spawnHostedProcess({
					command: [process.execPath, ...process.argv.slice(1)],
					cwd: process.cwd(),
					env: process.env,
				});
				child.unref();
				process.exit(0);
			};
			registerServeRestartHandler(async () => {
				console.log(chalk.dim("\n  Restarting serve..."));
				await instance?.shutdown().catch(() => {});
				registerServeRestartHandler(null);
				spawnServeReplacement();
			});

			// Version handoff: a newer client asks this process to step aside. The
			// busy decision is answered synchronously; an accepted swap runs after
			// the response flushes, flushes transcripts, releases the ports, starts
			// the replacement, and re-execs this process if that fails.
			let handoffInFlight = false;
			const reexecSelf = (): void => {
				spawnServeReplacement();
			};
			registerServeHandoffHandler(async request => {
				if (handoffInFlight) return { status: "busy", reasons: ["a handoff is already in progress"] };
				const state = backendWorkState();
				if (!state.idle) {
					// A version update may wait for the current turn/dialog/subagent
					// instead of killing it or forcing a side-by-side instance.
					if (request.waitForIdle !== true) return { status: "busy", reasons: state.reasons };
					handoffInFlight = true;
					// Refuse new prompts while the existing work drains. State reads
					// and aborts stay available, so a running turn can finish normally.
					setGatewayDraining(true);
					const waitMs = Math.min(Math.max(1_000, request.waitTimeoutMs ?? 30 * 60_000), 24 * 60 * 60_000);
					const drained = await waitForBackendIdle({ timeoutMs: waitMs });
					if (!drained.idle) {
						handoffInFlight = false;
						setGatewayDraining(false);
						return { status: "busy", reasons: drained.reasons };
					}
				}
				handoffInFlight = true;
				// Stop admitting work immediately; the swap itself runs after the
				// HTTP response has flushed.
				setGatewayDraining(true);
				setTimeout(() => {
					void (async () => {
						const result = await runHandoffSwap({
							request,
							oldPid: process.pid,
							gatewayUrl: instance?.gatewayUrl ?? `http://127.0.0.1:${gatewayPort}`,
							oldVersion: VERSION,
							flush: () => flushBackendSessions(),
							shutdown: async () => {
								registerServeHandoffHandler(null);
								registerServeRestartHandler(null);
								await instance?.shutdown().catch(() => {});
							},
							reexec: () => reexecSelf(),
						});
						if (result.status === "handed-off") process.exit(0);
						handoffInFlight = false;
						setGatewayDraining(false);
					})();
				}, 150);
				return { status: "ready" };
			});

			// Idle self-retire: a newer own instance marks this runtime root as
			// superseded. Exit only after the mark is older than the TTL and no
			// client/session/turn/subagent remains; sessions stay on disk.
			const ownRoot = flags["own-instance"] ? path.resolve(flags["own-instance"]) : null;
			if (ownRoot) {
				const retireTimer = setInterval(() => {
					void (async () => {
						let marker: { at?: string; byPid?: number; ttlMs?: number } | null = null;
						try {
							marker = JSON.parse(fs.readFileSync(path.join(ownRoot, OWN_RETIRE_MARKER), "utf8"));
						} catch {
							return;
						}
						if (!marker || typeof marker.byPid !== "number") return;
						const markedAt = Date.parse(marker.at ?? "");
						const ttl = Number.isFinite(marker.ttlMs) ? Number(marker.ttlMs) : flags["idle-retire-ms"];
						if (!Number.isFinite(markedAt) || Date.now() - markedAt < ttl) return;
						const state = backendWorkState();
						// Live sessions include the internal coordinator; only an
						// attached client (SSE/protocol) keeps a superseded instance up.
						if (!state.idle || state.clients > 0) return;
						appendBackendAudit({
							action: "self-retire",
							result: "exited",
							from: { pid: process.pid, version: VERSION },
							instanceRoot: ownRoot,
							reasons: [`superseded by pid ${marker.byPid}`],
						});
						console.log(chalk.dim(`\n  Superseded and idle for ${ttl}ms; retiring (sessions kept on disk).`));
						clearInterval(retireTimer);
						registerServeHandoffHandler(null);
						registerServeRestartHandler(null);
						await instance?.shutdown().catch(() => {});
						process.exit(0);
					})();
				}, 5_000);
				retireTimer.unref?.();
			}

			if (!webOnly && instance.statsUrl) {
				console.log(chalk.green(`  Stats Dashboard:  ${instance.statsUrl}`));
			}
			if (!statsOnly && instance.url) {
				console.log(chalk.green(`  Pages:            ${instance.url}`));
			}
			if (!statsOnly && instance.gatewayUrl) {
				console.log(chalk.green(`  Web Gateway:      ${instance.gatewayUrl}`));
			}
			if (!access.access.loopback) {
				console.log(
					chalk.dim(
						`\n  Exposed on ${access.access.host} (${access.access.scheme.toUpperCase()}). Pair a phone from Settings → Remote Access (QR carries the URL and token).`,
					),
				);
			}

			console.log(chalk.dim(`\n  Press Ctrl+C to stop all services\n`));

			// Graceful shutdown. `shutdown()` withdraws the registration file and
			// the identity endpoint, so the next start sees a clean slate.
			const shutdown = async () => {
				console.log(chalk.dim("\n  Shutting down..."));
				registerServeRestartHandler(null);
				registerServeHandoffHandler(null);
				if (instance) {
					await instance.shutdown().catch(() => {});
				}
				process.exit(0);
			};

			process.on("SIGINT", () => void shutdown());
			process.on("SIGTERM", () => void shutdown());

			// Keep the process alive until a signal handler exits it.
			await Promise.withResolvers<void>().promise;
		} catch (err) {
			logger.error("Failed to start Zeta Server", {
				error: err instanceof Error ? err.message : String(err),
			});
			console.log(chalk.red(`  Failed to start: ${err instanceof Error ? err.message : err}`));
			if (instance) {
				await instance.shutdown().catch(() => {});
			}
			process.exit(1);
		}
	}
}
