/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The Team Hub: database rooms and the selected room's event history beside
 * the PM/engineer roster, the durable task queue and the selected task's
 * actions. The screen owns its keys; its composer and filter fields are drawn
 * editors fed through {@link feedField}, so Escape always comes back here.
 *
 * No listing is invented: rooms, events, people and tasks come from the
 * source snapshot and an honest warning shows when the Team database cannot
 * answer.
 */
import {
	type Accessor,
	type JSXNode,
	type KeyEvent,
	type PasteEvent,
	type TextEdit,
	type UiNode,
	untrack,
} from "@linxiraos/pi-tui";
import type { TspSpan } from "@linxiraos/pi-wire";
import { visibleWidth } from "@linxiraos/pi-tui/text/width";
import { listKeyId } from "../../../config/keybindings/matchers";
import { M } from "../../../i18n";
import {
	describeTeamHubEvent,
	filterTeamHubEvents,
	formatTeamHubTime,
	orderTeamHubEvents,
	teamHubRoomKindLabel,
	type TeamHubEngineer,
	type TeamHubEvent,
	type TeamHubModel,
	type TeamHubSidebarEntry,
	type TeamHubTask,
} from "../../../modes/view-model/overlays/team-hub";
import { wrapTextWithAnsi } from "../../../utils/text-width";
import { ActionButton, feedField } from "./common";

export interface TeamHubPanelProps {
	readonly model: TeamHubModel;
	/** Bumped by the host after every model change; reading it rebuilds the view. */
	readonly rev: Accessor<unknown>;
	/** The terminal's size in cells; omitted in a bare mount. */
	readonly size?: Accessor<{ readonly columns: number; readonly rows: number }>;
	/** Close the Hub outright (the native Close action). */
	onClose(): void;
}

const DEFAULT_SIZE = { columns: 100, rows: 30 } as const;
const SIDEBAR_WIDTH = 36;
const CHROME_ROWS = 12;

/** Keys the Hub handles; true when consumed. `field` is the field it draws itself, when open. */
export function teamHubKey(model: TeamHubModel, key: KeyEvent, field?: UiNode): boolean {
	if (key.kind === "release") return true;
	const id = listKeyId(key);
	const composer = model.composer;
	if (composer) {
		if (id === "escape") {
			model.closeComposer();
			return true;
		}
		if (id === "enter") {
			void model.submitComposer(composer.draft);
			return true;
		}
		if (id === "tab" || id === "shift+tab") {
			model.cycleComposerSender(id === "tab" ? 1 : -1);
			return true;
		}
		if (field) feedField(field, { key }, edit => model.editComposer(edit));
		return true;
	}
	const member = model.member;
	if (member) {
		if (id === "escape") {
			model.cancelMemberInput();
			return true;
		}
		if (id === "enter") {
			void model.submitMember(member.draft);
			return true;
		}
		if (field) feedField(field, { key }, edit => model.editMember(edit));
		return true;
	}
	if (model.filterEditing) {
		if (id === "escape") {
			model.clearFilter();
			return true;
		}
		if (id === "enter") {
			model.commitFilter();
			return true;
		}
		if (field) feedField(field, { key }, edit => model.editFilter(edit));
		return true;
	}

	if (model.selectedEntry?.kind === "task") {
		switch (key.text) {
			case "C":
				void model.runTaskAction("complete");
				return true;
			case "X":
				void model.runTaskAction("reject");
				return true;
			case "L":
				void model.runTaskAction("release");
				return true;
		}
		if (id === "c" || id === "n" || id === "u" || id === "x") {
			const action = { c: "claim", n: "renew", u: "submit", x: "cancel" } as const;
			void model.runTaskAction(action[id]);
			return true;
		}
	}

	switch (id) {
		case "escape":
			model.cancel();
			return true;
		case "tab":
		case "shift+tab":
			model.toggleFocus();
			return true;
		case "left":
		case "h":
			model.focusPane("roster");
			return true;
		case "right":
		case "l":
			model.focusPane("events");
			return true;
		case "j":
		case "down":
			model.moveSelection(1);
			return true;
		case "k":
		case "up":
			model.moveSelection(-1);
			return true;
		case "pageUp":
			model.scrollEvents(5);
			return true;
		case "pageDown":
			model.scrollEvents(-5);
			return true;
		case "enter":
			model.activateSelected();
			return true;
		case "g":
			model.openSharedRoom();
			return true;
		case "m":
			model.openNextPmRoom();
			return true;
		case "s":
			model.openComposer();
			return true;
		case "/":
			model.beginFilter();
			return true;
		case "r":
			void model.reload();
			return true;
		case "a":
			model.openAgentHub();
			return true;
		default:
			return false;
	}
}

