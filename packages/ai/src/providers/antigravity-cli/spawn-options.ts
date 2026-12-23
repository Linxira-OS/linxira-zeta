/**
 * Spawn options shared by the Antigravity CLI transport and login flow.
 *
 * `agy` is a console program: on Windows a console-less host (ACP/editor,
 * background service) would get a console window unless the child is spawned
 * with `windowsHide: true` (`CREATE_NO_WINDOW`). The option is a no-op on
 * other platforms.
 */
export interface AgySpawnOptions {
	cwd?: string;
	stdin: "pipe" | "ignore";
	stdout: "pipe" | "ignore";
	stderr: "pipe" | "ignore";
	env: Record<string, string | undefined>;
}

export function agySpawnOptions<const T extends AgySpawnOptions>(options: T): T & { windowsHide: true } {
	return { ...options, windowsHide: true };
}
