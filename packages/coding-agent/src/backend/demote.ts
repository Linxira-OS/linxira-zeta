/**
 * Backend -> standalone demotion, used by `/standalone` (alias `/zeta-local`)
 * while attached to a local backend host.
 *
 * Order (the backend wrapper is destroyed before the local session switches
 * to the canonical file, and ownership is claimed fail-closed afterwards):
 *   prepare -> (backend waits idle and rejects input) -> commit/destroy ->
 *   detach -> switchSession(file) -> claimOwnership({ failClosed: true }).
 *
 * If the final lease claim fails (another process grabbed the file in the gap)
 * the local window stays open on the loaded transcript but reports a visible
 * failure instead of writing over the new owner.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import type { AgentSession } from "../session/agent-session";
import { readSessionHeaderIdentitySync } from "../session/session-header-id";
import { FileSessionStorage } from "../session/session-storage";
import {
	type BackendClient,
	type BackendLocalHandoffCommitResult,
	type BackendLocalHandoffPrepareResult,
	backendErrorReasons,
} from "./client";

export interface DemoteAttachTarget {
	readonly client: Pick<
		BackendClient,
		"prepareLocalHandoff" | "commitLocalHandoff" | "cancelLocalHandoff" | "getSession"
	>;
	readonly sessionId: string;
	readonly isLocal: boolean;
	readonly canonicalSessionPath?: string;
	detach(): Promise<void>;
}

export interface DemoteToLocalOptions {
	attach: DemoteAttachTarget;
	session: AgentSession;
	prepareSessionSwitch?: () => Promise<void>;
	/**
	 * Switch the local window to the canonical file (normally
	 * `InteractiveModeContext.handleResumeSession`). Returns `false`/throws when
	 * the switch was cancelled. When absent, `AgentSession.switchSession` is
	 * used directly.
	 */
	handleResumeSession?: (sessionFile: string) => Promise<unknown> | unknown;
	applyCwdChange?: (newCwd: string) => Promise<boolean>;
	waitTimeoutMs?: number;
	nonce?: string;
	onStatus?: (message: string) => void;
}

export type DemoteFailureStage = "preflight" | "prepare" | "commit" | "detach" | "switch" | "claim";

export type DemoteToLocalResult =
	| { ok: true; sessionId: string; sessionFile: string; cwd: string }
	| {
			ok: false;
			error: string;
			stage: DemoteFailureStage;
			reasons?: string[];
			detached?: boolean;
	  };

