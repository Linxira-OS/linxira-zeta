// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
// Zeta modification; see terminal/ZETA-MODIFICATIONS.md.

import type { BlockNodeModel } from "@/app/block/blocktypes";
import { setBadge } from "@/app/store/badge";
import { getFileSubject } from "@/app/store/wps";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import {
	atoms,
	fetchWaveFile,
	getApi,
	getOverrideConfigAtom,
	getSettingsKeyAtom,
	globalStore,
	isDev,
	openLink,
	WOS,
} from "@/store/global";
import * as services from "@/store/services";
import { isPasteTraceEnabled, pasteTrace } from "@/util/paste-trace";
import { PLATFORM, PlatformMacOS } from "@/util/platformutil";
import { base64ToArray, fireAndForget } from "@/util/util";
import { FitAddon } from "@xterm/addon-fit";
import { ImageAddon } from "@xterm/addon-image";
import { SearchAddon } from "@xterm/addon-search";
import { SerializeAddon } from "@xterm/addon-serialize";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import * as TermTypes from "@xterm/xterm";
import { Terminal } from "@xterm/xterm";
import debug from "debug";
import * as jotai from "jotai";
import { debounce } from "throttle-debounce";
import {
	KittyGraphicsScanner,
	KittyGraphicsSession,
	KittyImageOverlay,
	type KittyAnchor,
} from "./kittygraphics";
import {
	handleOsc16162Command,
	handleOsc52Command,
	handleOsc7Command,
	isClaudeCodeCommand,
	type ShellIntegrationStatus,
} from "./osc-handlers";
import { makeTermLinkHandlers } from "./term-links";
import { watchDevicePixelRatio } from "./termmetrics";
import { resolveTermRenderer } from "./termrenderer";
import { createInlineImageAddon, resolveInlineImagesEnabled } from "./terminlineimages";
import {
	bufferLinesToText,
	createTempFileFromBlob,
	normalizeCursorStyle,
	quoteForPosixShell,
	trimTerminalSelection,
	terminalClipboardItems,
} from "./termutil";
import { chooseFocusTarget } from "./tsp/focus-target";
import { SURFACE_INPUT_FEATURE, TspHost, type TspHostSnapshot } from "./tsp/host";
import { registerTspHost, unregisterTspHost } from "./tsp/host-registry";
import { pasteClipboard, surfacePasteSelection } from "./tsp/surface-input";

const dlog = debug("wave:termwrap");

const TermFileName = "term";
const TermCacheFileName = "cache:term:full";
const MinDataProcessedForCache = 100 * 1024;
const MaxRepaintTransactionMs = 2000;

// detect webgl support. The probe creates a real GPU context, so release it
// immediately; Chromium caps live contexts and a leaked probe can evict a
// terminal's own context later. This only queries the browser's existing GPU
// policy -- no Chromium flags are forced.
function detectWebGLSupport(): boolean {
	try {
		const canvas = document.createElement("canvas");
		const ctx = canvas.getContext("webgl2");
		if (ctx == null) {
			return false;
		}
		(ctx as WebGL2RenderingContext).getExtension("WEBGL_lose_context")?.loseContext();
		return true;
	} catch (e) {
		return false;
	}
}

export const WebGLSupported = detectWebGLSupport();
let loggedWebGL = false;

/** The slice of xterm's private core the Kitty renderer needs; xterm does not type it. */
interface TermCoreAccess {
	_renderService?: {
		dimensions?: {
			css?: {
				cell?: { width?: number; height?: number };
			};
		};
	};
	_inputHandler?: {
		cursorForward?: (handler: { params: number[] }) => void;
		cursorDown?: (handler: { params: number[] }) => void;
	};
}

function termCore(terminal: Terminal): TermCoreAccess | undefined {
	// xterm keeps cursor and cell metrics behind _core; the image addon uses the same surface.
	return (terminal as unknown as { _core?: TermCoreAccess })._core;
}

/** Whether a CSS colour is dark, using WCAG relative luminance. */
export function isDarkBackground(color?: string): boolean {
	if (color) {
		const hex = /^#([0-9a-f]{3,8})$/i.exec(color.trim());
		if (hex) {
			let digits = hex[1]!;
			if (digits.length === 3 || digits.length === 4) {
				digits = digits
					.slice(0, 3)
					.split("")
					.map(digit => digit + digit)
					.join("");
			}
			if (digits.length === 6 || digits.length === 8) {
				if (digits.length === 8 && digits.slice(6) === "00") {
					return prefersDarkScheme();
				}
				const r = parseInt(digits.slice(0, 2), 16);
				const g = parseInt(digits.slice(2, 4), 16);
				const b = parseInt(digits.slice(4, 6), 16);
				return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.5;
			}
		}
		const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(color.trim());
		if (rgb) {
			const r = Number(rgb[1]);
			const g = Number(rgb[2]);
			const b = Number(rgb[3]);
			return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.5;
		}
	}
	return prefersDarkScheme();
}

function prefersDarkScheme(): boolean {
	try {
		return globalThis.window?.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
	} catch {
		return true;
	}
}

type TermWrapOptions = {
	keydownHandler?: (e: KeyboardEvent) => boolean;
	useWebGl?: boolean;
	sendDataHandler?: (data: string) => void;
	nodeModel?: BlockNodeModel;
	/** Inline SIXEL/iTerm2 images; absent means enabled. */
	enableInlineImages?: boolean;
	/** Local Windows pseudoconsole, including a pane launching wsl.exe. */
	conpty?: boolean;
	/** The terminal theme's opaque background, used for the TSP hello reply. */
	themeBackground?: string;
};

