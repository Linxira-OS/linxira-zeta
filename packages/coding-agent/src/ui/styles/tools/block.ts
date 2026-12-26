/**
 * The transcript's tool block (`tool` nodes with role `zeta.tool.*`): what
 * every tool shares around its look.
 *
 * - Hidden activity paints nothing (handled by the paint cache).
 * - An extension presenter's compact line (`term.compact`): the status glyph
 *   and the label, then the presenter's rows; a bare one says what runs.
 * - A concise row (`display.toolActivity: concise`): the Agent Hub's
 *   recent-activity row (clock, status, tool, intent) and the elapsed time.
 * - A viewport allocation (the transcript paints the block at a fixed
 *   height): 3 or more rows keep the look's head (through its title row)
 *   above its newest rows, 2 rows open a frame edge with the title, 1 row is
 *   the status line, 0 rows nothing.
 * - Otherwise the tool's look, set off by a blank row above and below when
 *   the look is framed.
 * - Under the look, the result's images where the terminal draws images
 *   (while images are on), each after a blank row; the look leaves their
 *   placeholders out.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { anchoredRise, RESERVED_ROW } from "@linxiraos/pi-tui/driver/images/anchor";
import { type Block, defineRolePainter, EMPTY_BLOCK, type Hit, type PaintContext } from "@linxiraos/pi-tui/term/paint";
import { styledText } from "@linxiraos/pi-tui/term/painters/layout";
import { defineRoleWidget } from "@linxiraos/pi-tui/term/widgets";
import { padTo, truncate, visibleWidth } from "@linxiraos/pi-tui/text/width";
import { formatDuration } from "@linxiraos/pi-utils";
import { spinnerIndex } from "@linxiraos/pi-tui/term/painters/spinner";
import { imageLabel, paintImage } from "@linxiraos/pi-tui/term/painters/image";
import { terminalPaddingX } from "../terminal-padding";
import { tint, tintRow } from "./default";
import { moreLinesHint } from "./frame";
import { imageLink, resultPictures } from "./file-common";
import { bodySpans, paintPresenterRows } from "../figures/presented";
import { type HubRecentLine, recentActivityRow } from "../pickers/agent-hub";
import { isExpanded, lookFor, type ToolProps, toolProps } from "./look";

/** The action a click on a concise row or a card header runs: fold or unfold the card. */
export const TOOL_TOGGLE_ACTION = "tool.toggle";

/** `cx` with some fields replaced (its getters keep reading the paint environment). */
function withContext(
	cx: PaintContext,
	fields: {
		readonly width?: number;
		readonly height?: number;
		readonly reduceMotion?: boolean;
		readonly spinnerInterval?: number;
	},
): PaintContext {
	const descriptors: PropertyDescriptorMap = {};
	for (const key in fields)
		descriptors[key] = {
			value: fields[key as keyof typeof fields],
			enumerable: true,
		};
	return Object.create(cx, descriptors) as PaintContext;
}

/** The look of `node` without the transcript's margins (a `tools/<name>` view). */
export function paintToolLook(node: UiNode, cx: PaintContext): Block {
	return linkImagePlaceholders(node, cx, withPictures(node, cx, lookFor(node).paint(node, cx)));
}

/** `block` with the result images it draws as pictures under it (placeholder text where one cannot be drawn). */
function withPictures(node: UiNode, cx: PaintContext, block: Block): Block {
	const pictures = resultPictures(node, cx);
	if (pictures.length === 0) return block;
	const links = toolProps(node).term?.imageLinks;
	const rows = [...block.rows];
	pictures.forEach((picture, i) => {
		const text = links?.[i]?.text;
		const label = text ? cx.theme.fg("toolOutput", text) : imageLabel(picture, cx);
		rows.push("", ...paintImage(picture, cx, label).rows);
	});
	return { ...block, rows };
}

/** The compact summary text: bold label, muted ` · detail`, dim live seconds while running. */
function compactText(props: ToolProps, cx: PaintContext): string {
	const theme = cx.theme;
	const term = props.term;
	const label = term?.activity?.label ?? styledText(theme, props.title);
	const detail = term?.activity?.detail ? oneLine(term.activity.detail) : "";
	let text = theme.style("toolTitle strong", oneLine(label));
	if (detail) text += theme.fg("muted", ` · ${detail}`);
	if (term?.running && term.startedAt !== undefined)
		text += theme.fg("dim", ` ${Math.max(0, Math.floor((cx.now() - term.startedAt) / 1000))}s`);
	return truncate(text, Math.max(1, cx.width - 4));
}

