/**
 * Terminal look of the subagents HUD (`col` `zeta.hud.subagents`): a blank
 * row; inset `Subagents` (bold accent) ` · 2 running` (dim) with the
 * hub key dim at the right edge; then the agents as a dim tree, one cell
 * further in: `⟳ Id: description` in accent (the `⟳` muted while the agent
 * only waits on its own agents or jobs; the id bold, a dim `⟦type⟧`
 * badge, a model badge ahead of the id), or the id and a muted assignment
 * preview; a preview row under it (`└ grep: pattern`, the tool muted while
 * live, dim with its ✔/✘ once done, `· 6.2s` in warning past five seconds);
 * then the dim expander. Every row is cut to the width. Clicks on an agent's
 * rows send `agents.agent.open:<id>`, on the title `agents.hub.open`, on the
 * expander `hud.subagents.toggle`.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, EMPTY_BLOCK, type Hit, type PaintContext } from "@linxiraos/pi-tui/term/paint";
import { truncate, visibleWidth } from "@linxiraos/pi-tui/text/width";
import type { Theme } from "@linxiraos/pi-tui/theme/contract";
import { formatDuration } from "@linxiraos/pi-utils";
import { terminalPaddingX } from "../terminal-padding";
import { FEED_MODEL_BADGE_WIDTH, previewLine } from "../../../utils/render-utils";
import { keyLabel } from "../../keys/hints";
import { AGENTS_HUB_OPEN, agentOpenAction, HUD_SUBAGENTS_TOGGLE } from "../../components/actions";
import { type SubagentCall, type SubagentEntry, type SubagentHudModel, subagentLayout } from "../../dock/subagents";
import { termOf } from "../messages/fill";
import { styledModelBadge } from "../tools/agent-common";

/** A running call earns an elapsed marker past this, ms. */
const ELAPSED_MIN_MS = 5000;
/** Narrowest detail worth showing after a tool name. */
const MIN_DETAIL = 8;
/** Widest detail. */
const MAX_DETAIL = 40;

function headLine(theme: Theme, entry: SubagentEntry, width: number): string {
	const accent = (text: string): string => theme.fg("accent", text);
	const dot =
		entry.activity && entry.activity !== "running"
			? theme.fg("muted", theme.symbols.symbol(entry.activity === "parked" ? "status.pending" : "status.success"))
			: theme.fg(entry.waiting ? "muted" : "accent", theme.symbols.symbol("status.running"));
	const id = truncate(entry.displayId, Math.max(0, width - 2));
	const type = entry.agent?.trim();
	const badge =
		type && type !== "task"
			? truncate(
					` ${theme.fg("dim", `${theme.symbols.symbol("format.bracketLeft")}${type}${theme.symbols.symbol("format.bracketRight")}`)}`,
					Math.max(0, width - 2 - visibleWidth(id)),
				)
			: "";
	const titleRoom = Math.max(0, width - 2 - visibleWidth(id) - visibleWidth(badge));
	const model = entry.model
		? styledModelBadge(theme, entry.model, Math.min(FEED_MODEL_BADGE_WIDTH, titleRoom - 1))
		: "";
	let line = `${dot} ${model ? `${model} ` : ""}${theme.style("strong", accent(id))}${badge}`;
	if (entry.activity && entry.activity !== "running") line += ` ${theme.fg("muted", `(${entry.activity})`)}`;
	if (entry.description) {
		const room = width - visibleWidth(line) - 2;
		if (room > 0) line += `${accent(":")} ${accent(truncate(entry.description, room))}`;
	} else if (entry.preview) {
		const room = width - visibleWidth(line) - 1;
		if (room > 0) line += ` ${theme.fg("muted", truncate(entry.preview, room))}`;
	}
	return truncate(line, width, "");
}

