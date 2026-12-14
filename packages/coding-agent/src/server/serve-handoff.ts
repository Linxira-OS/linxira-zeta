/**
 * Safe version handoff: replace a running `zetacode serve` with another
 * version without dropping work or session files.
 *
 * The old process is the only one that can release its ports, so it performs
 * the swap itself after the client's request was accepted:
 *
 *   1. the request path already proved the backend idle (no turns, dialogs,
 *      queued input, subagents) and flipped the gateway drain gate, so no new
 *      work is admitted;
 *   2. transcripts are flushed; the listeners are shut down, withdrawing the
 *      identity/registration and releasing web/gateway/stats ports;
 *   3. the replacement command is spawned with the old ports and environment;
 *   4. once the replacement answers its identity on the old gateway URL, the
 *      old process exits;
 *   5. if it does not answer in time (or exits), the replacement is killed and
 *      the old process re-execs itself with its own argv, restoring service.
 *
 * Session files live on disk under the generic session store and are never
 * touched here, so both the success and rollback paths keep them.
 */
import { spawn } from "node:child_process";
import { appendBackendAudit, type BackendAuditEntry } from "../backend/audit";
import { withoutUpstreamPreloads } from "../backend/child-env";
import { terminateProcessTree } from "../backend/own-host";
import { isPidAlive, probeServeIdentity } from "./serve-registry";
import type { ServeHandoffRequest } from "./serve-control";
import type { ServeIdentity } from "./web-gateway/identity";

export interface HandoffSwapOptions {
	request: ServeHandoffRequest;
	/** This process's pid (the replacement must differ). */
	oldPid: number;
	/** Old gateway URL polled for the replacement's identity. */
	gatewayUrl: string;
	oldVersion: string;
	env?: NodeJS.ProcessEnv;
	cwd?: string;
	/** Flush every live transcript before the listeners go down. */
	flush: () => Promise<{ flushed: number; failed: string[] }>;
	/** Close listeners and withdraw discovery (idempotent). */
	shutdown: () => Promise<void>;
	/** Re-exec this process with its own argv after a failed handoff. */
	reexec: () => void;
	/** Test seams. */
	spawn?: (input: { command: string[]; cwd: string; env: NodeJS.ProcessEnv }) => { pid: number; kill(): void };
	probe?: typeof probeServeIdentity;
	sleep?: (ms: number) => Promise<unknown>;
	now?: () => number;
	audit?: (entry: BackendAuditEntry) => void;
}

export interface HandoffSwapResult {
	status: "handed-off" | "rolled-back";
	pid: number | null;
	reason?: string;
}

const DEFAULT_HANDOFF_TIMEOUT_MS = 30_000;

function spawnReplacement(input: { command: string[]; cwd: string; env: NodeJS.ProcessEnv }): {
	pid: number;
	kill(): void;
} {
	const child = spawn(input.command[0]!, input.command.slice(1), {
		cwd: input.cwd,
		env: input.env,
		stdio: "ignore",
		windowsHide: true,
	});
	child.unref();
	return { pid: child.pid ?? 0, kill: () => terminateProcessTree(child.pid ?? 0, "SIGKILL") };
}

/** Poll the old gateway until the replacement answers with a different pid. */
async function awaitReplacement(
	options: HandoffSwapOptions,
	pid: number,
	timeoutMs: number,
): Promise<ServeIdentity | null> {
	const probe = options.probe ?? probeServeIdentity;
	const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
	const deadline = (options.now ?? Date.now)() + timeoutMs;
	for (;;) {
		const identity = await probe(options.gatewayUrl, { timeoutMs: 1_000 });
		if (identity && identity.pid === pid) return identity;
		if (!isPidAlive(pid) && identity === null) return null;
		if ((options.now ?? Date.now)() >= deadline) return null;
		await sleep(150);
	}
}

/**
 * Run an accepted handoff. Resolves only on rollback: the success path calls
 * `process.exit(0)` inside `reexec`? No — the caller exits so tests can observe
 * the result; `serve.ts` exits when this returns `handed-off`.
 */
export async function runHandoffSwap(options: HandoffSwapOptions): Promise<HandoffSwapResult> {
	const audit = options.audit ?? appendBackendAudit;
	const timeoutMs = Math.max(1_000, options.request.timeoutMs ?? DEFAULT_HANDOFF_TIMEOUT_MS);
	const command = options.request.command;
	const baseAudit = {
		action: "handoff" as const,
		nonce: options.request.nonce,
		from: { pid: options.oldPid, version: options.oldVersion },
		ports: (() => {
			try {
				const url = new URL(options.gatewayUrl);
				return { gateway: Number(url.port) || null };
			} catch {
				return undefined;
			}
		})(),
	};

	let flushed: { flushed: number; failed: string[] } = { flushed: 0, failed: [] };
	try {
		flushed = await options.flush();
	} catch (error) {
		audit({ ...baseAudit, result: "flush-failed", error: String(error) });
		return { status: "rolled-back", pid: null, reason: `flush failed: ${String(error)}` };
	}

	try {
		await options.shutdown();
	} catch (error) {
		audit({ ...baseAudit, result: "shutdown-failed", error: String(error) });
		options.reexec();
		return { status: "rolled-back", pid: null, reason: `shutdown failed: ${String(error)}` };
	}

	let replacement: { pid: number; kill(): void } | null = null;
	try {
		replacement = (options.spawn ?? spawnReplacement)({
			command,
			cwd: options.request.cwd ?? options.cwd ?? process.cwd(),
			env: withoutUpstreamPreloads(options.env ?? process.env),
		});
		if (!Number.isSafeInteger(replacement.pid) || replacement.pid <= 0) {
			throw new Error("the replacement did not report a pid");
		}
		const identity = await awaitReplacement(options, replacement.pid, timeoutMs);
		if (!identity) throw new Error(`the replacement did not answer within ${timeoutMs}ms`);
		audit({
			...baseAudit,
			to: { pid: identity.pid, version: identity.version },
			flushed: flushed.flushed,
			result: "handed-off",
		});
		return { status: "handed-off", pid: identity.pid };
	} catch (error) {
		replacement?.kill();
		audit({
			...baseAudit,
			result: "rolled-back",
			error: error instanceof Error ? error.message : String(error),
			flushed: flushed.flushed,
			flushFailed: flushed.failed.length > 0 ? flushed.failed : undefined,
		});
		options.reexec();
		return {
			status: "rolled-back",
			pid: null,
			reason: error instanceof Error ? error.message : String(error),
		};
	}
}