function normalizeFileKey(filePath: string): string {
	const resolved = path.resolve(filePath).replace(/\\/g, "/");
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

async function cancelQuietly(attach: DemoteAttachTarget, sessionId: string, nonce: string): Promise<void> {
	try {
		await attach.client.cancelLocalHandoff(sessionId, nonce);
	} catch {
		// Best-effort release of a reservation on a failed prepare path.
	}
}

export async function demoteSessionToLocal(options: DemoteToLocalOptions): Promise<DemoteToLocalResult> {
	const { attach, session } = options;
	if (!attach.isLocal) {
		return {
			ok: false,
			stage: "preflight",
			error: "This session is hosted by a remote backend; /standalone only moves a session hosted by a local backend.",
		};
	}
	if (!attach.sessionId) {
		return { ok: false, stage: "preflight", error: "No attached backend session to move local." };
	}
	const nonce = options.nonce ?? randomUUID();
	options.onStatus?.("Preparing the session for local ownership…");
	let prepared: BackendLocalHandoffPrepareResult;
	try {
		prepared = await attach.client.prepareLocalHandoff(attach.sessionId, {
			nonce,
			timeoutMs: options.waitTimeoutMs ?? 5_000,
		});
	} catch (error) {
		const reasons = backendErrorReasons(error);
		return {
			ok: false,
			stage: "prepare",
			error: `Could not move the session local: ${errorText(error)}${reasons.length > 0 ? ` (${reasons.join("; ")})` : ""}`,
			...(reasons.length > 0 ? { reasons } : {}),
		};
	}
	const handoffSessionId = prepared.sessionId || attach.sessionId;
	const preparedFile = path.resolve(prepared.sessionFile || attach.canonicalSessionPath || "");
	if (!prepared.sessionFile || !fs.existsSync(preparedFile)) {
		await cancelQuietly(attach, handoffSessionId, nonce);
		return {
			ok: false,
			stage: "prepare",
			error: `The backend session has no readable local transcript file at ${preparedFile || "(unknown)"}; staying attached.`,
		};
	}
	options.onStatus?.("Committing the local handoff…");
	let committed: BackendLocalHandoffCommitResult;
	try {
		committed = await attach.client.commitLocalHandoff(handoffSessionId, nonce);
	} catch (error) {
		await cancelQuietly(attach, handoffSessionId, nonce);
		const reasons = backendErrorReasons(error);
		return {
			ok: false,
			stage: "commit",
			error: `Could not move the session local: ${errorText(error)}${reasons.length > 0 ? ` (${reasons.join("; ")})` : ""}`,
			...(reasons.length > 0 ? { reasons } : {}),
		};
	}
	const canonicalFile = path.resolve(committed.sessionFile || preparedFile);
	const cwd = committed.cwd || prepared.cwd;
	if (!fs.existsSync(canonicalFile)) {
		return {
			ok: false,
			stage: "commit",
			error: `The canonical session file ${canonicalFile} is missing after handoff; the local replica remains open.`,
			detached: false,
		};
	}

	options.onStatus?.("Detaching from the backend…");
	let detached = false;
	try {
		await attach.detach();
		detached = true;
	} catch {
		// detach() fences the link before its cleanup awaits; continue switching so
		// the destroyed backend session is not left without a local owner.
		detached = true;
	}

	options.onStatus?.("Switching to the local session file…");
	// Claim the released file before switching so a racing foreign writer makes
	// the switch fail closed instead of letting switchSession write a sibling.
	const identity = readSessionHeaderIdentitySync(canonicalFile);
	if (!identity) {
		return {
			ok: false,
			stage: "switch",
			error: `The canonical session file ${canonicalFile} has no valid header; staying on the local replica.`,
			detached,
		};
	}
	const preclaim = new FileSessionStorage().claimSession(identity.id, canonicalFile, { failClosed: true });
	if (!preclaim) {
		return {
			ok: false,
			stage: "claim",
			detached,
			error:
				`The session file ${canonicalFile} could not be claimed after the handoff: another live process owns it or the ownership lock is unavailable. ` +
				"This window will not write to it; close the other process and resume the session.",
		};
	}
	try {
		try {
			await options.prepareSessionSwitch?.();
			if (options.handleResumeSession) {
				const switched = await options.handleResumeSession(canonicalFile);
				if (switched === false) {
					return {
						ok: false,
						stage: "switch",
						error:
							"The session switch was cancelled; the backend session was destroyed and the transcript remains at " +
							`${canonicalFile}. Resume it with /resume or a new launch.`,
						detached,
					};
				}
			} else {
				const switched = await session.switchSession(canonicalFile, {
					onCwdChange: async newCwd => (options.applyCwdChange ? await options.applyCwdChange(newCwd) : true),
				});
				if (!switched) {
					return {
						ok: false,
						stage: "switch",
						error:
							"The session switch was cancelled; the backend session was destroyed and the transcript remains at " +
							`${canonicalFile}.`,
						detached,
					};
				}
			}
		} catch (error) {
			return {
				ok: false,
				stage: "switch",
				error: `Could not switch the window to ${canonicalFile}: ${errorText(error)}`,
				detached,
			};
		}
		const currentFile = session.sessionManager.getSessionFile();
		if (!currentFile || normalizeFileKey(currentFile) !== normalizeFileKey(canonicalFile)) {
			return {
				ok: false,
				stage: "switch",
				error: `The window did not switch to the canonical session file ${canonicalFile}${currentFile ? ` (current: ${currentFile})` : ""}.`,
				detached,
			};
		}

		options.onStatus?.("Claiming local ownership…");
		if (!session.sessionManager.claimOwnership({ failClosed: true })) {
			return {
				ok: false,
				stage: "claim",
				detached,
				error:
					`The session file ${canonicalFile} could not be claimed after the handoff: another live process owns it or the ownership lock is unavailable. ` +
					"This window will not write to it; close the other process and resume the session.",
			};
		}
	} finally {
		preclaim();
	}
	return {
		ok: true,
		sessionId: committed.sessionId || handoffSessionId,
		sessionFile: canonicalFile,
		cwd: session.sessionManager.getCwd?.() ?? cwd,
	};
}
