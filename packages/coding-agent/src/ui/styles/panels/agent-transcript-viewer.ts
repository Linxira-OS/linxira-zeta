/**
 * The transcript viewer in the terminal (`card` role `zeta.hub.transcript`),
 * filling the screen: a rule, the `Agent Hub · <id>` title and the agent's
 * meta, a rule, the transcript scrolled to the rows left (a scrollbar in the
 * last column when it overflows; it follows the end until scrolled up), then
 * the send failure, the draft in a rounded field, the stats, the key hints
 * and a closing rule. The wheel scrolls three rows a notch.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { untrack } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, EMPTY_BLOCK, type Hit, type PaintContext } from "@linxiraos/pi-tui/term/paint";
import { defineRoleWidget } from "@linxiraos/pi-tui/term/widgets";
import type { Theme } from "@linxiraos/pi-tui/theme/contract";
import { stripEscapes } from "@linxiraos/pi-tui/text/ansi";
import { padTo, truncate, visibleWidth } from "@linxiraos/pi-tui/text/width";
import { formatDuration, formatNumber } from "@linxiraos/pi-utils";
import { formatMessage, M } from "../../../i18n";
import { sanitizeErrorLine } from "../../../modes/view-model/chrome/error-block";
import type {
	AgentTranscriptViewerModel,
	ViewerAgentStatus,
	ViewerDetails,
	ViewerOutcome,
} from "../../overlays/panels/agent-transcript-viewer-model";
import { formatContextUsage } from "../../status/format";
import { type ComposerChromeContext, caretOverflow, composerRowLines, composerShape } from "../composer/shapes";
import "../messages";
import "../tools";
import { localDateTime } from "../../overlays/pickers/agent-hub-model";
import { keyLabel } from "../../keys/hints";
import { bindingGlyph, findNode, type HintSegment, hintHits, layoutHintSegments, roleOf, termOf } from "./common";

const STATUS_COLOR: Readonly<Record<ViewerAgentStatus, string>> = {
	running: "success",
	idle: "accent",
	parked: "muted",
	aborted: "error",
};

function headerLines(theme: Theme, model: AgentTranscriptViewerModel): string[] {
	const id = model.deps.agentId;
	const sep = theme.symbols.symbol("sep.dot");
	const lines = [theme.fg("accent", `Agent Hub ${sep} ${id}`)];
	const ref = model.ref();
	if (ref) {
		const kind = ref.parentId ? `${ref.kind} ${sep} of ${ref.parentId}` : ref.kind;
		const label = model.model ? theme.fg("muted", `${sep}${model.model}`) : "";
		lines.push(
			`${theme.style("strong", id)} ${theme.fg(STATUS_COLOR[ref.status], ref.status)}${theme.fg("dim", ` ${kind}`)}${label}`,
		);
	}
	return lines;
}

function statsLine(theme: Theme, model: AgentTranscriptViewerModel): string | undefined {
	const metrics = model.metrics();
	const sep = theme.symbols.symbol("sep.dot");
	const parts: string[] = [];
	if (
		metrics.contextTokens !== undefined &&
		metrics.contextTokens > 0 &&
		metrics.contextWindow !== undefined &&
		metrics.contextWindow > 0
	) {
		parts.push(
			theme.fg(
				"dim",
				formatContextUsage(
					(metrics.contextTokens / metrics.contextWindow) * 100,
					metrics.contextWindow,
					metrics.contextTokens,
				),
			),
		);
	}
	if (metrics.tokens > 0)
		parts.push(theme.fg("dim", formatMessage(M.udSubagentTokensFmt, formatNumber(metrics.tokens))));
	if (metrics.speed !== undefined)
		parts.push(
			theme.fg("dim", formatMessage(M.udTokensPerSecFmt, formatNumber(Math.max(1, Math.round(metrics.speed))))),
		);
	if (metrics.durationMs > 0) parts.push(theme.fg("dim", formatDuration(metrics.durationMs)));
	if (metrics.cost > 0) parts.push(theme.fg("statusLineCost", `$${metrics.cost.toFixed(2)}`));
	return parts.length > 0 ? parts.join(sep) : undefined;
}

function outcomeLabel(outcome: ViewerOutcome): string {
	switch (outcome) {
		case "running":
			return M.transcriptOutcomeRunning;
		case "completed":
			return M.transcriptOutcomeCompleted;
		case "failed":
			return M.transcriptOutcomeFailed;
		case "aborted":
			return M.transcriptOutcomeAborted;
	}
}

/** The transcript footer's clickable actions (send, close, expand/collapse, top, bottom). */
function transcriptHints(theme: Theme, model: AgentTranscriptViewerModel): ReturnType<typeof layoutHintSegments> {
	const segments: HintSegment[] = [];
	if (model.sendable)
		segments.push({ text: `${bindingGlyph("tui.input.submit", "enter", theme)} ${M.btwActSend}`, act: "send" });
	segments.push({ text: `${keyLabel(theme, "escape")} ${M.btwActClose}`, act: "close" });
	const expanded = untrack(model.expanded);
	segments.push({
		text: `${keyLabel(theme, model.deps.expandKeys[0] ?? "ctrl+o")} ${expanded ? M.askCollapseWord : M.askExpandWord}`,
		act: "expand",
	});
	segments.push({ text: `${keyLabel(theme, "j")}/${keyLabel(theme, "k")} ${M.btwActScroll}` });
	segments.push({ text: `${keyLabel(theme, "g")} ${M.transcriptTopWord}`, act: "top" });
	segments.push({ text: `${keyLabel(theme, "shift+g")} ${M.transcriptBottomWord}`, act: "bottom" });
	return layoutHintSegments(segments, " · ");
}

