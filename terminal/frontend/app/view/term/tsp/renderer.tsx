// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

/**
 * TSP document renderer.
 *
 * The host hands this component a normalized {@link TspDocument}; every node
 * becomes semantic HTML styled by `renderer.css`. The component is fully
 * controlled: it keeps only ephemeral disclosure keys, and reports all user
 * intent through `onEvent`. Nothing here writes to a singleton, opens a socket
 * or parses the TSP wire format.
 *
 * Unknown kinds and unknown props are ignored rather than treated as errors:
 * a newer guest can still render inside an older terminal.
 */

import clsx from "clsx";
import {
	Fragment,
	createContext,
	createElement,
	useCallback,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type ComponentType,
	type ChangeEvent,
	type ClipboardEvent as ReactClipboardEvent,
	type CSSProperties,
	type KeyboardEvent,
	type MouseEvent,
	type PointerEvent as ReactPointerEvent,
	type ReactNode,
} from "react";
import { getApi } from "@/store/global";
import { appHandleKeyDown } from "@/store/keymodel";
import { adaptFromReactOrNativeKeyEvent } from "@/util/keyutil";
import zetaLogoUrl from "@/app/asset/logo.svg?url";
import { useI18n, type MessageKey } from "../../../../i18n";
import { tspComponent } from "./components";
import { MarkdownView, linkAttrs, safeHref, spanClasses } from "./markdown";
import { MathTex } from "./math";
import {
	ANNOTATOR_FEATURE,
	TspAnnotatorOverlay,
	imageAnnotatorTarget,
	type TspAnnotatorTarget,
} from "./annotator";
import { useImageSource } from "./image-source";
import { TSP_EL_VOID_TAGS, elControl, sanitizeElAttrs, sanitizeElClass, sanitizeElTag } from "./el";
import { encodeSurfaceKey, pasteClipboard, routablePaste, surfacePasteSelection } from "./surface-input";
import { scopeStylesheets } from "./style-scope";
import type {
	TspBlobData,
	TspCite,
	TspDocument,
	TspEventValue,
	TspNode,
	TspPicture,
	TspRevealAt,
	TspScrollBy,
	TspSpan,
	TspSurfaceEvent,
	TspSurfaceProps,
	TspSurfaceSize,
	TspText,
	TspTone,
} from "./render-types";
import "./renderer.css";

type Props = Readonly<Record<string, unknown>>;
type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

interface RenderContext {
	readonly doc: TspDocument;
	readonly emit: (event: TspSurfaceEvent) => void;
	readonly tt: Translate;
	readonly blobs: ReadonlyMap<string, TspBlobData>;
	/** Features the host advertised (`annotate`, …), copied from the surface props. */
	readonly features: readonly string[];
	/** Node id named by the wire `focus` op, when the host forwards it. */
	readonly focusedId?: string | null;
	readonly focusEnabled: boolean;
	readonly onKeySequence?: (sequence: string) => void;
	/** Open the annotator for one blob image. */
	readonly openAnnotator: (target: TspAnnotatorTarget) => void;
	/** Open the image viewer at one image's place in its gallery. */
	readonly openLightbox: (nodeId: string) => void;
	/** Ranges a `search: "bar"` picker draws in its own query bar instead of the editor. */
	readonly queryRanges: ReadonlyMap<string, readonly [number, number]>;
	readonly foreground?: TspNode;
	/** The foreground is the true modal layer (or a modal overlay): it gates other regions' events. */
	readonly modal: boolean;
	readonly covered: ReadonlySet<string>;
	readonly viewport?: number;
	readonly conversation: boolean;
	readonly groupTools: boolean;
}

/**
 * True inside the surface's `side` region. The side rail's extent is measured
 * in terminal cells there, not in fractions of the surface (OMP sends
 * `basis: 36` for its 36-column rail).
 */
const SideRegionContext = createContext(false);

interface NodeProps {
	readonly node: TspNode;
	readonly ctx: RenderContext;
	readonly depth: number;
}

const NOOP_EMIT = () => {};
const EMPTY_BLOBS: ReadonlyMap<string, TspBlobData> = new Map();
const EMPTY_FEATURES: readonly string[] = Object.freeze([]);

const MAX_DEPTH = 256;
/** Distinguishes surfaces mounted in different React roots, where `useId` may repeat. */
let surfaceScopeSequence = 0;
/** The surface's top-level regions; the host document root is their synthetic `col`. */
const SURFACE_REGIONS: Readonly<Record<string, true>> = { header: true, main: true, dock: true, layer: true, side: true };
const VALID_TONES: Readonly<Record<string, true>> = {
	neutral: true,
	accent: true,
	info: true,
	success: true,
	warning: true,
	error: true,
	pending: true,
	muted: true,
	user: true,
};

// ═══════════════════════════════════════════════════════════════════════════
// Small prop readers
// ═══════════════════════════════════════════════════════════════════════════

function asString(value: unknown, fallback = ""): string {
	return typeof value === "string" ? value : fallback;
}

function asNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asBoolean(value: unknown): boolean | undefined {
	return typeof value === "boolean" ? value : undefined;
}

function asText(value: unknown): TspText | undefined {
	if (typeof value === "string") return value;
	if (Array.isArray(value)) return value as readonly TspSpan[];
	return undefined;
}

function asTextArray(value: unknown): readonly TspText[] {
	return Array.isArray(value) ? (value as readonly TspText[]) : [];
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> {
	return value !== null && typeof value === "object" ? (value as Readonly<Record<string, unknown>>) : {};
}

function asArray<T = unknown>(value: unknown): readonly T[] {
	return Array.isArray(value) ? (value as readonly T[]) : [];
}

function plainText(value: unknown): string {
	const text = asText(value);
	if (text === undefined) return "";
	return typeof text === "string" ? text : text.map(span => span.t).join("");
}

function lineChanges(props: Props): { added: number; removed: number } | undefined {
	const value = asRecord(props.changes);
	const added = asNumber(value.added);
	const removed = asNumber(value.removed);
	return added === undefined || removed === undefined ? undefined : { added, removed };
}

function ChangeCounts({ added, removed, tt }: { added: number; removed: number; tt: Translate }) {
	return (
		<span className="tsp-change-counts">
			<span key={`a${added}`} className="tsp-change-added" aria-label={tt("tsp.toolGroup.added", { count: added })}>
				+{added}
			</span>
			<span key={`r${removed}`} className="tsp-change-removed" aria-label={tt("tsp.toolGroup.removed", { count: removed })}>
				−{removed}
			</span>
		</span>
	);
}

function toneOf(value: unknown): TspTone | undefined {
	return typeof value === "string" && VALID_TONES[value] ? (value as TspTone) : undefined;
}

function classNameOf(value: unknown): string | undefined {
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

// ═══════════════════════════════════════════════════════════════════════════
// Layout and interaction helpers
// ═══════════════════════════════════════════════════════════════════════════

function extent(value: unknown): string | undefined {
	if (typeof value === "number") return `${Math.max(0, value) * 100}%`;
	if (typeof value !== "string") return undefined;
	const lines = /^(\d+(?:\.\d+)?)lines$/.exec(value);
	if (lines) return `calc(${lines[1]} * var(--tsp-line-height, 1.5em))`;
	if (/^\d+(?:\.\d+)?ch$/.test(value)) return value;
	if (/^\d+(?:\.\d+)?(?:px|em|rem|%|vw|vh)$/.test(value)) return value;
	return undefined;
}

function commonStyle(props: Props, cells = false): CSSProperties {
	const style: CSSProperties = {};
	const grow = asNumber(props.grow);
	const shrink = asNumber(props.shrink);
	if (grow !== undefined) style.flexGrow = grow;
	if (shrink !== undefined) style.flexShrink = shrink;
	const basis = props.basis;
	if (typeof basis === "number") {
		const amount = Math.max(0, basis);
		// Inside the side rail a numeric basis counts terminal cells. A value
		// above 1 is a cell count anywhere: the wire's fraction form is 0–1,
		// and reading OMP's `basis: 36` as 3600% blows the rail out.
		if (cells || amount > 1) {
			style.width = `${amount}ch`;
			style.flex = "0 0 auto";
			style.maxWidth = "100%";
		} else {
			style.flexBasis = `${amount * 100}%`;
		}
	} else if (basis === "auto" || basis === "content") style.flexBasis = basis;
	const min = asRecord(props.min);
	const minW = extent(min.w);
	const minH = extent(min.h);
	if (minW) style.minWidth = minW;
	if (minH) style.minHeight = minH;
	const max = asRecord(props.max);
	const maxW = extent(max.w);
	const maxH = extent(max.h);
	if (maxW) style.maxWidth = maxW;
	if (maxH) style.maxHeight = maxH;
	return style;
}

function clickAction(props: Props): string | undefined {
	const actions = asRecord(props.actions);
	return typeof actions.click === "string" && actions.click.length > 0 ? actions.click : undefined;
}

/** The four sides `actions.swipe` may name. */
export type TspSwipeDirection = "left" | "right" | "up" | "down";

const SWIPE_DIRECTIONS: readonly TspSwipeDirection[] = ["left", "right", "up", "down"];

/** The sides a node's `actions.swipe` configures, in wire order. */
export function swipeDirections(props: Props): TspSwipeDirection[] {
	const swipe = asRecord(asRecord(props.actions).swipe);
	return SWIPE_DIRECTIONS.filter(side => typeof swipe[side] === "string" && (swipe[side] as string).length > 0);
}

/** A press the surface tracks for a possible throw. */
export interface SwipeGestureStart {
	readonly x: number;
	readonly y: number;
	/** Clock reading (ms) when the press began. */
	readonly at: number;
	/** The node that asked for `actions.swipe`; the throw reports on it. */
	readonly id: string;
	/** The nearest scroller under the press; moving it means the gesture scrolled, not threw. */
	readonly scroller?: { readonly element: HTMLElement; readonly top: number };
}

/** Distance (px) a release must travel before it counts as a throw, not a click. */
export const SWIPE_DISTANCE_PX = 56;
/** Distance (px) of a quick flick, which needs no long drag. */
export const SWIPE_FLICK_PX = 24;
/** A release this soon (ms) after the press is a flick. */
export const SWIPE_FLICK_MS = 250;
/** How much one axis must dominate the other before the gesture has a side at all. */
export const SWIPE_AXIS_DOMINANCE = 1.4;

/**
 * The side a press→release throw went, or undefined for a click, a scroll, or
 * a diagonal without a dominant axis. Thresholds keep ordinary clicks and
 * wheel/trackpad scrolling from ever reaching an action; a quick flick in one
 * direction counts as a throw even when it is shorter than a drag.
 */
export function swipeDirection(
	start: SwipeGestureStart,
	end: { readonly x: number; readonly y: number },
	now: number,
): TspSwipeDirection | undefined {
	const dx = end.x - start.x;
	const dy = end.y - start.y;
	const ax = Math.abs(dx);
	const ay = Math.abs(dy);
	if (ax === 0 && ay === 0) return undefined;
	const horizontal = ax > ay * SWIPE_AXIS_DOMINANCE;
	const vertical = ay > ax * SWIPE_AXIS_DOMINANCE;
	if (!horizontal && !vertical) return undefined;
	const distance = horizontal ? ax : ay;
	const flick = now - start.at <= SWIPE_FLICK_MS && distance >= SWIPE_FLICK_PX;
	if (!flick && distance < SWIPE_DISTANCE_PX) return undefined;
	if (horizontal) return dx > 0 ? "right" : "left";
	return dy > 0 ? "down" : "up";
}

/** The action event a thrown node reports for `direction`; undefined when that side has no action. */
export function swipeActionEvent(
	node: Pick<TspNode, "id" | "props">,
	direction: TspSwipeDirection,
): Extract<TspSurfaceEvent, { ev: "action" }> | undefined {
	const swipe = asRecord(asRecord(node.props.actions).swipe);
	const act = typeof swipe[direction] === "string" ? (swipe[direction] as string) : undefined;
	if (!act || act.length === 0) return undefined;
	return { ev: "action", id: node.id, act };
}

function modifiers(event: MouseEvent): string[] | undefined {
	const mods: string[] = [];
	if (event.altKey) mods.push("alt");
	if (event.ctrlKey) mods.push("ctrl");
	if (event.metaKey) mods.push("meta");
	if (event.shiftKey) mods.push("shift");
	return mods.length > 0 ? mods : undefined;
}

function moveFocusWithin(container: HTMLElement | null, selector: string, delta: number): void {
	if (!container || delta === 0) return;
	const items = Array.from(container.querySelectorAll<HTMLElement>(selector));
	if (items.length === 0) return;
	const index = items.indexOf(document.activeElement as HTMLElement);
	const next = index < 0 ? (delta > 0 ? 0 : items.length - 1) : (index + delta + items.length) % items.length;
	items[next]?.focus();
}

/** The parts of an element `scroll` needs; kept small so it can be tested without a DOM. */
export interface TspScrollHost {
	scrollTop: number;
	scrollHeight: number;
	clientHeight: number;
}

const SCROLLER_SELECTOR = [
	".tsp-picker-list",
	".tsp-picker-scopes",
	".tsp-picker-preview",
	".tsp-prefs-page",
	".tsp-code-pre",
	".tsp-diff-pre",
	".tsp-ansi-pre",
	".tsp-md-pre",
	".tsp-md-table-wrap",
	".tsp-table-wrap",
	".tsp-list",
	".tsp-overlay-body",
].join(", ");

function overflows(element: Element): boolean {
	if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") return true;
	try {
		const style = window.getComputedStyle(element);
		return /(auto|scroll|overlay)/.test(`${style.overflowY} ${style.overflowX}`);
	} catch {
		return true;
	}
}

function isScrollable(element: Element): boolean {
	const host = element as Element & TspScrollHost;
	return host.scrollHeight > host.clientHeight + 1 && overflows(element);
}

/** The scrollable element a `scroll` directive on `element` means: itself, its own scroller, or an ancestor. */
export function findScrollContainer(element: Element | null): HTMLElement | null {
	if (!element) return null;
	const own = (
		element.matches(SCROLLER_SELECTOR) ? element : element.querySelector(SCROLLER_SELECTOR)
	) as HTMLElement | null;
	if (own && isScrollable(own)) return own;
	if (own !== element && isScrollable(element)) return element as HTMLElement;
	for (const candidate of element.querySelectorAll<HTMLElement>(SCROLLER_SELECTOR)) {
		if (isScrollable(candidate)) return candidate;
	}
	let parent = element.parentElement;
	while (parent) {
		if (isScrollable(parent)) return parent;
		parent = parent.parentElement;
	}
	return null;
}

/** Apply one wire `scroll` step to a scroll host, clamped to its content. */
export function applyScroll(host: TspScrollHost, by: TspScrollBy, lineHeight = 20): void {
	const line = Math.max(1, Number.isFinite(lineHeight) ? lineHeight : 20);
	const page = Math.max(line, host.clientHeight || line * 10);
	const max = Math.max(0, host.scrollHeight - host.clientHeight);
	let top = host.scrollTop;
	switch (by) {
		case "line-up":
			top -= line;
			break;
		case "line-down":
			top += line;
			break;
		case "page-up":
			top -= page;
			break;
		case "page-down":
			top += page;
			break;
		case "start":
			top = 0;
			break;
		case "end":
			top = max;
			break;
	}
	host.scrollTop = Math.max(0, Math.min(max, top));
}

function isScrollBy(value: unknown): value is TspScrollBy {
	return (
		value === "line-up" ||
		value === "line-down" ||
		value === "page-up" ||
		value === "page-down" ||
		value === "start" ||
		value === "end"
	);
}

function isRevealAt(value: unknown): value is TspRevealAt {
	return value === "start" || value === "end" || value === "nearest";
}

function lineHeightOf(element: HTMLElement): number {
	if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") return 20;
	try {
		const value = Number.parseFloat(window.getComputedStyle(element).lineHeight);
		return Number.isFinite(value) && value > 0 ? value : 20;
	} catch {
		return 20;
	}
}

/** Move the scroller holding `element` by one wire `scroll` step. */
export function scrollNodeIntoDirection(element: Element, by: TspScrollBy): void {
	const container = findScrollContainer(element);
	if (!container) return;
	applyScroll(container, by, lineHeightOf(container));
}

/** Bring `element` into view inside its nearest scroller (wire `reveal`). */
export function revealElement(element: Element, where: TspRevealAt): void {
	const target = element as Element & {
		scrollIntoView?: (options?: boolean | ScrollIntoViewOptions) => void;
	};
	if (typeof target.scrollIntoView === "function") {
		target.scrollIntoView({ block: where, inline: "nearest", behavior: "auto" });
		return;
	}
	// Older engines (and test DOMs) may lack scrollIntoView: align the rects ourselves.
	const container = findScrollContainer(element);
	if (!container) return;
	const view = container.getBoundingClientRect();
	const box = element.getBoundingClientRect();
	if (where === "start") container.scrollTop += box.top - view.top;
	else if (where === "end") container.scrollTop += box.bottom - view.bottom;
	else if (box.top < view.top) container.scrollTop -= view.top - box.top;
	else if (box.bottom > view.bottom) container.scrollTop += box.bottom - view.bottom;
}

function nodeElement(root: HTMLElement, id: string): HTMLElement | null {
	const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(id) : null;
	if (escaped) {
		const found = root.querySelector<HTMLElement>(`[data-tsp-id="${escaped}"]`);
		if (found) return found;
	}
	for (const candidate of root.querySelectorAll<HTMLElement>("[data-tsp-id]")) {
		if (candidate.getAttribute("data-tsp-id") === id) return candidate;
	}
	return null;
}

const CONTROL_SELECTOR =
	"button, a, input, select, textarea, [data-actions-click], [role='button'], [role='option'], [role='menuitem'], [role='menuitemcheckbox'], [role='menuitemradio'], [role='tab'], [role='switch']";

function commonClickHandler(node: TspNode, ctx: RenderContext): ((event: MouseEvent<HTMLElement>) => void) | undefined {
	const act = clickAction(node.props);
	if (!act) return undefined;
	return event => {
		// A click on a nested control belongs to that control, as the terminal's
		// topmost hit wins; only clicks on the node's own surface run its action.
		const target = event.target;
		if (target instanceof Element) {
			const nested = target.closest(CONTROL_SELECTOR);
			if (nested && nested !== event.currentTarget && event.currentTarget.contains(nested)) return;
		}
		event.stopPropagation();
		ctx.emit({ ev: "action", id: node.id, act, mods: modifiers(event) });
	};
}

interface DomAttrs {
	className: string;
	style: CSSProperties;
	"data-tsp-id": string;
	"data-tone"?: string;
	"data-mark"?: string;
	"data-actions-click"?: string;
	"data-role"?: string;
	"data-hovercard"?: string;
	"data-actions-menu"?: string;
	"data-actions-hold"?: string;
	"data-actions-outside"?: string;
	"data-actions-swipe"?: string;
	"data-transition"?: string;
	"data-transition-ms"?: number;
	"data-motion-key"?: string;
	"data-folded"?: string;
	title?: string;
	role?: string;
	inert?: boolean;
	"aria-label"?: string;
	tabIndex?: number;
	onClick?: (event: MouseEvent<HTMLElement>) => void;
	onDoubleClick?: (event: MouseEvent<HTMLElement>) => void;
}

interface DomOptions {
	/** Accessible name when the node draws no readable text (and `aria`/`title` are absent). */
	label?: string;
	/** Skip the generic `actions.click` handler because the kind supplies its own. */
	noClick?: boolean;
	/** Include `title` as the accessible name (visual-only nodes). */
	titleAsLabel?: boolean;
	/** Inside the side rail, where a numeric `basis` counts terminal cells. */
	cells?: boolean;
}

function domAttrs(node: TspNode, ctx: RenderContext, options: DomOptions = {}): DomAttrs {
	const props = node.props;
	const attrs: DomAttrs = {
		className: "",
		style: commonStyle(props, options.cells),
		"data-tsp-id": node.id,
	};
	if (ctx.covered.has(node.id)) attrs.inert = true;
	const tone = toneOf(props.tone);
	if (tone) attrs["data-tone"] = tone;
	if (props.mark === "pick" || props.mark === "drop") attrs["data-mark"] = props.mark;
	const title = asString(props.title);
	if (title) attrs.title = title;
	const aria = asString(props.aria) || (options.titleAsLabel ? title : "") || options.label;
	if (aria) attrs["aria-label"] = aria;
	const role = asString(props.role);
	if (role) {
		// The wire `role` is a program semantic marker (`zeta.composer`). Keep
		// it on `role` for existing selectors and mirror it on `data-role` so
		// styles can anchor to a semantic role without guessing its ARIA shape.
		attrs["data-role"] = role;
		attrs.role = role;
	}
	const actions = asRecord(props.actions);
	if (Array.isArray(actions.menu) && actions.menu.length > 0) attrs["data-actions-menu"] = "true";
	if (Array.isArray(actions.hold) && actions.hold.length > 0) attrs["data-actions-hold"] = "true";
	if (typeof actions.outside === "string" && actions.outside.length > 0) attrs["data-actions-outside"] = actions.outside;
	const swipe = swipeDirections(props);
	if (swipe.length > 0) attrs["data-actions-swipe"] = swipe.join(" ");
	if (props.hovercard !== null && typeof props.hovercard === "object") attrs["data-hovercard"] = "true";
	if (props.transition === "layout") {
		attrs["data-transition"] = "layout";
		const duration = asNumber(props.transitionMs);
		attrs["data-transition-ms"] = duration === undefined ? 200 : Math.max(0, Math.min(1000, duration));
	}
	const motionKey = asString(props.motionKey);
	if (motionKey) attrs["data-motion-key"] = motionKey;
	if (!options.noClick) {
		attrs.onClick = commonClickHandler(node, ctx);
		const act = clickAction(props);
		if (act && (node.kind === "row" || node.kind === "text" || node.kind === "meter" || node.kind === "effort")) {
			attrs["data-actions-click"] = act;
			attrs.role = "button";
			attrs.tabIndex = 0;
		}
		const dblclick = asRecord(props.actions).dblclick;
		if (typeof dblclick === "string" && dblclick.length > 0) {
			attrs.onDoubleClick = event => {
				const target = event.target;
				if (target instanceof Element) {
					const nested = target.closest(CONTROL_SELECTOR);
					if (nested && nested !== event.currentTarget && event.currentTarget.contains(nested)) return;
				}
				event.stopPropagation();
				ctx.emit({ ev: "action", id: node.id, act: dblclick, mods: modifiers(event) });
			};
		}
	}
	return attrs;
}

function renderChildren(node: TspNode, ctx: RenderContext, depth: number): ReactNode {
	return node.children.map(child => <NodeView key={child.id} node={child} ctx={ctx} depth={depth + 1} />);
}

function gapClass(gap: unknown): string | undefined {
	return gap === "none" || gap === "xs" || gap === "sm" || gap === "md" || gap === "lg" ? `tsp-gap-${gap}` : undefined;
}

function alignClass(align: unknown): string | undefined {
	return align === "start" || align === "center" || align === "end" || align === "stretch" || align === "baseline"
		? `tsp-align-${align}`
		: undefined;
}

function justifyClass(justify: unknown): string | undefined {
	return justify === "start" || justify === "center" || justify === "between" || justify === "end"
		? `tsp-justify-${justify}`
		: undefined;
}

function formatDuration(ms: number, format: "short" | "clock" = "short"): string {
	if (!Number.isFinite(ms) || ms < 0) return "0ms";
	if (format === "clock") {
		const total = Math.floor(ms / 1000);
		return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
	}
	if (ms < 1000) return `${Math.round(ms)}ms`;
	if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
	if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
	const total = Math.floor(ms / 1000);
	return `${Math.floor(total / 60)}m ${total % 60}s`;
}

function formatNumber(value: number): string {
	return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, "");
}

// ═══════════════════════════════════════════════════════════════════════════
// Rich text
// ═══════════════════════════════════════════════════════════════════════════

function TextLink({ href, children }: { href: string; children: ReactNode }) {
	return (
		<a className="tsp-link" {...linkAttrs(href)} onClick={event => event.stopPropagation()}>
			{children}
		</a>
	);
}

/** Render a `TspText` value as React nodes, escaping all content. */
function RichText({ text, fallbackHref }: { text: TspText | undefined; fallbackHref?: unknown }) {
	if (text === undefined) return null;
	if (typeof text === "string") {
		const href = safeHref(fallbackHref);
		return href ? <TextLink href={href}>{text}</TextLink> : <>{text}</>;
	}
	const cites = planCites(text);
	return (
		<>
			{text.map((span, index) => {
				const href = safeHref(span.href ?? fallbackHref);
				const content = span.t;
				const chips = cites[index];
				const rendered = href ? (
					<TextLink key={index} href={href}>
						<span className={spanClasses(span)}>{content}</span>
					</TextLink>
				) : (
					<span key={index} className={spanClasses(span)}>
						{content}
					</span>
				);
				if (chips.length === 0) return rendered;
				return (
					<Fragment key={index}>
						{rendered}
						{chips.map(chip => (
							<CiteChip key={chip.n} cite={chip} />
						))}
					</Fragment>
				);
			})}
		</>
	);
}

/** One cite with its resolved number. */
interface PlannedCite extends TspCite {
	n: number;
}

/**
 * Number the cites of one text: an explicit `n` wins, the rest take the next
 * free number in order of first appearance, as the SDK numbers a text's
 * sources. Cites without a safe destination, or repeated in the same run,
 * are dropped.
 */
export function planCites(spans: readonly TspSpan[]): PlannedCite[][] {
	const citesOf = (span: TspSpan): TspCite[] => {
		const raw = span.cite;
		const list = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
		return list.filter(
			(cite): cite is TspCite =>
				typeof cite === "object" && cite !== null && typeof cite.href === "string" && safeHref(cite.href) !== undefined,
		);
	};
	const numbers = new Map<string, number>();
	const order: { href: string; cite: TspCite }[] = [];
	for (const span of spans) {
		for (const cite of citesOf(span)) {
			const explicit = typeof cite.n === "number" && Number.isInteger(cite.n) && cite.n >= 1 ? Math.floor(cite.n) : undefined;
			if (explicit !== undefined) {
				const held = numbers.get(cite.href);
				if (held === undefined || explicit < held) numbers.set(cite.href, explicit);
			}
			order.push({ href: cite.href, cite });
		}
	}
	const taken = new Set(numbers.values());
	let next = 1;
	for (const { href, cite } of order) {
		if (numbers.has(href)) continue;
		while (taken.has(next)) next++;
		numbers.set(href, next);
		taken.add(next);
	}
	return spans.map(span => {
		const seen = new Set<number>();
		const planned: PlannedCite[] = [];
		for (const cite of citesOf(span)) {
			const n = numbers.get(cite.href);
			if (n === undefined || seen.has(n)) continue;
			seen.add(n);
			planned.push({ ...cite, n });
		}
		return planned;
	});
}

/** The site a cite names: its own `site`, else the destination's host without `www.`. */
export function citeSite(cite: Pick<TspCite, "href" | "site">): string | undefined {
	if (cite.site) return cite.site;
	try {
		const url = new URL(cite.href);
		return url.hostname.replace(/^www\./, "") || undefined;
	} catch {
		return undefined;
	}
}

/** A quiet numbered reference after a cited run; the tooltip carries the source's title and snippet. */
function CiteChip({ cite }: { cite: PlannedCite }) {
	const href = safeHref(cite.href);
	if (!href) return null;
	const site = citeSite(cite);
	const tip = [cite.title ?? site, cite.snippet].filter(Boolean).join("\n");
	const external = /^https?:/i.test(href);
	return (
		<a
			className="tsp-cite"
			href={href}
			target={external ? "_blank" : undefined}
			rel={external ? "noopener noreferrer" : undefined}
			title={tip || undefined}
			aria-label={[cite.title ?? site ?? href, cite.snippet].filter(Boolean).join(": ")}
			data-n={cite.n}
			onClick={event => event.stopPropagation()}
		>
			{cite.n}
		</a>
	);
}

// ═══════════════════════════════════════════════════════════════════════════
// Layout kinds
// ═══════════════════════════════════════════════════════════════════════════

interface PanelDrag {
	readonly enabled: boolean;
	readonly style: CSSProperties | undefined;
	readonly dragging: boolean;
	readonly reset: () => void;
	readonly gripProps: {
		onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
		onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
		onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
		onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
	};
}

/** Let a panel's grip move it within the terminal instead of opening an OS window. */
function usePanelDrag(enabled: boolean): PanelDrag {
	const [offset, setOffset] = useState({ x: 0, y: 0 });
	const [dragging, setDragging] = useState(false);
	const start = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);
	const onPointerDown = (event: ReactPointerEvent<HTMLElement>): void => {
		if (!enabled || event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		event.currentTarget.setPointerCapture(event.pointerId);
		start.current = { px: event.clientX, py: event.clientY, ox: offset.x, oy: offset.y };
		setDragging(true);
	};
	const onPointerMove = (event: ReactPointerEvent<HTMLElement>): void => {
		const state = start.current;
		if (!state) return;
		const limitX = Math.min(320, Math.max(120, window.innerWidth * 0.18));
		const limitY = Math.min(220, Math.max(80, window.innerHeight * 0.18));
		setOffset({
			x: Math.max(-limitX, Math.min(limitX, state.ox + event.clientX - state.px)),
			y: Math.max(-limitY, Math.min(limitY, state.oy + event.clientY - state.py)),
		});
	};
	const end = (event: ReactPointerEvent<HTMLElement>): void => {
		if (!start.current) return;
		start.current = null;
		setDragging(false);
		if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
	};
	return {
		enabled,
		style: offset.x === 0 && offset.y === 0 ? undefined : { transform: `translate(${offset.x}px, ${offset.y}px)` },
		dragging,
		reset: () => setOffset({ x: 0, y: 0 }),
		gripProps: { onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: end },
	};
}

function DragGrip({ drag, label, hint }: { drag: PanelDrag; label: string; hint: string }): ReactNode {
	if (!drag.enabled) return null;
	return (
		<button
			type="button"
			className="tsp-drag-grip"
			aria-label={label}
			title={hint}
			onClick={event => event.stopPropagation()}
			onDoubleClick={event => {
				event.stopPropagation();
				drag.reset();
			}}
			{...drag.gripProps}
		>
			⠿
		</button>
	);
}

/** Whether `node` or a descendant draws the contract's own close (`zeta.ui.close`). */
function drawsClose(node: TspNode): boolean {
	if (node.props.role === "zeta.ui.close") return true;
	return node.children.some(child => drawsClose(child));
}

function DialogClose({ node, ctx }: Pick<NodeProps, "node" | "ctx">) {
	const act = asString(node.props.closeAction);
	if (ctx.foreground?.id !== node.id || (!act && !ctx.onKeySequence)) return null;
	// The page's own `zeta.ui.close` is the one close control: never inject a second.
	if (drawsClose(node)) return null;
	return (
		<button
			type="button"
			className="tsp-button tsp-button-sm tsp-dialog-close"
			aria-label={ctx.tt("common.close")}
			title={ctx.tt("common.close")}
			onClick={() => {
				if (act) ctx.emit({ ev: "action", id: node.id, act });
				else ctx.onKeySequence?.("\x1b");
			}}
		>
			×
		</button>
	);
}

/** The program roles that mark a dock composer's container. */
function isComposerRole(role: unknown): boolean {
	return (
		typeof role === "string" &&
		(role.startsWith("zeta.editor") || role.startsWith("zeta.composer") || role.includes("composer"))
	);
}

function hasEditorField(node: TspNode): boolean {
	return node.kind === "editor" || node.kind === "input" || node.children.some(hasEditorField);
}

function dialogPath(nodes: readonly TspNode[], focusedId: string | null | undefined, inLayer: boolean): TspNode[] {
	for (let index = nodes.length - 1; index >= 0; index--) {
		const node = nodes[index];
		const { props, kind } = node;
		if (props.hidden === true || props.anchor === "caret" || asRecord(props.anchor).caret) continue;
		if ((kind === "overlay" && props.modal === true) || props.closeAction || kind === "picker" || kind === "prefs") {
			// An unanswered question can share the pane with a draft the guest left in focus.
			if (props.role !== "zeta.ask.card" || inLayer || !focusedId || focusedId === node.id || focusedId.startsWith(`${node.id}/`)) return [node];
		}
		if (kind === "row" || kind === "col") {
			const path = dialogPath(node.children, focusedId, inLayer);
			if (path.length > 0) return [node, ...path];
		}
	}
	return [];
}

/** The last node in `nodes` matching `match` (older runtimes lack `Array.prototype.findLast`). */
function lastMatching(nodes: readonly TspNode[], match: (node: TspNode) => boolean): TspNode | undefined {
	for (let index = nodes.length - 1; index >= 0; index--) {
		const node = nodes[index];
		if (match(node)) return node;
	}
	return undefined;
}

/** Only group transcript tools. Answer text, failure cards and dialogs stay on their own. */
function TranscriptContent({ nodes, ctx, depth }: { nodes: readonly TspNode[]; ctx: RenderContext; depth: number }) {
	const children: ReactNode[] = [];
	let run: TspNode[] = [];
	const flush = () => {
		if (run.length === 0) return;
		children.push(<ToolWorkGroup key={`work:${run[0].id}`} nodes={run} ctx={ctx} depth={depth} />);
		run = [];
	};
	const append = (node: TspNode) => {
		if (node.props.hidden === true) return;
		if (ctx.groupTools && (node.props.role === "zeta.compact" || node.props.role === "zeta.activity")) {
			for (const child of node.children) append(child);
		} else if (ctx.groupTools && node.kind === "tool" && node.props.status !== "error" && node.props.tone !== "error") {
			run.push(node);
		} else {
			flush();
			children.push(<NodeView key={node.id} node={node} ctx={ctx} depth={depth} />);
		}
	};
	for (const node of nodes) append(node);
	flush();
	return <div className="tsp-transcript-content">{children}</div>;
}

function ToolWorkGroup({ nodes, ctx, depth }: { nodes: readonly TspNode[]; ctx: RenderContext; depth: number }) {
	const [open, setOpen] = useState(false);
	const live = lastMatching(nodes, node => node.props.status === "running") ?? lastMatching(nodes, node => node.props.status === "pending");
	const current = (live ?? nodes[nodes.length - 1]).props;
	const target = plainText(current.activityTarget ?? current.target);
	let added = 0;
	let removed = 0;
	let measured = false;
	let count = 0;
	for (const node of nodes) {
		count += asNumber(node.props.calls) ?? 1;
		const changes = lineChanges(node.props);
		if (!changes) continue;
		measured = true;
		added += changes.added;
		removed += changes.removed;
	}
	return (
		<section className="tsp-tool-work" inert={nodes.every(node => ctx.covered.has(node.id))}>
			<button type="button" className="tsp-tool-work-head" aria-expanded={open} onClick={() => setOpen(value => !value)}>
				<span className="tsp-disclosure" aria-hidden="true" data-open={open} />
				<span className="tsp-tool-state" aria-hidden="true" data-status={asString(live?.props.status, "done")} />
				<span className="tsp-tool-work-label">{ctx.tt(live ? "tsp.toolGroup.active" : "tsp.toolGroup.done", { count })}</span>
				<span className="tsp-tool-title">{plainText(current.title) || asString(current.name)}</span>
				{target ? <span className="tsp-tool-work-target tsp-mono" title={target}>{target}</span> : null}
				{measured ? <ChangeCounts added={added} removed={removed} tt={ctx.tt} /> : null}
			</button>
			{open ? <div className="tsp-tool-work-body">{nodes.map(node => <NodeView key={node.id} node={node} ctx={ctx} depth={depth} />)}</div> : null}
		</section>
	);
}

function ColView({ node, ctx, depth }: NodeProps) {
	const cells = useContext(SideRegionContext);
	const dom = domAttrs(node, ctx, { cells });
	const drag = usePanelDrag(ctx.foreground?.id === node.id);
	const props = node.props;
	const region = SURFACE_REGIONS[node.id] ? node.id : undefined;
	const composer = isComposerRole(props.role);
	const folded = composer && props.folded === true;
	// A folded composer keeps its compact line row. The context, chips, status
	// bar and completion popup stay out. Without a line row it cannot be folded
	// safely, so every child is kept.
	const foldedRows = node.children.filter(child => {
		const role = asString(child.props.role);
		return role === "zeta.composer.line" || child.id.endsWith("/line");
	});
	const fieldRows = foldedRows.length > 0 ? foldedRows : node.children.filter(hasEditorField);
	const kept = folded ? (fieldRows.length > 0 ? fieldRows : node.children) : node.children;
	const children = region === "main" && ctx.conversation
		? <TranscriptContent key={ctx.viewport} nodes={kept} ctx={ctx} depth={depth + 1} />
		: kept.map(child => <NodeView key={child.id} node={child} ctx={ctx} depth={depth + 1} />);
	return (
		<div
			{...dom}
			data-tsp-region={region}
			data-folded={folded ? "true" : undefined}
			data-dragging={drag.dragging || undefined}
			style={drag.style ? { ...dom.style, ...drag.style } : dom.style}
			className={clsx(
				dom.className,
				"tsp-col",
				composer && "tsp-composer",
				folded && "tsp-composer-folded",
				gapClass(props.gap),
				ctx.foreground?.id === node.id && "tsp-dialog-panel",
				alignClass(props.align),
			)}
		>
			<DragGrip drag={drag} label={ctx.tt("tsp.movePanel")} hint={ctx.tt("tsp.movePanelHint")} />
			<DialogClose node={node} ctx={ctx} />
			{children}
		</div>
	);
}

function RowView({ node, ctx, depth }: NodeProps) {
	const dom = domAttrs(node, ctx, { cells: useContext(SideRegionContext) });
	const props = node.props;
	const component = tspComponent(props.role);
	if (component?.kind === "button") {
		const act = clickAction(props);
		return (
			<button
				{...dom}
				type="button"
				role={component.ariaRole}
				className={clsx(
					"tsp-button",
					component.className !== "tsp-button" && component.className,
					props.tone === "accent" && "tsp-button-primary",
					props.tone === "error" && "tsp-button-danger",
				)}
				disabled={!act}
			>
				{renderChildren(node, ctx, depth)}
			</button>
		);
	}
	return (
		<div
			{...dom}
			className={clsx(
				dom.className,
				"tsp-row",
				gapClass(props.gap),
				alignClass(props.align),
				justifyClass(props.justify),
				props.wrap === true && "tsp-wrap",
			)}
		>
			{renderChildren(node, ctx, depth)}
		</div>
	);
}

function TextNodeView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx);
	const text = asText(props.spans) ?? asText(props.text);
	const fallbackHref = props.href;
	const wrap =
		props.wrap === "word" || props.wrap === "char" || props.wrap === "none" ? `tsp-wrap-${props.wrap}` : undefined;
	const truncate =
		props.truncate === "end" || props.truncate === "start" || props.truncate === "middle"
			? `tsp-truncate-${props.truncate}`
			: undefined;
	const lines = asNumber(props.lines);
	const style: CSSProperties = { ...dom.style };
	if (lines !== undefined && lines > 0) {
		style.WebkitLineClamp = lines;
		style.overflow = "hidden";
		style.display = "-webkit-box";
		style.WebkitBoxOrient = "vertical";
	}
	return (
		<div
			{...dom}
			style={style}
			className={clsx(dom.className, "tsp-text", wrap, truncate, props.measure === "prose" && "tsp-measure-prose")}
		>
			<RichText text={text} fallbackHref={fallbackHref} />
		</div>
	);
}

