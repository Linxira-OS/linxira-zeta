/**
 * The session picker's terminal look (`term.look = "zeta.sessions"`; the
 * rename card `zeta.overlay.sessions` too): a frame holding the load status or
 * error, the search field, and the sessions that fit the terminal, each two
 * rows: a heading (bold behind a `❯` when selected) and a dim facts row
 * (mode/detail, model, age, size, current, status, fork, folder), with a
 * scrollbar once they overflow. All-projects mode prefixes each project with
 * its rule and label. A delete question or the rename form takes the list's
 * place. The key hints close the frame, pinned to the terminal's last rows in
 * the fullscreen picker. The list scrolls at its edge; a new search or scope
 * opens it centred on the selection.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, type Hit, type PaintContext } from "@linxiraos/pi-tui/term/paint";
import {
	boxBottom,
	boxRow,
	boxTop,
	definePickerLook,
	PICKER_WINDOW,
	type PickerTerm,
	pickerState,
	sheetHit,
} from "@linxiraos/pi-tui/term/painters/picker";
import { padTo, truncate, visibleWidth } from "@linxiraos/pi-tui/text/width";
import { M } from "../../../i18n";
import type { SessionMode, SessionModeDetail } from "../../../session/session-listing";
import { truncateResumePath } from "../../../modes/view-model/overlays/resume-tree";
import { replaceTabs } from "../../../utils/text-width";
import { paintHookPanel } from "./hook";
import type { TspPickerProps } from "@linxiraos/pi-wire";
import { hintHits, layoutHintSegments } from "../panels/common";
import { caretField } from "./common";

/** One session row. */
export type SessionsLookRow =
	| { readonly id: string; readonly more: string }
	| {
			readonly id: string;
			/** The session's title; empty when it has none (its first message then heads the row). */
			readonly title: string;
			readonly first: string;
			readonly age: string;
			readonly size: string;
			readonly current: boolean;
			readonly pinned: boolean;
			readonly status?: string;
			/** Live/dead/unknown writer state, separate from historical status. */
			readonly liveness?: "live" | "dead" | "unknown";
			/** Busy/waiting/idle activity for a live session. */
			readonly activity?: "running" | "waiting" | "idle";
			/** Animated glyph for the running status, when supplied. */
			readonly statusGlyph?: string;
			/** Primary Normal/Vibe/Team label; every resumable session carries one. */
			readonly mode: SessionMode;
			/** Secondary Plan/Goal annotation, never a substitute for the primary mode. */
			readonly modeDetail?: SessionModeDetail;
			/** Last model recorded in the session, when one was persisted. */
			readonly model?: string;
			/** Earlier files this conversation rotated through. */
			readonly continuationCount?: number;
			readonly fork: boolean;
			/** The session's folder; empty when the picker does not show folders. */
			readonly cwd: string;
			/** Heading before the first session of an all-projects group. */
			readonly group?: { readonly label: string; readonly count: number };
	  };

/** One top model in the project usage strip. */
export interface SessionsLookUsageModel {
	readonly provider: string;
	readonly model: string;
	/** Already formatted cache-hit percentage. */
	readonly cacheHitRate: string;
	/** Model's share of the project's total tokens (0..1) and its formatted label. */
	readonly share: number;
	readonly shareLabel: string;
}

/** Project-scope usage ledger shown above the key hints (never in all-projects scope). */
export type SessionsLookUsage =
	| {
			readonly status: "ready";
			readonly totalTokens: string;
			readonly cacheHitRate: string;
			readonly cost: string;
			readonly models: readonly SessionsLookUsageModel[];
	  }
	| { readonly status: "empty" | "indexing" | "unavailable"; readonly reason?: string };

