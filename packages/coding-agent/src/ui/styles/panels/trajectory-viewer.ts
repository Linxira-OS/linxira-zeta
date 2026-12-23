/**
 * `/trajectory` in the terminal: a box titled `Trajectory`, the turn list
 * (or one turn's step inspector), a rule and key hints. Short terminals keep
 * the title, the selected line and the hints.
 */
import { type Block, defineRolePainter, EMPTY_BLOCK } from "@linxiraos/pi-tui/term/paint";
import type { Theme } from "@linxiraos/pi-tui/theme/contract";
import { padTo, truncate, wrap } from "@linxiraos/pi-tui/text/width";
import {
	formatTrajectoryDuration,
	formatTrajectoryTokens,
	type TrajectoryViewerModel,
	trajectoryStatusLabel,
	trajectoryStepKindLabel,
} from "../../overlays/panels/trajectory-viewer";
import { M } from "../../../i18n";
import { bindingGlyph, boxRows, hintHits, layoutHintSegments, selectNavGlyphs, termOf } from "./common";

function stylize(theme: Theme, text: string, style?: string): string {
	return style ? theme.style(style, text) : text;
}

function hints(model: TrajectoryViewerModel) {
	const esc = {
		text: `${bindingGlyph("tui.select.cancel", "escape")} ${
			model.state === "detail" ? M.adBack.toLowerCase() : M.adCloseItem.toLowerCase()
		}`,
		act: model.state === "detail" ? "trajectory-back" : "inspect-close",
	};
	if (model.state === "list") {
		return layoutHintSegments(
			[
				{ text: `${selectNavGlyphs()} select` },
				{ text: `${bindingGlyph("tui.select.confirm", "enter")} inspect`, act: "trajectory-open" },
				esc,
			],
			" · ",
		);
	}
	const actions =
		model.options.actionsEnabled === false
			? []
			: [
					{ text: "e edit", act: "trajectory-edit" },
					{ text: "r retry", act: "trajectory-retry" },
					{ text: "w rewind", act: "trajectory-rewind" },
					{ text: "f fork", act: "trajectory-fork" },
				];
	return layoutHintSegments([esc, ...actions], " · ");
}

function listBody(theme: Theme, model: TrajectoryViewerModel, width: number, height: number): string[] {
	const lines: string[] = [];
	if (model.data.turns.length === 0) {
		lines.push(truncate(M.ccTrajectoryEmpty, width));
		return lines;
	}
	const start = Math.max(
		0,
		Math.min(model.selected - Math.max(0, height - 1), Math.max(0, model.data.turns.length - height)),
	);
	const end = Math.min(model.data.turns.length, start + Math.max(1, height));
	for (let index = start; index < end; index++) {
		const turn = model.data.turns[index]!;
		const selected = index === model.selected;
		const cursor = selected ? "› " : "  ";
		const status = trajectoryStatusLabel(turn.status);
		const duration = turn.durationMs !== undefined ? ` · ${formatTrajectoryDuration(turn.durationMs)}` : "";
		const tokens = turn.usage.total > 0 ? ` · ${formatTrajectoryTokens(turn.usage.total)} tok` : "";
		const meta = `  ${turn.steps.length}s${duration}${tokens} · ${status}`;
		const budget = Math.max(1, width - 2 - meta.length);
		const prompt = truncate(turn.promptPreview || "(no prompt)", budget);
		const line = `${cursor}#${index + 1} ${prompt}${meta}`;
		lines.push(selected ? stylize(theme, truncate(line, width), "accent") : truncate(line, width));
	}
	return lines;
}

