/** @jsxImportSource @linxiraos/pi-tui */
/**
 * Resume a session (`/resume`). Tab switches to projects ordered by normalized
 * path (stable as activity arrives), with up to five conversations per path
 * until expanded; conversations inside each path stay newest-first. Search
 * still ranks matches across the full scope. The preview follows selection.
 *
 * Enter resumes; Backspace (on an empty query) asks to delete; F2 renames in
 * a form that takes the sheet's place; Alt+K / Alt+Shift+K pin and unpin.
 */
import * as path from "node:path";
import {
	batch,
	computed,
	effect,
	type JSXNode,
	type KeyEvent,
	onCleanup,
	type Reactive,
	read,
	signal,
	type UiNode,
	tuiText,
	tuiTextFmt,
	untrack,
} from "@linxiraos/pi-tui";
import { formatBytes, formatNumber, formatPercent } from "@linxiraos/pi-utils";
import { currentLanguage, M } from "../../../i18n";
import type { TspPickerAction, TspPickerGroup, TspPickerItem, TspSpan, TspTone } from "@linxiraos/pi-wire";
import { RECENT_CONVERSATION_LIMIT } from "../../../modes/view-model/overlays/resume-tree";
import {
	compareSessionRecency,
	rankSessionSearchMatches,
	type LiveAgentInfo,
	type SessionHistoryMatcher,
	type SessionListing,
	type SessionSelectorEntry,
	type SessionSelectorStatus,
} from "../../../modes/view-model/overlays/session-selector";
import {
	liveAgentActivity,
	liveAgentLiveness,
	livenessGlyph,
	livenessLabel,
	selectorActivity,
	selectorLiveness,
} from "../../../modes/view-model/overlays/session-liveness";
import { compareResumePathKeys } from "../../../resume/order";
import { resumePathKey } from "../../../resume/paths";
import {
	emptyProjectUsageSummary,
	formatProjectUsageCost,
	loadProjectUsage,
	projectStatsFolders,
	type ProjectUsageSummary,
} from "../../../resume/project-usage";
import { tokenHits } from "../../styles/pickers/common";
import {
	sessionModeDetailLabel,
	sessionModeLabel,
	sessionModeTone,
	type SessionsLookTerm,
	type SessionsLookUsage,
} from "../../styles/pickers/sessions";
import { findNode } from "../../styles/panels/common";
import { applyEdit } from "../panels/common";
import { editLine, type LineState } from "../settings/line-edit";
import { pickerAge, pickerDate } from "./format";
import { getKeybindings } from "../../../config/keybindings/keybindings";
import {
	appInterruptKeys,
	matchesAppInterrupt,
	matchesSelectCancel,
	selectKeyId,
} from "../../../config/keybindings/matchers";
import { shortenPath } from "../../../utils/render-utils";
import { OVERLAY_CLOSE_ACTION } from "../../components/actions";
import { replaceTabs } from "../../../utils/text-width";
import { actionKbd, confirmKbd, formatKeyHint, formatKeyHints, interruptKbd, kbdOf } from "../../keys/hints";
import { pickerAction } from "./select-sheet";

/** Handle for an embedded SessionSelector whose keys are dispatched by an enclosing page. */
export interface SessionSelectorController {
	onKey?: (key: KeyEvent) => boolean;
}

export interface SessionSelectorProps {
	readonly sessions: readonly SessionSelectorEntry[];
	onSelect(session: SessionSelectorEntry): void;
	onCancel(): void;
	onExit?(): void;
	onDelete?(session: SessionSelectorEntry): Promise<boolean>;
	onStop?(session: SessionSelectorEntry): Promise<void | boolean> | void | boolean;
	onRename?(session: SessionSelectorEntry, title: string): Promise<string | undefined>;
	onSetPinned?(session: SessionSelectorEntry, pinned: boolean): Promise<void>;
	/** Re-list the visible scope while the picker stays open (live running status). */
	loadLive?(scope: "folder" | "all"): Promise<readonly SessionSelectorEntry[]>;
	/** Cross-host sessions known when the picker opened (used by the live roster). */
	readonly liveSessions?: readonly SessionSelectorEntry[];
	/** Live agents from mesh/host peers known when the picker opened. */
	readonly liveAgents?: readonly LiveAgentInfo[];
	/** Refresh the cross-host live roster on demand. */
	loadLiveRoster?(): Promise<{ sessions: readonly SessionSelectorEntry[]; agents?: readonly LiveAgentInfo[] }>;
	/** Every project's sessions (Tab); absent: no scope switch. */
	loadAllSessions?(): Promise<SessionListing>;
	/** Initial scope when opened from a specific entry (e.g. the tab strip `+` opens all projects). */
	readonly initialScope?: "folder" | "all";
	/** Recent sessions shown per project before expanding (default: resume.recentCount / legacy limit). */
	readonly recentLimit?: number;
	/** The complete folder listing replacing the preliminary `sessions` once it settles. */
	readonly completeSessions?: Promise<readonly SessionSelectorEntry[]>;
	/** Session ids whose recorded prompts match a query (prompt history), merged into the ranking. */
	readonly historyMatcher?: SessionHistoryMatcher;
	readonly currentSessionPath?: string;
	readonly pinnedIds?: ReadonlySet<string>;
	/** The folder named in the search placeholder (default: the project directory's name). */
	readonly scopeLabel?: string;
	/** Heading in place of `Resume Session (…)` (an import picker's). */
	readonly title?: string;
	/** Always show each session's folder (default: only across folders). */
	readonly showCwd?: boolean;
	readonly projectName?: string;
	/** Terminal rows: the list's row budget, and how far Page Up/Down jump. */
	readonly terminalRows?: Reactive<number>;
	/** Stretch the terminal frame to `terminalRows`, its key hints pinned at the bottom (the fullscreen picker). */
	readonly fillHeight?: boolean;
	/** The picker is the whole program (`zetacode --resume`): Tern draws it filling the screen, not as a sheet. */
	readonly standalone?: boolean;
	/** Hosted inline in a page tab: Tern draws it in the page's main instead of hoisting it as a sheet. */
	readonly embedded?: boolean;
	/** Host lock while a picked session resumes (input is ignored). */
	readonly locked?: () => boolean;
	/** Clock of ages (default `Date.now`). */
	now?(): number;
	/** Local midnight of the day groups (default: from `now`). */
	dayStart?(): number;
	/** Override the project usage ledger loader (tests / alternate hosts). */
	projectUsageLoader?(sessions: readonly SessionSelectorEntry[]): Promise<ProjectUsageSummary>;
	/** Canonical project root for scoping usage folders; defaults from session cwds. */
	readonly projectRoot?: string;
	/** Optional parent page that owns the focused keys and delegates them here. */
	readonly controller?: SessionSelectorController;
}

function usageLookFor(summary: ProjectUsageSummary): SessionsLookUsage {
	if (summary.status !== "ready") {
		return { status: summary.status, ...(summary.reason ? { reason: summary.reason } : {}) };
	}
	return {
		status: "ready",
		totalTokens: formatNumber(summary.totalTokens),
		cacheHitRate: formatPercent(summary.cacheHitRate),
		cost: formatProjectUsageCost(summary),
		models: summary.topModels.map(model => ({
			provider: model.provider,
			model: model.model,
			cacheHitRate: formatPercent(model.cacheHitRate),
			share: summary.totalTokens > 0 ? model.totalTokens / summary.totalTokens : 0,
			shareLabel: formatPercent(summary.totalTokens > 0 ? model.totalTokens / summary.totalTokens : 0),
		})),
	};
}