/**
 * A plain HTML element from an allowed tag. The host class (`tsp-el`) and
 * `domAttrs` identity stay on the element; guest classes and inert attributes
 * are sanitized by `el.ts`. Text is a React child, never markup, and children
 * render through the normal node dispatcher (which enforces depth).
 */
function ElView({ node, ctx, depth }: NodeProps) {
	const props = node.props;
	const tag = sanitizeElTag(props.tag);
	const attrs = sanitizeElAttrs(props.attrs, tag);
	const dom = domAttrs(node, ctx);
	const text = typeof props.text === "string" ? props.text : "";
	const el: Record<string, unknown> = {
		...dom,
		...attrs,
		className: clsx(dom.className, "tsp-el", sanitizeElClass(props.class)),
	};
	const action = clickAction(props);
	if (action && tag !== "button" && tag !== "input") {
		// Native buttons and inputs already produce a click from Enter/Space.
		// Other tags need the surface's keyboard activation hook and a role.
		el["data-actions-click"] = action;
		el.role = attrs.role ?? "button";
		el.tabIndex = 0;
	}
	if (TSP_EL_VOID_TAGS[tag]) {
		if (tag === "input") {
			const control = elControl(props);
			const label = attrs["aria-label"] ?? (text ? text.slice(0, 256) : undefined);
			return createElement("input", {
				...el,
				type: control.type,
				checked: control.checked,
				disabled: control.disabled,
				...(control.name ? { name: control.name } : {}),
				...(control.value !== undefined ? { value: control.value } : {}),
				...(label !== undefined ? { "aria-label": label } : {}),
				onChange: (event: ChangeEvent<HTMLInputElement>) => {
					event.stopPropagation();
					ctx.emit({
						ev: "change",
						id: node.id,
						checked: event.currentTarget.checked,
						...(control.name ? { name: control.name } : {}),
					});
				},
			});
		}
		return createElement(tag, el);
	}
	const content = createElement(Fragment, null, text, renderChildren(node, ctx, depth));
	if (tag === "button") {
		return createElement("button", { ...el, type: "button", disabled: props.disabled === true }, content);
	}
	if (tag === "form") {
		return createElement("form", { ...el, onSubmit: (event: { preventDefault: () => void }) => event.preventDefault() }, content);
	}
	return createElement(tag, el, content);
}

function MdNodeView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx);
	return (
		<div {...dom} className={clsx(dom.className, "tsp-md-host")}>
			<MarkdownView
				text={asString(props.text)}
				marks={Array.isArray(props.marks) ? (props.marks as readonly TspSpan[]) : undefined}
				streaming={props.stream === true}
				mermaid={{
					label: ctx.tt("tsp.mermaid.label"),
					loading: ctx.tt("tsp.mermaid.loading"),
					error: ctx.tt("tsp.mermaid.error"),
				}}
			/>
		</div>
	);
}

function RuleView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx);
	const label = asText(props.label);
	return (
		<div {...dom} className={clsx(dom.className, "tsp-rule")} role="separator">
			<span className="tsp-rule-line" />
			{label !== undefined ? (
				<span className="tsp-rule-label">
					<RichText text={label} />
				</span>
			) : null}
			<span className="tsp-rule-line" />
		</div>
	);
}

function SpacerView({ node, ctx }: NodeProps) {
	const size = node.props.size;
	const valid = size === "none" || size === "xs" || size === "sm" || size === "md" || size === "lg";
	const dom = domAttrs(node, ctx);
	return (
		<div {...dom} className={clsx(dom.className, "tsp-spacer", valid && `tsp-space-${size}`)} aria-hidden="true" />
	);
}

// ═══════════════════════════════════════════════════════════════════════════
// Code, diff and ANSI
// ═══════════════════════════════════════════════════════════════════════════

interface CodeMark {
	line: number;
	tone?: unknown;
	heat?: number;
	wash?: readonly number[];
}

interface CodeFold {
	from: number;
	to: number;
	label?: string;
	open?: boolean;
	tone?: unknown;
}

function lineNumbers(props: Props, count: number): number[] | undefined {
	const start = asNumber(props.start) ?? 1;
	const explicit = asArray<unknown>(props.nums).map(asNumber);
	if (explicit.length === count && explicit.every((n): n is number => n !== undefined)) {
		let ascending = true;
		for (let i = 1; i < explicit.length; i++) {
			if (explicit[i]! <= explicit[i - 1]!) ascending = false;
		}
		if (ascending) return explicit;
	}
	return Array.from({ length: count }, (_, index) => start + index);
}

function CodeView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx);
	const [expanded, setExpanded] = useState(false);
	const text = asString(props.text);
	const lines = text.split("\n");
	const showNumbers = props.numbers === true;
	const numbers = lineNumbers(props, lines.length);
	const marks = asArray<CodeMark>(props.marks);
	const folds = asArray<CodeFold>(props.folds);
	const preview = asRecord(props.preview);
	const previewLines = asNumber(preview.lines);
	const clipped = !expanded && previewLines !== undefined && previewLines >= 0 && lines.length > previewLines;
	const visible = clipped ? previewLines! : lines.length;
	const markByLine = new Map<number, CodeMark>();
	for (const mark of marks) {
		if (typeof mark?.line === "number") markByLine.set(mark.line, mark);
	}
	const foldAt = new Map<number, { fold: CodeFold; index: number }>();
	folds.forEach((fold, index) => {
		if (typeof fold?.from === "number" && typeof fold?.to === "number" && fold.to >= fold.from) {
			foldAt.set(fold.from, { fold, index });
		}
	});
	const [openFolds, setOpenFolds] = useState<ReadonlySet<number>>(() => {
		const open = new Set<number>();
		folds.forEach((fold, index) => {
			if (fold?.open === true) open.add(index);
		});
		return open;
	});

	const rows: ReactNode[] = [];
	let lastNumber: number | undefined;
	for (let index = 0; index < visible; index++) {
		const number = numbers?.[index] ?? index + 1;
		if (numbers && lastNumber !== undefined && number !== lastNumber + 1) {
			rows.push(
				<div key={`gap-${index}`} className="tsp-code-line tsp-code-gap">
					{showNumbers ? <span className="tsp-code-num">…</span> : null}
					<span className="tsp-code-text">…</span>
				</div>,
			);
		}
		lastNumber = number;
		const foldEntry = foldAt.get(number);
		if (foldEntry && !openFolds.has(foldEntry.index)) {
			const fold = foldEntry.fold;
			const label = asString(fold.label, fold.from === fold.to ? `… [${fold.from}]` : `… [${fold.from}-${fold.to}]`);
			rows.push(
				<button
					key={`fold-${index}`}
					type="button"
					className="tsp-code-line tsp-code-fold"
					data-tone={toneOf(fold.tone)}
					onClick={() => {
						setOpenFolds(current => {
							const next = new Set(current);
							next.add(foldEntry.index);
							return next;
						});
					}}
				>
					{showNumbers ? <span className="tsp-code-num">{number}</span> : null}
					<span className="tsp-code-text">{label}</span>
				</button>,
			);
			lastNumber = fold.to;
			const endIndex = numbers ? numbers.indexOf(fold.to) : fold.to - 1;
			index = Math.max(index, Math.min(visible - 1, endIndex >= 0 ? endIndex : index));
			continue;
		}
		const mark = markByLine.get(number);
		const style: CSSProperties = {};
		if (mark?.heat !== undefined) {
			style.background = `color-mix(in srgb, var(--accent-color) ${Math.round(Math.max(0, Math.min(1, mark.heat)) * 100)}%, transparent)`;
		}
		rows.push(
			<div
				key={`line-${index}`}
				className={clsx("tsp-code-line", mark?.tone !== undefined && "tsp-code-marked")}
				data-tone={toneOf(mark?.tone)}
				style={style}
			>
				{showNumbers ? <span className="tsp-code-num">{number}</span> : null}
				<span className="tsp-code-text">{lines[index] || " "}</span>
			</div>,
		);
	}

	const head = asString(props.path) || asString(props.lang);
	return (
		<div {...dom} className={clsx(dom.className, "tsp-code")} data-wrap={props.wrap === true}>
			{head ? <div className="tsp-code-head">{head}</div> : null}
			<pre className="tsp-code-pre">{rows}</pre>
			{clipped ? (
				<button type="button" className="tsp-more" onClick={() => setExpanded(true)}>
					{ctx.tt("tsp.moreLines", { count: lines.length - previewLines! })}
				</button>
			) : null}
		</div>
	);
}

interface DiffHunk {
	oldStart: number;
	newStart: number;
	lines: readonly string[];
}

type DiffRowKind = "add" | "del" | "meta" | "context";

function diffRowKind(line: string): DiffRowKind {
	if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff ") || line.startsWith("index "))
		return "meta";
	if (line.startsWith("@@")) return "meta";
	if (line.startsWith("+")) return "add";
	if (line.startsWith("-")) return "del";
	return "context";
}

function DiffView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx);
	const hunks = asArray<DiffHunk>(props.hunks);
	const rows: { kind: DiffRowKind; text: string }[] = [];
	if (hunks.length > 0) {
		for (const hunk of hunks) {
			rows.push({ kind: "meta", text: `@@ -${hunk.oldStart} +${hunk.newStart} @@` });
			for (const line of asArray<string>(hunk.lines)) rows.push({ kind: diffRowKind(line), text: line });
		}
	} else {
		for (const line of asString(props.text).split("\n")) rows.push({ kind: diffRowKind(line), text: line });
	}
	return (
		<div {...dom} className={clsx(dom.className, "tsp-diff")}>
			{asString(props.path) ? <div className="tsp-code-head">{asString(props.path)}</div> : null}
			<pre className="tsp-diff-pre">
				{rows.map((row, index) => (
					<div key={index} className="tsp-diff-line" data-kind={row.kind}>
						{row.text || " "}
					</div>
				))}
			</pre>
		</div>
	);
}

interface AnsiSegment {
	text: string;
	className: string;
}

const ANSI_FG: Readonly<Record<number, string>> = {
	30: "black",
	31: "red",
	32: "green",
	33: "yellow",
	34: "blue",
	35: "magenta",
	36: "cyan",
	37: "white",
	90: "bright-black",
	91: "bright-red",
	92: "bright-green",
	93: "bright-yellow",
	94: "bright-blue",
	95: "bright-magenta",
	96: "bright-cyan",
	97: "bright-white",
};
const ANSI_BG: Readonly<Record<number, string>> = {
	40: "black",
	41: "red",
	42: "green",
	43: "yellow",
	44: "blue",
	45: "magenta",
	46: "cyan",
	47: "white",
	100: "bright-black",
	101: "bright-red",
	102: "bright-green",
	103: "bright-yellow",
	104: "bright-blue",
	105: "bright-magenta",
	106: "bright-cyan",
	107: "bright-white",
};

interface AnsiState {
	fg?: string;
	bg?: string;
	bold: boolean;
	dim: boolean;
	italic: boolean;
	underline: boolean;
	strike: boolean;
	inverse: boolean;
}

function freshAnsiState(): AnsiState {
	return { bold: false, dim: false, italic: false, underline: false, strike: false, inverse: false };
}

function applySgr(state: AnsiState, code: number) {
	switch (code) {
		case 0:
			Object.assign(state, freshAnsiState(), { fg: undefined, bg: undefined });
			return;
		case 1:
			state.bold = true;
			return;
		case 2:
			state.dim = true;
			return;
		case 3:
			state.italic = true;
			return;
		case 4:
			state.underline = true;
			return;
		case 7:
			state.inverse = true;
			return;
		case 9:
			state.strike = true;
			return;
		case 22:
			state.bold = false;
			state.dim = false;
			return;
		case 23:
			state.italic = false;
			return;
		case 24:
			state.underline = false;
			return;
		case 27:
			state.inverse = false;
			return;
		case 29:
			state.strike = false;
			return;
		default:
			if (ANSI_FG[code]) state.fg = ANSI_FG[code];
			else if (ANSI_BG[code]) state.bg = ANSI_BG[code];
	}
}

function ansiClass(state: AnsiState): string {
	const classes: string[] = ["tsp-ansi-seg"];
	if (state.bold) classes.push("tsp-ansi-bold");
	if (state.dim) classes.push("tsp-ansi-dim");
	if (state.italic) classes.push("tsp-ansi-italic");
	if (state.underline) classes.push("tsp-ansi-underline");
	if (state.strike) classes.push("tsp-ansi-strike");
	if (state.inverse) classes.push("tsp-ansi-inverse");
	const fg = state.inverse ? state.bg : state.fg;
	const bg = state.inverse ? state.fg : state.bg;
	if (fg) classes.push(`tsp-ansi-fg-${fg}`);
	if (bg) classes.push(`tsp-ansi-bg-${bg}`);
	return classes.join(" ");
}

/** Split raw terminal output into styled segments, dropping non-SGR escapes. */
export function ansiSegments(source: string): AnsiSegment[] {
	const segments: AnsiSegment[] = [];
	const state = freshAnsiState();
	let buffer = "";
	const flush = () => {
		if (!buffer) return;
		segments.push({ text: buffer, className: ansiClass(state) });
		buffer = "";
	};

	for (let index = 0; index < source.length; index++) {
		const char = source[index];
		if (char !== "\x1b") {
			if (char !== "\r") buffer += char;
			continue;
		}
		const next = source[index + 1];
		if (next === "[") {
			let end = index + 2;
			while (end < source.length && !/[@-~]/.test(source[end]!)) end++;
			if (source[end] === "m") {
				flush();
				for (const raw of source.slice(index + 2, end).split(";")) {
					const code = raw === "" ? 0 : Number(raw);
					if (Number.isFinite(code)) applySgr(state, code);
				}
			}
			index = end;
			continue;
		}
		if (next === "]") {
			let end = index + 2;
			while (end < source.length && source[end] !== "\x07" && !(source[end] === "\x1b" && source[end + 1] === "\\"))
				end++;
			index = source[end] === "\x1b" ? end + 1 : end;
			continue;
		}
		if (next === "(" || next === ")") {
			index += 2;
			continue;
		}
		index += 1;
	}
	flush();
	return segments;
}

function AnsiView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx);
	const text = asString(props.text);
	const segments = useMemo(() => ansiSegments(text), [text]);
	const ref = useRef<HTMLPreElement | null>(null);
	useEffect(() => {
		if (props.follow !== true) return;
		const element = ref.current;
		if (element) element.scrollTop = element.scrollHeight;
	}, [text, props.follow]);
	return (
		<div {...dom} className={clsx(dom.className, "tsp-ansi")}>
			<pre ref={ref} className="tsp-ansi-pre">
				{segments.map((segment, index) => (
					<span key={index} className={segment.className}>
						{segment.text}
					</span>
				))}
			</pre>
		</div>
	);
}

// ═══════════════════════════════════════════════════════════════════════════
// Data kinds
// ═══════════════════════════════════════════════════════════════════════════

interface TableColumn {
	id: string;
	head?: TspText;
	align?: "start" | "center" | "end";
	truncate?: "end" | "start" | "middle";
	priority?: number;
}
interface TableRow {
	id: string;
	cells: Readonly<Record<string, TspText>>;
}

function TableView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { label: ctx.tt("tsp.role.table") });
	const cols = asArray<TableColumn>(props.cols);
	const rows = asArray<TableRow>(props.rows);
	return (
		<div {...dom} className={clsx(dom.className, "tsp-table-wrap")} role={asString(props.role, "table")}>
			<table className="tsp-table">
				<thead>
					<tr>
						{cols.map(col => (
							<th key={col.id} data-align={col.align} data-priority={col.priority}>
								<RichText text={col.head} />
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{rows.map(row => (
						<tr key={row.id}>
							{cols.map(col => (
								<td key={col.id} data-align={col.align} data-truncate={col.truncate}>
									<RichText text={row.cells?.[col.id]} />
								</td>
							))}
						</tr>
					))}
				</tbody>
			</table>
			{rows.length === 0 ? <div className="tsp-empty">{ctx.tt("tsp.empty")}</div> : null}
		</div>
	);
}

interface ListItemProps {
	label?: TspText;
	detail?: TspText;
	icon?: string;
	hint?: readonly string[];
	disabled?: boolean;
	value?: TspText;
}

function ItemContent({ props, ctx }: { props: ListItemProps; ctx: RenderContext }) {
	return (
		<>
			{props.icon ? <IconGlyph name={props.icon} /> : null}
			<span className="tsp-item-label">
				<RichText text={props.label} />
			</span>
			{props.detail !== undefined ? (
				<span className="tsp-item-detail">
					<RichText text={props.detail} />
				</span>
			) : null}
			{props.hint?.length ? <KbdKeys keys={props.hint} /> : null}
			{props.value !== undefined ? (
				<span className="tsp-item-value">
					<RichText text={props.value} />
				</span>
			) : null}
		</>
	);
}

function ListItemRow({
	node,
	ctx,
	selected,
	onSelect,
	onActivate,
}: {
	node: TspNode;
	ctx: RenderContext;
	selected: boolean;
	onSelect?: () => void;
	onActivate?: () => void;
}) {
	const props = node.props as ListItemProps;
	const disabled = props.disabled === true;
	const select = () => {
		if (disabled) return;
		onSelect?.();
	};
	const activate = () => {
		if (disabled) return;
		onActivate?.();
	};
	return (
		<li
			className="tsp-item"
			role="option"
			aria-selected={selected}
			aria-disabled={disabled || undefined}
			tabIndex={disabled ? -1 : 0}
			data-selected={selected}
			data-tsp-id={node.id}
			onClick={select}
			onDoubleClick={activate}
			onKeyDown={event => {
				if (event.key === "Enter") {
					event.preventDefault();
					activate();
				} else if (event.key === " ") {
					event.preventDefault();
					select();
				}
			}}
		>
			<ItemContent props={props} ctx={ctx} />
		</li>
	);
}

function ListView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { label: ctx.tt("tsp.role.list") });
	const selected = asString(props.selected);
	const empty = asText(props.empty);
	const listRef = useRef<HTMLUListElement | null>(null);
	useLayoutEffect(() => {
		const list = listRef.current;
		if (ctx.focusEnabled && ctx.focusedId === node.id && list && !list.contains(document.activeElement)) {
			list.focus({ preventScroll: true });
		}
	}, [ctx.focusEnabled, ctx.focusedId, node.id]);
	const max = props.max;
	const maxStyle: CSSProperties = {};
	if (typeof max === "number") maxStyle.maxHeight = `calc(${Math.max(0, max)} * var(--tsp-line-height, 1.5em))`;
	else {
		const lines = asNumber(asRecord(max).lines);
		if (lines !== undefined) maxStyle.maxHeight = `calc(${Math.max(0, lines)} * var(--tsp-line-height, 1.5em))`;
	}
	return (
		<ul
			{...dom}
			ref={listRef}
			tabIndex={-1}
			role="listbox"
			style={{ ...dom.style, ...maxStyle }}
			className={clsx(dom.className, "tsp-list")}
			onKeyDown={event => {
				if (ctx.focusedId === node.id && ctx.onKeySequence) return;
				if (event.key === "ArrowDown" || event.key === "ArrowUp") {
					event.preventDefault();
					moveFocusWithin(event.currentTarget, '[role="option"]', event.key === "ArrowDown" ? 1 : -1);
				}
			}}
		>
			{node.children.length === 0 ? (
				<li className="tsp-empty" role="presentation">
					{empty !== undefined ? <RichText text={empty} /> : ctx.tt("tsp.empty")}
				</li>
			) : (
				node.children.map(child => (
					<ListItemRow
						key={child.id}
						node={child}
						ctx={ctx}
						selected={selected === child.id}
						onSelect={() => ctx.emit({ ev: "select", id: node.id, item: child.id })}
						onActivate={() => ctx.emit({ ev: "activate", id: node.id, item: child.id })}
					/>
				))
			)}
		</ul>
	);
}

function ItemView({ node, ctx }: NodeProps) {
	const dom = domAttrs(node, ctx);
	return (
		<div {...dom} className={clsx(dom.className, "tsp-item tsp-item-standalone")}>
			<ItemContent props={node.props as ListItemProps} ctx={ctx} />
		</div>
	);
}

interface TabItem {
	id: string;
	label: TspText;
}

function TabsView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { label: ctx.tt("tsp.role.tabs") });
	const items = asArray<TabItem>(props.items);
	const active = asString(props.active);
	const refs = useRef<Map<string, HTMLButtonElement>>(new Map());
	const choose = (item: TabItem) => ctx.emit({ ev: "select", id: node.id, item: item.id });
	const move = (from: number, delta: number) => {
		if (items.length === 0) return;
		const next = (from + delta + items.length) % items.length;
		const item = items[next]!;
		refs.current.get(item.id)?.focus();
		choose(item);
	};
	return (
		<div
			{...dom}
			className={clsx(dom.className, "tsp-tabs", props.variant === "segmented" && "tsp-tabs-segmented")}
			role="tablist"
		>
			{items.map((item, index) => (
				<button
					key={item.id}
					ref={element => {
						if (element) refs.current.set(item.id, element);
						else refs.current.delete(item.id);
					}}
					type="button"
					role="tab"
					className="tsp-tab"
					aria-selected={active === item.id}
					data-active={active === item.id}
					onClick={() => choose(item)}
					onKeyDown={event => {
						if (event.key === "ArrowRight" || event.key === "ArrowDown") {
							event.preventDefault();
							move(index, 1);
						} else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
							event.preventDefault();
							move(index, -1);
						} else if (event.key === "Home") {
							event.preventDefault();
							move(0, 0);
						} else if (event.key === "End") {
							event.preventDefault();
							move(items.length - 1, 0);
						}
					}}
				>
					<RichText text={item.label} />
				</button>
			))}
		</div>
	);
}

// ═══════════════════════════════════════════════════════════════════════════
// Containers
// ═══════════════════════════════════════════════════════════════════════════

function useDisclosure(node: TspNode) {
	const collapsedProp = asBoolean(node.props.collapsed);
	const [localOpen, setLocalOpen] = useState(collapsedProp !== true);
	const open = collapsedProp === undefined ? localOpen : !collapsedProp;
	const toggle = (ctx: RenderContext) => {
		const next = !open;
		if (collapsedProp === undefined) setLocalOpen(next);
		ctx.emit({ ev: "toggle", id: node.id, collapsed: !next });
	};
	return { open, toggle };
}

function CardView({ node, ctx, depth }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { noClick: true });
	const head = asText(props.head);
	const collapsible = props.collapsible === true;
	const { open, toggle } = useDisclosure(node);
	const preview = asRecord(props.preview);
	const previewLines = asNumber(preview.lines);
	const status = props.status;
	const selected = props.selected === true;
	return (
		<section
			{...dom}
			className={clsx(
				dom.className,
				"tsp-card",
				props.variant === "bare" && "tsp-card-bare",
				props.inset === true && "tsp-card-inset",
				ctx.foreground?.id === node.id && "tsp-dialog-panel",
				selected && "tsp-card-selected",
			)}
			data-status={typeof status === "string" ? status : undefined}
			data-selected={selected || undefined}
			onClick={commonClickHandler(node, ctx)}
		>
			<DialogClose node={node} ctx={ctx} />
			{head !== undefined || collapsible ? (
				<header
					className="tsp-card-head"
					role={collapsible ? "button" : undefined}
					tabIndex={collapsible ? 0 : undefined}
					aria-expanded={collapsible ? open : undefined}
					onClick={
						collapsible
							? event => {
									event.stopPropagation();
									toggle(ctx);
								}
							: undefined
					}
					onKeyDown={
						collapsible
							? event => {
									if (event.key === "Enter" || event.key === " ") {
										event.preventDefault();
										toggle(ctx);
									}
								}
							: undefined
					}
				>
					{collapsible ? <span className="tsp-disclosure" aria-hidden="true" data-open={open} /> : null}
					{status ? <span className="tsp-status-dot" data-status={String(status)} /> : null}
					<span className="tsp-card-title">
						<RichText text={head} />
					</span>
				</header>
			) : null}
			{open ? (
				<div
					className="tsp-card-body"
					style={
						!open && previewLines !== undefined
							? {
									WebkitLineClamp: previewLines,
									overflow: "hidden",
									display: "-webkit-box",
									WebkitBoxOrient: "vertical",
								}
							: undefined
					}
				>
					{renderChildren(node, ctx, depth)}
				</div>
			) : previewLines !== undefined ? (
				<div
					className="tsp-card-body tsp-card-preview"
					style={{
						WebkitLineClamp: previewLines,
						overflow: "hidden",
						display: "-webkit-box",
						WebkitBoxOrient: "vertical",
					}}
				>
					{renderChildren(node, ctx, depth)}
				</div>
			) : null}
		</section>
	);
}

function SectionView({ node, ctx, depth }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { noClick: true });
	const head = asText(props.head);
	const collapsible = props.collapsible === true;
	const { open, toggle } = useDisclosure(node);
	const took = asNumber(props.took);
	return (
		<section {...dom} className={clsx(dom.className, "tsp-section")} onClick={commonClickHandler(node, ctx)}>
			{head !== undefined || collapsible ? (
				<header
					className="tsp-section-head"
					role={collapsible ? "button" : undefined}
					tabIndex={collapsible ? 0 : undefined}
					aria-expanded={collapsible ? open : undefined}
					onClick={
						collapsible
							? event => {
									event.stopPropagation();
									toggle(ctx);
								}
							: undefined
					}
					onKeyDown={
						collapsible
							? event => {
									if (event.key === "Enter" || event.key === " ") {
										event.preventDefault();
										toggle(ctx);
									}
								}
							: undefined
					}
				>
					{collapsible ? <span className="tsp-disclosure" aria-hidden="true" data-open={open} /> : null}
					<span className="tsp-section-title">
						<RichText text={head} />
					</span>
					{took !== undefined ? <span className="tsp-took">{formatDuration(took)}</span> : null}
				</header>
			) : null}
			{open ? <div className="tsp-section-body">{renderChildren(node, ctx, depth)}</div> : null}
		</section>
	);
}

// ═══════════════════════════════════════════════════════════════════════════
// Chrome kinds
// ═══════════════════════════════════════════════════════════════════════════

function BadgeView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx);
	return (
		<span {...dom} className={clsx(dom.className, "tsp-badge")}>
			<RichText text={asText(props.text)} />
		</span>
	);
}

function KbdKeys({ keys }: { keys: readonly string[] }) {
	return (
		<span className="tsp-keys">
			{keys.map((key, index) => (
				<kbd key={`${key}-${index}`} className="tsp-kbd">
					{key}
				</kbd>
			))}
		</span>
	);
}

function KbdView({ node, ctx }: NodeProps) {
	const keys = asArray<unknown>(node.props.keys).filter((key): key is string => typeof key === "string");
	const act = clickAction(node.props);
	if (!act) return <KbdKeys keys={keys} />;
	const dom = domAttrs(node, ctx, { noClick: true, titleAsLabel: true });
	return (
		<button
			{...dom}
			role={undefined}
			type="button"
			className="tsp-kbd-action"
			onClick={event => {
				event.stopPropagation();
				ctx.emit({ ev: "action", id: node.id, act, mods: modifiers(event) });
			}}
		>
			<KbdKeys keys={keys} />
		</button>
	);
}

const ICON_GLYPHS: Readonly<Record<string, string>> = {
	check: "✓",
	x: "✕",
	plus: "+",
	minus: "−",
	"arrow-up": "↑",
	"arrow-down": "↓",
	"arrow-left": "←",
	"arrow-right": "→",
	"chevron-up": "⌃",
	"chevron-down": "⌄",
	"chevron-left": "‹",
	"chevron-right": "›",
	"chev-up": "⌃",
	"chev-down": "⌄",
	"chev-l": "‹",
	"chev-r": "›",
	chev: "⌄",
	cpu: "▣",
	users: "☰",
	brain: "✦",
	wand: "✦",
	sparkles: "✦",
	keyboard: "⌨",
	type: "⌨",
	"corner-down-right": "↳",
	commit: "●",
	retry: "↻",
	reload: "↻",
	refresh: "↻",
	rewind: "↶",
	fork: "⑂",
	branch: "⑂",
	open: "↗",
	search: "⌕",
	copy: "⧉",
	warning: "⚠",
	info: "ℹ",
	error: "⊗",
	success: "✓",
	clock: "◷",
	play: "▶",
	pause: "❚❚",
	stop: "■",
	send: "➤",
	settings: "⚙",
	folder: "▤",
	file: "▤",
	terminal: ">_",
	link: "↗",
	lock: "⚿",
};

function IconGlyph({ name, label, decorative = true }: { name: string; label?: string; decorative?: boolean }) {
	const glyph = ICON_GLYPHS[name];
	return (
		<span
			className="tsp-icon"
			role={decorative ? undefined : "img"}
			aria-label={decorative ? undefined : label || name}
			aria-hidden={decorative ? "true" : undefined}
			title={label ?? (name || undefined)}
			data-icon={name}
		>
			{glyph ?? (decorative ? "" : (label ?? name))}
		</span>
	);
}

function IconView({ node }: NodeProps) {
	const name = asString(node.props.name);
	const label = asString(node.props.aria) || asString(node.props.title) || name;
	return <IconGlyph name={name} label={label} decorative={false} />;
}

function SpinnerView({ node, ctx }: NodeProps) {
	const props = node.props;
	const style =
		props.style === "dots" || props.style === "braille" || props.style === "starburst" || props.style === "orbit"
			? props.style
			: "braille";
	const label = asText(props.label);
	return (
		<span
			className="tsp-spinner"
			role="status"
			aria-live="polite"
			aria-label={plainText(label) || ctx.tt("common.loading")}
		>
			<span className={clsx("tsp-spinner-glyph", `tsp-spinner-${style}`)} aria-hidden="true">
				{style === "dots" ? "● ● ●" : style === "orbit" ? "◌" : style === "starburst" ? "✳" : "⠋"}
			</span>
			{label !== undefined ? (
				<span className="tsp-spinner-label">
					<RichText text={label} />
				</span>
			) : null}
		</span>
	);
}

function ProgressView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { label: ctx.tt("common.progress") });
	const raw = props.value;
	const value = typeof raw === "number" && Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : null;
	const label = asText(props.label);
	return (
		<div
			{...dom}
			className={clsx(dom.className, "tsp-progress", value === null && "tsp-progress-indeterminate")}
			role="progressbar"
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={value === null ? undefined : Math.round(value * 100)}
		>
			<div className="tsp-progress-track">
				<div className="tsp-progress-fill" style={value === null ? undefined : { width: `${value * 100}%` }} />
			</div>
			{label !== undefined ? (
				<span className="tsp-progress-label">
					<RichText text={label} />
				</span>
			) : null}
		</div>
	);
}

function StatusView({ node, ctx, depth }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx);
	return (
		<div
			{...dom}
			className={clsx(dom.className, "tsp-status", props.transparent === true && "tsp-status-transparent")}
			role={asString(props.role, "status")}
		>
			{renderChildren(node, ctx, depth)}
		</div>
	);
}

function SegView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx);
	const icon = asString(props.icon);
	return (
		<span {...dom} className={clsx(dom.className, "tsp-seg")} data-side={asString(props.side, "left")}>
			{icon ? <IconGlyph name={icon} /> : null}
			<RichText text={asText(props.spans)} />
		</span>
	);
}

// ═══════════════════════════════════════════════════════════════════════════
// Editor and input
// ═══════════════════════════════════════════════════════════════════════════

/** The primitive a text mutation replaces (UTF-16 offsets). */
export interface TspTextEdit {
	from: number;
	to: number;
	text: string;
	len: number;
}

/** Diff two controlled values into the smallest replaced range. */
export function diffText(oldText: string, newText: string): TspTextEdit {
	let from = 0;
	const max = Math.min(oldText.length, newText.length);
	while (from < max && oldText[from] === newText[from]) from++;
	let oldEnd = oldText.length;
	let newEnd = newText.length;
	while (oldEnd > from && newEnd > from && oldText[oldEnd - 1] === newText[newEnd - 1]) {
		oldEnd--;
		newEnd--;
	}
	return { from, to: oldEnd, text: newText.slice(from, newEnd), len: oldText.length };
}

interface EditorDecor {
	from: number;
	to: number;
	s: string;
	fx?: string;
	blob?: string;
}

/** Clamp a UTF-16 offset to `text`, rounding a split surrogate pair down. */
export function clampEditorOffset(text: string, offset: number): number {
	if (!Number.isFinite(offset)) return 0;
	let at = Math.max(0, Math.min(text.length, Math.trunc(offset)));
	if (at > 0 && at < text.length) {
		const unit = text.charCodeAt(at);
		const previous = text.charCodeAt(at - 1);
		if (unit >= 0xdc00 && unit <= 0xdfff && previous >= 0xd800 && previous <= 0xdbff) at--;
	}
	return at;
}

/** The `[start, end)` a caret and anchor describe, or undefined when collapsed. */
export function editorSelectionRange(
	anchor: number | null | undefined,
	cursor: number | null | undefined,
): readonly [number, number] | undefined {
	if (anchor === null || anchor === undefined || cursor === null || cursor === undefined) return undefined;
	const start = Math.min(anchor, cursor);
	const end = Math.max(anchor, cursor);
	return end > start ? [start, end] : undefined;
}

/** Offsets at which each logical line starts; always at least `[0]`. */
export function editorLineStarts(text: string): number[] {
	const starts = [0];
	for (let index = 0; index < text.length; index++) {
		if (text.charCodeAt(index) === 10) starts.push(index + 1);
	}
	return starts;
}

/** Plain text of a `TspText` value, for accessible names and gutter widths. */
export function plainEditorText(value: TspText | undefined): string {
	if (typeof value === "string") return value;
	if (!Array.isArray(value)) return "";
	return value.map(span => (typeof span?.t === "string" ? span.t : "")).join("");
}

/**
 * A `gutter`/`virt` array trimmed to `lineCount`. Undefined when the prop is
 * absent or empty, so a field without that metadata draws no column.
 */
export function editorLineSpans(value: unknown, lineCount: number): readonly (TspText | undefined)[] | undefined {
	const source = asArray<unknown>(value);
	if (source.length === 0) return undefined;
	const entries = Array.from({ length: lineCount }, (_, index) => asText(source[index]));
	return entries.some(entry => entry !== undefined) ? entries : undefined;
}

/** Line numbers for a gutter when only `numbers`/`start` metadata is present. */
export function numberGutter(lineCount: number, start = 1): string[] {
	const first = Number.isFinite(start) ? Math.trunc(start) : 1;
	return Array.from({ length: Math.max(0, lineCount) }, (_, index) => String(first + index));
}

const SYNTAX_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
	ts: "abstract as async await break case catch class const continue declare default delete do else enum export extends false finally for from function get if implements import in instanceof interface let namespace new null of private protected public readonly return set static super switch this throw true try type typeof undefined var void while with yield".split(
		" ",
	),
	python:
		"and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield".split(
			" ",
		),
	bash: "case do done elif else esac fi for function if in local return select then until while export readonly declare".split(" "),
	rust: "as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while".split(
		" ",
	),
	lua: "and break do else elseif end false for function goto if in local nil not or repeat return then true until while".split(" "),
	go: "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var true false nil".split(
		" ",
	),
	json: "true false null".split(" "),
	css: "important inherit initial unset var calc".split(" "),
};
const SYNTAX_ALIASES: Readonly<Record<string, string>> = {
	javascript: "ts",
	js: "ts",
	jsx: "ts",
	typescript: "ts",
	tsx: "ts",
	jsonc: "json",
	py: "python",
	sh: "bash",
	shell: "bash",
	zsh: "bash",
	rs: "rust",
};
const SYNTAX_PATTERNS = new Map<string, RegExp>();

function syntaxCommentPattern(family: string): string {
	const parts: string[] = [];
	if (family === "python" || family === "bash") parts.push("#[^\\n]*");
	if (family === "lua") parts.push("--\\[\\[[\\s\\S]*?\\]\\]", "--[^\\n]*");
	if (family === "ts" || family === "rust" || family === "go" || family === "json") {
		parts.push("\\/\\/[^\\n]*", "\\/\\*[\\s\\S]*?\\*\\/");
	}
	if (family === "css") parts.push("\\/\\*[\\s\\S]*?\\*\\/");
	return parts.length > 0 ? parts.join("|") : "\\u0000";
}

function syntaxPattern(family: string): RegExp {
	const cached = SYNTAX_PATTERNS.get(family);
	if (cached) return cached;
	const keywords = [...SYNTAX_KEYWORDS[family]].sort((left, right) => right.length - left.length).join("|");
	const keywordPattern = keywords ? `|\\b(?:${keywords})\\b` : "";
	const pattern = new RegExp(
		`(${syntaxCommentPattern(family)})|("(?:[^"\\\\\\n]|\\\\.)*"|'(?:[^'\\\\\\n]|\\\\.)*'|\`(?:[^\`\\\\]|\\\\.)*\`)|\\b(0x[\\da-fA-F]+|\\d+(?:\\.\\d+)?)\\b${keywordPattern}`,
		"g",
	);
	SYNTAX_PATTERNS.set(family, pattern);
	return pattern;
}

function syntaxFamily(lang: string): string | undefined {
	const normalized = lang.trim().toLowerCase();
	const family = SYNTAX_ALIASES[normalized] ?? normalized;
	return SYNTAX_KEYWORDS[family] ? family : undefined;
}

const SYNTAX_EXTENSIONS: Readonly<Record<string, string>> = {
	ts: "ts",
	tsx: "ts",
	mts: "ts",
	cts: "ts",
	js: "ts",
	jsx: "ts",
	mjs: "ts",
	cjs: "ts",
	py: "python",
	pyi: "python",
	rs: "rust",
	go: "go",
	lua: "lua",
	sh: "bash",
	bash: "bash",
	zsh: "bash",
	json: "json",
	jsonc: "json",
	css: "css",
};

