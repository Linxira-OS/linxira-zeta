/** @jsxImportSource @linxiraos/pi-tui */
/**
 * Unified Inspect page: Context, Trajectory and Rewind share one top tab strip
 * and one page surface. In Tern the strip lives in the page's `main` and the
 * active tab's bottom bar (or the Inspect actions) is its `dock`; in a plain
 * terminal the same nodes paint on the alternate screen, with the tab strip
 * taking the first row and the active view taking the remaining rows.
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
import type { RewindSelectorController } from "../pickers/rewind-selector";
import { ActionButton } from "./common";
import { ContextViewer, type ContextViewerModel } from "./context-viewer";
import { TrajectoryViewer, TrajectoryViewerModel, type TrajectoryTurnActionMessage } from "./trajectory-viewer";

export type InspectTab = "context" | "trajectory" | "rewind";

export const INSPECT_TABS: readonly InspectTab[] = ["context", "trajectory", "rewind"];

export function isInspectTab(value: string): value is InspectTab {
	return value === "context" || value === "trajectory" || value === "rewind";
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
	/** Mounted as the page's main+dock when Rewind is active. */
	readonly mountRewind?: (controller: RewindSelectorController) => JSXNode;
	/** Shown instead of the selector when Rewind is unavailable in this view. */
	readonly rewindNotice?: string;
}

/** Page metadata shared by Tern and the terminal overlay. */
export const INSPECT_PAGE: PageProps = { role: "zeta.inspect", dock: 1 };

export class InspectController {
	readonly tabSignal = signal<InspectTab>("context");
	readonly rev = signal(0);
	readonly rewindController: RewindSelectorController = {};
	readonly trajectoryModel: TrajectoryViewerModel;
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
		if (options.initialTab === "context") this.#ensureContext();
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

	touch(): void {
		this.rev.set(untrack(this.rev) + 1);
	}

