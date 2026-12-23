/**
 * `/usage` in the terminal: a box titled `Usage` (`Usage · Details`) over the
 * report freshness, the scrolled body, a rule and the key hints. The Overview
 * body lays provider cards out in columns (bars inline beside the labels, or
 * stacked under them when the bars would be too short), names untouched
 * providers on one line, then draws the activity calendar to the width;
 * Details shows the classic report. The wheel scrolls two rows a notch.
 */
import { type Block, defineRolePainter, EMPTY_BLOCK, type Hit } from "@linxiraos/pi-tui/term/paint";
import { defineRoleWidget } from "@linxiraos/pi-tui/term/widgets";
import { fgSgr } from "@linxiraos/pi-tui/theme/color";
import type { Theme } from "@linxiraos/pi-tui/theme/contract";
import { sliceCells, truncate, truncateMiddle, visibleWidth, wrap } from "@linxiraos/pi-tui/text/width";
import { formatDuration, formatNumber } from "@linxiraos/pi-utils";
import { colorLuma, hexToRgb, rgbToHex } from "@linxiraos/pi-utils/color";
import { sanitizeDisplayLine } from "../../../extensibility/inventory/display-text";
import { formatMessage, M } from "../../../i18n";
import { formatAiuCredits } from "../../../session/aiu-billing";
import {
	activityErrorDetail,
	activityTotals,
	amountText,
	buildCalendar,
	CARD_MAX_WINDOWS,
	cardStatus,
	type LimitStatus,
	type ProviderCard,
	pressureTone,
	type UsageDashboardModel,
	formatCost,
	requestsText,
} from "../../overlays/panels/usage-dashboard-model";
import { hangingWrap } from "../tools/frame";
import { bindingGlyph, boxRows, hintHits, keyGlyph, layoutHintSegments, selectNavGlyphs, termOf } from "./common";

const CARD_MIN_WIDTH = 32;
const CARD_GUTTER = 3;
const CARD_MIN_BAR_WIDTH = 12;
const CARD_MAX_LABEL_LINES = 2;
const DAY_LABELS = ["M", "T", "W", "T", "F", "S", "S"];
/** `NN%` right-aligned in five cells. */
const PCT_WIDTH = 5;

function statusColor(status: LimitStatus): string {
	return status === "exhausted" ? "error" : status === "warning" ? "warning" : status === "ok" ? "success" : "dim";
}

function statusIcon(theme: Theme, status: LimitStatus): string {
	const symbol =
		status === "exhausted" ? "error" : status === "warning" ? "warning" : status === "ok" ? "success" : "info";
	return theme.fg(statusColor(status), theme.symbols.symbol(`status.${symbol}`));
}

/** Shared geometry of one row of cards: labels, bars and resets line up across them. */
interface RowGeometry {
	readonly labelWidth: number;
	readonly resetWidth: number;
	readonly barWidth: number;
	/** Bars go under their labels. */
	readonly stacked: boolean;
	/** Label lines per window index (the tallest card's). */
	readonly labelHeights: readonly number[];
}