/** Focus the picker or the title field when the rename form takes its place. */
export function sessionSelectorFocus(root: UiNode): UiNode {
	return findNode(root, node => node.kind === "picker" || node.kind === "input") ?? root;
}

const DAY_MS = 86_400_000;
const PREVIEW_EXCERPT_CHARS = 1200;
const PREVIEW_SETTLE_MS = 60;
/** Prompt-history lookups wait for typing to pause (they hit SQLite synchronously). */
const HISTORY_MERGE_DEBOUNCE_MS = 150;
const HISTORY_MERGE_MIN_QUERY = 2;

type SessionRow =
	| { id: string; session: SessionSelectorEntry; group?: { group: string; label: string; count: number } }
	| { id: string; projectKey: string; label: string };

interface DeleteRequest {
	readonly sessions: readonly SessionSelectorEntry[];
	readonly label: string;
}

const SPINNER_FRAMES = ["◐", "◓", "◑", "◒"] as const;

function statusTone(status: SessionSelectorStatus | undefined): TspTone | undefined {
	switch (status) {
		case "complete":
			return "success";
		case "interrupted":
			return "warning";
		case "aborted":
		case "error":
			return "error";
		case "pending":
			return "pending";
		case "running":
			return "success";
		default:
			return undefined;
	}
}

function statusSpan(status: SessionSelectorStatus | undefined, frame = 0): TspSpan | undefined {
	switch (status) {
		case "complete":
			return { t: M.ssStatusDone, s: "success" };
		case "interrupted":
			return { t: M.ssStatusInterrupted, s: "warning" };
		case "aborted":
			return { t: M.ssStatusAborted, s: "muted" };
		case "error":
			return { t: M.ssStatusError, s: "error" };
		case "pending":
			return { t: M.ssStatusPending, s: "accent" };
		case "running":
			return {
				t: `${SPINNER_FRAMES[Math.abs(frame) % SPINNER_FRAMES.length]} ${M.ssStatusRunning}`,
				s: "success",
			};
		default:
			return undefined;
	}
}

function firstDisplayedMessage(session: SessionSelectorEntry): string {
	if (session.firstMessage === "(no messages)" && !session.allMessagesText.startsWith(session.firstMessage)) return "";
	return session.firstMessage;
}

const HAS_HAN = /[\u3400-\u9fff]/;

/** The title shown in Chinese UI: a Chinese first request beats an English generated title. */
export function sessionLabel(session: SessionSelectorEntry): string {
	const title = session.title?.trim();
	const first = firstDisplayedMessage(session).replace(/\s+/g, " ").trim();
	if (currentLanguage() === "zh" && title && first && !HAS_HAN.test(title) && HAS_HAN.test(first)) return first;
	return title || first || M.ssUntitled;
}

/** Query edits that delete backward: a session-delete key that is one of these edits a typed query. */
const SEARCH_BACKWARD_DELETE = [
	"tui.editor.deleteCharBackward",
	"tui.editor.deleteWordBackward",
	"tui.editor.deleteToLineStart",
] as const;

/** A folder as dim-prefix / strong-tail path spans. */
function cwdSpans(cwd: string): TspSpan[] {
	const cut = cwd.lastIndexOf("/") + 1;
	return cut > 0 && cut < cwd.length
		? [
				{ t: cwd.slice(0, cut), s: "path dim" },
				{ t: cwd.slice(cut), s: "path" },
			]
		: [{ t: cwd, s: "path" }];
}

function dayGroup(modified: number, startOfToday: number): { id: string; label: string } {
	if (modified >= startOfToday) return { id: "today", label: M.ssToday };
	if (modified >= startOfToday - DAY_MS) return { id: "yesterday", label: M.ssYesterday };
	if (modified >= startOfToday - 6 * DAY_MS) return { id: "week", label: M.ssThisWeek };
	return { id: "earlier", label: M.ssEarlier };
}

const dirname = (file: string): string => file.slice(0, Math.max(0, file.lastIndexOf("/")));

