/** @jsxImportSource @linxiraos/pi-tui */
/**
 * Tracking update: calls name the operation, results show structured temporal
 * state (Now/Next/Blockers/Decisions, action entries, todo phases, plans and
 * index documents) rather than the raw tool message string.
 *
 * The presenter is semantic only; the transcript paints it in the TUI and TSP.
 */
import type { JSXNode } from "@linxiraos/pi-tui";
import { M } from "../../i18n";
import type { TrackingPhase, TrackingStatus, TrackingToolDetails } from "../../tools/tracking";
import { cleanText, ErrorText } from "./agent-common";
import type { ToolPresenter, ToolResult, ToolView } from "./contract";
import { resultText } from "./default";
import { registerToolPresenter } from "./registry";

interface TrackingArgs {
	readonly op?: string;
	readonly phase?: string;
	readonly progress?: string;
	readonly now?: string;
	readonly next?: readonly string[];
	readonly blockers?: readonly string[];
	readonly decisions?: readonly string[];
	readonly action?: string;
	readonly detail?: string;
	readonly plan_path?: string;
	readonly content?: string;
}

function opLabel(op: string | undefined): string {
	switch (op) {
		case "update_status":
			return M.trackingToolOpStatus;
		case "update_index":
			return M.trackingToolOpIndex;
		case "log_action":
			return M.trackingToolOpAction;
		case "sync_plan":
			return M.trackingToolOpPlan;
		case "sync_todo":
			return M.trackingToolOpTodo;
		default:
			return cleanText(op ?? "update");
	}
}

function statusLabel(status: string): string {
	switch (status) {
		case "pending":
			return M.trackingToolStatusPending;
		case "in_progress":
			return M.trackingToolStatusInProgress;
		case "completed":
			return M.trackingToolStatusCompleted;
		default:
			return cleanText(status);
	}
}

function textValue(value: string | undefined): string | undefined {
	const cleaned = value ? cleanText(value).trim() : "";
	return cleaned || undefined;
}

function stringItems(value: readonly string[] | undefined): string[] {
	return (value ?? []).map(item => cleanText(item).trim()).filter(Boolean);
}

function itemList(key: string, items: readonly string[]): JSXNode {
	if (items.length === 0) return <text spans={[{ s: "dim", t: M.trackingToolNone }]} wrap="word" />;
	return (
		<list key={key}>
			{items.map((item, index) => (
				<item key={String(index)} label={item} />
			))}
		</list>
	);
}

function statusView(status: TrackingStatus | undefined, args: TrackingArgs | undefined): JSXNode[] {
	const phase = textValue(status?.phase ?? args?.phase);
	const progress = textValue(status?.progress ?? args?.progress);
	const now = textValue(status?.now ?? args?.now);
	const next = stringItems(status?.next ?? args?.next);
	const blockers = stringItems(status?.blockers ?? args?.blockers);
	const decisions = stringItems(status?.decisions ?? args?.decisions);
	const updated = textValue(status?.lastUpdated);
	const meta: string[] = [];
	if (phase) meta.push(`${M.trackingToolPhase}: ${phase}`);
	if (progress) meta.push(`${M.trackingToolProgress}: ${progress}`);
	const body: JSXNode[] = [];
	if (meta.length > 0) {
		body.push(<text key="meta" spans={[{ s: "muted", t: meta.join(" · ") }]} wrap="word" />);
	}
	body.push(
		<section key="now" head={[{ s: "toolTitle", t: M.trackingToolNow }]}>
			{now ? (
				<text spans={[{ s: "muted", t: now }]} wrap="word" />
			) : (
				<text spans={[{ s: "dim", t: M.trackingToolNone }]} />
			)}
		</section>,
		<section key="next" head={[{ s: "toolTitle", t: M.trackingToolNext }]}>
			{itemList("next-list", next)}
		</section>,
	);
	if (blockers.length > 0) {
		body.push(
			<section key="blockers" head={[{ s: "warning", t: M.trackingToolBlockers }]}>
				{itemList("blockers-list", blockers)}
			</section>,
		);
	}
	if (decisions.length > 0) {
		body.push(
			<section key="decisions" head={[{ s: "toolTitle", t: M.trackingToolDecisions }]}>
				{itemList("decisions-list", decisions)}
			</section>,
		);
	}
	if (updated) {
		body.push(<text key="updated" spans={[{ s: "dim", t: `${M.trackingToolUpdated}: ${updated}` }]} wrap="word" />);
	}
	return body;
}