function cardLines(
	theme: Theme,
	card: ProviderCard,
	width: number,
	labels: readonly (readonly string[])[],
	geometry: RowGeometry,
): string[] {
	const content = Math.max(1, width - 2);
	const accounts = card.accounts > 1 ? theme.fg("dim", formatMessage(M.udAccountsFmt, card.accounts)) : "";
	const nameBudget = width - 2 - visibleWidth(accounts) - (accounts ? 1 : 0);
	const name = theme.style("strong", truncate(card.name, Math.max(4, nameBudget)));
	const pad = Math.max(0, width - 2 - visibleWidth(name) - visibleWidth(accounts));
	const lines = [`${statusIcon(theme, cardStatus(card))} ${name}${" ".repeat(pad)}${accounts}`];
	const indented = (color: string, text: string) => `  ${theme.fg(color, truncate(text, width - 2))}`;
	for (const account of card.daybreakAccounts ?? [])
		lines.push(indented("success", formatMessage(M.udDaybreakLowerFmt, account.replace(/[\r\n\t]+/g, " "))));
	const resets = card.resetCredits;
	if (resets) {
		const noun = resets.bankedCount === 1 ? M.udResetNounOne : M.udResetNounMany;
		let text = `✦ ${resets.bankedCount} ${noun}`;
		if (resets.redeemableCount !== resets.bankedCount)
			text += ` · ${formatMessage(M.udUsableShortFmt, resets.redeemableCount)}`;
		if (resets.soonestExpiryMs !== undefined)
			text +=
				resets.soonestExpiryMs > 0
					? ` · ${formatMessage(M.udExpiresShortFmt, formatDuration(resets.soonestExpiryMs))}`
					: ` · ${M.udExpired}`;
		lines.push(indented(resets.redeemableCount > 0 ? "success" : "warning", text));
		if (resets.redeemableCount === 0 && resets.unavailableReasons.length > 0) {
			const reason = resets.unavailableReasons.join(" • ").replace(/[\r\n\t]+/g, " ");
			lines.push(indented("dim", formatMessage(M.udUnavailableFmt, reason)));
		}
	}
	for (const account of card.unavailableAccounts) {
		for (const line of wrap(sanitizeDisplayLine(formatMessage(M.udUsageUnavailableFmt, account)), content))
			lines.push(`  ${theme.fg("dim", line)}`);
	}
	if (card.unlimited) {
		lines.push(`  ${theme.fg("dim", M.udNoLimits)}`);
		return lines;
	}
	for (let index = 0; index < Math.min(card.windows.length, CARD_MAX_WINDOWS); index++) {
		const row = card.windows[index]!;
		const labelLines = labels[index]!;
		let prefix = "";
		if (geometry.stacked) {
			for (let line = 0; line < geometry.labelHeights[index]!; line++) lines.push(`  ${labelLines[line] ?? ""}`);
		} else {
			const label = labelLines[0] ?? "";
			prefix = `${label}${" ".repeat(geometry.labelWidth - visibleWidth(label))} `;
		}
		let text: string;
		if (row.fraction === undefined) {
			text = theme.fg(pressureTone(row.status) ?? "dim", amountText(row.amount, row.status, false));
		} else {
			const filled = Math.round(Math.min(Math.max(row.fraction, 0), 1) * geometry.barWidth);
			const bar = `${theme.fg(statusColor(row.status), "█".repeat(filled))}${theme.fg("dim", "░".repeat(geometry.barWidth - filled))}`;
			const pct = theme.fg(
				statusColor(row.status),
				`${Math.max(0, Math.round((1 - row.fraction) * 100))}%`.padStart(PCT_WIDTH),
			);
			const reset = row.resetMs === undefined ? "" : formatDuration(row.resetMs);
			text = `${bar}${pct}${geometry.resetWidth > 0 ? ` ${theme.fg("dim", reset.padStart(geometry.resetWidth))}` : ""}`;
		}
		const hang = " ".repeat(visibleWidth(prefix));
		for (const line of hangingWrap(prefix, hang, text, content)) lines.push(`  ${line}`);
	}
	const hidden = card.windows.length - CARD_MAX_WINDOWS;
	if (hidden > 0) lines.push(`  ${theme.fg("dim", formatMessage(M.udMoreFmt, hidden))}`);
	return lines;
}

