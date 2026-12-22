/**
 * TUI lifecycle orchestration for `/exit`, `/quit` (`/q`) and `/local`.
 *
 * Ownership semantics (one writer per session):
 *
 * - `/exit` — end the current session and leave the TUI. Standalone closes
 *   the local session through the normal close gate (`session_before_shutdown`
 *   still applies). Attached terminates the backend session first (destroying
 *   its live wrapper, keeping transcript/files), then disposes the local
 *   replica and exits without an attach hint.
 * - `/quit` + `/q` — leave the TUI while the session keeps running. Attached
 *   detaches from the backend and exits. Standalone promotes the local session
 *   into a background backend host (reusing a running same-version host or
 *   explicitly starting one), confirms the backend owns it, seals/disposes the
 *   local session, and exits. Any promotion failure keeps the window open with
 *   a visible error and restores local ownership when safe.
 * - `/standalone` (alias `/zeta-local`) — reverse migration: an attached
 *   session on a local backend is demoted back to standalone ownership in this
 *   window. Standalone and remote backends are refused with a clear message.
 *   (`/local` remains the existing local:// file editor command.)
 */
import type { AgentSession } from "../session/agent-session";
import type { SessionManager } from "../session/session-manager";
import type { BackendAttachLink } from "../backend/attach-link";
import { bindAgentMesh } from "../irc/mesh";
import type { discoverBackends } from "../backend/client";
import { type DemoteToLocalOptions, type DemoteToLocalResult, demoteSessionToLocal } from "../backend/demote";
import {
	type PromotionHostResolutionOptions,
	type PromoteToHostOptions,
	type PromoteToHostResult,
	promoteSessionToHost,
	resolvePromotionHost,
} from "../backend/promote";
import type { probeServeIdentity } from "../server/serve-registry";

export interface SessionLifecycleContext {
	session: AgentSession;
	sessionManager: SessionManager;
	backendAttach?: BackendAttachLink;
	showError(message: string): void;
	showStatus(message: string, options?: { dim?: boolean }): void;
	showWarning?(message: string, options?: { hideWithToolActivity?: boolean }): void;
	prepareSessionSwitch?(): Promise<void>;
	handleResumeSession?(sessionFile: string): Promise<unknown> | unknown;
	applyCwdChange?(newCwd: string): Promise<boolean>;
	shutdown(options?: { cancellable?: boolean; suppressHint?: boolean; hintSessionId?: string }): Promise<void>;
}