export class TermWrap {
	tabId: string;
	blockId: string;
	ptyOffset: number;
	dataBytesProcessed: number;
	terminal: Terminal;
	connectElem: HTMLDivElement;
	fitAddon: FitAddon;
	searchAddon: SearchAddon;
	serializeAddon: SerializeAddon;
	mainFileSubject: SubjectWithRef<WSFileEventData>;
	loaded: boolean;
	heldData: Uint8Array[];
	handleResize_debounced: () => void;
	hasResized: boolean;
	multiInputCallback: (data: string) => void;
	sendDataHandler: (data: string) => void;
	onSearchResultsDidChange?: (result: { resultIndex: number; resultCount: number }) => void;
	toDispose: TermTypes.IDisposable[] = [];
	webglAddon: WebglAddon | null = null;
	webglContextLossDisposable: TermTypes.IDisposable | null = null;
	webglEnabledAtom: jotai.PrimitiveAtom<boolean>;
	/** Upstream SIXEL/iTerm2 image addon; null when disabled or unavailable. */
	imageAddon: ImageAddon | null = null;
	inlineImagesEnabled: boolean;
	/** Kitty graphics protocol scanner and store. */
	kittyGraphicsScanner: KittyGraphicsScanner | null = null;
	kittyGraphicsSession: KittyGraphicsSession | null = null;
	kittyGraphicsOverlay: KittyImageOverlay | null = null;
	lastUpdated: number;
	promptMarkers: TermTypes.IMarker[] = [];
	shellIntegrationStatusAtom: jotai.PrimitiveAtom<ShellIntegrationStatus | null>;
	lastCommandAtom: jotai.PrimitiveAtom<string | null>;
	claudeCodeActiveAtom: jotai.PrimitiveAtom<boolean>;
	nodeModel: BlockNodeModel; // this can be null
	hoveredLinkUri: string | null = null;
	onLinkHover?: (uri: string | null, mouseX: number, mouseY: number, showUrl: boolean) => void;

	/** TSP host: strips protocol messages from the pty stream and owns surface documents. */
	tspHost: TspHost | null = null;
	/** The host's latest immutable snapshot, for a later React surface renderer. */
	tspSnapshotAtom: jotai.PrimitiveAtom<TspHostSnapshot>;
	/** DOM container a renderer replaces the xterm viewport with once TSP is active. */
	tspSurfaceHost: HTMLDivElement | null = null;
	tspMotionSettingUnsub: (() => void) | null = null;
	tspVisibilityListener: (() => void) | null = null;
	/** One warning per loss of the TSP focus target, not one per keystroke. */
	private tspFocusLossReported = false;
	private pendingPaste: Promise<void> | undefined;

	// dev only (for debugging)
	recentWrites: { idx: number; data: string; ts: number }[] = [];
	recentWritesCounter: number = 0;

	// for repaint transaction scrolling behavior
	lastClearScrollbackTs: number = 0;
	lastMode2026SetTs: number = 0;
	lastMode2026ResetTs: number = 0;
	inSyncTransaction: boolean = false;
	inRepaintTransaction: boolean = false;
	/** The user was following the bottom when the repaint cleared scrollback. */
	repaintWasAtBottom: boolean = false;