function detailBody(theme: Theme, model: TrajectoryViewerModel, width: number, height: number): string[] {
	const turn = model.current();
	if (!turn) return [truncate(M.ccTrajectoryEmpty, width)];
	const lines: string[] = [];
	lines.push(
		truncate(`${stylize(theme, `#${model.selected + 1}`, "strong")} ${turn.promptPreview || "(no prompt)"}`, width),
	);
	lines.push(
		truncate(
			stylize(
				theme,
				[
					`${turn.steps.length} ${turn.steps.length === 1 ? "step" : "steps"}`,
					`${formatTrajectoryTokens(turn.usage.total)} tokens`,
					turn.durationMs !== undefined ? formatTrajectoryDuration(turn.durationMs) : undefined,
					trajectoryStatusLabel(turn.status),
				]
					.filter(Boolean)
					.join(" · "),
				"dim",
			),
			width,
		),
	);
	lines.push("");
	if (turn.steps.length === 0) lines.push(stylize(theme, "No steps recorded for this turn.", "muted"));
	for (const [index, step] of turn.steps.entries()) {
		const timing = [
			step.durationMs !== undefined ? formatTrajectoryDuration(step.durationMs) : undefined,
			step.ttftMs !== undefined ? `ttft ${formatTrajectoryDuration(step.ttftMs)}` : undefined,
		].filter(Boolean);
		const tokens = step.totalTokens !== undefined ? `${formatTrajectoryTokens(step.totalTokens)} tok` : undefined;
		const tail = [step.model, ...timing, tokens, step.status !== "ok" ? step.status : undefined]
			.filter(Boolean)
			.join(" · ");
		lines.push(
			truncate(
				`${stylize(theme, `${index + 1}. ${trajectoryStepKindLabel(step)}`, "strong")}${tail ? ` · ${tail}` : ""}`,
				width,
			),
		);
		if (step.preview) lines.push(...wrap(step.preview, Math.max(1, width - 2)).map(line => `  ${line}`));
		if (step.detail)
			lines.push(...wrap(stylize(theme, step.detail, "dim"), Math.max(1, width - 2)).map(line => `  ${line}`));
	}
	if (model.options.actionsEnabled === false)
		lines.push(...wrap(stylize(theme, M.ccTrajectoryActionsFocused, "muted"), Math.max(1, width)));
	const maxStart = Math.max(0, lines.length - Math.max(1, height));
	model.detailOffset = Math.max(0, Math.min(model.detailOffset, maxStart));
	return lines
		.slice(model.detailOffset, model.detailOffset + Math.max(1, height))
		.map(line => padTo(truncate(line, width, ""), width));
}

defineRolePainter("col", "zeta.trajectory", (node, cx): Block => {
	const model = termOf<{ model: TrajectoryViewerModel }>(node).model;
	if (!model || cx.width < 6) return EMPTY_BLOCK;
	const theme = cx.theme;
	const width = cx.width - 4;
	const terminalRows = Math.max(1, model.terminalRows());
	const height = Math.max(0, terminalRows - 4);
	const body =
		model.state === "list" ? listBody(theme, model, width, height) : detailBody(theme, model, width, height);
	const summary = [
		`${model.data.turns.length} ${model.data.turns.length === 1 ? "turn" : "turns"} · ${formatTrajectoryTokens(
			model.data.usage.total,
		)} tokens${model.data.durationMs !== undefined ? ` · ${formatTrajectoryDuration(model.data.durationMs)}` : ""}`,
	];
	const hint = hints(model);
	const content = [
		...summary.map(line => truncate(theme.fg("dim", line), width)),
		...body.slice(0, height),
		"\u0000",
		truncate(theme.fg("dim", hint.text), width),
	];
	const rows = boxRows(theme, M.ccTrajectoryTitle, content, cx.width);
	const box = theme.symbols.box;
	const ruleAt = rows.findIndex(row => row.includes("\u0000"));
	if (ruleAt >= 0)
		rows[ruleAt] = theme.fg("border", `${box.teeRight}${box.horizontal.repeat(cx.width - 2)}${box.teeLeft}`);
	if (terminalRows >= 4) return { rows, hits: hintHits(hint.ranges, { row: ruleAt + 1, col: 2, width, node }) };
	if (terminalRows === 3)
		return {
			rows: [rows[0]!, rows.at(-2)!, rows.at(-1)!],
			hits: hintHits(hint.ranges, { row: 1, col: 2, width, node }),
		};
	return { rows: terminalRows === 2 ? [rows[0]!, rows.at(-1)!] : [rows.at(-1)!] };
});
