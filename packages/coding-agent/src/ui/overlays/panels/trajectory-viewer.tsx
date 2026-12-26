/** @jsxImportSource @linxiraos/pi-tui */
/**
 * `/trajectory`: a read-only view of the session's turns and steps.
 *
 * The list shows every recorded turn with its prompt preview, step count,
 * timing and token usage. Enter opens one turn's step inspector; Escape goes
 * back to the list and closes the page from there. Turn actions reuse the same
 * edit/retry/rewind/fork commands as the transcript and stay disabled in a
 * focused subagent view.
 */
import { type Accessor, type JSXNode, signal, untrack } from "@linxiraos/pi-tui";
import { formatNumber } from "@linxiraos/pi-utils";
import type { TrajectoryData, TrajectoryStep, TrajectoryTurn } from "../../../session/trajectory";
import type { TurnAct } from "../../../session/transcript/transcript-actions";
import { M } from "../../../i18n";
import { ActionButton, ActionRow } from "./common";
import "../../styles/panels/trajectory-viewer";

export type TrajectoryViewState = "list" | "detail";

export interface TrajectoryTurnActionMessage {
	readonly role: "user";
	readonly at: number;
}

export interface TrajectoryViewerOptions {
	/** Turn actions that mutate the session (main session only). */
	readonly onTurnAction?: (act: TurnAct, message: TrajectoryTurnActionMessage) => void;
	readonly actionsEnabled?: boolean;
}

export interface TrajectoryViewerTerminal {
	readonly columns?: Accessor<number>;
}

/** `12ms`, `1.4s`, `2m 03s`; missing timing stays a dash, never a fabricated duration. */
export function formatTrajectoryDuration(ms: number | undefined): string {
	if (ms === undefined || !Number.isFinite(ms) || ms < 0) return "—";
	if (ms < 1000) return `${Math.round(ms)}ms`;
	if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
	const seconds = Math.round(ms / 1000);
	const minutes = Math.floor(seconds / 60);
	return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
}

export function formatTrajectoryTokens(tokens: number): string {
	if (!Number.isFinite(tokens) || tokens <= 0) return "0";
	return formatNumber(tokens);
}

export function trajectoryStatusLabel(status: TrajectoryTurn["status"]): string {
	switch (status) {
		case "complete":
			return "done";
		case "failed":
			return "failed";
		case "aborted":
			return "aborted";
		case "open":
			return "open";
	}
}

export function trajectoryStepKindLabel(step: TrajectoryStep): string {
	if (step.kind === "assistant") return "assistant";
	if (step.kind === "tool") return step.toolName ?? "tool";
	return "compaction";
}

function promptPreview(turn: TrajectoryTurn): string {
	return turn.promptPreview || `${M.ccTrajectoryTitle} · ${turn.id}`;
}

function turnSummaryLine(turn: TrajectoryTurn, index: number): string {
	const usage = turn.usage.total > 0 ? ` · ${formatTrajectoryTokens(turn.usage.total)} tok` : "";
	const duration = turn.durationMs !== undefined ? ` · ${formatTrajectoryDuration(turn.durationMs)}` : "";
	const steps = `${turn.steps.length} ${turn.steps.length === 1 ? "step" : "steps"}`;
	return `#${index + 1}  ${promptPreview(turn)}  ·  ${steps}${duration}${usage}  ·  ${trajectoryStatusLabel(turn.status)}`;
}

function stepLine(step: TrajectoryStep, index: number): string {
	const timing = [
		step.durationMs !== undefined ? formatTrajectoryDuration(step.durationMs) : undefined,
		step.ttftMs !== undefined ? `ttft ${formatTrajectoryDuration(step.ttftMs)}` : undefined,
	].filter(Boolean);
	const tokens = step.totalTokens !== undefined ? `${formatTrajectoryTokens(step.totalTokens)} tok` : undefined;
	const tail = [step.model, ...timing, tokens, step.status !== "ok" ? step.status : undefined]
		.filter(Boolean)
		.join(" · ");
	return `${index + 1}. ${trajectoryStepKindLabel(step)}${tail ? ` · ${tail}` : ""}`;
}

export class TrajectoryViewerModel {
	readonly rev = signal(0);
	state: TrajectoryViewState = "list";
	selected = 0;
	detailOffset = 0;
	constructor(
		readonly data: TrajectoryData,
		readonly terminalRows: Accessor<number>,
		readonly onClose: () => void,
		readonly options: TrajectoryViewerOptions = {},
	) {}