	constructor(
		tabId: string,
		blockId: string,
		connectElem: HTMLDivElement,
		options: TermTypes.ITerminalOptions & TermTypes.ITerminalInitOnlyOptions,
		waveOptions: TermWrapOptions,
	) {
		this.loaded = false;
		this.tabId = tabId;
		this.blockId = blockId;
		this.sendDataHandler = waveOptions.sendDataHandler;
		this.nodeModel = waveOptions.nodeModel;
		this.inlineImagesEnabled = resolveInlineImagesEnabled(waveOptions.enableInlineImages);
		this.ptyOffset = 0;
		this.dataBytesProcessed = 0;
		this.hasResized = false;
		this.lastUpdated = Date.now();
		this.promptMarkers = [];
		this.shellIntegrationStatusAtom = jotai.atom(null) as jotai.PrimitiveAtom<ShellIntegrationStatus | null>;
		this.lastCommandAtom = jotai.atom(null) as jotai.PrimitiveAtom<string | null>;
		this.claudeCodeActiveAtom = jotai.atom(false);
		this.webglEnabledAtom = jotai.atom(false) as jotai.PrimitiveAtom<boolean>;
		const linkHandlers = makeTermLinkHandlers(
			PLATFORM === PlatformMacOS,
			uri => fireAndForget(() => openLink(uri)),
			(uri, x, y, showUrl) => {
				this.hoveredLinkUri = uri;
				this.onLinkHover?.(uri, x, y, showUrl);
			},
		);
		this.terminal = new Terminal({
			...options,
			linkHandler: {
				activate: linkHandlers.activate,
				hover: linkHandlers.osc8Hover,
				leave: linkHandlers.leave,
			},
		});
		this.fitAddon = new FitAddon();
		this.serializeAddon = new SerializeAddon();
		this.searchAddon = new SearchAddon();
		this.terminal.loadAddon(this.searchAddon);
		this.terminal.loadAddon(this.fitAddon);
		this.terminal.loadAddon(this.serializeAddon);
		this.terminal.loadAddon(
			new WebLinksAddon(linkHandlers.activate, { hover: linkHandlers.hover, leave: linkHandlers.leave }),
		);
		this.setTermRenderer(resolveTermRenderer(WebGLSupported, waveOptions.useWebGl));
		// Register OSC handlers
		this.terminal.parser.registerOscHandler(7, (data: string) => {
			try {
				return handleOsc7Command(data, this.blockId, this.loaded);
			} catch (e) {
				console.error("[termwrap] osc 7 handler error", this.blockId, e);
				return false;
			}
		});
		this.terminal.parser.registerOscHandler(52, (data: string) => {
			try {
				return handleOsc52Command(data, this.blockId, this.loaded, this);
			} catch (e) {
				console.error("[termwrap] osc 52 handler error", this.blockId, e);
				return false;
			}
		});
		this.terminal.parser.registerOscHandler(16162, (data: string) => {
			try {
				return handleOsc16162Command(data, this.blockId, this.loaded, this);
			} catch (e) {
				console.error("[termwrap] osc 16162 handler error", this.blockId, e);
				return false;
			}
		});
		this.toDispose.push(
			this.terminal.parser.registerCsiHandler({ final: "J" }, params => {
				if (params == null || params.length < 1) {
					return false;
				}
				if (params[0] === 2) {
					this.kittyGraphicsOverlay?.clearVisible();
				}
				if (params[0] === 3) {
					this.lastClearScrollbackTs = Date.now();
					if (this.inSyncTransaction) {
						const buf = this.terminal.buffer.active;
						this.repaintWasAtBottom = buf.viewportY >= buf.baseY;
						console.log("[termwrap] repaint transaction starting");
						this.inRepaintTransaction = true;
					}
				}
				return false;
			}),
		);
		this.toDispose.push(
			this.terminal.parser.registerCsiHandler({ prefix: "?", final: "h" }, params => {
				if (params == null || params.length < 1) {
					return false;
				}
				if (params[0] === 2026) {
					this.lastMode2026SetTs = Date.now();
					this.inSyncTransaction = true;
				}
				return false;
			}),
		);
		this.toDispose.push(
			this.terminal.parser.registerCsiHandler({ prefix: "?", final: "l" }, params => {
				if (params == null || params.length < 1) {
					return false;
				}
				if (params[0] === 2026) {
					this.lastMode2026ResetTs = Date.now();
					this.inSyncTransaction = false;
					const wasRepaint = this.inRepaintTransaction;
					const wasAtBottom = this.repaintWasAtBottom;
					this.inRepaintTransaction = false;
					this.repaintWasAtBottom = false;
					if (
						wasRepaint &&
						wasAtBottom &&
						this.terminal.buffer.active.type !== "alternate" &&
						Date.now() - this.lastClearScrollbackTs <= MaxRepaintTransactionMs
					) {
						setTimeout(() => {
							console.log("[termwrap] repaint transaction complete, scrolling to bottom");
							this.terminal.scrollToBottom();
						}, 20);
					}
				}
				return false;
			}),
		);
		this.toDispose.push(
			this.terminal.onBell(() => {
				if (!this.loaded) {
					return true;
				}
				console.log("BEL received in terminal", this.blockId);
				const bellSoundEnabled = globalStore.get(getOverrideConfigAtom(this.blockId, "term:bellsound")) ?? false;
				if (bellSoundEnabled) {
					fireAndForget(() => RpcApi.ElectronSystemBellCommand(TabRpcClient, { route: "electron" }));
				}
				const bellIndicatorEnabled =
					globalStore.get(getOverrideConfigAtom(this.blockId, "term:bellindicator")) ?? false;
				if (bellIndicatorEnabled) {
					setBadge(this.blockId, { icon: "bell", color: "#fbbf24", priority: 1 });
				}
				return true;
			}),
		);
		this.terminal.attachCustomKeyEventHandler((e: KeyboardEvent) => {
			if (!waveOptions.keydownHandler) {
				return true;
			}
			return waveOptions.keydownHandler(e);
		});
		this.connectElem = connectElem;
		this.mainFileSubject = null;
		this.heldData = [];
		this.handleResize_debounced = debounce(50, this.handleResize.bind(this));
		this.terminal.open(this.connectElem);
		this.initializeInlineImages();

		const tracePaste = isPasteTraceEnabled();
		this.tspHost = new TspHost({
			send: data => {
				if (tracePaste) {
					pasteTrace(`tsp-send pane=${this.blockId} transport=${waveOptions.conpty ? "conpty" : "apc"}`);
				}
				this.sendDataHandler?.(data);
			},
			cols: () => this.terminal.cols,
			dark: isDarkBackground(waveOptions.themeBackground),
			reduceMotion: globalStore.get(atoms.prefersReducedMotionAtom),
			visible: typeof document === "undefined" ? true : !document.hidden,
			features: ["blobs", "settle", "adopt", "dock", "aside", "reduce-motion", "scroll", "flow", "font", "styles", "annotate", SURFACE_INPUT_FEATURE],
			replyFraming: waveOptions.conpty ? "conpty" : "apc",
		});
		registerTspHost(this.blockId, this.tspHost);
		this.tspSnapshotAtom = jotai.atom(this.tspHost.getSnapshot());
		this.tspHost.subscribe(snapshot => {
			globalStore.set(this.tspSnapshotAtom, snapshot);
			this.syncTspSurface(snapshot);
		});
		this.tspMotionSettingUnsub = globalStore.sub(atoms.prefersReducedMotionAtom, () => {
			this.tspHost?.setReduceMotion(globalStore.get(atoms.prefersReducedMotionAtom));
		});
		if (typeof document !== "undefined") {
			this.tspVisibilityListener = () => this.tspHost?.setVisible(!document.hidden);
			document.addEventListener("visibilitychange", this.tspVisibilityListener);
		}

		const dragoverHandler = (e: DragEvent) => {
			e.preventDefault();
			if (e.dataTransfer) {
				e.dataTransfer.dropEffect = "copy";
			}
		};
		const dropHandler = (e: DragEvent) => {
			e.preventDefault();
			if (!e.dataTransfer || e.dataTransfer.files.length === 0) {
				return;
			}
			const paths: string[] = [];
			for (let i = 0; i < e.dataTransfer.files.length; i++) {
				const file = e.dataTransfer.files[i];
				const filePath = getApi().getPathForFile(file);
				if (filePath) {
					paths.push(quoteForPosixShell(filePath));
				}
			}
			if (paths.length > 0) {
				this.terminal.paste(paths.join(" ") + " ");
			}
		};
		this.connectElem.addEventListener("dragover", dragoverHandler);
		this.connectElem.addEventListener("drop", dropHandler);
		this.toDispose.push({
			dispose: () => {
				this.connectElem.removeEventListener("dragover", dragoverHandler);
				this.connectElem.removeEventListener("drop", dropHandler);
			},
		});
		this.handleResize();
		this.toDispose.push({
			dispose: watchDevicePixelRatio(() => {
				// xterm measured glyphs at the old DPR; repaint and re-fit on the
				// new display before the user sees blurred/stale cells.
				this.refreshRendererAfterMetricsChange();
				this.handleResize_debounced();
			}),
		});
		const pasteHandler = this.pasteHandler.bind(this);
		this.connectElem.addEventListener("paste", pasteHandler, true);
		this.toDispose.push({
			dispose: () => {
				this.connectElem.removeEventListener("paste", pasteHandler, true);
			},
		});
	}

