import * as path from "node:path";
import { type } from "@linxiraos/zeta-schema";
import type { AgentTool, AgentToolContext, AgentToolResult } from "@linxiraos/pi-agent-core";
import { prompt } from "@linxiraos/pi-utils";
import { CrossSessionAskError, askSessionViaServe } from "../server/web-gateway/session-ask-client";
import askSessionDescription from "../prompts/tools/ask-session.md" with { type: "text" };
import { approvalCacheKeyForPath, approvalGrantKey, getApprovalGrants } from "./approval-cache";
import { truncateForPrompt } from "./approval";
import type { ToolSession } from "./registry";
import { ToolAbortError, ToolError } from "./tool-errors";

/** How long a permission prompt may wait before it is treated as a denial. */
const ASK_PERMISSION_TIMEOUT_MS = 120_000;
/** The permission prompt shows the shared text; a long message is summarized here, not truncated when sent. */
const PERMISSION_MESSAGE_PREVIEW_CHARS = 4_000;

const askSessionSchema = type({
	"sessionId?": type("string > 0").describe("exact session id (canonical id or historical segment id)"),
	"cwd?": type("string > 0").describe("repository/workspace to select a session from; defaults to this session's cwd"),
	"index?": type("number >= 0").describe("0 (or omitted) = latest in cwd, 1 = the session before it, and so on"),
	message: type("string > 0").describe("the question to ask; copied into the target transcript"),
	"timeoutMs?": type("number >= 1000").describe("maximum wait for the target turn; default 120000"),
});

export type AskSessionParams = typeof askSessionSchema.infer;

export interface AskSessionToolDetails {
	op: "ask";
	sessionId: string;
	cwd: string;
	title?: string;
	/** True when the ask activated a closed transcript; it is shut down again unless the call failed hard. */
	activated: boolean;
	answer: string;
	requester: {
		sessionId?: string;
		cwd: string;
		agentId?: string;
	};
}

interface AskPermissionInput {
	session: ToolSession;
	callerCwd: string;
	callerSessionId?: string;
	callerAgentId?: string;
	targetCwd?: string;
	sessionId?: string;
	index?: number;
	message: string;
}

/** Show the explicit per-message decision; record an Always allow grant only on that answer. */
async function requireAskPermission(
	input: AskPermissionInput,
	context: AgentToolContext | undefined,
	signal: AbortSignal | undefined,
): Promise<void> {
	const targetKey =
		input.sessionId !== undefined
			? `session:${input.sessionId}`
			: approvalCacheKeyForPath(input.targetCwd ?? input.callerCwd);
	const grants = getApprovalGrants(input.session.settings.getAgentDir(), input.callerSessionId);
	const grantKey = approvalGrantKey("exec", targetKey);
	if (grants.present([grantKey]).size > 0) return;
	const destination =
		input.sessionId !== undefined
			? `session ${input.sessionId}`
			: input.index === undefined || input.index === 0
				? `the latest session in ${input.targetCwd}`
				: `session index ${input.index} in ${input.targetCwd}`;
	const origin = `${input.callerAgentId ?? input.callerSessionId ?? "this session"}${input.callerSessionId ? ` (session ${input.callerSessionId})` : ""} at ${input.callerCwd}`;
	const full = [
		"Cross-session ask",
		"",
		`From: ${origin}`,
		`To: ${destination}`,
		`Shared message (${input.message.length} characters; the destination transcript keeps its own copy):`,
		truncateForPrompt(input.message, PERMISSION_MESSAGE_PREVIEW_CHARS),
		"",
		"The destination runs one turn in its own repository and returns its final assistant text here.",
	].join("\n");
	const ui = context?.ui;
	if (!ui || context?.hasUI === false) {
		throw new ToolError(
			"Cross-session ask needs an interactive permission prompt, and this session has no UI. No message was sent.",
		);
	}
	const timeoutController = new AbortController();
	const timeoutTimer = setTimeout(() => timeoutController.abort(), ASK_PERMISSION_TIMEOUT_MS);
	const approvalSignal = signal ? AbortSignal.any([signal, timeoutController.signal]) : timeoutController.signal;
	const race = Promise.withResolvers<string | undefined>();
	const abortListener = (): void => race.resolve(undefined);
	signal?.addEventListener("abort", abortListener, { once: true });
	const fallbackTimer = setTimeout(() => race.resolve(undefined), ASK_PERMISSION_TIMEOUT_MS);
	let dialog: Promise<string | undefined>;
	try {
		dialog = ui.select(full, ["Allow once", "Always allow", "Deny"], {
			signal: approvalSignal,
			timeout: Math.round(ASK_PERMISSION_TIMEOUT_MS / 1000),
		});
	} catch (error) {
		clearTimeout(timeoutTimer);
		clearTimeout(fallbackTimer);
		signal?.removeEventListener("abort", abortListener);
		throw new ToolError(
			`No cross-session ask permission decision was received (${error instanceof Error ? error.message : String(error)}). No message was sent.`,
		);
	}
	dialog.catch(() => undefined);
	let choice: string | undefined;
	try {
		choice = await Promise.race([dialog, race.promise]);
	} finally {
		clearTimeout(timeoutTimer);
		clearTimeout(fallbackTimer);
		signal?.removeEventListener("abort", abortListener);
	}
	if (signal?.aborted) throw new ToolAbortError();
	if (choice === "Always allow") {
		grants.record(grantKey, "ask_session", "global");
		return;
	}
	if (choice !== "Allow once") {
		throw new ToolError(
			choice === undefined
				? "Cross-session ask permission was not answered; no message was sent."
				: "Cross-session ask denied by user; no message was sent.",
		);
	}
}

