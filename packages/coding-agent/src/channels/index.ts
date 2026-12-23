/**
 * Channel facade — re-exports the extracted `@linxiraos/pi-channels` runtime
 * (WeChat / Feishu / Telegram / Discord / QQ / Slack adapters, ChannelHost,
 * QR/status state bridge, `startChannels`) plus the zeta-owned
 * routing/approval helpers that live beside it. External consumers keep
 * importing `../channels` unchanged.
 */

export * from "@linxiraos/pi-channels";
export {
	type ImControlDeps,
	type ImControlOperation,
	type ImControlParams,
	type ImControlResult,
	runImControl,
} from "./im-control";
export {
	approveRemotePlan,
	parsePlanApprovalReply,
	PendingPlanApprovals,
	planApprovalScopeKey,
	type PendingPlanApprovalRecord,
	type PlanApprovalMatch,
	type PlanApprovalRequest,
	type PlanApprovalResult,
	type PlanApprovalScope,
	type PlanApproveMode,
} from "./plan-approval";
export { type PlanImageResult, renderPlanToPng } from "./plan-image";
export { isOutboundPeerAllowed, outboundPeerDeniedMessage, type OutboundPeerPolicyInstance } from "./outbound-policy";
export { COORDINATOR_ALIAS, languageDirectiveLine, SessionRouter } from "./session-router";
export {
	DEFAULT_SLACK_OAUTH_SCOPES,
	runSlackOAuthFlow,
	runSlackOAuthLogin,
	SLACK_OAUTH_API_BASE,
	SLACK_OAUTH_AUTHORIZE_URL,
	SLACK_OAUTH_TOKEN_URL,
	SlackOAuthFlow,
	type SlackOAuthFlowConfig,
	type SlackOAuthLoginOptions,
	type SlackOAuthLoginResult,
	type SlackOAuthRunOptions,
} from "./slack-oauth";
export {
	normalizeFullWidth,
	resolveBotSession,
	resolvePath,
	routeWorkspaceCommand,
	type WorkspaceRouterDeps,
} from "./workspace-router";