export interface SessionLifecycleDeps {
	ensureHost?: PromotionHostResolutionOptions["ensureHost"];
	discoverAll?: typeof discoverBackends;
	probe?: typeof probeServeIdentity;
	fetchImpl?: typeof fetch;
	env?: Record<string, string | undefined>;
	registryFile?: string;
	timeoutMs?: number;
	boundaryTimeoutMs?: number;
	confirmTimeoutMs?: number;
	waitTimeoutMs?: number;
	nonce?: string;
	promote?: typeof promoteSessionToHost;
	demote?: typeof demoteSessionToLocal;
	/** Bind the process mesh after a successful local ownership handoff. */
	bindMesh?: (session: AgentSession) => () => void;
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** `/exit`: terminate the current session (when attached) and exit. */
export async function runExitCommand(ctx: SessionLifecycleContext): Promise<void> {
	const attach = ctx.backendAttach;
	if (!attach) {
		// Standalone close keeps the cancellable extension `session_before_shutdown` gate.
		await ctx.shutdown();
		return;
	}
	const sessionId = attach.sessionId;
	try {
		await attach.client.terminateSession(sessionId);
	} catch (error) {
		ctx.showError(
			`Could not terminate session ${sessionId}: ${errorText(error)}. Use /quit to detach and leave it running.`,
		);
		return;
	}
	// The backend session is gone; detach before local teardown so the closing
	// streams cannot schedule a reconnect, and suppress the attach hint.
	await attach.detach().catch(() => undefined);
	await ctx.shutdown({ cancellable: false, suppressHint: true });
}

/** `/quit` and `/q`: exit the TUI while the session keeps running. */
export async function runQuitCommand(ctx: SessionLifecycleContext, deps: SessionLifecycleDeps = {}): Promise<void> {
	const attach = ctx.backendAttach;
	if (attach) {
		const sessionId = attach.sessionId;
		await attach.detach().catch(() => undefined);
		// Detaching leaves the backend session running; print the attach hint.
		await ctx.shutdown({ cancellable: false, hintSessionId: sessionId });
		return;
	}
	if (!ctx.sessionManager.getSessionFile()) {
		ctx.showError(
			"Cannot keep this session running in the background: it is not persisted to disk (no session file).",
		);
		return;
	}
	const confirmClose = ctx.session.confirmClose;
	if (typeof confirmClose === "function") {
		const controller = new AbortController();
		try {
			if (!(await confirmClose.call(ctx.session, controller.signal))) {
				ctx.showStatus("Session close cancelled");
				return;
			}
		} catch {
			// confirmClose proceeds on extension errors/timeouts.
		}
	}
	const cwd = ctx.sessionManager.getCwd();
	const ensureHost =
		deps.ensureHost ??
		(async (options: { cwd: string; channels?: boolean; recover?: boolean }) => {
			// Lazy graph boundary: normal standalone startups never load host-spawn code;
			// only an explicit /quit promotion does.
			const { ensureHost: ensure } = await import("../backend/ensure-host");
			return ensure({ cwd: options.cwd, channels: options.channels, recover: options.recover });
		});
	const promote = deps.promote ?? promoteSessionToHost;
	const resolveHost = () =>
		resolvePromotionHost({
			cwd,
			ensureHost,
			discoverAll: deps.discoverAll,
			probe: deps.probe,
			env: deps.env,
			registryFile: deps.registryFile,
			timeoutMs: deps.timeoutMs,
			fetchImpl: deps.fetchImpl,
		});
	const promoteOptions: PromoteToHostOptions = {
		session: ctx.session,
		cwd,
		resolveHost,
		fetchImpl: deps.fetchImpl,
		boundaryTimeoutMs: deps.boundaryTimeoutMs,
		confirmTimeoutMs: deps.confirmTimeoutMs,
		nonce: deps.nonce,
		onStatus: message => ctx.showStatus(message, { dim: true }),
	};
	const result: PromoteToHostResult = await promote(promoteOptions);
	if (!result.ok) {
		ctx.showError(result.error);
		return;
	}
	if (result.warning) {
		if (ctx.showWarning) ctx.showWarning(result.warning);
		else ctx.showStatus(result.warning);
	}
	await ctx.shutdown({ cancellable: false, hintSessionId: result.sessionId });
}

/** `/standalone` (alias `/zeta-local`): demote a local-backend-owned session back to standalone ownership. */
export async function runStandaloneCommand(
	ctx: SessionLifecycleContext,
	deps: SessionLifecycleDeps = {},
): Promise<void> {
	const attach = ctx.backendAttach;
	if (!attach) {
		ctx.showError(
			"This session is already local (standalone ZETA); /standalone (/zeta-local) only moves a backend-owned session back to local ownership.",
		);
		return;
	}
	if (!attach.isLocal) {
		ctx.showError(
			"This session is hosted by a remote backend; /standalone (/zeta-local) only works for a session on a local backend host.",
		);
		return;
	}
	const demote = deps.demote ?? demoteSessionToLocal;
	const options: DemoteToLocalOptions = {
		attach,
		session: ctx.session,
		prepareSessionSwitch: ctx.prepareSessionSwitch ? () => ctx.prepareSessionSwitch!() : undefined,
		handleResumeSession: ctx.handleResumeSession ? sessionFile => ctx.handleResumeSession!(sessionFile) : undefined,
		applyCwdChange: ctx.applyCwdChange ? newCwd => ctx.applyCwdChange!(newCwd) : undefined,
		waitTimeoutMs: deps.waitTimeoutMs,
		nonce: deps.nonce,
		onStatus: message => ctx.showStatus(message, { dim: true }),
	};
	const result: DemoteToLocalResult = await demote(options);
	if (!ctx.backendAttach) {
		// Demotion detached the replica from the host; this process now owns a
		// local session again and must advertise it on the agent mesh.
		const bindMesh =
			deps.bindMesh ??
			((session: AgentSession) => {
				if (typeof session.addDisposer !== "function") return () => {};
				return bindAgentMesh(session.sessionManager.getCwd(), session.settings, session);
			});
		const dispose = bindMesh(ctx.session);
		ctx.session.addDisposer(dispose);
	}
	if (!result.ok) {
		ctx.showError(result.error);
		return;
	}
	ctx.showStatus(`Session is now local (standalone): ${result.sessionFile}`);
}
