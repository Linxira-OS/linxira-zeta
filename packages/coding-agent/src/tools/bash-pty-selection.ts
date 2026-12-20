import { $env } from "@linxiraos/pi-utils/env";
import type { ConsoleMode, ExecutionHost } from "../exec/execution-layout";

/** Minimal UI-capability fields needed to decide whether bash can use the local PTY overlay. */
export interface BashPtyContext {
	hasUI?: boolean;
	ui?: { supportsCustomView?: boolean } | null;
	/** Explicit execution host; a hosted backend never has a local viewer by default. */
	executionHost?: ExecutionHost;
	/** Explicit console mode; `hidden` refuses PTY creation even if a UI object exists. */
	consoleMode?: ConsoleMode;
}

/**
 * Opaque token the bash PTY paths require before creating a native `PtySession`.
 * Only {@link resolvePtyViewer} hands it out, after the local UI explicitly
 * advertises `supportsCustomView: true`.
 */
export type PtyViewer = "custom-view";

/** Return whether a bash tool call should use the local interactive PTY overlay. */
export function canUseInteractiveBashPty(pty: boolean, ctx: BashPtyContext | undefined): boolean {
	if (!pty) return false;
	if ($env.PI_NO_PTY === "1") return false;
	if (ctx?.consoleMode === "hidden") return false;
	if (ctx?.hasUI !== true || ctx.ui == null) return false;
	// `hasUI` only means dialogs are reachable. A PTY needs a real custom view:
	// the web gateway and attached sessions declare `hasUI` for AskTool/select
	// but cannot draw one, and a ConPTY there only spawns a console window.
	return ctx.ui.supportsCustomView === true;
}

/**
 * Resolve the explicit viewer token for a local PTY path. Backend/hosted hosts
 * and hidden console modes return `undefined`, so `pty: true` degrades to the
 * embedded pipe shell with a clear notice instead of creating a ConPTY.
 */
export function resolvePtyViewer(pty: boolean, ctx: BashPtyContext | undefined): PtyViewer | undefined {
	return canUseInteractiveBashPty(pty, ctx) ? "custom-view" : undefined;
}

/**
 * Whether a named service should run on a PTY. A request only matters where a
 * local terminal surface can draw it; the default follows the same rule. A
 * backend-hosted service has no surface, and a ConPTY there can flash a
 * console window (ADR 0137).
 */
export function serviceUsesPty(pty: boolean | undefined, ctx: BashPtyContext | undefined): boolean {
	if (!canUseInteractiveBashPty(true, ctx)) return false;
	return pty ?? true;
}