	/**
	 * Loads the upstream SIXEL/iTerm2 image addon. A missing/broken addon or a
	 * failed activation disables graphics for this terminal only; text output
	 * and the existing renderer keep working.
	 */
	private initializeInlineImages(): void {
		if (!this.inlineImagesEnabled) {
			return;
		}
		this.initializeKittyGraphics();
		this.kittyGraphicsScanner = new KittyGraphicsScanner({
			replaceSequence: event => this.kittyGraphicsSession?.markerFor(event) ?? "",
		});
		const addon = createInlineImageAddon(ImageAddon, true);
		if (addon == null) {
			this.inlineImagesEnabled = false;
			console.warn("[termwrap] inline image addon unavailable, continuing without graphics", this.blockId);
			return;
		}
		try {
			this.terminal.loadAddon(addon);
		} catch (e) {
			try {
				addon.dispose();
			} catch {
				/* the addon may have partially activated */
			}
			this.inlineImagesEnabled = false;
			console.warn("[termwrap] inline image addon failed to load, continuing without graphics", this.blockId, e);
			return;
		}
		this.imageAddon = addon;
	}

	/**
	 * Kitty graphics is rendered by our own overlay rather than the upstream image addon. The
	 * scanner replaces each APC G sequence with a private CSI marker; the handler below runs at
	 * the same point in xterm's parse stream, so placements see the right cursor position.
	 */
	private initializeKittyGraphics(): void {
		try {
			this.kittyGraphicsSession = new KittyGraphicsSession({
				cursor: () => {
					const buffer = this.terminal.buffer.active;
					return {
						col: buffer.cursorX,
						line: buffer.baseY + buffer.cursorY,
						viewportY: buffer.viewportY,
						rows: this.terminal.rows,
						cols: this.terminal.cols,
						bufferType: buffer.type === "alternate" ? "alternate" : "normal",
					};
				},
				createAnchor: () => this.createKittyAnchor(),
				moveCursor: (columns, rows) => this.moveKittyCursor(columns, rows),
				cellSize: () => {
					const dimensions = termCore(this.terminal)?._renderService?.dimensions;
					return {
						width: dimensions?.css?.cell?.width ?? 0,
						height: dimensions?.css?.cell?.height ?? 0,
					};
				},
				changed: () => this.kittyGraphicsOverlay?.requestRedraw(),
				respond: data => {
					if (this.loaded) {
						this.sendDataHandler?.(data);
					}
				},
			});
			this.kittyGraphicsOverlay = new KittyImageOverlay(this.terminal, this.kittyGraphicsSession);
			this.toDispose.push(
				this.terminal.parser.registerCsiHandler({ prefix: ">", final: "z" }, params => {
					this.kittyGraphicsSession?.handleMarker(params);
					return true;
				})
			);
			this.toDispose.push(
				this.terminal.parser.registerEscHandler({ final: "c" }, () => {
					this.kittyGraphicsSession?.reset();
					return false;
				})
			);
		} catch (e) {
			this.kittyGraphicsSession = null;
			this.kittyGraphicsOverlay = null;
			console.warn("[termwrap] Kitty graphics failed to initialize, continuing without it", this.blockId, e);
		}
	}

