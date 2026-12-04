import { isRecord } from "@linxiraos/pi-utils";
import { M } from "../../../i18n";
import type { AgentProgress } from "../../../task/task-details";
import { shortenPath } from "../../../utils/render-utils";

export type AgentActivityKind = "response" | "tool" | "irc" | "lifecycle";

export type AgentActivityStatus = "pending" | "success" | "error" | "aborted";

export interface AgentActivityRow {
	id: string;
	agentId: string;
	timestamp: number;
	kind: AgentActivityKind;
	title: string;
	summary: string;
	/** The searchable summary is a tool-call intent, not an argument or response. */
	summaryIsToolIntent?: boolean;
	status?: AgentActivityStatus;
	entryId?: string;
	toolCallId?: string;
	toolName?: string;
	from?: string;
	to?: string;
	replyTo?: string;
	source: "live" | "transcript" | "irc";
}

export interface AgentActivityQuery {
	agentIds?: ReadonlySet<string>;
	kinds?: ReadonlySet<AgentActivityKind>;
	search?: string;
	before?: { timestamp: number; id: string };
	limit?: number;
}

/** Collapse an activity label to one readable terminal line. */
export function activityOneLine(value: string): string {
	return value
		.replace(/[\r\n\t]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

function firstString(value: Record<string, unknown>, ...keys: string[]): string | undefined {
	for (const key of keys) {
		const candidate = value[key];
		if (typeof candidate === "string" && candidate.trim()) return activityOneLine(candidate);
	}
	return undefined;
}

/** The call's `path` arg, the home directory shown as `~`. */
function pathSummary(args: Record<string, unknown>): string | undefined {
	const path = firstString(args, "path");
	return path === undefined ? undefined : shortenPath(path);
}

function argumentsSummary(toolName: string, args: Record<string, unknown>): string {
	const intent = firstString(args, "intent");
	if (intent) return intent;
	switch (toolName) {
		case "read":
			return pathSummary(args) ?? M.agentActivityRead;
		case "grep": {
			const pattern = firstString(args, "pattern");
			return [pattern, pathSummary(args)].filter(Boolean).join(" · ") || M.agentActivitySearch;
		}
		case "glob":
			return pathSummary(args) ?? M.agentActivityMapFiles;
		case "bash":
			return firstString(args, "command") ?? M.agentActivityRunCommand;
		case "write":
		case "edit":
			return pathSummary(args) ?? (toolName === "write" ? M.agentActivityWriteFiles : M.agentActivityEditFiles);
		case "wait":
			return M.agentActivityWaiting;
		default: {
			const common = pathSummary(args) ?? firstString(args, "query", "name", "task", "title");
			if (common) return common;
			try {
				const encoded = activityOneLine(JSON.stringify(args));
				return encoded === "{}" ? toolName : encoded;
			} catch {
				return toolName;
			}
		}
	}
}

/** A tool call's activity summary: its intent (`i`) when it gave one, else a short summary of its args. */
export function toolCallSummary(
	toolName: string,
	args: unknown,
): Pick<AgentActivityRow, "summary" | "summaryIsToolIntent"> {
	const record = isRecord(args) ? args : {};
	const intent = firstString(record, "i");
	return { summary: intent ?? argumentsSummary(toolName, record), summaryIsToolIntent: intent !== undefined };
}

/** Stable timestamp ordering for merged activity rows. */
export function compareActivityRows(a: AgentActivityRow, b: AgentActivityRow): number {
	return a.timestamp - b.timestamp || a.id.localeCompare(b.id);
}

function lifecycleLabel(status: AgentProgress["status"]): string {
	switch (status) {
		case "running":
			return M.agentActivityRunning;
		case "completed":
			return M.agentActivityCompleted;
		case "failed":
			return M.agentActivityFailed;
		case "aborted":
			return M.agentActivityAborted;
		default:
			return M.agentActivityPending;
	}
}

export function activityRowsFromProgress(progress: AgentProgress, lastUpdate = Date.now()): AgentActivityRow[] {
	const rows: AgentActivityRow[] = [];
	const recentTools = progress.recentTools ?? [];
	for (let index = recentTools.length - 1; index >= 0; index--) {
		const tool = recentTools[index]!;
		rows.push({
			id: `live:${progress.id}:tool:${tool.endMs}:${index}`,
			agentId: progress.id,
			timestamp: tool.endMs,
			kind: "tool",
			title: tool.tool,
			summary: tool.args || tool.tool,
			status: tool.isError ? "error" : "success",
			toolName: tool.tool,
			source: "live",
		});
	}
	if (progress.currentTool) {
		rows.push({
			id: `live:${progress.id}:current-tool`,
			agentId: progress.id,
			timestamp: progress.currentToolStartMs ?? lastUpdate,
			kind: "tool",
			title: progress.currentTool,
			summary: progress.currentToolIntent ?? progress.currentToolArgs ?? progress.currentTool,
			summaryIsToolIntent: progress.currentToolIntent !== undefined,
			status: "pending",
			toolName: progress.currentTool,
			source: "live",
		});
	}
	rows.push({
		id: `live:${progress.id}:lifecycle`,
		agentId: progress.id,
		timestamp: lastUpdate,
		kind: "lifecycle",
		title: lifecycleLabel(progress.status),
		summary: progress.task ?? progress.description ?? M.agentActivityFallback,
		status:
			progress.status === "completed"
				? "success"
				: progress.status === "failed"
					? "error"
					: progress.status === "aborted"
						? "aborted"
						: "pending",
		source: "live",
	});
	const response = activityOneLine((progress.recentOutput ?? []).join(" "));
	if (response) {
		rows.push({
			id: `live:${progress.id}:response`,
			agentId: progress.id,
			timestamp: lastUpdate,
			kind: "response",
			title: M.agentActivityResponse,
			summary: response,
			status: progress.status === "failed" ? "error" : progress.status === "aborted" ? "aborted" : "pending",
			source: "live",
		});
	}
	return rows.sort(compareActivityRows);
}
