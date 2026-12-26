/** @jsxImportSource @linxiraos/pi-tui */
/**
 * Session history page: Sessions, Tree, Context, Trajectory and Rewind share one
 * top tab strip and one page surface. Each tab hosts its existing body — the
 * session picker, the session-tree picker, the context viewer, the read-only
 * trajectory viewer and the transcript rewind selector — instead of forking a
 * second store or a second selection model.
 *
 * In Tern the strip lives in the page's `main` and the active tab's bottom bar
 * (or the History actions) is its `dock`; in a plain terminal the same nodes
 * paint on the alternate screen, with the tab strip taking the first row and
 * the active view taking the remaining rows. Heavy bodies (Sessions, Tree,
 * Rewind) are mounted lazily in detached reactive roots so switching tabs keeps
 * their selection, filter and scroll state.
 */
import {
	type Accessor,
	type JSXNode,
	type KeyEvent,
	type PageProps,
	createRoot,
	onCleanup,
	signal,
	untrack,
} from "@linxiraos/pi-tui";
import type { TspText } from "@linxiraos/pi-wire";
import { M } from "../../../i18n";
import type { TrajectoryData } from "../../../session/trajectory";
import type { TurnAct } from "../../../session/transcript/transcript-actions";
import { OVERLAY_CLOSE_ACTION } from "../../components/actions";
import type { RewindSelectorController } from "../pickers/rewind-selector";
import type { SessionSelectorController } from "../pickers/session-selector";
import type { TreeSelectorController } from "../pickers/tree-selector";
import { ActionButton, ActionRow, EscCloseButton } from "./common";
import { ContextViewer, type ContextViewerModel } from "./context-viewer";
import { TrajectoryViewer, TrajectoryViewerModel, type TrajectoryTurnActionMessage } from "./trajectory-viewer";

export type InspectTab = "sessions" | "tree" | "context" | "trajectory" | "rewind";

/** The page's tabs, in strip order. */
export const INSPECT_TABS: readonly InspectTab[] = ["sessions", "tree", "context", "trajectory", "rewind"];

export function isInspectTab(value: string): value is InspectTab {
	return (
		value === "sessions" || value === "tree" || value === "context" || value === "trajectory" || value === "rewind"
	);
}

/** What an embedded picker needs from the page that owns its keys. */
export interface HistoryPickerHost {
	readonly terminalRows: Accessor<number>;
	close(): void;
}

/** What the tree body needs to hand control back to the page after a chooser. */
export interface HistoryTreeHost {
	close(): void;
	reopen(): void;
}

export interface InspectControllerOptions {
	readonly initialTab: InspectTab;
	readonly focused: boolean;
	readonly native: boolean;
	readonly onClose: () => void;
	/** Built lazily on the first Context activation. */
	readonly createContextModel: () => ContextViewerModel | { readonly error: string };
	readonly trajectoryData: TrajectoryData;
	readonly trajectoryTerminalRows: Accessor<number>;
	readonly onTurnAction?: (act: TurnAct, message: TrajectoryTurnActionMessage) => void;
	/** The `/resume` session picker, hosted by the Sessions tab. */
	readonly mountSessions?: (
		controller: SessionSelectorController,
		host: HistoryPickerHost,
	) => JSXNode | Promise<JSXNode | undefined> | undefined;
	readonly sessionsNotice?: string;
	/** The `/tree` selector, hosted by the Tree tab (same-file navigation). */
	readonly mountTree?: (controller: TreeSelectorController, host: HistoryTreeHost) => JSXNode | undefined;
	readonly treeNotice?: string;
	/** Mounted as the page's main+dock when Rewind is active. */
	readonly mountRewind?: (controller: RewindSelectorController) => JSXNode;
	/** Shown instead of the selector when Rewind is unavailable in this view. */
	readonly rewindNotice?: string;
	/** Reopen this page on the Tree tab after a cancelled summary chooser. */
	readonly reopenTree?: () => void;
}

/** Page metadata shared by Tern and the terminal overlay. */
export const INSPECT_PAGE: PageProps = { role: "zeta.inspect", dock: 1 };

type BodyState = "idle" | "loading" | "ready" | "error";

/**
 * A body mounted once, on its tab's first activation, in its own reactive root
 * so later tab switches neither remount it nor drop its selection state.
 */
class HistoryBodySlot {
	readonly rev = signal(0);
	#state: BodyState = "idle";
	#body: JSXNode | undefined;
	#bar: JSXNode | undefined;
	#error: string | undefined;
	#started = false;
	#disposed = false;
	#dispose: (() => void) | undefined;