	setTab(tab: InspectTab): void {
		if (this.#closed) return;
		if (this.#muted(tab)) return;
		if (tab === "context") this.#ensureContext();
		if (untrack(this.tabSignal) === tab) return;
		this.tabSignal.set(tab);
		this.touch();
	}

	#muted(tab: InspectTab): boolean {
		return tab === "rewind" && this.options.focused;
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

	/** Shared dock actions; child views handle their own actions first. */
	action(act: string): void {
		if (act === "inspect-close") {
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

	tabItems(): readonly { id: InspectTab; label: TspText }[] {
		const mutedRewind = this.options.focused
			? ([{ t: M.ccInspectTabRewind, s: "muted" }] satisfies TspText)
			: M.ccInspectTabRewind;
		return [
			{ id: "context", label: M.ccInspectTabContext },
			{ id: "trajectory", label: M.ccInspectTabTrajectory },
			{ id: "rewind", label: mutedRewind },
		];
	}
}

function InspectDock(props: { readonly controller: InspectController }): JSXNode {
	return () => {
		props.controller.rev();
		return (
			<row key="inspect-dock" role="zeta.inspect.actions" align="center" gap="sm">
				<spacer grow={1} />
				<ActionButton id="inspect-back" label={M.adBack} title={M.adBack} />
				<ActionButton id="inspect-close" label={M.adCloseItem} title={M.adCloseItem} />
			</row>
		);
	};
}

const InspectTabs = (props: { readonly controller: InspectController }): JSXNode => (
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
);

export function InspectScreen(props: { readonly controller: InspectController }): JSXNode {
	const { controller } = props;
	// Keep the tab strip node stable for the page's lifetime: focus rests on it
	// while its `active` prop updates, so changing tabs never loses the keys.
	const tabs = InspectTabs({ controller });
	if (controller.options.native) return nativeInspectScreen(controller, tabs);
	/** RewindSelector owns stateful signals; create it once while its tab is active so its own updates never remount it. */
	let rewindNode: JSXNode | undefined;
	return () => {
		controller.rev();
		const tab = controller.tabSignal();
		if (tab !== "rewind") rewindNode = undefined;
		if (tab === "rewind") {
			if (controller.options.focused || controller.options.rewindNotice) {
				const notice = (
					<col key="rewind-notice" role="zeta.inspect.notice" gap="sm">
						<text
							wrap="word"
							spans={[{ s: "muted", t: controller.options.rewindNotice ?? M.ccTrajectoryRewindFocused }]}
						/>
					</col>
				);
				return [tabs, notice];
			}
			if (rewindNode === undefined) rewindNode = controller.options.mountRewind?.(controller.rewindController);
			if (rewindNode !== undefined) return [tabs, rewindNode];
			const notice = (
				<col key="rewind-notice" role="zeta.inspect.notice">
					<text wrap="word" spans={[{ s: "muted", t: M.ccTrajectoryNoRewind }]} />
				</col>
			);
			return [tabs, notice];
		}
		if (tab === "context") {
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
		const body = <TrajectoryViewer model={controller.trajectoryModel} />;
		return [tabs, body];
	};
}

/**
 * Native Tern page: one static main wrapper (tabs + hidden tab panels) and one
 * static dock wrapper (the active tab's bar), so the page surface and its
 * focus survive tab changes and RewindSelector's own signal updates.
 */
function nativeInspectScreen(controller: InspectController, tabs: JSXNode): JSXNode {
	const noRewind = controller.options.focused || controller.options.rewindNotice !== undefined;
	const noticeText =
		controller.options.rewindNotice ??
		(controller.options.focused ? M.ccTrajectoryRewindFocused : M.ccTrajectoryNoRewind);
	const rewindRev = signal(0);
	let rewindMounted = false;
	let rewindBody: JSXNode | undefined;
	let rewindBar: JSXNode | undefined;
	let disposeRewindRoot: (() => void) | undefined;
	onCleanup(() => {
		disposeRewindRoot?.();
		disposeRewindRoot = undefined;
	});
	const ensureRewind = (): void => {
		if (rewindMounted) return;
		rewindMounted = true;
		if (noRewind) return;
		let mountedNode = false;
		// RewindSelector owns stateful signals and nodes; keep them in a detached
		// root so switching tabs never resets the selection or disposes its tree.
		disposeRewindRoot = createRoot(dispose => {
			const mine = controller.options.mountRewind?.(controller.rewindController);
			if (mine !== undefined) {
				mountedNode = true;
				if (Array.isArray(mine)) {
					const parts = mine as readonly JSXNode[];
					if (parts.length >= 2) {
						rewindBody = (
							<col key="rewind-body" role="zeta.rewind.body" gap="none">
								{parts[0]}
							</col>
						);
						rewindBar = (
							<col key="rewind-bar" hidden={() => controller.tabSignal() !== "rewind"} gap="none">
								{parts[parts.length - 1]}
							</col>
						);
					} else {
						rewindBar = (
							<col key="rewind-bar" hidden={() => controller.tabSignal() !== "rewind"} gap="none">
								{parts[0]}
							</col>
						);
					}
				} else {
					rewindBar = (
						<col key="rewind-bar" hidden={() => controller.tabSignal() !== "rewind"} gap="none">
							{mine}
						</col>
					);
				}
			}
			return dispose;
		});
		if (mountedNode) rewindRev.set(rewindRev() + 1);
	};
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
				rewindRev();
				if (!active && !rewindMounted) return null;
				ensureRewind();
				if (rewindBody !== undefined) return rewindBody;
				if (!active) return null;
				return (
					<col key="rewind-notice" role="zeta.inspect.notice" gap="sm">
						<text wrap="word" spans={[{ s: "muted", t: noticeText }]} />
					</col>
				);
			}}
		</col>
	);
	const defaultDock = (
		<col
			key="inspect-default-dock"
			hidden={() => {
				rewindRev();
				return controller.tabSignal() === "rewind" && rewindBar !== undefined;
			}}
			gap="none"
		>
			{InspectDock({ controller })}
		</col>
	);
	const main = (
		<col key="inspect-main" role="zeta.inspect.main" gap="none">
			{tabs}
			{contextPanel}
			{trajectoryPanel}
			{rewindPanel}
		</col>
	);
	const dock = (
		<col key="inspect-dock-wrap" role="zeta.inspect.dock" gap="none">
			{() => {
				rewindRev();
				if (!rewindMounted && controller.tabSignal() === "rewind") ensureRewind();
				return rewindBar ?? null;
			}}
			{defaultDock}
		</col>
	);
	return [main, dock];
}

/** Fullscreen Inspect overlay: page metadata for Tern and OnKey/OnAction routing for both backends. */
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
			onKey={key => controller.key(key)}
			onAction={act => controller.action(act)}
		>
			{InspectScreen({ controller })}
		</overlay>
	);
}
