/**
 * One launcher for background/hosted `serve` and backend children.
 *
 * These processes are detached from any user terminal: they must never inherit
 * stdio (a backgrounded serve replacement writing into the caller's terminal
 * is a leak and on Windows an inherited console belongs to the launching
 * terminal), and on Windows they must never flash or share a visible console.
 * `windowsHide: true` maps to `CREATE_NO_WINDOW`; keeping `detached` off on
 * Windows avoids a bare `DETACHED_PROCESS` child that has no hidden console for
 * console programs/native libraries, while POSIX detaches with `setsid`.
 */
import { spawn, type ChildProcess, type StdioOptions } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { getBaseConfigRoot } from "@linxiraos/pi-utils";
import { withoutUpstreamPreloads } from "./child-env";

/** Platform spawn options for a background/hosted child with no visible console. */
export function resolveHostedSpawnOptions(platform: NodeJS.Platform = process.platform): {
	detached: boolean;
	windowsHide: true;
} {
	if (platform === "win32") {
		return { detached: false, windowsHide: true };
	}
	return { detached: true, windowsHide: true };
}

/** Default log for a background serve/daemon child (`<config root>/run/daemon.log`). */
export function defaultHostedLogPath(): string {
	return path.join(getBaseConfigRoot(), "run", "daemon.log");
}

export interface SpawnHostedProcessInput {
	command: readonly string[];
	cwd: string;
	env: NodeJS.ProcessEnv;
	/**
	 * Append stdout/stderr to this file. `undefined` uses {@link defaultHostedLogPath};
	 * `null` uses ignored stdio.
	 */
	logPath?: string | null;
	/** Pipe stderr for a caller that reports a tail; stdout stays ignored. */
	captureStderr?: boolean;
}

/**
 * Spawn a background/hosted child with hidden stdio and no visible console.
 * Callers `unref()` it and decide whether to await its spawn event.
 */
export function spawnHostedProcess(input: SpawnHostedProcessInput): ChildProcess {
	const [application, ...args] = input.command;
	if (!application) throw new Error("spawnHostedProcess: empty command");
	let stdio: StdioOptions;
	let logFd: number | undefined;
	if (input.captureStderr) {
		stdio = ["ignore", "ignore", "pipe"];
	} else if (input.logPath === null) {
		stdio = "ignore";
	} else {
		const logPath = input.logPath ?? defaultHostedLogPath();
		fs.mkdirSync(path.dirname(logPath), { recursive: true, mode: 0o700 });
		logFd = fs.openSync(logPath, "a", 0o600);
		stdio = ["ignore", logFd, logFd];
	}
	const spawnOptions = resolveHostedSpawnOptions();
	try {
		return spawn(application, args, {
			cwd: input.cwd,
			env: withoutUpstreamPreloads(input.env),
			stdio,
			...spawnOptions,
		});
	} finally {
		if (logFd !== undefined) fs.closeSync(logFd);
	}
}
