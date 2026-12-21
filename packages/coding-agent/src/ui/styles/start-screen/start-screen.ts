/**
 * Terminal look of the OpenCode-style start screen (`col` role
 * `zeta.start.screen`): a centered gradient lockup, a centered composer card
 * (the live composer node, padded to a comfortable width with its model/mode
 * row), shortcut hints, an optional status line, and a bottom row with the
 * clickable working directory on the left and version/update button on the
 * right.
 */
import { tuiText, type UiNode } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, EMPTY_BLOCK, type Hit, type PaintContext } from "@linxiraos/pi-tui/term/paint";
import { padTo, spaces, truncate, visibleWidth, wrap } from "@linxiraos/pi-tui/text/width";
import {
	START_PATH_ACTION,
	START_VERSION_ACTION,
	type StartScreenHint,
	type StartScreenLook,
	type StartScreenStatus,
} from "../../../modes/view-model/start-screen";
import { keyLabel } from "../../keys/hints";
import { updatePercent, updateTone } from "../../welcome/welcome";
import { INTRO_MS, introLogo, LOGO_WIDTH, WORDMARK, WORDMARK_WIDTH } from "../../welcome/logo";

const LOCKUP_GAP = 4;

/** `lines` centered as one block whose widest line centers in `width`. */
function centeredLines(lines: readonly string[], width: number): string[] {
	const fitted = lines.map(line => truncate(line, width, ""));
	const widest = fitted.reduce((max, line) => Math.max(max, visibleWidth(line)), 0);
	const indent = spaces(Math.max(0, Math.floor((width - widest) / 2)));
	return fitted.map(line => indent + line);
}

/** One line centered in `width`, truncated when wider. */
function centeredLine(line: string, width: number): string {
	const fitted = truncate(line, width, "…");
	return spaces(Math.max(0, Math.floor((width - visibleWidth(fitted)) / 2))) + fitted;
}

function logoRows(look: StartScreenLook, cx: PaintContext, width: number): string[] {
	const room = width - 2;
	if (room < LOGO_WIDTH) return [];
	const { theme } = cx;
	const elapsed = look.introStart === null ? INTRO_MS : cx.reduceMotion ? INTRO_MS : cx.now(true) - look.introStart;
	const logo = introLogo(Math.max(0, elapsed) / INTRO_MS, theme.depth);
	if (room >= LOGO_WIDTH + LOCKUP_GAP + WORDMARK_WIDTH) {
		const beside = ["", ...WORDMARK.map(row => theme.style("text strong", row))];
		const art = Array.from(
			{ length: Math.max(logo.length, beside.length) },
			(_, index) => `${logo[index] ?? spaces(LOGO_WIDTH)}${spaces(LOCKUP_GAP)}${beside[index] ?? ""}`,
		);
		return centeredLines(art, width);
	}
	return centeredLines(logo, width);
}

function metaLine(theme: PaintContext["theme"], look: StartScreenLook): string {
	const parts: string[] = [];
	if (look.model) parts.push(theme.style("strong", look.model));
	if (look.effort) parts.push(theme.style("muted", look.effort));
	if (look.mode) parts.push(theme.style("accent", look.mode));
	return parts.join(theme.style("dim", " · "));
}

function hintsLine(theme: PaintContext["theme"], hints: readonly StartScreenHint[]): string {
	return hints
		.map(hint => `${keyLabel(theme, hint.keys)}${theme.style("muted", ` ${hint.label}`)}`)
		.join(theme.style("dim", "  ·  "));
}

function statusLine(theme: PaintContext["theme"], status: StartScreenStatus): string {
	const text = status.text.replace(/\s+/g, " ").trim();
	if (!text) return "";
	const tone = status.tone && status.tone !== "muted" ? status.tone : "muted";
	return theme.style(tone, text);
}