/** Grammar for an editor: `lang` wins, else the path's extension; undefined draws plain. */
export function editorLanguage(lang: string | undefined, path: string | undefined): string | undefined {
	if (lang) return syntaxFamily(lang) ? lang.trim().toLowerCase() : undefined;
	if (!path) return undefined;
	const name = path.split(/[\\/]/).pop() ?? "";
	const dot = name.lastIndexOf(".");
	if (dot < 0) return undefined;
	return SYNTAX_EXTENSIONS[name.slice(dot + 1).toLowerCase()];
}

/** Index of the logical line a caret at `cursor` belongs to. */
export function editorCaretLine(text: string, cursor: number): number {
	const starts = editorLineStarts(text);
	const at = clampEditorOffset(text, cursor);
	for (let index = 0; index < starts.length; index++) {
		const start = starts[index];
		const end = start + (text.indexOf("\n", start) === -1 ? text.length - start : text.indexOf("\n", start) - start);
		if (end === start) {
			if (at === start) return index;
			continue;
		}
		if (at >= start && at < end) return index;
		if (at === end && index < starts.length - 1) return index;
		if (index === starts.length - 1 && at === end) return index;
	}
	return starts.length - 1;
}

/**
 * A small built-in highlighter for the languages `lang` names. It colors
 * comments, strings, numbers and keywords; a program that wants exact colors
 * sends `decor` ranges and `highlight: false` instead. Unknown languages draw
 * plain, so the absence of syntax metadata degrades explicitly.
 */
export function syntaxDecorations(text: string, lang: string | undefined): EditorDecor[] {
	if (!text || !lang) return [];
	const family = syntaxFamily(lang);
	if (!family) return [];
	const decor: EditorDecor[] = [];
	for (const match of text.matchAll(syntaxPattern(family))) {
		const start = match.index ?? 0;
		const token = match[0];
		const s = match[1]
			? "syntaxComment"
			: match[2]
				? "syntaxString"
				: match[3]
					? "syntaxNumber"
					: "syntaxKeyword";
		decor.push({ from: start, to: start + token.length, s });
	}
	return decor;
}

/** One editor text/caret/selection snapshot. */
export interface EditorTextState {
	text: string;
	cursor: number;
	anchor: number | null;
}

/** The controlled values a guest last sent for a field. */
export interface EditorHostValues {
	text: string;
	cursor: number | null;
	/** Absent means the guest did not speak about the anchor; null clears it. */
	anchor?: number | null;
}

/** The field's editing model: guest state, optimistic local state and history. */
export interface EditorReducerState extends EditorTextState {
	hostText: string;
	dirty: boolean;
	composing: boolean;
	composition: EditorTextState | null;
	pendingHost: EditorHostValues | null;
	undos: readonly EditorTextState[];
	redos: readonly EditorTextState[];
	/** Text values this field already sent, newest last; echoes of older ones are stale. */
	sent: readonly string[];
}

export type EditorAction =
	| { type: "host"; host: EditorHostValues }
	/** The host reasserted this text after dropping an optimistic edit: take it back. */
	| { type: "resync"; host: EditorHostValues }
	| { type: "input"; text: string; cursor: number; anchor: number | null }
	| { type: "select"; cursor: number; anchor: number | null }
	| { type: "compositionStart"; cursor: number; anchor: number | null }
	| { type: "compositionUpdate"; text: string; cursor: number; anchor: number | null }
	| { type: "compositionEnd"; text: string; cursor: number; anchor: number | null }
	| { type: "undo" }
	| { type: "redo" }
	| { type: "sent"; text: string };

export const EDITOR_HISTORY_LIMIT = 200;
const EDITOR_SENT_LIMIT = 8;

function editorSnapshot(state: EditorTextState): EditorTextState {
	return { text: state.text, cursor: state.cursor, anchor: state.anchor };
}

function normalizeEditorAnchor(text: string, cursor: number, anchor: number | null | undefined): number | null {
	if (anchor === null || anchor === undefined) return null;
	const at = clampEditorOffset(text, anchor);
	return at === cursor ? null : at;
}

function editorStateAt(text: string, cursor: number | null, anchor: number | null): EditorTextState {
	const caret = clampEditorOffset(text, cursor ?? text.length);
	return { text, cursor: caret, anchor: normalizeEditorAnchor(text, caret, anchor) };
}

function pushHistory(stack: readonly EditorTextState[], entry: EditorTextState): EditorTextState[] {
	const next = [...stack, editorSnapshot(entry)];
	return next.length > EDITOR_HISTORY_LIMIT ? next.slice(-EDITOR_HISTORY_LIMIT) : next;
}

function pushSent(stack: readonly string[], text: string): string[] {
	if (stack.at(-1) === text) return [...stack];
	return [...stack, text].slice(-EDITOR_SENT_LIMIT);
}

/** Initial model for a field's current guest props. */
export function initEditorState(host: EditorHostValues): EditorReducerState {
	const state = editorStateAt(host.text, host.cursor, host.anchor);
	return {
		...state,
		hostText: host.text,
		dirty: false,
		composing: false,
		composition: null,
		pendingHost: null,
		undos: [],
		redos: [],
		sent: [],
	};
}

function adoptHost(state: EditorReducerState, host: EditorHostValues): EditorReducerState {
	const next = editorStateAt(host.text, host.cursor, host.anchor ?? null);
	return {
		...state,
		...next,
		hostText: host.text,
		dirty: false,
		composition: null,
		pendingHost: null,
		redos: [],
		sent: [],
	};
}

function reduceEditorHost(state: EditorReducerState, host: EditorHostValues, force = false): EditorReducerState {
	if (state.composing) return { ...state, pendingHost: host };
	if (host.text === state.text) {
		const cursor = host.cursor === null ? state.cursor : clampEditorOffset(host.text, host.cursor);
		const anchor =
			host.anchor === undefined ? state.anchor : normalizeEditorAnchor(host.text, cursor, host.anchor);
		return { ...state, hostText: host.text, cursor, anchor, dirty: false, pendingHost: null, sent: [] };
	}
	// A guest echo of an older edit, or of the text this one was based on, is
	// behind the optimistic buffer already drawn; keep the user's text. A
	// `resync` revision is the guest saying it rejected that edit, so the echo
	// is authoritative and the optimistic buffer must give way.
	if (!force && state.dirty && (state.sent.includes(host.text) || host.text === state.hostText)) return state;
	return adoptHost(state, host);
}

function reduceEditorInput(
	state: EditorReducerState,
	text: string,
	cursor: number,
	anchor: number | null,
): EditorReducerState {
	const next = editorStateAt(text, cursor, anchor);
	const changed = next.text !== state.text;
	if (state.composing) {
		return { ...state, ...next, dirty: next.text !== state.hostText };
	}
	return {
		...state,
		...next,
		dirty: next.text !== state.hostText,
		undos: changed ? pushHistory(state.undos, state) : state.undos,
		redos: changed ? [] : state.redos,
		sent: changed ? pushSent(state.sent, next.text) : state.sent,
	};
}

function reduceCompositionEnd(
	state: EditorReducerState,
	text: string,
	cursor: number,
	anchor: number | null,
): EditorReducerState {
	const next = editorStateAt(text, cursor, anchor);
	const base = state.composition ?? editorSnapshot(state);
	const changed = next.text !== base.text;
	let result: EditorReducerState = {
		...state,
		...next,
		composing: false,
		composition: null,
		pendingHost: null,
		dirty: next.text !== state.hostText,
		undos: changed ? pushHistory(state.undos, base) : state.undos,
		redos: changed ? [] : state.redos,
		sent: changed ? pushSent(state.sent, next.text) : state.sent,
	};
	const pending = state.pendingHost;
	if (!pending) return result;
	if (pending.text === next.text) {
		result = { ...result, hostText: next.text, dirty: false, sent: [] };
		if (pending.cursor !== null) result.cursor = clampEditorOffset(next.text, pending.cursor);
		if (pending.anchor !== undefined) {
			result.anchor = normalizeEditorAnchor(next.text, result.cursor, pending.anchor);
		}
		return result;
	}
	// A frame that predates or points at the composition text is the guest
	// catching up; it must not clobber what the IME just committed. `state.text`
	// is the last preedit shown, which a stale host echo can also match.
	if (
		pending.text === base.text ||
		pending.text === state.text ||
		pending.text === state.hostText ||
		state.sent.includes(pending.text)
	)
		return result;
	return adoptHost(result, pending);
}

/** Pure editor model used by `FieldView`; exported for state-machine tests. */
export function reduceEditorState(state: EditorReducerState, action: EditorAction): EditorReducerState {
	switch (action.type) {
		case "host":
			return reduceEditorHost(state, action.host);
		case "resync":
			return reduceEditorHost(state, action.host, true);
		case "input":
			return reduceEditorInput(state, action.text, action.cursor, action.anchor);
		case "select": {
			const cursor = clampEditorOffset(state.text, action.cursor);
			return { ...state, cursor, anchor: normalizeEditorAnchor(state.text, cursor, action.anchor) };
		}
		case "compositionStart": {
			if (state.composing) return state;
			const cursor = clampEditorOffset(state.text, action.cursor);
			return {
				...state,
				cursor,
				anchor: normalizeEditorAnchor(state.text, cursor, action.anchor),
				composing: true,
				composition: editorSnapshot(state),
				pendingHost: null,
			};
		}
		case "compositionUpdate":
			if (!state.composing) return reduceEditorInput(state, action.text, action.cursor, action.anchor);
			return reduceEditorInput(state, action.text, action.cursor, action.anchor);
		case "compositionEnd":
			return reduceCompositionEnd(state, action.text, action.cursor, action.anchor);
		case "undo": {
			if (state.composing || state.undos.length === 0) return state;
			const previous = state.undos[state.undos.length - 1];
			return {
				...state,
				...previous,
				dirty: previous.text !== state.hostText,
				undos: state.undos.slice(0, -1),
				redos: pushHistory(state.redos, state),
				pendingHost: null,
			};
		}
		case "redo": {
			if (state.composing || state.redos.length === 0) return state;
			const next = state.redos[state.redos.length - 1];
			return {
				...state,
				...next,
				dirty: next.text !== state.hostText,
				undos: pushHistory(state.undos, state),
				redos: state.redos.slice(0, -1),
				pendingHost: null,
			};
		}
		case "sent":
			return { ...state, sent: pushSent(state.sent, action.text) };
	}
}

function editorEventFields(
	node: Pick<TspNode, "id" | "props">,
	state: EditorTextState,
): Extract<TspSurfaceEvent, { ev: "editor" }> {
	const selection = editorSelectionRange(state.anchor, state.cursor);
	const mode = asString(node.props.mode);
	return {
		ev: "editor",
		id: node.id,
		text: state.text,
		cursor: state.cursor,
		anchor: state.anchor,
		...(selection ? { selection } : {}),
		...(mode ? { mode } : {}),
	};
}

/**
 * Events one editor transition owes: a range `edit` and a full-value `change`
 * when the text moved, and the full `editor` state for every text, caret or
 * selection move. Relative to `baseText` when given (an IME commit or typeahead
 * handoff reports one diff from the text the guest last saw).
 */
export function buildEditorTransitionEvents(
	node: Pick<TspNode, "id" | "kind" | "props">,
	before: EditorTextState,
	after: EditorTextState,
	baseText?: string,
): TspSurfaceEvent[] {
	const base = baseText ?? before.text;
	const changed = base !== after.text;
	const selectionChanged = before.cursor !== after.cursor || before.anchor !== after.anchor;
	if (!changed && !selectionChanged) return [];
	const events: TspSurfaceEvent[] = [];
	if (changed) {
		const edit = diffText(base, after.text);
		events.push({ ev: "edit", id: node.id, ...edit, cursor: after.cursor });
	}
	events.push(editorEventFields(node, after));
	if (changed) {
		const selection = editorSelectionRange(after.anchor, after.cursor);
		const mode = asString(node.props.mode);
		events.push({
			ev: "change",
			id: node.id,
			text: after.text,
			cursor: after.cursor,
			anchor: after.anchor,
			...(selection ? { selection } : {}),
			...(mode ? { mode } : {}),
		});
	}
	return events;
}

/** Report one controlled edit: its range event plus the full-value convenience. */
export function emitEditorChange(
	node: Pick<TspNode, "id" | "kind" | "props">,
	oldText: string,
	newText: string,
	cursor: number,
	emit: (event: TspSurfaceEvent) => void,
	anchor: number | null = null,
): void {
	for (const event of buildEditorEvents(node, oldText, newText, cursor, anchor)) emit(event);
}

/**
 * The single event an annotated image reports. Only the flattened picture is
 * carried: no blob id, original bytes or annotation list reaches the guest.
 */
export function buildAnnotatorChangeEvent(id: string, picture: TspPicture): TspSurfaceEvent {
	return { ev: "change", id, value: picture };
}

/** Events an editor/input reports for one controlled value change. */
export function buildEditorEvents(
	node: Pick<TspNode, "id" | "kind" | "props">,
	oldText: string,
	newText: string,
	cursor: number,
	anchor: number | null = null,
): TspSurfaceEvent[] {
	const after = editorStateAt(newText, cursor, anchor);
	const before: EditorTextState = { text: oldText, cursor: after.cursor, anchor: null };
	return buildEditorTransitionEvents(node, before, after, oldText);
}

/**
 * The single handoff an unreadable field owes when `typeahead` clears: one
 * diff from the guest's last known text to everything the user typed. An
 * unchanged buffer sends nothing.
 */
export function typeaheadHandoff(
	node: Pick<TspNode, "id" | "kind" | "props">,
	hostText: string,
	buffered: { text: string; cursor: number; anchor?: number | null } | null,
): TspSurfaceEvent[] {
	if (!buffered || buffered.text === hostText) return [];
	return buildEditorEvents(node, hostText, buffered.text, buffered.cursor, buffered.anchor ?? null);
}


interface EditorLikeProps {
	text?: string;
	cursor?: number;
	anchor?: number | null;
	decor?: unknown;
	ghost?: unknown;
	placeholder?: TspText;
	prompt?: TspText;
	mode?: string;
	lang?: string;
	path?: string;
	highlight?: boolean;
	readonly?: boolean;
	maxLines?: number;
	nowrap?: boolean;
	topline?: number;
	followCursor?: boolean;
	gutter?: unknown;
	virt?: unknown;
	numbers?: unknown;
	start?: unknown;
	sendable?: unknown;
	typeahead?: unknown;
	/** Monotonic repaint revision: a change forces the terminal to take the host's text back. */
	resync?: unknown;
	aria?: unknown;
	title?: unknown;
}

function editorDecorations(value: unknown, length: number): EditorDecor[] {
	const decor: EditorDecor[] = [];
	for (const entry of asArray<Record<string, unknown>>(value)) {
		const from = asNumber(entry?.from);
		const to = asNumber(entry?.to);
		if (from === undefined || to === undefined) continue;
		const start = Math.max(0, Math.min(length, Math.trunc(from)));
		const end = Math.max(0, Math.min(length, Math.trunc(to)));
		if (end <= start) continue;
		const s = asString(entry.s);
		const fx = asString(entry.fx);
		const blob = asString(entry.blob);
		decor.push({ from: start, to: end, s, ...(fx ? { fx } : {}), ...(blob ? { blob } : {}) });
	}
	return decor.sort((left, right) => left.from - right.from || left.to - right.to);
}

/** Draw `[from, to)` with the decorations and selection that cover it. */
function EditorRange({
	text,
	from,
	to,
	decor,
	selection,
	hidden,
	preedit,
}: {
	text: string;
	from: number;
	to: number;
	decor: readonly EditorDecor[];
	selection: readonly [number, number] | undefined;
	hidden: readonly [number, number] | undefined;
	preedit?: readonly [number, number] | undefined;
}): ReactNode {
	const cuts = new Set<number>([from, to]);
	for (const item of decor) {
		if (item.to <= from || item.from >= to) continue;
		cuts.add(Math.max(from, item.from));
		cuts.add(Math.min(to, item.to));
	}
	for (const range of [selection, hidden, preedit]) {
		if (!range) continue;
		if (range[1] <= from || range[0] >= to) continue;
		cuts.add(Math.max(from, range[0]));
		cuts.add(Math.min(to, range[1]));
	}
	const points = [...cuts].sort((left, right) => left - right);
	const pieces: ReactNode[] = [];
	for (let index = 0; index < points.length - 1; index++) {
		const start = points[index];
		const end = points[index + 1];
		if (end <= start) continue;
		const classes = ["tsp-span"];
		let blob: string | undefined;
		for (const item of decor) {
			if (item.from >= end || item.to <= start) continue;
			for (const token of (item.s ?? "").split(/\s+/)) {
				if (!token) continue;
				if (/^[A-Za-z][\w.-]*$/.test(token)) classes.push(`tsp-tok-${token}`);
			}
			if (item.fx === "shimmer") classes.push("tsp-fx-shimmer");
			else if (item.fx === "pulse") classes.push("tsp-fx-pulse");
			blob = item.blob ?? blob;
		}
		if (selection && start >= selection[0] && end <= selection[1]) classes.push("tsp-field-selection");
		if (hidden && start >= hidden[0] && end <= hidden[1]) classes.push("tsp-field-query");
		if (preedit && start >= preedit[0] && end <= preedit[1]) classes.push("tsp-field-preedit");
		pieces.push(
			<span
				key={`${start}-${end}`}
				className={classes.join(" ")}
				data-decor-blob={blob}
				aria-hidden="true"
			>
				{text.slice(start, end)}
			</span>,
		);
	}
	return <>{pieces}</>;
}

function selectionFromElement(element: HTMLTextAreaElement | HTMLInputElement): {
	cursor: number;
	anchor: number | null;
} {
	const start = element.selectionStart ?? element.value.length;
	const end = element.selectionEnd ?? start;
	if (element.selectionDirection === "backward") {
		return { cursor: start, anchor: end === start ? null : end };
	}
	return { cursor: end, anchor: end === start ? null : start };
}

interface TypedBuffer extends EditorTextState {
	base: string;
}

function FieldView({ node, ctx, multiline }: NodeProps & { multiline: boolean }) {
	const props = node.props as EditorLikeProps & Props;
	const value = typeof props.text === "string" ? props.text : "";
	const cursorProp = asNumber(props.cursor);
	const anchorValue: number | null | undefined =
		typeof props.anchor === "number" ? props.anchor : props.anchor === null ? null : undefined;
	const typeahead = props.typeahead === true;
	const sendable = props.sendable === true;
	const readonly = props.readonly === true;
	const prompt = asText(props.prompt);
	const mode = asString(props.mode);
	const placeholder = asText(props.placeholder);
	const placeholderText = plainEditorText(placeholder);
	const ghost = asString(props.ghost);
	const lang = asString(props.lang);
	const path = asString(props.path);
	const highlight = props.highlight !== false;
	const language = useMemo(() => editorLanguage(lang, path), [lang, path]);
	const maxLines = asNumber(props.maxLines);
	const resync = asNumber(props.resync);
	const nowrap = !multiline || props.nowrap === true;
	const topLine = asNumber(props.topline);
	const followCursor = props.followCursor !== false;
	const dom = domAttrs(node, ctx, {
		noClick: true,
		label: multiline ? ctx.tt("tsp.role.editor") : ctx.tt("tsp.role.input"),
	});
	const ref = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);
	const mirrorRef = useRef<HTMLDivElement | null>(null);
	const [model, setModel] = useState<EditorReducerState>(() =>
		initEditorState({ text: value, cursor: cursorProp ?? null, anchor: anchorValue }),
	);
	const modelRef = useRef(model);
	const [typed, setTyped] = useState<TypedBuffer | null>(null);
	const typedRef = useRef<TypedBuffer | null>(null);
	const typeaheadRef = useRef(typeahead);
	const wasTypeahead = useRef(typeahead);
	const resyncSeen = useRef(resync);
	const typedDirtyRef = useRef(false);
	const composingRef = useRef(false);
	const programmaticFocusRef = useRef(false);
	const [composing, setComposing] = useState(false);
	const [preeditStart, setPreeditStart] = useState<number | null>(null);
	const [focused, setFocused] = useState(false);
	const [scroll, setScroll] = useState({ top: 0, left: 0 });
	typeaheadRef.current = typeahead;

	const shown = typed?.text ?? model.text;
	const shownCursor = typed ? typed.cursor : model.cursor;
	const shownAnchor = typed ? typed.anchor : model.anchor;
	const selection = editorSelectionRange(shownAnchor, shownCursor);
	const queryRange = ctx.queryRanges.get(node.id);
	const lines = useMemo(() => shown.split("\n"), [shown]);
	const lineStarts = useMemo(() => editorLineStarts(shown), [shown]);
	const lineCount = lines.length;
	const caretLine = editorCaretLine(shown, shownCursor);
	const selectionDir: "forward" | "backward" = shownAnchor !== null && shownAnchor > shownCursor ? "backward" : "forward";

	const applyAction = useCallback(
		(action: EditorAction, options: { emit?: boolean; baseText?: string } = {}): EditorReducerState => {
			const before = modelRef.current;
			const after = reduceEditorState(before, action);
			if (after === before) return after;
			modelRef.current = after;
			setModel(after);
			if (options.emit !== false && !readonly) {
				for (const event of buildEditorTransitionEvents(node, before, after, options.baseText)) ctx.emit(event);
			}
			return after;
		},
		[ctx.emit, node, readonly],
	);

	// The guest's props are authoritative once they change; the optimistic
	// buffer keeps what the user typed while an older frame is in flight. A
	// host frame that arrives mid-composition is parked until the IME commits.
	// A new `resync` revision is the guest rejecting that optimistic edit: the
	// same text is then authoritative and the local copy must give way.
	useLayoutEffect(() => {
		const forced = resync !== undefined && resyncSeen.current !== resync;
		resyncSeen.current = resync;
		const before = modelRef.current;
		const after = reduceEditorState(before, {
			type: forced ? "resync" : "host",
			host: { text: value, cursor: cursorProp ?? null, anchor: anchorValue },
		});
		if (after === before) return;
		modelRef.current = after;
		setModel(after);
	}, [value, cursorProp, anchorValue, resync]);

	// A field the guest cannot read yet keeps the user's keystrokes locally and
	// draws them at the caret. The whole buffered run is sent once the guest
	// clears `typeahead`, matching the terminal's atomic typeahead handoff.
	useEffect(() => {
		if (typeahead && !wasTypeahead.current) {
			const next: TypedBuffer = {
				text: value,
				cursor: cursorProp ?? value.length,
				anchor: anchorValue ?? null,
				base: value,
			};
			typedRef.current = next;
			typedDirtyRef.current = false;
			setTyped(next);
		} else if (typeahead && !typedDirtyRef.current && typedRef.current && value !== typedRef.current.base) {
			const next: TypedBuffer = {
				text: value,
				cursor: cursorProp ?? value.length,
				anchor: anchorValue ?? null,
				base: value,
			};
			typedRef.current = next;
			setTyped(next);
		} else if (!typeahead && wasTypeahead.current) {
			const pending = typedRef.current;
			typedRef.current = null;
			typedDirtyRef.current = false;
			setTyped(null);
			if (pending) {
				if (pending.text !== value) {
					applyAction(
						{ type: "input", text: pending.text, cursor: pending.cursor, anchor: pending.anchor },
						{ baseText: value },
					);
				} else {
					applyAction({ type: "select", cursor: pending.cursor, anchor: pending.anchor });
				}
			}
		}
		wasTypeahead.current = typeahead;
	}, [typeahead, value, cursorProp, anchorValue, applyAction]);

	const gutter = useMemo(() => {
		const spans = editorLineSpans(props.gutter, lineCount);
		if (spans) return spans;
		if (props.numbers === true || typeof props.numbers === "number") {
			const start = typeof props.numbers === "number" ? props.numbers : (asNumber(props.start) ?? 1);
			return numberGutter(lineCount, start);
		}
		return undefined;
	}, [props.gutter, props.numbers, props.start, lineCount]);
	const virt = useMemo(() => editorLineSpans(props.virt, lineCount), [props.virt, lineCount]);
	const gutterWidth = useMemo(() => {
		if (!gutter) return 0;
		let widest = 0;
		for (const entry of gutter) widest = Math.max(widest, plainEditorText(entry).length);
		return Math.min(12, widest);
	}, [gutter]);
	const gutterVisible = gutterWidth > 0;
	const syntax = useMemo(
		() => (language && highlight ? syntaxDecorations(shown, language) : []),
		[shown, language, highlight],
	);
	const decor = useMemo(
		() =>
			[...syntax, ...editorDecorations(props.decor, shown.length)].sort(
				(left, right) => left.from - right.from || left.to - right.to,
			),
		[syntax, props.decor, shown.length],
	);
	const preedit =
		preeditStart !== null && shownCursor > preeditStart
			? ([preeditStart, Math.min(shownCursor, shown.length)] as const)
			: undefined;
	const effectivePlaceholder = typeof placeholder === "string" ? placeholder : undefined;
	const cappedLines = maxLines !== undefined && maxLines > 0 ? maxLines : undefined;
	const rows = multiline ? Math.max(1, cappedLines !== undefined ? Math.min(cappedLines, lineCount) : lineCount) : undefined;
	const rich =
		mode.length > 0 ||
		props.cursor !== undefined ||
		props.anchor !== undefined ||
		props.decor !== undefined ||
		props.ghost !== undefined ||
		props.sendable !== undefined ||
		typeahead ||
		gutter !== undefined ||
		virt !== undefined ||
		language !== undefined ||
		topLine !== undefined;

	const updateTyped = (next: string, cursor: number, anchor: number | null) => {
		const buffer: TypedBuffer = {
			text: next,
			cursor,
			anchor,
			base: typedRef.current?.base ?? value,
		};
		typedDirtyRef.current = true;
		typedRef.current = buffer;
		setTyped(buffer);
	};

	const handleChange = (
		target: HTMLTextAreaElement | HTMLInputElement,
		nativeComposing: boolean,
	): void => {
		const picked = selectionFromElement(target);
		if (typeaheadRef.current) {
			updateTyped(target.value, picked.cursor, picked.anchor);
			if (nativeComposing) {
				composingRef.current = true;
				setComposing(true);
			}
			return;
		}
		if (readonly) return;
		if (nativeComposing || composingRef.current) {
			setComposing(true);
			applyAction(
				{ type: "compositionUpdate", text: target.value, cursor: picked.cursor, anchor: picked.anchor },
				{ emit: false },
			);
			return;
		}
		applyAction({ type: "input", text: target.value, cursor: picked.cursor, anchor: picked.anchor });
	};

	const handleSelect = (target: HTMLTextAreaElement | HTMLInputElement): void => {
		if (readonly || composingRef.current) return;
		const picked = selectionFromElement(target);
		if (typeaheadRef.current) {
			const current = typedRef.current;
			if (
				current &&
				target.value === current.text &&
				(current.cursor !== picked.cursor || current.anchor !== picked.anchor)
			) {
				const next = { ...current, cursor: picked.cursor, anchor: picked.anchor };
				typedRef.current = next;
				setTyped(next);
			}
			return;
		}
		const current = modelRef.current;
		if (target.value !== current.text) return;
		if (current.cursor === picked.cursor && current.anchor === picked.anchor) return;
		applyAction({ type: "select", cursor: picked.cursor, anchor: picked.anchor });
	};

	const handleCompositionStart = (target: HTMLTextAreaElement | HTMLInputElement): void => {
		if (readonly) return;
		composingRef.current = true;
		setComposing(true);
		const picked = selectionFromElement(target);
		setPreeditStart(Math.min(picked.cursor, picked.anchor ?? picked.cursor));
		if (typeaheadRef.current) return;
		applyAction(
			{ type: "compositionStart", cursor: picked.cursor, anchor: picked.anchor },
			{ emit: false },
		);
	};

	const handleCompositionEnd = (target: HTMLTextAreaElement | HTMLInputElement): void => {
		if (!composingRef.current && !modelRef.current.composing) return;
		composingRef.current = false;
		setComposing(false);
		setPreeditStart(null);
		const picked = selectionFromElement(target);
		if (typeaheadRef.current) {
			updateTyped(target.value, picked.cursor, picked.anchor);
			return;
		}
		const before = modelRef.current;
		applyAction(
			{ type: "compositionEnd", text: target.value, cursor: picked.cursor, anchor: picked.anchor },
			{ baseText: before.composition?.text ?? before.text },
		);
	};

	const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>): void => {
		if (readonly || composingRef.current || typeaheadRef.current) return;
		if (!event.ctrlKey && !event.metaKey) return;
		if (event.altKey) return;
		const key = event.key.toLowerCase();
		if (key !== "z" && key !== "y") return;
		if (key === "y" && event.shiftKey) return;
		event.preventDefault();
		event.stopPropagation();
		applyAction({ type: key === "z" && !event.shiftKey ? "undo" : "redo" });
	};

	// A wire `focus` op names the field that owns the caret. The host forwards
	// it as `focusedId`; focusing from here also makes a click event follow.
	useLayoutEffect(() => {
		if (!ctx.focusEnabled || ctx.focusedId !== node.id || readonly) return;
		const element = ref.current;
		if (!element || typeof document === "undefined" || document.activeElement === element) return;
		programmaticFocusRef.current = true;
		element.focus({ preventScroll: true });
		if (typeof setTimeout === "function") {
			setTimeout(() => {
				programmaticFocusRef.current = false;
			}, 0);
		}
		const state = modelRef.current;
		const start = state.anchor ?? state.cursor;
		try {
			element.setSelectionRange(
				Math.min(start, state.cursor),
				Math.max(start, state.cursor),
				state.anchor !== null && state.anchor > state.cursor ? "backward" : "forward",
			);
		} catch {
			// Inputs without a selection API keep their native caret.
		}
	}, [ctx.focusEnabled, ctx.focusedId, node.id, readonly]);

	// Controlled caret/selection application. It never runs mid-composition:
	// the IME owns the range until it commits.
	useLayoutEffect(() => {
		const element = ref.current;
		if (!element || composingRef.current) return;
		const start = shownAnchor ?? shownCursor;
		const from = Math.min(start, shownCursor);
		const to = Math.max(start, shownCursor);
		if (element.selectionStart === from && element.selectionEnd === to) return;
		const previousTop = element.scrollTop;
		const previousLeft = element.scrollLeft;
		try {
			element.setSelectionRange(from, to, selectionDir);
		} catch {
			return;
		}
		if (!followCursor && topLine === undefined) {
			element.scrollTop = previousTop;
			element.scrollLeft = previousLeft;
		}
	}, [shownAnchor, shownCursor, shown, followCursor, topLine, composing]);

	// `topline` is program-owned scroll: that logical line sits at the top and
	// the caret no longer moves the field.
	useLayoutEffect(() => {
		const element = ref.current;
		if (!element || topLine === undefined) return;
		const index = Math.max(0, Math.trunc(topLine));
		const line = mirrorRef.current?.querySelectorAll<HTMLElement>(".tsp-field-line")[index];
		let lineHeight = 18;
		if (typeof getComputedStyle === "function") {
			const parsed = Number.parseFloat(getComputedStyle(element).lineHeight);
			if (Number.isFinite(parsed) && parsed > 0) lineHeight = parsed;
		}
		const top = line ? line.offsetTop : index * lineHeight;
		if (Math.abs(element.scrollTop - top) < 0.5) return;
		element.scrollTop = top;
		setScroll({ top: element.scrollTop, left: element.scrollLeft });
	}, [topLine, shown, gutterVisible]);

	const fieldStyle = {
		...(dom.style ?? {}),
		...(gutterVisible ? { "--tsp-gutter-ch": `${gutterWidth}ch` } : {}),
	} as CSSProperties;

	const common = {
		ref: ref as never,
		className: clsx("tsp-field-input", rich && "tsp-field-input-rich", props.lang || language ? "tsp-mono" : undefined),
		value: shown,
		readOnly: readonly,
		spellCheck: false,
		"aria-label":
			asString(props.aria) ||
			asString(props.title) ||
			(multiline ? ctx.tt("tsp.role.editor") : ctx.tt("tsp.role.input")),
		"aria-multiline": multiline,
		"aria-readonly": readonly || undefined,
		"aria-placeholder": placeholderText || undefined,
		placeholder: rich ? undefined : effectivePlaceholder,
		style: {
			...(gutterVisible ? { paddingLeft: "calc(var(--tsp-gutter-ch) + 6px)" } : {}),
			...(cappedLines !== undefined ? { maxHeight: `calc(${cappedLines} * 1.5em)` } : {}),
		},
		onChange: (event: ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) =>
			handleChange(event.target, (event.nativeEvent as InputEvent).isComposing === true),
		onFocus: () => {
			setFocused(true);
			if (programmaticFocusRef.current) {
				programmaticFocusRef.current = false;
				return;
			}
			if (!readonly) ctx.emit({ ev: "focus", id: node.id });
		},
		onBlur: () => setFocused(false),
		onSelect: (event: { currentTarget: HTMLTextAreaElement | HTMLInputElement }) =>
			handleSelect(event.currentTarget),
		onKeyDown: handleKeyDown,
		onCompositionStart: (event: { currentTarget: HTMLTextAreaElement | HTMLInputElement }) =>
			handleCompositionStart(event.currentTarget),
		onCompositionEnd: (event: { currentTarget: HTMLTextAreaElement | HTMLInputElement }) =>
			handleCompositionEnd(event.currentTarget),
		onScroll: (event: { currentTarget: HTMLTextAreaElement | HTMLInputElement }) =>
			setScroll({ top: event.currentTarget.scrollTop, left: event.currentTarget.scrollLeft }),
	};

	const renderLine = (line: string, index: number): ReactNode => {
		const lineStart = lineStarts[index] ?? 0;
		const lineEnd = lineStart + line.length;
		const caretHere = queryRange === undefined && index === caretLine;
		const localCursor = Math.max(lineStart, Math.min(lineEnd, shownCursor));
		return (
			<div className="tsp-field-line" key={index}>
				{gutter ? (
					<span className="tsp-field-gutter">
						{gutter[index] !== undefined ? <RichText text={gutter[index] as TspText} /> : null}
					</span>
				) : null}
				<span className="tsp-field-line-text">
					{shown.length === 0 && index === 0 && placeholder !== undefined && !ghost ? (
						<>
							{caretHere ? <span className="tsp-field-caret" /> : null}
							<span className="tsp-field-placeholder-text">
								<RichText text={placeholder} />
							</span>
						</>
					) : caretHere ? (
						<>
							<EditorRange
								text={shown}
								from={lineStart}
								to={localCursor}
								decor={decor}
								selection={selection}
								hidden={queryRange}
								preedit={preedit}
							/>
							<span className="tsp-field-caret" />
							{ghost && !queryRange ? <span className="tsp-field-ghost">{ghost}</span> : null}
							<EditorRange
								text={shown}
								from={localCursor}
								to={lineEnd}
								decor={decor}
								selection={selection}
								hidden={queryRange}
								preedit={preedit}
							/>
						</>
					) : (
						<EditorRange
							text={shown}
							from={lineStart}
							to={lineEnd}
							decor={decor}
							selection={selection}
							hidden={queryRange}
							preedit={preedit}
						/>
					)}
					{virt?.[index] !== undefined ? (
						<span className="tsp-field-virt">
							<RichText text={virt[index] as TspText} />
						</span>
					) : null}
					{selection && index < lines.length - 1 && selection[0] <= lineEnd && selection[1] > lineEnd ? (
						<span className="tsp-field-selection tsp-field-linebreak" />
					) : null}
				</span>
			</div>
		);
	};

	return (
		<div
			{...dom}
			style={fieldStyle}
			data-sendable={props.sendable === undefined ? undefined : sendable ? "true" : "false"}
			data-typeahead={typeahead ? "true" : undefined}
			data-cursor={shownCursor}
			data-anchor={shownAnchor ?? undefined}
			data-selection={selection ? `${selection[0]}-${selection[1]}` : undefined}
			data-mode={mode ? mode.toLowerCase() : undefined}
			data-lang={language}
			data-readonly={readonly ? "true" : undefined}
			data-nowrap={nowrap ? "true" : undefined}
			data-topline={topLine}
			data-max-lines={cappedLines}
			data-lines={lineCount}
			data-cursor-line={caretLine}
			data-composing={composing ? "true" : undefined}
			data-focused={focused ? "true" : undefined}
			className={clsx(
				dom.className,
				"tsp-field",
				multiline ? "tsp-editor" : "tsp-input",
				rich && "tsp-field-rich",
				sendable && "tsp-field-sendable",
				typeahead && "tsp-field-typeahead",
				readonly && "tsp-field-readonly",
				language && highlight && "tsp-field-code",
				cappedLines !== undefined && "tsp-field-capped",
				nowrap && multiline && "tsp-field-nowrap",
				composing && "tsp-field-composing",
			)}
		>
			{prompt !== undefined ? (
				<span className="tsp-field-prompt">
					<RichText text={prompt} />
				</span>
			) : null}
			<div className="tsp-field-body">
				{mode ? (
					<span className="tsp-field-mode" data-mode={mode.toLowerCase()} title={`Mode: ${mode}`}>
						{mode}
					</span>
				) : null}
				<div className="tsp-field-editor">
					{rich ? (
						<div
							ref={mirrorRef}
							className="tsp-field-mirror"
							aria-hidden="true"
							style={{ transform: `translate(${-scroll.left}px, ${-scroll.top}px)` }}
						>
							<div className="tsp-field-lines">{lines.map(renderLine)}</div>
						</div>
					) : null}
					{multiline ? (
						<textarea {...common} rows={rows} wrap={nowrap ? "off" : undefined} />
					) : (
						<input {...common} type="text" />
					)}
					{!rich && shown.length === 0 && Array.isArray(placeholder) ? (
						<div className="tsp-field-placeholder" aria-hidden="true">
							<RichText text={placeholder as readonly TspSpan[]} />
						</div>
					) : null}
				</div>
			</div>
		</div>
	);
}

function EditorView(props: NodeProps) {
	return <FieldView {...props} multiline />;
}

function InputView(props: NodeProps) {
	return <FieldView {...props} multiline={false} />;
}

// ═══════════════════════════════════════════════════════════════════════════
// Buttons and menus
// ═══════════════════════════════════════════════════════════════════════════

interface ButtonLikeProps {
	text?: string;
	icon?: string;
	keys?: readonly string[];
	variant?: "default" | "primary" | "quiet" | "danger";
	size?: "sm" | "md";
	on?: boolean;
	disabled?: boolean | string;
	busy?: boolean;
}