	/** Anchor a Kitty placement to the current line so it scrolls with text. */
	private createKittyAnchor(): KittyAnchor {
		const buffer = this.terminal.buffer.active;
		if (buffer.type === "alternate") {
			const line = buffer.baseY + buffer.cursorY;
			return { line, dispose: () => {} };
		}
		const marker = this.terminal.registerMarker(0);
		if (marker == null) {
			const line = buffer.baseY + buffer.cursorY;
			return { line, dispose: () => {} };
		}
		let disposed = false;
		return {
			get line() {
				return marker.line;
			},
			onDispose: handler => {
				marker.onDispose(handler);
			},
			dispose() {
				if (disposed) {
					return;
				}
				disposed = true;
				marker.dispose();
			},
		};
	}

	/**
	 * Apply the Kitty cursor movement rule through xterm's input handler. Calling it from the
	 * marker handler makes the move happen at the sequence position instead of after the write.
	 */
	private moveKittyCursor(columns: number, rows: number): void {
		const inputHandler = termCore(this.terminal)?._inputHandler;
		if (inputHandler == null) {
			return;
		}
		if (columns > 0) {
			inputHandler.cursorForward?.({ params: [columns] });
		}
		if (rows > 0) {
			inputHandler.cursorDown?.({ params: [rows] });
		}
	}

	getZoneId(): string {
		return this.blockId;
	}

	/** Update the host's appearance without rebuilding the terminal. */
	setTspTheme(background: string): void {
		this.tspHost?.setTheme(isDarkBackground(background));
	}

	/** The container a later surface renderer mounts into; null until TSP is active. */
	getTspSurfaceContainer(): HTMLDivElement | null {
		return this.tspSurfaceHost;
	}

	private ensureTspSurfaceContainer(): HTMLDivElement {
		if (this.tspSurfaceHost) {
			return this.tspSurfaceHost;
		}
		const container = document.createElement("div");
		container.className = "tsp-surface-host";
		container.tabIndex = -1;
		container.setAttribute("role", "presentation");
		container.style.display = "none";
		this.connectElem.style.position = "relative";
		this.connectElem.appendChild(container);
		this.tspSurfaceHost = container;
		return container;
	}

	/** Hide xterm only once an open/frame proves a TSP guest owns the viewport. */
	private syncTspSurface(snapshot: TspHostSnapshot): void {
		if (snapshot.active && !snapshot.disposed) {
			const host = this.ensureTspSurfaceContainer();
			host.style.display = "block";
			const xterm = this.terminal.element;
			if (xterm && !xterm.inert) {
				const hadFocus = xterm.contains(document.activeElement);
				xterm.inert = true;
				xterm.style.visibility = "hidden";
				if (hadFocus) host.focus({ preventScroll: true });
			}
			return;
		}
		const hadFocus = this.tspSurfaceHost?.contains(document.activeElement);
		if (this.tspSurfaceHost) this.tspSurfaceHost.style.display = "none";
		const xterm = this.terminal.element;
		if (xterm) {
			xterm.inert = false;
			xterm.style.removeProperty("visibility");
		}
		if (hadFocus) this.terminal.focus();
	}

	/** Restore pane focus without taking it away from a visible control. */
	focusInput(restoreField = false): void {
		const host = this.tspSurfaceHost;
		const snapshot = this.tspHost?.getSnapshot();
		if (!host || !snapshot?.active) {
			this.tspFocusLossReported = false;
			this.terminal.focus();
			return;
		}
		let lost = false;
		const focus = chooseFocusTarget({
			host,
			snapshot,
			activeElement: document.activeElement,
			restoreField,
			onNoFocusTarget: () => {
				lost = true;
				// A disposed/stale page can leave the host without any editable
				// control. Say so once instead of silently keeping every keystroke.
				if (this.tspFocusLossReported) return;
				this.tspFocusLossReported = true;
				console.warn("[termwrap] TSP page has no focusable field", this.blockId, {
					connected: host.isConnected,
					activeSurface: snapshot.activeSurfaceId,
				});
			},
		});
		// Null means a visible control already owns the caret (or none can take
		// it): a refocus would only flicker it and can drop an IME composition.
		if (!focus) {
			if (!lost) this.tspFocusLossReported = false;
			return;
		}
		this.tspFocusLossReported = false;
		if (document.activeElement === focus) return;
		focus.focus({ preventScroll: true });
	}

	setCursorStyle(cursorStyle: string) {
		this.terminal.options.cursorStyle = normalizeCursorStyle(cursorStyle);
	}

	setCursorBlink(cursorBlink: boolean) {
		this.terminal.options.cursorBlink = cursorBlink ?? false;
	}

	setTermRenderer(renderer: "webgl" | "dom") {
		if (renderer === "webgl") {
			if (this.webglAddon != null) {
				return;
			}
			if (!WebGLSupported) {
				renderer = "dom";
			}
		} else {
			if (this.webglAddon == null) {
				return;
			}
		}
		if (this.webglAddon != null) {
			this.webglContextLossDisposable?.dispose();
			this.webglContextLossDisposable = null;
			this.webglAddon.dispose();
			this.webglAddon = null;
			globalStore.set(this.webglEnabledAtom, false);
		}
		if (renderer === "webgl") {
			let addon: WebglAddon;
			try {
				addon = new WebglAddon();
			} catch (e) {
				console.warn("[termwrap] WebGL renderer unavailable, staying on DOM", this.blockId, e);
				globalStore.set(this.webglEnabledAtom, false);
				return;
			}
			try {
				this.webglContextLossDisposable = addon.onContextLoss(() => {
					this.setTermRenderer("dom");
				});
				this.terminal.loadAddon(addon);
			} catch (e) {
				this.webglContextLossDisposable?.dispose();
				this.webglContextLossDisposable = null;
				addon.dispose();
				console.warn("[termwrap] WebGL addon failed to load, staying on DOM", this.blockId, e);
				globalStore.set(this.webglEnabledAtom, false);
				return;
			}
			this.webglAddon = addon;
			globalStore.set(this.webglEnabledAtom, true);
			this.terminal.refresh(0, Math.max(0, this.terminal.rows - 1));
			if (!loggedWebGL) {
				console.log("loaded webgl!");
				loggedWebGL = true;
			}
		}
	}