/** The details view's footer: esc back, and the cross-link to the main agent's usage page. */
function detailsHints(theme: Theme, model: AgentTranscriptViewerModel): ReturnType<typeof layoutHintSegments> {
	const segments: HintSegment[] = [{ text: `${keyLabel(theme, "escape")} ${M.adBack.toLowerCase()}`, act: "back" }];
	if (model.deps.onOpenMainUsage)
		segments.push({ text: `${keyLabel(theme, "u")} ${M.transcriptDetailsMainUsage}`, act: "main-usage" });
	return layoutHintSegments(segments, " · ");
}

/** The per-subagent details behind the clickable stats row. */
function detailsLines(theme: Theme, details: ViewerDetails): string[] {
	const metrics = details.metrics;
	const line = (label: string, value: string): string => `${theme.fg("muted", `${label}:`)} ${value}`;
	const lines: string[] = [
		theme.style(
			"strong",
			theme.fg("accent", `${M.transcriptDetailsTitle} ${theme.symbols.symbol("sep.dot")} ${details.name}`),
		),
	];
	lines.push(line(M.transcriptDetailsStatus, details.status));
	lines.push(
		line(
			M.transcriptDetailsKind,
			details.parent ? `${details.kind} ${theme.symbols.symbol("sep.dot")} ${details.parent}` : details.kind,
		),
	);
	if (details.role) lines.push(line(M.transcriptDetailsRole, details.role));
	if (details.model) lines.push(line(M.transcriptDetailsModel, details.model));
	lines.push(line(M.transcriptDetailsOutcome, outcomeLabel(details.outcome)));
	const tokens = `${formatMessage(M.udSubagentTokensFmt, formatNumber(metrics.tokens))}${
		metrics.inputTokens + metrics.outputTokens + metrics.cacheRead + metrics.cacheWrite > 0
			? ` (${formatMessage(
					M.transcriptDetailsBreakdownFmt,
					formatNumber(metrics.inputTokens),
					formatNumber(metrics.outputTokens),
					formatNumber(metrics.cacheWrite),
					formatNumber(metrics.cacheRead),
				)})`
			: ""
	}`;
	lines.push(line(M.transcriptDetailsTokens, tokens));
	if (metrics.speed !== undefined)
		lines.push(
			line(
				M.transcriptDetailsSpeed,
				formatMessage(M.udTokensPerSecFmt, formatNumber(Math.max(1, Math.round(metrics.speed)))),
			),
		);
	lines.push(line(M.transcriptDetailsRequests, formatNumber(metrics.requests)));
	lines.push(line(M.transcriptDetailsTools, formatNumber(metrics.tools)));
	lines.push(line(M.transcriptDetailsCost, `$${metrics.cost.toFixed(4)}`));
	if (metrics.durationMs > 0) lines.push(line(M.transcriptDetailsDuration, formatDuration(metrics.durationMs)));
	if (metrics.contextTokens !== undefined && metrics.contextTokens > 0) {
		const context =
			metrics.contextWindow !== undefined && metrics.contextWindow > 0
				? `${formatNumber(metrics.contextTokens)} / ${formatNumber(metrics.contextWindow)} (${((metrics.contextTokens / metrics.contextWindow) * 100).toFixed(1)}%)`
				: formatNumber(metrics.contextTokens);
		lines.push(line(M.transcriptDetailsContext, context));
	}
	if (details.children > 0) lines.push(line(M.transcriptDetailsChildren, String(details.children)));
	if (details.createdAt !== undefined)
		lines.push(line(M.transcriptDetailsRegistered, localDateTime(details.createdAt)));
	if (details.acceptedAt !== undefined)
		lines.push(line(M.transcriptDetailsAccepted, localDateTime(details.acceptedAt)));
	if (details.terminalAt !== undefined)
		lines.push(line(M.transcriptDetailsTerminal, localDateTime(details.terminalAt)));
	if (details.artifacts.length > 0) {
		lines.push(`${theme.fg("muted", `${M.transcriptDetailsArtifacts}:`)} ${details.artifacts[0]}`);
		for (const artifact of details.artifacts.slice(1)) lines.push(`  ${artifact}`);
	}
	return lines;
}