/** The action a button click reports; undefined when it is inert. */
export function buildButtonActionEvent(
	node: Pick<TspNode, "id" | "props">,
): Extract<TspSurfaceEvent, { ev: "action" }> | undefined {
	const props = node.props as ButtonLikeProps & Props;
	if (props.disabled) return undefined;
	if (props.busy === true) return undefined;
	const act = clickAction(props) ?? "click";
	const event: TspSurfaceEvent = { ev: "action", id: node.id, act };
	if (typeof props.on === "boolean") event.checked = !props.on;
	return event;
}

/** Report a button activation to `emit`; inert buttons report nothing. */
export function emitButtonAction(
	node: Pick<TspNode, "id" | "props">,
	emit: (event: Extract<TspSurfaceEvent, { ev: "action" }>) => void,
): void {
	const event = buildButtonActionEvent(node);
	if (event) emit(event);
}

function ButtonView({ node, ctx }: NodeProps) {
	const props = node.props as ButtonLikeProps & Props;
	const dom = domAttrs(node, ctx, { noClick: true, label: props.text ? undefined : ctx.tt("tsp.role.button") });
	const disabledReason = typeof props.disabled === "string" ? props.disabled : undefined;
	const disabled = props.disabled === true || disabledReason !== undefined;
	const busy = props.busy === true;
	const keys = asArray<unknown>(props.keys).filter((key): key is string => typeof key === "string");
	const component = tspComponent(props.role);
	return (
		<button
			{...dom}
			type="button"
			role={component?.ariaRole}
			className={clsx(
				dom.className,
				"tsp-button",
				component !== undefined && component.className !== "tsp-button" && component.className,
				`tsp-button-${props.variant ?? "default"}`,
				props.size === "sm" && "tsp-button-sm",
			)}
			disabled={disabled || busy}
			title={disabledReason ?? dom.title}
			aria-pressed={typeof props.on === "boolean" ? props.on : undefined}
			aria-busy={busy || undefined}
			data-busy={busy || undefined}
			onClick={event => {
				event.stopPropagation();
				emitButtonAction(node, activation => ctx.emit({ ...activation, mods: modifiers(event) }));
			}}
		>
			{busy ? (
				<span className="tsp-button-spinner" aria-hidden="true">
					⠋
				</span>
			) : props.icon ? (
				<IconGlyph name={props.icon} />
			) : null}
			{props.text ? <span className="tsp-button-text">{props.text}</span> : null}
			{keys.length > 0 ? <KbdKeys keys={keys} /> : null}
		</button>
	);
}

function ButtonsView({ node, ctx, depth }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { noClick: true, label: asString(props.label) || undefined });
	const component = tspComponent(props.role);
	return (
		<div
			{...dom}
			className={clsx(
				dom.className,
				"tsp-buttons",
				component?.className,
				props.variant === "joined" && "tsp-buttons-joined",
				props.variant === "split" && "tsp-buttons-split",
				props.variant === "toolbar" && "tsp-buttons-toolbar",
				props.size === "sm" && "tsp-buttons-sm",
			)}
			role={component?.ariaRole ?? "group"}
		>
			{renderChildren(node, ctx, depth)}
		</div>
	);
}

interface MenuRow {
	header?: string;
	id?: string;
	label?: string;
	icon?: string;
	keys?: string | readonly string[];
	detail?: string;
	checked?: boolean;
	radio?: string;
	disabled?: boolean | string;
	danger?: boolean;
	items?: readonly unknown[];
}

function menuRows(items: unknown): MenuRow[] {
	return asArray<MenuRow | string>(items).map(item => {
		if (typeof item === "string") return item === "-" ? { header: "-" } : { id: item, label: item };
		return item;
	});
}

function MenuRowView({
	row,
	node,
	ctx,
	onPick,
	onToggleSubmenu,
	submenuOpen,
}: {
	row: MenuRow;
	node: TspNode;
	ctx: RenderContext;
	onPick: () => void;
	onToggleSubmenu: () => void;
	submenuOpen: boolean;
}) {
	if (row.header === "-") return <div className="tsp-menu-separator" role="separator" />;
	if (row.header !== undefined) return <div className="tsp-menu-header">{row.header}</div>;
	const keys =
		typeof row.keys === "string"
			? [row.keys]
			: asArray<unknown>(row.keys).filter((key): key is string => typeof key === "string");
	const disabled = row.disabled === true || typeof row.disabled === "string";
	const hasSubmenu = Array.isArray(row.items) && row.items.length > 0;
	const role = row.radio !== undefined ? "menuitemradio" : row.checked !== undefined ? "menuitemcheckbox" : "menuitem";
	const label = row.label ?? row.id ?? "";
	return (
		<button
			type="button"
			role={role}
			className={clsx("tsp-menu-item", row.danger && "tsp-menu-danger")}
			disabled={disabled}
			title={typeof row.disabled === "string" ? row.disabled : undefined}
			aria-checked={row.radio !== undefined ? row.checked === true : row.checked}
			aria-haspopup={hasSubmenu ? "menu" : undefined}
			aria-expanded={hasSubmenu ? submenuOpen : undefined}
			onClick={event => {
				event.stopPropagation();
				if (disabled) return;
				if (hasSubmenu) {
					onToggleSubmenu();
					return;
				}
				onPick();
			}}
		>
			{row.icon ? <IconGlyph name={row.icon} /> : null}
			{row.checked !== undefined || row.radio !== undefined ? (
				<span className="tsp-menu-check" aria-hidden="true" data-checked={row.checked === true} />
			) : null}
			<span className="tsp-menu-label">{label}</span>
			{row.detail ? <span className="tsp-menu-detail">{row.detail}</span> : null}
			{keys.length > 0 ? <KbdKeys keys={keys} /> : null}
			{hasSubmenu ? (
				<span className="tsp-menu-chevron" aria-hidden="true">
					›
				</span>
			) : null}
		</button>
	);
}

function MenuView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { noClick: true });
	const rows = menuRows(props.items);
	const controlledOpen = asBoolean(props.open);
	const [localOpen, setLocalOpen] = useState(false);
	const [submenus, setSubmenus] = useState<ReadonlySet<string>>(() => new Set());
	const open = controlledOpen ?? localOpen;
	const containerRef = useRef<HTMLDivElement | null>(null);
	const triggerText = asString(props.text);
	const triggerIcon = asString(props.icon);
	const disabledReason = typeof props.disabled === "string" ? props.disabled : undefined;
	const disabled = props.disabled === true || disabledReason !== undefined;
	const active = asString(props.active);

	const setOpen = (next: boolean) => {
		if (controlledOpen === undefined) setLocalOpen(next);
		ctx.emit({ ev: "toggle", id: node.id, open: next });
	};

	useEffect(() => {
		if (!open) return;
		const onPointer = (event: globalThis.MouseEvent) => {
			if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false);
		};
		document.addEventListener("mousedown", onPointer);
		return () => document.removeEventListener("mousedown", onPointer);
	}, [open]);

	return (
		<div
			{...dom}
			ref={containerRef}
			className={clsx(dom.className, "tsp-menu", props.align === "end" && "tsp-menu-end")}
			onKeyDown={event => {
				if (event.key === "Escape" && open) {
					event.stopPropagation();
					setOpen(false);
				} else if (open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
					event.preventDefault();
					moveFocusWithin(containerRef.current, '[role^="menuitem"]', event.key === "ArrowDown" ? 1 : -1);
				}
			}}
		>
			<button
				type="button"
				className={clsx(
					"tsp-button",
					"tsp-menu-trigger",
					`tsp-button-${props.trigger ?? "quiet"}`,
					props.size === "sm" && "tsp-button-sm",
				)}
				aria-haspopup="menu"
				aria-expanded={open}
				aria-label={
					asString(props.aria) ||
					asString(props.title) ||
					(triggerText ? undefined : triggerIcon || ctx.tt("tsp.role.menu"))
				}
				title={disabledReason ?? (asString(props.title) || undefined)}
				disabled={disabled}
				onClick={event => {
					event.stopPropagation();
					setOpen(!open);
				}}
			>
				{triggerIcon ? <IconGlyph name={triggerIcon} /> : null}
				{triggerText ? <span className="tsp-button-text">{triggerText}</span> : null}
				{!triggerText && !triggerIcon ? <span aria-hidden="true">…</span> : null}
				{props.caret === true ? (
					<span className="tsp-menu-caret" aria-hidden="true">
						⌄
					</span>
				) : null}
			</button>
			{open ? (
				<div className="tsp-menu-popup" role="menu">
					{rows.map((row, index) => {
						const key = row.id ?? row.header ?? String(index);
						const hasSubmenu = Array.isArray(row.items) && row.items.length > 0;
						return (
							<Fragment key={key}>
								<div className={clsx(active === row.id && "tsp-menu-active")}>
									<MenuRowView
										row={row}
										node={node}
										ctx={ctx}
										submenuOpen={submenus.has(key)}
										onToggleSubmenu={() => {
											const next = new Set(submenus);
											if (next.has(key)) next.delete(key);
											else next.add(key);
											setSubmenus(next);
											ctx.emit({
												ev: "toggle",
												id: node.id,
												open: next.has(key),
												item: row.id ?? key,
											});
										}}
										onPick={() => {
											const act = row.id;
											if (!act) return;
											const event: TspSurfaceEvent = { ev: "action", id: node.id, act };
											if (row.checked !== undefined) event.checked = !row.checked;
											else if (row.radio !== undefined) event.checked = true;
											ctx.emit(event);
											setOpen(false);
										}}
									/>
								</div>
								{hasSubmenu && submenus.has(key) ? (
									<div className="tsp-menu-submenu" role="menu">
										{menuRows(row.items).map((child, childIndex) => (
											<MenuRowView
												key={child.id ?? child.header ?? childIndex}
												row={child}
												node={node}
												ctx={ctx}
												submenuOpen={false}
												onToggleSubmenu={() => {}}
												onPick={() => {
													if (!child.id) return;
													const event: TspSurfaceEvent = {
														ev: "action",
														id: node.id,
														act: child.id,
													};
													if (child.checked !== undefined) event.checked = !child.checked;
													else if (child.radio !== undefined) event.checked = true;
													ctx.emit(event);
													setOpen(false);
												}}
											/>
										))}
									</div>
								) : null}
							</Fragment>
						);
					})}
				</div>
			) : null}
		</div>
	);
}

// ═══════════════════════════════════════════════════════════════════════════
// Picker
// ═══════════════════════════════════════════════════════════════════════════

interface PickerItem {
	id: string;
	label?: TspText;
	detail?: TspText;
	icon?: string;
	mark?: { text: string; seed?: string; icon?: string };
	dot?: string;
	mono?: boolean;
	facts?: Readonly<Record<string, TspText | number>>;
	badges?: readonly { text: string; tone?: string; title?: string }[];
	chips?: readonly { text: string; on?: boolean; auto?: boolean; dot?: string }[];
	tone?: string;
	disabled?: string | true;
	hits?: readonly (readonly [number, number])[];
	node?: string;
	depth?: number;
	open?: boolean;
	role?: string;
	title?: string;
}
interface PickerColumn {
	id: string;
	head?: string;
	format?: "text" | "num" | "price" | "bar" | "time" | "elapsed" | "dim";
	priority?: number;
	min?: number;
}
interface PickerScope {
	id: string;
	label?: TspText;
	icon?: string;
	mark?: { text: string; seed?: string; icon?: string };
	count?: number;
	group?: string;
	disabled?: string | true;
	dot?: string;
}
interface PickerAction {
	id: string;
	label: string;
	keys?: readonly string[];
	primary?: boolean;
	danger?: boolean;
	end?: boolean;
	on?: boolean;
	head?: boolean;
	icon?: string;
	disabled?: string | true;
}
interface PickerLevel {
	label: string;
	icon?: string;
	detail?: string;
	steps: readonly { id: string; label: string }[];
	value: string;
	keys?: readonly string[];
	disabled?: string | true;
}
interface PickerStrip {
	label?: TspText;
	items: readonly { id: string; label: TspText; on?: boolean; dot?: string }[];
	selected?: string;
}
interface PickerGroup {
	group: string;
	label: TspText;
	count?: number;
}

function avatarHue(seed: string): number {
	let hash = 0;
	for (let index = 0; index < seed.length; index++) hash = (hash * 31 + seed.charCodeAt(index)) % 360;
	return hash;
}

function Avatar({ mark, icon, fallback }: { mark?: PickerItem["mark"]; icon?: string; fallback?: string }) {
	const name = mark?.text ?? fallback ?? "";
	const iconName = mark?.icon ?? (icon && !mark ? icon : undefined);
	// `provider:<id>` marks have no icon in the table; their text is the provider initials.
	if (iconName && !iconName.startsWith("provider:")) return <IconGlyph name={iconName} />;
	const words = name.trim().split(/\s+/).filter(Boolean);
	const label = words.length > 1 ? words.slice(0, 2).map(part => part[0] ?? "").join("") : (words[0]?.slice(0, 2) ?? "");
	return (
		<span
			className="tsp-avatar"
			style={{ "--tsp-avatar-hue": avatarHue(mark?.seed ?? name) } as CSSProperties}
			aria-hidden="true"
		>
			{label.toUpperCase()}
		</span>
	);
}

function HighlightedLabel({
	label,
	hits,
}: {
	label: TspText | undefined;
	hits?: readonly (readonly [number, number])[];
}) {
	if (typeof label !== "string" || !hits?.length) return <RichText text={label} />;
	const ranges = hits
		.filter(range => Array.isArray(range) && range.length === 2)
		.map(
			([from, to]) => [Math.max(0, Math.min(label.length, from)), Math.max(0, Math.min(label.length, to))] as const,
		)
		.filter(([from, to]) => to > from)
		.sort((left, right) => left[0] - right[0]);
	if (ranges.length === 0) return <>{label}</>;
	const nodes: ReactNode[] = [];
	let cursor = 0;
	for (const [from, to] of ranges) {
		if (from < cursor) continue;
		if (from > cursor) nodes.push(label.slice(cursor, from));
		nodes.push(
			<mark key={`${from}-${to}`} className="tsp-hit">
				{label.slice(from, to)}
			</mark>,
		);
		cursor = to;
	}
	if (cursor < label.length) nodes.push(label.slice(cursor));
	return <>{nodes}</>;
}

function factValue(column: PickerColumn, value: TspText | number | undefined, ctx: RenderContext): ReactNode {
	if (value === undefined) return null;
	if (column.format === "bar" && typeof value === "number") {
		const width = Math.max(0, Math.min(1, value)) * 100;
		return (
			<span className="tsp-picker-bar" aria-hidden="true">
				<span style={{ width: `${width}%` }} />
			</span>
		);
	}
	if (typeof value === "number") {
		switch (column.format) {
			case "price":
				return <span className="tsp-num">${value.toFixed(2)}</span>;
			case "elapsed":
				return <span className="tsp-num">{formatDuration(value)}</span>;
			case "time":
				return <span className="tsp-num">{new Date(value).toLocaleTimeString()}</span>;
			case "num":
				return <span className="tsp-num">{formatNumber(value)}</span>;
			default:
				return <span className="tsp-num">{formatNumber(value)}</span>;
		}
	}
	return <RichText text={value} />;
}

function usePickerItemActions(item: PickerItem, node: TspNode, ctx: RenderContext, selected: boolean) {
	const disabled = item.disabled === true || typeof item.disabled === "string";
	const immediate = item.role === "zeta.resume.more";
	const activatedOnClick = useRef(false);
	return {
		onClick(event: MouseEvent<HTMLElement>) {
			if (disabled || event.detail > 1) return;
			activatedOnClick.current = selected || immediate;
			ctx.emit({ ev: activatedOnClick.current ? "activate" : "select", id: node.id, item: item.id });
		},
		onDoubleClick() {
			if (!disabled && !activatedOnClick.current) ctx.emit({ ev: "activate", id: node.id, item: item.id });
		},
		onKeyDown(event: KeyboardEvent<HTMLElement>) {
			if (disabled || (event.key !== "Enter" && event.key !== " ")) return;
			event.preventDefault();
			if (event.repeat) return;
			ctx.emit({ ev: event.key === "Enter" || immediate ? "activate" : "select", id: node.id, item: item.id });
		},
	};
}

function PickerItemRow({
	item,
	node,
	ctx,
	columns,
	selected,
	current,
}: {
	item: PickerItem;
	node: TspNode;
	ctx: RenderContext;
	columns: readonly PickerColumn[];
	selected: boolean;
	current: boolean;
}) {
	const disabled = item.disabled === true || typeof item.disabled === "string";
	const handlers = usePickerItemActions(item, node, ctx, selected);
	return (
		<div
			className="tsp-picker-item"
			role="option"
			aria-selected={selected}
			aria-disabled={disabled || undefined}
			tabIndex={disabled ? -1 : 0}
			data-selected={selected || undefined}
			data-current={current || undefined}
			data-tone={toneOf(item.tone)}
			data-disabled={disabled || undefined}
			data-item-id={item.id}
			title={item.title ?? (typeof item.disabled === "string" ? item.disabled : undefined)}
			data-role={item.role}
			{...handlers}
		>
			<span className="tsp-picker-check" aria-hidden="true" data-on={selected || current || undefined}>
				{current ? "●" : selected ? "✓" : ""}
			</span>
			{item.mark || item.icon ? <Avatar mark={item.mark} icon={item.icon} fallback={plainText(item.label)} /> : null}
			{item.dot ? <span className="tsp-dot" data-tone={toneOf(item.dot)} /> : null}
			<span className={clsx("tsp-picker-label", item.mono && "tsp-mono")}>
				<HighlightedLabel label={item.label} hits={item.hits} />
			</span>
			{item.detail !== undefined ? (
				<span className="tsp-picker-detail">
					<RichText text={item.detail} />
				</span>
			) : null}
			{item.chips?.map((chip, index) => (
				<span key={index} className="tsp-chip" data-on={chip.on || undefined} data-auto={chip.auto || undefined}>
					{chip.dot ? <span className="tsp-dot" data-tone={toneOf(chip.dot)} /> : null}
					{chip.text}
				</span>
			))}
			{item.badges?.map((badge, index) => (
				<span key={index} className="tsp-badge" data-tone={toneOf(badge.tone)} title={badge.title}>
					{badge.text}
				</span>
			))}
			{columns.map(column => (
				<span key={column.id} className="tsp-picker-fact" data-format={column.format}>
					{factValue(column, item.facts?.[column.id], ctx)}
				</span>
			))}
		</div>
	);
}

/**
 * One picker item in a non-row layout. Tiles keep their facts on one strip,
 * cards stack a preview, the timeline gives every item a marker on a rail and
 * the tree indents by `depth`. All four report the same select/activate events
 * and stay keyboard focusable.
 */
function PickerVariantRow({
	item,
	node,
	ctx,
	columns,
	selected,
	current,
	layout,
	onHover,
}: {
	item: PickerItem;
	node: TspNode;
	ctx: RenderContext;
	columns: readonly PickerColumn[];
	selected: boolean;
	current: boolean;
	layout: "tiles" | "cards" | "timeline" | "tree";
	onHover?: (id: string) => void;
}) {
	const disabled = item.disabled === true || typeof item.disabled === "string";
	const handlers = usePickerItemActions(item, node, ctx, selected);
	const facts = columns.map(column => (
		<span key={column.id} className="tsp-picker-fact" data-format={column.format}>
			{factValue(column, item.facts?.[column.id], ctx)}
		</span>
	));
	const label = (
		<span className={clsx("tsp-picker-label", item.mono && "tsp-mono")}>
			<HighlightedLabel label={item.label} hits={item.hits} />
		</span>
	);
	const avatar = item.mark || item.icon ? <Avatar mark={item.mark} icon={item.icon} fallback={plainText(item.label)} /> : null;
	const depth = Math.max(0, Math.floor(item.depth ?? 0));
	const common = {
		type: "button" as const,
		role: layout === "tree" ? "treeitem" : "option",
		"aria-selected": selected,
		"aria-disabled": disabled || undefined,
		"aria-level": layout === "tree" ? depth + 1 : undefined,
		"aria-expanded": layout === "tree" && item.open !== undefined ? item.open : undefined,
		tabIndex: disabled ? -1 : 0,
		"data-item-id": item.id,
		"data-selected": selected || undefined,
		"data-current": current || undefined,
		"data-depth": layout === "tree" ? depth : undefined,
		"data-tone": toneOf(item.tone),
		disabled: disabled,
		title: item.title ?? (typeof item.disabled === "string" ? item.disabled : undefined),
		...handlers,
		onPointerEnter: onHover ? () => onHover(item.id) : undefined,
		onFocus: onHover ? () => onHover(item.id) : undefined,
		"data-role": item.role,
	};
	if (layout === "tiles") {
		const first = columns[0];
		const rest = columns.slice(first ? 1 : 0);
		return (
			<button {...common} className="tsp-picker-tile">
				{avatar}
				{label}
				{first ? (
					<span className="tsp-picker-tile-short">{factValue(first, item.facts?.[first.id], ctx)}</span>
				) : null}
				{rest.map(column => (
					<span key={column.id} className="tsp-picker-fact" data-format={column.format}>
						{factValue(column, item.facts?.[column.id], ctx)}
					</span>
				))}
			</button>
		);
	}
	if (layout === "cards") {
		return (
			<button {...common} className="tsp-picker-card-item">
				<span className="tsp-picker-card-head">
					{avatar}
					{label}
					{current ? <span className="tsp-picker-current">●</span> : null}
				</span>
				{item.detail !== undefined ? (
					<span className="tsp-picker-detail">
						<RichText text={item.detail} />
					</span>
				) : null}
				{facts.length > 0 ? <span className="tsp-picker-card-facts">{facts}</span> : null}
				{item.badges?.map((badge, index) => (
					<span key={index} className="tsp-badge" data-tone={toneOf(badge.tone)} title={badge.title}>
						{badge.text}
					</span>
				))}
			</button>
		);
	}
	if (layout === "timeline") {
		return (
			<button {...common} className="tsp-picker-timeline-item">
				<span className="tsp-picker-timeline-mark" data-tone={toneOf(item.tone)} aria-hidden="true" />
				{avatar}
				{label}
				{item.detail !== undefined ? (
					<span className="tsp-picker-detail">
						<RichText text={item.detail} />
					</span>
				) : null}
				{facts}
			</button>
		);
	}
	return (
		<button {...common} className="tsp-picker-tree-item" style={{ paddingLeft: `${8 + depth * 16}px` }}>
			{item.open !== undefined ? (
				<span className="tsp-picker-tree-caret" aria-hidden="true">
					{item.open ? "▾" : "▸"}
				</span>
			) : null}
			{avatar}
			{label}
			{facts}
		</button>
	);
}

function PickerActionButton({ action, node, ctx }: { action: PickerAction; node: TspNode; ctx: RenderContext }) {
	const disabled = action.disabled === true || typeof action.disabled === "string";
	return (
		<button
			type="button"
			className={clsx(
				"tsp-button",
				"tsp-picker-action",
				action.primary && "tsp-button-primary",
				action.danger && "tsp-button-danger",
				action.end && "tsp-picker-action-end",
			)}
			disabled={disabled}
			aria-pressed={action.on}
			title={typeof action.disabled === "string" ? action.disabled : undefined}
			onClick={() => ctx.emit({ ev: "action", id: node.id, act: action.id })}
		>
			{action.icon ? <IconGlyph name={action.icon} /> : null}
			<span>{action.label}</span>
			{action.keys?.length ? <KbdKeys keys={action.keys} /> : null}
		</button>
	);
}

function PickerView({ node, ctx, depth }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { label: asString(props.title) || ctx.tt("tsp.role.picker") });
	const drag = usePanelDrag(ctx.foreground?.id === node.id);
	const items = useMemo(() => {
		const base = asArray<PickerItem>(props.items);
		const byId = new Map<string, PickerItem>();
		for (const item of base) if (item?.id) byId.set(item.id, item);
		for (const item of asArray<PickerItem>(props.itemsAdd)) if (item?.id) byId.set(item.id, item);
		for (const id of asArray<string>(props.itemsDel)) byId.delete(id);
		return byId;
	}, [props.items, props.itemsAdd, props.itemsDel]);
	const scopes = asArray<PickerScope>(props.scopes);
	const tabs = asArray<{ id: string; label?: TspText; count?: number }>(props.tabs);
	const columns = asArray<PickerColumn>(props.columns);
	const actions = asArray<PickerAction>(props.actions);
	const strip = props.strip as PickerStrip | null | undefined;
	const level = props.level as PickerLevel | null | undefined;
	const confirm = props.confirm as { text?: TspText; act: string; label?: string } | null | undefined;
	const query = typeof props.query === "string" ? props.query : undefined;
	const scopeId = asString(props.scope);
	const tabId = asString(props.tab);
	const selected = asString(props.selected);
	const current = new Set(asArray<string>(props.current));
	const state = asString(props.state, "ready");
	const order = Array.isArray(props.order) ? (props.order as readonly (string | PickerGroup)[]) : undefined;
	const layout =
		props.layout === "tiles" ||
		props.layout === "cards" ||
		props.layout === "timeline" ||
		props.layout === "tree"
			? props.layout
			: "rows";
	const search =
		props.search === "list" || props.search === "none" || props.search === "bar" ? props.search : "head";
	const showSearch = props.query !== null && search !== "none";
	const headActions = actions.filter(action => action.head);
	const bodyActions = actions.filter(action => !action.head);
	const anchorRecord = asRecord(props.anchor);
	const anchorKind =
		props.anchor === "composer" ? "composer" : typeof anchorRecord.caret === "string" ? "caret" : "none";
	const anchorCaret = typeof anchorRecord.caret === "string" ? anchorRecord.caret : undefined;
	const projectList = props.role === "zeta.resume.projects";
	const pickerRef = useRef<HTMLDivElement | null>(null);
	const [hovered, setHovered] = useState<string | undefined>(undefined);
	const [anchored, setAnchored] = useState(false);
	const [queryDraft, setQueryDraft] = useState<string | null>(null);
	const [asideWidth, setAsideWidth] = useState<number | undefined>(undefined);
	const pendingQueries = useRef<string[]>([]);

	// `preview: "aside"` draws the children as a card of their own beside the
	// sheet where the pane has the room; a narrow pane falls back to `side`.
	useLayoutEffect(() => {
		if (props.preview !== "aside") return;
		const picker = pickerRef.current;
		if (!picker) return;
		const measure = () => {
			const surface = picker.closest<HTMLElement>(".tsp-surface");
			setAsideWidth(surface?.clientWidth ?? picker.parentElement?.clientWidth);
		};
		measure();
		if (typeof ResizeObserver === "undefined") {
			window.addEventListener("resize", measure);
			return () => window.removeEventListener("resize", measure);
		}
		const observer = new ResizeObserver(measure);
		const surface = picker.closest<HTMLElement>(".tsp-surface");
		if (surface) observer.observe(surface);
		return () => observer.disconnect();
	}, [props.preview]);

	useLayoutEffect(() => {
		const pending = pendingQueries.current;
		const match = pending.indexOf(query ?? "");
		if (match >= 0) pending.splice(0, match + 1);
		else pending.length = 0;
		if (pending.length === 0) setQueryDraft(null);
	}, [query]);

	useLayoutEffect(() => {
		const picker = pickerRef.current;
		if (!ctx.focusEnabled || !picker || ctx.focusedId !== node.id || picker.contains(document.activeElement)) return;
		const target = picker.querySelector<HTMLElement>(
			props.focus === "list" ? ".tsp-picker-list" : ".tsp-picker-search, .tsp-picker-search-pill",
		);
		(target ?? picker).focus({ preventScroll: true });
	}, [ctx.focusEnabled, ctx.focusedId, node.id, props.focus]);

	useLayoutEffect(() => {
		if (!projectList || !selected) return;
		const item = pickerRef.current?.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(selected)}"]`);
		if (!item) return;
		const previous = item.previousElementSibling;
		revealElement(previous?.classList.contains("tsp-picker-group") ? previous : item, "nearest");
		if (ctx.focusEnabled && ctx.focusedId === node.id && document.activeElement === document.body) {
			item.focus({ preventScroll: true });
		}
	}, [projectList, selected, ctx.focusEnabled, ctx.focusedId, node.id]);

	const searchInput = {
		type: "text",
		value: queryDraft ?? query ?? "",
		placeholder: asString(props.placeholder) || undefined,
		"aria-label": asString(props.placeholder) || asString(props.title) || ctx.tt("tsp.role.picker"),
		onChange: (event: ChangeEvent<HTMLInputElement>) => {
			const value = event.currentTarget.value;
			const pending = pendingQueries.current;
			if (pending.length === EDITOR_SENT_LIMIT) pending.shift();
			pending.push(value);
			setQueryDraft(value);
			ctx.emit({ ev: "change", id: node.id, item: "query", value });
		},
		onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
			if (event.nativeEvent.isComposing) return;
			const list = pickerRef.current?.querySelector<HTMLElement>(".tsp-picker-list");
			if ((event.key === "ArrowDown" || event.key === "ArrowUp") && list) {
				const id = movePickerItem(list, event.key === "ArrowDown" ? 1 : -1);
				if (id) ctx.emit({ ev: "select", id: node.id, item: id });
				event.preventDefault();
			} else if (event.key === "Enter" && (selected || ctx.onKeySequence)) {
				event.preventDefault();
				if (event.repeat) return;
				if (ctx.onKeySequence) ctx.onKeySequence("\r");
				else ctx.emit({ ev: "activate", id: node.id, item: selected });
			}
		},
	};

	// A picker anchored to the composer rises from it (left edges aligned); a
	// caret anchor follows that editor's caret, clamped to the composer's
	// bounds. Without a composer it keeps the layer's default placement.
	useLayoutEffect(() => {
		const picker = pickerRef.current;
		if (!picker || anchorKind === "none") return;
		const surface = picker.closest<HTMLElement>(".tsp-surface");
		const composer = surface?.querySelector<HTMLElement>('[data-tsp-region="dock"] [data-role^="zeta.editor"]');
		if (!surface || !composer) return;
		const baseElement = picker.parentElement ?? surface;
		const target = anchorCaret ? nodeElement(surface, anchorCaret) : null;
		const place = () => {
			const base = baseElement.getBoundingClientRect();
			const bounds = composer.getBoundingClientRect();
			const pad = 8;
			const gap = 6;
			const width = Math.min(Math.max(0, base.width - 2 * pad), Math.max(320, bounds.width));
			picker.style.setProperty("--tsp-picker-width", `${width}px`);
			const caret = target ? caretBox(target) : undefined;
			const left = (caret ? Math.min(bounds.right - width, Math.max(bounds.left, caret.left)) : bounds.left) - base.left;
			const height = picker.getBoundingClientRect().height;
			const above = bounds.top - base.top - height - gap;
			const top = above >= pad ? above : bounds.bottom - base.top + gap;
			picker.style.setProperty("--tsp-picker-left", `${Math.max(pad, Math.min(base.width - width - pad, left))}px`);
			picker.style.setProperty("--tsp-picker-top", `${Math.max(pad, Math.min(base.height - height - pad, top))}px`);
		};
		setAnchored(true);
		place();
		const observer = new ResizeObserver(place);
		observer.observe(surface);
		observer.observe(composer);
		observer.observe(picker);
		return () => observer.disconnect();
	}, [anchorKind, anchorCaret]);

	// The preview's placement: an `aside` card only where the pane has room;
	// a full-screen picker has none, so it keeps the inline column.
	const previewPlacement = pickerPreviewPlacement(props.size === "screen" ? "side" : props.preview, asideWidth);
	const hasPreview = node.children.length > 0 && previewPlacement !== "none";
	const inlinePreview = hasPreview && previewPlacement !== "aside";
	const asidePreview = hasPreview && previewPlacement === "aside";

	const hitsMap = props.hits as
		| Readonly<Record<string, readonly (readonly [number, number])[]>>
		| undefined;
	const entries: ({ key: string; item: PickerItem } | { key: string; group: PickerGroup })[] = [];
	if (order) {
		for (const entry of order) {
			if (typeof entry === "string") {
				const item = items.get(entry);
				if (item) entries.push({ key: entry, item: { ...item, hits: item.hits ?? hitsMap?.[entry] } });
			} else if (entry && typeof entry === "object" && typeof entry.group === "string") {
				entries.push({ key: `g-${entry.group}`, group: entry });
			}
		}
	} else {
		for (const [id, item] of items) entries.push({ key: id, item: { ...item, hits: item.hits ?? hitsMap?.[id] } });
	}
	const itemCount = entries.reduce((count, entry) => count + ("item" in entry ? 1 : 0), 0);
	const orderedRows = entries.map(entry =>
		"group" in entry ? (
			<div key={entry.key} className="tsp-picker-group" role="presentation">
				<span title={projectList ? plainText(entry.group.label) : undefined}>
					<RichText text={entry.group.label} />
				</span>
				{entry.group.count !== undefined ? (
					<span className="tsp-picker-group-count">{entry.group.count}</span>
				) : null}
			</div>
		) : (
			<PickerItemRow
				key={entry.key}
				item={entry.item}
				node={node}
				ctx={ctx}
				columns={columns}
				selected={selected === entry.item.id}
				current={current.has(entry.item.id)}
			/>
		),
	);
	const variantRows = entries.map(entry =>
		"group" in entry ? (
			<div key={entry.key} className="tsp-picker-group" role="presentation">
				<span>
					<RichText text={entry.group.label} />
				</span>
				{entry.group.count !== undefined ? (
					<span className="tsp-picker-group-count">{entry.group.count}</span>
				) : null}
			</div>
		) : (
			<PickerVariantRow
				key={entry.key}
				item={entry.item}
				node={node}
				ctx={ctx}
				columns={columns}
				selected={selected === entry.item.id}
				current={current.has(entry.item.id)}
				layout={layout === "rows" ? "cards" : layout}
				onHover={setHovered}
			/>
		),
	);
	const detailItem = items.get(hovered ?? selected ?? "");
	const tileDetail = layout === "tiles" && detailItem?.detail !== undefined;
	const showEmpty = state === "ready" && itemCount === 0;
	const total = asNumber(props.total) ?? items.size;
	const head = (
		<div className="tsp-picker-head">
			{asString(props.icon) ? <IconGlyph name={asString(props.icon)} /> : null}
			<div className="tsp-picker-heading">
				{asString(props.title) ? <h2 className="tsp-picker-title">{asString(props.title)}</h2> : null}
				{props.subtitle !== undefined ? (
					<div className="tsp-picker-subtitle">
						<RichText text={asText(props.subtitle)} />
					</div>
				) : null}
			</div>
			{headActions.map(action => (
				<PickerActionButton key={action.id} action={action} node={node} ctx={ctx} />
			))}
			{showSearch && search === "head" ? <input {...searchInput} className="tsp-picker-search" /> : null}
			{typeof props.query === "string" && !projectList ? (
				<span className="tsp-picker-count">
					{shownCount(order, items)} / {total}
				</span>
			) : null}
			<DragGrip drag={drag} label={ctx.tt("tsp.movePanel")} hint={ctx.tt("tsp.movePanelHint")} />
			<DialogClose node={node} ctx={ctx} />
		</div>
	);

	const sheet = (
		<div
			ref={pickerRef}
			{...dom}
			className={clsx(
				dom.className,
				"tsp-picker",
				props.size === "lg" && "tsp-picker-lg",
				props.size === "screen" && "tsp-picker-screen",
				props.density === "snug" && "tsp-picker-snug",
				anchored && "tsp-picker-anchored",
				anchorKind === "composer" && "tsp-picker-composer",
				anchorKind === "caret" && "tsp-picker-caret",
			)}
			data-layout={layout}
			data-search={search}
			data-preview={previewPlacement}
			data-anchor={anchorKind === "none" ? undefined : anchorKind}
			data-anchor-node={anchorCaret}
			data-focus={asString(props.focus) || undefined}
			data-scope-style={asString(props.scopeStyle, "column")}
			data-dragging={drag.dragging || undefined}
			style={drag.style ? { ...dom.style, ...drag.style } : dom.style}
			role="dialog"
			aria-modal={ctx.modal && ctx.foreground?.id === node.id ? true : undefined}
			aria-label={asString(props.title) || ctx.tt("tsp.role.picker")}
			tabIndex={-1}
			onKeyDown={event => {
				if (event.key !== "Tab" || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
				if (!(projectList || props.role === "zeta.resume") || !actions.some(action => action.id === "scope")) return;
				event.preventDefault();
				if (!event.repeat) ctx.emit({ ev: "action", id: node.id, act: "scope" });
			}}
		>
			{head}
			<div className="tsp-picker-body">
				{scopes.length > 0 && search !== "bar" && props.scopeStyle !== "rail" ? (
					<div
						className="tsp-picker-scopes"
						role="listbox"
						aria-label={asString(props.title) || ctx.tt("tsp.role.picker")}
					>
						{scopes.map(scope => (
							<button
								key={scope.id}
								type="button"
								role="option"
								aria-selected={scopeId === scope.id}
								className="tsp-picker-scope"
								data-active={scopeId === scope.id || undefined}
								disabled={scope.disabled === true || typeof scope.disabled === "string"}
								title={typeof scope.disabled === "string" ? scope.disabled : undefined}
								onClick={() => ctx.emit({ ev: "action", id: node.id, act: "scope", value: scope.id })}
							>
								{scope.mark || scope.icon ? (
									<Avatar mark={scope.mark} icon={scope.icon} fallback={plainText(scope.label)} />
								) : null}
								{scope.dot ? <span className="tsp-dot" data-tone={toneOf(scope.dot)} /> : null}
								<span className="tsp-picker-scope-label">
									<RichText text={scope.label} />
								</span>
								{scope.count !== undefined ? <span className="tsp-picker-count">{scope.count}</span> : null}
							</button>
						))}
					</div>
				) : null}
				{scopes.length > 0 && search !== "bar" && props.scopeStyle === "rail" ? (
					<div className="tsp-picker-rail" role="tablist">
						{scopes.map(scope => (
							<button
								key={scope.id}
								type="button"
								role="tab"
								aria-selected={scopeId === scope.id}
								className="tsp-picker-rail-item"
								disabled={scope.disabled === true || typeof scope.disabled === "string"}
								title={typeof scope.disabled === "string" ? scope.disabled : plainText(scope.label) || scope.id}
								onClick={() => ctx.emit({ ev: "action", id: node.id, act: "scope", value: scope.id })}
							>
								{scope.mark || scope.icon ? (
									<Avatar mark={scope.mark} icon={scope.icon} fallback={plainText(scope.label)} />
								) : null}
								<span className="tsp-picker-scope-label"><RichText text={scope.label ?? scope.id} /></span>
								{scope.dot ? <span className="tsp-dot" data-tone={toneOf(scope.dot)} /> : null}
							</button>
						))}
					</div>
				) : null}
				<div className="tsp-picker-main">
					{showSearch && search === "bar" ? (
						<div className="tsp-picker-search-bar">
							<input {...searchInput} className="tsp-picker-search-pill" />
							{scopes.map(scope => (
								<button
									key={scope.id}
									type="button"
									className="tsp-picker-search-scope"
									aria-pressed={scopeId === scope.id}
									data-active={scopeId === scope.id || undefined}
									disabled={scope.disabled === true || typeof scope.disabled === "string"}
									title={
										typeof scope.disabled === "string"
											? scope.disabled
											: plainText(scope.label) || scope.id
									}
									onClick={() => ctx.emit({ ev: "action", id: node.id, act: "scope", value: scope.id })}
								>
									{scope.mark || scope.icon ? (
										<Avatar mark={scope.mark} icon={scope.icon} fallback={plainText(scope.label)} />
									) : null}
									<span className="tsp-picker-scope-label"><RichText text={scope.label ?? scope.id} /></span>
									{scope.count !== undefined ? <span className="tsp-picker-count">{scope.count}</span> : null}
								</button>
							))}
						</div>
					) : null}
					{showSearch && search === "list" ? <input {...searchInput} className="tsp-picker-search" /> : null}
					{tabs.length > 0 ? (
						<div className="tsp-tabs tsp-picker-tabs" role="tablist">
							{tabs.map(tab => (
								<button
									key={tab.id}
									type="button"
									role="tab"
									className="tsp-tab"
									aria-selected={tabId === tab.id}
									data-active={tabId === tab.id || undefined}
									onClick={() => ctx.emit({ ev: "action", id: node.id, act: "tab", value: tab.id })}
								>
									<RichText text={tab.label} />
									{tab.count !== undefined ? <span className="tsp-picker-count">{tab.count}</span> : null}
								</button>
							))}
						</div>
					) : null}
					{layout === "rows" && columns.length > 0 ? (
						<div className="tsp-picker-columns" role="presentation">
							<span />
							<span />
							{columns.map(column => (
								<span
									key={column.id}
									className="tsp-picker-fact"
									style={{ minWidth: column.min ? `${column.min}ch` : undefined }}
								>
									{column.head}
								</span>
							))}
						</div>
					) : null}
					{state === "loading" ? (
						<div className="tsp-picker-state">
							<SpinnerView node={{ ...node, props: {} }} ctx={ctx} depth={depth} />
						</div>
					) : state === "error" ? (
						<div className="tsp-picker-state tsp-error" role="alert">
							<RichText text={asText(props.message)} />
						</div>
					) : (
						<div
							className={clsx(
								"tsp-picker-list",
								layout !== "rows" && `tsp-picker-list-${layout}`,
							)}
							role={layout === "tree" ? "tree" : "listbox"}
							tabIndex={0}
							onKeyDown={event => pickerListKeyDown(event, node, ctx, selected)}
						>
							{layout === "tiles" ? (
								<>
									<div className="tsp-picker-tiles" role="presentation">
										{variantRows}
									</div>
									{tileDetail ? (
										<div className="tsp-picker-tile-detail">
											<RichText text={detailItem?.detail} />
										</div>
									) : null}
								</>
							) : layout === "rows" ? (
								orderedRows
							) : layout === "cards" ? (
								<div className="tsp-picker-cards">{variantRows}</div>
							) : layout === "timeline" ? (
								<div className="tsp-picker-timeline">{variantRows}</div>
							) : layout === "tree" ? (
								<div className="tsp-picker-tree">{variantRows}</div>
							) : (
								variantRows
							)}
							{showEmpty ? (
								<div className="tsp-empty">
									{asText(props.empty) !== undefined ? (
										<RichText text={asText(props.empty)} />
									) : (
										ctx.tt("tsp.empty")
									)}
								</div>
							) : null}
						</div>
					)}
					{confirm ? (
						<div className="tsp-picker-confirm">
							<RichText text={asText(confirm.text)} />
							<button
								type="button"
								className="tsp-button tsp-button-danger"
								onClick={() => ctx.emit({ ev: "action", id: node.id, act: confirm.act })}
							>
								{confirm.label ?? ctx.tt("common.ok")}
							</button>
						</div>
					) : null}
				</div>
				{inlinePreview ? (
					<div className="tsp-picker-preview" data-placement={previewPlacement}>
						{renderChildren(node, ctx, depth)}
					</div>
				) : null}
			</div>
			{asidePreview ? (
				<div className="tsp-picker-preview tsp-picker-preview-aside" data-placement="aside">
					{renderChildren(node, ctx, depth)}
				</div>
			) : null}
			{strip ? (
				<div className="tsp-picker-strip">
					{strip.label !== undefined ? (
						<span className="tsp-picker-strip-label">
							<RichText text={strip.label} />
						</span>
					) : null}
					{strip.items.map(item => (
						<button
							key={item.id}
							type="button"
							className="tsp-chip tsp-chip-button"
							aria-pressed={item.on}
							data-on={item.on || strip.selected === item.id || undefined}
							onClick={() => ctx.emit({ ev: "action", id: node.id, act: "strip", value: item.id })}
						>
							{item.dot ? <span className="tsp-dot" data-tone={toneOf(item.dot)} /> : null}
							<RichText text={item.label} />
						</button>
					))}
				</div>
			) : null}
			{level ? (
				<div
					className="tsp-picker-level"
					data-disabled={level.disabled || undefined}
					title={typeof level.disabled === "string" ? level.disabled : undefined}
				>
					<span className="tsp-picker-level-label">
						{level.icon ? <IconGlyph name={level.icon} /> : level.label}
					</span>
					<div className="tsp-picker-level-steps" role="group" aria-label={level.label}>
						{level.steps.map(step => (
							<button
								key={step.id}
								type="button"
								className="tsp-picker-level-step"
								aria-pressed={level.value === step.id}
								data-active={level.value === step.id || undefined}
								disabled={level.disabled === true || typeof level.disabled === "string"}
								onClick={() => ctx.emit({ ev: "action", id: node.id, act: "level", value: step.id })}
							>
								{step.label}
							</button>
						))}
					</div>
					{level.detail ? <span className="tsp-picker-detail">{level.detail}</span> : null}
					{level.keys?.length ? <KbdKeys keys={level.keys} /> : null}
				</div>
			) : null}
			{bodyActions.length > 0 ? (
				<div className="tsp-picker-actions" role="toolbar">
					{bodyActions.map(action => (
						<PickerActionButton key={action.id} action={action} node={node} ctx={ctx} />
					))}
				</div>
			) : null}
		</div>
	);

	return sheet;
}