/** The compact row's lead glyph: the muted spinner while running, else a dim bullet. */
function compactGlyph(node: UiNode, props: ToolProps, cx: PaintContext, allocated = false): string {
	const theme = cx.theme;
	// A viewport allocation's row spins while the call runs. A presenter's compact row: a view that
	// says whether it spins decides, else running animated looks spin.
	const spins = allocated
		? props.term?.running === true
		: (props.term?.spinning ?? (props.term?.running === true && lookFor(node).animated === true));
	if (!spins || cx.spinnerInterval === 0) return theme.fg("dim", theme.symbols.symbol("format.bullet") || "•");
	const frames = theme.symbols.spinnerFrames;
	return theme.fg("muted", frames[spinnerIndex(cx, frames.length)] ?? (theme.symbols.symbol("format.bullet") || "•"));
}

function oneLine(text: string): string {
	return text.replace(/[\r\n\t]+/g, " ").replace(/\x1b\[[0-9;]*m/g, "");
}

/** The block at a fixed number of rows (the transcript's viewport allocation). */
function paintAllocated(node: UiNode, cx: PaintContext, rows: number): Block {
	if (rows <= 0) return EMPTY_BLOCK;
	// The look's own rows when they fit (margins dropped), else its head over its newest rows, else the compact rows.
	const own = paintLook(node, withContext(cx, { height: undefined }));
	if (own.rows.length > 0 && own.rows.length <= rows) return own;
	const cut = rows >= 3 ? headWindow(own, rows, cx, !isExpanded(toolProps(node))) : undefined;
	if (cut) return cut;
	const props = toolProps(node);
	const theme = cx.theme;
	const text = compactText(props, cx);
	if (rows === 1)
		return {
			rows: [truncate(`${compactGlyph(node, props, cx, true)} ${text}`, cx.width)],
		};
	const box = theme.symbols.box;
	return {
		rows: [
			truncate(`${theme.fg("dim", `${box.topLeft}${box.horizontal}`)} ${text}`, cx.width),
			theme.fg("dim", box.bottomLeft),
		],
	};
}

/**
 * A concise row: the recent-activity row, then how long the call has run (whole seconds, ticking)
 * or ran, when the transcript saw it run. A click anywhere on the row unfolds the card.
 */
function paintConcise(node: UiNode, props: ToolProps, line: HubRecentLine, cx: PaintContext): Block {
	const term = props.term;
	const elapsed =
		term?.running && term.startedAt !== undefined
			? `${Math.max(0, Math.floor((cx.now() - term.startedAt) / 1000))}s`
			: props.took !== undefined
				? formatDuration(props.took)
				: undefined;
	const tail = elapsed ? cx.theme.fg("dim", ` ${elapsed}`) : "";
	if (cx.height === 0) return { rows: [] };
	const row = recentActivityRow(cx.theme, line, Math.max(1, cx.width - visibleWidth(tail)));
	const text = truncate(`${row}${tail}`, cx.width);
	return {
		// A folded row bands under the pointer: the only surface that says it opens.
		rows: [cx.hovered(node) ? cx.theme.bgFill("selectedBg", padTo(text, cx.width)) : text],
		hits: [{ row: 0, col: 0, width: cx.width, height: 1, node, act: TOOL_TOGGLE_ACTION }],
	};
}

/**
 * `block` cut to `rows` rows, growing downward: its heading (`block.heading`,
 * else through its first non-blank row) and then the first rows that fit,
 * under a dim `… N more lines` marker for the rest. An image is kept whole or
 * dropped: its draw rides on its last row and moves up over the reserved rows
 * above it (`anchoredRise`), so a cut image would paint over the rows above
 * it. Rows after a dropped image fill the room it leaves; reserved rows that
 * draw nothing (a pending or demoted image) spend no room. Hits are clipped to
 * the rows kept; a cursor in a dropped row goes. Undefined when the heading
 * leaves no room for a body row and the marker, or no row fits.
 */
function headWindow(block: Block, rows: number, cx: PaintContext, foldable: boolean): Block | undefined {
	const total = block.rows.length;
	const head = block.heading ?? block.rows.findIndex(row => Bun.stripANSI(row).trim().length > 0) + 1;
	if (head <= 0 || head >= rows - 1) return undefined;
	// The marker takes the viewport's last row; the body keeps the rows between.
	const capacity = rows - head - 1;
	// Whole anchored images in the body, keyed by their first row.
	const spans = new Map<number, number>();
	for (let index = head; index < total; index++) {
		const rise = anchoredRise(block.rows[index]!);
		if (rise === 0) continue;
		const start = index - rise;
		if (start >= head) spans.set(start, index);
	}
	const kept: number[] = [];
	for (let source = 0; source < head; source++) kept.push(source);
	let count = 0;
	for (let source = head; source < total && count < capacity; source++) {
		const spanEnd = spans.get(source);
		if (spanEnd !== undefined) {
			const size = spanEnd - source + 1;
			if (count + size <= capacity) {
				for (let inner = source; inner <= spanEnd; inner++) kept.push(inner);
				count += size;
			}
			source = spanEnd;
			continue;
		}
		// A reserved row with no draw (pending/demoted image) draws nothing.
		if (block.rows[source]!.includes(RESERVED_ROW)) continue;
		kept.push(source);
		count++;
	}
	if (count === 0) return undefined;
	const hidden = total - kept.length;
	const to = new Int32Array(total).fill(-1);
	kept.forEach((source, at) => {
		to[source] = at;
	});
	const hits = block.hits?.flatMap(hit => {
		const keptHits: Hit[] = [];
		for (let source = hit.row; source < hit.row + hit.height; source++) {
			const row = to[source] ?? -1;
			if (row < 0) continue;
			const last = keptHits.at(-1);
			if (last && last.row + last.height === row)
				keptHits[keptHits.length - 1] = { ...last, height: last.height + 1 };
			else keptHits.push({ ...hit, row, height: 1 });
		}
		return keptHits;
	});
	const cursorRow = block.cursor ? (to[block.cursor.row] ?? -1) : -1;
	const marker = foldable
		? moreLinesHint(cx.theme, hidden)
		: cx.theme.fg("dim", `… ${hidden} more ${hidden === 1 ? "line" : "lines"}`);
	return {
		rows: [...kept.map(source => block.rows[source]!), truncate(marker, cx.width)],
		...(hits && hits.length > 0 ? { hits } : {}),
		...(block.cursor && cursorRow >= 0 ? { cursor: { row: cursorRow, col: block.cursor.col } } : {}),
	};
}

/** An extension presenter's compact presentation: glyph and label (or the summary), then its rows. */
function paintCompact(node: UiNode, cx: PaintContext): Block {
	const props = toolProps(node);
	const line = props.term?.activityLine;
	if (props.term?.compact === "concise" && line) return paintConcise(node, props, line, cx);
	const glyph = compactGlyph(node, props, cx);
	const withLabel = props.term?.compact === "label";
	const shown = withLabel ? styledText(cx.theme, props.target) : compactText(props, cx);
	const rows = [truncate(`${glyph} ${shown}`, cx.width)];
	if (withLabel) rows.push(...paintPresenterRows(bodySpans(node), cx));
	const limit = cx.height;
	return {
		rows: limit === undefined ? rows : rows.slice(0, Math.max(0, limit)),
	};
}

function paintToolBlock(node: UiNode, cx: PaintContext): Block {
	const props = toolProps(node);
	if (props.term?.compact) return paintCompact(node, cx);
	if (cx.height !== undefined) return paintAllocated(node, cx, cx.height);
	const block = paintLook(node, cx);
	// A view may override its look's margins (`term.margin`).
	if (!(props.term?.margin ?? lookFor(node).margin) || block.rows.length === 0) return block;
	return {
		...block,
		rows: ["", ...block.rows, ""],
		...(block.hits ? { hits: block.hits.map(hit => ({ ...hit, row: hit.row + 1 })) } : {}),
		...(block.cursor ? { cursor: { row: block.cursor.row + 1, col: block.cursor.col } } : {}),
	};
}

/**
 * `block` with the result's image placeholders linked to their images (on a
 * terminal that draws links): each placeholder, in order, at its first
 * occurrence at or below the previous one.
 */
function linkImagePlaceholders(node: UiNode, cx: PaintContext, block: Block): Block {
	const links = toolProps(node).term?.imageLinks;
	if (!cx.hyperlinks || !links || links.length === 0) return block;
	const rows = [...block.rows];
	let row = 0;
	for (const link of links) {
		for (let index = row; index < rows.length; index++) {
			const at = rows[index]!.indexOf(link.text);
			if (at < 0) continue;
			const text = rows[index]!;
			rows[index] =
				text.slice(0, at) + imageLink(cx, link.text, link.blob, link.source) + text.slice(at + link.text.length);
			row = index + 1;
			break;
		}
	}
	return { ...block, rows };
}

/** The rows `[row, row + height)` filled with the hover band (survives the rows' own resets). */
function bandRows(cx: PaintContext, block: Block, row: number, height: number): Block {
	const rows = [...block.rows];
	for (let index = row; index < row + height && index < rows.length; index++)
		rows[index] = cx.theme.bgFill("selectedBg", padTo(rows[index] ?? "", cx.width));
	return { ...block, rows };
}

/** The look's rows (a boxed look in its tinted box), without margins; image placeholders linked. */
function paintLook(node: UiNode, cx: PaintContext): Block {
	const props = toolProps(node);
	let block = linkImagePlaceholders(node, cx, withPictures(node, cx, paintLookRows(node, cx)));
	if (props.collapsible !== true) return block;
	const header = headerRows(block);
	if (!header) return block;
	// A folded card's header bands under the pointer (an expanded body is not a fold affordance).
	if (!isExpanded(props) && cx.hovered(node)) block = bandRows(cx, block, header.row, header.height);
	return {
		...block,
		hits: [
			{ row: header.row, col: 0, width: cx.width, height: header.height, node, act: TOOL_TOGGLE_ACTION },
			...(block.hits ?? []),
		],
	};
}

/**
 * The card's header rows: its heading (`block.heading`, else through its first non-blank row),
 * without any leading blank rows. Only these rows are clickable, never the body.
 */
function headerRows(block: Block): { row: number; height: number } | undefined {
	const heading = block.heading ?? block.rows.findIndex(row => Bun.stripANSI(row).trim().length > 0) + 1;
	const end = Math.min(heading, block.rows.length);
	let row = 0;
	while (row < end && Bun.stripANSI(block.rows[row] ?? "").trim().length === 0) row++;
	return end > row ? { row, height: end - row } : undefined;
}

function paintLookRows(node: UiNode, cx: PaintContext): Block {
	const look = lookFor(node);
	// A look that does not animate draws its still frame in the transcript (its spinner never ticks there).
	const still = look.animated || look.clocked ? cx : withContext(cx, { reduceMotion: true, spinnerInterval: 0 });
	if (look.boxed) {
		const inner = look.paint(node, withContext(still, { width: Math.max(1, cx.width - 2) }));
		if (inner.rows.length === 0) return EMPTY_BLOCK;
		const key = tint(toolProps(node));
		const rows = ["", ...inner.rows.map(row => ` ${row}`), ""].map(row => tintRow(cx.theme, key, row, cx.width));
		return { rows, ...(inner.heading === undefined ? {} : { heading: inner.heading + 1 }) };
	}
	const paddingX = look.inset ? terminalPaddingX() : 0;
	if (paddingX > 0) {
		const pad = " ".repeat(paddingX);
		const inner = look.paint(node, withContext(still, { width: Math.max(1, cx.width - paddingX) }));
		return {
			...inner,
			rows: inner.rows.map(row => (row === "" ? row : pad + row)),
			...(inner.hits ? { hits: inner.hits.map(hit => ({ ...hit, col: hit.col + paddingX })) } : {}),
			...(inner.cursor ? { cursor: { row: inner.cursor.row, col: inner.cursor.col + paddingX } } : {}),
		};
	}
	return look.paint(node, still);
}

defineRolePainter("tool", "zeta.tool", paintToolBlock, { prefix: true });

/**
 * A click on a concise row or a detailed card's header unfolds or folds the card: the tool node's
 * `onToggle` applies the fold, exactly as a native terminal's fold does (so Ctrl+O still resets it
 * on its next change and native TSP folds are untouched). Body rows carry no hit, so text
 * selection inside the card is not intercepted.
 */
defineRoleWidget(
	"tool",
	"zeta.tool",
	{
		mouse(node, mouse, _at, cx, hit) {
			if (hit.act !== TOOL_TOGGLE_ACTION || mouse.action !== "press" || mouse.button !== "left") return false;
			cx.emit({ type: "toggle", key: cx.keypath, collapsed: isExpanded(toolProps(node)) });
			return true;
		},
	},
	{ prefix: true },
);
