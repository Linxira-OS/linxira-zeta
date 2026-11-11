/**
 * Hook adapter for manager/SDK integration.
 *
 * Tool-scope ownership: the manager calls this after `tools/list` / a
 * `tools/list_changed` refresh and before binding tools to the session. This
 * file contains no manager import and no approval side effect, so the manager
 * and profile/allowlist code can land independently.
 */
import {
	analysisMcpNativeToolsToSuppress,
	analysisMcpReasons,
	filterAnalysisMcpTools,
	resolveAnalysisMcp,
	type AnalysisMcpApprovalRequest,
	type AnalysisMcpDecision,
	type AnalysisMcpResolveInput,
} from "./analysis-precedence";

export interface AnalysisMcpToolLike {
	readonly name: string;
	readonly mcpServerName?: string;
	readonly mcpToolName?: string;
}

export interface AnalysisMcpPrecedenceHook {
	/** Current decisions; recomputed per call by {@link createAnalysisMcpPrecedenceHook}. */
	readonly decisions: readonly AnalysisMcpDecision[];
	/** Keep only tools the current snapshot allows; shadowed/ask servers disappear. */
	filterTools<T extends AnalysisMcpToolLike>(tools: readonly T[]): T[];
	/** Server name -> reason, for `/mcp list` and diagnostics. */
	readonly shadowReasons: Readonly<Record<string, string>>;
	/** Native tools to hide when `mcp` precedence won a same-capability collision. */
	readonly nativeToolsToSuppress: readonly string[];
	/** Pass each request to the host's existing `requestApproval`; never auto-mount. */
	readonly approvalRequests: readonly AnalysisMcpApprovalRequest[];
}

/**
 * Build a stateless hook for one snapshot. Manager code must recreate it for
 * every tool refresh / reconnect so a denied server cannot be resurrected and a
 * newly disabled native tool stops shadowing an allowed MCP server.
 */
export function createAnalysisMcpPrecedenceHook(input: AnalysisMcpResolveInput): AnalysisMcpPrecedenceHook {
	const decisions = resolveAnalysisMcp(input);
	return {
		decisions,
		filterTools: <T extends AnalysisMcpToolLike>(tools: readonly T[]): T[] =>
			filterAnalysisMcpTools(tools, decisions),
		shadowReasons: analysisMcpReasons(decisions),
		nativeToolsToSuppress: analysisMcpNativeToolsToSuppress(decisions),
		approvalRequests: decisions.flatMap(decision => (decision.approval ? [decision.approval] : [])),
	};
}
