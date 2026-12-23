/**
 * The update page's terminal look: a box titled `Update` holding the phase and
 * version line, the method, the progress track (determinate only for real byte
 * counts; a sliding indeterminate bar otherwise, labelled with the worker's
 * step), the exact manager command when a step has no byte progress, the kept
 * restore point with its command, the log path and the keys.
 *
 * The look reads the same snapshot the tree does, so both backends agree.
 */
import { type Block, defineRolePainter, EMPTY_BLOCK } from "@linxiraos/pi-tui/term/paint";
import type { Theme } from "@linxiraos/pi-tui/theme/contract";
import { truncate, wrap } from "@linxiraos/pi-tui/text/width";
import { M } from "../../../i18n";
import {
	managerCommandHint,
	phaseTitle,
	progressText,
	restoreOffer,
	restoreSummaryText,
	stepText,
	type UpdatePageSnapshot,
	updatePageView,
} from "../../../modes/view-model/overlays/update-page";
import { keyLabel } from "../../keys/hints";
import { activityFrame, boxRows, hintHits, layoutHintSegments, termOf } from "./common";

/** Width of the terminal progress track. */
const TRACK_CELLS = 24;
const FILL = "█";
const EMPTY = "░";
const SLIDE_MS = 120;
const SLIDER = 4;

/** A determinate track: `value` of `cells` filled in `tone`. */
function track(theme: Theme, cells: number, value: number, tone: string): string {
	const filled = Math.round(Math.min(1, Math.max(0, value)) * cells);
	return theme.fg(tone, FILL.repeat(filled)) + theme.fg("dim", EMPTY.repeat(Math.max(0, cells - filled)));
}

/** The sliding indeterminate bar: one block slides along the track on the terminal clock. */
function indeterminate(theme: Theme, cells: number, now: number, reduceMotion: boolean, tone: string): string {
	const span = cells + SLIDER;
	const at = reduceMotion ? 0 : (Math.floor(now / SLIDE_MS) % span) - SLIDER;
	let out = "";
	for (let index = 0; index < cells; index++)
		out += index >= at && index < at + SLIDER ? theme.fg(tone, FILL) : theme.fg("dim", EMPTY);
	return out;
}

/** Tone name for the page's phase. */
function toneOf(snapshot: UpdatePageSnapshot): string {
	switch (snapshot.view.phase) {
		case "ready":
			return "success";
		case "failed":
			return "error";
		case "available":
		case "downloading":
		case "verifying":
		case "installing":
		case "restoring":
		case "checking":
			return "accent";
		default:
			return "dim";
	}
}

defineRolePainter("col", "zeta.update", (node, cx): Block => {
	const theme = cx.theme;
	if (cx.width < 8) return EMPTY_BLOCK;
	const snapshot = termOf<{ snapshot: UpdatePageSnapshot }>(node).snapshot;
	const view = snapshot?.view ?? updatePageView(undefined);
	const inner = Math.max(1, cx.width - 4);
	const tone = toneOf(snapshot ?? { view, busy: false, checking: false, logPath: "" });
	const lines: string[] = [];
	const target =
		view.targetVersion !== undefined && view.targetVersion !== view.currentVersion ? ` → v${view.targetVersion}` : "";
	lines.push(
		`${theme.fg(tone, theme.style("strong", phaseTitle(view)))}${theme.fg("muted", ` · v${view.currentVersion}${target}`)}`,
	);
	if (view.method !== undefined) {
		const method =
			view.method === "binary" ? M.upMethodBinary : view.method === "brew" ? M.upMethodBrew : view.method;
		lines.push(theme.fg("dim", M.upMethodFmt.replace("%s", method)));
	}
	if (view.phase === "downloading" && view.fraction !== undefined) {
		const bar = track(theme, Math.min(TRACK_CELLS, Math.max(8, inner - 8)), view.fraction, tone);
		lines.push(`${bar} ${theme.fg("muted", `${Math.floor(view.fraction * 100)}%`)}`);
		const bytes = progressText(view);
		if (bytes !== undefined) lines.push(theme.fg("dim", bytes));
	} else {
		const step = stepText(view);
		if (step !== undefined) {
			const bar = indeterminate(
				theme,
				Math.min(TRACK_CELLS, Math.max(8, inner - 8)),
				cx.now(),
				cx.reduceMotion,
				tone,
			);
			lines.push(
				`${bar} ${theme.fg("accent", activityFrame(cx))} ${theme.fg("muted", truncate(step, inner, theme.symbols.ellipsis))}`,
			);
			lines.push(theme.fg("dim", M.upIndeterminate));
		}
	}
	const hint = managerCommandHint(view);
	if (hint !== undefined)
		for (const line of wrap(M.upCommandFmt.replace("%s", hint), inner)) lines.push(theme.fg("dim", line));
	if (view.error !== undefined && view.error.length > 0)
		for (const line of wrap(view.error, inner)) lines.push(theme.fg("error", line));
	if (snapshot?.notice !== undefined)
		for (const line of wrap(snapshot.notice, inner)) lines.push(theme.fg("warning", line));
	const offer = restoreOffer(view);
	if (offer) {
		for (const line of wrap(restoreSummaryText(offer), inner))
			lines.push(theme.fg(offer.canRestore ? "muted" : "warning", line));
		if (offer.command !== undefined)
			for (const line of wrap(M.upCommandFmt.replace("%s", offer.command), inner)) lines.push(theme.fg("dim", line));
	}
	if (snapshot !== undefined)
		lines.push(theme.fg("dim", truncate(M.upLogFmt.replace("%s", snapshot.logPath), inner, theme.symbols.ellipsis)));

	const segments = layoutHintSegments(
		[
			...(view.primary === "install"
				? [{ text: `${keyLabel(theme, "enter")} ${M.upInstallAction}`, act: "install" }]
				: []),
			...(view.primary === "check"
				? [{ text: `${keyLabel(theme, "enter")} ${M.upCheckAction}`, act: "check" }]
				: []),
			...(view.primary === "restart"
				? [{ text: `${keyLabel(theme, "enter")} ${M.upRestartAction}`, act: "restart" }]
				: []),
			...(offer?.canRestore === true ? [{ text: `r ${M.upRestoreAction}`, act: "restore" }] : []),
			{ text: `${keyLabel(theme, "escape")} ${M.upCloseAction}`, act: "close" },
		],
		" · ",
	);
	lines.push("", theme.fg("dim", truncate(segments.text, inner, theme.symbols.ellipsis)));
	const rows = boxRows(theme, M.upTitle, lines, cx.width);
	const hits = hintHits(segments.ranges, { row: rows.length - 2, col: 2, width: inner, node });
	return { rows, ...(hits.length > 0 ? { hits } : {}) };
});
