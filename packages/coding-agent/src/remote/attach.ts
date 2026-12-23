/**
 * Remote SSH attach command shape (ADR-0195). The local process only drives
 * the full TUI attached to the tunneled backend; remote `serve` owns sessions,
 * tools, models and execution.
 */
import type { RemoteSshHost } from "./registry";

export interface RemoteAttachOptions {
	readonly sessionId?: string;
	readonly newSession?: boolean;
	readonly cwd?: string;
}

/** Launch arguments passed after the resolved `zetacode` entry command. */
export function buildRemoteAttachArgs(
	baseUrl: string,
	host: RemoteSshHost,
	options: RemoteAttachOptions = {},
): string[] {
	if (options.sessionId && options.newSession) {
		throw new Error("Use either --session or --new, not both");
	}
	const args = ["--attach", "--backend-url", baseUrl];
	if (options.sessionId) {
		args.push("--attach-session", options.sessionId);
	} else if (options.newSession) {
		args.push("--attach-new");
	}
	const cwd = options.cwd ?? host.cwd;
	if (options.newSession && cwd) args.push("--cwd", cwd);
	return args;
}