const PICKER_ITEM_SELECTOR = ':is([role="option"], [role="treeitem"])[data-item-id]:not([aria-disabled="true"])';

/** Narrowest pane (px) that draws a picker preview as a card beside the sheet rather than inside it. */
export const PICKER_ASIDE_MIN_WIDTH = 900;

/**
 * Where a picker's `preview` draws. `aside` needs room for both the sheet and
 * its own card; a narrower pane falls back to `side`, and the other values
 * mean what they always did. Before measurement the aside is assumed to fit.
 */
export function pickerPreviewPlacement(
	preview: unknown,
	availableWidth: number | undefined,
): "side" | "below" | "none" | "aside" {
	if (preview === "none" || preview === "below") return preview;
	if (preview !== "aside") return "side";
	if (availableWidth === undefined) return "aside";
	return availableWidth >= PICKER_ASIDE_MIN_WIDTH ? "aside" : "side";
}

/** Move keyboard focus inside a picker list and return the item it landed on. */
function movePickerItem(list: HTMLElement, delta: number): string | undefined {
	const options = Array.from(list.querySelectorAll<HTMLElement>(PICKER_ITEM_SELECTOR));
	if (options.length === 0) return undefined;
	const at = options.indexOf(document.activeElement as HTMLElement);
	const next = at < 0 ? (delta > 0 ? 0 : options.length - 1) : Math.max(0, Math.min(options.length - 1, at + delta));
	const target = options[next];
	if (!target) return undefined;
	target.focus();
	return target.getAttribute("data-item-id") ?? undefined;
}

function pickerListKeyDown(
	event: KeyboardEvent<HTMLDivElement>,
	node: TspNode,
	ctx: RenderContext,
	selected: string,
): void {
	const list = event.currentTarget;
	if (event.key === "ArrowDown" || event.key === "ArrowUp") {
		event.preventDefault();
		const id = movePickerItem(list, event.key === "ArrowDown" ? 1 : -1);
		if (id) ctx.emit({ ev: "select", id: node.id, item: id });
	} else if (event.key === "Home" || event.key === "End") {
		event.preventDefault();
		const all = list.querySelectorAll<HTMLElement>(PICKER_ITEM_SELECTOR);
		const target = event.key === "Home" ? all[0] : all[all.length - 1];
		if (target) {
			target.focus();
			const id = target.getAttribute("data-item-id");
			if (id) ctx.emit({ ev: "select", id: node.id, item: id });
		}
	} else if (event.key === "Enter" && !event.defaultPrevented && selected) {
		event.preventDefault();
		ctx.emit({ ev: "activate", id: node.id, item: selected });
	}
}

function shownCount(
	order: readonly (string | PickerGroup)[] | undefined,
	items: ReadonlyMap<string, PickerItem>,
): number {
	if (!order) return items.size;
	let count = 0;
	for (const entry of order) {
		if (typeof entry === "string" && items.has(entry)) count++;
	}
	return count;
}

// ═══════════════════════════════════════════════════════════════════════════
// Settings (prefs)
// ═══════════════════════════════════════════════════════════════════════════

interface PrefChoiceOption {
	value: string;
	label: string;
	detail?: string;
}
type PrefControl =
	| { k: "switch"; on?: boolean }
	| {
			k: "choice";
			value?: string;
			options?: readonly PrefChoiceOption[];
			style?: "auto" | "segmented" | "menu";
			mono?: boolean;
	  }
	| { k: "number"; value?: number; min?: number; max?: number; step?: number; unit?: string }
	| { k: "text"; value?: string; placeholder?: string; secret?: boolean; mono?: boolean }
	| { k: "keys"; keys?: readonly (readonly string[])[] }
	| { k: "multi"; values?: readonly string[]; options?: readonly PrefChoiceOption[]; ordered?: boolean }
	| { k: "action"; label?: string; act?: string };
interface PrefRow {
	id: string;
	label?: string;
	hint?: string;
	warning?: string;
	changed?: boolean;
	defaultLabel?: string;
	disabled?: string;
	control?: PrefControl;
}
interface PrefSection {
	id: string;
	title?: string;
	page?: string;
	rows?: readonly PrefRow[];
}
interface PrefEditing {
	row: string;
	draft?: string;
	cursor?: number;
	option?: string;
}

function PrefControlView({
	row,
	control,
	ctx,
	node,
	editing,
}: {
	row: PrefRow;
	control: PrefControl | undefined;
	ctx: RenderContext;
	node: TspNode;
	editing: PrefEditing | null;
}) {
	if (!control) return null;
	const disabled = Boolean(row.disabled);
	const change = (value: TspEventValue) => ctx.emit({ ev: "change", id: node.id, item: row.id, value });
	const draft = editing?.row === row.id ? editing.draft : undefined;
	switch (control.k) {
		case "switch":
			return (
				<button
					type="button"
					role="switch"
					className="tsp-switch"
					aria-checked={control.on === true}
					aria-label={row.label}
					disabled={disabled}
					onClick={() => change(control.on !== true)}
				>
					<span className="tsp-switch-thumb" />
				</button>
			);
		case "choice": {
			const options = control.options ?? [];
			const value = draft ?? control.value ?? "";
			if (control.style === "menu" || (control.style !== "segmented" && options.length > 5)) {
				return (
					<select
						className={clsx("tsp-select", control.mono && "tsp-mono")}
						value={value}
						aria-label={row.label}
						disabled={disabled}
						onChange={event => change(event.target.value)}
					>
						{options.map(option => (
							<option key={option.value} value={option.value} title={option.detail}>
								{option.label}
							</option>
						))}
					</select>
				);
			}
			return (
				<div className="tsp-segmented" role="group" aria-label={row.label}>
					{options.map(option => (
						<button
							key={option.value}
							type="button"
							className={clsx("tsp-segmented-item", control.mono && "tsp-mono")}
							aria-pressed={value === option.value}
							data-active={value === option.value || undefined}
							title={option.detail}
							disabled={disabled}
							onClick={() => change(option.value)}
						>
							{option.label}
						</button>
					))}
				</div>
			);
		}
		case "number":
			return (
				<span className="tsp-number-wrap">
					<input
						type="number"
						className="tsp-input tsp-number"
						value={draft ?? (control.value === undefined ? "" : String(control.value))}
						min={control.min}
						max={control.max}
						step={control.step}
						aria-label={row.label}
						disabled={disabled}
						onChange={event => {
							if (event.target.value === "") {
								change(null);
								return;
							}
							const parsed = event.target.valueAsNumber;
							if (Number.isFinite(parsed)) change(parsed);
						}}
					/>
					{control.unit ? <span className="tsp-number-unit">{control.unit}</span> : null}
				</span>
			);
		case "text":
			return (
				<input
					type={control.secret ? "password" : "text"}
					className={clsx("tsp-input", control.mono && "tsp-mono")}
					value={draft ?? control.value ?? ""}
					placeholder={control.placeholder}
					aria-label={row.label}
					disabled={disabled}
					onChange={event => change(event.target.value)}
				/>
			);
		case "keys":
			return (
				<span className="tsp-keys-list">
					{(control.keys ?? []).map((keys, index) => (
						<KbdKeys key={index} keys={keys} />
					))}
				</span>
			);
		case "multi": {
			const options = control.options ?? [];
			const values = Array.isArray(draft) ? draft : (control.values ?? []);
			const toggle = (value: string) => {
				const next = values.includes(value) ? values.filter(item => item !== value) : [...values, value];
				change(next);
			};
			const reorder = (value: string, delta: number) => {
				const index = values.indexOf(value);
				if (index < 0) return;
				const target = index + delta;
				if (target < 0 || target >= values.length) return;
				const next = [...values];
				[next[index], next[target]] = [next[target]!, next[index]!];
				change(next);
			};
			return (
				<div className="tsp-multi" role="group" aria-label={row.label}>
					{options.map(option => {
						const on = values.includes(option.value);
						return (
							<span key={option.value} className="tsp-multi-row" data-on={on || undefined}>
								<label className="tsp-check">
									<input
										type="checkbox"
										checked={on}
										disabled={disabled}
										onChange={() => toggle(option.value)}
									/>
									<span>{option.label}</span>
								</label>
								{control.ordered === true && on ? (
									<span className="tsp-multi-order">
										<span className="tsp-num">{values.indexOf(option.value) + 1}</span>
										<button
											type="button"
											className="tsp-icon-button"
											aria-label="↑"
											disabled={disabled || values.indexOf(option.value) === 0}
											onClick={() => reorder(option.value, -1)}
										>
											↑
										</button>
										<button
											type="button"
											className="tsp-icon-button"
											aria-label="↓"
											disabled={disabled || values.indexOf(option.value) === values.length - 1}
											onClick={() => reorder(option.value, 1)}
										>
											↓
										</button>
									</span>
								) : null}
							</span>
						);
					})}
				</div>
			);
		}
		case "action":
			return (
				<button
					type="button"
					className="tsp-button"
					disabled={disabled}
					onClick={() => ctx.emit({ ev: "action", id: node.id, act: control.act ?? "action", value: row.id })}
				>
					{control.label ?? control.act ?? ""}
				</button>
			);
	}
}

function PrefsView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { label: asString(props.title) || ctx.tt("tsp.role.prefs") });
	const drag = usePanelDrag(ctx.foreground?.id === node.id);
	const pages = asArray<{ id: string; label?: string; icon?: string; changed?: number; disabled?: string }>(
		props.pages,
	);
	const activePage = asString(props.page);
	const sections = asArray<PrefSection>(props.sections);
	const editing = (props.editing as PrefEditing | null | undefined) ?? null;
	const focus = asString(props.focus);
	const query = typeof props.query === "string" ? props.query : undefined;
	const pageLabel = pages.find(page => page.id === activePage)?.label;
	return (
		<div
			{...dom}
			className={clsx(dom.className, "tsp-prefs")}
			data-dragging={drag.dragging || undefined}
			style={drag.style ? { ...dom.style, ...drag.style } : dom.style}
			role="dialog"
			aria-label={asString(props.title) || ctx.tt("tsp.role.prefs")}
			onFocusCapture={event => {
				const from = event.relatedTarget as Node | null;
				if (!from || !event.currentTarget.contains(from)) ctx.emit({ ev: "focus", id: node.id });
			}}
		>
			<div className="tsp-prefs-head">
				<h2 className="tsp-prefs-title">{asString(props.title)}</h2>
				<DragGrip drag={drag} label={ctx.tt("tsp.movePanel")} hint={ctx.tt("tsp.movePanelHint")} />
				<DialogClose node={node} ctx={ctx} />
				<input
					className="tsp-input tsp-prefs-search"
					type="text"
					value={query ?? ""}
					placeholder={asString(props.placeholder) || undefined}
					aria-label={asString(props.title) || ctx.tt("tsp.role.prefs")}
					onChange={event => ctx.emit({ ev: "change", id: node.id, item: "query", value: event.target.value })}
				/>
			</div>
			<div className="tsp-prefs-body">
				<nav
					className="tsp-prefs-pages"
					role="tablist"
					aria-label={asString(props.title) || ctx.tt("tsp.role.prefs")}
				>
					{pages.map(page => (
						<button
							key={page.id}
							type="button"
							role="tab"
							className="tsp-prefs-page-link"
							aria-selected={page.id === activePage}
							data-active={page.id === activePage || undefined}
							disabled={typeof page.disabled === "string"}
							title={page.disabled}
							onClick={() => ctx.emit({ ev: "action", id: node.id, act: "page", value: page.id })}
						>
							{page.icon ? <IconGlyph name={page.icon} /> : null}
							<span>{page.label ?? page.id}</span>
							{page.changed !== undefined && page.changed > 0 ? (
								<span className="tsp-badge">{page.changed}</span>
							) : null}
						</button>
					))}
				</nav>
				<div className="tsp-prefs-page">
					{pageLabel ? <h3 className="tsp-prefs-page-title">{pageLabel}</h3> : null}
					{props.lead ? <p className="tsp-prefs-lead">{asString(props.lead)}</p> : null}
					{sections.map(section => (
						<section key={section.id} className="tsp-prefs-section">
							{section.title ? <h4 className="tsp-prefs-section-title">{section.title}</h4> : null}
							<div className="tsp-prefs-rows">
								{(section.rows ?? []).map(row => (
									<div
										key={row.id}
										className="tsp-prefs-row"
										data-focus={focus === row.id || undefined}
										data-disabled={row.disabled || undefined}
										aria-disabled={row.disabled ? true : undefined}
										title={row.disabled}
										tabIndex={row.disabled ? -1 : 0}
										onClick={() => {
											if (!row.disabled) ctx.emit({ ev: "select", id: node.id, item: row.id });
										}}
									>
										<div className="tsp-prefs-row-label">
											<span className="tsp-prefs-row-title">
												{row.label ?? row.id}
												{row.changed === true ? (
													<span
														className="tsp-changed"
														title={row.defaultLabel}
														aria-label={row.defaultLabel}
													/>
												) : null}
											</span>
											{row.hint ? <span className="tsp-prefs-hint">{row.hint}</span> : null}
											{row.warning ? <span className="tsp-prefs-warning">{row.warning}</span> : null}
										</div>
										<div className="tsp-prefs-row-control">
											<PrefControlView
												row={row}
												control={row.control}
												ctx={ctx}
												node={node}
												editing={editing}
											/>
										</div>
									</div>
								))}
							</div>
						</section>
					))}
				</div>
			</div>
		</div>
	);
}

// ═══════════════════════════════════════════════════════════════════════════
// Tool cards, checklists and agents
// ═══════════════════════════════════════════════════════════════════════════

interface ToolBadge {
	text: string;
	tone?: string;
	title?: string;
}
interface ToolAction {
	id: string;
	label?: string;
	icon?: string;
	disabled?: boolean | string;
}

function ToolView({ node, ctx, depth }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { noClick: true });
	const collapsible = props.collapsible === true;
	const { open, toggle } = useDisclosure(node);
	const status = asString(props.status, "done");
	const changes = lineChanges(props);
	const meta = asTextArray(props.meta).filter(item => !changes || !/^[+−]\d+(?: −\d+)?$/.test(plainText(item)));
	const badges = asArray<ToolBadge>(props.badges);
	const actions = asArray<ToolAction>(props.tools);
	const exit = props.exit;
	const note = asText(props.note);
	const age = asNumber(props.age);
	const took = asNumber(props.took);
	const intent = asString(props.intent);
	const preview = asRecord(props.preview);
	const previewLines = asNumber(preview.lines);
	const targetKind = asString(props.targetKind, "text");
	const href = safeHref(props.href);
	const ircMessage = asString(props.role) === "zeta.tool.write" && asText(props.title) === "IRC";
	return (
		<article
			{...dom}
			className={clsx(
				dom.className,
				"tsp-tool",
				props.frame === "inline" ? "tsp-tool-inline" : "tsp-tool-card",
				ircMessage && "tsp-irc-message",
			)}
			data-status={status}
			onClick={commonClickHandler(node, ctx)}
		>
			<header
				className="tsp-tool-head"
				title={intent || undefined}
				role={collapsible ? "button" : undefined}
				tabIndex={collapsible ? 0 : undefined}
				aria-expanded={collapsible ? open : undefined}
				onClick={
					collapsible
						? event => {
								event.stopPropagation();
								toggle(ctx);
							}
						: undefined
				}
				onKeyDown={
					collapsible
						? event => {
								if (event.target !== event.currentTarget || event.nativeEvent.isComposing || event.repeat) return;
								if (event.key === "Enter" || event.key === " ") {
									event.preventDefault();
									toggle(ctx);
								}
							}
						: undefined
				}
			>
				<span className="tsp-tool-state" aria-hidden="true" data-status={status} />
				<span className="tsp-tool-title">
					<RichText text={asText(props.title)} />
				</span>
				{props.target !== undefined ? (
					<span className={clsx("tsp-tool-target", "tsp-mono", `tsp-target-${targetKind}`)}>
						{href ? (
							<a {...linkAttrs(href)} className="tsp-link">
								<RichText text={asText(props.target)} />
							</a>
						) : (
							<RichText text={asText(props.target)} />
						)}
					</span>
				) : null}
				{changes ? <ChangeCounts {...changes} tt={ctx.tt} /> : null}
				{meta.length > 0 ? (
					<span className="tsp-tool-meta">
						{meta.map((item, index) => (
							<span key={index} className="tsp-tool-meta-item">
								<RichText text={item} />
							</span>
						))}
					</span>
				) : null}
				{badges.map((badge, index) => (
					<span key={index} className="tsp-badge" data-tone={toneOf(badge.tone)} title={badge.title}>
						{badge.text}
					</span>
				))}
				{exit !== null && exit !== undefined && Number(exit) !== 0 ? (
					<span className="tsp-tool-exit">{ctx.tt("tsp.exit", { code: Number(exit) })}</span>
				) : null}
				{note !== undefined ? (
					<span className="tsp-tool-note">
						<RichText text={note} />
					</span>
				) : null}
				{status === "running" && age !== undefined ? (
					<span className="tsp-tool-time">{formatDuration(age)}</span>
				) : null}
				{status !== "running" && took !== undefined ? (
					<span className="tsp-tool-time">{formatDuration(took)}</span>
				) : null}
				{actions.length > 0 ? (
					<span className="tsp-tool-actions">
						{actions.map(action => (
							<button
								key={action.id}
								type="button"
								className="tsp-icon-button"
								title={typeof action.disabled === "string" ? action.disabled : (action.label ?? action.id)}
								aria-label={action.label ?? action.id}
								disabled={action.disabled === true || typeof action.disabled === "string"}
								onClick={event => {
									event.stopPropagation();
									ctx.emit({ ev: "action", id: node.id, act: action.id });
								}}
							>
								{action.icon ? <IconGlyph name={action.icon} /> : (action.label ?? action.id)}
							</button>
						))}
					</span>
				) : null}
				{collapsible ? <span className="tsp-disclosure" aria-hidden="true" data-open={open} /> : null}
			</header>
			{open ? (
				<div
					className="tsp-tool-body"
					style={
						previewLines !== undefined
							? {
									WebkitLineClamp: previewLines,
									overflow: "hidden",
									display: "-webkit-box",
									WebkitBoxOrient: "vertical",
								}
							: undefined
					}
				>
					{renderChildren(node, ctx, depth)}
				</div>
			) : null}
		</article>
	);
}

interface ChecklistItem {
	id: string;
	text?: TspText;
	status?: string;
	note?: TspText;
}
interface ChecklistPhase {
	id: string;
	title?: TspText;
	items?: readonly ChecklistItem[];
	collapsed?: boolean;
}

const CHECK_GLYPHS: Readonly<Record<string, string>> = {
	pending: "○",
	active: "◐",
	done: "✓",
	dropped: "–",
	blocked: "!",
};

function ChecklistView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx);
	const phases = asArray<ChecklistPhase>(props.phases);
	const [closed, setClosed] = useState<ReadonlySet<string>>(() => {
		const initial = new Set<string>();
		for (const phase of phases) if (phase?.collapsed === true) initial.add(phase.id);
		return initial;
	});
	const mode = asString(props.mode, "full");
	return (
		<div {...dom} className={clsx(dom.className, "tsp-checklist")} data-mode={mode}>
			{props.note !== undefined ? (
				<div className="tsp-checklist-note">
					<RichText text={asText(props.note)} />
				</div>
			) : null}
			{phases.map(phase => {
				const isClosed = closed.has(phase.id);
				return (
					<section key={phase.id} className="tsp-checklist-phase">
						<button
							type="button"
							className="tsp-checklist-head"
							aria-expanded={!isClosed}
							onClick={() => {
								const next = new Set(closed);
								if (isClosed) next.delete(phase.id);
								else next.add(phase.id);
								setClosed(next);
								ctx.emit({ ev: "toggle", id: node.id, item: phase.id, open: isClosed });
							}}
						>
							<span className="tsp-disclosure" aria-hidden="true" data-open={!isClosed} />
							<span className="tsp-checklist-title">
								<RichText text={phase.title} />
							</span>
							<span className="tsp-checklist-count">{phase.items?.length ?? 0}</span>
						</button>
						{!isClosed ? (
							<ul className="tsp-checklist-items">
								{(phase.items ?? []).map(item => (
									<li key={item.id} className="tsp-checklist-item" data-status={item.status}>
										<span className="tsp-checklist-glyph" aria-hidden="true">
											{CHECK_GLYPHS[item.status ?? "pending"] ?? "○"}
										</span>
										<span className="tsp-checklist-text">
											<RichText text={item.text} />
										</span>
										{item.note !== undefined ? (
											<span className="tsp-checklist-item-note">
												<RichText text={item.note} />
											</span>
										) : null}
									</li>
								))}
							</ul>
						) : null}
					</section>
				);
			})}
		</div>
	);
}

interface AgentStats {
	tools?: number;
	requests?: number;
	tokens?: number;
	context?: number;
	contextLabel?: string;
	done?: number;
	cost?: number;
	age?: number;
	took?: number;
}
interface AgentTool {
	name?: string;
	intent?: TspText;
	age?: number;
}
interface AgentBadge {
	text: string;
	tone?: string;
}

function AgentView({ node, ctx, depth }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { noClick: true });
	const collapsible = props.collapsible === true;
	const { open, toggle } = useDisclosure(node);
	const status = asString(props.status, "idle");
	const stats = (props.stats ?? {}) as AgentStats;
	const tool = props.tool as AgentTool | null | undefined;
	const retry = props.retry as
		| { attempt?: number; max?: number; age?: number; delay?: number; error?: string }
		| null
		| undefined;
	const badges = asArray<AgentBadge>(props.badges);
	const nestDepth = asNumber(props.depth) ?? 0;
	const openAction = clickAction(props);
	const name = asString(props.name);
	const done = status === "running" && stats.done !== undefined
		? Math.round(Math.max(0, Math.min(1, stats.done)) * 100)
		: undefined;
	return (
		<article
			{...dom}
			className={clsx(dom.className, "tsp-agent")}
			data-status={status}
			style={{ ...dom.style, marginLeft: nestDepth > 0 ? `${Math.min(nestDepth, 8) * 10}px` : undefined }}
			onClick={commonClickHandler(node, ctx)}
		>
			<header className="tsp-agent-head">
				<span className="tsp-agent-state" data-status={status} aria-hidden="true" />
				{openAction ? (
					<button
						type="button"
						className="tsp-agent-name tsp-agent-open"
						onClick={event => {
							event.stopPropagation();
							ctx.emit({ ev: "action", id: node.id, act: openAction, mods: modifiers(event) });
						}}
					>
						{name}
					</button>
				) : <span className="tsp-agent-name">{name}</span>}
				{asString(props.agent) ? <span className="tsp-badge">{asString(props.agent)}</span> : null}
				{asString(props.model) ? (
					<span className="tsp-agent-model" title={asString(props.model)}>
						{asString(props.thinking) ? <span className="tsp-dot" data-tone={toneOf(props.thinking)} /> : null}
						{asString(props.model)}
					</span>
				) : null}
				{badges.map((badge, index) => (
					<span key={index} className="tsp-badge" data-tone={toneOf(badge.tone)}>
						{badge.text}
					</span>
				))}
				{props.task !== undefined ? (
					<span className="tsp-agent-task">
						<RichText text={asText(props.task)} />
					</span>
				) : null}
				{collapsible ? (
					<button
						type="button"
						className="tsp-icon-button"
						aria-expanded={open}
						aria-label={asString(props.name)}
						onClick={() => toggle(ctx)}
					>
						<span className="tsp-disclosure" aria-hidden="true" data-open={open} />
					</button>
				) : null}
			</header>
			{tool?.name ? (
				<div className="tsp-agent-tool">
					<span className="tsp-agent-tool-name">{tool.name}</span>
					{tool.intent !== undefined ? (
						<span className="tsp-agent-tool-intent">
							<RichText text={tool.intent} />
						</span>
					) : null}
					{tool.age !== undefined ? <span className="tsp-tool-time">{formatDuration(tool.age)}</span> : null}
				</div>
			) : null}
			{retry ? (
				<div className="tsp-agent-retry">
					{retry.attempt !== undefined && retry.max !== undefined ? (
						<span className="tsp-num">
							{retry.attempt}/{retry.max}
						</span>
					) : null}
					{retry.error ? <span className="tsp-agent-retry-error">{retry.error}</span> : null}
				</div>
			) : null}
			<div className="tsp-agent-stats">
				{stats.tools !== undefined ? <span>{ctx.tt("tsp.agent.tools", { count: stats.tools })}</span> : null}
				{stats.requests !== undefined ? (
					<span>{ctx.tt("tsp.agent.requests", { count: stats.requests })}</span>
				) : null}
				{stats.tokens !== undefined ? (
					<span>{ctx.tt("tsp.agent.tokens", { count: formatNumber(stats.tokens) })}</span>
				) : null}
				{stats.context !== undefined ? (
					<span>{ctx.tt("tsp.agent.context", { percent: Math.round((stats.context ?? 0) * 100) })}</span>
				) : null}
				{stats.contextLabel ? <span>{stats.contextLabel}</span> : null}
				{stats.cost !== undefined ? <span>${stats.cost.toFixed(2)}</span> : null}
				{stats.age !== undefined ? <span>{formatDuration(stats.age)}</span> : null}
				{stats.took !== undefined ? <span>{formatDuration(stats.took)}</span> : null}
				{done !== undefined ? (
					<>
						<span
							className="tsp-agent-done"
							role="progressbar"
							aria-label={ctx.tt("tsp.agent.progress", { name })}
							aria-valuenow={done}
						>
							<span style={{ width: `${done}%` }} />
						</span>
						<span className="tsp-num" aria-hidden="true">{done}%</span>
					</>
				) : null}
			</div>
			{open && node.children.length > 0 ? (
				<div className="tsp-agent-body">{renderChildren(node, ctx, depth)}</div>
			) : null}
		</article>
	);
}

// ═══════════════════════════════════════════════════════════════════════════
// Charts, meters and effort
// ═══════════════════════════════════════════════════════════════════════════

interface ChartPoint {
	value?: number | null;
	label?: string;
	title?: string;
	tone?: string;
	token?: string;
}
interface ChartMark {
	value: number;
	tone?: string;
	title?: string;
}
/** One `line`/`area` series carrying several; `values` share x positions by index. */
interface ChartSeriesDef {
	label?: string;
	token?: string;
	values: readonly (number | null | { value?: number; title?: string })[];
}
interface ScatterPoint {
	id?: string;
	x: number;
	y: number;
	size?: number;
	label?: string;
	group?: string;
	tag?: string;
	tone?: string;
	title?: string;
}

/**
 * Series colours cycle through Zeta's semantic theme tokens; the chart invents
 * no palette of its own, so a themed terminal recolours every series at once.
 */
const SERIES_TONES = ["accent", "info", "success", "warning", "error", "user"] as const;

function seriesTone(index: number): string {
	return SERIES_TONES[index % SERIES_TONES.length]!;
}

/** A guest colour token as a CSS variable reference; anything but a plain name is dropped. */
function tokenVar(value: unknown): string | undefined {
	const token = asString(value);
	return /^[A-Za-z][\w-]*$/.test(token) ? `var(--${token})` : undefined;
}

/** The declared colour of one series: its own `token` variable, else its place in {@link SERIES_TONES}. */
function seriesVars(index: number, token: unknown): CSSProperties {
	const custom = tokenVar(token);
	return {
		"--tsp-series-tone": `var(--${seriesTone(index)})`,
		...(custom ? { "--tsp-series-color": custom } : {}),
	} as CSSProperties;
}

/** A series entry as a point: a bare number, `null`, or `{ value, label, title, tone }`. */
function chartPointOf(entry: unknown): ChartPoint | undefined {
	if (typeof entry === "number") return { value: entry };
	if (entry === null) return { value: null };
	if (typeof entry !== "object" || Array.isArray(entry)) return undefined;
	const record = entry as Record<string, unknown>;
	return {
		value: typeof record.value === "number" || record.value === null ? (record.value as number | null) : undefined,
		label: asString(record.label) || undefined,
		title: asString(record.title) || undefined,
		tone: asString(record.tone) || undefined,
		token: asString(record.token) || undefined,
	};
}

/** The bar/spark/donut points of a chart, its `series` entries read in order. */
function chartPoints(props: Props): ChartPoint[] {
	const points: ChartPoint[] = [];
	for (const entry of asArray<unknown>(props.series)) {
		const point = chartPointOf(entry);
		if (point) points.push(point);
	}
	return points;
}

/**
 * The `line`/`area` series: entries carrying `values` are several lines; a
 * flat list is one line. Ragged series keep their own lengths, and entries
 * without a value stay gaps the line breaks at.
 */
function chartLineSeries(props: Props): ChartSeriesDef[] {
	const entries = asArray<unknown>(props.series);
	const multi = entries.filter(
		(entry): entry is Record<string, unknown> =>
			typeof entry === "object" &&
			entry !== null &&
			!Array.isArray(entry) &&
			Array.isArray((entry as Record<string, unknown>).values),
	);
	if (multi.length > 0) {
		return multi.map(entry => ({
			label: asString(entry.label) || undefined,
			token: asString(entry.token) || undefined,
			values: asArray<number | null | { value?: number; title?: string }>(entry.values),
		}));
	}
	const points = chartPoints(props);
	if (points.length === 0) return [];
	return [
		{
			values: points.map(point =>
				typeof point.value === "number" ? { value: point.value, title: point.title } : null,
			),
		},
	];
}

/** The drawable value of a line entry, or undefined for a gap. */
function lineValue(entry: number | null | { value?: number; title?: string } | undefined): number | undefined {
	if (typeof entry === "number") return Number.isFinite(entry) ? entry : undefined;
	if (entry === null || entry === undefined) return undefined;
	return typeof entry.value === "number" && Number.isFinite(entry.value) ? entry.value : undefined;
}

/** A value with its unit, as the SDK's host prints it (`$5`, `12%`, `186 tok/s`). */
export function chartValue(value: number, unit: string): string {
	const shown = Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, "");
	if (unit === "$" || unit === "€" || unit === "£" || unit === "¥") {
		return `${value < 0 ? "−" : ""}${unit}${Math.abs(value)}`;
	}
	if (!unit) return shown;
	return /^[%×°]/.test(unit) ? `${shown}${unit}` : `${shown} ${unit}`;
}

/** Which corner better scatter points lie toward (`up-left`: high y, low x). */
export function frontierBetter(frontier: string): { x: 1 | -1; y: 1 | -1 } {
	switch (frontier) {
		case "up-left":
			return { x: -1, y: 1 };
		case "down-left":
			return { x: -1, y: -1 };
		case "down-right":
			return { x: 1, y: -1 };
		default:
			return { x: 1, y: 1 };
	}
}

/**
 * Indices of the Pareto frontier under `better`: the points no other point
 * beats on both axes (a tie on one axis is not a loss). Points sharing both
 * values all stay on it.
 */
export function scatterFrontier(
	points: readonly { x: number; y: number }[],
	better: { x: 1 | -1; y: 1 | -1 },
): Set<number> {
	const front = new Set<number>();
	for (let index = 0; index < points.length; index++) {
		const point = points[index]!;
		let dominated = false;
		for (let other = 0; other < points.length; other++) {
			if (other === index) continue;
			const rival = points[other]!;
			const bx = (rival.x - point.x) * better.x;
			const by = (rival.y - point.y) * better.y;
			if (bx >= 0 && by >= 0 && (bx > 0 || by > 0)) {
				dominated = true;
				break;
			}
		}
		if (!dominated) front.add(index);
	}
	return front;
}

/** Scatter points that draw: finite, and (under `xLog`) a positive x; `index` is their wire index. */
function scatterPoints(props: Props): { point: ScatterPoint; index: number }[] {
	const log = props.xLog === true;
	const drawn: { point: ScatterPoint; index: number }[] = [];
	for (const [index, raw] of asArray<ScatterPoint>(props.points).entries()) {
		if (!raw || !Number.isFinite(raw.x) || !Number.isFinite(raw.y)) continue;
		if (log && raw.x <= 0) continue;
		drawn.push({ point: raw, index });
	}
	return drawn;
}