/** The draft in the rounded field (its last row merged into the bottom border). */
function fieldRows(cx: PaintContext, editor: UiNode, width: number): string[] {
	const theme = cx.theme;
	const shape = composerShape("box");
	const paddingX = shape.paddingX;
	const side = shape.sideWidth(paddingX);
	const content = Math.max(1, width - 2 * side);
	const block = cx.paint(editor, content + caretOverflow(shape, paddingX));
	const chrome: ComposerChromeContext = {
		width,
		paddingX,
		theme,
		border: text => theme.fg("borderMuted", text),
		accent: text => theme.fg("accent", text),
		surface: text => text,
		box: theme.symbols.box,
	};
	const rows: string[] = [];
	const top = shape.top?.(chrome);
	if (top !== undefined) rows.push(top);
	const lines = block.rows.length > 0 ? block.rows : [""];
	lines.forEach((text, index) => {
		const used = visibleWidth(text);
		rows.push(
			...composerRowLines(shape, {
				...chrome,
				text,
				pad: " ".repeat(Math.max(0, content - used)),
				gutter: "",
				first: index === 0,
				last: index === lines.length - 1,
				overflow: Math.max(0, used - content),
			}),
		);
	});
	const bottom = shape.bottom?.(chrome);
	if (bottom !== undefined) rows.push(bottom);
	return rows;
}

/** A row showing nothing: no text and no background. */
function bare(row: string): boolean {
	return !row.includes("\x1b[48") && stripEscapes(row).trim() === "";
}

/**
 * The transcript's blocks one blank row apart, each without bare edge rows (a
 * bubble keeps its padding), and the row each block starts at.
 */
function transcriptRows(cx: PaintContext, transcript: UiNode, width: number): { rows: string[]; starts: number[] } {
	const rows: string[] = [];
	const starts: number[] = [];
	for (const child of transcript.children()) {
		const block = cx.paint(child, width).rows;
		let start = 0;
		let end = block.length;
		while (start < end && bare(block[start]!)) start++;
		while (end > start && bare(block[end - 1]!)) end--;
		if (rows.length > 0 && start < end) rows.push("");
		starts.push(rows.length);
		rows.push(...block.slice(start, end));
	}
	return { rows, starts };
}

