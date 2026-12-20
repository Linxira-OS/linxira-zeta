/**
 * Hidden console-command execution.
 *
 * Console programs launched from a TUI, ACP/editor host, pipe-only service or
 * background daemon must never flash a console window on Windows. Bun maps
 * `windowsHide: true` to `CREATE_NO_WINDOW` and ignores it on other platforms,
 * so a single option covers every OS.
 *
 * Bun's shell (`Bun.$` / `$` from "bun") offers no way to set `windowsHide`;
 * short-lived helper commands go through {@link runHiddenCommand} instead.
 */

/** Inputs for one non-interactive helper command. */
export interface HiddenCommandOptions {
	/** Working directory for the child; inherits the host's when omitted. */
	cwd?: string;
	/** Environment for the child; inherits the host's when omitted. */
	env?: Record<string, string | undefined>;
	/** Stdin mode; defaults to an empty stdin so the helper cannot read the terminal. */
	stdin?: "ignore" | Uint8Array;
}

/** Captured outcome of a hidden helper command. Non-zero exits are returned, not thrown. */
export interface HiddenCommandResult {
	exitCode: number;
	stdout: string;
	stderr: string;
}

/**
 * Run a console command with captured output and no console window on Windows.
 * Mirrors Bun Shell's `.quiet().nothrow()`: a non-zero exit or spawn failure
 * returns a result instead of rejecting, so missing optional tools stay
 * graceful.
 */
export async function runHiddenCommand(
	argv: readonly string[],
	options: HiddenCommandOptions = {},
): Promise<HiddenCommandResult> {
	try {
		const child = Bun.spawn([...argv], {
			cwd: options.cwd,
			env: options.env,
			stdin: options.stdin === undefined ? "ignore" : options.stdin,
			stdout: "pipe",
			stderr: "pipe",
			windowsHide: true,
		});
		const [stdout, stderr, exitCode] = await Promise.all([
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
			child.exited,
		]);
		return { exitCode, stdout, stderr };
	} catch (error) {
		return { exitCode: 1, stdout: "", stderr: error instanceof Error ? error.message : String(error) };
	}
}