function ChartSummary({ summary }: { summary: TspText | undefined }) {
	return summary !== undefined ? (
		<div className="tsp-chart-summary">
			<RichText text={summary} />
		</div>
	) : null;
}

function ChartView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { label: asString(props.summary) || undefined });
	const kind =
		props.kind === "heatmap" ||
		props.kind === "bars" ||
		props.kind === "spark" ||
		props.kind === "line" ||
		props.kind === "area" ||
		props.kind === "donut" ||
		props.kind === "scatter"
			? props.kind
			: "spark";
	const size = props.size === "sm" || props.size === "lg" ? props.size : "md";
	const summary = asText(props.summary);
	const token = tokenVar(props.token);
	const rootStyle = { ...dom.style, ...(token ? ({ "--tsp-chart-token": token } as CSSProperties) : {}) };
	const unit = asString(props.unit);
	const label = asString(props.summary) || undefined;
	const classes = clsx(dom.className, "tsp-chart", `tsp-chart-${size}`);

	if (kind === "heatmap") {
		const cells = asArray<readonly (number | null)[]>(props.cells);
		const rows = asArray<string>(props.rows);
		const cols = asArray<{ at: number; label: string }>(props.cols);
		const tips = asArray<readonly (string | null)[]>(props.tips);
		const columnCount = cells.reduce((max, row) => Math.max(max, row.length), 0);
		return (
			<div {...dom} style={rootStyle} className={classes} data-kind="heatmap">
				{cols.length > 0 ? (
					<div
						className="tsp-heatmap-cols"
						style={{ gridTemplateColumns: `repeat(${Math.max(1, columnCount)}, 1fr)` }}
					>
						{cols.map(col => (
							<span key={col.at} style={{ gridColumn: col.at + 1 }}>
								{col.label}
							</span>
						))}
					</div>
				) : null}
				<div className="tsp-heatmap">
					{cells.map((row, rowIndex) => (
						<div key={rowIndex} className="tsp-heatmap-row">
							<span className="tsp-heatmap-label">{rows[rowIndex] ?? ""}</span>
							<div
								className="tsp-heatmap-cells"
								style={{ gridTemplateColumns: `repeat(${Math.max(1, columnCount)}, 1fr)` }}
							>
								{row.map((cell, cellIndex) => (
									<span
										key={cellIndex}
										className="tsp-heatmap-cell"
										data-empty={cell === null || undefined}
										title={tips[rowIndex]?.[cellIndex] ?? undefined}
										style={
											cell === null
												? undefined
												: ({ "--tsp-cell": Math.max(0, Math.min(1, cell)) } as CSSProperties)
										}
									/>
								))}
							</div>
						</div>
					))}
				</div>
				<ChartSummary summary={summary} />
			</div>
		);
	}

	if (kind === "line" || kind === "area") {
		const series = chartLineSeries(props);
		const marks = asArray<ChartMark>(props.marks).filter(mark => mark && Number.isFinite(mark.value));
		const values: number[] = [];
		for (const line of series) {
			for (const entry of line.values) {
				const value = lineValue(entry);
				if (value !== undefined) values.push(value);
			}
		}
		for (const mark of marks) values.push(mark.value);
		const min = asNumber(props.min) ?? 0;
		const max = asNumber(props.max) ?? Math.max(1, ...values);
		const domain = Math.max(1e-9, max - min);
		const ratio = (value: number) => Math.max(0, Math.min(1, (value - min) / domain));
		const longest = series.reduce((count, line) => Math.max(count, line.values.length), 0);
		const width = 100;
		const height = 32;
		const atX = (index: number) => (longest <= 1 ? 0 : (index / (longest - 1)) * width);
		const shapes = series.map(line => {
			let stroke = "";
			let fill = "";
			let run: { x: number; y: number }[] = [];
			const closeRun = () => {
				if (run.length === 0) return;
				const first = run[0]!;
				const last = run.at(-1)!;
				stroke += `M${run.map(point => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(" L")} `;
				fill += `M${first.x.toFixed(2)},${height} L${run
					.map(point => `${point.x.toFixed(2)},${point.y.toFixed(2)}`)
					.join(" L")} L${last.x.toFixed(2)},${height} Z `;
				run = [];
			};
			line.values.forEach((entry, index) => {
				const value = lineValue(entry);
				if (value === undefined) {
					closeRun();
					return;
				}
				run.push({ x: atX(index), y: height - ratio(value) * height });
			});
			closeRun();
			return { stroke: stroke.trim(), fill: fill.trim() };
		});
		const drawn = shapes.some(shape => shape.stroke.length > 0);
		const lastSeries = series.at(-1);
		const lastValue = lastSeries
			? [...lastSeries.values].reverse().map(lineValue).find(value => value !== undefined)
			: undefined;
		const lastNote = props.last;
		return (
			<div {...dom} style={rootStyle} className={classes} data-kind={kind} data-empty={drawn ? undefined : "true"}>
				<div className="tsp-chart-plot">
					<svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={label}>
						{marks.map((mark, index) => {
							const y = height - ratio(mark.value) * height;
							return (
								<line
									key={index}
									x1={0}
									x2={width}
									y1={y}
									y2={y}
									className="tsp-chart-mark"
									data-tone={toneOf(mark.tone)}
								>
									<title>{mark.title ?? chartValue(mark.value, unit)}</title>
								</line>
							);
						})}
						{series.map((line, index) => (
							<g key={index} style={seriesVars(index, line.token)} data-series-index={index}>
								{kind === "area" && shapes[index]?.fill ? (
									<path d={shapes[index]!.fill} className="tsp-chart-area" />
								) : null}
								{shapes[index]?.stroke ? <path d={shapes[index]!.stroke} className="tsp-chart-line" /> : null}
							</g>
						))}
					</svg>
				</div>
				{series.some(line => line.label) ? (
					<div className="tsp-chart-series-legend">
						{series.map((line, index) =>
							line.label ? (
								<span
									key={index}
									className="tsp-chart-series-chip"
									style={seriesVars(index, line.token)}
								>
									{line.label}
								</span>
							) : null,
						)}
					</div>
				) : null}
				{!drawn ? (
					<div className="tsp-chart-empty">{ctx.tt("tsp.empty")}</div>
				) : lastValue !== undefined && lastNote !== false ? (
					<div className="tsp-chart-last">
						{typeof lastNote === "object" || typeof lastNote === "string" ? (
							<RichText text={lastNote as TspText} />
						) : null}
						<span>{chartValue(lastValue, unit)}</span>
					</div>
				) : null}
				<ChartSummary summary={summary} />
			</div>
		);
	}

	if (kind === "donut") {
		const segments = chartPoints(props)
			.map((point, index) => ({ point, index }))
			.filter(
				segment =>
					typeof segment.point.value === "number" &&
					Number.isFinite(segment.point.value) &&
					segment.point.value > 0,
			);
		const total = segments.reduce((sum, segment) => sum + (segment.point.value ?? 0), 0);
		const radius = 15.9155;
		const circumference = 2 * Math.PI * radius;
		const totalText = asText(props.total);
		let consumed = 0;
		return (
			<div
				{...dom}
				style={rootStyle}
				className={classes}
				data-kind="donut"
				data-empty={segments.length > 0 ? undefined : "true"}
			>
				<div className="tsp-chart-plot tsp-chart-donut-plot">
					<svg viewBox="0 0 42 42" role="img" aria-label={label}>
						<circle className="tsp-chart-donut-track" cx={21} cy={21} r={radius} />
						{segments.map(segment => {
							const value = segment.point.value ?? 0;
							const length = total > 0 ? (value / total) * circumference : 0;
							const dash = `${length} ${circumference - length}`;
							const start = -consumed;
							consumed += length;
							return (
								<circle
									key={segment.index}
									cx={21}
									cy={21}
									r={radius}
									className="tsp-chart-donut-segment"
									style={seriesVars(segment.index, segment.point.token)}
									strokeDasharray={dash}
									strokeDashoffset={start}
								>
									<title>
										{segment.point.title ??
											`${segment.point.label ?? `#${segment.index + 1}`} ${chartValue(value, unit)}`}
									</title>
								</circle>
							);
						})}
					</svg>
					<span className="tsp-chart-donut-total">
						{totalText !== undefined ? <RichText text={totalText} /> : chartValue(total, unit)}
					</span>
				</div>
				{segments.length > 0 ? (
					<ul className="tsp-chart-legend">
						{segments.map(segment => (
							<li key={segment.index} className="tsp-chart-legend-row">
								<span className="tsp-chart-legend-dot" style={seriesVars(segment.index, segment.point.token)} />
								<span className="tsp-chart-legend-label">{segment.point.label ?? ""}</span>
								<span className="tsp-chart-legend-value">{chartValue(segment.point.value ?? 0, unit)}</span>
							</li>
						))}
					</ul>
				) : (
					<div className="tsp-chart-empty">{ctx.tt("tsp.empty")}</div>
				)}
				{props.caption !== undefined ? (
					<div className="tsp-chart-caption">
						<RichText text={asText(props.caption)} />
					</div>
				) : null}
				<ChartSummary summary={summary} />
			</div>
		);
	}

	if (kind === "scatter") {
		const drawn = scatterPoints(props);
		const xLog = props.xLog === true;
		const xUnit = asString(props.xUnit);
		const yUnit = asString(props.yUnit);
		const projected = drawn.map(entry => ({
			...entry,
			px: xLog ? Math.log10(entry.point.x) : entry.point.x,
		}));
		const xs = projected.map(entry => entry.px);
		const ys = projected.map(entry => entry.point.y);
		const xMin = Math.min(...xs);
		const xMax = Math.max(...xs);
		const yMin = Math.min(...ys);
		const yMax = Math.max(...ys);
		const xSpan = Math.max(1e-9, xMax - xMin);
		const ySpan = Math.max(1e-9, yMax - yMin);
		// A single value on an axis draws mid-box instead of dividing by zero.
		const xAt = (value: number) => (xs.length === 0 || xSpan <= 1e-9 ? 50 : 6 + ((value - xMin) / xSpan) * 88);
		const yAt = (value: number) => (ys.length === 0 || ySpan <= 1e-9 ? 50 : 94 - ((value - yMin) / ySpan) * 88);
		const sizes = drawn.map(entry =>
			typeof entry.point.size === "number" && Number.isFinite(entry.point.size) ? Math.max(0, entry.point.size) : 0,
		);
		const maxSize = Math.max(0, ...sizes);
		const better = props.frontier ? frontierBetter(asString(props.frontier)) : undefined;
		const frontier = better ? scatterFrontier(drawn.map(entry => entry.point), better) : undefined;
		const selected = asString(props.selected);
		const groups = [...new Set(drawn.map(entry => entry.point.group).filter((group): group is string => Boolean(group)))];
		const groupTone = (group: string | undefined) => (group === undefined ? 0 : Math.max(0, groups.indexOf(group)));
		const axes = [asString(props.xLabel), asString(props.yLabel)].filter(Boolean);
		return (
			<div
				{...dom}
				style={rootStyle}
				className={classes}
				data-kind="scatter"
				data-empty={drawn.length > 0 ? undefined : "true"}
			>
				<div className="tsp-chart-plot tsp-chart-scatter-plot">
					{drawn.length > 0 ? (
						<svg viewBox="0 0 100 100" role="img" aria-label={label}>
							{projected.map((entry, position) => {
								const point = entry.point;
								const radius = maxSize > 0 ? 1.6 + (sizes[position]! / maxSize) * 3.4 : 2;
								const dimmed = frontier !== undefined && !frontier.has(entry.index);
								return (
									<circle
										key={entry.index}
										cx={xAt(entry.px)}
										cy={yAt(point.y)}
										r={radius}
										className="tsp-chart-dot"
										style={seriesVars(groupTone(point.group), undefined)}
										data-dimmed={dimmed || undefined}
										data-selected={selected !== undefined && point.id === selected ? "true" : undefined}
										data-frontier={frontier?.has(entry.index) ? "true" : undefined}
									>
										<title>
											{point.title ??
												[
													point.label,
													chartValue(point.x, xUnit),
													chartValue(point.y, yUnit),
												]
													.filter(Boolean)
													.join(" ")}
										</title>
									</circle>
								);
							})}
						</svg>
					) : null}
					{drawn
						.filter(({ point }) => point.tag || point.label)
						.map(({ point, index }, position) => {
							return (
								<span
									key={`dot-${index}`}
									className="tsp-chart-dot-label"
									data-tone={toneOf(point.tone)}
									style={{
										left: `${xAt(projected[position]!.px)}%`,
										top: `${yAt(point.y)}%`,
									}}
								>
									{point.tag ? <span className="tsp-chart-dot-tag">{point.tag}</span> : null}
									{point.label ?? ""}
								</span>
							);
						})}
					{drawn.length === 0 ? <div className="tsp-chart-empty">{ctx.tt("tsp.empty")}</div> : null}
				</div>
				{axes.length > 0 ? <div className="tsp-chart-axes">{axes.join(" · ")}</div> : null}
				{groups.length > 1 ? (
					<ul className="tsp-chart-legend">
						{groups.map(group => (
							<li key={group} className="tsp-chart-legend-row">
								<span className="tsp-chart-legend-dot" style={seriesVars(groupTone(group), undefined)} />
								<span className="tsp-chart-legend-label">{group}</span>
							</li>
						))}
					</ul>
				) : null}
				<ChartSummary summary={summary} />
			</div>
		);
	}

	const series = chartPoints(props).filter(
		(item): item is ChartPoint & { value: number } => typeof item.value === "number" && Number.isFinite(item.value),
	);
	const marks = asArray<ChartMark>(props.marks).filter(mark => mark && Number.isFinite(mark.value));
	const values = [...series.map(item => item.value), ...marks.map(mark => mark.value)];
	const min = asNumber(props.min) ?? 0;
	const max = asNumber(props.max) ?? Math.max(1, ...values);
	const span = Math.max(1e-9, max - min);
	const ratio = (value: number) => Math.max(0, Math.min(1, (value - min) / span));

	if (kind === "spark") {
		const width = 100;
		const height = 30;
		const points = series.map((item, index) => {
			const x = series.length === 1 ? 0 : (index / (series.length - 1)) * width;
			const y = height - ratio(item.value) * height;
			return `${x.toFixed(2)},${y.toFixed(2)}`;
		});
		return (
			<div {...dom} style={rootStyle} className={classes} data-kind="spark" data-empty={series.length > 0 ? undefined : "true"}>
				<div className="tsp-chart-plot">
					<svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={label}>
						{marks.map((mark, index) => {
							const y = height - ratio(mark.value) * height;
							return (
								<line
									key={index}
									x1={0}
									x2={width}
									y1={y}
									y2={y}
									className="tsp-chart-mark"
									data-tone={toneOf(mark.tone)}
								>
									<title>{mark.title ?? chartValue(mark.value, unit)}</title>
								</line>
							);
						})}
						{points.length > 1 ? (
							<polyline points={points.join(" ")} className="tsp-chart-line" />
						) : points.length === 1 ? (
							<circle cx={0} cy={height - ratio(series[0]!.value) * height} r={2} className="tsp-chart-point" />
						) : null}
					</svg>
				</div>
				<ChartSummary summary={summary} />
			</div>
		);
	}

	return (
		<div {...dom} style={rootStyle} className={classes} data-kind="bars" data-empty={series.length > 0 ? undefined : "true"}>
			<div className="tsp-chart-plot tsp-chart-bars-plot">
				{marks.map((mark, index) => (
					<div
						key={index}
						className="tsp-chart-mark tsp-chart-mark-horizontal"
						data-tone={toneOf(mark.tone)}
						style={{ bottom: `${ratio(mark.value) * 100}%` }}
						title={mark.title ?? chartValue(mark.value, unit)}
					/>
				))}
				<div className="tsp-chart-bars">
					{series.map((item, index) => (
						<span
							key={index}
							className="tsp-chart-bar"
							data-tone={toneOf(item.tone)}
							style={{ height: `${Math.max(0.5, ratio(item.value) * 100)}%` }}
							title={item.title ?? item.label ?? chartValue(item.value, unit)}
						>
							<span className="tsp-chart-bar-label">{item.label ?? ""}</span>
						</span>
					))}
				</div>
			</div>
			<ChartSummary summary={summary} />
		</div>
	);
}

interface MeterMark {
	at: number;
	tone?: string;
	title?: string;
	icon?: string;
}
interface MeterPart {
	value: number;
	token?: string;
	label?: string;
	hatch?: boolean;
}

function MeterView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { label: plainText(props.label) || ctx.tt("tsp.role.meter") });
	const raw = props.value;
	const value = typeof raw === "number" && Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : null;
	const style = props.style === "ring" || props.style === "blocks" ? props.style : "bar";
	const parts = asArray<MeterPart>(props.parts).filter(part => part && Number.isFinite(part.value));
	const marks = asArray<MeterMark>(props.marks).filter(mark => mark && Number.isFinite(mark.at));
	const thresholds = asRecord(props.thresholds);
	const warn = asNumber(thresholds.warn);
	const bad = asNumber(thresholds.bad);
	const tone =
		value === null
			? undefined
			: bad !== undefined && value >= bad
				? "error"
				: warn !== undefined && value >= warn
					? "warning"
					: undefined;
	const label = asText(props.label);
	const total = asText(props.total);
	const size = props.size === "sm" || props.size === "lg" ? props.size : "md";
	const steps = Math.max(1, asNumber(props.steps) ?? 10);
	const percent = value === null ? undefined : Math.round(value * 100);

	let graphic: ReactNode;
	if (style === "blocks") {
		const filled = value === null ? 0 : Math.round(value * steps);
		graphic = (
			<div className="tsp-meter-blocks" style={{ gridTemplateColumns: `repeat(${steps}, 1fr)` }} aria-hidden="true">
				{Array.from({ length: steps }, (_, index) => (
					<span key={index} className="tsp-meter-block" data-on={index < filled || undefined} data-tone={tone} />
				))}
			</div>
		);
	} else if (style === "ring") {
		const radius = 8;
		const circumference = 2 * Math.PI * radius;
		const dash = (value ?? 0) * circumference;
		graphic = (
			<svg className="tsp-meter-ring" viewBox="0 0 20 20" aria-hidden="true">
				<circle className="tsp-meter-ring-track" cx="10" cy="10" r={radius} />
				<circle
					className="tsp-meter-ring-fill"
					data-tone={tone}
					cx="10"
					cy="10"
					r={radius}
					strokeDasharray={`${dash} ${circumference}`}
					transform="rotate(-90 10 10)"
				/>
			</svg>
		);
	} else {
		graphic = (
			<div className="tsp-meter-track" aria-hidden="true">
				{parts.length > 0 ? (
					parts.map((part, index) => (
						<span
							key={index}
							className="tsp-meter-part"
							data-hatch={part.hatch || undefined}
							title={part.label}
							style={{ width: `${Math.max(0, Math.min(1, part.value)) * 100}%` }}
						/>
					))
				) : (
					<span className="tsp-meter-fill" data-tone={tone} style={{ width: `${(value ?? 0) * 100}%` }} />
				)}
				{marks.map((mark, index) => (
					<span
						key={index}
						className="tsp-meter-mark"
						data-tone={toneOf(mark.tone)}
						style={{ left: `${Math.max(0, Math.min(1, mark.at)) * 100}%` }}
						title={mark.title}
					>
						{mark.icon ? <IconGlyph name={mark.icon} /> : null}
					</span>
				))}
			</div>
		);
	}

	return (
		<div
			{...dom}
			className={clsx(dom.className, "tsp-meter", `tsp-meter-${style}`, `tsp-meter-${size}`)}
			role="meter"
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={percent}
			aria-valuetext={plainText(label) || undefined}
		>
			{graphic}
			{label !== undefined || total !== undefined ? (
				<span className="tsp-meter-label">
					<RichText text={label} />
					{total !== undefined ? (
						<span className="tsp-meter-total">
							<RichText text={total} />
						</span>
					) : null}
				</span>
			) : null}
		</div>
	);
}

const EFFORT_LEVELS: Readonly<Record<string, number>> = {
	off: 0,
	minimal: 1,
	low: 2,
	medium: 3,
	high: 4,
	xhigh: 5,
	max: 6,
};

function EffortView({ node, ctx }: NodeProps) {
	const dom = domAttrs(node, ctx);
	const level = asString(node.props.level);
	const index = EFFORT_LEVELS[level];
	const known = index !== undefined;
	const max = level === "max";
	return (
		<span
			{...dom}
			className={clsx("tsp-effort", max && "tsp-effort-max")}
			role={dom.onClick ? "button" : "img"}
			aria-label={dom["aria-label"] ?? dom.title ?? level}
			title={dom.title ?? level}
			data-level={known ? level : "auto"}
		>
			{Array.from({ length: 6 }, (_, rung) => (
				<span
					key={rung}
					className="tsp-effort-rung"
					data-on={known && rung < index! ? true : undefined}
					style={{ transform: `rotate(${rung * 30}deg) translateY(-3px)` }}
				/>
			))}
		</span>
	);
}

// ═══════════════════════════════════════════════════════════════════════════
// Key/value, media fallbacks and clocks
// ═══════════════════════════════════════════════════════════════════════════

interface KvItem {
	k?: TspText;
	v?: TspText;
}

function KvView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx);
	const items = asArray<KvItem>(props.items);
	const layout = props.layout === "inline" ? "inline" : "grid";
	return (
		<div {...dom} className={clsx(dom.className, "tsp-kv")} data-layout={layout} role="list">
			{items.map((item, index) => (
				<div key={index} className="tsp-kv-item" role="listitem">
					<span className="tsp-kv-key">
						<RichText text={item?.k} />
					</span>
					<span className="tsp-kv-value">
						<RichText text={item?.v} />
					</span>
				</div>
			))}
		</div>
	);
}

function mediaCaption(props: Props): string {
	const alt = asString(props.alt);
	if (alt) return alt;
	const path = asString(props.path);
	if (path) return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
	const url = asString(props.url);
	if (url) return url;
	return asString(props.title) || "media";
}

function mediaNote(props: Props): string {
	const notes: string[] = [];
	if (asString(props.builtin)) notes.push(asString(props.builtin));
	if (asString(props.rev)) notes.push(`@${asString(props.rev)}`);
	const blob = asString(props.blob);
	if (blob) notes.push(`blob ${blob.slice(0, 12)}`);
	const w = asNumber(props.w);
	const h = asNumber(props.h);
	if (w !== undefined || h !== undefined) notes.push(`${w ?? "?"}×${h ?? "?"}`);
	return notes.join(" · ");
}

const IMAGE_PATH = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|svg)$/i;

/**
 * A `file:` URL for an absolute local path (POSIX, drive or UNC), else
 * undefined. Relative paths stay unresolved: the renderer has no pane cwd.
 */
export function absoluteFileUrl(path: string): string | undefined {
	if (!path) return undefined;
	if (/^file:/i.test(path)) return safeHref(path);
	const normalized = path.replace(/\\/g, "/");
	if (!/^(?:[A-Za-z]:\/|\/\/|\/)/.test(normalized)) return undefined;
	const url = normalized.startsWith("//")
		? `file:${normalized}`
		: normalized.startsWith("/")
			? `file://${normalized}`
			: `file:///${normalized}`;
	try {
		return encodeURI(url).replace(/[?#]/g, char => (char === "?" ? "%3F" : "%23"));
	} catch {
		return undefined;
	}
}

/** A human file size for an attachment's meta line (bytes, binary units). */
export function formatFileSize(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes < 0) return "";
	if (bytes < 1024) return `${Math.round(bytes)} B`;
	const units = ["KB", "MB", "GB", "TB"] as const;
	let value = bytes / 1024;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit++;
	}
	return `${value < 10 ? value.toFixed(1).replace(/\.0$/, "") : Math.round(value)} ${units[unit]}`;
}

/** The name a lightbox shows for an image: its alt, else the basename of its `href`. */
function imageDisplayName(props: Props, fallback: string): string {
	const alt = asString(props.alt);
	if (alt) return alt;
	const href = asString(props.href);
	if (href) {
		let path = href;
		if (href.startsWith("file:")) {
			try {
				path = decodeURIComponent(new URL(href).pathname);
			} catch {
				path = href;
			}
		}
		const name = path.split(/[\\/]/).filter(Boolean).at(-1);
		if (name) return name;
	}
	return asString(props.title) || fallback;
}

function ImageFallbackView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { label: mediaCaption(props) });
	return (
		<figure {...dom} className={clsx(dom.className, "tsp-media-fallback", "tsp-image-fallback")} data-kind="image">
			<span className="tsp-media-glyph" aria-hidden="true">
				▧
			</span>
			<figcaption className="tsp-media-caption">
				<span className="tsp-media-title">{mediaCaption(props)}</span>
				{mediaNote(props) ? <span className="tsp-media-note">{mediaNote(props)}</span> : null}
			</figcaption>
		</figure>
	);
}

/**
 * `image`: a builtin zeta mark or an uploaded blob drawn as a real picture.
 * The fallback card appears only when no bytes are available (or the browser
 * refuses to decode them). A read-gallery thumbnail (and an explicit `zoom`
 * click) opens the surface's image viewer instead of annotating.
 */
function ImageView({ node, ctx }: NodeProps) {
	const props = node.props;
	const builtin = props.builtin === "zeta";
	const blobId = asString(props.blob);
	const blob = blobId ? ctx.blobs.get(blobId) : undefined;
	const blobSrc = useImageSource(builtin ? undefined : blob);
	const [failed, setFailed] = useState(false);
	useEffect(() => setFailed(false), [blobSrc, builtin]);
	const src = builtin ? zetaLogoUrl : blobSrc;
	const thumbnail = asString(props.role) === "omp.reads.image";
	const zoom = thumbnail || clickAction(props) === "zoom";
	const annotator = useMemo(() => imageAnnotatorTarget(node, ctx.blobs, ctx.features), [node, ctx.blobs, ctx.features]);
	const openViewer = (event: MouseEvent<HTMLElement>): void => {
		event.preventDefault();
		event.stopPropagation();
		ctx.openLightbox(node.id);
	};
	const openAnnotator = (event: MouseEvent<HTMLElement>): void => {
		if (!annotator) return;
		event.preventDefault();
		event.stopPropagation();
		ctx.openAnnotator(annotator);
	};
	if ((!builtin && !blob) || failed) return <ImageFallbackView node={node} ctx={ctx} depth={0} />;
	const zoomable = zoom && Boolean(builtin || blob);
	const dom = domAttrs(node, ctx, { label: mediaCaption(props), noClick: Boolean(annotator) || zoomable });
	if (annotator) {
		dom.role = "button";
		dom.tabIndex = 0;
		dom.title = dom.title || ctx.tt("tsp.annotate.open");
	} else if (zoomable) {
		dom.role = "button";
		dom.tabIndex = 0;
		dom.title = dom.title || ctx.tt("tsp.image.open");
	}
	const style: CSSProperties = { ...dom.style };
	if (thumbnail) {
		if (style.maxWidth === undefined) style.maxWidth = "18ch";
		if (style.maxHeight === undefined) style.maxHeight = "calc(12 * var(--tsp-line-height, 1.5em))";
	}
	return (
		<figure
			{...dom}
			style={style}
			className={clsx(
				dom.className,
				"tsp-media-real",
				"tsp-image",
				annotator && "tsp-image-annotatable",
				thumbnail && "tsp-image-thumb",
			)}
			data-kind="image"
			data-builtin={builtin ? "zeta" : undefined}
			data-annotatable={annotator ? "true" : undefined}
			data-read-thumb={thumbnail ? "true" : undefined}
			onClick={annotator ? openAnnotator : zoomable ? openViewer : dom.onClick}
			onDoubleClick={annotator || zoomable ? undefined : dom.onDoubleClick}
			onKeyDown={
				annotator
					? (event: KeyboardEvent<HTMLElement>) => {
							if (event.key !== "Enter" && event.key !== " ") return;
							event.preventDefault();
							ctx.openAnnotator(annotator);
						}
					: zoomable
						? (event: KeyboardEvent<HTMLElement>) => {
								if (event.key !== "Enter" && event.key !== " ") return;
								event.preventDefault();
								ctx.openLightbox(node.id);
							}
						: undefined
			}
		>
			<img
				className="tsp-media-image"
				src={src}
				decoding={builtin ? undefined : "async"}
				alt={asString(props.alt) || (builtin ? "Zeta" : ctx.tt("tsp.image.label"))}
				width={asNumber(props.w)}
				height={asNumber(props.h)}
				data-builtin={builtin ? "zeta" : undefined}
				style={style.maxHeight === undefined ? undefined : { maxHeight: style.maxHeight }}
				onError={() => setFailed(true)}
			/>
			{annotator ? (
				<button
					type="button"
					className="tsp-image-annotate-button"
					title={ctx.tt("tsp.annotate.open")}
					aria-label={ctx.tt("tsp.annotate.open")}
					onClick={event => {
						event.stopPropagation();
						ctx.openAnnotator(annotator);
					}}
				>
					<span aria-hidden="true">✎</span>
				</button>
			) : null}
		</figure>
	);
}

function MediaFallbackView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { label: mediaCaption(props) });
	const path = asString(props.path);
	return (
		<figure {...dom} className={clsx(dom.className, "tsp-media-fallback")} data-kind="media">
			<span className="tsp-media-glyph" aria-hidden="true">
				▤
			</span>
			<figcaption className="tsp-media-caption">
				<span className="tsp-media-title">{mediaCaption(props)}</span>
				{path ? <span className="tsp-media-path">{path}</span> : null}
				{mediaNote(props) ? <span className="tsp-media-note">{mediaNote(props)}</span> : null}
			</figcaption>
		</figure>
	);
}

/**
 * `media`: a file path, or an optional blob extension, drawn as a real image
 * when it decodes to one. A git revision or a non-image/relative path has no
 * bytes the renderer can read, so it keeps the card.
 */
function MediaView({ node, ctx }: NodeProps) {
	const props = node.props;
	const path = asString(props.path);
	const rev = asString(props.rev);
	const blobId = asString(props.blob);
	const blob = blobId ? ctx.blobs.get(blobId) : undefined;
	const blobSrc = useImageSource(blob);
	const fileSrc = !blob && path && !rev && IMAGE_PATH.test(path) ? absoluteFileUrl(path) : undefined;
	const [failed, setFailed] = useState(false);
	useEffect(() => setFailed(false), [blob, fileSrc]);
	const src = blobSrc ?? fileSrc;
	if ((!blob && !fileSrc) || failed) return <MediaFallbackView node={node} ctx={ctx} depth={0} />;
	const dom = domAttrs(node, ctx, { label: mediaCaption(props) });
	return (
		<figure {...dom} className={clsx(dom.className, "tsp-media-real", "tsp-media")} data-kind="media">
			<img
				className="tsp-media-image"
				src={src}
				decoding="async"
				alt={mediaCaption(props)}
				width={asNumber(props.w)}
				height={asNumber(props.h)}
				style={dom.style.maxHeight === undefined ? undefined : { maxHeight: dom.style.maxHeight }}
				onError={() => setFailed(true)}
			/>
			{path ? (
				<figcaption className="tsp-media-caption">
					<span className="tsp-media-path">{path}</span>
				</figcaption>
			) : null}
		</figure>
	);
}

function WebFallbackView({ node, ctx }: NodeProps) {
	const props = node.props;
	const url = asString(props.url);
	const href = safeHref(url);
	const dom = domAttrs(node, ctx, { label: asString(props.title) || url || "web" });
	return (
		<div {...dom} className={clsx(dom.className, "tsp-media-fallback", "tsp-web-fallback")} data-kind="web">
			<span className="tsp-media-glyph" aria-hidden="true">
				◱
			</span>
			<span className="tsp-media-caption">
				<span className="tsp-media-title">{asString(props.title) || url || "web"}</span>
				{url && href ? (
					<TextLink href={href}>{url}</TextLink>
				) : url ? (
					<span className="tsp-media-path">{url}</span>
				) : null}
			</span>
		</div>
	);
}

/** `web`: a live page in a sandboxed frame when the URL is one a frame may load. */
function WebView({ node, ctx }: NodeProps) {
	const props = node.props;
	const url = asString(props.url);
	const href = /^(?:https?:|file:)/i.test(url) && safeHref(url) ? url : undefined;
	if (!href) return <WebFallbackView node={node} ctx={ctx} depth={0} />;
	const dom = domAttrs(node, ctx, { label: asString(props.title) || url });
	const width = asString(props.w);
	const height = asString(props.h);
	return (
		<div {...dom} className={clsx(dom.className, "tsp-web")} data-kind="web">
			<iframe
				className="tsp-web-frame"
				src={href}
				title={asString(props.title) || url}
				loading="lazy"
				sandbox="allow-scripts allow-forms allow-popups"
				referrerPolicy="no-referrer"
				style={{ width: width || undefined, height: height || undefined }}
			/>
		</div>
	);
}

function ElapsedView({ node, ctx }: NodeProps) {
	const props = node.props;
	const age = Math.max(0, asNumber(props.age) ?? 0);
	const stopped = asNumber(props.stopped);
	const format = props.format === "clock" ? "clock" : "short";
	const started = useRef(Date.now());
	const [now, setNow] = useState(started.current);
	useEffect(() => {
		if (stopped !== undefined) return;
		const timer = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(timer);
	}, [stopped]);
	const elapsed = stopped ?? age + Math.max(0, now - started.current);
	return (
		<span {...domAttrs(node, ctx, { label: formatDuration(elapsed, format) })} className="tsp-elapsed">
			{formatDuration(elapsed, format)}
		</span>
	);
}

function ShimmerView({ node, ctx }: NodeProps) {
	const props = node.props;
	const text = asText(props.spans) ?? asText(props.text);
	return (
		<span {...domAttrs(node, ctx)} className="tsp-shimmer">
			<RichText text={text} />
		</span>
	);
}

function RateView({ node, ctx }: NodeProps) {
	const props = node.props;
	const value = asNumber(props.value);
	const unit = asString(props.unit);
	return (
		<span {...domAttrs(node, ctx)} className="tsp-rate">
			<span className="tsp-num">{value === undefined ? "—" : formatNumber(value)}</span>
			{unit ? <span className="tsp-rate-unit">{unit}</span> : null}
		</span>
	);
}

// ═══════════════════════════════════════════════════════════════════════════
// Rows, overlay and toast
// ═══════════════════════════════════════════════════════════════════════════

function RowsView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx);
	const lines = asArray<string>(props.lines);
	const segments = useMemo(() => ansiSegments(lines.join("\n")), [lines]);
	return (
		<div {...dom} className={clsx(dom.className, "tsp-rows")}>
			<pre className="tsp-ansi-pre">
				{segments.map((segment, index) => (
					<span key={index} className={segment.className}>
						{segment.text}
					</span>
				))}
			</pre>
		</div>
	);
}

/**
 * The caret's box inside a field, falling back to the field itself. The rich
 * field mirror draws the program cursor, so overlays anchored to a caret land
 * on the character the guest means rather than the field's bottom edge.
 */
function caretBox(target: HTMLElement): DOMRect {
	const caret = target.querySelector<HTMLElement>(".tsp-field-caret");
	if (caret) {
		const box = caret.getBoundingClientRect();
		if (box.width > 0 || box.height > 0) return box;
	}
	return target.getBoundingClientRect();
}

function OverlayView({ node, ctx, depth }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { noClick: true });
	const anchor = props.anchor;
	const anchorRecord = asRecord(anchor);
	const anchorName =
		anchor === "center" || anchor === "top" || anchor === "bottom"
			? anchor
			: typeof anchor === "string"
				? anchor
				: anchorRecord.node !== undefined
					? "node"
					: anchorRecord.caret !== undefined
						? "caret"
						: "center";
	const anchorSide = anchorRecord.side === "above" ? "above" : "below";
	const size = props.size === "sm" || props.size === "lg" || props.size === "full" ? props.size : "md";
	const modal = props.modal === true;
	const drag = usePanelDrag(props.role === "zeta.app.screen" || modal);
	const head = asText(props.head);
	const anchorTarget =
		typeof anchorRecord.node === "string"
			? anchorRecord.node
			: typeof anchorRecord.caret === "string"
				? anchorRecord.caret
				: undefined;
	const overlayRef = useRef<HTMLDivElement | null>(null);
	useLayoutEffect(() => {
		const overlay = overlayRef.current;
		if (!overlay || !anchorTarget) return;
		const surface = overlay.closest<HTMLElement>(".tsp-surface");
		const target = surface?.querySelector<HTMLElement>(`[data-tsp-id="${CSS.escape(anchorTarget)}"]`);
		if (!surface || !target) return;
		const base = overlay.parentElement?.getBoundingClientRect() ?? surface.getBoundingClientRect();
		const box = anchorRecord.caret !== undefined ? caretBox(target) : target.getBoundingClientRect();
		const pad = 8;
		const gap = 6;
		const desiredWidth =
			anchorRecord.caret !== undefined
				? Math.min(560, Math.max(0, base.width - pad * 2))
				: Math.min(Math.max(220, box.width), Math.max(0, base.width - pad * 2));
		const desiredLeft = box.left - base.left;
		const below = anchorRecord.caret !== undefined || anchorSide === "below";
		overlay.style.setProperty("--tsp-anchor-left", `${desiredLeft}px`);
		overlay.style.setProperty("--tsp-anchor-top", `${box.top - base.top}px`);
		overlay.style.setProperty("--tsp-anchor-width", `${desiredWidth}px`);
		const card = overlay.querySelector<HTMLElement>(".tsp-overlay-card");
		const cardBox = card?.getBoundingClientRect();
		const cardWidth = cardBox?.width || desiredWidth;
		const cardHeight = cardBox?.height || 0;
		const left = Math.max(pad, Math.min(base.width - cardWidth - pad, desiredLeft));
		let top = below ? box.bottom - base.top + gap : box.top - base.top - cardHeight - gap;
		let flipped = false;
		if (below && cardHeight > 0 && top + cardHeight > base.height - pad) {
			const above = box.top - base.top - cardHeight - gap;
			if (above >= pad) {
				top = above;
				flipped = true;
			}
		} else if (!below && top < pad) {
			const under = box.bottom - base.top + gap;
			if (under + cardHeight <= base.height - pad) {
				top = under;
				flipped = true;
			}
		}
		top = Math.max(pad, Math.min(base.height - cardHeight - pad, top));
		overlay.style.setProperty("--tsp-anchor-left", `${left}px`);
		overlay.style.setProperty("--tsp-anchor-top", `${top}px`);
		overlay.dataset.flipped = flipped ? "true" : "false";
	}, [anchorTarget, anchorRecord.caret, anchorSide, ctx.doc]);
	return (
		<div
			ref={overlayRef}
			{...dom}
			className={clsx(dom.className, "tsp-overlay")}
			data-anchor={anchorName}
			data-anchor-node={anchorTarget}
			data-anchor-side={anchorName === "node" ? anchorSide : undefined}
			data-size={size}
			data-modal={modal || undefined}
		>
			{modal ? <div className="tsp-overlay-backdrop" aria-hidden="true" /> : null}
			<section
				className="tsp-overlay-card"
				role="dialog"
				aria-modal={modal ? true : undefined}
				aria-label={asString(props.aria) || plainText(head) || undefined}
				data-dragging={drag.dragging || undefined}
				style={drag.style}
				onClick={commonClickHandler(node, ctx)}
			>
				<DragGrip drag={drag} label={ctx.tt("tsp.movePanel")} hint={ctx.tt("tsp.movePanelHint")} />
				<DialogClose node={node} ctx={ctx} />
				{head !== undefined ? (
					<header className="tsp-overlay-head">
						<RichText text={head} />
					</header>
				) : null}
				<div className="tsp-overlay-body">{renderChildren(node, ctx, depth)}</div>
			</section>
		</div>
	);
}

