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
	readonly status: "running" | "idle" | "parked" | "aborted" | "offline";
	readonly createdAt?: number;
	readonly lastActivityAt?: number;
	readonly activity?: string;
	readonly role?: string;
	readonly generation?: number;
	readonly lifecycle?: "resident" | "ephemeral";
	readonly cli?: "fast" | "good";
	readonly model?: string;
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
}

export interface ActiveTeamRoomRow {
	readonly id: string;
	readonly room: "team" | "mains";
	readonly name: string;
	readonly members: readonly { readonly agentId: string; readonly label: string }[];
	readonly events: readonly ActiveTeamEventRow[];
	readonly lastSeq: number;
	readonly createdAt?: string;
	readonly updatedAt?: string;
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

/** One bounded Team checkout row, summarized for the workspace. */
export interface ActiveTeamRepoRow {
	readonly path: string;
	readonly name: string;
	readonly kind: ActiveTeamRepoKind;
	/** Canonical base repositories stay review-only in `/git`. */
	readonly readOnly: boolean;
	readonly branch: string | null;
	readonly staged: number;
	readonly unstaged: number;
	readonly untracked: number;
	readonly headShortSha: string | null;
	readonly headSubject: string | null;
	readonly error: string | null;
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

export interface ActiveTeamHubSource {
	load(): Promise<ActiveTeamHubSnapshot>;
	/** Optional bounded Team base/worktree catalog; absent when the host has no Team layout. */
	loadRepos?(): Promise<ActiveTeamRepoSnapshot>;
	/** Posts only as the owner captured by this source; the UI cannot impersonate workers. */
	post(body: string, room: "team" | "mains"): Promise<{ readonly seq: number }>;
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
	readonly room?: "team" | "mains";
	readonly repoPath?: string;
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
			annotation: sanitizeText(`${repo.kind} · ${repo.branch ?? "detached"} · ${marker}`).replace(/\s+/g, " "),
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
		matches(`${agent.id} ${agent.label} ${agent.role ?? ""} ${agent.activity ?? ""} ${agent.status}`),
	);
	if (agents.length) rows.push({ id: "agents", kind: "label", label: M.activeTeamHubAgentsLabel });
	for (const agent of agents) {
		rows.push({
			id: `agent:${agent.id}`,
			kind: agent.kind,
			label: sanitizeText(agent.label).replace(/\s+/g, " "),
			agentId: agent.id,
			annotation: sanitizeText(
				[agent.status, agent.role, agent.generation === undefined ? undefined : `g${agent.generation}`, agent.cli]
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
	| { readonly kind: "room"; readonly room: "team" | "mains" }
	| { readonly kind: "observe"; readonly agent: ActiveTeamAgentRow }
	| { readonly kind: "unobservable"; readonly agent: ActiveTeamAgentRow }
	| { readonly kind: "repo"; readonly repo: ActiveTeamRepoRow };

/** Selection, filtering, room timeline, composer and refresh state of the Active Team hub. */
export class ActiveTeamHubModel {
	readonly #deps: ActiveTeamHubDeps;
	#snapshot: ActiveTeamHubSnapshot | undefined;
	#entries: ActiveTeamHubEntry[] = [];
	#selected = "room:team";
	#room: "team" | "mains" = "team";
	#query = "";
	#bodyFocused = false;
	#scroll = 0;
	#drafts = new Map<string, string>();
	/** Caret of each room's draft, a UTF-16 offset into the draft text. */
	#draftCursors = new Map<string, number>();
	#composerOpen = false;
	#error: string | undefined;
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
	get room(): "team" | "mains" {
		return this.#room;
	}
	get query(): string {
		return this.#query;
	}
	get bodyFocused(): boolean {
		return this.#bodyFocused;
	}
	get scroll(): number {
		return this.#scroll;
	}
	get loading(): boolean {
		return this.#loading;
	}
	get error(): string | undefined {
		return this.#error;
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
	draft(room: "team" | "mains" = this.#room): string {
		return this.#drafts.get(room) ?? "";
	}
	/** The caret of `room`'s draft, clamped into the text. */
	draftCursor(room: "team" | "mains" = this.#room): number {
		const text = this.draft(room);
		return Math.max(0, Math.min(this.#draftCursors.get(room) ?? text.length, text.length));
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
					this.#error = undefined;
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
				const snapshot = await load.call(this.#deps.source);
				if (this.#disposed) return;
				this.#repos = snapshot.repos.slice(0, ACTIVE_TEAM_REPO_LIMIT);
				this.#reposTruncated = snapshot.truncated || snapshot.repos.length > this.#repos.length;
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

	/** Explicit refresh (r): rooms plus the repo catalog. */
	async reload(): Promise<void> {
		await Promise.all([this.refresh(), this.loadRepos(true)]);
	}

	/** Move the selection, or scroll the timeline while the body pane is focused. */
	moveSelection(delta: number): void {
		if (this.#bodyFocused) {
			this.#scroll = Math.max(0, this.#scroll - delta);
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
		if (entry.room) this.#room = entry.room;
		this.#bodyFocused = false;
		this.#scroll = 0;
		this.#requestRender();
	}

	/** Open Agent Hub from the Hub; the host closes this surface first. */
	openAgentHub(): void {
		this.#deps.openAgentHub?.();
	}

	scrollBy(delta: number): void {
		this.#scroll = Math.max(0, this.#scroll + delta);
		this.#requestRender();
	}

	togglePane(): void {
		this.#bodyFocused = !this.#bodyFocused;
		this.#requestRender();
	}

	/** Show `room`'s timeline at the top. */
	showRoom(room: "team" | "mains"): void {
		this.#room = room;
		this.#selected = `room:${room}`;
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
	#composeRoom(): "team" | "mains" | undefined {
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
		this.#draftCursors.set(room, this.draftCursor(room));
		this.#requestRender();
		return true;
	}

	/** Remember `value` as the current room's draft, with the caret at `cursor`. */
	setDraft(value: string, cursor = value.length): void {
		this.#drafts.set(this.#room, value);
		this.#draftCursors.set(this.#room, Math.max(0, Math.min(cursor, value.length)));
		this.#requestRender();
	}

	/** Apply a terminal field edit over `[from, to)` to the current room's draft. */
	editDraft(edit: TextEdit): void {
		const text = this.draft();
		if (edit.len !== text.length) return;
		const next = `${text.slice(0, edit.from)}${edit.text}${text.slice(edit.to)}`;
		this.#drafts.set(this.#room, next);
		this.#draftCursors.set(this.#room, Math.max(0, Math.min(edit.cursor, next.length)));
		this.#requestRender();
	}

	/** Close the composer, keeping its draft. */
	cancelCompose(): void {
		this.#composerOpen = false;
		this.#requestRender();
	}

	/** Post `value` to the current room as the captured owner; clears the draft on success. */
	async post(value: string): Promise<boolean> {
		const body = value.trim();
		if (!body || this.#posting) return false;
		this.#posting = true;
		try {
			await this.#deps.source.post(body, this.#room);
			this.#drafts.delete(this.#room);
			this.#draftCursors.delete(this.#room);
			this.#composerOpen = false;
			this.#selected = `room:${this.#room}`;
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

	#rebuild(): void {
		this.#entries = this.#snapshot
			? activeTeamEntries(this.#snapshot, this.#query, this.#repos, ACTIVE_TEAM_REPO_LIMIT, this.#reposTruncated)
			: [];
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
