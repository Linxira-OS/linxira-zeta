/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The interactive app's screen before and after a session exists: the
 * {@link Shell}, the {@link Composer} in the `composer` slot (with the status
 * line in its chrome once a session binds one), the welcome card at the top
 * of the transcript, and every dock HUD's view mounted in its slot over its
 * model.
 *
 * The CLI may build and start one early (prepaint), so the first frame shows
 * while the session loads; the interactive mode adopts it. Otherwise the mode
 * builds its own.
 */
import {
	type Accessor,
	computed,
	type JSXNode,
	nativeRendering,
	type Signal,
	signal,
	tuiText,
	type UiNode,
} from "@linxiraos/pi-tui";
import type { ResizeScrollback, TerminalDriverOptions } from "@linxiraos/pi-tui/driver/index";
import { DEFAULT_SPINNER_INTERVAL_MS, staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import type { ScreenMode, SelectionMotion, TranscriptScroll } from "@linxiraos/pi-tui/term/backend";
import { renderBlock } from "@linxiraos/pi-tui/term/render";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { formatNumber } from "@linxiraos/pi-utils";
import { CHAT_COLUMN_ROLE, type ChatColumn, chatColumn, type ChatStyle } from "../../config/chat-style";
import { setSymbolPreset } from "../../ui/theme/service";
import type { BackendTabsState } from "../../backend/client";
import type { BackendTabsController } from "../../backend/attach-tabs";
import { SessionTabs } from "../../ui/components/session-tabs";
import type { Keybinding } from "../../config/keybindings/app-keybindings";
import { getKeybindings } from "../../config/keybindings/keybindings";
import { Composer, ComposerChips, ComposerInfo } from "../../ui/composer";
import {
	DeferredCommand,
	DeferredCommandModel,
	EditorGap,
	HookWidgets,
	HookWidgetsModel,
	HudPills,
	HudPillsModel,
	ModelCycleModel,
	ModelCycleTrack,
	PendingShellRuns,
	ProgressHud,
	ProgressHudModel,
	QueuedMessages,
	QueueModel,
	StatusHud,
	StatusHudModel,
	SubagentHud,
	SubagentHudModel,
	TodoHud,
	TodoHudModel,
	Tray,
	TrayModel,
} from "../../ui/dock";
import { actionKey, activeKeyStyle, formatTooltipKey } from "../../ui/keys/hints";
import { holdSettle, type Shell, Shell as ShellClass, type TranscriptBlock, ViewList } from "../../ui/shell";
import {
	type ComposerBarAction,
	type ComposerBarRoutes,
	composerFacts,
	STATUS_SEGMENT_ACTIONS,
} from "../../ui/status/composer-facts";
import { createStatusLine, shapePlacement } from "../../ui/status/status-line";
import { type ComposerStatus, composerShape, type StatusAttachment } from "../../ui/styles/composer/shapes";
import { StartScreen } from "../../ui/start-screen/start-screen";
import { welcomeTip } from "../../ui/welcome/tips";
import { Welcome, WelcomeModel } from "../../ui/welcome/welcome";
import type { StatusFacts } from "../../ui/status/facts";
import { SIDEBAR_WIDTH, type SidebarComponent } from "../components/sidebar";
import {
	clampConfiguredWidth,
	clampSidebarWidth,
	SIDEBAR_BG,
	SIDEBAR_RESIZE_ACTION,
	SIDEBAR_TOGGLE_ACTION,
	SidebarCorners,
	SidebarRail,
	type SidebarSide,
	sidebarFits,
	sidebarWidthAt,
} from "../components/sidebar-rail";
import type { DockModels, StatusLineView } from "../types";
import {
	StartScreenModel,
	startScreenGit,
	startScreenHints,
	startScreenMeta,
	type StartScreenLook,
} from "../view-model/start-screen";
import type { SegmentContext } from "../view-model/status-line/types";

/** Ten-cell context fill plus the percent, the first screen's above-composer gauge. */
function contextGaugeLabel(percent: number): string {
	const cells = 10;
	const clamped = Math.max(0, Math.min(100, percent));
	const filled = Math.max(0, Math.min(cells, Math.round((clamped / 100) * cells)));
	const icon = currentTheme().symbols.icon("context");
	return `${icon ? `${icon} ` : ""}${"▰".repeat(filled)}${"▱".repeat(cells - filled)} ${Math.round(percent)}%`;
}

/**
 * A sidebar build only reads the context gauge and plan mode from the status
 * line. `SegmentContext` is otherwise a status-bar rendering snapshot, so the
 * rail gets the narrow shape its built-in widgets consume instead of a
 * synthesized full bar context (see {@link SidebarComponent}).
 */
function sidebarContext(facts: StatusFacts): SegmentContext {
	return {
		contextPercent: facts.context.percent,
		contextWindow: facts.context.window,
		planMode: facts.plan ? { enabled: facts.plan.enabled, paused: facts.plan.paused } : null,
	} as unknown as SegmentContext;
}

/** Fullscreen transcript scroll actions and the scroll each asks for. */
const TRANSCRIPT_SCROLL_KEYS: readonly (readonly [Keybinding, TranscriptScroll])[] = [
	["app.transcript.pageUp", "page-up"],
	["app.transcript.pageDown", "page-down"],
	["app.transcript.halfPageUp", "half-up"],
	["app.transcript.halfPageDown", "half-down"],
	["app.transcript.previousPrompt", "previous-prompt"],
	["app.transcript.nextPrompt", "next-prompt"],
	["app.transcript.lineUp", "line-up"],
	["app.transcript.lineDown", "line-down"],
	["app.transcript.top", "start"],
	["app.transcript.bottom", "end"],
];

const TRANSCRIPT_SELECTION_KEYS: readonly (readonly [Keybinding, SelectionMotion])[] = [
	["app.transcript.selectLeft", "left"],
	["app.transcript.selectRight", "right"],
	["app.transcript.selectUp", "up"],
	["app.transcript.selectDown", "down"],
	["app.transcript.selectLineStart", "line-start"],
	["app.transcript.selectLineEnd", "line-end"],
	["app.transcript.clearSelection", "clear"],
];

/** How the frame starts. */
export interface AppFrameOptions {
	readonly version: string;
	/** Composer shape id (`composer.shape`). */
	readonly shape: string;
	/** Working directory shown on the start screen before a session binds one (default: the project dir). */
	readonly cwd?: string;
	/** `startup.quiet`: no welcome card. */
	readonly quiet?: boolean;
	/**
	 * The welcome intro is due: the interactive mode plays it ({@link AppFrame.playWelcomeIntro})
	 * or skips it, and the card stays live until then.
	 */
	readonly intro?: boolean;
	readonly vim?: boolean;
	readonly autocompleteMaxVisible?: number;
	/** `showHardwareCursor`: the terminal's cursor marks the caret (else the composer draws one). */
	readonly hardwareCursor?: boolean;
	/** `tui.imeSafeCursor`: move the box bottom border to its own row at the end of input. */
	readonly imeSafeCursor?: boolean;
	/**
	 * The terminal the frame starts on, whoever starts it (headless hosts and tests hand the
	 * interactive mode an unstarted frame on in-memory streams); {@link AppFrameStartOptions} add to it.
	 */
	readonly terminal?: {
		readonly driver?: TerminalDriverOptions;
		readonly native?: boolean;
		/** The terminal clock painters read (scripted replays); default the wall clock. */
		readonly clock?: Accessor<number>;
	};
}

/** How {@link AppFrame.start} starts the shell. */
export interface AppFrameStartOptions {
	/** The native surface's title (Tern). */
	readonly title?: string;
	readonly clearHistory?: boolean;
	/** `tui.resizeScrollback`. */
	readonly resizeScrollback: ResizeScrollback;
	/** Driver options (test streams). */
	readonly driver?: TerminalDriverOptions;
	/** Render natively when the terminal speaks TSP (default true; headless renders pass false). */
	readonly native?: boolean;
}

/** See the module docs. */
export class AppFrame {
	readonly shell: Shell = new ShellClass();
	readonly composer: Composer;
	readonly welcome: WelcomeModel;
	readonly startScreen: StartScreenModel;
	readonly hud: DockModels;
	/** `!`/`$` runs waiting for the turn to end (the `pendingShell` slot's stack). */
	readonly pendingShellRuns = new ViewList();
	/** The welcome card's block, while shown. */
	welcomeBlock: TranscriptBlock | undefined;
	/** A dialog shown in the composer's place (extension prompts, approvals); the composer while undefined. */
	readonly editorArea: Signal<UiNode | undefined> = signal(undefined);
	readonly #statusLine: Signal<StatusLineView | undefined> = signal(undefined);
	readonly #sidebar = signal<SidebarComponent | undefined>(undefined);
	readonly #sidebarEnabled = signal(false);
	/** `display.chatStyle`: how the first screen lays out. */
	readonly #chatStyle = signal<ChatStyle>("reader");
	/** Bumped when a non-reactive sidebar source (observer registry, MCP sets) changes. */
	readonly #sidebarRevision = signal(0);
	/** The rail's configured width in columns (`tui.sidebar`'s companion; a divider drag updates it). */
	readonly #sidebarWidth: Signal<number> = signal(SIDEBAR_WIDTH);
	/** A session-local hide (the corner toggle), distinct from `tui.sidebar` being off. */
	readonly #sidebarCollapsed: Signal<boolean> = signal(false);
	readonly #sidebarSide: SidebarSide = "right";
	/** The rail's width in columns; the divider drag and `setSidebarWidth` write it. */
	readonly sidebarWidth: Accessor<number> = this.#sidebarWidth;
	/**
	 * Whether the rail is configured to show: `tui.sidebar` is on, a session
	 * sidebar is mounted, and the terminal leaves the transcript its floor at
	 * the rail's current width. A dragged-wide rail therefore hides instead of
	 * starving the transcript. The dock keeps the rail's own HUDs out while
	 * this holds, even when the start screen or the corner toggle hides the
	 * rail itself.
	 */
	readonly #railShown: Accessor<boolean> = computed(
		() =>
			this.#sidebarEnabled() &&
			this.#sidebar() !== undefined &&
			sidebarFits(this.#sidebarWidth(), this.shell.size().columns),
	);
	/**
	 * Whether the side rail is actually drawn this frame: {@link #railShown},
	 * this session has not hidden it from the corner toggle, and no start
	 * screen. Both Tern and the plain terminal renderer draw the rail; it
	 * returns on the first real turn (or after a `/clear`).
	 */
	readonly sidebarVisible: Accessor<boolean> = computed(
		() => this.#railShown() && !this.#sidebarCollapsed() && !this.startScreen.active(),
	);
	/** Connected-mode (attached/TSP) controller: its presence is what makes the header a tab bar. */
	readonly #tabs: Signal<BackendTabsController | undefined> = signal<BackendTabsController | undefined>(undefined);
	#headerMounted = false;
	#barRoutes: ReadonlyMap<string, (value?: string) => void> | undefined;
	/** Shortest gap between terminal frames, ms (`1000 / tui.maxFps`). */
	readonly frameInterval: Signal<number> = signal(16);
	/** Milliseconds per terminal spinner frame (`tui.motion` / `tui.spinnerInterval`); 0 draws them still. */
	readonly spinnerInterval: Signal<number> = signal(DEFAULT_SPINNER_INTERVAL_MS);
	/** Decorative motion off in the terminal renderer (`tui.motion` reduced or none). */
	readonly reduceMotion: Signal<boolean> = signal(false);
	/** `tui.hyperlinks` as an override of the terminal's capability (`undefined` under `auto`). */
	readonly hyperlinks: Signal<boolean | undefined> = signal(undefined);
	/** `tui.textSizing`: sized headings where the terminal supports them. */
	readonly textSizing: Signal<boolean> = signal(false);
	/** `tui.screen`: where the terminal renderer draws the session. */
	readonly screen: Signal<ScreenMode> = signal<ScreenMode>("inline");
	/** Connected-mode session tabs: the shared strip model and visibility. */
	readonly #sessionTabsState: Signal<BackendTabsState> = signal<BackendTabsState>({
		revision: 0,
		tabs: [],
		activeTabId: null,
		activeSessionId: null,
		updatedAt: "",
		warnings: [],
	});
	#sessionTabsUnsubscribe: (() => void) | undefined;
	readonly copyOnSelect: Signal<boolean> = signal(true);
	readonly wheelLines: Signal<number> = signal(0);
	/** `tui.scrollbar`: whether the fullscreen transcript may keep a scrollbar lane. */
	readonly scrollbar: Signal<boolean> = signal(true);
	/**
	 * What the renderer draws: the configured lane, minus the start screen. An
	 * empty conversation has nothing to scroll, so the first screen owns every
	 * column; the lane returns with the first real turn (or after a `/clear`).
	 */
	readonly #scrollbarShown: Accessor<boolean> = computed(() => this.scrollbar() && !this.startScreen.active());
	/**
	 * Cells the chat column may use: the terminal's width less the visible side
	 * rail, which the main region draws beside. The start screen owns the whole
	 * width, and the rail is not drawn under it.
	 */
	readonly #chatColumns: Accessor<number> = computed(() =>
		Math.max(1, this.shell.size().columns - (this.sidebarVisible() ? this.sidebarWidth() : 0)),
	);
	/**
	 * `display.chatStyle`'s conversation column: the transcript blocks and the
	 * composer read this one source; the status line stays outside it.
	 */
	readonly #chatColumn: Accessor<ChatColumn> = computed(() => chatColumn(this.#chatStyle(), this.#chatColumns()), {
		equals: (a, b) => a.max.w === b.max.w && a.align === b.align,
	});
	readonly exitTranscript: Signal<boolean> = signal(true);
	readonly fullscreenMouse: Signal<boolean> = signal(true);
	readonly #shape: Signal<string>;
	readonly #quiet: Signal<boolean>;
	/** Tip rolls, latched when the frame is built so the tip stays put for the session. */
	readonly #rolls: { readonly nag: number; readonly tip: number };

	readonly #terminal: AppFrameOptions["terminal"];

	constructor(options: AppFrameOptions) {
		this.#terminal = options.terminal;
		// Every AppFrame is a chat session surface: publish the ambient-state
		// node Tern reads and the conversation column the transcript draws in.
		this.shell.ambient.enable();
		this.shell.setChatColumn(this.#chatColumn);
		this.#rolls = { nag: Math.random(), tip: Math.random() };
		this.#shape = signal(options.shape);
		this.#quiet = signal(options.quiet === true);
		this.startScreen = new StartScreenModel(
			() =>
				!this.#quiet() && this.shell.ambient.blank() && !this.shell.transcript.blocks().some(block => !block.head),
		);
		if (options.cwd) this.startScreen.setCwd(options.cwd);
		this.composer = new Composer({
			shape: options.shape,
			vim: options.vim === true,
			caret: options.hardwareCursor === false ? "drawn" : "terminal",
			imeSafeCursor: options.imeSafeCursor === true,
			placeholderAlign: () => (this.startScreen.active() ? "left" : "right"),
			dictating: () => {
				const state = this.dictation();
				return state === "recording" || state === "transcribing";
			},
			...(options.autocompleteMaxVisible !== undefined
				? { autocompleteMaxVisible: options.autocompleteMaxVisible }
				: {}),
			symbol: key => currentTheme().symbols.symbol(key),
		});
		this.composer.addActionHandler((act, value) => {
			const route = this.#barRoutes?.get(act);
			if (!route) return false;
			route(value);
			return true;
		});
		// The fullscreen transcript's scroll keys go ahead of the editor's page keys (the completion
		// popup keeps its paging; inline no transcript window takes them), and a submitted prompt
		// brings the transcript back to its live end.
		this.composer.addKeyHandler(key => {
			if (key.kind === "release" || this.composer.completing()) return false;
			if (this.screen.peek() !== "fullscreen" || !this.shell.host || this.shell.host.native) return false;
			const bindings = getKeybindings();
			if (bindings.matches(key, "tui.input.submit")) {
				this.shell.scrollTranscript("end");
				return false;
			}
			if (bindings.matches(key, "app.transcript.search")) return this.shell.host?.openSearch() ?? false;
			if (bindings.matches(key, "app.transcript.copySelection")) return this.shell.host?.copySelection() ?? false;
			const by = TRANSCRIPT_SCROLL_KEYS.find(([action]) => bindings.matches(key, action))?.[1];
			if (by !== undefined) return this.shell.scrollTranscript(by);
			const motion = TRANSCRIPT_SELECTION_KEYS.find(([action]) => bindings.matches(key, action))?.[1];
			return motion !== undefined && (this.shell.host?.extendSelection(motion) ?? false);
		});
		this.welcome = new WelcomeModel(options.version, { intro: options.intro === true });
		this.startScreen.onActivateVersion = () => this.welcome.requestUpdate();
		this.composer.setPlaceholder([{ t: tuiText("startComposerPlaceholder", "Ask anything…"), s: "dim" }]);
		const todo = new TodoHudModel();
		const status = new StatusHudModel(todo);
		this.hud = {
			status,
			todo,
			subagents: new SubagentHudModel(),
			queue: new QueueModel(),
			modelCycle: new ModelCycleModel(),
			widgets: new HookWidgetsModel(),
			progress: new ProgressHudModel(status.background, () => status.row() !== undefined),
			deferred: new DeferredCommandModel(),
			pills: new HudPillsModel(),
			tray: new TrayModel(),
		};
		this.#mountDock();
		if (!options.quiet) this.showWelcome();
	}

	/**
	 * Start rendering on the process terminal, focus resting on the composer; `clearHistory`
	 * erases the terminal's screen and scrollback with the first frame (a fresh screen for an
	 * inline session).
	 */
	async start(options: AppFrameStartOptions): Promise<void> {
		// Before the host starts: keys typed while it probes the terminal are delivered to the focused node.
		this.shell.setHome(this.composer.field);
		await this.shell.start({
			theme: currentTheme,
			// Tern draws zetacode's session (its composer, zetacode roles) for this role.
			role: "zeta.session",
			...(options.title ? { title: options.title } : {}),
			version: this.welcome.version.peek(),
			driver: { resizeScrollback: options.resizeScrollback, ...this.#terminal?.driver, ...options.driver },
			...((options.native ?? this.#terminal?.native) === undefined
				? {}
				: { native: options.native ?? this.#terminal?.native }),
			frameInterval: this.frameInterval,
			spinnerInterval: this.spinnerInterval,
			reduceMotion: this.reduceMotion,
			hyperlinks: this.hyperlinks,
			textSizing: this.textSizing,
			screen: this.screen,
			copyOnSelect: this.copyOnSelect,
			wheelLines: this.wheelLines,
			scrollbar: this.#scrollbarShown,
			sideScrollbarBackground: () => SIDEBAR_BG,
			exitTranscript: this.exitTranscript,
			fullscreenMouse: this.fullscreenMouse,
			...(this.#terminal?.clock ? { clock: this.#terminal.clock } : {}),
			// A fresh screen is an inline concern: the fullscreen session leaves the shell's scrollback alone.
			...(options.clearHistory && this.screen.peek() === "inline" ? { clear: true } : {}),
		});
		// Tern draws zetacode's icons with its own Nerd Font: a native surface always uses those symbols.
		if (this.shell.native()) await setSymbolPreset("nerd");
	}

	/** Mount the session's sidebar in the shell's `side` region; undefined empties it. */
	setSidebar(sidebar: SidebarComponent | undefined): void {
		this.#sidebar.set(sidebar);
		this.shell.setSidebar(sidebar ? () => () => this.#sidebarNode() : undefined);
		this.#syncHeader();
	}

	/** `tui.sidebar`: whether the rail may show (still gated by width); turning it on also reopens a hidden rail. */
	setSidebarEnabled(enabled: boolean): void {
		this.#sidebarEnabled.set(enabled);
		if (enabled) this.#sidebarCollapsed.set(false);
	}

	/** `display.chatStyle`: reader (centered 88), main column (76, content left) or console (68); drives the first screen and the conversation column. */
	setChatStyle(style: ChatStyle): void {
		this.#chatStyle.set(style);
	}

	/** The rail's width in columns, 24–60 (the divider drag calls the same clamp through `#sidebarAction`). */
	setSidebarWidth(width: number): void {
		if (Number.isFinite(width)) this.#sidebarWidth.set(clampConfiguredWidth(width));
	}

	/** Close or reopen the agent panel from the corner toggle or the hosted agent-panel keybinding. */
	toggleAgentPanel(): void {
		this.#toggleSidebar();
	}

	/** Ask the hosted Terminal to toggle its real left rail; false without a host rail. */
	requestLeftRail(): boolean {
		const host = this.shell.host;
		if (!host?.feature("host-rail")) return false;
		return host.hostCommand?.("rail.toggle", { side: "left" }) ?? false;
	}

	/** The Terminal owns the top chrome: no TUI header, corners or session strip. */
	#hostedChrome(): boolean {
		if (this.shell.host?.feature("host-chrome") === true) return true;
		const program = process.env.TERM_PROGRAM?.toLowerCase();
		return process.env.ZETA_TERMINAL === "1" || program === "zetaterm" || program === "waveterm";
	}

	/** Close or reopen the rail from a corner toggle (a session-local hide, not a `tui.sidebar` change). */
	#toggleSidebar(): void {
		if (this.sidebarVisible()) {
			this.#sidebarCollapsed.set(true);
			return;
		}
		// Reopening a rail wider than the terminal allows now gives back the columns it needs.
		const columns = this.shell.size().columns;
		if (!sidebarFits(this.#sidebarWidth.peek(), columns))
			this.#sidebarWidth.set(clampSidebarWidth(this.#sidebarWidth.peek(), columns));
		this.#sidebarCollapsed.set(false);
	}

	/** Actions the rail's divider and the corner toggles raise. */
	#sidebarAction(act: string, value: string | undefined): void {
		if (act === "sidebar.hide") {
			this.#sidebarCollapsed.set(true);
			return;
		}
		if (act === SIDEBAR_TOGGLE_ACTION) {
			this.#toggleSidebar();
			return;
		}
		if (act !== SIDEBAR_RESIZE_ACTION) return;
		const column = Number(value);
		if (!Number.isFinite(column)) return;
		const columns = this.shell.size().columns;
		this.#sidebarWidth.set(clampSidebarWidth(sidebarWidthAt(this.#sidebarSide, column, columns), columns));
	}

	/**
	 * Mount the header strip while it has content: the agent-panel corner toggle
	 * (standalone `zeta` and every attached session) and, below it, the
	 * connected-mode tab bar. A hosted Terminal owns that chrome: the TSP
	 * surface then carries neither row, and the host's left-rail command plus
	 * keybindings replace the corners.
	 */
	#syncHeader(): void {
		const mount = !this.#hostedChrome() && (this.#tabs() !== undefined || this.#sidebar() !== undefined);
		if (mount === this.#headerMounted) return;
		this.#headerMounted = mount;
		this.shell.setHeader(mount ? () => this.#headerNode() : undefined);
	}

	#headerNode(): JSXNode {
		if (this.#hostedChrome()) return undefined;
		// Two sibling rows, never one overwriting the other: the corner toggle on top, then the
		// attached tab strip. Standalone `zeta` has no tab controller, so it gets only the corners.
		return [
			() =>
				this.#railShown() ? (
					<SidebarCorners shown={this.sidebarVisible} onAction={act => this.#sidebarAction(act, undefined)} />
				) : undefined,
			() => this.#sessionTabsNode(),
		];
	}

	/** The attached session's tab strip; undefined in standalone `zeta`, where no tab bar exists. */
	#sessionTabsNode(): JSXNode {
		const tabs = this.#tabs();
		if (!tabs) return undefined;
		return (
			<SessionTabs
				state={this.#sessionTabsState}
				columns={() => this.shell.size().columns}
				current={() => ({
					repoName: this.startScreen.repoName(),
					path: this.startScreen.cwd(),
				})}
				onActivate={tabId => {
					void tabs.activateTab(tabId);
				}}
				onClose={tabId => {
					void tabs.closeTab(tabId);
				}}
				onAdd={() => tabs.openResumePage()}
			/>
		);
	}

	/** Mount the connected-mode (attached/TSP) session tab controller; undefined returns to standalone. */
	setSessionTabs(tabs: BackendTabsController | undefined): void {
		this.#sessionTabsUnsubscribe?.();
		this.#sessionTabsUnsubscribe = undefined;
		this.#tabs.set(tabs);
		if (tabs) {
			this.#sessionTabsState.set({
				revision: 0,
				tabs: [],
				activeTabId: null,
				activeSessionId: null,
				updatedAt: "",
				warnings: [],
			});
			this.#sessionTabsUnsubscribe = tabs.subscribe(state => {
				this.#sessionTabsState.set(state);
			});
		}
		this.#syncHeader();
	}

	/** A non-reactive source (detached agents, MCP sets) changed: rebuild the rail next frame. */
	refreshSidebar(): void {
		this.#sidebarRevision.update(revision => revision + 1);
	}

	/**
	 * The side region's contents this frame. The mounted view is one reactive
	 * accessor, so `tui.sidebar`, a divider drag and terminal resizes all
	 * re-evaluate without remounting the rail's root. The rail's whole
	 * rectangle is a panel on `selectedBg`; the divider on its inner edge is
	 * the drag handle, and the corner toggles in the header close/reopen it.
	 */
	#sidebarNode(): JSXNode {
		this.#sidebarRevision();
		const sidebar = this.#sidebar();
		if (!sidebar || !this.sidebarVisible()) return undefined;
		const statusLine = this.#statusLine();
		if (!statusLine) return undefined;
		const tree = sidebar.build(sidebarContext(statusLine.facts()));
		if (!tree) return undefined;
		return (
			<SidebarRail
				side={this.#sidebarSide}
				width={this.sidebarWidth}
				onAction={(act, value) => this.#sidebarAction(act, value)}
			>
				{tree}
			</SidebarRail>
		);
	}

	/** The composer shape (`composer.shape`, or an extension's). */
	setShape(id: string): void {
		this.#shape.set(id);
		this.composer.setShape(id);
	}

	/** `tui.imeSafeCursor`: move the box bottom border to its own row at the end of input. */
	setImeSafeCursor(enabled: boolean): void {
		this.composer.setImeSafeCursor(enabled);
	}

	/** `tui.resizeScrollback` changed: resizes that settle from now on follow `mode` (start takes the initial one). */
	setResizeScrollback(mode: ResizeScrollback): void {
		this.shell.host?.driver.setResizeScrollback(mode);
	}

	/** Draw the bar. A startup prediction has no session routes, so it advertises no click actions. */
	setStatusLine(statusLine: StatusLineView | undefined, live: { readonly actions: ComposerBarRoutes } | null): void {
		this.#barRoutes = statusLine && live ? new Map(Object.entries(live.actions)) : undefined;
		this.#statusLine.set(statusLine);
		if (!statusLine) {
			this.composer.setStatus(undefined);
			this.composer.setSlots({});
			return;
		}
		const placement = computed(() => shapePlacement(composerShape(this.#shape()), this.composer.completing()));
		const click = (action: ComposerBarAction) => (live ? { click: action } : undefined);
		const line = createStatusLine({
			settings: statusLine.settings,
			facts: statusLine.facts,
			placement,
			click: segment => {
				const action = STATUS_SEGMENT_ACTIONS[segment];
				return action ? click(action) : undefined;
			},
			onAction: (act, value) => {
				this.#barRoutes?.get(act)?.(value);
			},
		});
		const chromeStatus = line.chrome.composerStatus;
		const gatedStatus: ComposerStatus = (cx, attachment, width) =>
			this.startScreen.active() ? undefined : chromeStatus(cx, attachment, width);
		this.composer.setStatus(gatedStatus);
		this.#statusPreview = line.preview;
		this.#statusPanel.set(line.panel);
		const facts = composerFacts({ settings: statusLine.settings, facts: statusLine.facts, click });
		this.composer.setSlots({
			context: facts.context,
			chips: (
				<ComposerChips
					composer={this.composer}
					annotate={() => this.shell.native() && this.shell.host?.feature("annotate") === true}
				/>
			),
			// The model chip. With `statusLine.compactThinkingLevel` the effort ring stands in for its icon
			// (it keeps its own tooltip and click); otherwise the level gets a chip of its own.
			model: (
				<row
					key="model"
					role="zeta.composer.model"
					align="center"
					gap="xs"
					tone={facts.modelTone}
					title={live ? () => keyedTitle("Switch model", "app.model.selectTemporary") : undefined}
					actions={click("status.model")}
				>
					{() => {
						const level = facts.effort();
						return level !== undefined && statusLine.settings().compactThinkingLevel ? (
							<effort
								key="effort"
								level={level}
								role="zeta.composer.model.effort"
								title={keyedTitle(`Thinking effort: ${level}`, "app.thinking.cycle")}
								actions={click("thinking.cycle")}
							/>
						) : (
							<icon key="icon" name="model" />
						);
					}}
					<text key="name" spans={facts.model} wrap="none" />
					{live && <icon key="chev" name="chev" />}
				</row>
			),
			effort: () => {
				const level = facts.effort();
				if (level === undefined || statusLine.settings().compactThinkingLevel) return undefined;
				return (
					<row
						key="effort"
						role="zeta.composer.effort"
						align="center"
						gap="xs"
						title={keyedTitle("Thinking effort", "app.thinking.cycle")}
						actions={click("thinking.cycle")}
					>
						<effort key="glyph" level={level} />
						<text key="level" text={level} wrap="none" />
					</row>
				);
			},
			extras: facts.extras,
			usage: facts.usage,
			// Reading-only telemetry: no actions, never focused, and the clickable status line stays a row of its own below.
			info: live ? <ComposerInfo facts={statusLine.facts} /> : undefined,
			dictation: () => {
				const state = this.dictation();
				if (state === undefined) return undefined;
				const busy = state === "starting" || state === "transcribing";
				return (
					<row
						key="dictation"
						role="zeta.composer.dictation"
						align="center"
						gap="xs"
						tone={state === "recording" ? "error" : busy ? "pending" : undefined}
						title={DICTATION_TITLES[state]}
						// A start stays cancellable: the model can take a while to load on first use.
						actions={state === "transcribing" ? undefined : click("dictation.toggle")}
					>
						{busy ? (
							<spinner
								key="pending"
								style="orbit"
								label={state === "starting" ? "Starting…" : "Transcribing…"}
							/>
						) : (
							[
								<icon key="icon" name={state === "recording" ? "stop" : "mic"} />,
								state === "recording" &&
									(nativeRendering() ? (
										// Natively the voice as a wave and the time recorded say "recording".
										[
											<meter
												key="wave"
												role="zetacode.composer.dictation.wave"
												value={() => this.dictationLevel()}
												style="wave"
												size="sm"
												tone="error"
											/>,
											<elapsed key="time" age={0} format="clock" />,
										]
									) : (
										<text key="label" text="Recording · Stop" wrap="none" />
									)),
							]
						)}
					</row>
				);
			},
		});
	}

	readonly #statusPanel = signal<JSXNode>(undefined);
	/**
	 * The composer's dictation control while speech-to-text is on; undefined when it is off (no
	 * control). The interactive mode follows its speech-to-text state here.
	 */
	readonly dictation: Signal<DictationState | undefined> = signal(undefined);
	/** The microphone's loudness while dictation records, as the wave meter's value (0–1, in its steps). */
	readonly dictationLevel: Signal<number> = signal(0);
	/** The prepaint's emergency key handler, held from adoption until the mode's own keys exist. */
	#startupKeys: (() => void) | undefined;

	/** Keep the prepaint's emergency keys (Ctrl+C / Ctrl+D exit) until {@link releaseStartupKeys}. */
	holdStartupKeys(release: () => void): void {
		this.#startupKeys = release;
	}

	/** Drop the prepaint's emergency keys (the interactive mode's key handlers took over). */
	releaseStartupKeys(): void {
		this.#startupKeys?.();
		this.#startupKeys = undefined;
	}
	#statusPreview: ((attachment: StatusAttachment | undefined) => UiNode) | undefined;

	/**
	 * The status line as the composer's shape draws it on a `columns`-wide terminal (its top chrome's
	 * status at the cells inside the side chrome, or the standalone bar): the settings screen's preview row.
	 */
	statusPreviewRow(columns: number): string | undefined {
		const preview = this.#statusPreview;
		if (!preview) return undefined;
		const shape = composerShape(this.#shape.peek());
		const width = shape.statusAttachment ? Math.max(0, columns - 2 * shape.sideWidth(shape.paddingX)) : columns;
		return renderBlock(preview(shape.statusAttachment), width, { env: staticEnvironment(currentTheme()) }).rows[0];
	}

	/** The live first-screen look: version/update, update notice, workspace, status, model/mode and hints. */
	#startScreenLook(): StartScreenLook {
		const facts = this.#statusLine()?.facts();
		const meta = startScreenMeta(facts);
		const git = startScreenGit(facts);
		const changelog = this.startScreen.changelog();
		const contextPercent = facts?.context.percent;
		const contextWindow = facts?.context.window;
		return {
			version: this.welcome.version(),
			update: this.welcome.update(),
			chatStyle: this.#chatStyle(),
			introStart: this.welcome.introStart(),
			cwd: this.startScreen.cwd(),
			repoName: this.startScreen.repoName(),
			home: this.startScreen.home(),
			rows: this.shell.size().rows,
			hints: startScreenHints(),
			status: this.startScreen.status(),
			...(contextPercent !== null && contextPercent !== undefined
				? {
						context: {
							label: contextGaugeLabel(contextPercent),
							...(contextWindow ? { window: formatNumber(contextWindow) } : {}),
						},
					}
				: {}),
			...(changelog ? { changelog } : {}),
			...meta,
			...(git ? { git } : {}),
			...(facts?.remotePath ? { remotePath: true } : {}),
		};
	}

	/** The welcome card at the top of the transcript (no-op when shown or quiet). */
	showWelcome(): void {
		if (this.welcomeBlock || this.#quiet() || !this.shell.ambient.blank()) return;
		// The card sits between blank rows, apart from the screen's top and from what follows.
		this.welcomeBlock = this.shell.transcript.append(
			() => {
				// The intro repaints the card on the terminal clock: it settles once the intro is over.
				holdSettle(this.welcome.live);
				return (
					<col role="zeta.welcome.block" hidden={() => this.startScreen.active()}>
						<spacer size="sm" />
						<Welcome
							version={this.welcome.version}
							update={this.welcome.update}
							tip={() => {
								return welcomeTip({
									nagRoll: this.#rolls.nag,
									tipRoll: this.#rolls.tip,
									preset: currentTheme().symbols.preset,
									tern: this.shell.native(),
								});
							}}
							keys={() => ({
								...activeKeyStyle(),
								action: (action: string) => actionKey(action as Keybinding) || undefined,
							})}
							introStart={this.welcome.introStart}
							onUpdate={() => this.welcome.requestUpdate()}
						/>
						<spacer size="sm" />
					</col>
				);
			},
			{ spacedBelow: true, head: true, inline: true },
		);
		// Final once its intro is over: it may retire into scrollback once the transcript outgrows the screen.
		this.shell.transcript.settle(this.welcomeBlock);
	}

	/** Play the welcome intro: the logo's gradient sweep in a terminal; Tern animates its own mark. */
	playWelcomeIntro(): void {
		if (this.shell.native()) this.welcome.skipIntro();
		else this.welcome.playIntro();
	}

	/** `startup.quiet` resolved: the welcome card goes, or comes back when it was never shown. */
	setQuiet(quiet: boolean): void {
		this.#quiet.set(quiet);
		if (quiet) this.hideWelcome();
		else this.showWelcome();
	}

	/** Remove the welcome card (a `/clear`, a session switch with a quiet startup). */
	hideWelcome(): void {
		if (!this.welcomeBlock) return;
		this.shell.transcript.remove(this.welcomeBlock);
		this.welcomeBlock = undefined;
	}

	#mountDock(): void {
		const { dock } = this.shell;
		const hud = this.hud;
		dock.slot("pendingShell").set(() => <PendingShellRuns runs={this.pendingShellRuns} />);
		dock.slot("pendingMessages").set(() => <QueuedMessages model={hud.queue} />);
		// The side rail owns todos while it is on screen; closing it (the corner
		// toggle) returns the always-mounted todo HUD to the dock instead of
		// making the plan disappear with the rail. The start screen still keeps
		// the dock HUDs out rather than stacking them over the first screen.
		const todoHud = <TodoHud model={hud.todo} />;
		dock.slot("todo").set(() => () => (this.sidebarVisible() || this.startScreen.active() ? undefined : todoHud));
		const subagentHud = <SubagentHud model={hud.subagents} />;
		dock.slot("subagents").set(() => () => (this.#railShown() ? undefined : subagentHud));
		dock.slot("modelCycle").set(() => <ModelCycleTrack model={hud.modelCycle} />);
		dock.slot("deferredCommand").set(() => <DeferredCommand model={hud.deferred} />);
		dock.slot("progress").set(() => <ProgressHud model={hud.progress} />);
		dock.slot("status").set(() => <StatusHud model={hud.status} />);
		dock
			.slot("attachments")
			.set(() => (this.shell.native() ? undefined : <ComposerChips composer={this.composer} />));
		dock
			.slot("editorGap")
			.set(() => (
				<EditorGap
					widgets={hud.widgets}
					statusOccupied={hud.status.occupied}
					band={() => composerShape(this.#shape()).id === "band"}
				/>
			));
		dock.slot("widgetsAbove").set(() => <HookWidgets model={hud.widgets} placement="aboveEditor" />);
		dock.slot("widgetsBelow").set(() => <HookWidgets model={hud.widgets} placement="belowEditor" />);
		dock.slot("composer").set(() => {
			// The start screen paints its own first-screen column; every other
			// composer shares the conversation column with the transcript.
			const startScreenOnly = (): boolean => this.startScreen.active() && this.editorArea() === undefined;
			return () => [
				<col
					key="composer-slot"
					role={(): string | undefined => (startScreenOnly() ? undefined : CHAT_COLUMN_ROLE)}
					max={(): ChatColumn["max"] | undefined => (startScreenOnly() ? undefined : this.#chatColumn().max)}
					// The composer fills the column (its own rows carry the content alignment).
					align={(): "stretch" | undefined => (startScreenOnly() ? undefined : "stretch")}
				>
					{() => {
						const dialog = this.editorArea();
						if (this.startScreen.active() && !dialog) {
							return (
								<StartScreen
									composer={this.composer.node}
									look={() => this.#startScreenLook()}
									onOpenWorkdir={() => this.startScreen.onOpenWorkdir?.()}
									onActivateVersion={() => this.startScreen.onActivateVersion?.()}
									onSwitchModel={() => this.#barRoutes?.get("status.model")?.()}
									onCycleEffort={() => this.#barRoutes?.get("thinking.cycle")?.()}
									onOpenGit={() => this.#barRoutes?.get("status.git")?.()}
								/>
							);
						}
						return (
							<col key="composer">
								{/* A waiting tool approval shares the composer's column, over the editor that takes its typing. */}
								{dock.slot("approval").view()}
								{dialog ?? this.composer.node}
							</col>
						);
					}}
				</col>,
				// The status line spans the dock, never the conversation column. (Tern draws its own.)
				() => (this.shell.native() || startScreenOnly() ? undefined : this.#statusPanel()),
			];
		});
		dock.slot("pills").set(() => <HudPills model={hud.pills} />);
		dock.slot("tray").set(() => <Tray model={hud.tray} />);
	}
}

/** `label`, then the key bound to `action` after two spaces (the hover title of a control). */
function keyedTitle(label: string, action: Keybinding): string {
	const [key] = getKeybindings().keysFor(action);
	return key === undefined ? label : `${label}  ${formatTooltipKey(key)}`;
}

/** Where speech-to-text dictation into the composer stands. */
export type DictationState = "idle" | "starting" | "recording" | "transcribing";

/** The dictation control's tooltip per state. */
const DICTATION_TITLES: Record<DictationState, string> = {
	idle: "Start dictation",
	starting: "Cancel dictation",
	recording: "Stop recording and transcribe",
	transcribing: "Transcribing dictation",
};
