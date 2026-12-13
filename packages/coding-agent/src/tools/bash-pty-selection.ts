import { $env } from "@linxiraos/pi-utils/env";

/** Minimal UI-capability fields needed to decide whether bash can use the local PTY overlay. */
export interface BashPtyContext {
	hasUI?: boolean;
	ui?: unknown;
}

/** Return whether a bash tool call should use the local interactive PTY overlay. */
export function canUseInteractiveBashPty(pty: boolean, ctx: BashPtyContext | undefined): boolean {
	if (!pty) return false;
	if ($env.PI_NO_PTY === "1") return false;
	if (ctx?.hasUI !== true || ctx.ui === undefined) return false;
	// A gateway-hosted session declares `hasUI` for AskTool/select, but its
	// `custom()` rejects: a PTY created there has nowhere to draw and only
	// spawns a console host on Windows.
	if (typeof ctx.ui === "object" && ctx.ui !== null && "supportsCustomView" in ctx.ui) {
		return ctx.ui.supportsCustomView !== false;
	}
	return true;
}

/**
 * Whether a named service should run on a PTY. An explicit request wins; the
 * default is a PTY only where a local terminal surface can draw it. A
 * backend-hosted service has no surface, and a ConPTY there can flash a
 * console window (ADR 0137).
 */
export function serviceUsesPty(pty: boolean | undefined, ctx: BashPtyContext | undefined): boolean {
	return pty ?? canUseInteractiveBashPty(true, ctx);
}
