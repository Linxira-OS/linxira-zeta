/**
 * Active Team hub view model: the live Team's rooms, the main and worker
 * roster, the selected room timeline and the composer's draft state.
 *
 * Host projections only. This module knows neither sessions nor coding-agent
 * services; rendering and key decoding live in the host UI.
 */
import type { TextEdit } from "@linxiraos/pi-tui";
import { sanitizeText } from "@linxiraos/pi-utils";
import { M } from "../../../i18n";

/** Host projections only. This module knows neither sessions nor coding-agent services. */
export interface ActiveTeamAgentRow {
	readonly id: string;
	readonly label: string;
	readonly kind: "main" | "worker";
	/** Owning direct parent; absent on the main. Nested descendants never qualify for room mentions. */
	readonly parentId?: string;
	readonly status: "running" | "idle" | "parked" | "aborted" | "offline";
	readonly createdAt?: number;
	readonly lastActivityAt?: number;
	readonly activity?: string;
	readonly role?: string;
	readonly generation?: number;
	readonly lifecycle?: "resident" | "ephemeral";
	/** Team catalog project/module/lease facts (ADR-0128). */
	readonly projectId?: string;
	readonly modules?: readonly string[];
	readonly lease?: {
		readonly projectId: string;
		readonly modules: readonly string[];
		readonly status: "held" | "released" | "violation";
	};
	readonly lastSummary?: string;
	readonly violations?: readonly string[];
	readonly cli?: "fast" | "good";
	readonly model?: string;
	readonly thinking?: string;
	readonly personaId?: string;
	readonly assignment?: string;
	readonly queued?: number;
	/** Registry generation, used by the host to reject a recycled id on focus. */
	readonly registryGeneration?: number;
	readonly canObserve: boolean;
}

export interface ActiveTeamEventRow {
	readonly seq: number;
	readonly sentAt: string;
	readonly senderId: string;
	readonly senderName: string;
	readonly body: string;
	/** Explicit recipients of an internal UI post; absent means the room default. */
	readonly targets?: readonly string[];
}

export interface ActiveTeamRoomRow {
	readonly id: string;
	readonly room: "team" | "mains" | "leader";
	readonly name: string;
	readonly members: readonly { readonly agentId: string; readonly label: string }[];
	readonly events: readonly ActiveTeamEventRow[];
	readonly lastSeq: number;
	readonly createdAt?: string;
	readonly updatedAt?: string;
}

/** One first-level member the Team composer may address with `@`. */
export interface ActiveTeamMentionMember {
	readonly agentId: string;
	readonly label: string;
	readonly kind: "main" | "worker";
}

/**
 * First-level room members: the owning main plus its direct workers. A member
 * is only eligible when the room lists it and the projection still describes
 * it as that main or a direct worker of that main; nested descendants and
 * stale rows never enter the list. The peers room admits registered mains
 * only, so every listed member there is a main.
 */
export function activeTeamMentionMembers(
	snapshot: ActiveTeamHubSnapshot | undefined,
	room: "team" | "mains" | "leader",
): readonly ActiveTeamMentionMember[] {
	if (!snapshot) return [];
	const row = snapshot.rooms.find(candidate => candidate.room === room);
	if (!row) return [];
	const agents = new Map(snapshot.agents.map(agent => [agent.id, agent]));
	const seen = new Set<string>();
	const mains: ActiveTeamMentionMember[] = [];
	const workers: ActiveTeamMentionMember[] = [];
	for (const member of row.members) {
		if (seen.has(member.agentId)) continue;
		const agent = agents.get(member.agentId);
		if (room === "mains" || room === "leader") {
			if (agent && agent.kind !== "main") continue;
			mains.push({ agentId: member.agentId, label: member.label, kind: "main" });
			seen.add(member.agentId);
			continue;
		}
		if (!agent) continue;
		if (agent.kind === "main") {
			mains.push({ agentId: agent.id, label: member.label || agent.label, kind: "main" });
			seen.add(agent.id);
			continue;
		}
		if (agent.kind !== "worker") continue;
		if (agent.parentId !== undefined && agent.parentId !== snapshot.ownerId) continue;
		workers.push({ agentId: agent.id, label: member.label || agent.label, kind: "worker" });
		seen.add(agent.id);
	}
	return [...mains, ...workers];
}

/** Case-insensitive member filter over display name and durable agent id. */
export function filterActiveTeamMentionMembers(
	members: readonly ActiveTeamMentionMember[],
	query: string,
): readonly ActiveTeamMentionMember[] {
	const needle = query.trim().toLowerCase();
	if (!needle) return members;
	return members.filter(
		member => member.label.toLowerCase().includes(needle) || member.agentId.toLowerCase().includes(needle),
	);
}

/** The live `@query` token ending at `caret`, when the draft has one. */
export interface ActiveTeamMentionTrigger {
	/** Offset of the `@` in the draft. */
	readonly start: number;
	/** Text typed after `@` up to the caret; empty right after the trigger. */
	readonly query: string;
}

