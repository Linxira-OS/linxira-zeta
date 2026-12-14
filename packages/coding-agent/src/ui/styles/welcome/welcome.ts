/**
 * Terminal look of the welcome card (`zeta.welcome`, `src/ui/welcome/welcome.tsx`).
 *
 * The start page keeps a column clear on each side and centers in the full
 * width:
 * - the gradient logo with the bold `zetacode` wordmark beside it — the logo
 *   alone when the lockup does not fit, nothing below four columns;
 * - a centered version line directly under the lockup, carrying the widest
 *   form of any self-update activity that still fits (bar and percent, then
 *   just the percent); an offered update's line is a pointer target (hover
 *   bands it, a click installs), though the backend only routes hits while
 *   the card is live — once it retires to scrollback the line is a label;
 * - from 50 columns, a blank row and the tip, `Tip:` in the label color and
 *   the body muted, italic, wrapped to at most 72 columns, each row centered.
 *
 * The version stays under the lockup rather than at the start page's bottom
 * right: the card is transcript rows with no positioned frame region, so a
 * bottom-right label would detach from the start content, follow terminal
 * width changes into a different column, and lose its hit geometry with the
 * rows it retires with.
 *
 * While the intro runs the logo follows the terminal clock.
 */
import { tuiText, type UiNode } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, EMPTY_BLOCK, type Hit, type PaintContext } from "@linxiraos/pi-tui/term/paint";
import { replaceTabs, spaces, truncate, visibleWidth, wrap } from "@linxiraos/pi-tui/text/width";
import type { ColorDepth } from "@linxiraos/pi-tui/theme/color";
import type { Theme } from "@linxiraos/pi-tui/theme/contract";
import type { TspText } from "@linxiraos/pi-wire";
import { INTRO_MS, introLogo, LOGO_WIDTH, WORDMARK, WORDMARK_WIDTH } from "../../welcome/logo";
import {
	updatePercent,
	updateTone,
	WELCOME_UPDATE_ACTION,
	type VersionUpdate,
	type WelcomeLook,
} from "../../welcome/welcome";

/** Columns between the logo and the wordmark. */
const LOCKUP_GAP = 4;
/** Cells of the download bar. */
const UPDATE_BAR = 10;
/** Widest a tip wraps. */
const TIP_MEASURE = 72;
/** Narrowest terminal that shows the tip. */
const TIP_MIN_COLUMNS = 50;
/** `Tip: ` label; resolved per paint so `/language` applies without a restart. */
function tipLabel(): string {
	return tuiText("welcomeTipLabel", "Tip: ");
}
const NEW_GLOW_MS = 1500;

/** `lines` indented as one block whose widest line centers in `width`. */
function centered(lines: readonly string[], width: number): string[] {
	const widest = lines.reduce((max, line) => Math.max(max, visibleWidth(line)), 0);
	const indent = spaces(Math.floor((width - widest) / 2));
	return lines.map(line => indent + line);
}

/** Update indicator forms, widest first. */
function updateForms(theme: Theme, update: VersionUpdate): string[] {
	const head = theme.style(updateTone(update), `→ v${update.version}`);
	if (update.phase === "available")
		return [`${head} ${theme.style("muted", tuiText("welcomeUpdateAvailable", "update available"))}`, head];
	if (update.phase === "ready")
		return [`${head} ${theme.style("success", `${theme.symbols.symbol("status.success")} next launch`)}`, head];
	if (update.phase === "failed") {
		return [`${head} ${theme.style("warning", `${theme.symbols.symbol("status.warning")} update failed`)}`, head];
	}
	if (update.fraction === undefined) return [`${head} ${theme.style("muted", "updating…")}`, head];
	const fraction = Math.min(1, Math.max(0, update.fraction));
	const filled = Math.round(fraction * UPDATE_BAR);
	const bar =
		theme.style("accent", theme.symbols.symbol("progress.filled").repeat(filled)) +
		theme.style("dim", theme.symbols.symbol("progress.empty").repeat(UPDATE_BAR - filled));
	const percent = theme.style("accent", updatePercent(fraction));
	return [`${head} ${bar} ${percent}`, `${head} ${percent}`];
}

/** The version line under the lockup: the version, then the widest update form that fits. */
function versionLine(look: WelcomeLook, width: number, theme: Theme): string {
	const version = theme.style("dim mono", `v${look.version}`);
	const line = look.update
		? (updateForms(theme, look.update)
				.map(form => `${version} ${form}`)
				.find(candidate => visibleWidth(candidate) <= width) ?? version)
		: version;
	return truncate(line, width);
}