function callLine(theme: Theme, call: SubagentCall, width: number, now: number): string {
	const elapsed = call.live && call.startedAt ? now - call.startedAt : 0;
	const marker =
		elapsed > ELAPSED_MIN_MS
			? `${theme.symbols.symbol("sep.dot")}${theme.fg("warning", formatDuration(elapsed))}`
			: "";
	const hook = `${theme.fg("dim", theme.symbols.symbol("tree.hook"))} `;
	const status = call.live
		? ""
		: `${call.error ? theme.fg("error", theme.symbols.symbol("status.error")) : theme.fg("success", theme.symbols.symbol("status.success"))} `;
	const lead = visibleWidth(hook) + visibleWidth(status);
	const tool = truncate(call.tool, Math.max(0, width - lead - visibleWidth(marker)), "");
	let line = `${hook}${status}${theme.fg(call.live ? "muted" : "dim", tool)}`;
	const room = width - lead - visibleWidth(tool) - visibleWidth(marker) - 2;
	if (call.detail && room >= MIN_DETAIL)
		line += `: ${theme.fg("dim", previewLine(call.detail, Math.min(MAX_DETAIL, room)))}`;
	return truncate(`${line}${marker}`, width, "");
}

function paintSubagents(node: UiNode, cx: PaintContext): Block {
	const model = termOf<{ subagents: SubagentHudModel }>(node).subagents;
	const entries = model?.entries() ?? [];
	if (!model || entries.length === 0) return EMPTY_BLOCK;
	const theme = cx.theme;
	const dim = (text: string): string => theme.fg("dim", text);
	const symbols = theme.symbols;
	const paddingX = terminalPaddingX();
	const pad = " ".repeat(paddingX);
	const content = Math.max(0, cx.width - 2 * paddingX);
	const layout = subagentLayout(entries.length, model.expanded());
	const preview = model.livePreview();
	// Rows are the tree's content width: the outer indent and the branch take four cells.
	const rowWidth = Math.max(0, content - 4);
	const title = truncate(
		`${theme.style("strong", theme.fg("accent", "Subagents"))}${dim(`${symbols.symbol("sep.dot")}${entries.length} running`)}`,
		content,
	);
	const hubKey = model.hubKey();
	const hint = hubKey ? dim(keyLabel(theme, hubKey)) : "";
	const gap = content - visibleWidth(title) - visibleWidth(hint);
	const rows = ["", `${pad}${hint && gap >= 2 ? `${title}${" ".repeat(gap)}${hint}` : title}`];
	const hits: Hit[] = [];
	// The existing "Subagents · N running" header is the page entry: no extra
	// button, just a hit on the words that are already drawn.
	if (model.onHub) hits.push({ row: 1, col: 0, width: cx.width, height: 1, node, act: AGENTS_HUB_OPEN });
	const shown = entries.slice(0, layout.items);
	const live = preview && shown.some(entry => entry.call?.live && entry.call.startedAt !== undefined);
	const now = live ? cx.now() : 0;
	// One band for the row (and its live-preview row) under the pointer: the tree glyphs sit
	// outside it, so the band reads as a highlight on the clickable content, not a full-width bar.
	const hoveredAct = cx.hovered(node)?.act;
	const band = (row: string, act: string): string =>
		hoveredAct === act ? `${pad} ${theme.bgFill("selectedBg", row.slice(pad.length + 1))}` : row;
	shown.forEach((entry, index) => {
		const act = agentOpenAction(entry.id);
		const last = index === shown.length - 1;
		const top = rows.length;
		const branch = `${dim(symbols.symbol(last ? "tree.last" : "tree.branch"))} `;
		rows.push(band(`${pad}${truncate(` ${branch}${headLine(theme, entry, rowWidth)}`, content, "")}`, act));
		if (preview && entry.call) {
			const hang = last ? "   " : `${dim(symbols.symbol("tree.vertical"))}  `;
			rows.push(
				band(`${pad}${truncate(` ${hang}${callLine(theme, entry.call, rowWidth, now)}`, content, "")}`, act),
			);
		}
		hits.push({
			row: top,
			col: 0,
			width: cx.width,
			height: rows.length - top,
			node,
			act,
		});
	});
	if (layout.toggle) {
		const label = layout.toggle === "expand" ? `… ${entries.length - layout.items} more — expand` : "… show less";
		hits.push({
			row: rows.length,
			col: 0,
			width: cx.width,
			height: 1,
			node,
			act: HUD_SUBAGENTS_TOGGLE,
		});
		rows.push(band(`${pad}${truncate(` ${dim(label)}`, content, "")}`, HUD_SUBAGENTS_TOGGLE));
	}
	return { rows, hits };
}

defineRolePainter("col", "zeta.hud.subagents", paintSubagents);