function versionLine(theme: PaintContext["theme"], look: StartScreenLook, width: number): string {
	const current = theme.style(look.update ? "accent mono" : "dim mono", `v${look.version}`);
	const update = look.update;
	if (!update) return truncate(current, width, "…");
	const head = theme.style(updateTone(update), `→ v${update.version}`);
	const forms: string[] = [];
	if (update.phase === "available") {
		forms.push(
			`${current} ${head} ${theme.style("muted", tuiText("welcomeUpdateAvailable", "update available"))}`,
			`${current} ${head}`,
		);
	} else if (update.phase === "ready") {
		forms.push(
			`${current} ${head} ${theme.style("success", `${theme.symbols.symbol("status.success")} next launch`)}`,
		);
		forms.push(`${current} ${head}`);
	} else if (update.phase === "failed") {
		forms.push(
			`${current} ${head} ${theme.style("warning", `${theme.symbols.symbol("status.warning")} update failed`)}`,
		);
		forms.push(`${current} ${head}`);
	} else if (update.fraction !== undefined) {
		const fraction = Math.min(1, Math.max(0, update.fraction));
		forms.push(`${current} ${head} ${theme.style("accent", updatePercent(fraction))}`);
		forms.push(`${current} ${head}`);
	} else {
		forms.push(`${current} ${head} ${theme.style("muted", "updating…")}`, `${current} ${head}`);
	}
	return forms.find(form => visibleWidth(form) <= width) ?? truncate(`${current} ${head}`, width, "…");
}

interface FooterBlock {
	readonly line: string;
	readonly hits: Hit[];
}

function buildFooter(node: UiNode, cx: PaintContext, look: StartScreenLook): FooterBlock | undefined {
	const { theme, width } = cx;
	if (width < 4) return undefined;
	const hovered = cx.hovered(node)?.act;
	const leftStyled = `${theme.style("accent", look.repoName)}${theme.style("dim", `  ${look.cwd}`)}`;
	const left = truncate(leftStyled, width, "…");
	const leftWidth = visibleWidth(left);
	const leftPainted = leftWidth > 0 && hovered === START_PATH_ACTION ? theme.bgFill("selectedBg", left) : left;
	const hits: Hit[] = [];
	if (leftWidth > 0) {
		hits.push({ row: 0, col: 0, width: leftWidth, height: 1, node, act: START_PATH_ACTION });
	}
	return { line: leftPainted, hits };
}

function frameCard(theme: PaintContext["theme"], rows: readonly string[], width: number, inner: number): string[] {
	const box = theme.symbols.box;
	const border = (text: string): string => theme.fg("border", text);
	if (width < 6 || inner < 1) return rows.map(row => padTo(truncate(row, inner), inner));
	const top = border(`${box.topLeft}${box.horizontal.repeat(width - 2)}${box.topRight}`);
	const bottom = border(`${box.bottomLeft}${box.horizontal.repeat(width - 2)}${box.bottomRight}`);
	const side = border(box.vertical);
	const body = rows.map(row => `${side} ${padTo(truncate(row, inner), inner)} ${side}`);
	return [top, ...body, bottom];
}

