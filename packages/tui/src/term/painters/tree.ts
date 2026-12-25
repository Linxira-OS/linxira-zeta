/**
 * `tree`: nested nodes drawn with branch connectors (`├─`, `└─`, `│`). A node
 * with children shows `▾` when open (its children follow) and `▸` when
 * folded.
 *
 * A row with a `title` keeps its end ellipsis, but hovering the row wraps the
 * full title under it instead of marquee-scrolling or opening a nested
 * scroller. The hover hit carries a stable `tip` key, so the wrapped rows keep
 * the same row revealed while the pointer moves over them.
 */
import type { TspTreeNode, TspTreeProps } from "@linxiraos/pi-wire";
import type { UiNode } from "../../node";
import type { Theme } from "../../theme/contract";
import { truncate, visibleWidth, wrap } from "../../text/width";
import { type Block, definePainter, EMPTY_BLOCK, type Hit } from "../paint";
import { styledText } from "./layout";

function treeRows(
	theme: Theme,
	owner: UiNode,
	nodes: readonly TspTreeNode[],
	indent: string,
	width: number,
	hoverTip: string | undefined,
	path: string,
	rows: string[],
	hits: Hit[],
): void {
	const symbol = (key: string, fallback: string) => theme.symbols.symbol(key) || fallback;
	for (let i = 0; i < nodes.length; i++) {
		const node = nodes[i]!;
		const last = i === nodes.length - 1;
		const branch = theme.fg("dim", last ? symbol("tree.last", "└─") : symbol("tree.branch", "├─"));
		const kids = node.children ?? [];
		const fold = kids.length > 0 ? `${theme.fg("dim", node.open ? "▾" : "▸")} ` : "";
		const icon = node.icon ? `${theme.symbols.icon(node.icon)} ` : "";
		const lead = `${indent}${branch} ${fold}${icon}`;
		const row = rows.length;
		const tip = node.title === undefined ? undefined : `${path}/${i}`;
		const label = styledText(theme, node.label);
		if (tip !== undefined && tip === hoverTip) {
			// Hovering a titled row reveals its full text. Every wrapped row keeps
			// the same hit, so moving down the wrapped text does not fold it back.
			const room = Math.max(1, width - visibleWidth(lead));
			const hang = " ".repeat(visibleWidth(lead));
			wrap(node.title!, room).forEach((line, at) => {
				rows.push(truncate(`${at === 0 ? lead : hang}${line}`, width, theme.symbols.ellipsis));
				hits.push({ node: owner, row: row + at, col: 0, width, height: 1, tip });
			});
		} else {
			rows.push(truncate(`${lead}${label}`, width, theme.symbols.ellipsis));
			if (tip !== undefined) hits.push({ node: owner, row, col: 0, width, height: 1, tip });
		}
		if (kids.length > 0 && node.open) {
			const next = `${indent}${last ? "   " : `${theme.fg("dim", symbol("tree.vertical", "│"))}  `}`;
			treeRows(theme, owner, kids, next, width, hoverTip, `${path}/${i}`, rows, hits);
		}
	}
}

definePainter("tree", (node, cx): Block => {
	const nodes = (node.props() as TspTreeProps).nodes ?? [];
	if (nodes.length === 0 || cx.width <= 0) return EMPTY_BLOCK;
	const rows: string[] = [];
	const hits: Hit[] = [];
	treeRows(cx.theme, node, nodes, "", cx.width, cx.hovered(node)?.tip, "", rows, hits);
	return { rows, ...(hits.length > 0 ? { hits } : {}) };
});