function ToastView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { noClick: true, label: ctx.tt("tsp.role.toast") });
	const ttl = asNumber(props.ttl);
	const [dismissed, setDismissed] = useState(false);
	useEffect(() => {
		if (ttl === undefined || ttl <= 0) return;
		const timer = window.setTimeout(() => setDismissed(true), ttl);
		return () => window.clearTimeout(timer);
	}, [ttl]);
	if (dismissed) return null;
	const action = asString(props.action);
	return (
		<div {...dom} className={clsx(dom.className, "tsp-toast")} role="status" onClick={commonClickHandler(node, ctx)}>
			<div className="tsp-toast-text">
				<RichText text={asText(props.text)} />
			</div>
			{props.sub !== undefined ? (
				<div className="tsp-toast-sub">
					<RichText text={asText(props.sub)} />
				</div>
			) : null}
			{action ? (
				<button
					type="button"
					className="tsp-button tsp-button-sm tsp-toast-action"
					onClick={event => {
						event.stopPropagation();
						setDismissed(true);
						ctx.emit({ ev: "action", id: node.id, act: action });
					}}
				>
					{asString(props.label) || action}
				</button>
			) : null}
		</div>
	);
}

function BlockView({ node, ctx, depth }: NodeProps) {
	const dom = domAttrs(node, ctx);
	return (
		<div {...dom} className={clsx(dom.className, "tsp-block")}>
			{renderChildren(node, ctx, depth)}
		</div>
	);
}

function MessageView({ node, ctx, depth }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { titleAsLabel: true });
	const author = asString(props.author);
	const time = asString(props.time);
	const status = asString(props.status);
	return (
		<article {...dom} className={clsx(dom.className, "tsp-message")} data-kind="message">
			{author || time ? (
				<header className="tsp-message-head">
					{author ? <strong className="tsp-message-author">{author}</strong> : null}
					{time ? <span className="tsp-message-time">{time}</span> : null}
				</header>
			) : null}
			<div className="tsp-message-body">{renderChildren(node, ctx, depth)}</div>
			{status ? <div className="tsp-message-status">{status}</div> : null}
		</article>
	);
}

function AttachmentView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { titleAsLabel: true });
	const path = asString(props.path);
	const base = path.split(/[\\/]/).filter(Boolean).at(-1);
	const name = asString(props.name) || asString(props.title) || base || ctx.tt("tsp.attachment.label");
	const mime = asString(props.mime) || asString(props.type);
	const ext = asString(props.ext) || /\.([\w]+)$/.exec(name)?.[1]?.toUpperCase();
	const rawSize = props.size;
	const size = typeof rawSize === "number" ? formatFileSize(rawSize) : asString(rawSize);
	const href = asString(props.href);
	const url = asString(props.url);
	const target =
		(/^(?:https?:|file:|\/)/i.test(href) ? safeHref(href) : undefined) ??
		absoluteFileUrl(path) ??
		(/^(?:https?:|file:|\/)/i.test(url) ? safeHref(url) : undefined);
	const external = target !== undefined && /^https?:/i.test(target);
	const unavailable = target === undefined ? ctx.tt("tsp.attachment.unavailable") : undefined;
	const variant = props.variant === "tile" || props.variant === "pill" ? props.variant : "chip";
	const blobId = asString(props.blob);
	const blob = blobId ? ctx.blobs.get(blobId) : undefined;
	const thumb = useImageSource(blob);
	const [thumbFailed, setThumbFailed] = useState(false);
	useEffect(() => setThumbFailed(false), [thumb]);
	const rawState = asString(props.state);
	const state =
		rawState === "uploading" || rawState === "processing" || rawState === "error" || rawState === "done"
			? rawState
			: "idle";
	const busy = state === "uploading" || state === "processing";
	const rawProgress = props.progress;
	const progress =
		typeof rawProgress === "number" && Number.isFinite(rawProgress)
			? Math.max(0, Math.min(1, rawProgress))
			: undefined;
	const errorText = state === "error" ? asString(props.error) : undefined;
	const meta = errorText ?? (asString(props.meta) || [ext || mime, size].filter(Boolean).join(" · "));
	const removable = props.removable === true;
	const actionList = asArray<Record<string, unknown>>(props.actions)
		.map(entry => {
			const act = asString(entry.act);
			return {
				act,
				icon: asString(entry.icon) || act,
				title: asString(entry.title) || act,
			};
		})
		.filter(entry => entry.act.length > 0);
	const label = dom["aria-label"] ?? name;
	const showThumb = thumb !== undefined && !thumbFailed;
	return (
		<div
			{...dom}
			className={clsx(dom.className, "tsp-attachment", `tsp-attachment-${variant}`)}
			data-kind="attachment"
			data-variant={variant}
			data-state={state}
			data-busy={busy || undefined}
			data-unavailable={unavailable ? "true" : undefined}
			title={dom.title ?? unavailable}
			aria-label={label}
		>
			<span className="tsp-attachment-icon" aria-hidden="true">
				{showThumb ? (
					<img
						className="tsp-attachment-thumb"
						src={thumb}
						alt=""
						onError={() => setThumbFailed(true)}
					/>
				) : (
					<IconGlyph name="file" />
				)}
			</span>
			{target ? (
				<a
					className="tsp-attachment-name"
					href={target}
					target={external ? "_blank" : undefined}
					rel={external ? "noopener noreferrer" : undefined}
				>
					{name}
				</a>
			) : (
				<span className="tsp-attachment-name">{name}</span>
			)}
			{meta ? <span className="tsp-attachment-detail">{meta}</span> : null}
			{busy ? (
				<span
					className="tsp-attachment-progress"
					data-indeterminate={progress === undefined || undefined}
					role="progressbar"
					aria-valuemin={0}
					aria-valuemax={100}
					aria-valuenow={progress === undefined ? undefined : Math.round(progress * 100)}
				>
					<span
						className="tsp-attachment-progress-fill"
						style={progress === undefined ? undefined : { width: `${progress * 100}%` }}
					/>
				</span>
			) : null}
			{actionList.length > 0 || removable ? (
				<span className="tsp-attachment-actions">
					{actionList.map(action => (
						<button
							key={action.act}
							type="button"
							className="tsp-attachment-action"
							title={action.title}
							aria-label={action.title}
							onClick={event => {
								event.stopPropagation();
								ctx.emit({ ev: "action", id: node.id, act: action.act });
							}}
						>
							<IconGlyph name={action.icon} />
						</button>
					))}
					{removable ? (
						<button
							type="button"
							className="tsp-attachment-action tsp-attachment-remove"
							title={ctx.tt("common.delete")}
							aria-label={ctx.tt("common.delete")}
							onClick={event => {
								event.stopPropagation();
								ctx.emit({ ev: "action", id: node.id, act: "remove" });
							}}
						>
							<IconGlyph name="x" />
						</button>
					) : null}
				</span>
			) : null}
		</div>
	);
}

function TraceView({ node, ctx, depth }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { titleAsLabel: true });
	const title = asString(props.title) || asString(props.summary);
	const status = asString(props.status);
	const lines = asArray<Record<string, unknown>>(props.lines);
	return (
		<section {...dom} className={clsx(dom.className, "tsp-trace")} data-kind="trace">
			{title || status ? (
				<header className="tsp-trace-head">
					{title ? <strong>{title}</strong> : null}
					{status ? <span className="tsp-trace-status">{status}</span> : null}
				</header>
			) : null}
			{lines.length > 0 ? (
				<ol className="tsp-trace-lines">
					{lines.map((line, index) => {
						const lineTitle = asString(line.title);
						const target = asString(line.target);
						const lineStatus = asString(line.status);
						return (
							<li key={asString(line.id) || String(index)} className="tsp-trace-line">
								<span>{[lineTitle, target].filter(Boolean).join(" ")}</span>
								{lineStatus ? <span className="tsp-trace-status">{lineStatus}</span> : null}
							</li>
						);
					})}
				</ol>
			) : null}
			{renderChildren(node, ctx, depth)}
		</section>
	);
}

function StacktraceView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx, { titleAsLabel: true });
	const error = asRecord(props.error);
	const type = asString(error.type);
	const message = asString(error.message);
	const head = [type, message].filter(Boolean).join(": ");
	const frames = asArray<Record<string, unknown>>(props.frames);
	return (
		<div {...dom} className={clsx(dom.className, "tsp-stacktrace")} data-kind="stacktrace">
			{head ? <div className="tsp-stacktrace-error">{head}</div> : null}
			{frames.length > 0 ? (
				<ol className="tsp-stacktrace-frames">
					{frames.map((frame, index) => {
						const fn = asString(frame.fn) || "<anonymous>";
						const file = asString(frame.file);
						const line = asNumber(frame.line);
						const col = asNumber(frame.col);
						const at = [file, line, col].filter(value => value !== undefined && value !== "").join(":");
						return (
							<li key={String(index)}>
								<span className="tsp-stacktrace-fn">{fn}</span>
								{at ? <span className="tsp-stacktrace-at"> ({at})</span> : null}
							</li>
						);
					})}
				</ol>
			) : null}
		</div>
	);
}

function SuggestionsView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx);
	const items = asArray<Record<string, unknown>>(props.items);
	return (
		<div {...dom} className={clsx(dom.className, "tsp-suggestions")} data-kind="suggestions" role="group">
			{items.map((item, index) => {
				const id = asString(item.id) || String(index);
				const text = asString(item.text) || asString(item.label) || id;
				return (
					<button
						key={id}
						type="button"
						className="tsp-suggestion"
						onClick={() => ctx.emit({ ev: "select", id: node.id, item: id })}
					>
						{text}
					</button>
				);
			})}
		</div>
	);
}

function QuestionsView({ node, ctx }: NodeProps) {
	const props = node.props;
	const dom = domAttrs(node, ctx);
	const items = asArray<Record<string, unknown>>(props.items);
	return (
		<div {...dom} className={clsx(dom.className, "tsp-questions")} data-kind="questions" role="group">
			{items.map((item, index) => {
				const id = asString(item.id) || String(index);
				const text = asString(item.question) || asString(item.text) || asString(item.label) || id;
				return (
					<div key={id} className="tsp-question">
						{text}
					</div>
				);
			})}
		</div>
	);
}

// ═══════════════════════════════════════════════════════════════════════════
// Mathematics, trees, JSON, documents, shell traces and empty states
// ═══════════════════════════════════════════════════════════════════════════

/**
 * `math`: the TeX source rendered by the shared KaTeX path. The host keeps the
 * wire node (and its display flag) while the engine emits accessible MathML.
 */
function MathView({ node, ctx }: NodeProps) {
	const text = asString(node.props.text);
	const display = node.props.display === true;
	const dom = domAttrs(node, ctx, { label: text || "math" });
	return (
		<span {...dom} className={clsx(dom.className, "tsp-math-host")} data-display={display ? "true" : undefined} role="math">
			<MathTex tex={text} display={display} />
		</span>
	);
}

interface TreeEntry {
	readonly id?: string;
	readonly label?: TspText;
	readonly icon?: string;
	readonly open?: boolean;
	readonly children?: readonly TreeEntry[];
	readonly title?: string;
}

function TreeView({ node, ctx }: NodeProps) {
	const items = asArray<TreeEntry>(node.props.nodes);
	const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(() => new Map());
	const openOf = (entry: TreeEntry, id: string): boolean => {
		const override = toggled.get(id);
		return override === undefined ? entry.open === true : override;
	};
	const toggle = (entry: TreeEntry, id: string): void => {
		const next = !openOf(entry, id);
		setToggled(current => {
			const copy = new Map(current);
			copy.set(id, next);
			return copy;
		});
		ctx.emit({ ev: "toggle", id: node.id, item: id, open: next });
	};
	const renderEntries = (entries: readonly TreeEntry[], depth: number, prefix: string): ReactNode =>
		entries.map((entry, index) => {
			const id = asString(entry.id) || `${prefix}-${index}`;
			const children = asArray<TreeEntry>(entry.children);
			const open = openOf(entry, id);
			return (
				<li key={id} className="tsp-tree-item" data-open={open || undefined} role="treeitem" aria-expanded={children.length > 0 ? open : undefined} title={asString(entry.title) || undefined}>
					<button
						type="button"
						className="tsp-tree-row"
						disabled={children.length === 0}
						onClick={() => {
							if (children.length > 0) toggle(entry, id);
						}}
					>
						<span className="tsp-tree-fold" aria-hidden="true">
							{children.length > 0 ? (open ? "▾" : "▸") : " "}
						</span>
						{entry.icon ? (
							<span className="tsp-tree-icon" aria-hidden="true">
								{entry.icon}
							</span>
						) : null}
						<span className="tsp-tree-label">
							<RichText text={entry.label} />
						</span>
					</button>
					{children.length > 0 && open ? (
						<ul className="tsp-tree-list" role="group">
							{renderEntries(children, depth + 1, id)}
						</ul>
					) : null}
				</li>
			);
		});
	const dom = domAttrs(node, ctx);
	return (
		<ul {...dom} className={clsx(dom.className, "tsp-tree")} role="tree">
			{renderEntries(items, 0, node.id)}
		</ul>
	);
}

const JSON_MAX_DEPTH = 32;
const JSON_PREVIEW_CHARS = 240;

function isJsonContainer(value: unknown): value is Readonly<Record<string, unknown>> | readonly unknown[] {
	return typeof value === "object" && value !== null;
}

function jsonEntries(value: Readonly<Record<string, unknown>> | readonly unknown[]): readonly (readonly [string, unknown])[] {
	return Array.isArray(value)
		? value.map((item, index) => [String(index), item] as const)
		: Object.entries(value);
}

function jsonPreview(value: unknown): string {
	try {
		const text = JSON.stringify(value);
		if (text === undefined) return String(value);
		return text.length > JSON_PREVIEW_CHARS ? `${text.slice(0, JSON_PREVIEW_CHARS)}…` : text;
	} catch {
		return String(value);
	}
}

function jsonSize(value: Readonly<Record<string, unknown>> | readonly unknown[]): string {
	return Array.isArray(value) ? `[${value.length}]` : `{${Object.keys(value).length}}`;
}

function JsonEntryView({
	name,
	value,
	depth,
	open,
}: {
	name: string;
	value: unknown;
	depth: number;
	open: number;
}): ReactNode {
	const container = isJsonContainer(value);
	const entries = container ? jsonEntries(value) : [];
	if (!container || entries.length === 0 || depth >= open || depth >= JSON_MAX_DEPTH) {
		return (
			<li className="tsp-json-row">
				<span className="tsp-json-key">{name}</span>
				<span className="tsp-json-colon">: </span>
				<code className="tsp-json-value">{jsonPreview(value)}</code>
			</li>
		);
	}
	return (
		<li className="tsp-json-entry">
			<details open>
				<summary className="tsp-json-summary">
					<span className="tsp-json-key">{name}</span>
					<span className="tsp-json-size">{jsonSize(value)}</span>
				</summary>
				<ul className="tsp-json-list" role="group">
					{entries.map(([childName, child], index) => (
						<JsonEntryView key={`${childName}:${index}`} name={childName} value={child} depth={depth + 1} open={open} />
					))}
				</ul>
			</details>
		</li>
	);
}

/** `json`: an expandable value tree; containers past `open` fold to an inline preview. */
function JsonView({ node, ctx }: NodeProps) {
	const value = node.props.value ?? null;
	const open = Math.max(0, Math.floor(asNumber(node.props.open) ?? 0));
	const dom = domAttrs(node, ctx, { label: "JSON" });
	const container = isJsonContainer(value);
	const entries = container ? jsonEntries(value) : [];
	if (!container || entries.length === 0) {
		return (
			<div {...dom} className={clsx(dom.className, "tsp-json")} data-kind="json">
				<code className="tsp-json-value">{jsonPreview(value)}</code>
			</div>
		);
	}
	return (
		<div {...dom} className={clsx(dom.className, "tsp-json")} data-kind="json" role="tree">
			<ul className="tsp-json-list">
				{entries.map(([name, child], index) => (
					<JsonEntryView key={`${name}:${index}`} name={name} value={child} depth={0} open={open} />
				))}
			</ul>
		</div>
	);
}

interface DocCommentEntry {
	readonly id?: string;
	readonly quote?: string;
	readonly note?: string;
}

/**
 * `doc`: a Markdown document with its anchored comments. With `edit`, a
 * double-click swaps the rendered text for a source textarea; committing
 * reports the full new source (`change` + `editing`).
 */
function DocView({ node, ctx }: NodeProps) {
	const props = node.props;
	const text = asString(props.text);
	const editable = props.edit === true;
	const comments = asArray<DocCommentEntry>(props.comments);
	const [draft, setDraft] = useState<string | null>(null);
	const articleRef = useRef<HTMLElement | null>(null);
	const lastJump = useRef<number | undefined>(undefined);
	const jump = asRecord(props.jump);
	const jumpN = asNumber(jump.n);
	const heading = asNumber(jump.heading);
	useLayoutEffect(() => {
		if (jumpN === undefined || jumpN === lastJump.current) return;
		lastJump.current = jumpN;
		const root = articleRef.current;
		if (!root || heading === undefined) return;
		const headings = root.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6");
		headings[Math.max(0, Math.floor(heading))]?.scrollIntoView({ block: "start", inline: "nearest" });
	}, [jumpN, heading, text]);
	const startEditing = (): void => {
		if (!editable || draft !== null) return;
		setDraft(text);
		ctx.emit({ ev: "editing", id: node.id, on: true });
	};
	const endEditing = (commit: boolean): void => {
		if (draft === null) return;
		if (commit && draft !== text) ctx.emit({ ev: "change", id: node.id, text: draft });
		setDraft(null);
		ctx.emit({ ev: "editing", id: node.id, on: false });
	};
	const dom = domAttrs(node, ctx, { label: asString(props.title) || "document" });
	return (
		<article
			{...dom}
			ref={articleRef}
			className={clsx(dom.className, "tsp-doc")}
			data-kind="doc"
			onDoubleClick={editable ? startEditing : undefined}
		>
			{draft !== null ? (
				<textarea
					className="tsp-doc-editor"
					value={draft}
					autoFocus
					aria-label={asString(props.title) || "document source"}
					onChange={event => setDraft(event.target.value)}
					onBlur={() => endEditing(true)}
					onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
						if (event.key === "Escape") {
							event.preventDefault();
							endEditing(false);
						} else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
							event.preventDefault();
							endEditing(true);
						}
					}}
				/>
			) : (
				<MarkdownView
					text={text}
					mermaid={{
						label: ctx.tt("tsp.mermaid.label"),
						loading: ctx.tt("tsp.mermaid.loading"),
						error: ctx.tt("tsp.mermaid.error"),
					}}
				/>
			)}
			{comments.length > 0 ? (
				<div className="tsp-doc-comments" role="list">
					{comments.map((comment, index) => (
						<div key={asString(comment.id) || String(index)} className="tsp-doc-comment" role="listitem">
							<blockquote className="tsp-doc-quote">{asString(comment.quote)}</blockquote>
							<div className="tsp-doc-note">{asString(comment.note)}</div>
						</div>
					))}
				</div>
			) : null}
		</article>
	);
}

interface ShellSegment {
	readonly text?: unknown;
	readonly style?: unknown;
	readonly active?: unknown;
	readonly state?: unknown;
	readonly tip?: unknown;
	readonly node?: unknown;
	readonly executionNode?: unknown;
}

interface ShellEffect {
	readonly kind?: unknown;
	readonly glyph?: unknown;
	readonly label?: unknown;
	readonly why?: unknown;
}

interface ShellRow {
	readonly id?: unknown;
	readonly depth?: unknown;
	readonly node?: unknown;
	readonly active?: unknown;
	readonly role?: unknown;
	readonly state?: unknown;
	readonly segments?: unknown;
	readonly effects?: unknown;
	readonly meta?: unknown;
	readonly detail?: unknown;
}

/** `shell`: engine rows as semantic text; step rows select their execution node. */
function ShellView({ node, ctx }: NodeProps) {
	const props = node.props;
	const presentation = asRecord(props.presentation);
	const rows = asArray<ShellRow>(presentation.rows);
	const steps = props.steps === true;
	const message = asText(presentation.message) ?? asText(props.message);
	const cwd = asString(props.cwd);
	const emptyOutput = rows.length === 0 ? asString(presentation.output) : "";
	const dom = domAttrs(node, ctx, { label: cwd || "shell" });
	const select = (key: string): void => {
		ctx.emit({ ev: "action", id: node.id, act: "shell-viz", value: `select:${key}` });
	};
	return (
		<div {...dom} className={clsx(dom.className, "tsp-shell")} data-kind="shell">
			{cwd ? <div className="tsp-shell-cwd">{cwd}</div> : null}
			{rows.length > 0 ? (
				<div className="tsp-shell-rows" role="tree">
					{rows.map((row, index) => {
						const segments = asArray<ShellSegment>(row.segments);
						const effects = asArray<ShellEffect>(row.effects);
						const key =
							asString(row.node) ||
							segments.map(segment => asString(segment.executionNode) || asString(segment.node)).find(Boolean) ||
							"";
						const rowId = asString(row.id) || String(index);
						const depth = Math.max(0, Math.min(12, Math.floor(asNumber(row.depth) ?? 0)));
						return (
							<div
								key={rowId}
								className="tsp-shell-row"
								data-role={asString(row.role) || undefined}
								data-state={asString(row.state) || undefined}
								data-active={row.active === true || undefined}
								style={{ paddingLeft: `${depth * 2}ch` }}
								role={steps && key ? "button" : "treeitem"}
								tabIndex={steps && key ? 0 : undefined}
								onClick={
									steps && key
										? event => {
												event.stopPropagation();
												select(key);
											}
										: undefined
								}
								onKeyDown={
									steps && key
										? event => {
												if (event.key === "Enter" || event.key === " ") {
													event.preventDefault();
													select(key);
												}
											}
										: undefined
								}
							>
								<span className="tsp-shell-segments">
									{segments.map((segment, segmentIndex) => {
										const segmentText = asString(segment.text);
										const style = asString(segment.style);
										return (
											<span
												key={segmentIndex}
												className={clsx("tsp-shell-seg", spanClasses({ t: segmentText, s: style }))}
												data-state={asString(segment.state) || undefined}
												data-active={segment.active === true || undefined}
												title={asString(segment.tip) || undefined}
											>
												{segmentText}
											</span>
										);
									})}
								</span>
								{effects.length > 0 ? (
									<span className="tsp-shell-effects">
										{effects.map((effect, effectIndex) => (
											<span
												key={effectIndex}
												className="tsp-shell-effect"
												data-effect={asString(effect.kind) || undefined}
												title={asString(effect.why) || asString(effect.label) || undefined}
											>
												{asString(effect.glyph)}
												{asString(effect.label)}
											</span>
										))}
									</span>
								) : null}
								{asString(row.meta) ? <span className="tsp-shell-meta">{asString(row.meta)}</span> : null}
								{asString(row.detail) ? <span className="tsp-shell-detail">{asString(row.detail)}</span> : null}
							</div>
						);
					})}
				</div>
			) : emptyOutput ? (
				<pre className="tsp-shell-output">{emptyOutput}</pre>
			) : null}
			{message ? <div className="tsp-shell-message"><RichText text={message} /></div> : null}
		</div>
	);
}

/** `empty`: a named placeholder region; children still render when a program puts content in it. */
function EmptyView({ node, ctx, depth }: NodeProps) {
	const dom = domAttrs(node, ctx, { label: ctx.tt("tsp.empty") });
	return (
		<div {...dom} className={clsx(dom.className, "tsp-empty", "tsp-empty-state")} data-kind="empty">
			{renderChildren(node, ctx, depth)}
		</div>
	);
}

// ═══════════════════════════════════════════════════════════════════════════
// Dispatch
// ═══════════════════════════════════════════════════════════════════════════

/** Best-effort readable body for a kind this renderer does not know, instead of a blank box. */
function unknownDetail(props: Props): string | undefined {
	for (const key of ["text", "alt", "path", "url", "label"]) {
		const value = props[key];
		if (typeof value === "string" && value.length > 0) return value;
	}
	if ("value" in props && props.value !== undefined) {
		try {
			const json = JSON.stringify(props.value, null, 2);
			if (typeof json === "string") return json;
		} catch {
			return undefined;
		}
	}
	return undefined;
}

function UnknownView({ node, ctx, depth }: NodeProps) {
	const dom = domAttrs(node, ctx);
	const detail = unknownDetail(node.props);
	return (
		<div
			{...dom}
			className={clsx(dom.className, "tsp-unknown")}
			data-tsp-unknown={node.kind}
			role="group"
			aria-label={ctx.tt("tsp.unsupported", { kind: node.kind })}
		>
			<div className="tsp-unknown-label">{ctx.tt("tsp.unsupported", { kind: node.kind })}</div>
			{detail !== undefined ? <pre className="tsp-unknown-detail">{detail.slice(0, 4000)}</pre> : null}
			{renderChildren(node, ctx, depth)}
		</div>
	);
}

/**
 * The kinds this renderer implements, one view per kind. The map is the
 * dispatch table and, through {@link TSP_RENDERED_KINDS}, the runtime list the
 * tests reconcile against the hello vocabulary.
 */
const KIND_VIEWS: Readonly<Record<string, ComponentType<NodeProps>>> = {
	col: ColView,
	row: RowView,
	card: CardView,
	section: SectionView,
	rule: RuleView,
	spacer: SpacerView,
	text: TextNodeView,
	md: MdNodeView,
	code: CodeView,
	diff: DiffView,
	ansi: AnsiView,
	math: MathView,
	image: ImageView,
	media: MediaView,
	web: WebView,
	kv: KvView,
	stats: KvView,
	table: TableView,
	tree: TreeView,
	json: JsonView,
	badge: BadgeView,
	kbd: KbdView,
	icon: IconView,
	spinner: SpinnerView,
	shimmer: ShimmerView,
	elapsed: ElapsedView,
	progress: ProgressView,
	rate: RateView,
	list: ListView,
	item: ItemView,
	tabs: TabsView,
	editor: EditorView,
	input: InputView,
	button: ButtonView,
	buttons: ButtonsView,
	menu: MenuView,
	doc: DocView,
	status: StatusView,
	seg: SegView,
	overlay: OverlayView,
	toast: ToastView,
	rows: RowsView,
	picker: PickerView,
	prefs: PrefsView,
	tool: ToolView,
	checklist: ChecklistView,
	agent: AgentView,
	chart: ChartView,
	meter: MeterView,
	effort: EffortView,
	el: ElView,
	select: PickerView,
	switch: ButtonView,
	slider: MeterView,
	field: InputView,
	otp: InputView,
	avatar: BadgeView,
	avatars: BadgeView,
	breadcrumb: ButtonsView,
	pager: ButtonsView,
	empty: EmptyView,
	skeleton: ShimmerView,
	calendar: TextNodeView,
	date: TextNodeView,
	menubar: ButtonsView,
	nav: ButtonsView,
	split: ColView,
	scroll: ColView,
	carousel: ColView,
	message: MessageView,
	attachment: AttachmentView,
	trace: TraceView,
	stacktrace: StacktraceView,
	suggestions: SuggestionsView,
	questions: QuestionsView,
	block: BlockView,
	shell: ShellView,
};

/** Every kind this renderer implements, for reconciliation with the hello vocabulary. */
export const TSP_RENDERED_KINDS: readonly string[] = Object.freeze(Object.keys(KIND_VIEWS));

function NodeView({ node, ctx, depth }: NodeProps): ReactNode {
	if (node.props.hidden === true) return null;
	if (depth > MAX_DEPTH) {
		return (
			<div
				className="tsp-unknown"
				data-tsp-unknown={node.kind}
				role="group"
				aria-label={ctx.tt("tsp.unsupported", { kind: node.kind })}
			>
				{ctx.tt("tsp.unsupported", { kind: node.kind })}
			</div>
		);
	}
	const View = KIND_VIEWS[node.kind];
	if (View) return <View node={node} ctx={ctx} depth={depth} />;
	return <UnknownView node={node} ctx={ctx} depth={depth} />;
}

/**
 * The nodes the surface lays out. The host document root is a synthetic `col`
 * holding the top-level regions; flatten it so the region layout applies to
 * `main`/`dock`/`layer`/`side` directly. A document that is not region-shaped
 * renders its roots as they are.
 */
function surfaceRoots(roots: readonly TspNode[]): readonly TspNode[] {
	const root = roots.length === 1 ? roots[0] : undefined;
	if (!root || root.kind !== "col" || !root.children.some(child => SURFACE_REGIONS[child.id])) return roots;
	// The side region is opened by visible content, not by its presence: the
	// reconciler always describes all regions, and OMP empties the rail when
	// `tui.sidebar` is off. An empty or all-hidden side must not reserve a
	// column, otherwise the transcript collapses to half the pane.
	return root.children.filter(child => child.id !== "side" || sideHasVisibleContent(child));
}

function sideHasVisibleContent(node: TspNode): boolean {
	if (node.props.hidden === true) return false;
	if (node.children.length === 0) return node.kind !== "col" && node.kind !== "row" && node.kind !== "spacer";
	return node.children.some(sideHasVisibleContent);
}

/** The first numeric rail extent in a side region, in terminal cells. */
function sideBasisCells(node: TspNode): number | undefined {
	const own = node.props.basis;
	if (typeof own === "number" && own > 0) return own;
	for (const child of node.children) {
		const cells = sideBasisCells(child);
		if (cells !== undefined) return cells;
	}
	return undefined;
}

/** Convert a prop-carried node tree (a hovercard) to the view's node shape. */
export function propNodeToTspNode(value: unknown, id = "prop"): TspNode | undefined {
	const record = asRecord(value);
	const kind = asString(record.k);
	if (!kind) return undefined;
	const children = asArray<unknown>(record.c)
		.map((child, index) => propNodeToTspNode(child, `${id}.${index}`))
		.filter((child): child is TspNode => child !== undefined);
	return { id, kind, props: asRecord(record.p), children };
}

/** Images the viewer steps through, grouped by their `omp.reads.images` row. */
export interface TspImageGalleryIndex {
	readonly galleries: ReadonlyMap<string, readonly TspNode[]>;
	readonly galleryOf: ReadonlyMap<string, string>;
}

/**
 * Group the image nodes a click may zoom. An `omp.reads.images` row owns the
 * images below it; a stray `omp.reads.image` still gets a one-image gallery so
 * a malformed document opens the viewer instead of doing nothing.
 */
export function collectImageGalleries(roots: readonly TspNode[]): TspImageGalleryIndex {
	const galleries = new Map<string, TspNode[]>();
	const galleryOf = new Map<string, string>();
	const add = (galleryId: string, node: TspNode): void => {
		let images = galleries.get(galleryId);
		if (!images) {
			images = [];
			galleries.set(galleryId, images);
		}
		images.push(node);
		galleryOf.set(node.id, galleryId);
	};
	const visit = (node: TspNode, owner: string | undefined, depth: number): void => {
		if (node.props.hidden === true || depth > MAX_DEPTH) return;
		const role = asString(node.props.role);
		const gallery = role === "omp.reads.images" ? node.id : owner;
		if (node.kind === "image" && (gallery || role === "omp.reads.image")) {
			add(gallery ?? node.id, node);
		}
		for (const child of node.children) visit(child, gallery, depth + 1);
	};
	for (const root of roots) visit(root, undefined, 0);
	return { galleries, galleryOf };
}

/** Move one step through a finite gallery, wrapping at either end. */
export function stepGalleryIndex(index: number, delta: number, length: number): number {
	if (length <= 0) return 0;
	const current = Number.isFinite(index) ? Math.trunc(index) : 0;
	return (((current + Math.trunc(delta)) % length) + length) % length;
}

/**
 * A `search: "bar"` picker takes over drawing its query range and caret from
 * the anchored editor. Collect those ranges once per document so the field
 * mirror can leave the range out.
 */
function collectPickerQueryRanges(doc: TspDocument): ReadonlyMap<string, readonly [number, number]> {
	const ranges = new Map<string, readonly [number, number]>();
	for (const node of doc.nodes.values()) {
		if (node.props.hidden === true || node.kind !== "picker" || node.props.search !== "bar") continue;
		const anchor = asRecord(node.props.anchor);
		if (typeof anchor.caret !== "string") continue;
		const query = anchor.query;
		if (!Array.isArray(query) || query.length !== 2) continue;
		const from = asNumber(query[0]);
		const to = asNumber(query[1]);
		if (from === undefined || to === undefined) continue;
		ranges.set(anchor.caret, [Math.min(from, to), Math.max(from, to)]);
	}
	return ranges;
}

interface ContextEntry {
	kind: "action" | "separator" | "header";
	id?: string;
	label?: string;
	icon?: string;
	detail?: string;
	disabled?: boolean | string;
	danger?: boolean;
}

function contextMenuLabel(action: string): string {
	const cleaned = action.replace(/[._-]+/g, " ").trim();
	return cleaned.length > 0 ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : action;
}

/** Decode `actions.menu` / `actions.hold` rows into a renderable menu. */
export function contextMenuEntries(value: unknown): ContextEntry[] {
	const entries: ContextEntry[] = [];
	for (const entry of asArray<unknown>(value)) {
		if (typeof entry === "string") {
			if (entry === "-") entries.push({ kind: "separator" });
			else if (entry.length > 0) entries.push({ kind: "action", id: entry, label: contextMenuLabel(entry) });
			continue;
		}
		const record = asRecord(entry);
		if (typeof record.header === "string") {
			entries.push({ kind: "header", label: record.header });
			continue;
		}
		const id = asString(record.id);
		if (!id) continue;
		const disabled = record.disabled;
		entries.push({
			kind: "action",
			id,
			label: asString(record.label) || contextMenuLabel(id),
			icon: asString(record.icon) || undefined,
			detail: asString(record.detail) || undefined,
			disabled: disabled === true || typeof disabled === "string" ? disabled : undefined,
			danger: record.danger === true,
		});
	}
	return entries;
}

/**
 * One picture in the image viewer. It shares the surface's blob decoder with
 * thumbnails, and falls back to the image's file URL when the blob is gone.
 */
function LightboxPicture({ node, ctx }: { node: TspNode; ctx: RenderContext }) {
	const props = node.props;
	const builtin = props.builtin === "zeta";
	const blobId = asString(props.blob);
	const blob = blobId ? ctx.blobs.get(blobId) : undefined;
	const blobSrc = useImageSource(builtin ? undefined : blob);
	const href = safeHref(props.href);
	const fileHref = href && /^(?:file|https?):/i.test(href) ? href : undefined;
	const [failed, setFailed] = useState(false);
	useEffect(() => setFailed(false), [blobSrc, builtin, fileHref]);
	const src = builtin ? zetaLogoUrl : blobSrc ?? fileHref;
	if ((!builtin && !blob && !fileHref) || failed) {
		return (
			<div className="tsp-lightbox-unavailable" role="img" aria-label={ctx.tt("tsp.image.unavailable")}>
				<span className="tsp-media-glyph" aria-hidden="true">
					▧
				</span>
				<span>{ctx.tt("tsp.image.unavailable")}</span>
			</div>
		);
	}
	return (
		<img
			className="tsp-lightbox-image"
			src={src}
			decoding="async"
			alt={imageDisplayName(props, ctx.tt("tsp.image.label"))}
			width={asNumber(props.w)}
			height={asNumber(props.h)}
			onError={() => setFailed(true)}
		/>
	);
}

/**
 * The surface's image viewer: one picture large, stepped through a gallery
 * with its arrows (or Left/Right), closed with Escape, the close button or a
 * backdrop click. A single-image gallery draws no arrows.
 */
