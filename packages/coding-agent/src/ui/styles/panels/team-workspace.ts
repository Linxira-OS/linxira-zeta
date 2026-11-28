/**
 * The Team workspace in terminal rows: a Team/contacts sidebar beside the
 * open Team's summary and the selected record's detail, with the key hints
 * under it. The screen is a fullscreen page; this painter owns every cell.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, EMPTY_BLOCK } from "@linxiraos/pi-tui/term/paint";
import { padTo, truncate } from "@linxiraos/pi-tui/text/width";
import type { Theme } from "@linxiraos/pi-tui/theme/contract";
import type { TeamWorkspaceEntry, TeamWorkspaceModel } from "../../../modes/view-model/overlays/team-workspace";
import { termOf } from "./common";

const SIDEBAR_MIN = 24;
const SIDEBAR_MAX = 46;

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function entryRow(theme: Theme, entry: TeamWorkspaceEntry, selected: boolean, width: number): string {
	const marker = selected ? theme.fg("accent", "❯") : " ";
	const label =
		entry.kind === "label"
			? theme.fg("dim", entry.label)
			: entry.kind === "team"
				? `${theme.fg("accent", "◆")} ${theme.style("strong", entry.label)}`
				: entry.kind === "room"
					? `#${entry.label}`
					: `${theme.fg("dim", "·")} ${entry.label}`;
	const annotation = entry.annotation ? theme.fg("muted", entry.annotation) : "";
	const room = width - 2;
	const annotationWidth = annotation ? Math.min(18, Math.max(0, room - 12)) : 0;
	const head = `${marker} ${label}`;
	const fitted = annotation
		? `${padTo(truncate(head, Math.max(1, room - annotationWidth - 1), theme.symbols.ellipsis), Math.max(1, room - annotationWidth - 1))} ${truncate(annotation, annotationWidth, theme.symbols.ellipsis)}`
		: truncate(head, room, theme.symbols.ellipsis);
	const padded = padTo(fitted, width);
	return selected ? theme.bg("selectedBg", padded) : padded;
}

function sidebarRows(
	theme: Theme,
	model: TeamWorkspaceModel,
	width: number,
	height: number,
): string[] {
	const entries = model.entries;
	if (entries.length === 0) {
		const text = model.loading ? "Loading Teams…" : model.snapshot ? "No Teams registered." : "No Team database.";
		return [truncate(theme.fg("muted", text), width), ...Array.from({ length: Math.max(0, height - 1) }, () => "")].slice(
			0,
			height,
		);
	}
	const selected = entries.findIndex(entry => entry.id === model.selectedId);
	const start =
		selected < 0
			? 0
			: entries.length <= height
				? 0
				: clamp(selected - Math.floor(height / 2), 0, entries.length - height);
	const rows: string[] = [];
	for (let offset = 0; offset < height; offset++) {
		const entry = entries[start + offset];
		rows.push(entry ? entryRow(theme, entry, entry.id === model.selectedId, width) : "");
	}
	return rows;
}

function bodyRows(theme: Theme, model: TeamWorkspaceModel, width: number, height: number): string[] {
	const rows: string[] = [];
	const push = (line: string): void => {
		if (rows.length < height) rows.push(truncate(line, width, theme.symbols.ellipsis));
	};
	if (model.error) push(theme.fg("error", model.error));
	else if (model.snapshot?.warning) push(theme.fg("warning", model.snapshot.warning));
	const snapshot = model.snapshot;
	if (!snapshot) {
		push(theme.fg("muted", model.loading ? "Loading Teams…" : "No Team database."));
		return rows;
	}
	if (!snapshot.team) {
		push(theme.fg("muted", "Select a Team with Enter."));
		return rows;
	}
	push(`${theme.style("strong", snapshot.team.name)} ${theme.fg("dim", `· ${snapshot.team.id}`)}`);
	push(theme.fg("dim", snapshot.team.rootPath));
	push(
		theme.fg(
			"dim",
			[
				`${snapshot.personas.length} personas`,
				`${snapshot.pms.length} PMs`,
				`${snapshot.engineers.length} engineers`,
				`${snapshot.rooms.length} rooms`,
				`${snapshot.plans.length} plans`,
				`${snapshot.taskCount} tasks`,
				`${snapshot.memoryKeys.length} memory scopes`,
			].join(" · "),
		),
	);
	if (snapshot.defaultPersonaId) push(theme.fg("muted", `default persona · ${snapshot.defaultPersonaId}`));
	const selected = model.selection;
	if (rows.length < height) rows.push("");
	switch (selected.kind) {
		case "team":
			push(theme.fg("muted", "Enter loads this Team's detail."));
			break;
		case "persona":
			push(
				theme.style(
					"strong",
					`${selected.persona.name} · ${selected.persona.role} · revision ${selected.persona.revision}`,
				),
			);
			break;
		case "person":
			push(theme.style("strong", `${selected.person.name} · ${selected.person.detail ?? selected.person.role}`));
			break;
		case "room":
			push(
				theme.style(
					"strong",
					`#${selected.room.name} · ${selected.room.kind} · ${selected.room.memberCount} members · #${selected.room.lastSeq}`,
				),
			);
			break;
		case "plan":
			push(
				theme.style(
					"strong",
					`Plan ${selected.plan.id} · ${selected.plan.status} · revision ${selected.plan.revision}`,
				),
			);
			push(theme.fg("muted", `${selected.plan.itemCount} items · ${selected.plan.title}`));
			break;
		case "memory":
			push(theme.style("strong", selected.key));
			push(theme.fg("muted", "Team memory scope"));
			break;
		default:
			break;
	}
	if (rows.length < height) rows.push("");
	push(theme.fg("dim", "Use /team persona|plan|profile|memory to edit from the conversation."));
	return rows;
}

defineRolePainter("col", "zeta.team.workspace", (node: UiNode, cx): Block => {
	const { model } = termOf<{ model?: TeamWorkspaceModel }>(node);
	if (!model || cx.width < 8 || cx.height === undefined || cx.height < 4) return EMPTY_BLOCK;
	const theme = cx.theme;
	const width = cx.width;
	const height = cx.height;
	const head = `${theme.style("strong", theme.fg("accent", "Team"))}${theme.fg("dim", ` · ${model.snapshot?.teams.length ?? 0} teams`)}`;
	const hint = theme.fg("dim", "↑/↓ select · Enter open Team · r refresh · Esc back/close");
	const middle = Math.max(1, height - 2);
	const twoPane = width >= 64;
	const sidebarWidth = twoPane ? clamp(Math.round(width * 0.34), SIDEBAR_MIN, SIDEBAR_MAX) : width;
	const bodyWidth = twoPane ? width - sidebarWidth - 3 : width;
	const sidebar = sidebarRows(theme, model, sidebarWidth, middle);
	const body = bodyRows(theme, model, bodyWidth, middle);
	const rows: string[] = [padTo(truncate(head, width, theme.symbols.ellipsis), width)];
	for (let i = 0; i < middle; i++) {
		if (!twoPane) rows.push(padTo(sidebar[i] ?? "", width));
		else {
			const divider = theme.fg("border", theme.symbols.box.vertical);
			rows.push(`${padTo(sidebar[i] ?? "", sidebarWidth)} ${divider} ${truncate(body[i] ?? "", bodyWidth)}`);
		}
	}
	rows.push(padTo(truncate(hint, width, theme.symbols.ellipsis), width));
	return { rows: rows.slice(0, height) };
});
