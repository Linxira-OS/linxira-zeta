/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The live Team workspace: rooms and the main/worker roster on the left, the
 * selected room timeline or agent detail in the centre, and a compact
 * inspector on the right. It is the TUI face of `ActiveTeamHubModel`; the same
 * tree is a native TSP page (`zeta.team.workspace`) in Tern, where the three
 * columns are laid out by the terminal.
 *
 * No agent is invented: every row, status and event comes from the active
 * Team projection. Selecting an agent observes the real session through the
 * host; the transcript itself stays the main conversation, not a copy.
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
import { listKeyId } from "../../../config/keybindings/matchers";
import { M } from "../../../i18n";
import type {
	ActiveTeamAgentRow,
	ActiveTeamEventRow,
	ActiveTeamHubEntry,
	ActiveTeamHubModel,
	ActiveTeamRepoRow,
} from "../../../modes/view-model/overlays/active-team-hub";
import { teamAgentColorToken } from "../../../modes/view-model/overlays/team-agent-colors";
import type { TspSpan } from "@linxiraos/pi-wire";
import { VerticalScrollbar } from "../../components/vertical-scrollbar";
import { ActionButton, feedField } from "./common";
import "../../styles/panels/active-team-workspace";

export interface ActiveTeamWorkspacePanelProps {
	readonly model: ActiveTeamHubModel;
	/** Bumped by the host after every model change; reading it rebuilds the view. */
	readonly rev: Accessor<unknown>;
	/** The terminal's size in cells; omitted in a bare mount. */
	readonly size?: Accessor<{ readonly columns: number; readonly rows: number }>;
	/** Close the workspace outright. */
	onClose(): void;
}

const DEFAULT_SIZE = { columns: 120, rows: 32 } as const;
const SIDEBAR_WIDTH = 30;
const INSPECTOR_WIDTH = 28;
const INSPECTOR_MIN_COLUMNS = 96;
const CHROME_ROWS = 12;

/** Keys the workspace handles; true when consumed. `field` is the composer it draws itself, when open. */
export function activeTeamWorkspaceKey(model: ActiveTeamHubModel, key: KeyEvent, field?: UiNode): boolean {
	if (key.kind === "release") return true;
	const id = listKeyId(key);
	if (model.actionOpen) {
		if (id === "escape") {
			model.cancelAction();
			return true;
		}
		if (id === "enter") {
			void model.submitAction();
			return true;
		}
		if (field) feedField(field, { key }, edit => model.editActionDraft(edit));
		return true;
	}
	if (model.composerOpen) {
		if (model.mentionOpen) {
			if (id === "escape") {
				model.dismissMention();
				return true;
			}
			if (id === "up" || id === "down") {
				model.moveMention(id === "up" ? -1 : 1);
				return true;
			}
			if (id === "tab" || id === "enter") {
				model.acceptMention();
				return true;
			}
		} else {
			if (id === "escape") {
				model.cancelCompose();
				return true;
			}
			if (id === "backspace" && model.draft() === "" && model.mentionTargets.length > 0) {
				model.removeLastMentionTarget();
				return true;
			}
			if (id === "enter") {
				void model.post(model.draft());
				return true;
			}
		}
		if (field) feedField(field, { key }, edit => model.editDraft(edit));
		return true;
	}

	switch (id) {
		case "escape":
			model.cancel();
			return true;
		case "tab":
		case "shift+tab":
			model.togglePane();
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
			model.scrollBy(5);
			return true;
		case "pageDown":
			model.scrollBy(-5);
			return true;
		case "enter":
			void model.activate();
			return true;
		case "g":
			model.showRoom("team");
			return true;
		case "m":
			model.showRoom("mains");
			return true;
		case "l":
			if (model.snapshot?.rooms.some(room => room.room === "leader")) model.showRoom("leader");
			return true;
		case "s":
			model.beginCompose();
			return true;
		case "n":
			model.beginSpawnWorker();
			return true;
		case "t":
			model.beginSpawnWorker("teacher");
			return true;
		case "c":
			model.beginConfigureWorker();
			return true;
		case "r":
			void model.reload();
			return true;
		case "o":
			void model.openSelectedRepo();
			return true;
		case "a":
			model.openAgentHub();
			return true;
		default:
			return false;
	}
}