	constructor(
		private readonly mount: (() => JSXNode | Promise<JSXNode | undefined> | undefined) | undefined,
		/** A single returned node is the dock bar (RewindSelector's shape). */
		private readonly singleIsBar = false,
	) {}

	get state(): BodyState {
		return this.#state;
	}

	get error(): string | undefined {
		return this.#error;
	}

	ensure(): void {
		if (this.#started || this.#disposed) return;
		this.#started = true;
		const mount = this.mount;
		if (!mount) return;
		this.#dispose = createRoot(dispose => {
			let result: JSXNode | Promise<JSXNode | undefined> | undefined;
			try {
				result = mount();
			} catch (error) {
				this.#fail(error);
				return dispose;
			}
			if (result !== undefined && typeof (result as Promise<unknown>).then === "function") {
				this.#state = "loading";
				void (result as Promise<JSXNode | undefined>).then(
					value => {
						if (!this.#disposed) this.#adopt(value);
					},
					error => {
						if (!this.#disposed) this.#fail(error);
					},
				);
			} else {
				this.#adopt(result as JSXNode | undefined);
			}
			return dispose;
		});
	}

	body(): JSXNode | undefined {
		this.ensure();
		return this.#body;
	}

	bar(): JSXNode | undefined {
		this.ensure();
		return this.#bar;
	}

	#adopt(result: JSXNode | undefined): void {
		this.#state = "ready";
		if (result === undefined) {
			this.#body = undefined;
			this.#bar = undefined;
		} else if (this.singleIsBar && Array.isArray(result)) {
			const parts = result as readonly JSXNode[];
			if (parts.length >= 2) {
				this.#body = parts[0];
				this.#bar = parts[parts.length - 1];
			} else {
				this.#bar = parts[0];
			}
		} else {
			// Wrap the body in a node created under this slot's root, so its
			// children resolve inside the same owner as the body's own signals.
			this.#body = (
				<col key="history-body-root" gap="none">
					{result}
				</col>
			);
			this.#bar = undefined;
		}
		this.rev.set(untrack(this.rev) + 1);
	}

	#fail(error: unknown): void {
		this.#state = "error";
		this.#error = error instanceof Error ? error.message : String(error);
		this.rev.set(untrack(this.rev) + 1);
	}

	dispose(): void {
		if (this.#disposed) return;
		this.#disposed = true;
		this.#dispose?.();
		this.#dispose = undefined;
	}
}

export class InspectController {
	readonly tabSignal = signal<InspectTab>("sessions");
	readonly rev = signal(0);
	readonly rewindController: RewindSelectorController = {};
	readonly sessionsController: SessionSelectorController = {};
	readonly treeController: TreeSelectorController = {};
	readonly trajectoryModel: TrajectoryViewerModel;
	readonly sessionsSlot: HistoryBodySlot;
	readonly treeSlot: HistoryBodySlot;
	readonly rewindSlot: HistoryBodySlot;
	#contextModel: ContextViewerModel | undefined;
	#contextError: string | undefined;
	#contextBuilt = false;
	#closed = false;

	constructor(readonly options: InspectControllerOptions) {
		this.tabSignal.set(options.initialTab);
		this.trajectoryModel = new TrajectoryViewerModel(
			options.trajectoryData,
			options.trajectoryTerminalRows,
			() => this.close(),
			{
				onTurnAction: options.onTurnAction,
				actionsEnabled: !options.focused,
			},
		);
		this.sessionsSlot = new HistoryBodySlot(
			options.mountSessions
				? () =>
						options.mountSessions!(this.sessionsController, {
							terminalRows: options.trajectoryTerminalRows,
							close: () => this.close(),
						})
				: undefined,
		);
		this.treeSlot = new HistoryBodySlot(
			options.mountTree
				? () =>
						options.mountTree!(this.treeController, {
							close: () => this.close(),
							reopen: () => options.reopenTree?.(),
						})
				: undefined,
		);
		this.rewindSlot = new HistoryBodySlot(
			options.mountRewind ? () => options.mountRewind!(this.rewindController) : undefined,
			true,
		);
		this.ensure(options.initialTab);
		onCleanup(() => this.dispose());
	}

	get tab(): InspectTab {
		return this.tabSignal();
	}

	get contextModel(): ContextViewerModel | undefined {
		this.#ensureContext();
		return this.#contextModel;
	}

	get contextError(): string | undefined {
		this.#ensureContext();
		return this.#contextError;
	}