export function SessionSelector(props: SessionSelectorProps): JSXNode {
	const now = (): number => props.now?.() ?? Date.now();
	const titles = signal(new Map<string, string>());
	const deleted = signal(new Set<string>());
	const pins = signal<ReadonlySet<string>>(props.pinnedIds ?? new Set());
	const scope = signal<"folder" | "all">(props.initialScope === "all" && props.loadAllSessions ? "all" : "folder");
	const recentLimit = (): number => Math.max(1, Math.floor(props.recentLimit ?? RECENT_CONVERSATION_LIMIT));
	const global = signal<readonly SessionSelectorEntry[] | undefined>(undefined);
	const message = signal<{ kind: "loading" | "error"; text: string } | undefined>(undefined);
	const errorOpen = signal(false);
	const confirmDelete = signal<DeleteRequest | undefined>(undefined);
	/** The delete question's highlighted answer in the terminal (`Yes` first). */
	const deleteAnswer = signal<"yes" | "no">("yes");
	const rename = signal<{ session: SessionSelectorEntry; line: LineState } | undefined>(undefined);
	const liveOpen = signal(false);
	const stopConfirm = signal<SessionSelectorEntry | undefined>(undefined);
	const liveSessions = signal<readonly SessionSelectorEntry[]>(props.liveSessions ?? props.sessions);
	const liveAgents = signal<readonly LiveAgentInfo[]>(props.liveAgents ?? []);
	const liveLoading = signal(false);
	const search = signal<LineState>({ text: "", cursor: 0 });
	const spinFrame = signal(0);
	const folderSessions = signal<readonly SessionSelectorEntry[]>(props.sessions);
	const expandedProjects = signal<ReadonlySet<string>>(new Set());
	const projectKeys = new Map<string, string>();
	/** Prompt-history matches of `query` (the search they answered). */
	const history = signal<{ query: string; ids: string[] } | undefined>(undefined);
	let historyTimer: Timer | undefined;
	onCleanup(() => clearTimeout(historyTimer));
	let alive = true;
	onCleanup(() => {
		alive = false;
	});
	/** Swaps a listing's full scan into `target` when it settles, unless the picker closed first. */
	const adoptComplete = (
		complete: Promise<readonly SessionSelectorEntry[]> | undefined,
		target: (sessions: readonly SessionSelectorEntry[]) => void,
	): void => {
		void complete?.then(
			sessions => {
				if (alive) target(sessions);
			},
			() => {},
		);
	};
	adoptComplete(props.completeSessions, sessions => folderSessions.set(sessions));

	/** Project-scope usage strip: loaded lazily for the folder scope only, never across all projects. */
	const projectUsage = signal<ProjectUsageSummary | undefined>(undefined);
	const usageKey = computed(() => {
		if (scope() !== "folder") return "";
		const sessions = folderSessions();
		if (!props.projectUsageLoader && projectStatsFolders(sessions).length === 0) return "";
		return sessions
			.map(session => `${session.path}\0${session.cwd}`)
			.sort()
			.join("\n");
	});
	let usageRequest = 0;
	let usageRetry: Timer | undefined;
	onCleanup(() => clearTimeout(usageRetry));
	const refreshUsage = (request: number, load: () => Promise<ProjectUsageSummary>): void => {
		void load().then(
			summary => {
				if (!alive || request !== usageRequest) return;
				projectUsage.set(summary);
				if (summary.status === "indexing") {
					clearTimeout(usageRetry);
					usageRetry = setTimeout(() => {
						if (alive && request === usageRequest) refreshUsage(request, load);
					}, 1200);
					(usageRetry as { unref?: () => void }).unref?.();
				}
			},
			() => {
				if (!alive || request !== usageRequest) return;
				projectUsage.set(emptyProjectUsageSummary("unavailable"));
			},
		);
	};
	effect(() => {
		const key = usageKey();
		const request = ++usageRequest;
		clearTimeout(usageRetry);
		if (!key) {
			projectUsage.set(undefined);
			return;
		}
		const sessions = untrack(() => folderSessions());
		projectUsage.set(emptyProjectUsageSummary("indexing"));
		const loader = props.projectUsageLoader;
		const load = (): Promise<ProjectUsageSummary> =>
			loader
				? loader(sessions)
				: loadProjectUsage({
						sessions: sessions.map(session => ({ path: session.path, cwd: session.cwd })),
						projectRoot: props.projectRoot,
					});
		refreshUsage(request, load);
	});
	const usageLook = (): SessionsLookUsage | undefined => {
		const summary = scope() === "folder" ? projectUsage() : undefined;
		return summary ? usageLookFor(summary) : undefined;
	};
	const usageRowCount = (): number => {
		const look = usageLook();
		if (!look) return 0;
		return look.status === "ready" && look.models.length > 0 ? 1 + look.models.length : 1;
	};

	const withEdits = (list: readonly SessionSelectorEntry[]): SessionSelectorEntry[] =>
		list
			.filter(session => !deleted().has(session.path))
			.map(session => {
				const title = titles().get(session.path);
				return title === undefined ? session : { ...session, title };
			});
	const all = computed(() => withEdits(scope() === "all" ? (global() ?? []) : folderSessions()));
	const showCwd = (): boolean =>
		props.showCwd === true || scope() === "all" || new Set(folderSessions().map(s => dirname(s.path))).size > 1;
	const pinnedFirst = (list: readonly SessionSelectorEntry[]): SessionSelectorEntry[] => {
		const pinned = list.filter(session => pins().has(session.id));
		return pinned.length > 0 ? [...pinned, ...list.filter(session => !pins().has(session.id))] : [...list];
	};
	const tokens = computed(() => search().text.trim().toLowerCase().split(/\s+/).filter(Boolean));
	const browseProjects = () => scope() === "all" && tokens().length === 0;
	const projects = computed(() => {
		if (!browseProjects()) return undefined;
		const groups = new Map<string, { label: string; sessions: SessionSelectorEntry[] }>();
		for (const session of all().toSorted(compareSessionRecency)) {
			const cwd = session.cwd || path.dirname(session.path);
			let key = projectKeys.get(cwd);
			if (key === undefined) {
				key = resumePathKey(cwd);
				projectKeys.set(cwd, key);
			}
			const group = groups.get(key);
			if (group) group.sessions.push(session);
			else groups.set(key, { label: shortenPath(cwd), sessions: [session] });
		}
		// Project groups keep their order as activity lands (stable normalized
		// path order); only the conversations inside each group follow recency.
		return new Map([...groups].sort(([a], [b]) => compareResumePathKeys(a, b)));
	});
	const visible = computed<SessionRow[]>(() => {
		const groups = projects();
		if (groups) {
			const expanded = expandedProjects();
			const rows: SessionRow[] = [];
			for (const [key, { label, sessions }] of groups) {
				const count = sessions.length;
				const shown = expanded.has(key) ? count : Math.min(count, recentLimit());
				for (let i = 0; i < shown; i++) {
					const session = sessions[i]!;
					rows.push({
						id: session.path,
						session,
						...(i === 0 ? { group: { group: `project:${key}`, label, count } } : {}),
					});
				}
				if (shown < count) {
					rows.push({
						id: `resume:more:${key}`,
						projectKey: key,
						label: tuiTextFmt("resumeShowMoreFmt", "Show more (%d)", count - shown),
					});
				}
			}
			return rows;
		}
		const list = all();
		if (tokens().length === 0) return pinnedFirst(list).map(session => ({ id: session.path, session }));
		const found = history();
		const historyIds = found && found.query === search().text.trim() ? found.ids : [];
		const matches = rankSessionSearchMatches([...list], search().text, historyIds);
		return (scope() === "all" ? matches : pinnedFirst(matches)).map(session => ({ id: session.path, session }));
	});
	/** Live-refresh the rows while the overlay is open so running status updates. */
	let liveRefreshing = false;
	const refreshLive = async (): Promise<void> => {
		const load = props.loadLive;
		if (!load || liveRefreshing || !alive) return;
		const requested = scope();
		liveRefreshing = true;
		try {
			const next = await load(requested);
			if (!alive) return;
			if (requested === "folder") folderSessions.set(next);
			else global.set(next);
		} catch {
			// Keep the last good listing if a live poll fails transiently.
		} finally {
			liveRefreshing = false;
		}
	};
	let liveTimer: Timer | undefined;
	if (props.loadLive) {
		liveTimer = setInterval(() => {
			void refreshLive();
		}, 1000);
		(liveTimer as { unref?: () => void }).unref?.();
		onCleanup(() => clearInterval(liveTimer));
	}
	let spinTimer: Timer | undefined;
	if (props.loadLive || props.sessions.some(session => selectorActivity(session) === "running")) {
		spinTimer = setInterval(() => {
			if (!alive) return;
			if (visible().some(row => "session" in row && selectorActivity(row.session) === "running")) {
				spinFrame.set((spinFrame() + 1) % SPINNER_FRAMES.length);
			}
		}, 120);
		(spinTimer as { unref?: () => void }).unref?.();
		onCleanup(() => clearInterval(spinTimer));
	}

	/** Look the query up in prompt history once typing pauses. */
	const scheduleHistory = (query: string): void => {
		clearTimeout(historyTimer);
		const matcher = props.historyMatcher;
		const trimmed = query.trim();
		if (!matcher || trimmed.length < HISTORY_MERGE_MIN_QUERY) return;
		historyTimer = setTimeout(() => {
			if (search().text.trim() !== trimmed) return;
			const ids = matcher(trimmed);
			if (ids.length > 0) history.set({ query: trimmed, ids });
		}, HISTORY_MERGE_DEBOUNCE_MS);
	};
	const selectedPath = signal<string | null>(null);
	const pickCurrent = (): void => {
		if (scope() === "all") {
			// Follow the leading row as the complete listing arrives until the user moves.
			selectedPath.set(null);
			return;
		}
		const list = visible();
		const current = list.find(row => row.id === props.currentSessionPath);
		selectedPath.set((current ?? list[0])?.id ?? null);
	};
	pickCurrent();
	/** The selection, clamped onto a visible session. */
	const selectedIndex = computed(() => {
		const list = visible();
		const at = list.findIndex(row => row.id === selectedPath());
		return at >= 0 ? at : list.length > 0 ? 0 : -1;
	});
	const selectedRow = () => visible()[selectedIndex()];
	const selected = (): SessionSelectorEntry | undefined => {
		const row = selectedRow();
		return row && "session" in row ? row.session : undefined;
	};

	// The preview follows the selection once it rests (the first selection shows at once).
	const previewed = signal<SessionSelectorEntry | undefined>(selected());
	let settle: Timer | undefined;
	onCleanup(() => clearTimeout(settle));
	const followPreview = (): void => {
		clearTimeout(settle);
		settle = setTimeout(() => previewed.set(selected()), PREVIEW_SETTLE_MS);
	};
	const selectAt = (index: number): void => {
		const target = visible()[index];
		if (!target) return;
		// The user picked a row: a late history merge must not reorder the list under it.
		clearTimeout(historyTimer);
		if (target.id === selectedPath()) return;
		selectedPath.set(target.id);
		followPreview();
	};
	const move = (delta: number): void => {
		const list = visible();
		if (list.length === 0) return;
		selectAt(Math.max(0, Math.min(list.length - 1, selectedIndex() + delta)));
	};
	const terminalRows = (): number => read(props.terminalRows) ?? 40;
	/** Rows the session list may take: the frame, the search field, the hints, usage strip and one spare row come off the terminal. */
	const lineBudget = (): number => Math.max(8, terminalRows() - 8 - usageRowCount());
	const pageSize = (): number => Math.max(2, Math.floor(lineBudget() / 2));

	const setQuery = (line: LineState): void => {
		const before = tokens().length > 0;
		const changed = line.text !== search().text;
		batch(() => {
			search.set(line);
			if (!changed) return;
			scheduleHistory(line.text);
			if (tokens().length > 0) selectedPath.set(visible()[0]?.id ?? null);
			else if (before) pickCurrent();
		});
		if (changed) followPreview();
	};
	const expand = (row: Extract<SessionRow, { projectKey: string }>): void => {
		const next = projects()?.get(row.projectKey)?.sessions[recentLimit()];
		if (!next) return;
		batch(() => {
			expandedProjects.set(new Set([...expandedProjects(), row.projectKey]));
			selectedPath.set(next.path);
		});
		followPreview();
	};
	const resume = (): void => {
		const row = selectedRow();
		if (!row) return;
		if ("session" in row) props.onSelect(row.session);
		else expand(row);
	};
	const requestDelete = (): void => {
		const session = selected();
		if (!session || !props.onDelete) return;
		batch(() => {
			deleteAnswer.set("yes");
			confirmDelete.set({ sessions: [session], label: sessionLabel(session) });
		});
	};
	const requestProjectDelete = (): void => {
		const session = selected();
		if (!session || !props.onDelete) return;
		const project = session.cwd || dirname(session.path);
		const sessions = all().filter(entry => (entry.cwd || dirname(entry.path)) === project);
		if (sessions.length === 0) return;
		batch(() => {
			deleteAnswer.set("no");
			confirmDelete.set({ sessions, label: shortenPath(project) });
		});
	};
	const doDelete = async (): Promise<void> => {
		const request = confirmDelete();
		if (!request || !props.onDelete) return;
		confirmDelete.set(undefined);
		message.set(undefined);
		const index = selectedIndex();
		const removed = new Set<string>();
		try {
			for (const session of request.sessions) {
				if (await props.onDelete(session)) removed.add(session.path);
			}
		} catch (err) {
			showError(err);
		}
		if (removed.size > 0) {
			batch(() => {
				deleted.set(new Set([...deleted(), ...removed]));
				const list = visible();
				selectedPath.set(list[Math.min(index, list.length - 1)]?.id ?? null);
			});
		}
	};
	const showError = (err: unknown): void =>
		batch(() => {
			message.set({ kind: "error", text: `Error: ${err instanceof Error ? err.message : String(err)}` });
			errorOpen.set(true);
		});
	let stopping = false;
	const stopSession = async (session: SessionSelectorEntry): Promise<void> => {
		if (!props.onStop || stopping) return;
		stopping = true;
		try {
			const result = await props.onStop(session);
			if (result === false) return;
			await refreshLive();
		} catch (err) {
			showError(err);
		} finally {
			stopping = false;
		}
	};
	const stopSelected = async (): Promise<void> => {
		const session = selected();
		if (!session || selectorActivity(session) !== "running" || !props.onStop || stopping) return;
		if ((session.liveClientCount ?? 0) > 1) {
			stopConfirm.set(session);
			return;
		}
		await stopSession(session);
	};
	const requestRename = (): void => {
		const session = selected();
		if (!session || !props.onRename || confirmDelete() || rename()) return;
		const title = session.title ?? "";
		rename.set({ session, line: { text: title, cursor: title.length } });
	};
	const submitRename = async (): Promise<void> => {
		const dialog = rename();
		if (!dialog || !props.onRename) return;
		const value = dialog.line.text.trim();
		if (!value) return;
		const title = await props.onRename(dialog.session, value);
		batch(() => {
			if (title !== undefined) titles.set(new Map(titles()).set(dialog.session.path, title));
			rename.set(undefined);
		});
	};
	const setPinned = async (pinned?: boolean): Promise<void> => {
		const session = selected();
		if (!session || !props.onSetPinned) return;
		const next = pinned ?? !pins().has(session.id);
		// Pin on a pinned session (unpin on an unpinned one) is a no-op, not a toggle.
		if (next === pins().has(session.id)) return;
		// A pin that could not be stored keeps the order and says why.
		try {
			await props.onSetPinned(session, next);
		} catch (err) {
			showError(err);
			return;
		}
		const updated = new Set(pins());
		if (next) updated.add(session.id);
		else updated.delete(session.id);
		pins.set(updated);
	};
	let toggling = false;
	const ensureAllLoaded = async (): Promise<void> => {
		if (global() || !props.loadAllSessions || toggling) return;
		toggling = true;
		message.set({ kind: "loading", text: M.resumeLoading });
		try {
			const listing = await props.loadAllSessions();
			if (listing.complete && listing.sessions.some(session => !session.cwd)) {
				// Index-only rows do not yet have the working directory used to group them.
				global.set(await listing.complete);
			} else {
				global.set(listing.sessions);
				adoptComplete(listing.complete, sessions => {
					global.set(sessions);
					if (scope() === "all") followPreview();
				});
			}
			message.set(undefined);
		} catch (err) {
			showError(err);
		} finally {
			toggling = false;
		}
	};
	const toggleScope = async (): Promise<void> => {
		if (toggling || confirmDelete() || rename()) return;
		if (scope() === "all") {
			batch(() => {
				scope.set("folder");
				pickCurrent();
			});
			followPreview();
			return;
		}
		if (!global()) {
			if (!props.loadAllSessions) return;
			toggling = true;
			message.set({ kind: "loading", text: M.resumeLoading });
			try {
				const listing = await props.loadAllSessions();
				if (listing.complete && listing.sessions.some(session => !session.cwd)) {
					// Index-only rows do not yet have the working directory used to group them.
					global.set(await listing.complete);
				} else {
					global.set(listing.sessions);
					adoptComplete(listing.complete, sessions => {
						global.set(sessions);
						if (scope() === "all") followPreview();
					});
				}
				message.set(undefined);
			} catch (err) {
				toggling = false;
				showError(err);
				return;
			}
			toggling = false;
		}
		batch(() => {
			scope.set("all");
			pickCurrent();
		});
		followPreview();
	};
	// Opening directly into the all-projects scope (e.g. the tab strip `+`) loads it lazily.
	effect(() => {
		if (scope() === "all" && !global()) void ensureAllLoaded();
	});

	const onKey = (key: KeyEvent): boolean => {
		if (key.kind === "release" || props.locked?.()) return true;
		const keybindings = getKeybindings();
		const pendingStop = stopConfirm();
		if (pendingStop) {
			if (matchesAppInterrupt(key, keybindings) || matchesSelectCancel(key, keybindings)) {
				stopConfirm.set(undefined);
			} else if (keybindings.matches(key, "tui.input.submit") || key.text === "S") {
				stopConfirm.set(undefined);
				void stopSession(pendingStop);
			}
			return true;
		}
		if (liveOpen()) {
			if (
				matchesAppInterrupt(key, keybindings) ||
				key.id === "L" ||
				key.id === "l" ||
				key.text?.toLowerCase() === "l"
			) {
				liveOpen.set(false);
			}
			return true;
		}
		errorOpen.set(false);
		const dialog = rename();
		if (dialog) {
			if (matchesSelectCancel(key, keybindings)) rename.set(undefined);
			else if (keybindings.matches(key, "tui.input.submit")) void submitRename();
			else {
				const next = editLine(dialog.line, key);
				if (next) rename.set({ ...dialog, line: next });
			}
			return true;
		}
		if (confirmDelete()) {
			if (matchesSelectCancel(key, keybindings)) confirmDelete.set(undefined);
			else if (keybindings.matches(key, "tui.select.confirm")) {
				if (deleteAnswer() === "yes") void doDelete();
				else confirmDelete.set(undefined);
			} else {
				const id = selectKeyId(key, keybindings);
				if (id === "up" || id === "down") deleteAnswer.set(deleteAnswer() === "yes" ? "no" : "yes");
			}
			return true;
		}
		// A delete key that also deletes backward in the query (Backspace, Ctrl+W, Ctrl+U by
		// default) edits a typed query; it deletes the session once the query is empty.
		if (
			keybindings.matches(key, "app.session.delete") &&
			(search().text.length === 0 || !SEARCH_BACKWARD_DELETE.some(action => keybindings.matches(key, action)))
		) {
			requestDelete();
			return true;
		}
		if (key.text === "D" && search().text.length === 0 && props.onDelete) {
			requestProjectDelete();
			return true;
		}
		if (
			key.text === "S" &&
			search().text.length === 0 &&
			selectorActivity(selected()) === "running" &&
			props.onStop
		) {
			void stopSelected();
			return true;
		}
		if (
			key.text === "L" &&
			search().text.length === 0 &&
			(props.liveSessions || props.liveAgents || props.loadLiveRoster || liveCount() > 0)
		) {
			openLiveRoster();
			return true;
		}
		if (keybindings.matches(key, "app.session.pin")) {
			void setPinned(true);
			return true;
		}
		if (keybindings.matches(key, "app.session.unpin")) {
			void setPinned(false);
			return true;
		}
		if (matchesAppInterrupt(key, keybindings)) {
			props.onCancel();
			return true;
		}
		switch (selectKeyId(key, keybindings)) {
			case "f2":
				requestRename();
				return true;
			case "up":
				move(-1);
				return true;
			case "down":
				move(1);
				return true;
			case "pageUp":
				move(-pageSize());
				return true;
			case "pageDown":
				move(pageSize());
				return true;
			case "enter":
				resume();
				return true;
			case "ctrl+c":
				(props.onExit ?? props.onCancel)();
				return true;
			case "tab":
				if (props.loadAllSessions) void toggleScope();
				return true;
		}
		const next = editLine(search(), key);
		if (next) setQuery(next);
		return true;
	};
	if (props.controller) props.controller.onKey = onKey;
	onCleanup(() => {
		if (props.controller?.onKey === onKey) props.controller.onKey = undefined;
	});

	const parentLabel = (file: string): string => {
		const parent = all().find(s => s.path === file);
		return parent ? sessionLabel(parent) : (file.split("/").pop() ?? file).replace(/\.jsonl$/, "");
	};
	const items = computed<TspPickerItem[]>(() => {
		const at = now();
		const grouped = browseProjects();
		const sessionItem = (session: SessionSelectorEntry): TspPickerItem => {
			const first = firstDisplayedMessage(session).replace(/\s+/g, " ").trim();
			const label = sessionLabel(session);
			const badges: NonNullable<TspPickerItem["badges"]>[number][] = [];
			const liveness = selectorLiveness(session);
			const activity = selectorActivity(session);
			if (liveness) {
				badges.push({
					text: `${livenessGlyph(liveness)} ${livenessLabel(liveness)}`,
					tone: liveness === "live" ? "success" : "muted",
					title: liveness === "live" ? "live" : liveness === "dead" ? "ended" : "unknown",
				});
			}
			badges.push({ text: sessionModeLabel(session.mode), tone: sessionModeTone(session.mode), title: M.ssMode });
			const modeDetail = sessionModeDetailLabel(session.modeDetail);
			if (modeDetail) badges.push({ text: modeDetail, tone: "muted", title: M.ssMode });
			if (session.parentSessionPath)
				badges.push({
					text: M.ssForkLabel,
					title: M.ssForkedFromFmt.replace("%s", parentLabel(session.parentSessionPath)),
				});
			if (session.path === props.currentSessionPath) badges.push({ text: M.resumeCurrentLabel, tone: "accent" });
			if (activity === "running")
				badges.push({
					text: `${SPINNER_FRAMES[spinFrame() % SPINNER_FRAMES.length]} ${M.ssStatusRunning}`,
					tone: "success",
				});
			else if (activity === "waiting") badges.push({ text: `… ${M.ssStatusPending}`, tone: "warning" });
			const when = pickerDate(session.modified.getTime());
			const detailSpans: TspSpan[] = [];
			if (session.model) detailSpans.push({ t: session.model, s: "dim" });
			if (session.cwd) {
				if (detailSpans.length > 0) detailSpans.push({ t: " · ", s: "dim" });
				detailSpans.push(...cwdSpans(session.cwd));
			}
			const detail = detailSpans.length > 0 ? detailSpans : !grouped && label ? first : undefined;
			const dot = statusTone(session.status);
			return {
				id: session.path,
				label,
				...(detail ? { detail } : {}),
				facts: {
					when: pickerAge(session.modified.getTime(), at),
					size: session.size > 0 ? formatBytes(session.size) : "",
				},
				...(dot ? { dot } : {}),
				...(pins().has(session.id) ? { icon: "pin" } : {}),
				...(badges.length > 0 ? { badges } : {}),
				title: (grouped || session.cwd) && first ? `${first}\n${when}` : when,
			};
		};
		if (!grouped) return all().map(sessionItem);
		return visible().map(row =>
			"session" in row
				? sessionItem(row.session)
				: { id: row.id, label: row.label, role: "zeta.resume.more", icon: "chev", tone: "accent" },
		);
	});
	const order = computed<(string | TspPickerGroup)[]>(() => {
		const list = visible();
		if (browseProjects()) {
			const out: (string | TspPickerGroup)[] = [];
			for (const row of list) {
				if ("session" in row && row.group) out.push(row.group);
				out.push(row.id);
			}
			return out;
		}
		if (tokens().length > 0) return list.map(row => row.id);
		const start = props.dayStart?.() ?? new Date(new Date(now()).toDateString()).getTime();
		const groups = list.flatMap(row =>
			"session" in row
				? [
						pins().has(row.session.id)
							? { id: "pinned", label: "Pinned" }
							: dayGroup(row.session.modified.getTime(), start),
					]
				: [],
		);
		const out: (string | TspPickerGroup)[] = [];
		for (let i = 0; i < list.length; i++) {
			const group = groups[i]!;
			if (i === 0 || groups[i - 1]!.id !== group.id) {
				let count = 1;
				while (i + count < list.length && groups[i + count]!.id === group.id) count++;
				out.push({ group: `${group.id}-${i}`, label: group.label, count });
			}
			out.push(list[i]!.id);
		}
		return out;
	});
	const hits = (): Record<string, [number, number][]> | undefined => {
		if (tokens().length === 0) return undefined;
		let out: Record<string, [number, number][]> | undefined;
		const labels = new Map(items().map(item => [item.id, typeof item.label === "string" ? item.label : ""]));
		for (const row of visible()) {
			const ranges = tokenHits(labels.get(row.id) ?? "", tokens());
			if (ranges.length > 0) (out ??= {})[row.id] = ranges;
		}
		return out;
	};
	const liveRoster = computed(() => {
		const rows: { id: string; glyph: string; text: string; detail: string }[] = [];
		for (const session of liveSessions()) {
			if (selectorLiveness(session) !== "live") continue;
			const activity = selectorActivity(session);
			rows.push({
				id: `session:${session.id}`,
				glyph: "●",
				text: sessionLabel(session),
				detail: [activity, session.liveSource, session.cwd].filter(Boolean).join(" · "),
			});
		}
		for (const agent of liveAgents()) {
			if (liveAgentLiveness(agent) !== "live") continue;
			const activity = liveAgentActivity(agent);
			rows.push({
				id: `agent:${agent.address}`,
				glyph: "●",
				text: agent.id,
				detail: [agent.role, activity, agent.local ? "local" : "mesh", agent.workspaceAlias ?? agent.workspaceId]
					.filter(Boolean)
					.join(" · "),
			});
		}
		return rows;
	});
	const liveCount = computed(() => liveRoster().length);
	const openLiveRoster = (): void => {
		liveOpen.set(true);
		const load = props.loadLiveRoster;
		if (!load) return;
		liveLoading.set(true);
		void load()
			.then(
				next => {
					if (!alive) return;
					liveSessions.set(next.sessions);
					liveAgents.set(next.agents ?? []);
				},
				() => {},
			)
			.finally(() => {
				if (alive) liveLoading.set(false);
			});
	};
	const liveRosterCard = (): JSXNode => (
		<card
			head={`● ${liveCount()} live`}
			role="zeta.overlay.live-roster"
			closeAction={OVERLAY_CLOSE_ACTION}
			onAction={handleAction}
			onKey={onKey}
		>
			<col gap="sm" role="zeta.live.roster">
				{liveLoading() ? <text role="zeta.live.loading" text="Loading live roster…" /> : null}
				{liveRoster().length === 0 ? (
					<text role="zeta.live.empty" text="No live agents or sessions" />
				) : (
					liveRoster().map(entry => (
						<text
							key={entry.id}
							role="zeta.live.entry"
							spans={[
								{ t: `${entry.glyph} `, s: "success" },
								{ t: entry.text, s: "strong" },
								...(entry.detail ? [{ t: ` · ${entry.detail}`, s: "muted" as const }] : []),
							]}
						/>
					))
				)}
				<row key="hints" gap="md" role="zeta.overlay.hints" wrap={true}>
					<row align="center" actions={{ click: "close" }}>
						<text spans={[{ t: "Esc / L close", s: "muted" }]} />
					</row>
				</row>
			</col>
		</card>
	);
	const actions = (): TspPickerAction[] => {
		const row = selectedRow();
		const more = row && "projectKey" in row;
		const out = [pickerAction("resume", more ? row.label : M.ssResumeAction, confirmKbd(), { primary: true })];
		const session = selected();
		const [deleteKey] = getKeybindings().keysFor("app.session.delete");
		if (!more && selectorActivity(session) === "running" && props.onStop) {
			out.push(pickerAction("stop", M.ssStopAction, "S"));
		}
		if (props.liveSessions || props.liveAgents || props.loadLiveRoster || liveCount() > 0) {
			out.push(pickerAction("live", `● ${liveCount()} live`, "L"));
		}
		if (!more && props.onDelete && deleteKey) {
			out.push(pickerAction("delete", M.resumeDeletePermanent, kbdOf(deleteKey)));
			out.push(pickerAction("delete-project", M.ssDeleteProject, "D"));
		}
		if (!more && props.onRename) out.push(pickerAction("rename", M.ssRename, "f2"));
		if (props.onSetPinned && session) {
			const pinned = pins().has(session.id);
			out.push(
				pickerAction(
					"pin",
					pinned ? "Unpin" : "Pin",
					pinned ? actionKbd("app.session.unpin", "alt+shift+k") : actionKbd("app.session.pin", "alt+k"),
				),
			);
		}
		if (props.loadAllSessions)
			out.push(pickerAction("scope", scope() === "all" ? "This folder" : "All projects", "tab"));
		out.push(pickerAction("close", "Close", interruptKbd(), { end: true }));
		return out;
	};
	const folder = props.scopeLabel ?? props.projectName;
	const placeholder = (): string =>
		message()?.kind === "loading" || scope() === "all"
			? M.resumeSearchAll
			: folder && !props.title
				? M.resumeSearchInProject.replace("%s", folder)
				: M.resumeSearchAll;
	const state = (): "ready" | "loading" | "error" =>
		message()?.kind === "loading" ? "loading" : errorOpen() && message()?.kind === "error" ? "error" : "ready";
	const preview = (): JSXNode => {
		const rested = previewed();
		if (!rested || !selected()) return null;
		// The complete listing replaces the preliminary entries (it adds their folder, status and text).
		const session = all().find(entry => entry.path === rested.path) ?? rested;
		const shown = titles().has(session.path) ? { ...session, title: titles().get(session.path) } : session;
		const status = statusSpan(shown.status, spinFrame());
		const facts: { k: TspSpan[]; v: string | TspSpan[] }[] = [];
		const previewMode: TspSpan[] = [{ t: sessionModeLabel(shown.mode), s: sessionModeTone(shown.mode) }];
		const previewModeDetail = sessionModeDetailLabel(shown.modeDetail);
		if (previewModeDetail) previewMode.push({ t: ` · ${previewModeDetail}`, s: "muted" });
		facts.push({ k: [{ t: M.ssMode, s: "muted" }], v: previewMode });
		if (shown.model) facts.push({ k: [{ t: M.ssModel, s: "muted" }], v: shown.model });
		if (shown.continuationCount && shown.continuationCount > 0) {
			facts.push({
				k: [{ t: M.ssRotations, s: "muted" }],
				v:
					shown.continuationCount === 1
						? M.ssRotationsOne
						: M.ssRotationsFmt.replace("%d", String(shown.continuationCount)),
			});
		}
		if (shown.cwd) facts.push({ k: [{ t: M.ssFolder, s: "muted" }], v: cwdSpans(shown.cwd) });
		if (shown.created && !Number.isNaN(shown.created.getTime()))
			facts.push({ k: [{ t: M.ssCreated, s: "muted" }], v: pickerDate(shown.created.getTime()) });
		facts.push({ k: [{ t: M.ssModified, s: "muted" }], v: pickerDate(shown.modified.getTime()) });
		facts.push({ k: [{ t: M.ssJsonSize, s: "muted" }], v: formatBytes(shown.size) });
		if (status) facts.push({ k: [{ t: M.ssStatus, s: "muted" }], v: [status] });
		const shownTitle = sessionLabel(shown);
		if (shown.title?.trim() && shownTitle !== shown.title.trim())
			facts.push({ k: [{ t: M.ssOriginalTitle, s: "muted" }], v: shown.title });
		if (shown.parentSessionPath)
			facts.push({ k: [{ t: M.ssForkedFrom, s: "muted" }], v: parentLabel(shown.parentSessionPath) });
		const first = firstDisplayedMessage(shown).trim();
		const rest = shown.allMessagesText.startsWith(shown.firstMessage)
			? shown.allMessagesText.slice(shown.firstMessage.length).trim()
			: "";
		const conversation: JSXNode[] = [];
		if (first)
			conversation.push(
				<md
					text={first.length > PREVIEW_EXCERPT_CHARS ? `${first.slice(0, PREVIEW_EXCERPT_CHARS)}…` : first}
					tone="user"
				/>,
			);
		if (rest)
			conversation.push(
				<md text={rest.length > PREVIEW_EXCERPT_CHARS ? `…${rest.slice(-PREVIEW_EXCERPT_CHARS)}` : rest} />,
			);
		return [
			<text text={sessionLabel(shown)} role="zeta.picker.title" />,
			<kv items={facts} />,
			conversation.length > 0 ? <section head={M.ssConversation}>{conversation}</section> : null,
		];
	};
	/** The key hints under the list, naming only what this picker can do. */
	const hintParts = (): readonly { readonly text: string; readonly act?: string }[] => {
		const keybindings = getKeybindings();
		const parts: { text: string; act?: string }[] = [];
		const deleteKeys = props.onDelete ? keybindings.keysFor("app.session.delete") : [];
		if (deleteKeys.length > 0)
			parts.push({ text: `${formatKeyHints(deleteKeys)} ${M.ssDeleteAction}`, act: "delete" });
		if (selectorActivity(selected()) === "running" && props.onStop)
			parts.push({ text: `${formatKeyHint("S")} ${M.ssStopAction}`, act: "stop" });
		if (props.onDelete) parts.push({ text: `${formatKeyHint("D")} ${M.ssDeleteProject}`, act: "delete-project" });
		if (props.onRename) parts.push({ text: `${formatKeyHint("f2")} ${M.ssRename}`, act: "rename" });
		if (props.onSetPinned) {
			const session = selected();
			const pinned = session !== undefined && pins().has(session.id);
			const [pinKey] = keybindings.keysFor(pinned ? "app.session.unpin" : "app.session.pin");
			if (pinKey)
				parts.push({
					text: `${formatKeyHint(pinKey)} ${pinned ? M.resumeUnpinAction : M.resumePinAction}`,
					act: "pin",
				});
		}
		if (props.liveSessions || props.liveAgents || props.loadLiveRoster || liveCount() > 0)
			parts.push({ text: `${formatKeyHint("L")} ${liveCount()} live`, act: "live" });
		parts.push({ text: `${formatKeyHint("enter")} ${M.ssSelectAction}`, act: "resume" });
		parts.push({
			text: `${formatKeyHint("tab")} ${scope() === "all" ? M.ssCurrentFolder : M.ssAllProjects}`,
			act: "scope",
		});
		parts.push({
			text: `${formatKeyHint(appInterruptKeys(keybindings)[0] ?? "escape")} ${M.ssCancelAction}`,
			act: "close",
		});
		return parts;
	};
	const term = (): SessionsLookTerm => {
		const at = now();
		const cwd = showCwd();
		const grouped = browseProjects();
		const choice = confirmDelete();
		const pendingStop = stopConfirm();
		const dialog = rename();
		const scopeLabel = props.scopeLabel ?? (scope() === "all" ? M.ssAllProjects : M.ssCurrentFolder);
		const usage = usageLook();
		const hints = hintParts();
		return {
			look: "zeta.sessions",
			title: props.title ?? `${M.ssTitleResume} (${scopeLabel})`,
			field: search(),
			grouped,
			sessions: visible().map(row => {
				if (!("session" in row)) return { id: row.id, more: row.label };
				const { session, group } = row;
				return {
					id: session.path,
					title: sessionLabel(session),
					first: replaceTabs(firstDisplayedMessage(session).replace(/\n/g, " ").trim()),
					age: pickerAge(session.modified.getTime(), at),
					size: session.size > 0 ? formatBytes(session.size) : "",
					current: session.path === props.currentSessionPath,
					pinned: pins().has(session.id),
					status: session.status,
					liveness: selectorLiveness(session),
					activity: selectorActivity(session),
					statusGlyph:
						selectorActivity(session) === "running"
							? SPINNER_FRAMES[spinFrame() % SPINNER_FRAMES.length]
							: undefined,
					mode: session.mode ?? "normal",
					...(session.modeDetail ? { modeDetail: session.modeDetail } : {}),
					...(session.model ? { model: session.model } : {}),
					...(session.continuationCount ? { continuationCount: session.continuationCount } : {}),
					fork: session.parentSessionPath !== undefined,
					cwd: cwd && session.cwd ? shortenPath(session.cwd) : "",
					group,
				};
			}),
			message: message(),
			...(pendingStop
				? {
						confirm: {
							name: `${sessionLabel(pendingStop)} · ${pendingStop.liveClientCount ?? 0} clients`,
							answer: "yes" as const,
							title: "Stop running turn?",
						},
					}
				: choice
					? {
							confirm: {
								name:
									choice.sessions.length === 1
										? choice.label
										: M.ssDeleteProjectFmt
												.replace("%d", String(choice.sessions.length))
												.replace("%s", choice.label),
								answer: deleteAnswer(),
								title: choice.sessions.length === 1 ? M.ssDeleteSessionTitle : M.ssDeleteProjectTitle,
							},
						}
					: {}),
			...(dialog ? { rename: dialog.line } : {}),
			empty: cwd ? M.ssNoSessionsFound : M.ssEmptyNoFolderSessions,
			...(usage ? { usage } : {}),
			hints: `[${hints.map(part => part.text).join(" · ")}]`,
			hintSegments: hints,
			budget: lineBudget(),
			...(props.fillHeight ? { fill: terminalRows() } : {}),
		};
	};

	const handleAction = (act: string): void => {
		if (props.locked?.()) return;
		if (act === OVERLAY_CLOSE_ACTION) act = "close";
		errorOpen.set(false);
		if (act === "rename-submit") {
			if (rename()) void submitRename();
			return;
		}
		if (stopConfirm()) {
			if (act === "stop-confirm") {
				const target = stopConfirm();
				stopConfirm.set(undefined);
				if (target) void stopSession(target);
			} else if (act === "close" || act === "cancel") stopConfirm.set(undefined);
			return;
		}
		if (liveOpen()) {
			if (act === "close" || act === "cancel") liveOpen.set(false);
			return;
		}
		const choice = confirmDelete();
		if (act === "delete-confirm") void doDelete();
		else if (act === "cancel") {
			if (choice) confirmDelete.set(undefined);
			else rename.set(undefined);
		} else if (act === "close") {
			if (choice) confirmDelete.set(undefined);
			else if (rename()) rename.set(undefined);
			else props.onCancel();
		} else if (choice || rename()) return;
		else if (act === "resume") resume();
		else if (act === "live") openLiveRoster();
		else if (act === "stop") void stopSelected();
		else if (act === "delete") requestDelete();
		else if (act === "delete-project") requestProjectDelete();
		else if (act === "rename") requestRename();
		else if (act === "pin") void setPinned();
		else if (act === "scope") {
			if (props.loadAllSessions) void toggleScope();
		} else if (act === "clear") setQuery({ text: "", cursor: 0 });
		else {
			const row = visible().find(row => row.id === act);
			if (row && "projectKey" in row) expand(row);
		}
	};

	/** While renaming, the sheet gives way to the session card holding the rename form. */
	const renameCard = (): JSXNode => {
		const hint = (keys: string[][], label: string, act?: string): JSXNode => (
			<row align="center" gap="xs" actions={act === undefined ? undefined : { click: act }}>
				{keys.map(k => (
					<kbd keys={k} />
				))}
				<text spans={[{ t: label, s: "muted" }]} />
			</row>
		);
		return (
			<card
				head={props.title ?? (props.scopeLabel ? `${M.ssTitleResume} (${props.scopeLabel})` : M.ssTitleResume)}
				role="zeta.overlay.sessions"
				closeAction={OVERLAY_CLOSE_ACTION}
				onAction={handleAction}
				term={term}
				onKey={onKey}
			>
				{props.scopeLabel === undefined && props.loadAllSessions && (
					<tabs
						key="scope"
						items={[
							{ id: "folder", label: M.ssCurrentFolder },
							{ id: "all", label: M.ssAllProjects },
						]}
						active={scope}
					/>
				)}
				<card head={M.ssRename} role="zeta.overlay">
					<col gap="sm" role="zeta.form.field">
						<text spans={[{ t: M.ssRename, s: "strong" }]} />
						<input
							text={() => rename()?.line.text ?? ""}
							cursor={() => rename()?.line.cursor ?? 0}
							prompt="> "
							sendable={false}
							onEdit={edit => {
								const dialog = rename();
								if (!dialog || props.locked?.()) return;
								const line = applyEdit(dialog.line, edit);
								if (line) rename.set({ ...dialog, line });
							}}
						/>
						<text hidden={true} text="" />
					</col>
				</card>
				<row key="hints" gap="md" role="zeta.overlay.hints" wrap={true}>
					{hint(getKeybindings().keysFor("app.session.delete").map(kbdOf), M.ssDeleteAction)}
					{hint([["D"]], M.ssDeleteProject)}
					{hint([["f2"]], M.ssRename)}
					{hint([actionKbd("app.session.pin", "alt+k")], M.resumePinAction)}
					{hint([confirmKbd()], M.ssSelectAction, "rename-submit")}
					{hint([["tab"]], M.ssAllProjects)}
					{hint([interruptKbd()], M.ssCancelAction, "close")}
				</row>
			</card>
		);
	};

	const renaming = computed(() => rename() !== undefined);
	return () =>
		renaming() ? (
			renameCard()
		) : liveOpen() ? (
			liveRosterCard()
		) : (
			<picker
				icon="history"
				noun="sessions"
				role={() => (browseProjects() ? "zeta.resume.projects" : props.loadAllSessions ? "zeta.resume" : undefined)}
				title={() => (scope() === "all" ? tuiText("resumeScopeAll", "All projects") : undefined)}
				size={props.standalone || props.embedded ? "screen" : "lg"}
				layout={() => (browseProjects() ? "rows" : "cards")}
				preview="side"
				query={() => search().text}
				cursor={() => search().cursor}
				subtitle={() => {
					// Tern's native picker ignores the terminal look's footer strip; reuse the existing subtitle primitive.
					const look = usageLook();
					if (!look || look.status !== "ready") return undefined;
					const parts = [
						`${M.ssUsageTokens} ${look.totalTokens}`,
						`${M.ssUsageCacheHit} ${look.cacheHitRate}`,
						`${M.ssUsageCost} ${look.cost}`,
						...look.models.map(
							model => `${model.model || model.provider} ${model.shareLabel} (${model.cacheHitRate})`,
						),
					];
					return parts.join(" · ");
				}}
				placeholder={placeholder}
				columns={[
					{ id: "when", format: "time" },
					{ id: "size", format: "dim" },
				]}
				items={items}
				order={order}
				hits={hits}
				selected={() => selectedRow()?.id ?? null}
				current={props.currentSessionPath ? [props.currentSessionPath] : []}
				total={() => all().length}
				closeAction={props.embedded ? undefined : OVERLAY_CLOSE_ACTION}
				actions={actions}
				state={state}
				message={() => (state() !== "ready" ? message()?.text : undefined)}
				empty={() => (scope() === "all" || !props.loadAllSessions ? M.resumeEmptyAll : M.resumeEmptyProject)}
				confirm={() => {
					const pendingStop = stopConfirm();
					if (pendingStop) {
						return {
							text: `${sessionLabel(pendingStop)} is running with ${pendingStop.liveClientCount ?? 0} clients attached. Stop it?`,
							act: "stop-confirm",
							label: M.ssStopAction,
						};
					}
					const choice = confirmDelete();
					return choice
						? {
								text:
									choice.sessions.length === 1
										? M.ssDeleteSessionFmt.replace("%s", choice.label)
										: M.ssDeleteProjectFmt
												.replace("%d", String(choice.sessions.length))
												.replace("%s", choice.label),
								act: "delete-confirm",
								label: M.resumeDeletePermanent,
							}
						: null;
				}}
				term={term}
				onKey={onKey}
				onChange={event => {
					if (
						props.locked?.() ||
						confirmDelete() ||
						!("item" in event) ||
						event.item !== "query" ||
						typeof event.value !== "string"
					)
						return;
					setQuery({ text: event.value, cursor: event.value.length });
				}}
				onSelect={id => {
					if (props.locked?.() || confirmDelete() || rename()) return;
					errorOpen.set(false);
					const index = visible().findIndex(row => row.id === id);
					if (index >= 0) selectAt(index);
				}}
				onActivate={id => {
					if (props.locked?.() || confirmDelete() || rename()) return;
					const index = visible().findIndex(row => row.id === id);
					if (index < 0) return;
					selectAt(index);
					resume();
				}}
				onAction={handleAction}
			>
				{preview}
			</picker>
		);
}