function cardsGrid(theme: Theme, model: UsageDashboardModel, inner: number): string[] {
	const lines: string[] = [];
	const sessionAiu = model.options.sessionAiu;
	if (sessionAiu) {
		lines.push(`${theme.fg("muted", M.udSessionCredits)}: ${theme.fg("text", formatAiuCredits(sessionAiu, 4))}`);
		if (sessionAiu.unknownCalls > 0)
			lines.push(
				theme.fg(
					"dim",
					formatMessage(
						sessionAiu.unknownCalls === 1 ? M.udSessionUnknownCallsOneFmt : M.udSessionUnknownCallsManyFmt,
						sessionAiu.unknownCalls.toLocaleString(),
					),
				),
			);
		lines.push("");
	}
	if (model.cards.length === 0) return [...lines, theme.fg("dim", M.udNoUsageData)];
	const active = model.cards.filter(card => !card.idle);
	const idle = model.cards.filter(card => card.idle);
	const columns = Math.max(1, Math.floor((inner + CARD_GUTTER) / (CARD_MIN_WIDTH + CARD_GUTTER)));
	const cardWidth = Math.floor((inner - (columns - 1) * CARD_GUTTER) / columns);
	const content = Math.max(1, cardWidth - 2);
	for (let start = 0; start < active.length; start += columns) {
		const cards = active.slice(start, start + columns);
		const windows = cards.map(card => card.windows.slice(0, CARD_MAX_WINDOWS));
		const labels = windows.map(rows =>
			rows.map(row => {
				const label = theme.fg("muted", sanitizeDisplayLine(row.label));
				return row.windowTag ? `${label} ${theme.fg("dim", sanitizeDisplayLine(row.windowTag))}` : label;
			}),
		);
		const labelWidth = Math.max(0, ...labels.flat().map(label => visibleWidth(label)));
		const resetWidth = Math.max(
			0,
			...windows.flat().map(row => (row.resetMs === undefined ? 0 : formatDuration(row.resetMs).length)),
		);
		const suffix = PCT_WIDTH + (resetWidth > 0 ? resetWidth + 1 : 0);
		const inlineBar = content - labelWidth - 1 - suffix;
		const stacked = inlineBar < CARD_MIN_BAR_WIDTH;
		const labelLines = labels.map(rows =>
			rows.map(label => {
				if (!stacked) return [label];
				const bounded = truncateMiddle(label, content * CARD_MAX_LABEL_LINES);
				const wrapped = wrap(bounded, content);
				if (wrapped.length <= CARD_MAX_LABEL_LINES) return wrapped;
				// Word wrap can spill onto a third line even when the label fits two: split by columns instead.
				const head = sliceCells(bounded, 0, content, true);
				const rest = sliceCells(bounded, head.width, visibleWidth(bounded) - head.width, true);
				return [head.text, truncateMiddle(rest.text, content)];
			}),
		);
		const geometry: RowGeometry = {
			labelWidth,
			resetWidth,
			barWidth: Math.max(1, stacked ? content - suffix : inlineBar),
			stacked,
			labelHeights: Array.from({ length: CARD_MAX_WINDOWS }, (_, index) =>
				Math.max(0, ...labelLines.map(rows => rows[index]?.length ?? 0)),
			),
		};
		const drawn = cards.map((card, index) => cardLines(theme, card, cardWidth, labelLines[index]!, geometry));
		const height = Math.max(...drawn.map(card => card.length));
		for (let line = 0; line < height; line++) {
			const segments = drawn.map(card => {
				const text = card[line] ?? "";
				return text + " ".repeat(Math.max(0, cardWidth - visibleWidth(text)));
			});
			lines.push(segments.join(" ".repeat(CARD_GUTTER)).trimEnd());
		}
		if (start + columns < active.length) lines.push("");
	}
	if (idle.length > 0) {
		if (active.length > 0) lines.push("");
		const names = idle.map(card => card.name).join(" · ");
		lines.push(
			truncate(`${statusIcon(theme, "ok")} ${theme.fg("dim", formatMessage(M.udUntouchedFmt, names))}`, inner),
		);
	}
	return lines;
}

/** Four steps from near the background to the accent (by the text's luma, so light themes ramp the other way). */
function heatRamp(theme: Theme): string[] {
	const darkBackground = (colorLuma(theme.hex("text")) ?? 1) > 0.5;
	const from = darkBackground ? { r: 20, g: 20, b: 24 } : { r: 244, g: 244, b: 246 };
	const to = hexToRgb(theme.hex("accent"));
	return [0.3, 0.5, 0.72, 1].map(t =>
		fgSgr(
			rgbToHex({
				r: Math.round(from.r + (to.r - from.r) * t),
				g: Math.round(from.g + (to.g - from.g) * t),
				b: Math.round(from.b + (to.b - from.b) * t),
			}),
			theme.depth,
		),
	);
}

function calendarLines(theme: Theme, model: UsageDashboardModel, inner: number): string[] {
	if (model.activityError) {
		const detail = activityErrorDetail(model.activityError);
		return [theme.fg("dim", detail ? formatMessage(M.udHistoryUnavailableFmt, detail) : M.udHistoryUnavailable)];
	}
	const points = model.activity;
	if (!points) return [theme.fg("dim", M.udHistoryLoading)];
	const labelWidth = 2;
	const weeks = Math.max(4, Math.min(53, Math.floor((inner - labelWidth) / 2)));
	const calendar = buildCalendar(points, weeks, model.now());
	const ramp = heatRamp(theme);
	const state = model.syncing
		? theme.fg("dim", M.udSyncingSuffix)
		: model.syncError
			? theme.fg("dim", ` · ${model.staleNote()}`)
			: "";
	const lines = [
		`${theme.style("strong", theme.fg("accent", M.udActivityTitle))} ${theme.fg("dim", formatMessage(M.udActivityRangeFmt, activityTotals(calendar), weeks))}${state}`,
		"",
	];
	let months = " ".repeat(labelWidth);
	for (let week = 0; week < weeks; week++) {
		const label = calendar.monthLabels[week];
		const at = labelWidth + week * 2;
		if (label && at >= visibleWidth(months)) months = months.padEnd(at) + label;
	}
	lines.push(theme.fg("dim", truncate(months, inner)));
	for (let day = 0; day < 7; day++) {
		let line = `${theme.fg("dim", DAY_LABELS[day]!)} `;
		for (let week = 0; week < weeks; week++) {
			const cell = calendar.cells[day]![week];
			if (cell === null) line += "  ";
			else if (cell === 0) line += `${theme.fg("dim", "·")} `;
			else line += `${ramp[cell - 1]}■\x1b[39m `;
		}
		lines.push(line.trimEnd());
	}
	return lines;
}