/** The look's term facts. */
export type SessionsLookTerm = PickerTerm & {
	readonly look: "zeta.sessions";
	readonly title: string;
	readonly field: { readonly text: string; readonly cursor: number };
	readonly sessions: readonly SessionsLookRow[];
	readonly grouped?: boolean;
	readonly message?: { readonly kind: "loading" | "error"; readonly text: string };
	/** The session a delete waits on, and the highlighted answer. */
	readonly confirm?: { readonly name: string; readonly answer: "yes" | "no"; readonly title?: string };
	/** The rename field while a session is renamed. */
	readonly rename?: { readonly text: string; readonly cursor: number };
	/** What an empty list says. */
	readonly empty: string;
	/** Project-scope usage ledger painted above the key hints. */
	readonly usage?: SessionsLookUsage;
	/** The key hints under the list. */
	readonly hints: string;
	/** Clickable segments inside `hints`; absent keeps the strip informational. */
	readonly hintSegments?: readonly { readonly text: string; readonly act?: string }[];
	/** Rows the session list may take. */
	readonly budget: number;
	/** Terminal rows the frame stretches to, its hints pinned at the bottom. */
	readonly fill?: number;
};

type SessionStatusLook = readonly [tone: string, symbol: string, label: string];
function statusLook(status: string | undefined): SessionStatusLook | undefined {
	switch (status) {
		case "complete":
			return ["success", "status.success", M.ssStatusDone];
		case "interrupted":
			return ["warning", "status.warning", M.ssStatusInterrupted];
		case "aborted":
			return ["muted", "status.aborted", M.ssStatusAborted];
		case "error":
			return ["error", "status.error", M.ssStatusError];
		case "pending":
			return ["accent", "status.pending", M.ssStatusPending];
		case "running":
			return ["success", "status.success", M.ssStatusRunning];
		default:
			return undefined;
	}
}

/** The primary mode badge's localized text; rows not yet scanned read as normal, never blank. */
export function sessionModeLabel(mode: SessionMode | undefined): string {
	switch (mode) {
		case "vibe":
			return M.ssModeVibe;
		case "team":
			return M.ssModeTeam;
		default:
			return M.ssModeNormal;
	}
}

/** The secondary Plan/Goal annotation, when the journal snapshot recorded one. */
export function sessionModeDetailLabel(detail: SessionModeDetail | undefined): string | undefined {
	switch (detail) {
		case "plan":
			return M.ssModePlan;
		case "goal":
			return M.ssModeGoal;
		default:
			return undefined;
	}
}

/** Tone of {@link sessionModeLabel}: Normal stays quiet, Vibe accents, Team reads as an active roster. */
export function sessionModeTone(mode: SessionMode | undefined): "muted" | "accent" | "success" {
	switch (mode) {
		case "vibe":
			return "accent";
		case "team":
			return "success";
		default:
			return "muted";
	}
}

/**
 * The sessions shown: as many whole ones around `selected` as fit `budget` rows. A list that just
 * opened (`from` undefined) centres the selection; afterwards it moves from `from` only as far as
 * the selection needs.
 */
function sessionWindow(
	heights: readonly number[],
	selected: number,
	budget: number,
	from: number | undefined,
): { start: number; end: number; offset: number; total: number } {
	let total = 0;
	for (const height of heights) total += height;
	if (heights.length === 0) return { start: 0, end: 0, offset: 0, total };
	const at = Math.max(0, Math.min(selected, heights.length - 1));
	const own = heights[at]!;
	let start: number;
	let used: number;
	if (from !== undefined) {
		start = Math.max(0, Math.min(from, at));
		used = 0;
		for (let i = start; i <= at; i++) used += heights[i]!;
		while (used > budget && start < at) used -= heights[start++]!;
	} else {
		const above = Math.floor(Math.max(0, budget - Math.min(own, budget)) / 2);
		start = at;
		let before = 0;
		while (start > 0 && before + heights[start - 1]! <= above) before += heights[--start]!;
		used = before + own;
	}
	let end = at + 1;
	while (end < heights.length && used + heights[end]! <= budget) used += heights[end++]!;
	while (start > 0 && used + heights[start - 1]! <= budget) used += heights[--start]!;
	let offset = 0;
	for (let i = 0; i < start; i++) offset += heights[i]!;
	return { start, end, offset, total };
}