/** The rainbow `NEW!` tag at hue offset `phase`. */
function newTag(phase: number, depth: ColorDepth): string {
	const chars = [...tuiText("welcomeNewTag", "NEW!")];
	let out = "\x1b[1m";
	chars.forEach((ch, i) => {
		const hue = Math.round(((i / chars.length + (((phase % 1) + 1) % 1)) % 1) * 360);
		out += `${Bun.color(`hsl(${hue}, 95%, 60%)`, depth === "truecolor" ? "ansi-16m" : "ansi-256") ?? ""}${ch}`;
	});
	return `${out}\x1b[0m`;
}

/** The tip body as terminal text: links underlined and linked, or `label (url)` where the terminal cannot link. */
function tipBody(tip: TspText, cx: PaintContext): string {
	if (typeof tip === "string") return tip;
	let out = "";
	for (const span of tip) {
		if (!span.href) out += span.t;
		else if (cx.hyperlinks) out += `\x1b]8;;${span.href}\x07${cx.theme.style("underline", span.t)}\x1b]8;;\x07`;
		else out += `${span.t} (${span.href})`;
	}
	return out;
}

/** The tip rows at `width` (at most), before centering; none when the width leaves no useful line. */
function tipRows(look: WelcomeLook, width: number, cx: PaintContext, phase: number): string[] {
	const label = tipLabel();
	if (look.tip === undefined || width - label.length < 8) return [];
	const { theme } = cx;
	const lines = wrap(replaceTabs(`${label}${tipBody(look.tip, cx)}`), width).map(line => line.trimEnd());
	const rows = lines.map((line, index) =>
		theme.style(
			"em",
			index === 0 && line.startsWith(label)
				? `${theme.style("customMessageLabel", label)}${theme.style("muted", line.slice(label.length))}`
				: theme.style("muted", line),
		),
	);
	if (look.isNew && rows.length > 0) {
		const tagText = tuiText("welcomeNewTag", "NEW!");
		const tag = newTag(phase, theme.depth);
		const last = rows[rows.length - 1]!;
		if (visibleWidth(last) + 1 + tagText.length <= width) rows[rows.length - 1] = `${last} ${tag}`;
		else rows.push(tag);
	}
	return rows;
}

function paintWelcome(node: UiNode, cx: PaintContext): Block {
	const props = node.props() as { term?: WelcomeLook };
	const look = props.term;
	const { theme, width } = cx;
	const room = width - 2;
	if (!look || room < 4) return EMPTY_BLOCK;
	const depth = theme.depth;
	// Reading the clock only while the intro runs keeps the resting card still.
	const elapsed = look.introStart === null ? INTRO_MS : cx.reduceMotion ? INTRO_MS : cx.now(true) - look.introStart;
	const logo = introLogo(Math.max(0, elapsed) / INTRO_MS, depth);
	const hasLockup = room >= LOGO_WIDTH + LOCKUP_GAP + WORDMARK_WIDTH;
	let art: readonly string[] = [];
	if (hasLockup) {
		const beside = ["", ...WORDMARK.map(row => theme.style("text strong", row))];
		// The logo is shorter than the wordmark stack; keep painting empty logo
		// columns so the wordmark stays aligned beside the mark.
		art = Array.from(
			{ length: Math.max(logo.length, beside.length) },
			(_, index) => `${logo[index] ?? spaces(LOGO_WIDTH)}${spaces(LOCKUP_GAP)}${beside[index] ?? ""}`,
		);
	} else if (room >= LOGO_WIDTH) art = logo;
	const rows = centered(art, width);
	// The version line sits under the lockup, centered on the page. An offered
	// update makes it a pointer target; the backend drops the hit once the card
	// retires into scrollback, leaving the same line as a static label.
	const version = versionLine(look, room, theme);
	const indent = Math.floor((width - visibleWidth(version)) / 2);
	const row = rows.length;
	let hits: Hit[] | undefined;
	if (look.update?.phase === "available") {
		const hovering = cx.hovered(node)?.act === WELCOME_UPDATE_ACTION;
		rows.push(spaces(indent) + (hovering ? theme.bgFill("selectedBg", version) : version));
		hits = [{ row, col: indent, width: visibleWidth(version), height: 1, node, act: WELCOME_UPDATE_ACTION }];
	} else rows.push(spaces(indent) + version);
	if (width >= TIP_MIN_COLUMNS) {
		const phase = look.isNew && look.introStart !== null ? cx.now() / NEW_GLOW_MS : 0;
		const tip = tipRows(look, Math.min(room, TIP_MEASURE), cx, phase);
		if (tip.length > 0) rows.push("", ...tip.flatMap(line => centered([line], width)));
	}
	return rows.length > 0 ? { rows, ...(hits ? { hits } : {}) } : EMPTY_BLOCK;
}

defineRolePainter("card", "zeta.welcome", paintWelcome);