	/** Repaint after font metrics/DPR changes so xterm discards stale glyph metrics. */
	private refreshRendererAfterMetricsChange(): void {
		try {
			this.terminal.clearTextureAtlas();
			this.terminal.refresh(0, Math.max(0, this.terminal.rows - 1));
		} catch (e) {
			dlog("renderer refresh after metrics change failed", e);
		}
	}

	getTermRenderer(): "webgl" | "dom" {
		return this.webglAddon != null ? "webgl" : "dom";
	}

	isWebGlEnabled(): boolean {
		return this.webglAddon != null;
	}

	async initTerminal() {
		const copyOnSelectAtom = getSettingsKeyAtom("term:copyonselect");
		const trimTrailingWhitespaceAtom = getSettingsKeyAtom("term:trimtrailingwhitespace");
		this.toDispose.push(this.terminal.onData(this.handleTermData.bind(this)));
		this.toDispose.push(
			this.terminal.onSelectionChange(
				debounce(50, () => {
					if (!globalStore.get(copyOnSelectAtom)) {
						return;
					}
					// Don't copy-on-select when the search bar has focus — navigating
					// search results changes the terminal selection programmatically.
					const active = document.activeElement;
					if (active != null && active.closest(".search-container") != null) {
						return;
					}
					let selectedText = this.terminal.getSelection();
					if (selectedText.length > 0) {
						if (globalStore.get(trimTrailingWhitespaceAtom) !== false) {
							selectedText = trimTerminalSelection(selectedText);
						}
						navigator.clipboard.writeText(selectedText);
					}
				}),
			),
		);
		if (this.onSearchResultsDidChange != null) {
			this.toDispose.push(this.searchAddon.onDidChangeResults(this.onSearchResultsDidChange.bind(this)));
		}

		this.mainFileSubject = getFileSubject(this.getZoneId(), TermFileName);
		this.mainFileSubject.subscribe(this.handleNewFileSubjectData.bind(this));

		try {
			const rtInfo = await RpcApi.GetRTInfoCommand(TabRpcClient, {
				oref: WOS.makeORef("block", this.blockId),
			});
			let shellState: ShellIntegrationStatus = null;

			if (rtInfo && rtInfo["shell:integration"]) {
				shellState = rtInfo["shell:state"] as ShellIntegrationStatus;
				globalStore.set(this.shellIntegrationStatusAtom, shellState || null);
			} else {
				globalStore.set(this.shellIntegrationStatusAtom, null);
			}

			const lastCmd = rtInfo ? rtInfo["shell:lastcmd"] : null;
			const isCC = shellState === "running-command" && isClaudeCodeCommand(lastCmd);
			globalStore.set(this.lastCommandAtom, lastCmd || null);
			globalStore.set(this.claudeCodeActiveAtom, isCC);
		} catch (e) {
			console.log("Error loading runtime info:", e);
		}

		try {
			await this.loadInitialTerminalData();
		} finally {
			this.loaded = true;
		}
		this.runProcessIdleTimeout();
	}

	dispose() {
		this.tspMotionSettingUnsub?.();
		this.tspMotionSettingUnsub = null;
		if (this.tspVisibilityListener && typeof document !== "undefined") {
			document.removeEventListener("visibilitychange", this.tspVisibilityListener);
		}
		this.tspVisibilityListener = null;
		if (this.tspHost) unregisterTspHost(this.blockId, this.tspHost);
		this.tspHost?.dispose();
		this.tspHost = null;
		this.tspSurfaceHost?.remove();
		this.tspSurfaceHost = null;
		this.connectElem.style.removeProperty("position");
		this.terminal.element?.style.removeProperty("opacity");
		this.terminal.element?.style.removeProperty("visibility");
		this.terminal.element?.style.removeProperty("pointer-events");
		this.promptMarkers.forEach(marker => {
			try {
				marker.dispose();
			} catch (_) {
				/* nothing */
			}
		});
		this.promptMarkers = [];
		this.webglContextLossDisposable?.dispose();
		this.webglContextLossDisposable = null;
		this.imageAddon?.dispose();
		this.imageAddon = null;
		this.kittyGraphicsOverlay?.dispose();
		this.kittyGraphicsOverlay = null;
		this.kittyGraphicsSession?.dispose();
		this.kittyGraphicsSession = null;
		this.kittyGraphicsScanner?.reset();
		this.kittyGraphicsScanner = null;
		this.terminal.dispose();
		this.toDispose.forEach(d => {
			try {
				d.dispose();
			} catch (_) {
				/* nothing */
			}
		});
		this.mainFileSubject.release();
	}

	handleTermData(data: string) {
		if (!this.loaded) {
			return;
		}

		this.sendDataHandler?.(data);
		this.multiInputCallback?.(data);
	}