/** The scrollbar column of `height` rows showing `total` rows from `offset`: the thumb in accent, the track muted. */
function scrollColumn(theme: PaintContext["theme"], height: number, total: number, offset: number): string[] {
	const size = Math.max(1, Math.min(Math.floor((height * height) / total), height));
	const travel = height - size;
	const most = Math.max(0, total - height);
	const top = most === 0 ? 0 : Math.round((Math.max(0, Math.min(offset, most)) / most) * travel);
	const thumb = theme.style("accent", "█");
	const track = theme.style("muted", theme.symbols.box.vertical);
	return Array.from({ length: height }, (_, row) => (row >= top && row < top + size ? thumb : track));
}

/** The session rows of the list at `width`, and which session each row belongs to. */
function listRows(
	node: UiNode,
	term: SessionsLookTerm,
	selectedId: string | null | undefined,
	cx: PaintContext,
	width: number,
) {
	const theme = cx.theme;
	const rows: string[] = [];
	const targets: ({ item: string } | { act: string } | undefined)[] = [];
	const sessions = term.sessions;
	const selectedIndex = sessions.findIndex(row => row.id === selectedId);
	const key = `${term.title}\0${term.field.text}`;
	const state = pickerState<{ start: number; key: string } | null>(node, PICKER_WINDOW, () => null);
	const last = state.peek();
	const grouped = term.grouped === true;
	const heights = sessions.map(row => ("more" in row ? 1 : grouped && row.group ? 4 : 2));
	const window = sessionWindow(
		heights,
		selectedIndex,
		term.budget,
		last !== null && last.key === key ? last.start : undefined,
	);
	if (last === null || last.start !== window.start || last.key !== key) state.set({ start: window.start, key });
	// The scrollbar's column comes off the rows once the list overflows its budget.
	const rowWidth = Math.max(0, width - (window.total > term.budget ? 1 : 0));
	const dim = (text: string): string => theme.style("dim", text);
	const dot = dim(theme.symbols.symbol("sep.dot"));
	for (let i = window.start; i < window.end; i++) {
		const row = sessions[i]!;
		const selected = i === selectedIndex;
		const lead = selected ? theme.style("accent", `${theme.symbols.symbol("nav.cursor")} `) : "  ";
		if ("more" in row) {
			targets[rows.length] = { act: row.id };
			rows.push(`${lead}${theme.style("accent", truncate(row.more, Math.max(0, rowWidth - 2)))}`);
			continue;
		}
		if (grouped && row.group) {
			const count = `[${row.group.count}]`;
			const label = truncateResumePath(replaceTabs(row.group.label), Math.max(0, rowWidth - count.length - 1));
			rows.push(theme.style("dim", theme.symbols.box.horizontal.repeat(rowWidth)));
			rows.push(truncate(`${theme.style("strong", label)} ${dim(count)}`, rowWidth));
		}
		const from = rows.length;
		const pin = row.pinned ? `${theme.style("accent", theme.symbols.symbol("icon.pin"))} ` : "";
		const liveness = row.liveness ?? (row.status === "running" ? "live" : undefined);
		const activity = row.activity ?? (row.status === "running" ? "running" : undefined);
		const liveMark =
			liveness === "live"
				? theme.style("strong", "●")
				: liveness === "dead"
					? theme.style("dim", "○")
					: liveness === "unknown"
						? theme.style("dim", "·")
						: "";
		const mark = liveMark ? `${liveMark} ` : "";
		const room = Math.max(0, rowWidth - 2 - visibleWidth(pin) - visibleWidth(mark));
		const heading = `${mark}${truncate(row.title || row.first, room)}`;
		targets[from] = { item: row.id };
		rows.push(`${lead}${pin}${selected ? theme.style("strong", heading) : heading}`);
		let facts = `  ${theme.style(sessionModeTone(row.mode), sessionModeLabel(row.mode))}`;
		const detail = row.modeDetail ? sessionModeDetailLabel(row.modeDetail) : undefined;
		if (detail) facts += ` ${dot} ${dim(detail)}`;
		if (row.model) facts += ` ${dot} ${dim(row.model)}`;
		if (row.age) facts += ` ${dot} ${dim(row.age)}`;
		if (row.size) facts += ` ${dot} ${dim(row.size)}`;
		if (row.continuationCount && row.continuationCount > 0) {
			const segments =
				row.continuationCount === 1
					? M.ssRotationsOne
					: M.ssRotationsFmt.replace("%d", String(row.continuationCount));
			facts += ` ${dot} ${dim(segments)}`;
		}
		if (row.current) facts += ` ${dot} ${theme.style("accent", M.resumeCurrentLabel)}`;
		const status = row.status ? statusLook(row.status) : undefined;
		if (status) {
			const [tone, symbol, label] = status;
			const glyph = row.statusGlyph ?? theme.symbols.symbol(symbol);
			facts += ` ${dot} ${theme.style(tone, `${glyph} ${label}`)}`;
		} else if (activity === "waiting") {
			facts += ` ${dot} ${theme.style("accent", `… ${M.ssStatusPending}`)}`;
		}
		if (row.fork) facts += ` ${dot} ${dim(`${theme.symbols.icon("branch")} ${M.ssForkLabel}`)}`;
		if (row.cwd) facts += ` ${dot} ${dim(row.cwd)}`;
		targets[rows.length] = { item: row.id };
		rows.push(truncate(facts, rowWidth));
	}
	const total = window.total;
	if (total <= rows.length) return { rows, targets };
	const bar = scrollColumn(theme, rows.length, total, window.offset);
	return { rows: rows.map((row, index) => `${padTo(truncate(row, width - 1, ""), width - 1)}${bar[index]}`), targets };
}