/** The body window: `lines` from the model's scroll, a scrollbar in the last column when they overflow. */
function bodyWindow(
	theme: Theme,
	model: AgentTranscriptViewerModel,
	lines: readonly string[],
	height: number,
	width: number,
) {
	const max = Math.max(0, lines.length - height);
	model.bodyRows = lines.length;
	model.bodyHeight = height;
	model.scroll = model.followTail ? max : Math.min(model.scroll, max);
	const out: string[] = [];
	if (max === 0) {
		for (let row = 0; row < height; row++) out.push(truncate(lines[row] ?? "", width));
		return out;
	}
	const inner = Math.max(0, width - 1);
	const size = Math.max(1, Math.min(Math.floor((height * height) / lines.length), height));
	const start = Math.round((model.scroll / max) * (height - size));
	for (let row = 0; row < height; row++) {
		const bar =
			row >= start && row < start + size ? theme.fg("accent", "█") : theme.fg("dim", theme.symbols.box.vertical);
		out.push(`${padTo(truncate(lines[model.scroll + row] ?? "", inner), inner)}${bar}`);
	}
	return out;
}

defineRolePainter("card", "zeta.hub.transcript", (node, cx): Block => {
	const model = termOf<{ model: AgentTranscriptViewerModel }>(node).model;
	if (!model || cx.width <= 0) return EMPTY_BLOCK;
	const theme = cx.theme;
	const width = cx.width;
	const content = Math.max(1, width - 1);
	const chromeWidth = Math.max(1, width - 2);
	const chrome = (line: string) => ` ${truncate(line, Math.max(0, width - 1))}`;

	const header = headerLines(theme, model);
	const view = model.view();
	const footer: string[] = [];
	const notice = view === "transcript" ? model.shownNotice() : undefined;
	if (notice) footer.push(theme.fg("error", sanitizeErrorLine(notice, chromeWidth)));
	const editor =
		view === "transcript" && model.sendable ? findNode(node, child => child.kind === "editor") : undefined;
	if (editor) footer.push(...fieldRows(cx, editor, chromeWidth));
	let statsRow = -1;
	if (view === "transcript") {
		const stats = statsLine(theme, model);
		if (stats) {
			statsRow = footer.length;
			footer.push(stats);
		}
	}
	const hints = view === "stats" ? detailsHints(theme, model) : transcriptHints(theme, model);
	const hintRow = footer.length;
	footer.push(theme.fg("dim", hints.text));

	let lines: string[];
	if (view === "stats") {
		lines = detailsLines(theme, model.details());
	} else {
		const transcript = findNode(node, child => roleOf(child) === "zeta.transcript");
		lines = [` ${theme.fg("dim", sanitizeErrorLine(model.placeholder(), Math.max(10, content - 1)))}`];
		if (transcript) {
			const painted = transcriptRows(cx, transcript, content);
			lines = painted.rows;
			// Opened from an activity row: start at that entry once.
			const reveal = model.revealEntry;
			const at = reveal === undefined ? -1 : model.blocks().findIndex(block => block.id === reveal);
			if (at !== -1 && painted.starts[at] !== undefined) {
				model.revealEntry = undefined;
				model.followTail = false;
				model.scroll = painted.starts[at]!;
			}
		}
	}
	const height = Math.max(0, Math.trunc(model.deps.terminalRows()));
	const bodyHeight = Math.max(3, height - header.length - footer.length - 3);
	const rule = theme.fg("border", theme.symbols.box.horizontal.repeat(width));
	const rows = [
		rule,
		...header.map(chrome),
		rule,
		...bodyWindow(theme, model, lines, bodyHeight, width),
		...footer.map(chrome),
		rule,
	];
	const footerRow = (index: number) => header.length + 2 + bodyHeight + index;
	const hits: Hit[] = [{ row: 0, col: 0, width, height: rows.length, node }];
	if (view === "transcript" && statsRow >= 0)
		hits.push({ row: footerRow(statsRow), col: 1, width: chromeWidth, height: 1, node, act: "details" });
	hits.push(...hintHits(hints.ranges, { row: footerRow(hintRow), col: 1, width: chromeWidth, node }));
	return { rows, hits };
});

defineRoleWidget("card", "zeta.hub.transcript", {
	mouse(node, mouse) {
		const model = termOf<{ model: AgentTranscriptViewerModel }>(node).model;
		if (!model || mouse.action !== "press") return false;
		if (mouse.button === "wheel-up") model.scrollBy(-3);
		else if (mouse.button === "wheel-down") model.scrollBy(3);
		else return false;
		return true;
	},
});
