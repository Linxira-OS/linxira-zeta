import { $env } from "@linxiraos/pi-utils/env";

/** Minimal UI-capability fields needed to decide whether bash can use the local PTY overlay. */
export interface BashPtyContext {
	hasUI?: boolean;
	ui?: { supportsCustomView?: boolean } | null;
}

/** Return whether a bash tool call should use the local interactive PTY overlay. */
export function canUseInteractiveBashPty(pty: boolean, ctx: BashPtyContext | undefined): boolean {
	if (!pty) return false;
	if ($env.PI_NO_PTY === "1") return false;
	if (ctx?.hasUI !== true || ctx.ui == null) return false;
	// `hasUI` only means dialogs are reachable. A PTY needs a real custom view:
	// the web gateway and attached sessions declare `hasUI` for AskTool/select
	// but cannot draw one, and a ConPTY there only spawns a console window.
	return ctx.ui.supportsCustomView === true;
}

/**
 * Whether a named service should run on a PTY. An explicit request wins; the
 * default is a PTY only where a local terminal surface can draw it. A
 * backend-hosted service has no surface, and a ConPTY there can flash a
 * console window (ADR 0137).
 */
export function serviceUsesPty(pty: boolean | undefined, ctx: BashPtyContext | undefined): boolean {
	if ($env.PI_NO_PTY === "1") return false;
	return pty ?? canUseInteractiveBashPty(true, ctx);
}