function entryLabel(entry: TeamHubSidebarEntry): TspSpan[] {
	if (entry.kind === "label") return [{ s: "dim", t: entry.label }];
	if (entry.kind === "pm") return [{ t: "◆ " }, { s: "strong", t: entry.label }];
	if (entry.kind === "engineer") return [{ t: "· " }, { t: entry.label }];
	if (entry.kind === "task") return [{ s: "accent", t: entry.label }];
	return [{ t: entry.label }];
}

function eventLines(event: TeamHubEvent, width: number): TspSpan[][] {
	const parts = describeTeamHubEvent(event);
	const head = `${parts.time}  ${parts.sender}${parts.reply ? ` ${parts.reply}` : ""}  `;
	const bodyWidth = Math.max(8, width - visibleWidth(head));
	const body = wrapTextWithAnsi(parts.body || "—", bodyWidth);
	return body.map((line, index): TspSpan[] =>
		index === 0
			? [
					{ s: "dim", t: parts.time },
					{ t: "  " },
					{ s: "accent strong", t: parts.sender },
					...(parts.reply ? [{ s: "dim", t: ` ${parts.reply}` }] : []),
					{ t: `  ${line}` },
				]
			: [{ t: `${" ".repeat(visibleWidth(head))}${line}` }],
	);
}

/** The sidebar rows that keep the selection visible in `rows` cells. */
function visibleEntries(
	entries: readonly TeamHubSidebarEntry[],
	selected: string | undefined,
	rows: number,
): TeamHubSidebarEntry[] {
	const limit = Math.max(3, rows);
	if (entries.length <= limit) return [...entries];
	const index = Math.max(
		0,
		entries.findIndex(entry => entry.id === selected),
	);
	const start = Math.max(0, Math.min(index - Math.floor(limit / 2), entries.length - limit));
	return entries.slice(start, start + limit);
}

function roomView(model: TeamHubModel, width: number, rows: number): JSXNode {
	const room = model.selectedRoom;
	if (!room) {
		return (
			<text
				key="empty"
				spans={[
					{
						s: "muted",
						t: model.loading
							? M.teamHubLoading
							: model.snapshot?.rooms.length === 0
								? M.teamHubNoRooms
								: M.teamHubNoticeSelectRoom,
					},
				]}
			/>
		);
	}
	const events = filterTeamHubEvents(orderTeamHubEvents(room.events), model.filter);
	const all = events.flatMap(event => eventLines(event, width));
	const maxStart = Math.max(0, all.length - rows);
	const start = Math.max(0, maxStart - model.eventScroll);
	const shown = all.slice(start, start + rows);
	const kind = teamHubRoomKindLabel(room.room.kind);
	const owner = room.room.kind === "pm" && room.room.pmName ? room.room.pmName : "";
	const members = room.members.length > 0 ? room.members.map(member => member.label).join(", ") : M.teamHubNoMembers;
	return (
		<col key="room" role="zeta.team.hub.room" gap="xs">
			<text
				key="title"
				spans={[
					{ s: "strong accent", t: `#${room.room.name}` },
					{
						s: "dim",
						t: `  ${M.teamHubRoomAnnotationFmt(kind, owner, room.room.memberCount, room.room.lastSeq, 0)}`,
					},
				]}
			/>
			<text key="members" spans={[{ s: "muted", t: members }]} truncate="end" />
			{shown.length === 0 ? (
				<text
					key="no-events"
					spans={[
						{
							s: "muted",
							t: room.events.length === 0 ? M.teamHubNoEvents : M.teamHubNoMatchingEvents,
						},
					]}
				/>
			) : (
				shown.map((spans, index) => (
					<text key={`event:${start + index}`} spans={spans} wrap="none" truncate="end" />
				))
			)}
		</col>
	);
}

function engineerView(engineer: TeamHubEngineer): JSXNode {
	return (
		<col key="engineer" role="zeta.team.hub.engineer" gap="xs">
			<text key="name" spans={[{ s: "strong accent", t: engineer.name }]} />
			<text key="meta" spans={[{ s: "muted", t: M.teamHubEngineerLineFmt(engineer.pmName, engineer.execution) }]} />
			{engineer.worktrees.length === 0 ? (
				<text key="no-worktree" spans={[{ s: "muted", t: M.teamHubNoWorktree }]} />
			) : (
				engineer.worktrees.map(worktree => (
					<col key={`worktree:${worktree.id}`} gap="none">
						<text key="name" spans={[{ s: "strong", t: worktree.kind }, { t: ` ${worktree.name}` }]} />
						<text key="branch" spans={[{ s: "dim", t: M.teamHubWorktreeBranchFmt(worktree.branch) }]} />
						<text key="path" spans={[{ s: "muted", t: worktree.path }]} truncate="end" />
					</col>
				))
			)}
		</col>
	);
}