function subagentOutcomeLabel(outcome: "running" | "completed" | "failed" | "aborted"): string {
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

/** Main-vs-subagent usage above the provider cards; each subagent row is clickable. */
function sessionUsageBlock(
	theme: Theme,
	model: UsageDashboardModel,
	inner: number,
): { lines: string[]; hits: { line: number; act: string }[] } {
	const lines: string[] = [];
	const hits: { line: number; act: string }[] = [];
	const session = model.data.session;
	const subagents = model.data.subagents;
	if (!session && !subagents) return { lines, hits };
	lines.push(theme.style("strong", theme.fg("accent", M.udSessionTitle)));
	if (session) {
		const cost = formatCost(session.ownCost ?? session.cost);
		const tokens = session.ownTokens ?? session.totalTokens;
		const requests = session.ownRequests ?? session.requests;
		lines.push(
			`${theme.fg("muted", `${M.udMainAgent}:`)} ${theme.fg("text", cost)} ${theme.fg(
				"dim",
				`· ${formatMessage(M.udSubagentTokensFmt, formatNumber(tokens))} · ${requestsText(requests)}`,
			)}`,
		);
	}
	if (subagents) {
		if (subagents.count === 0) {
			lines.push(theme.fg("dim", M.udSubagentsNone));
		} else {
			const count = formatMessage(M.udSubagentsCountFmt, formatNumber(subagents.count));
			const running =
				subagents.running > 0
					? ` ${theme.fg("dim", `· ${subagents.running} ${M.transcriptOutcomeRunning.toLowerCase()}`)}`
					: "";
			lines.push(`${theme.fg("muted", `${M.udSubagentsTitle}:`)} ${theme.fg("text", count)}${running}`);
			const summary: string[] = [];
			if (subagents.cost > 0)
				summary.push(
					`${formatCost(subagents.cost)} · ${formatMessage(M.udSubagentsAvgCostFmt, formatCost(subagents.averageCost))}`,
				);
			if (subagents.tokens > 0)
				summary.push(formatMessage(M.udSubagentsAvgTokensFmt, formatNumber(Math.round(subagents.averageTokens))));
			if (summary.length > 0) lines.push(`  ${theme.fg("dim", summary.join(" · "))}`);
			if (subagents.successRate !== undefined) {
				const finished = subagents.completed + subagents.failed + subagents.aborted;
				lines.push(
					`  ${theme.fg(
						"text",
						formatMessage(
							M.udSuccessRateFmt,
							Math.round(subagents.successRate * 100),
							subagents.completed,
							finished,
						),
					)}`,
				);
			}
			for (const row of subagents.rows) {
				const line = lines.length;
				const color =
					row.outcome === "running"
						? "accent"
						: row.outcome === "completed"
							? "success"
							: row.outcome === "failed"
								? "error"
								: "warning";
				const details = [
					subagentOutcomeLabel(row.outcome),
					row.cost > 0 ? formatCost(row.cost) : undefined,
					row.tokens > 0 ? formatMessage(M.udSubagentTokensFmt, formatNumber(row.tokens)) : undefined,
					row.speed !== undefined
						? formatMessage(M.udTokensPerSecFmt, formatNumber(Math.max(1, Math.round(row.speed))))
						: undefined,
					row.requests > 0 ? requestsText(row.requests) : undefined,
				]
					.filter((part): part is string => Boolean(part))
					.join(" · ");
				lines.push(
					truncate(
						`  ${theme.fg(color, "●")} ${theme.fg("text", sanitizeDisplayLine(row.name))} ${theme.fg("dim", details)}`,
						inner,
					),
				);
				hits.push({ line, act: `open-subagent:${row.id}` });
			}
		}
	}
	lines.push("");
	return { lines, hits };
}

function overviewBody(
	theme: Theme,
	model: UsageDashboardModel,
	inner: number,
): { lines: string[]; hits: { line: number; act: string }[] } {
	const summary = sessionUsageBlock(theme, model, inner);
	const lines = [...summary.lines, ...cardsGrid(theme, model, inner), "", ...calendarLines(theme, model, inner)];
	return { lines, hits: summary.hits };
}

const DIVIDER = "\u0000";

defineRolePainter("col", "zeta.usage.dashboard", (node, cx): Block => {
	const model = termOf<{ model: UsageDashboardModel }>(node).model;
	if (!model || cx.width < 6) return EMPTY_BLOCK;
	const theme = cx.theme;
	const height = Math.max(14, model.options.terminalRows());
	const inner = Math.max(20, cx.width - 4);
	const detail = model.view === "detail";
	const overview = detail ? undefined : overviewBody(theme, model, inner);
	const body = detail ? model.detailLines(inner) : (overview?.lines ?? []);
	const bodyRows = Math.max(5, height - 5);
	model.viewportRows = bodyRows;
	const maxScroll = Math.max(0, body.length - bodyRows);
	if (model.scroll > maxScroll) model.scroll = maxScroll;
	const fetchedAt = model.fetchedAt();
	const refreshing = M.udRefreshing;
	const checked = model.refreshing
		? `${refreshing[0]!.toLowerCase()}${refreshing.slice(1)}`
		: fetchedAt
			? formatMessage(M.udCheckedAgoFmt, formatDuration(model.nowMs - fetchedAt))
			: "";
	const hints = layoutHintSegments(
		[
			...(maxScroll > 0 ? [{ text: `${selectNavGlyphs()} ${M.ctxHintScroll}` }] : []),
			...(model.options.refresh ? [{ text: `r ${M.udRefreshAction.toLowerCase()}`, act: "refresh" }] : []),
			detail
				? { text: `${keyGlyph("tab")} ${M.udOverviewTab.toLowerCase()}`, act: "overview" }
				: { text: `${bindingGlyph("tui.select.confirm", "enter")} ${M.udDetailsTab.toLowerCase()}`, act: "detail" },
			detail
				? { text: `${bindingGlyph("tui.select.cancel", "escape")} ${M.adBack.toLowerCase()}`, act: "back" }
				: { text: `${bindingGlyph("tui.select.cancel", "escape")} ${M.adCloseItem.toLowerCase()}`, act: "close" },
		],
		" · ",
	);
	const shown = body.slice(model.scroll, model.scroll + bodyRows);
	while (shown.length < bodyRows) shown.push("");
	const content = [checked && theme.fg("dim", checked), ...shown, DIVIDER, theme.fg("dim", hints.text)];
	const rows = boxRows(
		theme,
		detail ? M.udDetailsTitle : M.ccUsageTitle,
		content.map(line => truncate(line, cx.width - 4)),
		cx.width,
	);
	const box = theme.symbols.box;
	const at = rows.findIndex(row => row.includes(DIVIDER));
	rows[at] = theme.fg("border", `${box.teeRight}${box.horizontal.repeat(cx.width - 2)}${box.teeLeft}`);
	const bodyHits: Hit[] = [];
	if (overview) {
		for (const hit of overview.hits) {
			const visible = hit.line - model.scroll;
			if (visible < 0 || visible >= bodyRows) continue;
			// content[0] is the checked/status row; shown body starts at box row 2.
			bodyHits.push({ row: 2 + visible, col: 2, width: inner, height: 1, node, act: hit.act });
		}
	}
	return {
		rows,
		hits: [
			{ row: 0, col: 0, width: cx.width, height: rows.length, node },
			...hintHits(hints.ranges, { row: at + 1, col: 2, width: cx.width - 4, node }),
			...bodyHits,
		],
	};
});

defineRoleWidget("col", "zeta.usage.dashboard", {
	mouse(node, mouse) {
		const model = termOf<{ model: UsageDashboardModel }>(node).model;
		if (!model || mouse.action !== "press") return false;
		if (mouse.button === "wheel-up") model.scrollBy(-2);
		else if (mouse.button === "wheel-down") model.scrollBy(2);
		else return false;
		return true;
	},
});
