/**
 * Explicit execution host and console ownership for shells and tools.
 *
 * A zeta process is one of three execution hosts:
 *
 * - `terminal`: the standalone/interactive TUI or CLI process. Embedded shells
 *   capture output; native layout `terminal` runs every external detached on
 *   Unix and in a private windowless console (or hidden console for `nohup`)
 *   on Windows. This is the safe default for unknown SDK callers.
 * - `hosted`: a backend host (`zetacode serve`, the web gateway, ACP, RPC).
 *   There is no visible terminal to share; native layout `hosted` uses a
 *   per-external detached session on Unix and a per-external hidden console
 *   (`CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP`, `SW_HIDE`) on Windows.
 * - `process-shell`: the `__zeta_worker_shell_process` worker (named services
 *   and PTY commands). Its layout follows the launcher's console mode: a
 *   viewer-owned PTY gets native layout `process`, a pipe service gets
 *   `hosted`.
 *
 * The choice is always carried explicitly through session options, tool
 * sessions and executor options. No ambient environment variable selects the
 * execution layout.
 */
export type ExecutionHost = "terminal" | "hosted" | "process-shell";

/** Who can see/own the console of a command. `pty` requires an explicit viewer. */
export type ConsoleMode = "visible" | "hidden" | "pty";

/** Native `Shell`/`executeShell` layout accepted by the N-API bindings. */
export type NativeShellLayout = "terminal" | "hosted" | "process";

const DEFAULT_CONSOLE_MODES: Record<ExecutionHost, ConsoleMode> = {
	terminal: "visible",
	hosted: "hidden",
	"process-shell": "hidden",
};

/**
 * Process-wide default execution host, set only by explicit product entry
 * points (`main.ts`, `commands/serve.ts`). Normal SDK callers default to the
 * safe standalone `terminal` host unless they pass `executionHost` themselves.
 */
let processExecutionHost: ExecutionHost = "terminal";

export function getProcessExecutionHost(): ExecutionHost {
	return processExecutionHost;
}

/** Explicitly declare which host this process is (called at CLI/server startup). */
export function configureProcessExecutionHost(host: ExecutionHost): void {
	processExecutionHost = host;
}

/** Reset the process default between tests. */
export function resetProcessExecutionHostForTests(): void {
	processExecutionHost = "terminal";
}

/** The default console mode for a host when none is stated. */
export function defaultConsoleMode(host: ExecutionHost): ConsoleMode {
	return DEFAULT_CONSOLE_MODES[host];
}

export function resolveConsoleMode(host: ExecutionHost | undefined, consoleMode?: ConsoleMode): ConsoleMode {
	const resolvedHost = host ?? "terminal";
	return consoleMode ?? DEFAULT_CONSOLE_MODES[resolvedHost];
}

/**
 * Map an explicit host/console pair to the native shell layout. This is pure
 * and does not read the environment or platform.
 */
export function resolveNativeShellLayout(
	host: ExecutionHost | undefined,
	consoleMode?: ConsoleMode,
): NativeShellLayout {
	const resolvedHost = host ?? "terminal";
	const mode = consoleMode ?? DEFAULT_CONSOLE_MODES[resolvedHost];
	switch (resolvedHost) {
		case "hosted":
			return "hosted";
		case "process-shell":
			// Only a viewer-owned PTY/visible process shell shares its terminal;
			// a pipe-only service must never inherit a serve/test terminal.
			return mode === "hidden" ? "hosted" : "process";
		case "terminal":
		default:
			// Embedded agent shells always capture output; the viewer-owned
			// `process` layout is reserved for a process shell on an explicit PTY.
			return "terminal";
	}
}

export interface ExecutionLayoutRequest {
	executionHost?: ExecutionHost;
	consoleMode?: ConsoleMode;
}

/** Resolve the native layout for a shell, falling back to the process default. */
export function resolveShellLayout(options: ExecutionLayoutRequest = {}): NativeShellLayout {
	const host = options.executionHost ?? processExecutionHost;
	return resolveNativeShellLayout(host, options.consoleMode);
}