/** The delete question in place of the list: the session's name and a Yes/No choice. */
function confirmRows(cx: PaintContext, width: number, confirm: NonNullable<SessionsLookTerm["confirm"]>): string[] {
	return paintHookPanel(cx.theme, width, {
		look: "zeta.hook",
		title: confirm.title ?? M.ssDeleteSessionTitle,
		details: [confirm.name],
		outline: false,
		options: [
			{ label: M.ssConfirmYes, disabled: false },
			{ label: M.ssConfirmNo, disabled: false },
		],
		cursor: confirm.answer === "yes" ? 0 : 1,
		total: 2,
		maxVisible: 2,
		searchable: false,
		query: { text: "", cursor: 0 },
	});
}

/** The rename form in place of the list. */
function renameRows(cx: PaintContext, width: number, line: NonNullable<SessionsLookTerm["rename"]>): string[] {
	const theme = cx.theme;
	const body = [
		theme.style("strong accent", M.ssRename),
		"",
		caretField(theme, "> ", line.text, line.cursor, width - 4),
		"",
	];
	return [boxTop(theme, width, M.ssRename), ...body.map(row => boxRow(theme, width, row)), boxBottom(theme, width)];
}

/** The project usage strip above the key hints: three ledger totals, then up to three top models. */
function usageRows(theme: PaintContext["theme"], width: number, usage: SessionsLookUsage): string[] {
	if (usage.status !== "ready") {
		const text =
			usage.status === "indexing"
				? M.ssUsageIndexing
				: usage.status === "unavailable"
					? M.ssUsageUnavailable
					: M.ssUsageEmpty;
		return [truncate(theme.style("muted", text), width)];
	}
	const dot = theme.style("dim", theme.symbols.symbol("sep.dot"));
	const metrics = [
		`${theme.style("muted", M.ssUsageTokens)} ${theme.style("strong", usage.totalTokens)}`,
		`${theme.style("muted", M.ssUsageCacheHit)} ${theme.style("strong", usage.cacheHitRate)}`,
		`${theme.style("muted", M.ssUsageCost)} ${theme.style("strong", usage.cost)}`,
	].join(` ${dot} `);
	const rows = [truncate(metrics, width)];
	const filledGlyph = theme.symbols.symbol("progress.filled") || "━";
	const emptyGlyph = theme.symbols.symbol("progress.empty") || "─";
	const barWidth = Math.max(6, Math.min(14, width - 36));
	for (const [index, model] of usage.models.entries()) {
		const share = Math.max(0, Math.min(1, Number.isFinite(model.share) ? model.share : 0));
		const filled = Math.round(share * barWidth);
		const bar = `${theme.style("accent", filledGlyph.repeat(filled))}${theme.style("dim", emptyGlyph.repeat(barWidth - filled))}`;
		const label = index === 0 ? `${M.ssUsageTopModels} ` : "  ";
		const text = `${theme.style("muted", label)}${theme.style("strong", model.model || model.provider)} ${theme.style("accent", model.shareLabel)} ${bar} ${theme.style("muted", model.cacheHitRate)}`;
		rows.push(truncate(text, width));
	}
	return rows;
}