	addFocusListener(focusFn: () => void) {
		this.terminal.textarea.addEventListener("focus", focusFn);
	}

	handleNewFileSubjectData(msg: WSFileEventData) {
		if (msg.fileop == "truncate") {
			this.terminal.clear();
			this.terminal.refresh(0, Math.max(0, this.terminal.rows - 1));
			this.heldData = [];
			this.tspHost?.reset();
			this.imageAddon?.reset();
			this.kittyGraphicsSession?.reset();
			this.kittyGraphicsScanner?.reset();
		} else if (msg.fileop == "append") {
			const decodedData = base64ToArray(msg.data64);
			if (this.loaded) {
				this.doTerminalWrite(decodedData, null);
			} else {
				this.heldData.push(decodedData);
			}
		} else {
			console.log("bad fileop for terminal", msg);
			return;
		}
	}

	doTerminalWrite(data: string | Uint8Array, setPtyOffset?: number): Promise<void> {
		if (isDev() && this.loaded) {
			const dataStr = data instanceof Uint8Array ? new TextDecoder().decode(data) : data;
			this.recentWrites.push({ idx: this.recentWritesCounter++, ts: Date.now(), data: dataStr });
			if (this.recentWrites.length > 50) {
				this.recentWrites.shift();
			}
		}
		let resolve: () => void = null;
		const prtn = new Promise<void>((presolve, _) => {
			resolve = presolve;
		});
		const writeData = this.scanForKittyGraphics(this.tspHost ? this.tspHost.accept(data) : data);
		const finishWrite = () => {
			if (setPtyOffset != null) {
				this.ptyOffset = setPtyOffset;
			} else {
				this.ptyOffset += data.length;
				this.dataBytesProcessed += data.length;
			}
			this.lastUpdated = Date.now();
			resolve();
		};
		if (writeData instanceof Uint8Array ? writeData.byteLength === 0 : writeData.length === 0) {
			finishWrite();
			return prtn;
		}
		this.terminal.write(writeData, finishWrite);
		return prtn;
	}

	/**
	 * Strip Kitty APC G sequences before xterm sees them. Each sequence has already been replaced
	 * by a private CSI marker that the session handler consumes at the same parse position.
	 */
	private scanForKittyGraphics(data: string | Uint8Array): string | Uint8Array {
		if (this.kittyGraphicsScanner == null) {
			return data;
		}
		return this.kittyGraphicsScanner.accept(data).data;
	}

	async loadInitialTerminalData(): Promise<void> {
		const startTs = Date.now();
		const zoneId = this.getZoneId();
		const { data: cacheData, fileInfo: cacheFile } = await fetchWaveFile(zoneId, TermCacheFileName);
		let ptyOffset = 0;
		if (cacheFile != null) {
			ptyOffset = cacheFile.meta["ptyoffset"] ?? 0;
			if (cacheData.byteLength > 0) {
				const curTermSize: TermSize = { rows: this.terminal.rows, cols: this.terminal.cols };
				const fileTermSize: TermSize = cacheFile.meta["termsize"];
				let didResize = false;
				if (
					fileTermSize != null &&
					(fileTermSize.rows != curTermSize.rows || fileTermSize.cols != curTermSize.cols)
				) {
					console.log("terminal restore size mismatch, temp resize", fileTermSize, curTermSize);
					this.terminal.resize(fileTermSize.cols, fileTermSize.rows);
					didResize = true;
				}
				this.doTerminalWrite(cacheData, ptyOffset);
				if (didResize) {
					this.terminal.resize(curTermSize.cols, curTermSize.rows);
				}
			}
		}
		const { data: mainData, fileInfo: mainFile } = await fetchWaveFile(zoneId, TermFileName, ptyOffset);
		console.log(
			`terminal loaded cachefile:${cacheData?.byteLength ?? 0} main:${mainData?.byteLength ?? 0} bytes, ${Date.now() - startTs}ms`,
		);
		if (mainFile != null) {
			await this.doTerminalWrite(mainData, null);
		}
	}

	async resyncController(reason: string) {
		dlog("resync controller", this.blockId, reason);
		const rtOpts: RuntimeOpts = { termsize: { rows: this.terminal.rows, cols: this.terminal.cols } };
		try {
			await RpcApi.ControllerResyncCommand(TabRpcClient, {
				tabid: this.tabId,
				blockid: this.blockId,
				rtopts: rtOpts,
			});
		} catch (e) {
			console.log(`error controller resync (${reason})`, this.blockId, e);
		}
	}

	handleResize() {
		const oldRows = this.terminal.rows;
		const oldCols = this.terminal.cols;
		const oldBuffer = this.terminal.buffer.active;
		const wasAtBottom = oldBuffer.viewportY >= oldBuffer.baseY;
		const oldViewportY = oldBuffer.viewportY;
		this.fitAddon.fit();
		this.tspHost?.resize(this.terminal.cols);
		this.kittyGraphicsOverlay?.requestRedraw();
		if (oldRows !== this.terminal.rows || oldCols !== this.terminal.cols) {
			// WebGL keeps a glyph atlas; a resize can leave stale cells at the old
			// right edge until the texture is discarded and every row repainted.
			(this.webglAddon as any)?.clearTextureAtlas?.();
			this.terminal.refresh(0, Math.max(0, this.terminal.rows - 1));
			const termSize: TermSize = { rows: this.terminal.rows, cols: this.terminal.cols };
			console.log("[termwrap] resize", `${oldRows}x${oldCols}`, "->", `${this.terminal.rows}x${this.terminal.cols}`);
			RpcApi.ControllerInputCommand(TabRpcClient, { blockid: this.blockId, termsize: termSize });
			// Opening/closing a side panel changes the terminal width. xterm
			// reflows its buffer, which can otherwise pull a scrolled-up user to
			// the bottom; keep their place, and leave bottom-followers alone.
			if (!wasAtBottom && oldViewportY > 0) {
				const baseY = this.terminal.buffer.active.baseY;
				this.terminal.scrollToLine(Math.min(oldViewportY, baseY));
			}
		}
		dlog("resize", `${this.terminal.rows}x${this.terminal.cols}`, `${oldRows}x${oldCols}`, this.hasResized);
		if (!this.hasResized) {
			this.hasResized = true;
			this.resyncController("initial resize");
		}
	}