function taskView(task: TeamHubTask): JSXNode {
	const owner = task.ownerAgentId ?? task.assigneeAgentId ?? M.teamHubUnassigned;
	return (
		<col key="task" role="zeta.team.hub.task" gap="xs">
			<text
				key="title"
				spans={[
					{ s: "strong accent", t: task.taskKey },
					{ s: "dim", t: `  ${task.title}` },
				]}
				wrap="word"
			/>
			<text key="status" spans={[{ s: "muted", t: M.teamHubTaskLineFmt(task.status, owner) }]} />
			{task.leaseExpiresAt !== null ? (
				<text
					key="lease"
					spans={[{ s: "dim", t: M.teamHubTaskLeaseFmt(formatTeamHubTime(task.leaseExpiresAt)) }]}
				/>
			) : null}
			{task.reqIds.length > 0 ? (
				<text key="reqs" spans={[{ s: "dim", t: M.teamHubTaskReqsFmt(task.reqIds.join(", ")) }]} />
			) : null}
			<text key="actions" spans={[{ s: "accent", t: M.teamHubTaskKeyHint }]} wrap="word" />
		</col>
	);
}

function statusLines(model: TeamHubModel): JSXNode {
	const lines: JSXNode[] = [];
	if (model.error) {
		lines.push(
			<text key="status:error" role="zeta.team.hub.error" spans={[{ s: "error", t: model.error }]} wrap="word" />,
		);
	}
	if (model.warning) {
		lines.push(
			<text
				key="status:warning"
				role="zeta.team.hub.warning"
				spans={[{ s: "warning", t: model.warning }]}
				wrap="word"
			/>,
		);
	}
	if (model.notice) {
		lines.push(
			<text
				key="status:notice"
				role="zeta.team.hub.notice"
				spans={[{ s: "warning", t: model.notice }]}
				wrap="word"
			/>,
		);
	}
	if (lines.length === 0 && model.loading) {
		lines.push(
			<text key="status:loading" role="zeta.team.hub.loading" spans={[{ s: "dim", t: M.teamHubLoading }]} />,
		);
	}
	return <>{lines}</>;
}

interface FieldRefs {
	composer(node: UiNode): void;
	member(node: UiNode): void;
}

function fieldView(model: TeamHubModel, rev: Accessor<unknown>, refs: FieldRefs): JSXNode | null {
	if (model.composer) {
		const composer = model.composer;
		const sender = model.selectedRoom?.members[composer.senderIndex]?.label ?? M.teamHubNoMembers;
		return (
			<col key="composer" role="zeta.team.hub.composer" gap="xs">
				<text
					key="target"
					spans={[{ s: "dim", t: M.teamHubComposerTargetFmt(composer.room, sender) }]}
					truncate="end"
				/>
				<col role="zeta.field">
					<editor
						key="input"
						role="zeta.team.hub.composer.input"
						ref={node => refs.composer(node)}
						text={() => (rev(), model.composer?.draft ?? "")}
						cursor={() => (rev(), model.composer?.cursor ?? 0)}
						placeholder={M.teamHubComposerPlaceholder}
						maxLines={4}
						sendable={false}
						onEdit={(edit: TextEdit) => model.editComposer(edit)}
					/>
				</col>
			</col>
		);
	}
	if (model.member) {
		const member = model.member;
		return (
			<col key="member" role="zeta.team.hub.member" gap="xs">
				<text
					key="prompt"
					spans={[
						{
							s: "dim",
							t:
								member.mode === "add"
									? M.teamHubMemberAddFmt(member.room)
									: M.teamHubMemberRemoveFmt(member.room),
						},
					]}
				/>
				<col role="zeta.field">
					<input
						key="input"
						role="zeta.team.hub.member.input"
						ref={node => refs.member(node)}
						text={() => (rev(), model.member?.draft ?? "")}
						cursor={() => (rev(), model.member?.cursor ?? 0)}
						sendable={false}
						onEdit={(edit: TextEdit) => model.editMember(edit)}
					/>
				</col>
			</col>
		);
	}
	return null;
}

