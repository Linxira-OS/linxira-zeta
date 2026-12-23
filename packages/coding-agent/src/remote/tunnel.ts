/**
 * Managed Remote SSH tunnel (ADR-0195).
 *
 * `ssh -N -L 127.0.0.1:<ephemeral>:127.0.0.1:<remoteGateway>` exposes only the
 * remote serve gateway to this machine's loopback. SSH is the transport and
 * authentication boundary; remote serve remains loopback-only. No shell or
 * arbitrary remote command is involved, and the child is always terminated
 * with the handle.
 */
import * as net from "node:net";
import { ptree } from "@linxiraos/pi-utils";
import { buildSshTarget } from "../ssh/utils";

export interface RemoteSshTunnelTarget {
	readonly name: string;
	readonly host: string;
	readonly username?: string;
	readonly port?: number;
	readonly keyPath?: string;
	readonly remotePort: number;
}

export interface TunnelExit {
	readonly code: number | null;
	readonly stderr: string;
}

export interface RemoteSshTunnel {
	readonly host: RemoteSshTunnelTarget;
	readonly localPort: number;
	readonly baseUrl: string;
	readonly exited: Promise<TunnelExit>;
	close(): Promise<void>;
}

export interface TunnelProcess {
	readonly exited: Promise<TunnelExit>;
	kill(): void;
	stderrTail(): string;
}

export interface OpenRemoteSshTunnelOptions {
	signal?: AbortSignal;
	localPort?: number;
	readyTimeoutMs?: number;
	allocatePort?: () => Promise<number>;
	spawn?: (args: readonly string[]) => TunnelProcess;
	probe?: (baseUrl: string, signal: AbortSignal) => Promise<boolean>;
}

const DEFAULT_READY_TIMEOUT_MS = 20_000;
const PROBE_TIMEOUT_MS = 1_000;
const POLL_INTERVAL_MS = 150;

function validatePort(value: number, label: string): void {
	if (!Number.isSafeInteger(value) || value < 1 || value > 65535) {
		throw new Error(`${label} must be an integer between 1 and 65535`);
	}
}

/** Argument vector for the managed tunnel; exported for injection/safety tests. */
export function buildSshTunnelArgs(target: RemoteSshTunnelTarget, localPort: number): string[] {
	validatePort(localPort, "Local tunnel port");
	validatePort(target.remotePort, "Remote gateway port");
	if (target.port !== undefined) validatePort(target.port, "SSH port");
	const destination = buildSshTarget(target.username, target.host);
	const args = [
		"-N",
		"-n",
		"-T",
		"-o",
		"BatchMode=yes",
		"-o",
		"ExitOnForwardFailure=yes",
		"-o",
		"StrictHostKeyChecking=accept-new",
		"-o",
		"ServerAliveInterval=15",
		"-o",
		"ServerAliveCountMax=3",
		"-o",
		"RequestTTY=no",
		"-o",
		"PermitLocalCommand=no",
		// Keep our forward: OpenSSH's ClearAllForwardings also drops `-L`.
		"-L",
		`127.0.0.1:${localPort}:127.0.0.1:${target.remotePort}`,
	];
	if (target.port !== undefined) args.push("-p", String(target.port));
	if (target.keyPath) args.push("-i", target.keyPath);
	args.push(destination);
	return args;
}

/** Loopback-only ephemeral port for the local end of the SSH forward. */
export function allocateLoopbackPort(): Promise<number> {
	const { promise, resolve, reject } = Promise.withResolvers<number>();
	const server = net.createServer();
	server.unref();
	server.once("error", reject);
	server.listen(0, "127.0.0.1", () => {
		const address = server.address();
		if (!address || typeof address === "string") {
			server.close(() => reject(new Error("Could not allocate a loopback tunnel port")));
			return;
		}
		const port = address.port;
		server.close(error => (error ? reject(error) : resolve(port)));
	});
	return promise;
}

function sleep(ms: number): Promise<void> {
	return new Promise(resolve => setTimeout(resolve, ms));
}

