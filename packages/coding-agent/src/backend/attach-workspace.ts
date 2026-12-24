/**
 * Attached workspace switch (ADR-0198).
 *
 * In connected mode a working-path surface (`/cd`, the status-bar path, a
 * workdir-menu row, a picker selection, a typed path) changes *this client's
 * connected session*, never the host session's workspace:
 *
 * - the host already has a session whose workspace is the target: reattach to
 *   it;
 * - otherwise create a session bound to that workspace and attach it.
 *
 * The previously displayed session keeps running in the background. Nothing is
 * relocated: `change_cwd` stays reserved for the explicit host-session
 * relocation (`/move`). The path is resolved and validated on the host, so a
 * remote backend never touches this client's filesystem for a switch.
 */
import * as path from "node:path";
import { stripOuterDoubleQuotes } from "../tools/path-utils";
import { type BackendClient, normalizeCwdForCompare } from "./client";

export interface AttachedWorkspaceSwitchHost {
	readonly client: Pick<BackendClient, "findSessionForCwd" | "createSession" | "validateWorkspace">;
	/** The session this client currently displays. */
	currentSessionId(): string;
	/** Canonical host workspace of that session. */
	currentWorkspace(): string;
	/** Existing session switch; the host session it leaves behind keeps running. */
	reattach(sessionId: string): Promise<void>;
}

export interface AttachedWorkspaceSwitch {
	readonly sessionId: string;
	/** Canonical host directory the connected session now uses. */
	readonly cwd: string;
	/** The host had no session there, so one was created. */
	readonly created: boolean;
	/** The target already was this client's workspace/session; nothing reattached. */
	readonly unchanged: boolean;
}

/** Path family of a host path, chosen by the path's own syntax (the host may differ from this machine). */
function hostPathApi(workspace: string): typeof path.win32 {
	if (/^[a-zA-Z]:[\\/]/.test(workspace) || workspace.startsWith("\\\\")) return path.win32;
	if (workspace.startsWith("/")) return path.posix as unknown as typeof path.win32;
	return path as unknown as typeof path.win32;
}

/**
 * Resolve a typed target against the host workspace, without reading this
 * machine's filesystem. `~`/`~/sub` stay verbatim: the host expands them.
 */
export function resolveHostDirectory(input: string, workspace: string): string {
	const trimmed = stripOuterDoubleQuotes(input.trim());
	if (!trimmed) return workspace;
	if (trimmed === "~" || /^~[\\/]/.test(trimmed)) return trimmed;
	return hostPathApi(workspace).resolve(workspace, trimmed);
}

/**
 * Switch this client to the host session bound to `target` (creating that
 * session when the host has none) and attach it. Throws with the host's own
 * message when the directory does not exist there.
 */
export async function switchAttachedWorkspace(
	host: AttachedWorkspaceSwitchHost,
	target: string,
	options: { signal?: AbortSignal } = {},
): Promise<AttachedWorkspaceSwitch> {
	const requested = resolveHostDirectory(target, host.currentWorkspace());
	const cwd = await host.client.validateWorkspace(requested, options.signal);
	const currentSessionId = host.currentSessionId();
	if (normalizeCwdForCompare(cwd) === normalizeCwdForCompare(host.currentWorkspace())) {
		return { sessionId: currentSessionId, cwd, created: false, unchanged: true };
	}
	const existing = await host.client.findSessionForCwd(cwd, undefined, options.signal);
	if (existing?.id === currentSessionId) {
		return { sessionId: currentSessionId, cwd, created: false, unchanged: true };
	}
	const sessionId = existing?.id ?? (await host.client.createSession(cwd, undefined, options.signal));
	await host.reattach(sessionId);
	return { sessionId, cwd, created: existing === undefined, unchanged: false };
}