/** The framed sheet: load status or error, then the search field and the list (or the open question), then usage and key hints. */
function paintFrame(
	node: UiNode,
	cx: PaintContext,
	term: SessionsLookTerm,
	selected: string | null | undefined,
): Block {
	const width = cx.width;
	const theme = cx.theme;
	const inner = Math.max(1, width - 4);
	const body: string[] = [""];
	const hits: Hit[] = [];
	if (term.message) {
		if (term.message.kind === "error") body.push(theme.style("error", replaceTabs(term.message.text)), "");
		else body.push(theme.style("muted", term.message.text));
	}
	if (term.confirm) body.push(...confirmRows(cx, inner, term.confirm));
	else if (term.rename) body.push(...renameRows(cx, inner, term.rename));
	else {
		body.push(caretField(theme, "> ", term.field.text, term.field.cursor, inner), "");
		if (term.sessions.length === 0) body.push(truncate(theme.style("muted", term.empty), inner));
		else {
			const list = listRows(node, term, selected, cx, inner);
			list.rows.forEach((row, index) => {
				const target = list.targets[index];
				if (target) hits.push({ row: body.length + 1, col: 2, width: inner, height: 1, node, ...target });
				body.push(row);
			});
		}
	}
	const usage = term.usage ? usageRows(theme, inner, term.usage) : [];
	const footer = ["", ...usage, theme.style("muted", term.hints), ""];
	if (term.fill !== undefined) {
		// The hints stay on the terminal's last rows: the body is cut or padded to what is left above them.
		const room = Math.max(0, term.fill - footer.length - 2);
		if (body.length > room) body.length = room;
		else while (body.length < room) body.push("");
	}
	const rows = [
		boxTop(theme, width, term.title),
		...[...body, ...footer].map(row => boxRow(theme, width, truncate(row, inner))),
		boxBottom(theme, width),
	];
	const hintRow = 1 + body.length + 1 + usage.length;
	const hintLayout = term.hintSegments ? layoutHintSegments(term.hintSegments, " · ") : undefined;
	const hintRegions =
		hintLayout && term.hintSegments
			? hintHits(hintLayout.ranges, { row: hintRow, col: 3, width: Math.max(0, inner - 1), node })
			: [];
	return {
		rows,
		hits: [sheetHit(node, width, rows.length), ...hits.filter(hit => hit.row < body.length + 1), ...hintRegions],
	};
}

function paintSessions(node: UiNode, cx: PaintContext): Block {
	const props = node.props() as TspPickerProps & { term?: SessionsLookTerm };
	if (!props.term || cx.width < 6) return { rows: [] };
	return paintFrame(node, cx, props.term, props.selected);
}

definePickerLook("zeta.sessions", paintSessions);

/** The sheet while a session is renamed (the picker gives way to the session card holding the form). */
function paintRename(node: UiNode, cx: PaintContext): Block {
	const term = (node.props() as { term?: SessionsLookTerm }).term;
	if (!term || cx.width < 6) return { rows: [] };
	return paintFrame(node, cx, term, undefined);
}

defineRolePainter("card", "zeta.overlay.sessions", paintRename);