export async function probeRemoteGateway(baseUrl: string, signal: AbortSignal): Promise<boolean> {
	try {
		const response = await fetch(`${baseUrl}/api/server/identity`, {
			headers: { accept: "application/json" },
			signal,
		});
		if (!response.ok) return false;
		const body = (await response.json()) as { app?: unknown; version?: unknown; pid?: unknown } | null;
		return body?.app === "zeta" && typeof body.version === "string" && typeof body.pid === "number";
	} catch {
		return false;
	}
}

function defaultSpawn(args: readonly string[]): TunnelProcess {
	const child = ptree.spawn(["ssh", ...args], { stderr: "full" });
	const exited = child
		.wait({ stderr: "full", allowNonZero: true, allowAbort: true })
		.then(result => ({ code: result.exitCode, stderr: result.stderr }))
		.catch(error => ({ code: null, stderr: error instanceof Error ? error.message : String(error) }));
	return {
		exited,
		kill: () => {
			try {
				child.kill();
			} catch {
				// already gone
			}
		},
		stderrTail: () => child.peekStderr(),
	};
}

function stderrHint(text: string): string {
	const trimmed = text.trim();
	if (!trimmed) return "";
	const last = trimmed.split(/\r?\n/).slice(-3).join(" | ");
	return ` (${last.slice(0, 500)})`;
}

/**
 * Start a managed tunnel and wait until the remote serve gateway answers its
 * identity probe. A failed/exited ssh child or timeout always tears down the
 * child before rejecting; callers own the returned handle.
 */
export async function openRemoteSshTunnel(
	target: RemoteSshTunnelTarget,
	options: OpenRemoteSshTunnelOptions = {},
): Promise<RemoteSshTunnel> {
	const localPort = options.localPort ?? (await (options.allocatePort ?? allocateLoopbackPort)());
	validatePort(localPort, "Local tunnel port");
	const readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
	const args = buildSshTunnelArgs(target, localPort);
	const spawn = options.spawn ?? defaultSpawn;
	const probe = options.probe ?? probeRemoteGateway;
	const process = spawn(args);
	const baseUrl = `http://127.0.0.1:${localPort}`;
	let exitResult: TunnelExit | undefined;
	let closed = false;
	let closing: Promise<void> | undefined;
	const exited = process.exited.then(result => {
		exitResult = result;
		return result;
	});
	const close = (): Promise<void> => {
		if (closing) return closing;
		closed = true;
		closing = (async () => {
			if (exitResult) return;
			process.kill();
			await Promise.race([exited, sleep(2_000)]);
		})();
		return closing;
	};
	const label = `${target.username ? `${target.username}@` : ""}${target.host}`;
	const deadline = Date.now() + readyTimeoutMs;
	const signal = options.signal;
	const aborted = (): Error => new Error(`Remote SSH tunnel to ${label} was cancelled`);

	try {
		while (Date.now() < deadline) {
			if (signal?.aborted) throw aborted();
			await Promise.race([exited, sleep(POLL_INTERVAL_MS)]);
			if (exitResult) {
				throw new Error(
					`Remote SSH tunnel to ${label} exited before the remote serve gateway was ready${stderrHint(exitResult.stderr || process.stderrTail())}`,
				);
			}
			const remaining = Math.max(100, Math.min(PROBE_TIMEOUT_MS, deadline - Date.now()));
			const probeSignal = AbortSignal.timeout(remaining);
			if (await probe(baseUrl, probeSignal)) {
				if (signal?.aborted) throw aborted();
				return {
					host: target,
					localPort,
					baseUrl,
					exited,
					close,
				};
			}
		}
		throw new Error(
			`Remote SSH tunnel to ${label} did not become ready within ${Math.round(readyTimeoutMs / 1000)}s; ` +
				`check that \`zetacode serve\` is running on the remote host at 127.0.0.1:${target.remotePort}${stderrHint(exitResult?.stderr || process.stderrTail())}`,
		);
	} catch (error) {
		if (!closed) await close();
		throw error;
	}
}