/**
 * Ask another conversation — including a closed or past one — through the
 * machine-local serve. The explicit permission prompt is the whole point: the
 * tool's own approval declaration is `allow` so a permissive `tools.approvalMode`
 * cannot silently forward a message. A remembered "Always allow" grant is keyed
 * by the target repository (or exact session) and shared with later sessions.
 */
export class AskSessionTool implements AgentTool<typeof askSessionSchema, AskSessionToolDetails> {
	readonly name = "ask_session";
	readonly label = "Ask Session";
	readonly summary = "Ask another session (including closed or past ones) through zetacode serve";
	readonly parameters = askSessionSchema;
	readonly strict = true;
	readonly loadMode = "essential" as const;
	readonly interruptible = true;
	/** The dedicated per-message gate below is the permission; see the class comment. */
	readonly approval = { tier: "exec", policy: "allow" } as const;

	get description(): string {
		return prompt.render(askSessionDescription, {});
	}

	constructor(private readonly session: ToolSession) {}

	async execute(
		_toolCallId: string,
		params: AskSessionParams,
		signal?: AbortSignal,
		_onUpdate?: unknown,
		context?: AgentToolContext,
	): Promise<AgentToolResult<AskSessionToolDetails>> {
		const message = params.message;
		if (message.trim().length === 0) throw new ToolError("ask_session requires a non-empty message.");
		if (params.sessionId !== undefined && params.cwd !== undefined) {
			throw new ToolError("ask_session accepts sessionId or cwd, not both.");
		}
		const callerCwd = this.session.cwd;
		const callerSessionId =
			this.session.getSessionId?.() ?? this.session.sessionManager?.getSessionId?.() ?? undefined;
		const callerAgentId = this.session.getAgentId?.() ?? undefined;
		if (params.sessionId !== undefined && callerSessionId !== undefined && params.sessionId === callerSessionId) {
			throw new ToolError("ask_session cannot ask the calling session; answer normally instead.");
		}
		const targetCwd = params.sessionId === undefined ? path.resolve(callerCwd, params.cwd ?? ".") : undefined;
		await requireAskPermission(
			{
				session: this.session,
				callerCwd,
				...(callerSessionId !== undefined ? { callerSessionId } : {}),
				...(callerAgentId !== undefined ? { callerAgentId } : {}),
				...(targetCwd !== undefined ? { targetCwd } : {}),
				...(params.sessionId !== undefined ? { sessionId: params.sessionId } : {}),
				...(params.index !== undefined ? { index: params.index } : {}),
				message,
			},
			context,
			signal,
		);
		let result;
		try {
			result = await askSessionViaServe(
				{
					...(params.sessionId !== undefined ? { sessionId: params.sessionId } : {}),
					...(targetCwd !== undefined ? { cwd: targetCwd } : {}),
					...(params.index !== undefined ? { which: params.index } : {}),
					message,
					requester: {
						...(callerSessionId !== undefined ? { sessionId: callerSessionId } : {}),
						cwd: callerCwd,
						...(callerAgentId !== undefined ? { agentId: callerAgentId } : {}),
					},
					...(params.timeoutMs !== undefined ? { timeoutMs: params.timeoutMs } : {}),
				},
				{ signal },
			);
		} catch (error) {
			if (error instanceof CrossSessionAskError) {
				throw new ToolError(error.message, { code: error.code });
			}
			throw error;
		}
		const targetLabel = result.title?.trim() || result.sessionId;
		const lifecycle = result.activated
			? "activated temporarily for this ask and shut down afterwards"
			: "already live and left running";
		return {
			content: [
				{
					type: "text",
					text: `Asked ${targetLabel} (${result.sessionId}) in ${result.cwd}; ${lifecycle}.\n\nAnswer:\n${result.answer}`,
				},
			],
			details: {
				op: "ask",
				sessionId: result.sessionId,
				cwd: result.cwd,
				...(result.title ? { title: result.title } : {}),
				activated: result.activated,
				answer: result.answer,
				requester: {
					...(callerSessionId !== undefined ? { sessionId: callerSessionId } : {}),
					cwd: callerCwd,
					...(callerAgentId !== undefined ? { agentId: callerAgentId } : {}),
				},
			},
		};
	}
}