	touch(): void {
		this.rev.set(untrack(this.rev) + 1);
	}

	current(): TrajectoryTurn | undefined {
		return this.data.turns[this.selected];
	}

	activate(): void {
		if (!this.current()) return;
		this.state = "detail";
		this.detailOffset = 0;
	}

	back(): void {
		if (this.state === "detail") {
			this.state = "list";
			this.detailOffset = 0;
		} else {
			this.onClose();
		}
	}

	navigate(delta: -1 | 1): void {
		if (this.state === "list") {
			const count = this.data.turns.length;
			if (count === 0) return;
			this.selected = Math.max(0, Math.min(count - 1, this.selected + delta));
			return;
		}
		this.detailOffset = Math.max(0, this.detailOffset + delta);
	}

	page(direction: -1 | 1): void {
		if (this.state !== "detail") {
			this.navigate(direction);
			return;
		}
		this.detailOffset = Math.max(0, this.detailOffset + direction * Math.max(1, this.terminalRows() - 6));
	}

	/** Run a turn action for the selected turn's user prompt; no-op when unavailable. */
	turnAction(act: TurnAct): boolean {
		if (this.options.actionsEnabled === false) return false;
		const prompt = this.current()?.promptMessage;
		if (!prompt || !this.options.onTurnAction) return false;
		this.options.onTurnAction(act, prompt);
		return true;
	}

	key(id: string): boolean {
		switch (id) {
			case "escape":
				this.back();
				break;
			case "enter":
				this.activate();
				break;
			case "up":
				this.navigate(-1);
				break;
			case "down":
				this.navigate(1);
				break;
			case "pageup":
				this.page(-1);
				break;
			case "pagedown":
				this.page(1);
				break;
			case "e":
				if (this.state !== "detail" || !this.turnAction("edit")) return false;
				break;
			case "r":
				if (this.state !== "detail" || !this.turnAction("retry")) return false;
				break;
			case "w":
				if (this.state !== "detail" || !this.turnAction("rewind")) return false;
				break;
			case "f":
				if (this.state !== "detail" || !this.turnAction("fork")) return false;
				break;
			default:
				return false;
		}
		this.touch();
		return true;
	}
}

function summarySpans(model: TrajectoryViewerModel): { t: string; s?: string }[] {
	const { data } = model;
	const turns = `${data.turns.length} ${data.turns.length === 1 ? "turn" : "turns"}`;
	const tokens = `${formatTrajectoryTokens(data.usage.total)} tokens`;
	const duration = data.durationMs !== undefined ? ` · ${formatTrajectoryDuration(data.durationMs)}` : "";
	return [
		{ s: "strong", t: turns },
		{ s: "dim", t: ` · ${tokens}${duration}` },
	];
}

function TrajectoryList(props: { readonly model: TrajectoryViewerModel }): JSXNode {
	const { model } = props;
	if (model.data.turns.length === 0) {
		return <text role="zeta.trajectory.empty" spans={[{ s: "muted", t: M.ccTrajectoryEmpty }]} wrap="word" />;
	}
	return (
		<col key="trajectory-list" gap="sm">
			<row role="zeta.trajectory.summary" align="baseline">
				<text wrap="none" spans={summarySpans(model)} />
			</row>
			<list
				key="turns"
				role="zeta.trajectory.turns"
				actions={{ click: "select", dblclick: "activate" }}
				onSelect={item => {
					const at = model.data.turns.findIndex(turn => turn.id === item);
					if (at < 0) return;
					model.selected = at;
					model.touch();
				}}
				onActivate={item => {
					const at = model.data.turns.findIndex(turn => turn.id === item);
					if (at < 0) return;
					model.selected = at;
					model.activate();
					model.touch();
				}}
				selected={model.current()?.id ?? null}
				grow={1}
			>
				{model.data.turns.map((turn, index) => (
					<item
						key={turn.id}
						label={turnSummaryLine(turn, index)}
						value={turn.status}
						mark={index === model.selected ? "pick" : undefined}
					/>
				))}
			</list>
		</col>
	);
}