	processAndCacheData() {
		// Full-screen TUIs use the alternate buffer and have no scrollback worth
		// serializing; serializing every idle tick only adds memory churn.
		if (this.terminal.buffer.active.type === "alternate") {
			return;
		}
		if (this.dataBytesProcessed < MinDataProcessedForCache) {
			return;
		}
		const serializedOutput = this.serializeAddon.serialize();
		const termSize: TermSize = { rows: this.terminal.rows, cols: this.terminal.cols };
		console.log("idle timeout term", this.dataBytesProcessed, serializedOutput.length, termSize);
		fireAndForget(() =>
			services.BlockService.SaveTerminalState(this.blockId, serializedOutput, "full", this.ptyOffset, termSize),
		);
		this.dataBytesProcessed = 0;
	}

	runProcessIdleTimeout() {
		setTimeout(() => {
			window.requestIdleCallback(() => {
				this.processAndCacheData();
				this.runProcessIdleTimeout();
			});
		}, 5000);
	}

	/** Let a submission include clipboard attachments still being written. */
	afterPaste(send: () => void): void {
		const pending = this.pendingPaste;
		if (!pending) {
			send();
			return;
		}
		const surfaceId = this.tspHost?.getSnapshot().activeSurfaceId;
		void pending.then(() => {
			if (this.tspHost?.getSnapshot().activeSurfaceId === surfaceId) send();
		});
	}

	async pasteHandler(e: ClipboardEvent): Promise<void> {
		const surfaceId = this.tspHost?.getSnapshot().activeSurfaceId;
		const target = e.target;
		const field = target instanceof HTMLTextAreaElement && !target.readOnly && this.tspSurfaceHost?.contains(target)
			? target.closest('[data-tsp-region="dock"] [data-role^="zeta.editor"]') && target.closest<HTMLElement>(".tsp-field[data-tsp-id]")
			: null;
		if (surfaceId && !field) return; // The other DOM fields take their own text paste.
		// A synthetic/scripted paste (an automation driver, an extension, a test)
		// carries the same clipboard data. Only swallow the event once there is
		// data to route; never preventDefault and then drop it.
		const dataTransfer = pasteClipboard(e);
		if (!dataTransfer) return;
		// Clipboard data expires with the event. Start extraction before waiting for earlier writes.
		const items = terminalClipboardItems(dataTransfer);
		// Nothing this terminal can route: leave the event alone rather than
		// swallowing the user's paste with no result.
		if (items.length === 0) return;
		e.preventDefault();
		e.stopPropagation();
		const fieldId = field?.dataset.tspId;
		const selection = target instanceof HTMLTextAreaElement ? surfacePasteSelection(target) : {};
		const tracePaste = isPasteTraceEnabled();
		if (tracePaste) pasteTrace(`terminal-paste pane=${this.blockId} event=${e.timeStamp}`);
		const previous = this.pendingPaste;
		const write = (async () => {
			if (previous) await previous;
			for (const data of items) {
				const text = data.image ? (await createTempFileFromBlob(data.image)) + " " : data.text;
				if (!text) continue;
				if (tracePaste) {
					const kind = data.image ? "image" : "text";
					pasteTrace(`terminal-paste-send pane=${this.blockId} event=${e.timeStamp} kind=${kind}`);
				}
				const host = this.tspHost;
				const current = host?.getSnapshot().activeSurfaceId;
				// The event was already swallowed. If the page switched (or went
				// away) while earlier writes were pending, hand the text to the
				// guest's pty rather than dropping a paste the user cannot retry.
				if (!host || current !== surfaceId) {
					this.terminal.paste(text);
					continue;
				}
				if (fieldId && host.supportsSurfaceInput()) {
					if (!host.getSnapshot().surfaces.find(surface => surface.id === surfaceId)?.nodes.has(fieldId)) {
						// The field was disposed between the paste and its write: the
						// guest's prompt is the only live destination left.
						this.terminal.paste(text);
						continue;
					}
					host.sendEvent({ ev: "paste", sf: surfaceId, id: fieldId, text, ...(data.image ? {} : selection) });
				} else {
					this.terminal.paste(text);
				}
			}
		})().catch(error => console.error("Paste error:", error));
		this.pendingPaste = write;
		await write;
		if (this.pendingPaste === write) this.pendingPaste = undefined;
	}

	getScrollbackContent(): string {
		if (!this.terminal) {
			return "";
		}
		const buffer = this.terminal.buffer.active;
		const lines = bufferLinesToText(buffer, 0, buffer.length);
		return lines.join("\n");
	}
}