function paintStartScreen(node: UiNode, cx: PaintContext): Block {
	const props = node.props() as { term?: StartScreenLook };
	const look = props.term;
	const { theme, width } = cx;
	if (!look || width < 8) return EMPTY_BLOCK;
	const composer = node.children()[0];
	const viewport = Math.max(0, Math.trunc(cx.height ?? look.rows));
	const cardWidth = width >= 48 ? Math.min(width - 4, 76) : Math.max(1, width - 2);
	const left = Math.max(0, Math.floor((width - cardWidth) / 2));

	const logo = logoRows(look, cx, width);
	const versionText = versionLine(theme, look, width);
	const versionWidth = visibleWidth(versionText);
	const versionIndent = Math.max(0, Math.floor((width - versionWidth) / 2));
	const versionHovered = cx.hovered(node)?.act === START_VERSION_ACTION;
	const versionPainted = versionHovered ? theme.bgFill("selectedBg", versionText) : versionText;
	const versionRow = spaces(versionIndent) + versionPainted;

	const meta = metaLine(theme, look);
	const framed = look.framed && cardWidth >= 12 && composer !== undefined;
	const innerWidth = framed ? Math.max(1, cardWidth - 4) : cardWidth;
	const composerBlock = composer ? cx.paint(composer, innerWidth) : EMPTY_BLOCK;
	const composerRows = composerBlock.rows.length > 0 ? [...composerBlock.rows] : [""];
	let cardRows: string[];
	let contentOffsetRow = 0;
	let contentOffsetCol = left;
	if (framed) {
		const cardContent = [...composerRows];
		if (meta) cardContent.push(centeredLine(meta, innerWidth));
		const framedRows = frameCard(theme, cardContent, cardWidth, innerWidth);
		cardRows = framedRows.map(row => spaces(left) + row);
		contentOffsetRow = 1;
		contentOffsetCol = left + 2;
	} else {
		cardRows = composerRows.map(row => spaces(left) + row);
		if (meta) cardRows.push(centeredLine(meta, width));
	}

	const hintsRows: string[] = [];
	if (look.hints.length > 0) {
		const hints = hintsLine(theme, look.hints);
		if (hints) hintsRows.push("", centeredLine(hints, width));
	}
	const statusRows: string[] = [];
	if (look.status) {
		const status = statusLine(theme, look.status);
		if (status) for (const line of wrap(status, width)) statusRows.push(centeredLine(line, width));
	}

	const footer = buildFooter(node, cx, look);
	const available = Math.max(0, viewport - (footer ? 1 : 0));
	let includeLogo = logo.length > 0;
	let includeVersion = true;
	let includeHints = hintsRows.length > 0;
	let includeStatus = statusRows.length > 0;
	const assemble = (): string[] => [
		...(includeLogo ? logo : []),
		...(includeVersion ? [versionRow, ""] : []),
		...cardRows,
		...(includeHints ? hintsRows : []),
		...(includeStatus ? statusRows : []),
	];
	let body = assemble();
	if (body.length > available) {
		includeLogo = false;
		body = assemble();
	}
	if (body.length > available) {
		includeHints = false;
		body = assemble();
	}
	if (body.length > available) {
		includeStatus = false;
		body = assemble();
	}
	if (body.length > available) {
		includeVersion = false;
		body = assemble();
	}
	let cardTop = (includeLogo ? logo.length : 0) + (includeVersion ? 2 : 0);
	if (body.length > available) {
		body = body.slice(0, available);
		cardTop = 0;
	}

	const rows: string[] = [];
	let topPad = 0;
	if (footer && viewport > 0 && body.length <= available) {
		topPad = Math.max(0, Math.floor((available - body.length) / 2));
	}
	for (let index = 0; index < topPad; index++) rows.push("");
	rows.push(...body);
	let finalFooterTop = -1;
	if (footer) {
		if (viewport > 0) while (rows.length < viewport - 1) rows.push("");
		else rows.push("");
		finalFooterTop = rows.length;
		rows.push(footer.line);
	}
	if (viewport > 0 && rows.length > viewport) {
		rows.length = viewport;
		if (finalFooterTop >= rows.length) finalFooterTop = -1;
	}

	const hits: Hit[] = [];
	const contentTop = topPad + cardTop + contentOffsetRow;
	for (const hit of composerBlock.hits ?? []) {
		const row = contentTop + hit.row;
		if (row >= 0 && row < rows.length) hits.push({ ...hit, row, col: contentOffsetCol + hit.col });
	}
	if (includeVersion) {
		const row = topPad + (includeLogo ? logo.length : 0);
		if (row >= 0 && row < rows.length && versionWidth > 0) {
			hits.push({
				row,
				col: versionIndent,
				width: versionWidth,
				height: 1,
				node,
				act: START_VERSION_ACTION,
			});
		}
	}
	if (footer && finalFooterTop >= 0) {
		for (const hit of footer.hits) {
			const row = hit.row + finalFooterTop;
			if (row < rows.length) hits.push({ ...hit, row });
		}
	}
	const cursorRow = composerBlock.cursor ? contentTop + composerBlock.cursor.row : -1;
	const cursor =
		composerBlock.cursor && cursorRow >= 0 && cursorRow < rows.length
			? { row: cursorRow, col: contentOffsetCol + composerBlock.cursor.col }
			: undefined;
	return {
		rows,
		...(cursor ? { cursor } : {}),
		...(hits.length > 0 ? { hits } : {}),
	};
}

defineRolePainter("col", "zeta.start.screen", paintStartScreen);
