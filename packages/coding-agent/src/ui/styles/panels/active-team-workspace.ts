/**
 * Terminal look and input for the active Team workspace:
 *
 * - `zeta.team.workspace.message`: a rounded message card whose border and
 *   bold sender name use the sender's stable agent colour (theme-derived,
 *   light/dark readable).
 * - `zeta.team.workspace.timeline` / `.sidebar`: hit regions for wheel
 *   scrolling over the room history and the roster list.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, EMPTY_BLOCK, type PaintContext } from "@linxiraos/pi-tui/term/paint";
import { defineRoleWidget } from "@linxiraos/pi-tui/term/widgets";
import { fgSgr } from "@linxiraos/pi-tui/theme/color";
import { padTo, truncate, visibleWidth } from "@linxiraos/pi-tui/text/width";
import type { Theme } from "@linxiraos/pi-tui/theme/contract";
import type { TspCardProps, TspText } from "@linxiraos/pi-wire";
import type { ActiveTeamHubModel } from "../../../modes/view-model/overlays/active-team-hub";
import {
	teamAgentColorSlot,
	teamAgentColorToken,
	type TeamAgentColorToken,
} from "../../../modes/view-model/overlays/team-agent-colors";
import { agentPalette } from "../../tools/agent-identity";
import { plainText, termOf } from "./common";

interface TeamMessageTerm {
	readonly senderId?: string;
	readonly senderName?: string;
	readonly sentAt?: string;
	readonly ownerId?: string;
	readonly colorToken?: TeamAgentColorToken;
}

function agentHex(theme: Theme, token: TeamAgentColorToken): string {
	if (token === "user") return theme.hex("customMessageLabel");
	const palette = agentPalette(theme);
	if (token === "main") return palette.main;
	const slot = teamAgentColorSlot(token) ?? 0;
	return palette.subagents[slot % palette.subagents.length] ?? palette.main;
}

function colored(theme: Theme, hex: string, text: string): string {
	return `${fgSgr(hex, theme.depth)}${text}\x1b[39m`;
}

function messageLabel(props: TspCardProps): string {
	return plainText(props.head as TspText | undefined).trim();
}

defineRolePainter("card", "zeta.team.workspace.message", (node, cx): Block => {
	const theme = cx.theme;
	const width = Math.max(0, cx.width);
	if (width === 0) return EMPTY_BLOCK;
	const props = node.props() as TspCardProps;
	const term = termOf<TeamMessageTerm>(node);
	const fallback = messageLabel(props);
	const senderName = term.senderName ?? fallback.split(" · ")[0] ?? fallback;
	const sentAt = term.sentAt ?? fallback.split(" · ").slice(1).join(" · ");
	const token = term.colorToken ?? teamAgentColorToken(term.senderId ?? senderName, term.ownerId);
	const hex = agentHex(theme, token);
	const border = (text: string): string => colored(theme, hex, text);
	const inner = Math.max(0, width - 4);
	const body: string[] = [];
	for (const child of node.children()) body.push(...cx.paint(child, inner).rows);
	const box = theme.symbols.box;
	if (width < 4)
		return { rows: [truncate(colored(theme, hex, `${senderName}${sentAt ? ` · ${sentAt}` : ""}`), width)] };
	const headSender = colored(theme, hex, theme.style("strong", truncate(senderName, Math.max(1, width - 8))));
	const headTime = sentAt ? theme.fg("dim", ` · ${sentAt}`) : "";
	const label = ` ${headSender}${headTime} `;
	const fill = Math.max(0, width - 3 - visibleWidth(label));
	const top = `${border(`${box.topLeft}${box.horizontal}`)}${label}${border(`${box.horizontal.repeat(fill)}${box.topRight}`)}`;
	const side = border(box.vertical);
	const rows = [top];
	for (const row of body) rows.push(`${side} ${padTo(truncate(row, inner, ""), inner)} ${side}`);
	rows.push(border(`${box.bottomLeft}${box.horizontal.repeat(Math.max(0, width - 2))}${box.bottomRight}`));
	return { rows };
});

function hitColumn(node: UiNode, cx: PaintContext): Block {
	const rows: string[] = [];
	for (const child of node.children()) rows.push(...cx.paint(child, cx.width).rows);
	if (rows.length === 0) return EMPTY_BLOCK;
	return {
		rows,
		hits: [{ row: 0, col: 0, width: cx.width, height: rows.length, node }],
	};
}

defineRolePainter("col", "zeta.team.workspace.timeline", hitColumn);
defineRolePainter("col", "zeta.team.workspace.sidebar", hitColumn);

defineRoleWidget("col", "zeta.team.workspace.timeline", {
	mouse(node, mouse) {
		const model = termOf<{ model?: ActiveTeamHubModel }>(node).model;
		if (!model || mouse.action !== "press") return false;
		if (mouse.button === "wheel-up") {
			model.scrollBy(3);
			return true;
		}
		if (mouse.button === "wheel-down") {
			model.scrollBy(-3);
			return true;
		}
		return false;
	},
});

defineRoleWidget("col", "zeta.team.workspace.sidebar", {
	mouse(node, mouse) {
		const model = termOf<{ model?: ActiveTeamHubModel }>(node).model;
		if (!model || mouse.action !== "press") return false;
		if (mouse.button === "wheel-up") {
			model.moveSelection(-3);
			return true;
		}
		if (mouse.button === "wheel-down") {
			model.moveSelection(3);
			return true;
		}
		return false;
	},
});