function phasesView(phases: readonly TrackingPhase[] | undefined, stage: string | undefined): JSXNode[] {
	const rows = phases ?? [];
	const body: JSXNode[] = [];
	if (stage) {
		body.push(
			<text key="stage" spans={[{ s: "muted", t: `${M.trackingToolPhase}: ${cleanText(stage)}` }]} wrap="word" />,
		);
	}
	if (rows.length > 0) {
		body.push(
			<list key="phases">
				{rows.map((phase, index) => (
					<item key={String(index)} label={cleanText(phase.name)} detail={statusLabel(phase.status)} />
				))}
			</list>,
		);
	}
	return body;
}

function resultBody(
	result: ToolResult<TrackingToolDetails>,
	args: TrackingArgs | undefined,
	details: Partial<TrackingToolDetails>,
): JSXNode {
	const op = details.op ?? args?.op;
	switch (op) {
		case "update_status":
			return statusView(details.status, args);
		case "log_action": {
			const entry = details.action;
			const action = textValue(entry?.action ?? args?.action);
			const detail = textValue(entry?.detail ?? args?.detail);
			const timestamp = textValue(entry?.timestamp);
			const body: JSXNode[] = [];
			if (action) body.push(<text key="action" spans={[{ s: "strong", t: action }]} wrap="word" />);
			if (detail) body.push(<text key="detail" spans={[{ s: "muted", t: detail }]} wrap="word" />);
			if (timestamp) {
				body.push(
					<text key="timestamp" spans={[{ s: "dim", t: `${M.trackingToolUpdated}: ${timestamp}` }]} wrap="word" />,
				);
			}
			if (body.length > 0) return body;
			break;
		}
		case "update_index": {
			const path = textValue(details.indexPath);
			const content = textValue(args?.content);
			const body: JSXNode[] = [];
			if (path) body.push(<text key="path" spans={[{ s: "dim", t: path }]} wrap="word" />);
			if (content) {
				body.push(
					<section key="index" head={[{ s: "toolTitle", t: M.trackingToolIndex }]}>
						<md text={content} />
					</section>,
				);
			}
			if (body.length > 0) return body;
			break;
		}
		case "sync_plan": {
			const name = textValue(details.planName);
			const path = textValue(details.planPath);
			const body: JSXNode[] = [];
			if (name) {
				body.push(
					<section key="plan" head={[{ s: "toolTitle", t: M.trackingToolPlan }]}>
						<text spans={[{ s: "muted", t: name }]} wrap="word" />
					</section>,
				);
			}
			if (path) body.push(<text key="path" spans={[{ s: "dim", t: path }]} wrap="word" />);
			if (body.length > 0) return body;
			break;
		}
		case "sync_todo": {
			const body = phasesView(details.phases, details.stage);
			if (body.length > 0) return body;
			break;
		}
	}
	return <text spans={[{ s: "muted", t: cleanText(details.message || resultText(result)) }]} wrap="word" />;
}

export const trackingPresenter: ToolPresenter<TrackingArgs, TrackingToolDetails> = {
	merge: true,
	call(args) {
		const op = opLabel(args?.op);
		return {
			head: { title: M.toolTrackingLabel, target: op, targetKind: "text" },
		};
	},
	result(result, _state, args): ToolView {
		const details: Partial<TrackingToolDetails> = result.details ?? {};
		const op = opLabel(details.op ?? args?.op);
		const head = { title: M.toolTrackingLabel, target: op, targetKind: "text" as const };
		if (result.isError) {
			return {
				head,
				tone: "error",
				body: <ErrorText message={resultText(result) || details.message || "Tracking update failed"} />,
			};
		}
		return {
			head,
			body: resultBody(result, args, details),
		};
	},
};

registerToolPresenter("tracking_update", trackingPresenter);
