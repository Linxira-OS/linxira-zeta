import * as fs from "node:fs";
import * as path from "node:path";
import { getAgentDir, getConfigRootDir, getSessionsDir } from "@linxiraos/pi-utils";
import type { BackendTargetInfo } from "./control";
import { liveBackendTargets } from "./control";
import type { DaemonStatus } from "../commands/daemon";
import { daemonStatus } from "../commands/daemon";

export interface BackendDoctorReport {
	readonly hostCount: number;
	readonly live: ReadonlyArray<{
		readonly pid: number;
		readonly version: string;
		readonly baseUrl: string;
		readonly instanceRoot: string | null;
		readonly own: boolean;
		readonly webUrl: string | null;
		readonly gatewayUrl: string | null;
		readonly statsUrl: string | null;
		readonly startedAt: string;
	}>;
	readonly daemon: Pick<DaemonStatus, "running" | "stale" | "pid" | "cliVersion" | "webUrl" | "gatewayUrl">;
	readonly roots: {
		readonly config: string;
		readonly sessions: string;
		readonly replicas: string;
		readonly models: string;
		readonly modelsMtimeMs: number | null;
	};
	readonly replicas: readonly string[];
	readonly staleRemoved: number;
	/** True when models.yml changed after the newest live host started. */
	readonly modelsChangedAfterStart: boolean;
}

export interface CollectBackendDoctorOptions {
	readonly pruned?: number;
	readonly live?: readonly BackendTargetInfo[];
	readonly daemon?: DaemonStatus;
	readonly configRoot?: string;
	readonly sessionsRoot?: string;
	readonly agentDir?: string;
}

/**
 * Machine-readable backend health: every live registration, the daemon record,
 * the roots a user needs when history looks empty, and the on-disk models.yml
 * timestamp. It reads filesystem metadata only; no backend turn is started.
 */
export async function collectBackendDoctor(options: CollectBackendDoctorOptions = {}): Promise<BackendDoctorReport> {
	const live = options.live ?? (await liveBackendTargets());
	const daemon = options.daemon ?? (await daemonStatus());
	const configRoot = options.configRoot ?? getConfigRootDir();
	const sessionsRoot = options.sessionsRoot ?? getSessionsDir();
	const agentDir = options.agentDir ?? getAgentDir();
	const replicaRoot = path.join(configRoot, "backend");
	const modelsPath = path.join(agentDir, "models.yml");
	let modelsMtimeMs: number | null = null;
	try {
		modelsMtimeMs = fs.statSync(modelsPath).mtimeMs;
	} catch {
		// Missing models.yml is a valid state.
	}
	let replicas: string[] = [];
	try {
		replicas = fs
			.readdirSync(replicaRoot)
			.filter(name => name.endsWith(".jsonl"))
			.sort();
	} catch {
		// No replicas yet.
	}
	return {
		hostCount: live.length,
		live: live.map(target => ({
			pid: target.identity.pid,
			version: target.identity.version,
			baseUrl: target.baseUrl,
			instanceRoot: target.instanceRoot ?? null,
			own: target.own,
			webUrl: target.identity.webUrl ?? null,
			gatewayUrl: target.identity.gatewayUrl ?? null,
			statsUrl: target.identity.statsUrl ?? null,
			startedAt: target.identity.startedAt,
		})),
		daemon: {
			running: daemon.running,
			stale: daemon.stale,
			pid: daemon.pid,
			cliVersion: daemon.cliVersion,
			webUrl: daemon.webUrl,
			gatewayUrl: daemon.gatewayUrl,
		},
		roots: {
			config: configRoot,
			sessions: sessionsRoot,
			replicas: replicaRoot,
			models: modelsPath,
			modelsMtimeMs,
		},
		replicas,
		staleRemoved: options.pruned ?? 0,
		modelsChangedAfterStart:
			modelsMtimeMs !== null &&
			live.some(target => {
				const started = Date.parse(target.identity.startedAt);
				return Number.isFinite(started) && modelsMtimeMs > started;
			}),
	};
}