function filterView(model: TeamHubModel, rev: Accessor<unknown>, onField: (node: UiNode) => void): JSXNode | null {
	if (!model.filterEditing && model.filter.length === 0) return null;
	return (
		<row key="filter" role="zeta.team.hub.filter" gap="xs" align="center">
			<text key="label" spans={[{ s: "dim", t: M.teamHubFilterPrefix }]} />
			{model.filterEditing ? (
				<col role="zeta.field" grow={1}>
					<input
						key="input"
						role="zeta.team.hub.filter.input"
						ref={node => onField(node)}
						text={() => (rev(), model.filter)}
						cursor={() => (rev(), model.filterCursor)}
						sendable={false}
						onEdit={(edit: TextEdit) => model.editFilter(edit)}
					/>
				</col>
			) : (
				<text key="query" spans={[{ s: "accent", t: model.filter }]} truncate="end" />
			)}
		</row>
	);
}

interface FieldSlots {
	composer?: UiNode;
	member?: UiNode;
	filter?: UiNode;
}

function hubContent(props: TeamHubPanelProps, slots: FieldSlots): JSXNode {
	const { model } = props;
	const size = props.size?.() ?? DEFAULT_SIZE;
	const bodyRows = Math.max(4, size.rows - CHROME_ROWS);
	const bodyWidth = Math.max(24, size.columns - SIDEBAR_WIDTH - 4);
	const snapshot = model.snapshot;
	const entries = visibleEntries(model.entries, model.selectedId, bodyRows);
	const detail = model.detailAgent
		? engineerView(model.detailAgent)
		: model.detailTask
			? taskView(model.detailTask)
			: roomView(model, bodyWidth, bodyRows);
	return (
		<>
			<text
				key="head"
				role="zeta.team.hub.head"
				spans={[
					{ s: "strong accent", t: M.teamHubTitle },
					{ s: "dim", t: snapshot ? ` · ${snapshot.teamName}` : "" },
				]}
			/>
			{statusLines(model)}
			{filterView(model, props.rev, node => {
				slots.filter = node;
			})}
			<row key="split" grow={1} gap="md" min={{ h: 0 }}>
				<col key="sidebar" basis={SIDEBAR_WIDTH} min={{ w: 20 }} role="zeta.team.hub.sidebar">
					<list
						key="entries"
						role="zeta.team.hub.list"
						selected={model.selectedId}
						empty={model.loading ? M.teamHubLoading : model.filter ? M.teamHubNoMatches : M.teamHubNoRooms}
						onSelect={id => void model.select(id)}
						onActivate={id => {
							void (async () => {
								await model.select(id);
								model.activateSelected();
							})();
						}}
					>
						{entries.map(entry => (
							<item
								key={entry.id}
								label={entryLabel(entry)}
								detail={entry.annotation}
								disabled={entry.kind === "label"}
							/>
						))}
					</list>
				</col>
				<col key="body" grow={1} min={{ w: 0 }} role="zeta.team.hub.body" gap="sm">
					{detail}
					{fieldView(model, props.rev, {
						composer: node => {
							slots.composer = node;
						},
						member: node => {
							slots.member = node;
						},
					})}
				</col>
			</row>
			<text key="hint" role="zeta.team.hub.hint" spans={[{ s: "dim", t: M.teamHubKeyHint }]} wrap="word" />
			<row key="actions" role="zeta.actions" align="center" gap="sm">
				<spacer grow={1} />
				<ActionButton id="close" label={M.teamHubClose} keys={["escape"]} />
				<ActionButton id="post" label={M.teamHubPost} keys={["s"]} />
				<ActionButton id="refresh" label={M.teamHubRefresh} keys={["r"]} />
			</row>
		</>
	);
}

export function TeamHubPanel(props: TeamHubPanelProps): JSXNode {
	const { model } = props;
	const slots: FieldSlots = {};
	const field = (): UiNode | undefined =>
		model.composer ? slots.composer : model.member ? slots.member : model.filterEditing ? slots.filter : undefined;
	return (
		<col
			key="hub"
			gap="sm"
			grow={1}
			role="zeta.team.hub"
			onKey={key => teamHubKey(model, key, field())}
			onPaste={(paste: PasteEvent) => {
				const target = field();
				if (!target) return false;
				feedField(target, { paste }, edit => {
					if (model.composer) model.editComposer(edit);
					else if (model.member) model.editMember(edit);
					else model.editFilter(edit);
				});
				return true;
			}}
			onAction={act => {
				if (act === "close") props.onClose();
				else if (act === "refresh") void model.reload();
				else if (act === "post") model.openComposer();
			}}
		>
			{() => {
				props.rev();
				props.size?.();
				return untrack(() => hubContent(props, slots));
			}}
		</col>
	);
}