	#ensureContext(): void {
		if (this.#contextBuilt) return;
		this.#contextBuilt = true;
		try {
			const result = this.options.createContextModel();
			if ("error" in result) this.#contextError = result.error;
			else this.#contextModel = result;
		} catch (error) {
			this.#contextError = error instanceof Error ? error.message : String(error);
		}
	}

	/** Bind the tab's lazy body (context snapshot, session listing, tree, rewind). */
	ensure(tab: InspectTab): void {
		switch (tab) {
			case "sessions":
				this.sessionsSlot.ensure();
				break;
			case "tree":
				this.treeSlot.ensure();
				break;
			case "context":
				this.#ensureContext();
				break;
			case "rewind":
				this.rewindSlot.ensure();
				break;
			case "trajectory":
				break;
		}
	}

	touch(): void {
		this.rev.set(untrack(this.rev) + 1);
	}

	setTab(tab: InspectTab): void {
		if (this.#closed) return;
		if (this.#muted(tab)) return;
		this.ensure(tab);
		if (untrack(this.tabSignal) === tab) return;
		this.tabSignal.set(tab);
		this.touch();
	}

	#muted(tab: InspectTab): boolean {
		// Pickers that switch files or move the main leaf can strand a focused
		// subagent view; only the read-only views stay available there.
		if (this.options.focused) return tab !== "context" && tab !== "trajectory";
		if (tab === "sessions") return this.options.mountSessions === undefined;
		if (tab === "tree") return this.options.mountTree === undefined;
		return false;
	}

	cycle(delta: -1 | 1): void {
		const at = INSPECT_TABS.indexOf(untrack(this.tabSignal));
		for (let step = 1; step <= INSPECT_TABS.length; step++) {
			const next = INSPECT_TABS[(at + delta * step + INSPECT_TABS.length * step) % INSPECT_TABS.length]!;
			if (this.#muted(next)) continue;
			this.setTab(next);
			return;
		}
	}

	close(): void {
		if (this.#closed) return;
		this.#closed = true;
		this.options.onClose();
	}

	dispose(): void {
		this.sessionsSlot.dispose();
		this.treeSlot.dispose();
		this.rewindSlot.dispose();
	}

	/** Shared dock actions; child views handle their own actions first. */
	action(act: string): void {
		if (act === "inspect-close" || act === OVERLAY_CLOSE_ACTION) {
			this.close();
			return;
		}
		if (act === "inspect-back") {
			switch (untrack(this.tabSignal)) {
				case "context":
					this.contextModel?.back();
					this.contextModel?.touch();
					break;
				case "trajectory":
					this.trajectoryModel.back();
					this.trajectoryModel.touch();
					break;
				case "sessions":
				case "tree":
					this.close();
					break;
				case "rewind":
					if (this.options.focused) this.close();
					break;
			}
		}
	}

	key(key: KeyEvent): boolean {
		if (key.kind === "release") return false;
		if (key.id === "tab") {
			this.cycle(1);
			return true;
		}
		if (key.id === "shift+tab") {
			this.cycle(-1);
			return true;
		}
		switch (untrack(this.tabSignal)) {
			case "sessions":
				return this.#pickerKey(this.sessionsSlot, this.sessionsController, key);
			case "tree":
				return this.#pickerKey(this.treeSlot, this.treeController, key);
			case "context":
				return this.contextModel?.key(key.id) ?? false;
			case "trajectory":
				return this.trajectoryModel.key(key.id);
			case "rewind": {
				if (this.options.focused || this.options.rewindNotice) {
					if (key.id === "escape") {
						this.close();
						return true;
					}
					return false;
				}
				if (this.rewindController.onKey?.(key)) return true;
				if (key.id === "escape") {
					this.close();
					return true;
				}
				return false;
			}
		}
	}

	/** Route keys to a hosted picker; Escape closes the page while it loads or when it has no body. */
	#pickerKey(
		slot: HistoryBodySlot,
		controller: SessionSelectorController | TreeSelectorController,
		key: KeyEvent,
	): boolean {
		if (slot.state === "ready" && slot.body() !== undefined) {
			if (controller.onKey?.(key)) return true;
			return false;
		}
		if (key.id === "escape") {
			this.close();
			return true;
		}
		// The body is loading (or has no listing): keep typed keys out of the
		// composer and the global shortcuts until it can take them.
		return true;
	}

	tabItems(): readonly { id: InspectTab; label: TspText }[] {
		const label = (tab: InspectTab, text: string): TspText =>
			this.#muted(tab) ? ([{ t: text, s: "muted" }] satisfies TspText) : text;
		return [
			{ id: "sessions", label: label("sessions", M.ccInspectTabSessions) },
			{ id: "tree", label: label("tree", M.ccInspectTabTree) },
			{ id: "context", label: M.ccInspectTabContext },
			{ id: "trajectory", label: M.ccInspectTabTrajectory },
			{ id: "rewind", label: label("rewind", M.ccInspectTabRewind) },
		];
	}
}

/** The active body of a slot, its loading row, or its empty/unavailable notice. */
function slotContent(slot: HistoryBodySlot, notice: string): JSXNode {
	slot.rev();
	slot.ensure();
	if (slot.error !== undefined) {
		return <text key="history-slot-error" wrap="word" spans={[{ s: "muted", t: slot.error }]} />;
	}
	if (slot.state === "loading") {
		return <text key="history-slot-loading" wrap="word" spans={[{ s: "muted", t: M.ccHistoryLoading }]} />;
	}
	const body = slot.body();
	if (body === undefined) {
		return <text key="history-slot-notice" wrap="word" spans={[{ s: "muted", t: notice }]} />;
	}
	return (
		<col key="history-slot-body" gap="none">
			{body}
		</col>
	);
}

function noticeNode(key: string, text: string, role = "zeta.inspect.notice"): JSXNode {
	return (
		<col key={key} role={role} gap="sm">
			<text wrap="word" spans={[{ s: "muted", t: text }]} />
		</col>
	);
}

function InspectDock(props: { readonly controller: InspectController }): JSXNode {
	return () => {
		props.controller.rev();
		return (
			<ActionRow nodeKey="inspect-dock-actions" variant="split">
				<ActionButton id="inspect-back" label={M.adBack} title={M.adBack} />
				<ActionButton id="inspect-close" label={M.adCloseItem} title={M.adCloseItem} />
			</ActionRow>
		);
	};
}

const InspectTabs = (props: { readonly controller: InspectController }): JSXNode => (
	<row key="inspect-head" role="zeta.inspect.head" align="center" gap="sm">
		<tabs
			key="tabs"
			role="zeta.inspect.tabs"
			items={props.controller.tabItems()}
			active={() => props.controller.tabSignal()}
			variant="segmented"
			onSelect={item => {
				if (isInspectTab(item)) props.controller.setTab(item);
			}}
			onActivate={item => {
				if (isInspectTab(item)) props.controller.setTab(item);
			}}
		/>
		<spacer grow={1} />
		<EscCloseButton act={OVERLAY_CLOSE_ACTION} />
	</row>
);

export function InspectScreen(props: { readonly controller: InspectController }): JSXNode {
	const { controller } = props;
	// Keep the tab strip node stable for the page's lifetime: focus rests on it
	// while its `active` prop updates, so changing tabs never loses the keys.
	const tabs = InspectTabs({ controller });
	if (controller.options.native) return nativeInspectScreen(controller, tabs);
	const noticeText =
		controller.options.rewindNotice ??
		(controller.options.focused ? M.ccTrajectoryRewindFocused : M.ccTrajectoryNoRewind);
	return () => {
		controller.rev();
		const tab = controller.tabSignal();
		controller.ensure(tab);
		switch (tab) {
			case "sessions":
				return [tabs, slotContent(controller.sessionsSlot, M.ccHistorySessionsUnavailable)];
			case "tree":
				return [tabs, slotContent(controller.treeSlot, M.ccHistoryTreeUnavailable)];
			case "context": {
				const model = controller.contextModel;
				const body = model ? (
					<ContextViewer model={model} showActions={false} />
				) : (
					<col key="context-unavailable" role="zeta.context" gap="sm">
						<text wrap="word" spans={[{ s: "muted", t: controller.contextError ?? M.ccContextTitle }]} />
					</col>
				);
				return [tabs, body];
			}
			case "trajectory": {
				const body = <TrajectoryViewer model={controller.trajectoryModel} />;
				return [tabs, body];
			}
			case "rewind": {
				if (controller.options.focused || controller.options.rewindNotice) {
					return [tabs, noticeNode("rewind-notice", noticeText)];
				}
				const body = controller.rewindSlot.body();
				const bar = controller.rewindSlot.bar();
				const parts: JSXNode[] = [tabs];
				if (body !== undefined) {
					parts.push(
						<col key="rewind-body" role="zeta.rewind.body" gap="none">
							{body}
						</col>,
					);
				} else {
					parts.push(noticeNode("rewind-notice", M.ccTrajectoryNoRewind));
				}
				if (bar !== undefined) parts.push(bar);
				return parts;
			}
		}
	};
}

/**
 * Native Tern page: one static main wrapper (tabs + hidden tab panels) and one
 * static dock wrapper (the active tab's bar), so the page surface and its focus
 * survive tab changes and each picker's own signal updates.
 */
function nativeInspectScreen(controller: InspectController, tabs: JSXNode): JSXNode {
	const noRewind = controller.options.focused || controller.options.rewindNotice !== undefined;
	const rewindNotice =
		controller.options.rewindNotice ??
		(controller.options.focused ? M.ccTrajectoryRewindFocused : M.ccTrajectoryNoRewind);
	const sessionsPanel = (
		<col
			key="inspect-sessions-panel"
			role="zeta.history.sessions"
			hidden={() => controller.tabSignal() !== "sessions"}
			gap="none"
		>
			{() =>
				controller.tabSignal() === "sessions"
					? slotContent(controller.sessionsSlot, M.ccHistorySessionsUnavailable)
					: null
			}
		</col>
	);
	const treePanel = (
		<col
			key="inspect-tree-panel"
			role="zeta.history.tree"
			hidden={() => controller.tabSignal() !== "tree"}
			gap="none"
		>
			{() =>
				controller.tabSignal() === "tree" ? slotContent(controller.treeSlot, M.ccHistoryTreeUnavailable) : null
			}
		</col>
	);
	const contextPanel = (
		<col key="inspect-context-panel" hidden={() => controller.tabSignal() !== "context"} gap="none">
			{() => {
				if (controller.tabSignal() !== "context") return null;
				const model = controller.contextModel;
				return model ? (
					<ContextViewer model={model} showActions={false} />
				) : (
					<text
						key="context-unavailable"
						wrap="word"
						spans={[{ s: "muted", t: controller.contextError ?? M.ccContextTitle }]}
					/>
				);
			}}
		</col>
	);
	const trajectoryPanel = (
		<col key="inspect-trajectory-panel" hidden={() => controller.tabSignal() !== "trajectory"} gap="none">
			{() =>
				controller.tabSignal() === "trajectory" ? <TrajectoryViewer model={controller.trajectoryModel} /> : null
			}
		</col>
	);
	const rewindPanel = (
		<col key="inspect-rewind-panel" hidden={() => controller.tabSignal() !== "rewind"} gap="none">
			{() => {
				const active = controller.tabSignal() === "rewind";
				controller.rewindSlot.rev();
				if (!active) return null;
				if (noRewind) return noticeNode("rewind-notice", rewindNotice);
				const body = controller.rewindSlot.body();
				if (body !== undefined) {
					return (
						<col key="rewind-body" role="zeta.rewind.body" gap="none">
							{body}
						</col>
					);
				}
				return noticeNode("rewind-notice", M.ccTrajectoryNoRewind);
			}}
		</col>
	);
	const barWrap = (
		<col
			key="inspect-bar"
			hidden={() => {
				const bar = controller.rewindSlot.bar();
				return controller.tabSignal() !== "rewind" || bar === undefined;
			}}
			gap="none"
		>
			{() => {
				controller.rewindSlot.rev();
				return controller.rewindSlot.bar() ?? null;
			}}
		</col>
	);
	const defaultDock = (
		<col
			key="inspect-default-dock"
			hidden={() => {
				const bar = controller.rewindSlot.bar();
				return controller.tabSignal() === "rewind" && bar !== undefined;
			}}
			gap="none"
		>
			{InspectDock({ controller })}
		</col>
	);
	const main = (
		<col key="inspect-main" role="zeta.inspect.main" gap="none">
			{tabs}
			{sessionsPanel}
			{treePanel}
			{contextPanel}
			{trajectoryPanel}
			{rewindPanel}
		</col>
	);
	const dock = (
		<col key="inspect-dock-wrap" role="zeta.inspect.dock" gap="none">
			{barWrap}
			{defaultDock}
		</col>
	);
	return [main, dock];
}

/** Fullscreen Session history page: page metadata for Tern and OnKey/OnAction routing for both backends. */
export function inspectPageView(controller: InspectController): JSXNode {
	const page: PageProps = {
		...INSPECT_PAGE,
		onClose: () => controller.close(),
	};
	return (
		<overlay
			key="inspect"
			size="full"
			role="zeta.app.screen"
			page={page}
			closeAction={OVERLAY_CLOSE_ACTION}
			onKey={key => controller.key(key)}
			onAction={act => controller.action(act)}
		>
			{InspectScreen({ controller })}
		</overlay>
	);
}