function entryLabel(entry: ActiveTeamHubEntry): TspSpan[] {
	if (entry.kind === "label") return [{ s: "dim", t: entry.label }];
	if (entry.kind === "main") return [{ s: "accent strong", t: `◆ ${entry.label}` }];
	return [{ s: "muted", t: `· ${entry.label}` }];
}

function statusTone(status: ActiveTeamAgentRow["status"]): "success" | "accent" | "muted" | "error" {
	switch (status) {
		case "running":
			return "success";
		case "idle":
			return "accent";
		case "aborted":
			return "error";
		default:
			return "muted";
	}
}

function timeOf(sentAt: string): string {
	const date = new Date(sentAt);
	return Number.isNaN(date.getTime())
		? sentAt
		: date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/**
 * One room message as a chat bubble: sender and time in the rounded head, the
 * message body inside. Host/IM-authored events read as the user; agent events
 * keep the accent tone. The same node tree is painted by the TUI and sent to
 * Tern as the `zeta.team.workspace.message` TSP card.
 */
function messageBubble(event: ActiveTeamEventRow, ownerId: string | undefined): JSXNode {
	const fromUser = event.senderId === "user";
	const sentAt = timeOf(event.sentAt);
	return (
		<card
			key={`event:${event.seq}`}
			role="zeta.team.workspace.message"
			tone={fromUser ? "user" : "accent"}
			head={`${event.senderName} · ${sentAt}`}
			term={{
				senderId: event.senderId,
				senderName: event.senderName,
				sentAt,
				ownerId,
				colorToken: teamAgentColorToken(event.senderId, ownerId),
			}}
		>
			<text key="body" spans={[{ t: event.body || "—" }]} wrap="word" />
		</card>
	);
}

function agentView(agent: ActiveTeamAgentRow): JSXNode {
	const isTeacher = agent.role === "teacher" || agent.personaId === "teacher";
	return (
		<col key="agent" role="zeta.team.workspace.center" gap="xs">
			<row gap="sm" align="center">
				<text spans={[{ s: "strong accent", t: agent.label }]} />
				<badge text={agent.status} tone={statusTone(agent.status)} />
				{isTeacher ? <badge text="teacher" tone="accent" /> : null}
			</row>
			<text
				spans={[
					{
						s: "muted",
						t: [
							agent.kind,
							agent.role,
							agent.personaId ? `persona:${agent.personaId}` : undefined,
							agent.projectId,
							agent.modules?.length ? agent.modules.join("+") : undefined,
							agent.lease ? `lease:${agent.lease.status}` : undefined,
							agent.generation === undefined ? undefined : `g${agent.generation}`,
							agent.lifecycle,
						]
							.filter(Boolean)
							.join(" · "),
					},
				]}
			/>
			{agent.cli || agent.model || agent.thinking ? (
				<text
					spans={[
						{
							s: "dim",
							t: [agent.cli, agent.model, agent.thinking ? `thinking:${agent.thinking}` : undefined]
								.filter(Boolean)
								.join(" · "),
						},
					]}
					truncate="end"
				/>
			) : null}
			{agent.assignment ? <text spans={[{ s: "muted", t: agent.assignment }]} wrap="word" /> : null}
			{agent.lastSummary ? <text spans={[{ s: "dim", t: `last: ${agent.lastSummary}` }]} wrap="word" /> : null}
			{agent.violations?.length ? (
				<text spans={[{ s: "warning", t: `violations: ${agent.violations.join(", ")}` }]} wrap="word" />
			) : null}
			{agent.queued ? <text spans={[{ s: "warning", t: M.activeTeamHubQueuedFmt(agent.queued) }]} /> : null}
			<text spans={[{ s: "dim", t: M.activeTeamHubObserveHint }]} wrap="word" />
		</col>
	);
}

function repoHead(summary: NonNullable<ActiveTeamRepoRow["summary"]>): string {
	return summary.headShortSha === null
		? M.activeTeamHubRepoNoCommits
		: `${summary.headShortSha} ${summary.headSubject ?? ""}`.trim();
}

function repoView(repo: ActiveTeamRepoRow): JSXNode {
	const marker = repo.readOnly ? M.activeTeamHubRepoReadOnly : M.activeTeamHubRepoActionable;
	const summary = repo.summary;
	return (
		<col key="repo" role="zeta.team.workspace.repo" gap="xs">
			<row gap="sm" align="center">
				<text spans={[{ s: "strong accent", t: repo.name }]} />
				<badge text={repo.kind} tone="accent" />
				<badge text={marker} tone={repo.readOnly ? "muted" : "success"} />
			</row>
			{summary ? (
				<>
					<text
						spans={[
							{
								s: "muted",
								t: `${summary.branch ?? "detached"} · ${M.activeTeamHubRepoStatusFmt(summary.staged, summary.unstaged, summary.untracked)}`,
							},
						]}
					/>
					<text spans={[{ s: "dim", t: repoHead(summary) }]} wrap="word" />
				</>
			) : (
				<text spans={[{ s: "dim", t: M.activeTeamHubRepoLoading }]} />
			)}
			<text spans={[{ s: "muted", t: repo.path }]} truncate="end" />
			{repo.detail ? <text spans={[{ s: "dim", t: repo.detail }]} wrap="word" /> : null}
			{summary?.error ? <text spans={[{ s: "error", t: summary.error }]} wrap="word" /> : null}
			<text spans={[{ s: "dim", t: M.activeTeamHubRepoOpenHint }]} wrap="word" />
		</col>
	);
}

function roomView(model: ActiveTeamHubModel, rows: number): JSXNode {
	const room = model.timeline;
	if (!room) {
		return (
			<col key="room" role="zeta.team.workspace.center" gap="xs">
				<text spans={[{ s: "muted", t: model.loading ? M.teamHubLoading : M.teamHubNoRooms }]} />
			</col>
		);
	}
	const visibleCount = Math.max(1, Math.floor(rows / 3));
	model.setTimelineWindow(room.events.length, visibleCount);
	const scroll = model.scroll;
	const end = Math.max(0, room.events.length - scroll);
	const start = Math.max(0, end - visibleCount);
	const visible = room.events.slice(start, end);
	const overflow = room.events.length > visibleCount;
	const ownerId = model.snapshot?.ownerId;
	return (
		<col key="room" role="zeta.team.workspace.timeline" term={{ model }} gap="xs">
			<row gap="sm" align="center">
				<text spans={[{ s: "strong accent", t: `#${room.name}` }]} />
				<text spans={[{ s: "dim", t: `${room.members.length} · #${room.lastSeq}` }]} />
			</row>
			<text
				key="members"
				spans={[
					{
						s: "muted",
						t:
							room.members.length === 0
								? M.teamHubNoMembers
								: room.members.map(member => member.label).join(", "),
					},
				]}
				truncate="end"
			/>
			{visible.length === 0 ? (
				<text spans={[{ s: "muted", t: M.teamHubNoEvents }]} />
			) : (
				<row key="history" gap="sm" grow={1}>
					<col key="events" gap="xs" grow={1}>
						{visible.map(event => messageBubble(event, ownerId))}
					</col>
					{overflow ? (
						<VerticalScrollbar
							total={room.events.length}
							visible={visibleCount}
							offset={start}
							height={Math.max(1, visibleCount * 3)}
							role="zeta.team.workspace.timeline-scrollbar"
							onScroll={delta => model.scrollBy(-delta)}
							onJump={offset => model.jumpTimelineOffset(offset)}
						/>
					) : null}
				</row>
			)}
		</col>
	);
}

function composerView(
	model: ActiveTeamHubModel,
	rev: Accessor<unknown>,
	onField: (node: UiNode) => void,
): JSXNode | null {
	if (!model.composerOpen) return null;
	const targets = model.mentionTargets;
	const defaultTarget = model.mentionDefaultTarget;
	const recipients =
		targets.length > 0
			? targets.map(member => `@${member.label}`).join(" ")
			: defaultTarget
				? M.activeTeamHubComposerDefaultTargetFmt(defaultTarget.label)
				: M.activeTeamHubComposerDefaultRoom;
	const candidates = model.mentionCandidates;
	return (
		<col key="composer" role="zeta.team.workspace.composer" gap="xs">
			<text
				key="target"
				role="zeta.team.workspace.mention-targets"
				spans={[{ s: "dim", t: `${M.activeTeamHubComposerTargetFmt(model.room)} · ${recipients}` }]}
				truncate="end"
			/>
			{model.mentionOpen ? (
				<col key="mentions" role="zeta.team.workspace.mentions" gap="xs">
					{candidates.map((member, index) => (
						<text
							key={`mention:${member.agentId}`}
							role="zeta.team.workspace.mention"
							spans={[
								{
									s: index === model.mentionSelectedIndex ? "accent strong" : "muted",
									t: `${index === model.mentionSelectedIndex ? "▸" : " "} @${member.label} · ${member.kind}`,
								},
							]}
							truncate="end"
						/>
					))}
				</col>
			) : null}
			<col role="zeta.field">
				<editor
					key="input"
					// `zeta.editor…` is the TSP composer marker: Enter submits instead of typing a newline.
					role="zeta.editor.team-workspace.composer"
					ref={node => onField(node)}
					text={() => (rev(), model.draft())}
					cursor={() => (rev(), model.draftCursor())}
					placeholder={M.teamHubComposerPlaceholder}
					maxLines={4}
					sendable={true}
					onEdit={(edit: TextEdit) => model.editDraft(edit)}
					onSend={(text: string) => void model.post(text)}
				/>
			</col>
			<text
				key="mention-hint"
				role="zeta.team.workspace.mention-hint"
				spans={[{ s: "dim", t: M.activeTeamHubMentionHint }]}
				wrap="word"
			/>
		</col>
	);
}

function actionView(model: ActiveTeamHubModel, rev: Accessor<unknown>, onField: (node: UiNode) => void): JSXNode {
	return (
		<col key="action" role="zeta.team.workspace.action" gap="xs">
			<text spans={[{ s: "strong accent", t: model.actionTitle }]} />
			<text spans={[{ s: "dim", t: model.actionHint }]} wrap="word" />
			<col role="zeta.field">
				<editor
					key="action-input"
					role="zeta.editor.team-workspace.action"
					ref={node => onField(node)}
					text={() => (rev(), model.actionDraft())}
					cursor={() => (rev(), model.actionCursor())}
					placeholder={model.actionPlaceholder}
					maxLines={2}
					sendable={true}
					onEdit={(edit: TextEdit) => model.editActionDraft(edit)}
					onSend={() => void model.submitAction()}
				/>
			</col>
			<text spans={[{ s: "dim", t: M.activeTeamHubActionApplyHint }]} />
		</col>
	);
}

function inspector(model: ActiveTeamHubModel): JSXNode {
	const agent = model.selectedAgent;
	if (agent) {
		const isTeacher = agent.role === "teacher" || agent.personaId === "teacher";
		return (
			<col key="inspector" role="zeta.team.workspace.inspector" gap="xs">
				<text spans={[{ s: "dim", t: M.activeTeamHubInspectorLabel }]} />
				<text spans={[{ s: "strong", t: agent.label }]} truncate="end" />
				<text spans={[{ s: "muted", t: `${agent.kind} · ${agent.status}${isTeacher ? " · teacher" : ""}` }]} />
				{agent.role || agent.personaId ? (
					<text
						spans={[
							{
								s: "muted",
								t: [
									agent.role ? `role:${agent.role}` : undefined,
									agent.personaId ? `persona:${agent.personaId}` : undefined,
								]
									.filter(Boolean)
									.join(" · "),
							},
						]}
						truncate="end"
					/>
				) : null}
				{agent.model || agent.thinking || agent.cli ? (
					<text
						spans={[
							{
								s: "muted",
								t: [
									agent.cli,
									agent.model ? `model:${agent.model}` : undefined,
									agent.thinking ? `thinking:${agent.thinking}` : undefined,
								]
									.filter(Boolean)
									.join(" · "),
							},
						]}
						truncate="end"
					/>
				) : null}
				{agent.activity ? <text spans={[{ s: "dim", t: agent.activity }]} wrap="word" /> : null}
				{agent.lastActivityAt ? (
					<text
						spans={[
							{
								s: "dim",
								t: M.activeTeamHubLastActivityFmt(new Date(agent.lastActivityAt).toLocaleTimeString()),
							},
						]}
					/>
				) : null}
			</col>
		);
	}
	const repo = model.selectedRepo;
	if (repo) {
		const marker = repo.readOnly ? M.activeTeamHubRepoReadOnly : M.activeTeamHubRepoActionable;
		const summary = repo.summary;
		return (
			<col key="inspector" role="zeta.team.workspace.inspector" gap="xs">
				<text spans={[{ s: "dim", t: M.activeTeamHubInspectorLabel }]} />
				<text spans={[{ s: "strong", t: repo.name }]} truncate="end" />
				<text spans={[{ s: "muted", t: `${repo.kind} · ${marker}` }]} />
				<text
					spans={[
						{
							s: "dim",
							t: summary ? `${summary.branch ?? "detached"} · ${repoHead(summary)}` : M.activeTeamHubRepoLoading,
						},
					]}
					wrap="word"
				/>
				<text spans={[{ s: "muted", t: repo.path }]} wrap="word" />
				{repo.detail ? <text spans={[{ s: "dim", t: repo.detail }]} wrap="word" /> : null}
			</col>
		);
	}
	const room = model.timeline;
	return (
		<col key="inspector" role="zeta.team.workspace.inspector" gap="xs">
			<text spans={[{ s: "dim", t: M.activeTeamHubInspectorLabel }]} />
			<text spans={[{ s: "muted", t: M.activeTeamHubMembersLabel }]} />
			{room && room.members.length > 0 ? (
				room.members.map(member => (
					<text key={`member:${member.agentId}`} spans={[{ t: member.label }]} truncate="end" />
				))
			) : (
				<text spans={[{ s: "dim", t: M.teamHubNoMembers }]} />
			)}
			{!room ? <text spans={[{ s: "dim", t: M.activeTeamHubNoAgent }]} /> : null}
		</col>
	);
}

function workspaceContent(
	props: ActiveTeamWorkspacePanelProps,
	slots: { composer?: UiNode; actionField?: UiNode },
): JSXNode {
	const { model } = props;
	const size = props.size?.() ?? DEFAULT_SIZE;
	const rows = Math.max(4, size.rows - CHROME_ROWS);
	const showInspector = size.columns >= INSPECTOR_MIN_COLUMNS;
	const selected = model.selectedAgent;
	const selectedRepo = model.selectedRepo;
	return (
		<>
			<row key="head" gap="sm" align="center">
				<text spans={[{ s: "strong accent", t: M.teamHubTitle }]} />
				{model.snapshot ? <text spans={[{ s: "dim", t: `· ${model.snapshot.label}` }]} /> : null}
				{model.loading ? <text spans={[{ s: "dim", t: M.teamHubLoading }]} /> : null}
			</row>
			{model.notice ? (
				<text role="zeta.team.workspace.notice" spans={[{ s: "success", t: model.notice }]} wrap="word" />
			) : null}
			{model.error ? (
				<text role="zeta.team.workspace.error" spans={[{ s: "error", t: model.error }]} wrap="word" />
			) : null}
			{model.reposError ? (
				<text role="zeta.team.workspace.repos-error" spans={[{ s: "error", t: model.reposError }]} wrap="word" />
			) : null}
			<row key="columns" grow={1} gap="md" min={{ h: 0 }}>
				<col
					key="sidebar"
					basis={SIDEBAR_WIDTH}
					min={{ w: 22 }}
					role="zeta.team.workspace.sidebar"
					term={{ model }}
				>
					{(() => {
						const entries = model.entries;
						const listVisible = Math.max(1, Math.min(Math.max(1, entries.length), rows - 2));
						const selectedIndex = Math.max(
							0,
							entries.findIndex(entry => entry.id === model.selectedId),
						);
						const maxStart = Math.max(0, entries.length - listVisible);
						const start = Math.min(maxStart, Math.max(0, selectedIndex - Math.floor(listVisible / 2)));
						const visibleEntries = entries.slice(start, start + listVisible);
						const overflow = entries.length > listVisible;
						return (
							<row key="sidebar-body" grow={1} gap="xs" min={{ h: 0 }}>
								<col key="sidebar-list" grow={1}>
									<list
										key="entries"
										role="zeta.team.workspace.list"
										selected={model.selectedId}
										empty={model.loading ? M.teamHubLoading : M.teamHubNoRooms}
										onSelect={id => model.select(id)}
										onActivate={id => {
											model.select(id);
											void model.activate();
										}}
									>
										{visibleEntries.map(entry => (
											<item
												key={entry.id}
												label={entryLabel(entry)}
												detail={entry.annotation}
												disabled={entry.kind === "label"}
											/>
										))}
									</list>
								</col>
								{overflow ? (
									<VerticalScrollbar
										total={entries.length}
										visible={listVisible}
										offset={start}
										height={Math.max(1, visibleEntries.length)}
										role="zeta.team.workspace.list-scrollbar"
										onScroll={delta => model.moveSelection(delta > 0 ? 3 : -3)}
									/>
								) : null}
							</row>
						);
					})()}
				</col>
				<col key="center" basis={40} grow={1} min={{ w: 0 }} gap="xs" role="zeta.team.workspace.main">
					{model.actionOpen
						? actionView(model, props.rev, node => {
								slots.actionField = node;
							})
						: selected
							? agentView(selected)
							: selectedRepo
								? repoView(selectedRepo)
								: roomView(model, rows)}
					{model.actionOpen || selected || selectedRepo ? null : <spacer grow={1} />}
					{model.actionOpen || selected || selectedRepo
						? null
						: composerView(model, props.rev, node => {
								slots.composer = node;
							})}
				</col>
				{showInspector ? (
					<col key="inspector" basis={INSPECTOR_WIDTH} min={{ w: 18 }}>
						{inspector(model)}
					</col>
				) : null}
			</row>
			<text
				key="hint"
				role="zeta.team.workspace.hint"
				spans={[{ s: "dim", t: M.activeTeamHubKeyHint }]}
				wrap="word"
			/>
			<row key="actions" role="zeta.actions" align="center" gap="sm">
				<spacer grow={1} />
				<ActionButton id="close" label={M.teamHubClose} keys={["escape"]} />
				<ActionButton id="post" label={M.teamHubPost} keys={["s"]} disabled={model.composeBlockedReason()} />
				<ActionButton
					id="spawn-worker"
					label={M.activeTeamHubSpawnAction}
					keys={["n"]}
					disabled={model.spawnBlockedReason()}
					busy={model.actionBusy && model.actionKind === "spawn"}
				/>
				<ActionButton
					id="configure-worker"
					label={M.activeTeamHubConfigureAction}
					keys={["c"]}
					disabled={model.configureBlockedReason()}
					busy={model.actionBusy && model.actionKind === "configure"}
				/>
				<ActionButton
					id="open-repo"
					label={M.activeTeamHubRepoOpenAction}
					keys={["o"]}
					disabled={model.openRepoBlockedReason()}
				/>
				<ActionButton id="refresh" label={M.teamHubRefresh} keys={["r"]} />
			</row>
		</>
	);
}

export function ActiveTeamWorkspacePanel(props: ActiveTeamWorkspacePanelProps): JSXNode {
	const { model } = props;
	const slots: { composer?: UiNode; actionField?: UiNode } = {};
	return (
		<col
			key="workspace"
			gap="sm"
			grow={1}
			// Unique to this panel: `col|zeta.team.workspace` belongs to the legacy Team workspace painter.
			role="zeta.team.workspace.active"
			onKey={key =>
				activeTeamWorkspaceKey(
					model,
					key,
					model.actionOpen ? slots.actionField : model.composerOpen ? slots.composer : undefined,
				)
			}
			onPaste={(paste: PasteEvent) => {
				const actionTarget = model.actionOpen ? slots.actionField : undefined;
				if (actionTarget) {
					feedField(actionTarget, { paste }, edit => model.editActionDraft(edit));
					return true;
				}
				const target = model.composerOpen ? slots.composer : undefined;
				if (!target) return false;
				feedField(target, { paste }, edit => model.editDraft(edit));
				return true;
			}}
			onAction={act => {
				if (act === "close") props.onClose();
				else if (act === "refresh") void model.reload();
				else if (act === "open-repo") void model.openSelectedRepo();
				else if (act === "spawn-worker") model.beginSpawnWorker();
				else if (act === "configure-worker") model.beginConfigureWorker();
				else if (act === "post") {
					if (model.composerOpen) void model.post(model.draft());
					else model.beginCompose();
				}
			}}
		>
			{() => {
				props.rev();
				props.size?.();
				return untrack(() => workspaceContent(props, slots));
			}}
		</col>
	);
}