const MENTION_BOUNDARY = /[\s([{（【「『，,。.;；:：!?！？、]/u;

export function activeTeamMentionTrigger(value: string, caret: number): ActiveTeamMentionTrigger | undefined {
	const end = Math.max(0, Math.min(caret, value.length));
	const before = value.slice(0, end);
	const start = before.lastIndexOf("@");
	if (start < 0) return undefined;
	if (start > 0 && !MENTION_BOUNDARY.test(before[start - 1]!)) return undefined;
	const query = before.slice(start + 1);
	if (/[\s@]/u.test(query)) return undefined;
	return { start, query };
}

/** Replace the live `@query` token with `@label ` and put the caret after it. */
export function applyActiveTeamMention(
	value: string,
	caret: number,
	member: ActiveTeamMentionMember,
): { readonly value: string; readonly caret: number } {
	const trigger = activeTeamMentionTrigger(value, caret);
	if (!trigger) return { value, caret };
	const label = member.label.replace(/\s+/gu, " ").trim() || member.agentId;
	const token = `@${label} `;
	return {
		value: `${value.slice(0, trigger.start)}${token}${value.slice(caret)}`,
		caret: trigger.start + token.length,
	};
}

export interface ActiveTeamHubSnapshot {
	readonly teamKey: string;
	readonly label: string;
	readonly ownerId: string;
	readonly agents: readonly ActiveTeamAgentRow[];
	readonly rooms: readonly ActiveTeamRoomRow[];
	readonly warning?: string;
}

/** Where a Team repository row comes from: a canonical base or a linked worktree. */
export type ActiveTeamRepoKind = "base" | "worktree";

/** A selectable Team checkout; Git facts arrive after discovery. */
export interface ActiveTeamRepoRow {
	readonly path: string;
	readonly name: string;
	readonly kind: ActiveTeamRepoKind;
	/** Canonical base repositories stay review-only in `/git`. */
	readonly readOnly: boolean;
	readonly summary: {
		readonly branch: string | null;
		readonly staged: number;
		readonly unstaged: number;
		readonly untracked: number;
		readonly headShortSha: string | null;
		readonly headSubject: string | null;
		readonly error: string | null;
	} | null;
	/** Extra Team context (worktree task name); never required for selection. */
	readonly detail?: string;
}

/** What a source's bounded Team repository read returned. */
export interface ActiveTeamRepoSnapshot {
	readonly repos: readonly ActiveTeamRepoRow[];
	/** More Team targets exist than the returned cap. */
	readonly truncated: boolean;
}

/** Rows one workspace pane shows before the section reports the remainder. */
export const ACTIVE_TEAM_REPO_LIMIT = 40;

/** Result of a user-initiated first-level worker spawn from the Team Hub. */
export interface ActiveTeamWorkerSpawnResult {
	readonly id: string;
	readonly role: string;
	readonly cli?: string;
	readonly lifecycle?: "resident" | "ephemeral";
	readonly personaId?: string;
	readonly model?: string;
	readonly thinking?: string;
}

/** Result of configuring an existing first-level worker's model/thinking. */
export interface ActiveTeamWorkerConfigureResult {
	readonly id: string;
	readonly model?: string;
	readonly thinking?: string;
	/** True when a live local child session received the change as well as persistence. */
	readonly liveUpdated: boolean;
}

export interface ActiveTeamHubSource {
	load(): Promise<ActiveTeamHubSnapshot>;
	/** Optional Team catalog. Publish selectable targets before reading their Git summaries. */
	loadRepos?(publishTargets: (snapshot: ActiveTeamRepoSnapshot) => void): Promise<ActiveTeamRepoSnapshot>;
	/**
	 * Posts only as the owner captured by this source; the UI cannot impersonate workers.
	 * `targets` is an optional list of first-level member ids; undefined keeps the room default.
	 */
	post(
		body: string,
		room: "team" | "mains" | "leader",
		targets?: readonly string[],
	): Promise<{ readonly seq: number }>;
	/**
	 * Optional user worker controls. Local Team owner sources provide the shared
	 * spawn/configure service; attached read-only mirrors omit them.
	 */
	spawnWorker?(command: string): Promise<ActiveTeamWorkerSpawnResult>;
	configureWorker?(workerId: string, command: string): Promise<ActiveTeamWorkerConfigureResult>;
	subscribe?(listener: () => void): () => void;
}

/** Host hooks of the hub; every one is optional so a headless caller can ignore it. */
export interface ActiveTeamHubDeps {
	readonly source: ActiveTeamHubSource;
	/** Called when the view should close (Escape on the root). */
	readonly onDone?: () => void;
	/** Called after state changes; a reactive host re-renders from its own effect instead. */
	readonly requestRender?: () => void;
	/** Resolves when the observer returns. Host keeps this same Hub mounted and hidden. */
	readonly observeAgent?: (agent: ActiveTeamAgentRow) => Promise<void>;
	readonly openAgentHub?: () => void;
	/** Open the existing `/git` flow for a selected Team base or worktree. */
	readonly openGit?: (repo: ActiveTeamRepoRow) => void | Promise<void>;
	readonly refreshMs?: number;
}

export type ActiveTeamEntryKind = "label" | "room" | "main" | "worker" | "repo";

export interface ActiveTeamHubEntry {
	readonly id: string;
	readonly kind: ActiveTeamEntryKind;
	readonly label: string;
	readonly annotation?: string;
	readonly agentId?: string;
	readonly room?: "team" | "mains" | "leader";
	readonly repoPath?: string;
}

/** Compact dirty markers for a repository row; `+` staged, `~` unstaged, `?` untracked. */
function repoDirtyLabel(summary: NonNullable<ActiveTeamRepoRow["summary"]>): string | undefined {
	const parts: string[] = [];
	if (summary.staged > 0) parts.push(`+${summary.staged}`);
	if (summary.unstaged > 0) parts.push(`~${summary.unstaged}`);
	if (summary.untracked > 0) parts.push(`?${summary.untracked}`);
	return parts.length > 0 ? parts.join(" ") : undefined;
}

function activeTeamWorkerSpawnDetails(result: ActiveTeamWorkerSpawnResult): string {
	return [
		result.role,
		result.lifecycle,
		result.personaId ? `persona:${result.personaId}` : undefined,
		result.model ? `model:${result.model}` : undefined,
		result.thinking ? `thinking:${result.thinking}` : undefined,
	]
		.filter((part): part is string => Boolean(part))
		.join(" · ");
}

function activeTeamWorkerConfigureDetails(result: ActiveTeamWorkerConfigureResult): string {
	return [
		result.model ? `model:${result.model}` : "model unchanged",
		result.thinking ? `thinking:${result.thinking}` : "thinking unchanged",
	].join(" · ");
}

/** The bounded repository section: one row per target plus a cap/truncation label. */
export function activeTeamRepoEntries(
	repos: readonly ActiveTeamRepoRow[],
	limit = ACTIVE_TEAM_REPO_LIMIT,
	truncated = false,
): ActiveTeamHubEntry[] {
	if (repos.length === 0) return [];
	const cap = Math.max(1, Math.floor(limit));
	const shown = repos.slice(0, cap);
	const remaining = repos.length - cap;
	const annotation =
		remaining > 0 ? M.activeTeamHubReposMoreFmt(remaining) : truncated ? M.activeTeamHubReposTruncated : undefined;
	const rows: ActiveTeamHubEntry[] = [
		{
			id: "repos",
			kind: "label",
			label: M.activeTeamHubReposLabel,
			...(annotation === undefined ? {} : { annotation }),
		},
	];
	for (const repo of shown) {
		const marker = repo.readOnly ? M.activeTeamHubRepoReadOnly : M.activeTeamHubRepoActionable;
		rows.push({
			id: `repo:${repo.path}`,
			kind: "repo",
			label: sanitizeText(repo.name).replace(/\s+/g, " "),
			annotation: sanitizeText(
				[
					repo.kind,
					repo.summary ? (repo.summary.branch ?? "detached") : undefined,
					repo.summary ? repoDirtyLabel(repo.summary) : undefined,
					marker,
				]
					.filter(Boolean)
					.join(" · "),
			).replace(/\s+/g, " "),
			repoPath: repo.path,
		});
	}
	return rows;
}

/** The sidebar rows of `snapshot`: rooms first, then agents matching `query`, then Team repos. */
export function activeTeamEntries(
	snapshot: ActiveTeamHubSnapshot,
	query = "",
	repos: readonly ActiveTeamRepoRow[] = [],
	repoLimit = ACTIVE_TEAM_REPO_LIMIT,
	reposTruncated = false,
): ActiveTeamHubEntry[] {
	const filter = query.trim().toLowerCase();
	const matches = (text: string) => !filter || text.toLowerCase().includes(filter);
	const rows: ActiveTeamHubEntry[] = [];
	// Rooms remain reachable while filtering workers: the conversation is a persistent pane.
	rows.push({ id: "rooms", kind: "label", label: M.teamHubRoomsLabel });
	for (const room of snapshot.rooms) {
		rows.push({
			id: `room:${room.room}`,
			kind: "room",
			label: `#${sanitizeText(room.name).replace(/\s+/g, " ")}`,
			room: room.room,
			annotation: M.activeTeamHubRoomAnnotationFmt(room.members.length, room.lastSeq),
		});
	}
	const agents = snapshot.agents.filter(agent =>
		matches(
			`${agent.id} ${agent.label} ${agent.role ?? ""} ${agent.activity ?? ""} ${agent.status} ${agent.personaId ?? ""} ${agent.model ?? ""} ${agent.thinking ?? ""}`,
		),
	);
	if (agents.length) rows.push({ id: "agents", kind: "label", label: M.activeTeamHubAgentsLabel });
	for (const agent of agents) {
		const lease =
			agent.lease === undefined
				? undefined
				: `lease:${agent.lease.projectId}/${agent.lease.modules.join("+") || "(none)"}:${agent.lease.status}`;
		rows.push({
			id: `agent:${agent.id}`,
			kind: agent.kind,
			label: sanitizeText(agent.label).replace(/\s+/g, " "),
			agentId: agent.id,
			annotation: sanitizeText(
				[
					agent.status,
					agent.role,
					agent.personaId ? `persona:${agent.personaId}` : undefined,
					agent.projectId,
					agent.modules?.length ? agent.modules.join("+") : undefined,
					lease,
					agent.generation === undefined ? undefined : `g${agent.generation}`,
					agent.lifecycle,
					agent.lastSummary,
					agent.cli,
					agent.model,
					agent.thinking ? `thinking:${agent.thinking}` : undefined,
				]
					.filter(Boolean)
					.join(" · "),
			).replace(/\s+/g, " "),
		});
	}
	// Repos stay listed while filtering agents, like rooms; the query is a roster filter.
	rows.push(...activeTeamRepoEntries(repos, repoLimit, reposTruncated));
	return rows;
}

/** The selectable row `delta` away from `selected`, wrapping around the section labels. */
export function moveActiveTeamSelection(
	entries: readonly ActiveTeamHubEntry[],
	selected: string | undefined,
	delta: number,
): string | undefined {
	const choices = entries.filter(row => row.kind !== "label");
	if (!choices.length) return undefined;
	const index = choices.findIndex(row => row.id === selected);
	return choices[((index < 0 ? (delta > 0 ? -1 : 0) : index) + delta + choices.length) % choices.length]?.id;
}

/** What activating the selected row does. */
export type ActiveTeamActivation =
	| { readonly kind: "none" }
	| { readonly kind: "room"; readonly room: "team" | "mains" | "leader" }
	| { readonly kind: "observe"; readonly agent: ActiveTeamAgentRow }
	| { readonly kind: "unobservable"; readonly agent: ActiveTeamAgentRow }
	| { readonly kind: "repo"; readonly repo: ActiveTeamRepoRow };

/** Selection, filtering, room timeline, composer and refresh state of the Active Team hub. */
export class ActiveTeamHubModel {
	readonly #deps: ActiveTeamHubDeps;
	#snapshot: ActiveTeamHubSnapshot | undefined;
	#entries: ActiveTeamHubEntry[] = [];
	#selected = "room:team";
	#room: "team" | "mains" | "leader" = "team";
	#query = "";
	#bodyFocused = false;
	#scroll = 0;
	#scrollMax = 0;
	#drafts = new Map<string, string>();
	/** Caret of each room's draft, a UTF-16 offset into the draft text. */
	#draftCursors = new Map<string, number>();
	/** Explicit first-level recipients selected per room; absent means the room default (main). */
	#mentionTargets = new Map<"team" | "mains" | "leader", string[]>();
	/** The live `@query` completion popup, when open. */
	#mention: { start: number; query: string; selected: number } | undefined;
	#composerOpen = false;
	#error: string | undefined;
	#notice: string | undefined;
	#action:
		| { readonly kind: "spawn" }
		| { readonly kind: "configure"; readonly workerId: string; readonly workerLabel: string }
		| undefined;
	#actionDraft = "";
	#actionCursor = 0;
	#actionBusy = false;
	#loading = false;
	#reloadAgain = false;
	#repos: ActiveTeamRepoRow[] = [];
	#reposError: string | undefined;
	#reposTruncated = false;
	#reposLoaded = false;
	#reposLoading = false;
	#reposReady: Promise<void> = Promise.resolve();
	#disposed = false;
	#observing = false;
	#posting = false;
	#timer: NodeJS.Timeout | undefined;
	#unsubscribe: (() => void) | undefined;
	#ready: Promise<void> = Promise.resolve();

	constructor(deps: ActiveTeamHubDeps) {
		this.#deps = deps;
		this.#unsubscribe = deps.source.subscribe?.(() => {
			void this.refresh();
		});
		this.#timer = setInterval(() => {
			void this.refresh();
		}, deps.refreshMs ?? 1000);
		this.#timer.unref?.();
		void this.refresh();
		if (deps.source.loadRepos) void this.loadRepos();
	}

	/** Resolves after the latest database read settles. */
	get ready(): Promise<void> {
		return this.#ready;
	}
	get snapshot(): ActiveTeamHubSnapshot | undefined {
		return this.#snapshot;
	}
	get entries(): readonly ActiveTeamHubEntry[] {
		return this.#entries;
	}
	get selectedId(): string {
		return this.#selected;
	}
	get room(): "team" | "mains" | "leader" {
		return this.#room;
	}
	get query(): string {
		return this.#query;
	}
	get bodyFocused(): boolean {
		return this.#bodyFocused;
	}
	get scroll(): number {
		return Math.min(this.#scroll, this.#scrollMax);
	}
	get loading(): boolean {
		return this.#loading;
	}
	get error(): string | undefined {
		return this.#error;
	}
	/** Success feedback from the last worker action; cleared when a new action starts. */
	get notice(): string | undefined {
		return this.#notice;
	}
	get observing(): boolean {
		return this.#observing;
	}
	get posting(): boolean {
		return this.#posting;
	}
	/** Whether the composer is open for the current room. */
	get composerOpen(): boolean {
		return this.#composerOpen;
	}
	/** Whether the inline worker action prompt is open. */
	get actionOpen(): boolean {
		return this.#action !== undefined;
	}
	get actionKind(): "spawn" | "configure" | undefined {
		return this.#action?.kind;
	}
	get actionBusy(): boolean {
		return this.#actionBusy;
	}
	/** The configured worker id captured when the prompt opened, if any. */
	get actionWorkerId(): string | undefined {
		return this.#action?.kind === "configure" ? this.#action.workerId : undefined;
	}
	get actionTitle(): string {
		if (this.#action?.kind === "configure") {
			return M.activeTeamHubConfigureTitleFmt(this.#action.workerLabel);
		}
		return M.activeTeamHubSpawnTitle;
	}
	get actionHint(): string {
		const action = this.#action;
		if (action?.kind === "configure") {
			const agent = this.#snapshot?.agents.find(row => row.id === action.workerId);
			return M.activeTeamHubConfigureHintFmt(
				agent?.model ?? M.activeTeamHubModelDefault,
				agent?.thinking ?? M.activeTeamHubModelDefault,
			);
		}
		return M.activeTeamHubSpawnHint;
	}
	get actionPlaceholder(): string {
		return this.#action?.kind === "configure" ? M.activeTeamHubConfigurePlaceholder : M.activeTeamHubSpawnPlaceholder;
	}
	/** The selected room's timeline. */
	get timeline(): ActiveTeamRoomRow | undefined {
		const entry = this.#entries.find(row => row.id === this.#selected);
		return this.#snapshot?.rooms.find(row => row.room === (entry?.room ?? this.#room));
	}
	/** The agent the selection names, with its projection. */
	get selectedAgent(): ActiveTeamAgentRow | undefined {
		const entry = this.#entries.find(row => row.id === this.#selected);
		return entry?.agentId ? this.#snapshot?.agents.find(row => row.id === entry.agentId) : undefined;
	}
	/** The Team base/worktree row the selection names. */
	get selectedRepo(): ActiveTeamRepoRow | undefined {
		const entry = this.#entries.find(row => row.id === this.#selected);
		return entry?.repoPath ? this.#repos.find(row => row.path === entry.repoPath) : undefined;
	}
	get repos(): readonly ActiveTeamRepoRow[] {
		return this.#repos;
	}
	get reposError(): string | undefined {
		return this.#reposError;
	}
	/** The draft of the open composer for `room`. */
	draft(room: "team" | "mains" | "leader" = this.#room): string {
		return this.#drafts.get(room) ?? "";
	}
	/** The caret of `room`'s draft, clamped into the text. */
	draftCursor(room: "team" | "mains" | "leader" = this.#room): number {
		const text = this.draft(room);
		return Math.max(0, Math.min(this.#draftCursors.get(room) ?? text.length, text.length));
	}
	/** First-level members of the composer's room, main first. */
	get mentionMembers(): readonly ActiveTeamMentionMember[] {
		return activeTeamMentionMembers(this.#snapshot, this.#room);
	}
	/** Whether the `@` completion popup is open. */
	get mentionOpen(): boolean {
		return this.#mention !== undefined;
	}
	get mentionQuery(): string {
		return this.#mention?.query ?? "";
	}
	/** Candidates matching the live query; empty exactly when the popup is closed. */
	get mentionCandidates(): readonly ActiveTeamMentionMember[] {
		if (!this.#mention) return [];
		return filterActiveTeamMentionMembers(this.mentionMembers, this.#mention.query);
	}
	get mentionSelectedIndex(): number {
		return this.#mention?.selected ?? 0;
	}
	/** Explicit recipients of the current room's draft, in selection order. */
	get mentionTargets(): readonly ActiveTeamMentionMember[] {
		const selected = this.#mentionTargets.get(this.#room) ?? [];
		const byId = new Map(this.mentionMembers.map(member => [member.agentId, member]));
		return selected
			.map(agentId => byId.get(agentId))
			.filter((member): member is ActiveTeamMentionMember => member !== undefined);
	}
	/** The room default recipient (the owning main), used when no member is selected. */
	get mentionDefaultTarget(): ActiveTeamMentionMember | undefined {
		return this.mentionMembers.find(member => member.kind === "main");
	}

	dispose(): void {
		this.#disposed = true;
		clearInterval(this.#timer);
		this.#unsubscribe?.();
	}

	/** Reload the Team projection (coalesced while a read is in flight). */
	refresh(): Promise<void> {
		if (this.#disposed) return Promise.resolve();
		if (this.#loading) {
			this.#reloadAgain = true;
			return this.#ready;
		}
		this.#loading = true;
		this.#ready = (async () => {
			do {
				this.#reloadAgain = false;
				try {
					const snapshot = await this.#deps.source.load();
					if (this.#disposed) return;
					this.#snapshot = snapshot;
					if (!this.#action) this.#error = undefined;
					this.#rebuild();
				} catch (error) {
					this.#error = error instanceof Error ? error.message : String(error);
				}
			} while (this.#reloadAgain && !this.#disposed);
		})().finally(() => {
			this.#loading = false;
			this.#requestRender();
		});
		return this.#ready;
	}

	/** Set the agent filter; rooms always stay listed. */
	setQuery(query: string): void {
		this.#query = query;
		this.#rebuild();
		this.#requestRender();
	}

	/**
	 * Load the bounded Team repository catalog once. `force` re-reads after an
	 * explicit user refresh; the source's Git summary cache still absorbs it
	 * inside its TTL, and the room timer never calls this.
	 */
	loadRepos(force = false): Promise<void> {
		if (this.#disposed) return Promise.resolve();
		const load = this.#deps.source.loadRepos;
		if (!load) {
			this.#reposLoaded = true;
			return Promise.resolve();
		}
		if (this.#reposLoading) return this.#reposReady;
		if (this.#reposLoaded && !force) return this.#reposReady;
		this.#reposLoading = true;
		this.#reposReady = (async () => {
			try {
				const snapshot = await load.call(this.#deps.source, discovered => {
					if (this.#disposed || this.#reposLoaded) return;
					this.#setRepos(discovered);
					this.#rebuild();
					this.#requestRender();
				});
				if (this.#disposed) return;
				this.#setRepos(snapshot);
				this.#reposError = undefined;
				this.#reposLoaded = true;
			} catch (error) {
				this.#reposError = error instanceof Error ? error.message : String(error);
			} finally {
				this.#reposLoading = false;
				this.#rebuild();
				this.#requestRender();
			}
		})();
		return this.#reposReady;
	}

	#setRepos(snapshot: ActiveTeamRepoSnapshot): void {
		this.#repos = snapshot.repos.slice(0, ACTIVE_TEAM_REPO_LIMIT);
		this.#reposTruncated = snapshot.truncated || snapshot.repos.length > this.#repos.length;
	}

	/** Explicit refresh (r): rooms plus the repo catalog. */
	async reload(): Promise<void> {
		await Promise.all([this.refresh(), this.loadRepos(true)]);
	}

	/** Move the selection, or scroll the timeline while the body pane is focused. */
	moveSelection(delta: number): void {
		if (this.#bodyFocused) {
			this.#scroll = Math.max(0, Math.min(this.#scrollMax, this.#scroll - delta));
			this.#requestRender();
		} else {
			const next = moveActiveTeamSelection(this.#entries, this.#selected, delta);
			if (next) this.select(next);
		}
	}

	/** Select a room or agent row; section labels are not selectable. */
	select(id: string): void {
		const entry = this.#entries.find(row => row.id === id);
		if (!entry || entry.kind === "label") return;
		this.#selected = entry.id;
		if (entry.room && entry.room !== this.#room) {
			this.#room = entry.room;
			this.#mention = undefined;
		}
		this.#bodyFocused = false;
		this.#scroll = 0;
		this.#requestRender();
	}

	/** Open Agent Hub from the Hub; the host closes this surface first. */
	openAgentHub(): void {
		this.#deps.openAgentHub?.();
	}

	scrollBy(delta: number): void {
		this.#scroll = Math.max(0, Math.min(this.#scrollMax, this.#scroll + delta));
		this.#requestRender();
	}

	/** Record the visible timeline window so scroll offsets clamp to real overflow. */
	setTimelineWindow(total: number, visible: number): void {
		this.#scrollMax = Math.max(0, total - Math.max(1, Math.floor(visible)));
		if (this.#scroll > this.#scrollMax) this.#scroll = this.#scrollMax;
	}

	/** Jump to a scrollbar offset measured from the top of the timeline. */
	jumpTimelineOffset(offsetFromTop: number): void {
		const top = Math.max(0, Math.min(this.#scrollMax, offsetFromTop));
		this.#scroll = this.#scrollMax - top;
		this.#requestRender();
	}

	togglePane(): void {
		this.#bodyFocused = !this.#bodyFocused;
		this.#requestRender();
	}

	/** Show `room`'s timeline at the top. */
	showRoom(room: "team" | "mains" | "leader"): void {
		this.#room = room;
		this.#selected = `room:${room}`;
		this.#mention = undefined;
		this.#scroll = 0;
		this.#requestRender();
	}

	/**
	 * What Enter on the selection means: an observable agent is observed by the
	 * host, a room row focuses its timeline, others do nothing.
	 */
	activation(): ActiveTeamActivation {
		const entry = this.#entries.find(row => row.id === this.#selected);
		if (entry?.repoPath) {
			const repo = this.#repos.find(row => row.path === entry.repoPath);
			return repo ? { kind: "repo", repo } : { kind: "none" };
		}
		if (entry?.agentId) {
			const agent = this.#snapshot?.agents.find(row => row.id === entry.agentId);
			if (!agent) return { kind: "none" };
			return agent.canObserve && this.#deps.observeAgent
				? { kind: "observe", agent }
				: { kind: "unobservable", agent };
		}
		if (entry?.room) return { kind: "room", room: entry.room };
		return { kind: "none" };
	}

	/** Act on the selection: observe an agent, focus a room, or open `/git` on a repo. */
	async activate(): Promise<void> {
		const activation = this.activation();
		switch (activation.kind) {
			case "observe":
				await this.observe(activation.agent);
				return;
			case "unobservable":
				this.#error = "This agent has no observable session.";
				this.#requestRender();
				return;
			case "room":
				this.#room = activation.room;
				this.#mention = undefined;
				this.#scroll = 0;
				this.#bodyFocused = true;
				this.#requestRender();
				return;
			case "repo":
				await this.openSelectedRepo(activation.repo);
				return;
			default:
				return;
		}
	}

	/** Why the Open `/git` action cannot run; undefined exactly when a repo row is selected. */
	openRepoBlockedReason(): string | undefined {
		return this.selectedRepo ? undefined : M.activeTeamHubRepoSelect;
	}

	/**
	 * Open the selected base/worktree through the host's existing `/git` flow.
	 * Without that host hook the path stays visible and the error names it, so
	 * an embedded TSP surface can still read the target without a fake action.
	 */
	async openSelectedRepo(repo: ActiveTeamRepoRow | undefined = this.selectedRepo): Promise<boolean> {
		if (!repo) {
			this.#error = M.activeTeamHubRepoSelect;
			this.#requestRender();
			return false;
		}
		const open = this.#deps.openGit;
		if (!open) {
			this.#error = M.activeTeamHubRepoNoGitFmt(repo.path);
			this.#requestRender();
			return false;
		}
		try {
			await open(repo);
			return true;
		} catch (error) {
			this.#error = error instanceof Error ? error.message : String(error);
			this.#requestRender();
			return false;
		}
	}

	/** The live room row the selection offers for composing, if any. */
	#composeRoom(): "team" | "mains" | "leader" | undefined {
		const entry = this.#entries.find(row => row.id === this.#selected);
		if (!entry?.room) return undefined;
		return this.#snapshot?.rooms.some(row => row.room === entry.room) ? entry.room : undefined;
	}

	/** Why Post cannot start composing now; undefined exactly when a room row is selected and no composer is open. */
	composeBlockedReason(): string | undefined {
		if (this.#composerOpen) return M.activeTeamHubComposing;
		return this.#composeRoom() === undefined ? M.activeTeamHubSelectRoom : undefined;
	}

	/** Open the composer with the draft remembered for the current room. */
	beginCompose(): boolean {
		const room = this.#composeRoom();
		if (this.#composerOpen || room === undefined) {
			this.#error = this.composeBlockedReason();
			this.#requestRender();
			return false;
		}
		this.#room = room;
		this.#composerOpen = true;
		this.#error = undefined;
		this.#mention = undefined;
		this.#draftCursors.set(room, this.draftCursor(room));
		this.#requestRender();
		return true;
	}

	/** Remember `value` as the current room's draft, with the caret at `cursor`. */
	setDraft(value: string, cursor = value.length): void {
		this.#drafts.set(this.#room, value);
		this.#draftCursors.set(this.#room, Math.max(0, Math.min(cursor, value.length)));
		this.#updateMention();
		this.#requestRender();
	}

	/** Apply a terminal field edit over `[from, to)` to the current room's draft. */
	editDraft(edit: TextEdit): void {
		const text = this.draft();
		if (edit.len !== text.length) return;
		const next = `${text.slice(0, edit.from)}${edit.text}${text.slice(edit.to)}`;
		this.#drafts.set(this.#room, next);
		this.#draftCursors.set(this.#room, Math.max(0, Math.min(edit.cursor, next.length)));
		this.#updateMention();
		this.#requestRender();
	}

	/** Move the `@` completion highlight; wraps over the filtered list. */
	moveMention(delta: number): boolean {
		if (!this.#mention) return false;
		const candidates = this.mentionCandidates;
		if (candidates.length === 0) return false;
		this.#mention.selected =
			(((this.#mention.selected + delta) % candidates.length) + candidates.length) % candidates.length;
		this.#requestRender();
		return true;
	}

	/** Pick one candidate: insert `@label ` and remember the exact recipient. */
	acceptMention(index = this.mentionSelectedIndex): boolean {
		const trigger = this.#mention;
		const member = this.mentionCandidates[index];
		if (!trigger || !member) return false;
		const next = applyActiveTeamMention(this.draft(), this.draftCursor(), member);
		this.#drafts.set(this.#room, next.value);
		this.#draftCursors.set(this.#room, next.caret);
		const selected = this.#mentionTargets.get(this.#room) ?? [];
		if (!selected.includes(member.agentId)) this.#mentionTargets.set(this.#room, [...selected, member.agentId]);
		this.#mention = undefined;
		this.#requestRender();
		return true;
	}

	/** Close the popup without touching the draft or selected recipients. */
	dismissMention(): boolean {
		if (!this.#mention) return false;
		this.#mention = undefined;
		this.#requestRender();
		return true;
	}

	/** Backspace on an empty draft removes the most recently selected recipient. */
	removeLastMentionTarget(): boolean {
		const selected = this.#mentionTargets.get(this.#room);
		if (!selected?.length) return false;
		if (selected.length === 1) this.#mentionTargets.delete(this.#room);
		else this.#mentionTargets.set(this.#room, selected.slice(0, -1));
		this.#requestRender();
		return true;
	}

	/** Close the composer, keeping its draft and recipients. */
	cancelCompose(): void {
		this.#composerOpen = false;
		this.#mention = undefined;
		this.#requestRender();
	}

	/** Post `value` to the current room as the captured owner; clears the draft on success. */
	async post(value: string): Promise<boolean> {
		const body = value.trim();
		if (!body || this.#posting) return false;
		const targets = this.mentionTargets.map(member => member.agentId);
		const room = this.#room;
		this.#posting = true;
		try {
			await this.#deps.source.post(body, room, targets.length > 0 ? targets : undefined);
			this.#drafts.delete(room);
			this.#draftCursors.delete(room);
			this.#mentionTargets.delete(room);
			this.#mention = undefined;
			this.#composerOpen = false;
			this.#selected = `room:${room}`;
			this.#scroll = 0;
			await this.refresh();
			return true;
		} catch (error) {
			this.#error = error instanceof Error ? error.message : String(error);
			return false;
		} finally {
			this.#posting = false;
			this.#requestRender();
		}
	}

	/** The action prompt's draft text (spawn command or configure flags). */
	actionDraft(): string {
		return this.#actionDraft;
	}

	/** The action prompt's caret, clamped into the draft. */
	actionCursor(): number {
		return Math.max(0, Math.min(this.#actionCursor, this.#actionDraft.length));
	}

	/** Why the spawn-worker action cannot run; undefined when the local source supports it. */
	spawnBlockedReason(): string | undefined {
		if (!this.#deps.source.spawnWorker) return M.activeTeamHubWorkerUnavailable;
		if (this.#actionBusy) return M.activeTeamHubWorkerBusy;
		return undefined;
	}

	/** Why the configure-worker action cannot run; undefined on a configurable direct worker. */
	configureBlockedReason(): string | undefined {
		if (!this.#deps.source.configureWorker) return M.activeTeamHubWorkerUnavailable;
		if (this.#actionBusy) return M.activeTeamHubWorkerBusy;
		const agent = this.selectedAgent;
		if (
			!agent ||
			agent.kind !== "worker" ||
			(agent.parentId !== undefined && agent.parentId !== this.#snapshot?.ownerId)
		) {
			return M.activeTeamHubConfigureSelectWorker;
		}
		return undefined;
	}

	/** Open the inline spawn prompt (`initial` lets `t` prefill the teacher role). */
	beginSpawnWorker(initial = ""): boolean {
		const blocked = this.spawnBlockedReason();
		if (blocked) {
			this.#error = blocked;
			this.#requestRender();
			return false;
		}
		this.#composerOpen = false;
		this.#mention = undefined;
		this.#action = { kind: "spawn" };
		this.#actionDraft = initial;
		this.#actionCursor = initial.length;
		this.#error = undefined;
		this.#notice = undefined;
		this.#requestRender();
		return true;
	}

	/** Open the inline configure prompt for the selected direct first-level worker. */
	beginConfigureWorker(): boolean {
		const blocked = this.configureBlockedReason();
		const agent = this.selectedAgent;
		if (blocked || !agent) {
			this.#error = blocked ?? M.activeTeamHubConfigureSelectWorker;
			this.#requestRender();
			return false;
		}
		this.#composerOpen = false;
		this.#mention = undefined;
		this.#action = { kind: "configure", workerId: agent.id, workerLabel: agent.label };
		this.#actionDraft = "";
		this.#actionCursor = 0;
		this.#error = undefined;
		this.#notice = undefined;
		this.#requestRender();
		return true;
	}

	/** Replace the action prompt draft, with the caret at `cursor`. */
	setActionDraft(value: string, cursor = value.length): void {
		if (!this.#action || this.#actionBusy) return;
		this.#actionDraft = value;
		this.#actionCursor = Math.max(0, Math.min(cursor, value.length));
		this.#requestRender();
	}

	/** Apply a terminal field edit over `[from, to)` to the action prompt draft. */
	editActionDraft(edit: TextEdit): void {
		if (!this.#action || this.#actionBusy) return;
		const text = this.#actionDraft;
		if (edit.len !== text.length) return;
		const next = `${text.slice(0, edit.from)}${edit.text}${text.slice(edit.to)}`;
		this.#actionDraft = next;
		this.#actionCursor = Math.max(0, Math.min(edit.cursor, next.length));
		this.#requestRender();
	}

	/** Close the action prompt without applying anything. */
	cancelAction(): boolean {
		if (!this.#action || this.#actionBusy) return false;
		this.#action = undefined;
		this.#actionDraft = "";
		this.#actionCursor = 0;
		this.#error = undefined;
		this.#requestRender();
		return true;
	}

	/** Apply the action prompt through the source's shared worker service. */
	async submitAction(): Promise<boolean> {
		const action = this.#action;
		if (!action || this.#actionBusy) return false;
		const command = this.#actionDraft.trim();
		if (!command) {
			this.#error = action.kind === "spawn" ? M.activeTeamHubSpawnRequired : M.activeTeamHubConfigureRequired;
			this.#requestRender();
			return false;
		}
		this.#actionBusy = true;
		this.#error = undefined;
		this.#requestRender();
		try {
			if (action.kind === "spawn") {
				const spawn = this.#deps.source.spawnWorker;
				if (!spawn) throw new Error(M.activeTeamHubWorkerUnavailable);
				const result = await spawn(command);
				if (this.#disposed) return false;
				this.#closeAction();
				await this.refresh();
				if (this.#disposed) return false;
				const entryId = `agent:${result.id}`;
				if (this.#entries.some(row => row.id === entryId)) this.select(entryId);
				this.#notice = M.activeTeamHubWorkerSpawnedFmt(result.id, activeTeamWorkerSpawnDetails(result));
				return true;
			}
			const configure = this.#deps.source.configureWorker;
			if (!configure) throw new Error(M.activeTeamHubWorkerUnavailable);
			const result = await configure(action.workerId, command);
			if (this.#disposed) return false;
			this.#closeAction();
			await this.refresh();
			if (this.#disposed) return false;
			this.#notice = M.activeTeamHubWorkerConfiguredFmt(
				result.id,
				activeTeamWorkerConfigureDetails(result),
				result.liveUpdated,
			);
			return true;
		} catch (error) {
			if (!this.#disposed) {
				this.#error = error instanceof Error ? error.message : String(error);
			}
			return false;
		} finally {
			this.#actionBusy = false;
			this.#requestRender();
		}
	}

	#closeAction(): void {
		this.#action = undefined;
		this.#actionDraft = "";
		this.#actionCursor = 0;
	}

	/** Escape: leave the body pane, clear the filter, else close the view. */
	cancel(): void {
		if (this.#bodyFocused) this.#bodyFocused = false;
		else if (this.#query) {
			this.#query = "";
			this.#rebuild();
		} else {
			this.#deps.onDone?.();
			return;
		}
		this.#requestRender();
	}

	async observe(agent: ActiveTeamAgentRow): Promise<void> {
		if (!this.#deps.observeAgent) return;
		this.#observing = true;
		try {
			await this.#deps.observeAgent(agent);
		} catch (error) {
			this.#error = error instanceof Error ? error.message : String(error);
		} finally {
			this.#observing = false;
			await this.refresh();
		}
	}

	/** Re-evaluate the `@` token at the caret and open/close the completion popup. */
	#updateMention(): void {
		if (!this.#composerOpen) {
			this.#mention = undefined;
			return;
		}
		const trigger = activeTeamMentionTrigger(this.draft(), this.draftCursor());
		if (!trigger) {
			this.#mention = undefined;
			return;
		}
		const candidates = filterActiveTeamMentionMembers(this.mentionMembers, trigger.query);
		if (candidates.length === 0) {
			this.#mention = undefined;
			return;
		}
		const selected =
			this.#mention && this.#mention.start === trigger.start && this.#mention.query === trigger.query
				? Math.min(this.#mention.selected, candidates.length - 1)
				: 0;
		this.#mention = { start: trigger.start, query: trigger.query, selected };
	}

	/** Drop selected recipients that left the room or stopped being first-level. */
	#pruneMentionTargets(): void {
		for (const room of ["team", "mains", "leader"] as const) {
			const selected = this.#mentionTargets.get(room);
			if (!selected?.length) continue;
			const valid = new Set(activeTeamMentionMembers(this.#snapshot, room).map(member => member.agentId));
			const next = selected.filter(id => valid.has(id));
			if (next.length > 0) this.#mentionTargets.set(room, next);
			else this.#mentionTargets.delete(room);
		}
		if (this.#mention) this.#updateMention();
	}

	#rebuild(): void {
		this.#entries = this.#snapshot
			? activeTeamEntries(this.#snapshot, this.#query, this.#repos, ACTIVE_TEAM_REPO_LIMIT, this.#reposTruncated)
			: [];
		this.#pruneMentionTargets();
		if (!this.#entries.some(row => row.id === this.#selected)) {
			this.#selected =
				this.#entries.find(row => row.kind === "room")?.id ??
				this.#entries.find(row => row.kind !== "label")?.id ??
				"";
		}
	}

	#requestRender(): void {
		if (!this.#disposed) this.#deps.requestRender?.();
	}
}
