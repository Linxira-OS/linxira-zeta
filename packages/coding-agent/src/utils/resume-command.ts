import { CLI_BIN_NAME, getActiveProfile } from "@linxiraos/pi-utils";

/**
 * Build the shell command that resumes a session by id.
 *
 * Sessions launched under a named profile are stored in that profile's agent
 * directory (`~/.zeta/profiles/<name>/agent`), so a bare `zeta --resume <id>`
 * run without the profile looks in the default directory and fails with
 * `Session "<id>" not found`. When a profile is active, prefix `--profile
 * <name>` so the emitted hint is a command the user can paste verbatim
 * (issue #9018). Profile names are validated against a strict charset
 * (`normalizeProfileName`), so no shell quoting is required.
 */
export function resumeCommand(sessionId: string): string {
	const profile = getActiveProfile();
	const profileFlag = profile ? `--profile ${profile} ` : "";
	// `zeta` is the standalone bin: a backend-mode `zetacode --resume` would
	// look for a backend owner, not the local journal this hint names.
	return `zeta ${profileFlag}--resume ${sessionId}`;
}

/**
 * Resume a session owned by a running backend. A backend session id is not a
 * local journal id, so `--resume` can fail with "Session not found"; attach
 * by id instead.
 */
export function attachCommand(sessionId: string): string {
	const profile = getActiveProfile();
	const profileFlag = profile ? `--profile ${profile} ` : "";
	return `${CLI_BIN_NAME} ${profileFlag}--attach-session ${sessionId}`;
}