function TrajectoryDetail(props: { readonly model: TrajectoryViewerModel }): JSXNode {
	const { model } = props;
	const turn = model.current();
	if (!turn) return <text spans={[{ s: "muted", t: M.ccTrajectoryEmpty }]} wrap="word" />;
	const actionsEnabled = model.options.actionsEnabled !== false && turn.promptMessage !== undefined;
	return (
		<col key="trajectory-detail" gap="sm" role="zeta.trajectory.detail">
			<row role="zeta.trajectory.summary" align="baseline">
				<text wrap="none" spans={summarySpans(model)} />
			</row>
			<text
				role="zeta.trajectory.prompt"
				wrap="word"
				spans={[{ s: "strong", t: `#${model.selected + 1} ` }, { t: turn.promptPreview || "(no prompt)" }]}
			/>
			<row gap="sm" wrap={true}>
				<badge text={trajectoryStatusLabel(turn.status)} tone={turn.status === "failed" ? "error" : undefined} />
				<text
					spans={[
						{
							s: "dim",
							t: [
								`${turn.steps.length} ${turn.steps.length === 1 ? "step" : "steps"}`,
								`${formatTrajectoryTokens(turn.usage.total)} tokens`,
								turn.durationMs !== undefined ? formatTrajectoryDuration(turn.durationMs) : undefined,
							]
								.filter(Boolean)
								.join(" · "),
						},
					]}
				/>
			</row>
			<col key="steps" gap="xs" role="zeta.trajectory.steps">
				{turn.steps.length === 0 ? (
					<text spans={[{ s: "muted", t: M.ccTrajectoryNoSteps }]} />
				) : (
					turn.steps.map((step, index) => (
						<col key={step.id} gap="none" role="zeta.trajectory.step">
							<text wrap="word" spans={[{ s: "strong", t: stepLine(step, index) }]} />
							{step.preview ? <text wrap="word" spans={[{ t: step.preview }]} /> : null}
							{step.detail ? <text wrap="word" spans={[{ s: "dim", t: step.detail }]} /> : null}
						</col>
					))
				)}
			</col>
			{!model.options.actionsEnabled ? (
				<text
					role="zeta.trajectory.actions-note"
					wrap="word"
					spans={[{ s: "muted", t: M.ccTrajectoryActionsFocused }]}
				/>
			) : null}
			<ActionRow nodeKey="actions" variant="split">
				<ActionButton id="trajectory-back" label={M.adBack} title={M.adBack} />
				{actionsEnabled ? (
					<>
						<ActionButton
							id="trajectory-edit"
							label={M.ccTrajectoryEditAction}
							title={M.ccTrajectoryEditAction}
							keys={["e"]}
						/>
						<ActionButton
							id="trajectory-retry"
							label={M.ccTrajectoryRetryAction}
							title={M.ccTrajectoryRetryAction}
							keys={["r"]}
						/>
						<ActionButton
							id="trajectory-rewind"
							label={M.ccTrajectoryRewindAction}
							title={M.ccTrajectoryRewindAction}
							keys={["w"]}
						/>
						<ActionButton
							id="trajectory-fork"
							label={M.ccTrajectoryForkAction}
							title={M.ccTrajectoryForkAction}
							keys={["f"]}
						/>
					</>
				) : null}
				<ActionButton id="inspect-close" label={M.adCloseItem} title={M.adCloseItem} />
			</ActionRow>
		</col>
	);
}

const TRAJECTORY_ACTIONS: Readonly<Record<string, TurnAct>> = {
	"trajectory-edit": "edit",
	"trajectory-retry": "retry",
	"trajectory-rewind": "rewind",
	"trajectory-fork": "fork",
};

export function TrajectoryViewer(props: { readonly model: TrajectoryViewerModel }): JSXNode {
	const { model } = props;
	return () => {
		model.rev();
		model.terminalRows();
		return untrack(() => (
			<col
				role="zeta.trajectory"
				term={{ model, rev: untrack(model.rev) }}
				onKey={key => model.key(key.id)}
				onAction={act => {
					if (act === "trajectory-open") {
						model.activate();
						model.touch();
					} else if (act === "trajectory-back") {
						model.back();
						model.touch();
					} else if (act === "inspect-close") {
						model.onClose();
					} else {
						const turnAct = TRAJECTORY_ACTIONS[act];
						if (turnAct) model.turnAction(turnAct);
					}
				}}
			>
				{model.state === "list" ? <TrajectoryList model={model} /> : <TrajectoryDetail model={model} />}
			</col>
		));
	};
}