function ImageLightbox({
	images,
	index,
	onStep,
	onClose,
	ctx,
}: {
	images: readonly TspNode[];
	index: number;
	onStep: (delta: number) => void;
	onClose: () => void;
	ctx: RenderContext;
}) {
	const ref = useRef<HTMLDivElement | null>(null);
	useEffect(() => {
		const previous = document.activeElement;
		ref.current?.focus();
		return () => {
			if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
		};
	}, []);
	const image = images[Math.max(0, Math.min(index, images.length - 1))];
	if (!image) return null;
	const many = images.length > 1;
	return (
		<div
			className="tsp-lightbox"
			data-tsp-lightbox=""
			onPointerDown={event => event.stopPropagation()}
			onClick={event => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div
				ref={ref}
				className="tsp-lightbox-panel"
				role="dialog"
				aria-modal="true"
				aria-label={ctx.tt("tsp.image.viewer")}
				tabIndex={-1}
			>
				<header className="tsp-lightbox-head">
					<span className="tsp-lightbox-title">{ctx.tt("tsp.image.viewer")}</span>
					<button
						type="button"
						className="tsp-lightbox-close"
						aria-label={ctx.tt("common.close")}
						title={ctx.tt("common.close")}
						onClick={onClose}
					>
						×
					</button>
				</header>
				<div className="tsp-lightbox-body">
					{many ? (
						<button
							type="button"
							className="tsp-lightbox-nav"
							data-dir="previous"
							aria-label={ctx.tt("tsp.image.previous")}
							title={ctx.tt("tsp.image.previous")}
							onClick={() => onStep(-1)}
						>
							‹
						</button>
					) : null}
					<LightboxPicture key={image.id} node={image} ctx={ctx} />
					{many ? (
						<button
							type="button"
							className="tsp-lightbox-nav"
							data-dir="next"
							aria-label={ctx.tt("tsp.image.next")}
							title={ctx.tt("tsp.image.next")}
							onClick={() => onStep(1)}
						>
							›
						</button>
					) : null}
				</div>
				<footer className="tsp-lightbox-foot">
					<span className="tsp-lightbox-name">{imageDisplayName(image.props, ctx.tt("tsp.image.label"))}</span>
					{many ? (
						<span className="tsp-lightbox-count">
							{index + 1} / {images.length}
						</span>
					) : null}
				</footer>
			</div>
		</div>
	);
}

/**
 * A floating card for a node's common `hovercard` prop. It is placed under the
 * node, flips above when the viewport bottom is close, and is clamped on both
 * axes. A lone `md` card is a read-only wide preview the pointer passes
 * through.
 */
function HovercardLayer({
	hostId,
	card,
	ctx,
}: {
	hostId: string;
	card: TspNode;
	ctx: RenderContext;
}) {
	const ref = useRef<HTMLDivElement | null>(null);
	// A hovercard is a preview, not an editing surface: keep the annotate
	// affordance out of a gallery's peek card.
	const cardCtx = useMemo<RenderContext>(
		() => ({ ...ctx, features: ctx.features.filter(feature => feature !== ANNOTATOR_FEATURE) }),
		[ctx],
	);
	useLayoutEffect(() => {
		const element = ref.current;
		const surface = element?.closest<HTMLElement>(".tsp-surface");
		const host = surface?.querySelector<HTMLElement>(`[data-tsp-id="${CSS.escape(hostId)}"]`);
		if (!element || !surface || !host) return;
		const base = surface.getBoundingClientRect();
		const anchor = host.getBoundingClientRect();
		const width = Math.max(220, Math.min(420, base.width - 16));
		element.style.maxWidth = `${width}px`;
		const box = element.getBoundingClientRect();
		const left = Math.max(8, Math.min(base.width - width - 8, anchor.left - base.left));
		let top = anchor.bottom - base.top + 6;
		let side = "below";
		if (top + box.height > base.height - 8) {
			const above = anchor.top - base.top - box.height - 6;
			if (above >= 8) {
				top = above;
				side = "above";
			}
		}
		top = Math.max(8, Math.min(base.height - box.height - 8, top));
		element.dataset.side = side;
		element.style.left = `${left}px`;
		element.style.top = `${top}px`;
	}, [hostId, card]);
	return (
		<div
			ref={ref}
			className="tsp-hovercard"
			role="tooltip"
			data-hovercard-for={hostId}
			data-passthrough={card.kind === "md" ? "true" : undefined}
		>
			<NodeView node={card} ctx={cardCtx} depth={0} />
		</div>
	);
}

/**
 * Controlled TSP surface. Render it wherever the host wants a document; the
 * component owns no global state and paints exactly the document it is given.
 */
export function TspSurface({
	doc,
	onEvent,
	onKeySequence,
	pasteToField,
	onResize,
	className,
	font,
	blobs,
	features,
	focusedId,
	focusEnabled = true,
	interactive = true,
	visible = true,
	conversation = false,
	transparency,
	styles,
	closable,
	onClose,
}: TspSurfaceProps) {
	const { t: tt } = useI18n();
	// Guest CSS is document-global once mounted, so every sheet is rewritten
	// against this surface's own attribute. `useId` alone is only unique within
	// one React root, so a mount sequence keeps two roots from sharing a scope.
	const [surfaceInstance] = useState(() => ++surfaceScopeSequence);
	const scope = `${surfaceInstance}-${useId()}`;
	const scopedStyles = useMemo(() => scopeStylesheets(styles, scope), [styles, scope]);
	const state = conversation ? doc.nodes.get("dock/ambient")?.props : undefined;
	const pageDrag = usePanelDrag(closable === true && !conversation);
	const viewport = asNumber(state?.viewport);
	const groupTools = conversation && state?.toolCards !== "full";
	const { laidOut, foreground, foregroundNodes, covered, modal } = useMemo(() => {
		const roots = doc.rootIds.map(id => doc.nodes.get(id)).filter((node): node is TspNode => node !== undefined);
		const laidOut = surfaceRoots(roots);
		const layer = laidOut.find(node => node.id === "layer");
		const nested = layer ? dialogPath(layer.children, focusedId, true) : [];
		// Look for dock and transcript-tail prompts without scanning old message bodies.
		const main = laidOut.find(node => node.id === "main");
		const tail = main ? lastMatching(main.children, node => node.props.role === "zeta.ask.card" && !node.props.hidden) : undefined;
		const dock = laidOut.find(node => node.id === "dock");
		const dockPath = dock ? dialogPath(dock.children, focusedId, false) : [];
		const path = nested.length ? [layer!, ...nested] : dockPath.length ? [dock!, ...dockPath]
			: tail && dialogPath([tail], focusedId, false).length ? [main!, tail]
			: dialogPath(laidOut.filter(node => !SURFACE_REGIONS[node.id] || node.id === "main" && !conversation), focusedId, false);
		const foreground = path.at(-1);
		// A dialog in `layer` is the surface's true modal layer; a modal overlay is
		// one wherever it is described. Any other dialog (a docked settings sheet or
		// picker) floats over live UI: it covers only its own region, never the dock
		// and the composer. `covered` drives `inert`, so this distinction is what
		// keeps a docked composer focusable.
		const modal =
			path[0]?.id === "layer" ||
			path.some(node => node.kind === "overlay" && node.props.modal === true);
		const region = path[0] && SURFACE_REGIONS[path[0].id] ? path[0] : undefined;
		const covered = new Set<string>();
		// Subtrees holding the composer (and the ancestors leading to it) are never
		// inerted by a non-modal sheet: the user must be able to click and type in it.
		const composerSubtrees = new Set<string>();
		if (!modal) {
			const pending = laidOut.map(node => ({ node, done: false }));
			while (pending.length > 0) {
				const { node, done } = pending.pop()!;
				if (!done) {
					pending.push({ node, done: true });
					for (const child of node.children) pending.push({ node: child, done: false });
				} else if (
					isComposerRole(node.props.role) ||
					node.children.some(child => composerSubtrees.has(child.id))
				) {
					composerSubtrees.add(node.id);
				}
			}
		}
		let siblings: readonly TspNode[] = laidOut;
		let start = 0;
		if (!modal) {
			if (region?.id === "dock") {
				// A sheet docked beside the composer shares its region; inerting the
				// siblings would take the composer away. A docked sheet is non-modal.
				start = path.length;
			} else if (region) {
				siblings = region.children;
				start = 1;
			}
		}
		for (let index = start; index < path.length; index++) {
			const child = path[index]!;
			for (const sibling of siblings) {
				if (sibling !== child && !composerSubtrees.has(sibling.id)) covered.add(sibling.id);
			}
			siblings = child.children;
		}
		const foregroundNodes = new Set<string>();
		const pending = foreground ? [foreground] : [];
		for (const node of pending) {
			foregroundNodes.add(node.id);
			for (const child of node.children) pending.push(child);
		}
		return { laidOut, foreground, foregroundNodes, covered, modal };
	}, [doc, focusedId, conversation]);
	const canFocus = interactive && visible && focusEnabled;
	const queryRanges = useMemo(() => collectPickerQueryRanges(doc), [doc]);
	const galleries = useMemo(() => collectImageGalleries(laidOut), [laidOut]);
	const [annotator, setAnnotator] = useState<TspAnnotatorTarget | null>(null);
	const openAnnotator = useCallback((target: TspAnnotatorTarget) => setAnnotator(target), []);
	const [lightbox, setLightbox] = useState<{
		readonly images: readonly TspNode[];
		index: number;
	} | null>(null);
	const openLightbox = useCallback(
		(nodeId: string) => {
			const galleryId = galleries.galleryOf.get(nodeId);
			const node = doc.nodes.get(nodeId);
			const images =
				(galleryId ? galleries.galleries.get(galleryId) : undefined) ??
				(node?.kind === "image" ? [node] : undefined);
			if (!images || images.length === 0) return;
			const index = images.findIndex(image => image.id === nodeId);
			setLightbox({ images, index: Math.max(0, index) });
		},
		[doc, galleries],
	);
	const stepLightbox = useCallback((delta: number) => {
		setLightbox(current =>
			current ? { ...current, index: stepGalleryIndex(current.index, delta, current.images.length) } : current,
		);
	}, []);
	const surfaceFeatures = features ?? EMPTY_FEATURES;
	const ctx = useMemo<RenderContext>(
		() => ({
			doc,
			emit: interactive && visible && onEvent ? event => {
				// A docked (non-modal) sheet leaves the rest of the surface live: inert
				// already guards what it visually covers, while the composer's focus and
				// edit events must still reach the guest.
				if (!foreground || !modal || foregroundNodes.has(event.id)) onEvent(event);
			} : NOOP_EMIT,
			tt,
			blobs: blobs ?? EMPTY_BLOBS,
			features: surfaceFeatures,
			focusedId,
			focusEnabled: canFocus,
			onKeySequence: interactive && visible ? onKeySequence : undefined,
			foreground,
			modal,
			covered,
			conversation,
			viewport,
			groupTools,
			openAnnotator,
			openLightbox,
			queryRanges,
		}),
		[doc, onEvent, tt, blobs, surfaceFeatures, focusedId, canFocus, interactive, visible, onKeySequence, foreground, foregroundNodes, modal, covered, conversation, viewport, groupTools, openAnnotator, openLightbox, queryRanges],
	);
	const rootRef = useRef<HTMLDivElement | null>(null);
	const directivesRef = useRef<Map<string, string>>(new Map());
	const scrollerRef = useRef<HTMLElement | null>(null);
	const transcriptPosition = useRef({ pinned: true, top: 0, viewport });
	const hasMain = doc.nodes.has("main");
	const markerElements = useRef<Map<string, HTMLElement>>(new Map());
	const hoverTimerRef = useRef<number | undefined>(undefined);
	const hideTimerRef = useRef<number | undefined>(undefined);
	const pendingHoverRef = useRef<string | undefined>(undefined);
	const hoverSeenRef = useRef(false);
	const motionRef = useRef<Map<string, DOMRect>>(new Map());
	const motionPrimedRef = useRef(false);
	const menuRef = useRef<HTMLDivElement | null>(null);
	const holdRef = useRef<{ timer: number; x: number; y: number; pointerId: number } | null>(null);
	const swipeRef = useRef<SwipeGestureStart | null>(null);
	const suppressClickRef = useRef(false);
	const [hover, setHover] = useState<{ hostId: string; card: TspNode } | null>(null);
	const hoverRef = useRef(hover);
	const [menu, setMenu] = useState<{
		nodeId: string;
		left: number;
		top: number;
		entries: ContextEntry[];
	} | null>(null);
	const [scrollRail, setScrollRail] = useState<{
		markers: readonly { id: string; pct: number }[];
		canScroll: boolean;
		atBottom: boolean;
	}>({ markers: [], canScroll: false, atBottom: true });
	useEffect(() => {
		hoverRef.current = hover;
	}, [hover]);

	const foregroundId = foreground?.id;
	// Only a true modal owns focus and pointer handling; a docked sheet leaves the
	// composer live even while it is the foreground dialog.
	const modalForeground = modal ? foreground : undefined;
	const modalForegroundId = modalForeground?.id;
	useLayoutEffect(() => {
		const root = rootRef.current;
		if (!canFocus || !root || !root.hasAttribute("tabindex")) return;
		const active = document.activeElement;
		const panel = modalForegroundId ? nodeElement(root, modalForegroundId) : null;
		if (panel ? panel.contains(active) : root.contains(active)) return;
		// A non-modal sheet must not pull focus out of a live field (the composer):
		// blurring and refocusing it hides the caret and can drop an IME composition.
		if (!modal && active instanceof HTMLElement && active.closest(".tsp-field")) return;
		const focused = focusedId ? nodeElement(root, focusedId) : null;
		const target = focused && !focused.closest("[inert]") && focused.hasAttribute("tabindex") ? focused : root;
		target.focus({ preventScroll: true });
	}, [canFocus, modal, modalForegroundId, focusedId]);

	// A wire reveal/scroll op is a one-shot directive stored on its node. Act on
	// each directive value once, so a re-render or unrelated host revision does
	// not fight the user's own scrolling. A repeated identical op takes the
	// host clearing/re-setting the field (the wire carries no sequence number).
	useLayoutEffect(() => {
		const root = rootRef.current;
		if (!root || !visible || !interactive) return;
		const seen = directivesRef.current;
		for (const [id, node] of doc.nodes) {
			if (node.props.hidden === true) continue;
			const scroll = node.scroll ?? (isScrollBy(node.props.scroll) ? node.props.scroll : undefined);
			const reveal = node.reveal ?? (isRevealAt(node.props.reveal) ? node.props.reveal : undefined);
			if (!scroll && !reveal) {
				seen.delete(id);
				continue;
			}
			const key = `${scroll ?? ""}|${reveal ?? ""}`;
			if (seen.get(id) === key) continue;
			const element = nodeElement(root, id);
			if (!element) continue;
			if (scroll) scrollNodeIntoDirection(element, scroll);
			if (reveal) revealElement(element, reveal);
			seen.set(id, key);
		}
		for (const id of seen.keys()) {
			if (!doc.nodes.has(id)) seen.delete(id);
		}
	}, [doc, visible, interactive]);

	useEffect(() => {
		const element = rootRef.current;
		if (!element) return;
		const report = () => {
			if (!onResize) return;
			const size: TspSurfaceSize = { width: element.clientWidth, height: element.clientHeight };
			onResize(size);
		};
		report();
		if (typeof ResizeObserver === "undefined") {
			window.addEventListener("resize", report);
			return () => window.removeEventListener("resize", report);
		}
		const observer = new ResizeObserver(report);
		observer.observe(element);
		return () => observer.disconnect();
	}, [onResize]);

	// The right-edge rail mirrors the transcript's user messages and gives a
	// one-click return to the newest row. The surface itself never scrolls when
	// the guest describes `main`/`dock` regions: `main` owns the transcript
	// scroller and `dock` stays pinned.
	useLayoutEffect(() => {
		const root = rootRef.current;
		if (!root) return;
		if (!visible) return;
		const scroller = root.querySelector<HTMLElement>('[data-tsp-region="main"]') ?? root;
		scrollerRef.current = scroller;
		const position = transcriptPosition.current;
		if (position.viewport !== viewport) {
			position.viewport = viewport;
			position.pinned = true;
			position.top = 0;
		}
		if (conversation) scroller.scrollTop = position.pinned ? scroller.scrollHeight : position.top;
		let frame = 0;
		const update = (): void => {
			frame = 0;
			const base = scroller.getBoundingClientRect();
			const height = scroller.scrollHeight;
			const max = Math.max(0, height - scroller.clientHeight);
			const elements = Array.from(
				scroller.querySelectorAll<HTMLElement>('[data-role="zeta.user"], [role="zeta.user"]'),
			);
			const elementsById = new Map<string, HTMLElement>();
			const markers: { id: string; pct: number }[] = [];
			for (const element of elements) {
				const id = element.getAttribute("data-tsp-id");
				if (!id) continue;
				elementsById.set(id, element);
				const top = element.getBoundingClientRect().top - base.top + scroller.scrollTop;
				markers.push({ id, pct: Math.max(0, Math.min(1, top / Math.max(1, height))) });
			}
			markerElements.current = elementsById;
			setScrollRail({
				markers,
				canScroll: max > 2,
				atBottom: max <= 2 || scroller.scrollTop >= max - 4,
			});
		};
		const schedule = (): void => {
			if (frame !== 0) return;
			frame =
				typeof requestAnimationFrame === "function"
					? requestAnimationFrame(update)
					: (setTimeout(update, 16) as unknown as number);
		};
		update();
		const onScroll = () => {
			if (conversation && scroller.clientHeight > 0) {
				position.top = scroller.scrollTop;
				position.pinned = scroller.scrollHeight - scroller.clientHeight - position.top <= 4;
				scroller.dataset.followTail = position.pinned ? "true" : "false";
			}
			schedule();
		};
		scroller.addEventListener("scroll", onScroll, { passive: true });
		const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(() => {
			if (conversation && position.pinned && scroller.clientHeight > 0) scroller.scrollTop = scroller.scrollHeight;
			schedule();
		});
		resize?.observe(scroller);
		resize?.observe(root);
		if (conversation) {
			const content = scroller.querySelector(".tsp-transcript-content");
			if (content) resize?.observe(content);
		}
		const mutation = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(schedule);
		mutation?.observe(scroller, { childList: true, subtree: true });
		return () => {
			scroller.removeEventListener("scroll", onScroll);
			resize?.disconnect();
			mutation?.disconnect();
			if (frame !== 0) {
				if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
				else clearTimeout(frame as unknown as ReturnType<typeof setTimeout>);
			}
		};
	}, [conversation, hasMain, viewport, visible]);

	function clearHoverTimers(): void {
		if (hoverTimerRef.current !== undefined) {
			window.clearTimeout(hoverTimerRef.current);
			hoverTimerRef.current = undefined;
		}
		if (hideTimerRef.current !== undefined) {
			window.clearTimeout(hideTimerRef.current);
			hideTimerRef.current = undefined;
		}
		pendingHoverRef.current = undefined;
	}

	function cancelHold(): void {
		if (!holdRef.current) return;
		window.clearTimeout(holdRef.current.timer);
		holdRef.current = null;
	}

	useLayoutEffect(() => {
		if (interactive && visible && !foregroundId) return;
		clearHoverTimers();
		cancelHold();
		setHover(null);
		setMenu(null);
		setAnnotator(null);
		setLightbox(null);
	}, [interactive, visible, foregroundId]);

	function openContextMenu(nodeId: string, entries: ContextEntry[], clientX: number, clientY: number): void {
		const root = rootRef.current;
		if (!root || entries.length === 0) return;
		const base = root.getBoundingClientRect();
		const width = 224;
		const height = Math.min(entries.length * 27 + 10, Math.max(80, base.height - 8));
		setMenu({
			nodeId,
			left: Math.max(4, Math.min(base.width - width - 4, clientX - base.left)),
			top: Math.max(4, Math.min(base.height - height - 4, clientY - base.top)),
			entries,
		});
	}

	// Layout transitions: measure motion keys before each document update and
	// play the delta after it. New keys fade in; removed keys cannot animate
	// after unmount, so they snap out (a deliberate fallback).
	useLayoutEffect(() => {
		const root = rootRef.current;
		if (!root) return;
		const reduce =
			typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		const animate = motionPrimedRef.current && !reduce;
		const next = new Map<string, DOMRect>();
		for (const element of root.querySelectorAll<HTMLElement>("[data-motion-key]")) {
			const key = element.dataset.motionKey;
			const container = element.closest<HTMLElement>("[data-transition='layout']");
			if (!key || !container) continue;
			// A motion key is scoped to its nearest transition container, so two
			// cards can both use `header` without animating into each other.
			const mapKey = `${container.getAttribute("data-tsp-id") ?? ""}:${key}`;
			const box = element.getBoundingClientRect();
			next.set(mapKey, box);
			if (!animate || typeof element.animate !== "function") continue;
			const duration = Math.max(0, Math.min(1000, Number(container.dataset.transitionMs ?? 200) || 200));
			if (duration === 0) continue;
			const previous = motionRef.current.get(mapKey);
			if (previous) {
				const dx = previous.left - box.left;
				const dy = previous.top - box.top;
				if (dx !== 0 || dy !== 0) {
					element.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], {
						duration,
						easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
					});
				}
			} else {
				element.animate([{ opacity: 0 }, { opacity: 1 }], { duration, easing: "ease-out" });
			}
		}
		motionRef.current = next;
		motionPrimedRef.current = true;
	}, [doc]);

	useEffect(() => {
		return () => {
			clearHoverTimers();
			cancelHold();
		};
		// Timers live in refs; cleanup only at unmount.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// The hovercard replaces the host's title tooltip while it is open; restore
	// the title when the card closes so the native tooltip works again.
	useEffect(() => {
		const root = rootRef.current;
		const host = hover ? root?.querySelector<HTMLElement>(`[data-tsp-id="${CSS.escape(hover.hostId)}"]`) : null;
		if (!host) return;
		const title = host.getAttribute("title");
		host.removeAttribute("title");
		return () => {
			if (title !== null) host.setAttribute("title", title);
		};
	}, [hover]);

	useEffect(() => {
		if (!hover) return;
		const root = rootRef.current;
		const close = (): void => setHover(null);
		const onKey = (event: globalThis.KeyboardEvent): void => {
			if (event.key === "Escape") close();
		};
		document.addEventListener("keydown", onKey, true);
		root?.addEventListener("scroll", close, true);
		return () => {
			document.removeEventListener("keydown", onKey, true);
			root?.removeEventListener("scroll", close, true);
		};
	}, [hover]);

	useEffect(() => {
		if (!menu) return;
		const onKey = (event: globalThis.KeyboardEvent): void => {
			if (event.key === "Escape") {
				event.preventDefault();
				setMenu(null);
			}
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, [menu]);

	const handlePointerOver = (event: ReactPointerEvent<HTMLDivElement>): void => {
		if (modalForeground) return;
		const target = event.target instanceof Element ? event.target : null;
		if (!target) return;
		if (target.closest(".tsp-hovercard")) {
			clearHoverTimers();
			return;
		}
		const host = target.closest<HTMLElement>("[data-hovercard='true']");
		const hostId = host?.getAttribute("data-tsp-id");
		if (!hostId || hoverRef.current?.hostId === hostId || pendingHoverRef.current === hostId) return;
		clearHoverTimers();
		pendingHoverRef.current = hostId;
		hoverTimerRef.current = window.setTimeout(
			() => {
				hoverTimerRef.current = undefined;
				pendingHoverRef.current = undefined;
				const node = doc.nodes.get(hostId);
				const card = node ? propNodeToTspNode(node.props.hovercard, `hovercard:${hostId}`) : undefined;
				if (!card) return;
				hoverSeenRef.current = true;
				setHover({ hostId, card });
			},
			hoverSeenRef.current ? 200 : 350,
		);
	};

	const handlePointerOut = (event: ReactPointerEvent<HTMLDivElement>): void => {
		const related = event.relatedTarget instanceof Element ? event.relatedTarget : null;
		const root = rootRef.current;
		const current = hoverRef.current;
		if (!current) {
			const pending = pendingHoverRef.current;
			const host = pending
				? root?.querySelector<HTMLElement>(`[data-tsp-id="${CSS.escape(pending)}"]`)
				: null;
			if (!host?.contains(related)) clearHoverTimers();
			return;
		}
		const host = root?.querySelector<HTMLElement>(`[data-tsp-id="${CSS.escape(current.hostId)}"]`);
		if (host?.contains(related)) return;
		const card = root?.querySelector<HTMLElement>(
			`.tsp-hovercard[data-hovercard-for="${CSS.escape(current.hostId)}"]`,
		);
		if (card?.contains(related)) return;
		if (hideTimerRef.current !== undefined) window.clearTimeout(hideTimerRef.current);
		hideTimerRef.current = window.setTimeout(() => {
			hideTimerRef.current = undefined;
			setHover(null);
		}, 150);
	};

	const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
		const target = event.target instanceof Element ? event.target : null;
		if (!target) return;
		swipeRef.current = null;
		if (modalForeground) {
			const panel = nodeElement(event.currentTarget, modalForeground.id);
			if (!panel?.contains(target)) event.preventDefault();
			return;
		}
		// A node asking for `actions.swipe` hears throws from this press.
		const swipeHost = target.closest<HTMLElement>("[data-actions-swipe]");
		const swipeId = swipeHost?.getAttribute("data-tsp-id");
		if (swipeHost && swipeId) {
			const scroller = findScrollContainer(target);
			swipeRef.current = {
				x: event.clientX,
				y: event.clientY,
				at: Date.now(),
				id: swipeId,
				scroller: scroller ? { element: scroller, top: scroller.scrollTop } : undefined,
			};
		}
		if (target.closest(".tsp-context-menu")) return;
		if (menuRef.current && !menuRef.current.contains(target)) setMenu(null);
		if (hoverRef.current && !target.closest(".tsp-hovercard")) {
			clearHoverTimers();
			setHover(null);
		}
		// A transcript card can ask to hear presses outside itself. Presses in
		// the dock composer never count; the user is typing, not navigating.
		if (!target.closest('[data-role^="zeta.editor"], .tsp-field')) {
			for (const node of outsideNodes) {
				const outside = asString(asRecord(node.props.actions).outside);
				const element = rootRef.current ? nodeElement(rootRef.current, node.id) : null;
				if (!outside || !element || element.contains(target)) continue;
				ctx.emit({ ev: "action", id: node.id, act: outside });
			}
		}
		// A long press on a touch screen opens the hold menu; a desktop ignores
		// it, as the wire asks.
		if (event.pointerType === "mouse") return;
		const host = target.closest<HTMLElement>("[data-actions-hold='true']");
		const hostId = host?.getAttribute("data-tsp-id");
		const node = hostId ? doc.nodes.get(hostId) : undefined;
		const entries = node ? contextMenuEntries(asRecord(node.props.actions).hold) : [];
		if (!node || entries.length === 0) return;
		cancelHold();
		const x = event.clientX;
		const y = event.clientY;
		const pointerId = event.pointerId;
		const timer = window.setTimeout(() => {
			holdRef.current = null;
			suppressClickRef.current = true;
			openContextMenu(node.id, entries, x, y);
		}, 500);
		holdRef.current = { timer, x, y, pointerId };
	};

	const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
		const hold = holdRef.current;
		if (hold && (Math.abs(event.clientX - hold.x) > 8 || Math.abs(event.clientY - hold.y) > 8)) cancelHold();
	};

	/**
	 * A release ends a possible throw. The side is decided by distance with a
	 * dominant axis (a flick counts too), so a click, a scroll or a diagonal
	 * drag never reaches an action; below the threshold the node springs back.
	 */
	const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
		cancelHold();
		const start = swipeRef.current;
		swipeRef.current = null;
		if (!start || event.button > 0) return;
		// The press scrolled its list: that is scrolling, never a throw.
		if (start.scroller && Math.abs(start.scroller.element.scrollTop - start.scroller.top) > 1) return;
		const direction = swipeDirection(start, { x: event.clientX, y: event.clientY }, Date.now());
		if (!direction) return;
		const node = doc.nodes.get(start.id);
		const action = node ? swipeActionEvent(node, direction) : undefined;
		if (!action) return;
		// A throw is not a click: swallow the activation that may follow it.
		suppressClickRef.current = true;
		ctx.emit(action);
	};

	const cancelSwipe = (): void => {
		cancelHold();
		swipeRef.current = null;
	};

	const handleContextMenu = (event: MouseEvent<HTMLDivElement>): void => {
		if (modalForeground) return;
		const target = event.target instanceof Element ? event.target : null;
		const host = target?.closest<HTMLElement>("[data-tsp-id]");
		const nodeId = host?.getAttribute("data-tsp-id");
		const node = nodeId ? doc.nodes.get(nodeId) : undefined;
		const entries = node ? contextMenuEntries(asRecord(node.props.actions).menu) : [];
		if (!node || entries.length === 0) return;
		event.preventDefault();
		event.stopPropagation();
		openContextMenu(node.id, entries, event.clientX, event.clientY);
	};

	const handleClickCapture = (event: MouseEvent<HTMLDivElement>): void => {
		if (!suppressClickRef.current) return;
		suppressClickRef.current = false;
		event.preventDefault();
		event.stopPropagation();
	};

	const sideNode = laidOut.find(node => node.id === "side");
	const sideCells = sideNode ? sideBasisCells(sideNode) : undefined;
	const sideStyle = {
		...(sideCells === undefined ? {} : {
			"--tsp-side-width": `calc(${sideCells}ch + var(--tsp-gap-md) + 1px)`,
			"--tsp-side-cells": sideCells,
		}),
		"--tsp-background-opacity": `${(1 - (transparency ?? 0)) * 100}%`,
		"--tsp-session-accent": /^#[0-9a-f]{6}$/i.test(asString(state?.accent)) ? state?.accent : undefined,
	} as CSSProperties;
	const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
		if (interactive && visible && lightbox && !event.defaultPrevented && !event.nativeEvent.isComposing) {
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				setLightbox(null);
				return;
			}
			if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
				event.preventDefault();
				event.stopPropagation();
				const delta = event.key === "ArrowLeft" ? -1 : 1;
				stepLightbox(delta);
				return;
			}
			if (event.key !== "Tab") {
				event.stopPropagation();
				return;
			}
		}
		if (!interactive || !visible || !onKeySequence || event.defaultPrevented || event.nativeEvent.isComposing) return;
		const target = event.target;
		if (!(target instanceof Element) || target.closest(".tsp-annotator-overlay, .tsp-context-menu")) return;
		if (modalForeground) event.stopPropagation();
		const { key, ctrlKey, altKey, shiftKey, metaKey, repeat } = event;
		const lower = key.toLowerCase();
		const plain = !ctrlKey && !altKey && !metaKey;
		if (modalForeground && key === "Tab") {
			const root = event.currentTarget;
			const panel = nodeElement(root, modalForeground.id);
			const controls = [...(panel?.querySelectorAll<HTMLElement>(CONTROL_SELECTOR) ?? [])].filter(control =>
				control.tabIndex >= 0 && !control.matches(":disabled") && control.getClientRects().length > 0,
			);
			const index = controls.indexOf(document.activeElement as HTMLElement);
			if (controls.length === 0 || index < 0 || (shiftKey ? index === 0 : index === controls.length - 1)) {
				event.preventDefault();
				event.stopPropagation();
				(controls.at(shiftKey ? -1 : 0) ?? root).focus({ preventScroll: true });
				return;
			}
		}
		const editable = target.closest("input, textarea, [contenteditable='true']");
		if (ctrlKey && !altKey && !metaKey && shiftKey && lower === "v") {
			event.preventDefault();
			event.stopPropagation();
			if (!repeat) getApi().nativePaste();
			return;
		}
		if ((ctrlKey || metaKey) && !altKey) {
			if (lower === "v" || lower === "x") return;
			if (lower === "c" && (document.getSelection()?.isCollapsed === false ||
				((target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) &&
					target.selectionStart !== target.selectionEnd))) return;
		}
		const field = editable?.closest<HTMLElement>(".tsp-field");
		if (field?.dataset.composing === "true" || (field?.dataset.typeahead === "true" && key !== "Escape")) return;
		const composer = field?.closest('[data-role^="zeta.editor"]');
		const commandField = field?.matches('[data-mode="normal"], [data-mode="visual"], [data-mode="replace"], [data-mode="pty"]');
		if (editable && !commandField && key !== "Escape") {
			if (key === "Enter" && (!field || (target instanceof HTMLTextAreaElement && plain && (shiftKey || !composer)))) return;
			const completionKey = composer && target.closest('[data-tsp-region="dock"]') &&
				event.currentTarget.querySelector('.tsp-picker[data-anchor="caret"], [data-role="zeta.autocomplete"]') &&
				["ArrowUp", "ArrowDown", "PageUp", "PageDown"].includes(key);
			const appChord = /^F\d+$/.test(key) || altKey || (ctrlKey && (shiftKey || !["a", "z", "y", "x", "v", "backspace", "delete"].includes(lower)));
			if (key !== "Enter" && !completionKey && !(key === "Tab" && composer) && !appChord) return;
		}
		const action = target.closest<HTMLElement>("[data-actions-click]");
		if (repeat && plain && (key === "Enter" || key === " ") && target.closest(CONTROL_SELECTOR)) {
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		if (!ctrlKey && !altKey && !metaKey && (key === "Enter" || key === " ") && action === target) {
			event.preventDefault();
			if (!repeat) action.click();
			return;
		}
		if (!editable && (key === "Tab" || (target.closest(CONTROL_SELECTOR) && plain && (key === "Enter" || key === " ")))) return;
		if (!modalForeground && (ctrlKey || altKey || metaKey) && appHandleKeyDown(adaptFromReactOrNativeKeyEvent(event.nativeEvent))) {
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		const seq = encodeSurfaceKey(event);
		if (!seq) return;
		event.preventDefault();
		event.stopPropagation();
		if (key !== "Enter" || !repeat) onKeySequence(seq);
	};

	const handlePaste = (event: ReactClipboardEvent<HTMLDivElement>): void => {
		if (!interactive || !visible || !pasteToField || !onEvent) return;
		const target = event.target;
		if (!(target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) || target.readOnly) return;
		const id = target.closest<HTMLElement>(".tsp-field[data-tsp-id]")?.dataset.tspId;
		if (!id) return;
		// A synthetic paste carries clipboard data too; there is no reason to
		// prevent its default and then drop it. Only swallow a paste we can route.
		const paste = routablePaste(pasteClipboard(event.nativeEvent));
		if (!paste) return;
		event.preventDefault();
		// Empty text with files is the clipboard-image cue the guest handles.
		ctx.emit({ ev: "paste", id, text: paste.text, ...(paste.text ? surfacePasteSelection(target) : {}) });
	};

	const outsideNodes = useMemo(
		() =>
			[...doc.nodes.values()].filter(
				node => node.props.hidden !== true && typeof asRecord(node.props.actions).outside === "string",
			),
		[doc],
	);
	return (
		<div
			ref={rootRef}
			className={clsx("tsp-surface", font && `tsp-font-${font}`, className)}
			style={{ ...sideStyle, ...pageDrag.style }}
			data-tsp-surface=""
			data-tsp-scope={scope}
			data-tsp-foreground={foreground ? "true" : undefined}
			data-tsp-palette={styles?.has("zeta-theme") || undefined}
			data-tsp-started={state?.blank === false || undefined}
			data-tsp-closable={closable || undefined}
			data-tsp-input={interactive && visible && onKeySequence ? "true" : undefined}
			inert={!interactive || !visible}
			tabIndex={onKeySequence ? -1 : undefined}
			onKeyDown={handleKeyDown}
			onPaste={handlePaste}
			onPointerOver={handlePointerOver}
			onPointerOut={handlePointerOut}
			onPointerDown={handlePointerDown}
			onPointerMove={handlePointerMove}
			onPointerUp={handlePointerUp}
			onPointerCancel={cancelSwipe}
			onContextMenu={handleContextMenu}
			onClickCapture={handleClickCapture}
		>
			{scopedStyles.map(sheet => (
				<style key={sheet.name} data-tsp-sheet={sheet.name} data-tsp-scope={scope}>
					{sheet.css}
				</style>
			))}
			{interactive && !foreground && closable && onClose ? (
				<>
					<DragGrip drag={pageDrag} label={tt("tsp.movePanel")} hint={tt("tsp.movePanelHint")} />
					<button type="button" className="tsp-button tsp-surface-close" aria-label={tt("common.close")} title={tt("common.close")} onClick={onClose}>
						×
					</button>
				</>
			) : null}
			{laidOut.map(node =>
				node.id === "side" ? (
					<SideRegionContext.Provider key={node.id} value={true}>
						<NodeView node={node} ctx={ctx} depth={0} />
					</SideRegionContext.Provider>
				) : (
					<NodeView key={node.id} node={node} ctx={ctx} depth={0} />
				),
			)}
			{interactive && !foreground && hover ? <HovercardLayer hostId={hover.hostId} card={hover.card} ctx={ctx} /> : null}
			{interactive && lightbox ? (
				<ImageLightbox
					images={lightbox.images}
					index={lightbox.index}
					ctx={ctx}
					onClose={() => setLightbox(null)}
					onStep={stepLightbox}
				/>
			) : null}
			{interactive && !foreground && menu ? (
				<div
					ref={menuRef}
					className="tsp-context-menu"
					role="menu"
					data-node-id={menu.nodeId}
					style={{ left: menu.left, top: menu.top }}
					onPointerDown={event => event.stopPropagation()}
				>
					{menu.entries.map((entry, index) =>
						entry.kind === "separator" ? (
							<div key={`sep-${index}`} className="tsp-context-separator" role="separator" />
						) : entry.kind === "header" ? (
							<div key={`head-${index}`} className="tsp-context-header" role="presentation">
								{entry.label}
							</div>
						) : (
							<button
								key={entry.id}
								type="button"
								role="menuitem"
								className={clsx("tsp-context-item", entry.danger && "tsp-context-danger")}
								disabled={entry.disabled === true || typeof entry.disabled === "string"}
								title={typeof entry.disabled === "string" ? entry.disabled : undefined}
								onClick={() => {
									setMenu(null);
									if (entry.id) ctx.emit({ ev: "action", id: menu.nodeId, act: entry.id });
								}}
							>
								{entry.icon ? <IconGlyph name={entry.icon} /> : null}
								<span className="tsp-context-label">{entry.label}</span>
								{entry.detail ? <span className="tsp-context-detail">{entry.detail}</span> : null}
							</button>
						),
					)}
				</div>
			) : null}
			{interactive && !foreground && scrollRail.markers.length > 0 ? (
				<div className="tsp-scroll-rail" role="navigation" aria-label={tt("tsp.scroll.toMessage")}>
					{scrollRail.markers.map(marker => (
						<button
							key={marker.id}
							type="button"
							className="tsp-scroll-marker"
							style={{ top: `${(marker.pct * 100).toFixed(3)}%` }}
							title={tt("tsp.scroll.toMessage")}
							aria-label={tt("tsp.scroll.toMessage")}
							onClick={() => {
								markerElements.current.get(marker.id)?.scrollIntoView({ block: "center", behavior: "smooth" });
							}}
						/>
					))}
				</div>
			) : null}
			{interactive && !foreground && scrollRail.canScroll && !scrollRail.atBottom ? (
				<button
					type="button"
					className="tsp-scroll-bottom"
					title={tt("tsp.scroll.toBottom")}
					aria-label={tt("tsp.scroll.toBottom")}
					onClick={() => {
						const scroller = scrollerRef.current;
						transcriptPosition.current.pinned = true;
						if (scroller) scroller.scrollTop = scroller.scrollHeight;
					}}
				>
					↓
				</button>
			) : null}
			{annotator ? (
				<TspAnnotatorOverlay
					target={annotator}
					onCancel={() => setAnnotator(null)}
					onDone={picture => {
						const nodeId = annotator.nodeId;
						setAnnotator(null);
						(onEvent ?? NOOP_EMIT)(buildAnnotatorChangeEvent(nodeId, picture));
					}}
				/>
			) : null}
		</div>
	);
}
