/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The Team workspace: every registered Team, its personas, PMs, engineers,
 * rooms, plans and memory scopes beside the selected record's detail.
 *
 * The terminal draws the sidebar and body itself (look
 * `zeta.team.workspace`, `src/ui/styles/panels/team-workspace.ts`); Tern gets
 * the list and detail as ordinary nodes. Keys move the selection, Enter opens
 * the selected Team, `r` reloads and Escape backs out of a Team detail or
 * closes the workspace.
 */
import { type Accessor, type JSXNode, type KeyEvent, untrack } from "@linxiraos/pi-tui";
import type { TspSpan, TspText } from "@linxiraos/pi-wire";
import { listKeyId } from "../../../config/keybindings/matchers";
import type { TeamWorkspaceEntry, TeamWorkspaceModel } from "../../../modes/view-model/overlays/team-workspace";
import "../../styles/panels/team-workspace";
import { rowsRole } from "../sheet";
import { ActionButton } from "./common";

export interface TeamWorkspacePanelProps {
	readonly model: TeamWorkspaceModel;
	/** Bumped by the host after every model change; reading it rebuilds the view. */
	readonly rev: Accessor<unknown>;
	/** Close the workspace outright (the native Close action). */
	onClose(): void;
}

/** Keys the workspace handles; true when consumed. */
export function teamWorkspaceKey(model: TeamWorkspaceModel, key: KeyEvent): boolean {
	const id = listKeyId(key);
	switch (id) {
		case "escape":
			model.cancel();
			return true;
		case "up":
			model.moveSelection(-1);
			return true;
		case "down":
			model.moveSelection(1);
			return true;
		case "enter":
			void model.select(model.selectedId);
			return true;
		case "r":
			void model.refresh();
			return true;
		default:
			return false;
	}
}

function entryLabel(entry: TeamWorkspaceEntry): TspText {
	if (entry.kind === "label") return [{ s: "dim", t: entry.label }];
	if (entry.kind === "team") return [{ t: "◆ " }, { s: "strong", t: entry.label }];
	if (entry.kind === "room") return [{ t: `#${entry.label}` }];
	return [{ t: "· " }, { t: entry.label }];
}

function detailLines(model: TeamWorkspaceModel): TspSpan[][] {
	const snapshot = model.snapshot;
	if (!snapshot) return [[{ s: "muted", t: model.loading ? "Loading Teams…" : "No Team database." }]];
	if (!snapshot.team) return [[{ s: "muted", t: "Select a Team with Enter." }]];
	const lines: TspSpan[][] = [
		[
			{ s: "strong", t: snapshot.team.name },
			{ s: "dim", t: ` · ${snapshot.team.id}` },
		],
		[{ s: "dim", t: snapshot.team.rootPath }],
		[
			{
				t: [
					`${snapshot.personas.length} personas`,
					`${snapshot.pms.length} PMs`,
					`${snapshot.engineers.length} engineers`,
					`${snapshot.rooms.length} rooms`,
					`${snapshot.plans.length} plans`,
					`${snapshot.taskCount} tasks`,
					`${snapshot.memoryKeys.length} memory scopes`,
				].join(" · "),
			},
		],
	];
	if (snapshot.defaultPersonaId)
		lines.push([{ s: "muted", t: `default persona · ${snapshot.defaultPersonaId}` }]);
	const selected = model.selection;
	switch (selected.kind) {
		case "team":
			lines.push([{ s: "muted", t: "Enter loads this Team's detail." }]);
			break;
		case "persona":
			lines.push([
				{
					s: "strong",
					t: `${selected.persona.name} · ${selected.persona.role} · revision ${selected.persona.revision}`,
				},
			]);
			break;
		case "person":
			lines.push([
				{ s: "strong", t: `${selected.person.name} · ${selected.person.detail ?? selected.person.role}` },
			]);
			break;
		case "room":
			lines.push([
				{
					s: "strong",
					t: `#${selected.room.name} · ${selected.room.kind} · ${selected.room.memberCount} members · #${selected.room.lastSeq}`,
				},
			]);
			break;
		case "plan":
			lines.push([
				{
					s: "strong",
					t: `Plan ${selected.plan.id} · ${selected.plan.status} · revision ${selected.plan.revision}`,
				},
			]);
			lines.push([{ s: "muted", t: `${selected.plan.itemCount} items · ${selected.plan.title}` }]);
			break;
		case "memory":
			lines.push([{ s: "strong", t: selected.key }]);
			lines.push([{ s: "muted", t: "Team memory scope" }]);
			break;
		default:
			break;
	}
	lines.push([{ s: "dim", t: "Use /team persona|plan|profile|memory to edit from the conversation." }]);
	return lines;
}

function workspaceView(props: TeamWorkspacePanelProps): JSXNode {
	const { model } = props;
	const snapshot = model.snapshot;
	return (
		<col
			key="workspace"
			gap="sm"
			role={rowsRole("zeta.team.workspace")}
			term={() => ({ model, rev: props.rev() })}
			onAction={act => {
				if (act === "close") props.onClose();
				else if (act === "refresh") void model.refresh();
			}}
		>
			<text
				key="head"
				role="zeta.team.head"
				spans={[
					{ s: "strong accent", t: "Team" },
					{ s: "dim", t: ` · ${snapshot?.teams.length ?? 0} teams` },
				]}
			/>
			{model.error ? (
				<text key="error" role="zeta.team.error" spans={[{ s: "error", t: model.error }]} />
			) : snapshot?.warning ? (
				<text key="warning" role="zeta.team.warning" spans={[{ s: "warning", t: snapshot.warning }]} />
			) : null}
			<list
				key="entries"
				role="zeta.team.list"
				selected={model.selectedId}
				onSelect={id => void model.select(id)}
				onActivate={id => void model.select(id)}
			>
				{model.entries.map(entry => (
					<item
						key={entry.id}
						label={entryLabel(entry)}
						detail={entry.annotation}
						disabled={entry.kind === "label"}
					/>
				))}
			</list>
			<col key="detail" role="zeta.team.detail" gap="xs">
				{detailLines(model).map((line, index) => (
					<text key={String(index)} spans={line} wrap="word" />
				))}
			</col>
			<text
				key="hint"
				role="zeta.team.hint"
				spans={[{ s: "dim", t: "↑/↓ select · Enter open Team · r refresh · Esc back/close" }]}
			/>
			<row key="actions" role="zeta.actions" align="center" gap="sm">
				<spacer grow={1} />
				<ActionButton id="close" label="Close" keys={["escape"]} />
				<ActionButton id="refresh" label="Refresh" keys={["r"]} />
			</row>
		</col>
	);
}

export function TeamWorkspacePanel(props: TeamWorkspacePanelProps): JSXNode {
	return () => {
		props.rev();
		return untrack(() => workspaceView(props));
	};
}
