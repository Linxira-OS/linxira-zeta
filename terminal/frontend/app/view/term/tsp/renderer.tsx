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
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type CSSProperties,
    type MouseEvent,
    type ReactNode,
} from "react";
import { useI18n, type MessageKey } from "../../../../i18n";
import { MarkdownView, linkAttrs, safeHref, spanClasses } from "./markdown";
import type {
    TspDocument,
    TspEventValue,
    TspNode,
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
}

interface NodeProps {
    readonly node: TspNode;
    readonly ctx: RenderContext;
    readonly depth: number;
}

const NOOP_EMIT = () => {};

const MAX_DEPTH = 256;
/** The surface's top-level regions; the host document root is their synthetic `col`. */
const SURFACE_REGIONS: Readonly<Record<string, true>> = { main: true, dock: true, layer: true, side: true };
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
    return typeof text === "string" ? text : text.map((span) => span.t).join("");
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

function commonStyle(props: Props): CSSProperties {
    const style: CSSProperties = {};
    const grow = asNumber(props.grow);
    const shrink = asNumber(props.shrink);
    if (grow !== undefined) style.flexGrow = grow;
    if (shrink !== undefined) style.flexShrink = shrink;
    const basis = props.basis;
    if (typeof basis === "number") style.flexBasis = `${Math.max(0, basis) * 100}%`;
    else if (basis === "auto" || basis === "content") style.flexBasis = basis;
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
    "button, a, input, select, textarea, [role='option'], [role='menuitem'], [role='menuitemcheckbox'], [role='menuitemradio'], [role='tab'], [role='switch']";

function commonClickHandler(node: TspNode, ctx: RenderContext): ((event: MouseEvent<HTMLElement>) => void) | undefined {
    const act = clickAction(node.props);
    if (!act) return undefined;
    return (event) => {
        // A click on a nested control belongs to that control, as the terminal's
        // topmost hit wins; only clicks on the node's own surface run its action.
        const target = event.target;
        if (target instanceof Element && target !== event.currentTarget && target.closest(CONTROL_SELECTOR)) return;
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
    title?: string;
    role?: string;
    "aria-label"?: string;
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
}

function domAttrs(node: TspNode, ctx: RenderContext, options: DomOptions = {}): DomAttrs {
    const props = node.props;
    const attrs: DomAttrs = {
        className: "",
        style: commonStyle(props),
        "data-tsp-id": node.id,
    };
    const tone = toneOf(props.tone);
    if (tone) attrs["data-tone"] = tone;
    if (props.mark === "pick" || props.mark === "drop") attrs["data-mark"] = props.mark;
    const title = asString(props.title);
    if (title) attrs.title = title;
    const aria = asString(props.aria) || (options.titleAsLabel ? title : "") || options.label;
    if (aria) attrs["aria-label"] = aria;
    const role = asString(props.role);
    if (role) attrs.role = role;
    if (!options.noClick) {
        attrs.onClick = commonClickHandler(node, ctx);
        const dblclick = asRecord(props.actions).dblclick;
        if (typeof dblclick === "string" && dblclick.length > 0) {
            attrs.onDoubleClick = (event) => {
                const target = event.target;
                if (target instanceof Element && target !== event.currentTarget && target.closest(CONTROL_SELECTOR))
                    return;
                event.stopPropagation();
                ctx.emit({ ev: "action", id: node.id, act: dblclick, mods: modifiers(event) });
            };
        }
    }
    return attrs;
}

function renderChildren(node: TspNode, ctx: RenderContext, depth: number): ReactNode {
    return node.children.map((child) => <NodeView key={child.id} node={child} ctx={ctx} depth={depth + 1} />);
}

function gapClass(gap: unknown): string | undefined {
    return gap === "none" || gap === "xs" || gap === "sm" || gap === "md" || gap === "lg"
        ? `tsp-gap-${gap}`
        : undefined;
}

function alignClass(align: unknown): string | undefined {
    return align === "start" || align === "center" || align === "end" || align === "stretch" || align === "baseline"
        ? `tsp-align-${align}`
        : undefined;
}

function justifyClass(justify: unknown): string | undefined {
    return justify === "start" || justify === "between" || justify === "end" ? `tsp-justify-${justify}` : undefined;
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
        <a className="tsp-link" {...linkAttrs(href)} onClick={(event) => event.stopPropagation()}>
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
    return (
        <>
            {text.map((span, index) => {
                const href = safeHref(span.href ?? fallbackHref);
                const content = span.t;
                return href ? (
                    <TextLink key={index} href={href}>
                        <span className={spanClasses(span)}>{content}</span>
                    </TextLink>
                ) : (
                    <span key={index} className={spanClasses(span)}>
                        {content}
                    </span>
                );
            })}
        </>
    );
}

// ═══════════════════════════════════════════════════════════════════════════
// Layout kinds
// ═══════════════════════════════════════════════════════════════════════════

function ColView({ node, ctx, depth }: NodeProps) {
    const dom = domAttrs(node, ctx);
    const props = node.props;
    const region = SURFACE_REGIONS[node.id] ? node.id : undefined;
    return (
        <div
            {...dom}
            data-tsp-region={region}
            className={clsx(dom.className, "tsp-col", gapClass(props.gap), alignClass(props.align))}
        >
            {renderChildren(node, ctx, depth)}
        </div>
    );
}

function RowView({ node, ctx, depth }: NodeProps) {
    const dom = domAttrs(node, ctx);
    const props = node.props;
    return (
        <div
            {...dom}
            className={clsx(
                dom.className,
                "tsp-row",
                gapClass(props.gap),
                alignClass(props.align),
                justifyClass(props.justify),
                props.wrap === true && "tsp-wrap"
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
            className={clsx(
                dom.className,
                "tsp-text",
                wrap,
                truncate,
                props.measure === "prose" && "tsp-measure-prose"
            )}
        >
            <RichText text={text} fallbackHref={fallbackHref} />
        </div>
    );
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
                </div>
            );
        }
        lastNumber = number;
        const foldEntry = foldAt.get(number);
        if (foldEntry && !openFolds.has(foldEntry.index)) {
            const fold = foldEntry.fold;
            const label = asString(
                fold.label,
                fold.from === fold.to ? `… [${fold.from}]` : `… [${fold.from}-${fold.to}]`
            );
            rows.push(
                <button
                    key={`fold-${index}`}
                    type="button"
                    className="tsp-code-line tsp-code-fold"
                    data-tone={toneOf(fold.tone)}
                    onClick={() => {
                        setOpenFolds((current) => {
                            const next = new Set(current);
                            next.add(foldEntry.index);
                            return next;
                        });
                    }}
                >
                    {showNumbers ? <span className="tsp-code-num">{number}</span> : null}
                    <span className="tsp-code-text">{label}</span>
                </button>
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
            </div>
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
            while (
                end < source.length &&
                source[end] !== "\x07" &&
                !(source[end] === "\x1b" && source[end + 1] === "\\")
            )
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
                        {cols.map((col) => (
                            <th key={col.id} data-align={col.align} data-priority={col.priority}>
                                <RichText text={col.head} />
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {rows.map((row) => (
                        <tr key={row.id}>
                            {cols.map((col) => (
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
            onKeyDown={(event) => {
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
            role="listbox"
            style={{ ...dom.style, ...maxStyle }}
            className={clsx(dom.className, "tsp-list")}
            onKeyDown={(event) => {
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
                node.children.map((child) => (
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
                    ref={(element) => {
                        if (element) refs.current.set(item.id, element);
                        else refs.current.delete(item.id);
                    }}
                    type="button"
                    role="tab"
                    className="tsp-tab"
                    aria-selected={active === item.id}
                    data-active={active === item.id}
                    onClick={() => choose(item)}
                    onKeyDown={(event) => {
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
                selected && "tsp-card-selected"
            )}
            data-status={typeof status === "string" ? status : undefined}
            data-selected={selected || undefined}
            onClick={commonClickHandler(node, ctx)}
        >
            {head !== undefined || collapsible ? (
                <header
                    className="tsp-card-head"
                    role={collapsible ? "button" : undefined}
                    tabIndex={collapsible ? 0 : undefined}
                    aria-expanded={collapsible ? open : undefined}
                    onClick={
                        collapsible
                            ? (event) => {
                                  event.stopPropagation();
                                  toggle(ctx);
                              }
                            : undefined
                    }
                    onKeyDown={
                        collapsible
                            ? (event) => {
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
                            ? (event) => {
                                  event.stopPropagation();
                                  toggle(ctx);
                              }
                            : undefined
                    }
                    onKeyDown={
                        collapsible
                            ? (event) => {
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

function KbdView({ node }: NodeProps) {
    const keys = asArray<unknown>(node.props.keys).filter((key): key is string => typeof key === "string");
    return <KbdKeys keys={keys} />;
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
    const glyph = ICON_GLYPHS[name] ?? "◦";
    return (
        <span
            className="tsp-icon"
            role={decorative ? undefined : "img"}
            aria-label={decorative ? undefined : label || name}
            aria-hidden={decorative ? "true" : undefined}
            title={label ?? (name || undefined)}
            data-icon={name}
        >
            {glyph}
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

/** Report one controlled edit: its range event plus the full-value convenience. */
export function emitEditorChange(
    node: Pick<TspNode, "id" | "kind" | "props">,
    oldText: string,
    newText: string,
    cursor: number,
    emit: (event: TspSurfaceEvent) => void
): void {
    for (const event of buildEditorEvents(node, oldText, newText, cursor)) emit(event);
}

/** Events an editor/input reports for one controlled value change. */
export function buildEditorEvents(
    node: Pick<TspNode, "id" | "kind" | "props">,
    oldText: string,
    newText: string,
    cursor: number
): TspSurfaceEvent[] {
    const edit = diffText(oldText, newText);
    const mode = asString(node.props.mode);
    return [
        { ev: "edit", id: node.id, ...edit, cursor },
        { ev: "editor", id: node.id, text: newText, cursor, ...(mode ? { mode } : {}) },
    ];
}

interface EditorLikeProps {
    text?: string;
    cursor?: number;
    placeholder?: TspText;
    prompt?: TspText;
    mode?: string;
    lang?: string;
    readonly?: boolean;
    maxLines?: number;
}

function FieldView({ node, ctx, multiline }: NodeProps & { multiline: boolean }) {
    const props = node.props as EditorLikeProps & Props;
    const value = typeof props.text === "string" ? props.text : "";
    const cursor = asNumber(props.cursor);
    const readonly = props.readonly === true;
    const prompt = asText(props.prompt);
    const mode = asString(props.mode);
    const placeholder = asText(props.placeholder);
    const dom = domAttrs(node, ctx, {
        noClick: true,
        label: multiline ? ctx.tt("tsp.role.editor") : ctx.tt("tsp.role.input"),
    });
    const ref = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);
    const lastEmitRef = useRef<string | null>(null);
    const currentValueRef = useRef(value);
    useLayoutEffect(() => {
        currentValueRef.current = value;
    }, [value]);
    const maxLines = asNumber(props.maxLines);
    const lineCount = Math.max(1, value.split("\n").length);
    const rows = multiline ? Math.max(1, Math.min(maxLines ?? 8, lineCount)) : undefined;

    useLayoutEffect(() => {
        const element = ref.current;
        if (!element || cursor === undefined) return;
        if (lastEmitRef.current === value) {
            lastEmitRef.current = null;
            return;
        }
        try {
            element.setSelectionRange(cursor, cursor);
        } catch {
            // Some input types do not expose a selection; ignore.
        }
    }, [cursor, value]);

    const change = (next: string) => {
        lastEmitRef.current = next;
        const element = ref.current;
        const caret = element?.selectionStart ?? next.length;
        const oldText = currentValueRef.current;
        currentValueRef.current = next;
        emitEditorChange(node, oldText, next, caret, ctx.emit);
    };

    const common = {
        ref: ref as never,
        className: clsx("tsp-field-input", props.lang ? "tsp-mono" : undefined),
        value,
        readOnly: readonly,
        spellCheck: false,
        "aria-label":
            asString(props.aria) ||
            asString(props.title) ||
            (multiline ? ctx.tt("tsp.role.editor") : ctx.tt("tsp.role.input")),
        placeholder: typeof placeholder === "string" ? placeholder : undefined,
        onChange: (event: { target: { value: string } }) => change(event.target.value),
        onFocus: () => ctx.emit({ ev: "focus", id: node.id }),
    };

    return (
        <div {...dom} className={clsx(dom.className, "tsp-field", multiline ? "tsp-editor" : "tsp-input")}>
            {prompt !== undefined ? (
                <span className="tsp-field-prompt">
                    <RichText text={prompt} />
                </span>
            ) : null}
            <div className="tsp-field-body">
                {mode ? <span className="tsp-field-mode">{mode}</span> : null}
                {multiline ? <textarea {...common} rows={rows} /> : <input {...common} type="text" />}
                {value.length === 0 && Array.isArray(placeholder) ? (
                    <div className="tsp-field-placeholder" aria-hidden="true">
                        <RichText text={placeholder as readonly TspSpan[]} />
                    </div>
                ) : null}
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
    node: Pick<TspNode, "id" | "props">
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
    emit: (event: Extract<TspSurfaceEvent, { ev: "action" }>) => void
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
    return (
        <button
            {...dom}
            type="button"
            className={clsx(
                dom.className,
                "tsp-button",
                `tsp-button-${props.variant ?? "default"}`,
                props.size === "sm" && "tsp-button-sm"
            )}
            disabled={disabled || busy}
            title={disabledReason ?? dom.title}
            aria-pressed={typeof props.on === "boolean" ? props.on : undefined}
            data-busy={busy || undefined}
            onClick={(event) => {
                event.stopPropagation();
                emitButtonAction(node, (activation) => ctx.emit({ ...activation, mods: modifiers(event) }));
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
    return (
        <div
            {...dom}
            className={clsx(
                dom.className,
                "tsp-buttons",
                props.variant === "joined" && "tsp-buttons-joined",
                props.variant === "split" && "tsp-buttons-split",
                props.variant === "toolbar" && "tsp-buttons-toolbar",
                props.size === "sm" && "tsp-buttons-sm"
            )}
            role="group"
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
    return asArray<MenuRow | string>(items).map((item) => {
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
    const role =
        row.radio !== undefined ? "menuitemradio" : row.checked !== undefined ? "menuitemcheckbox" : "menuitem";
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
            onClick={(event) => {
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
            onKeyDown={(event) => {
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
                    props.size === "sm" && "tsp-button-sm"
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
                onClick={(event) => {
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
    if (mark?.icon || (icon && !mark)) return <IconGlyph name={mark?.icon ?? icon ?? ""} />;
    const initials = name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? "")
        .join("");
    return (
        <span
            className="tsp-avatar"
            style={{ "--tsp-avatar-hue": avatarHue(mark?.seed ?? name) } as CSSProperties}
            aria-hidden="true"
        >
            {initials || "•"}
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
        .filter((range) => Array.isArray(range) && range.length === 2)
        .map(
            ([from, to]) =>
                [Math.max(0, Math.min(label.length, from)), Math.max(0, Math.min(label.length, to))] as const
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
            </mark>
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
            onClick={() => {
                if (disabled) return;
                if (selected) ctx.emit({ ev: "activate", id: node.id, item: item.id });
                else ctx.emit({ ev: "select", id: node.id, item: item.id });
            }}
            onDoubleClick={() => {
                if (!disabled) ctx.emit({ ev: "activate", id: node.id, item: item.id });
            }}
            onKeyDown={(event) => {
                if (disabled) return;
                if (event.key === "Enter") {
                    event.preventDefault();
                    ctx.emit({ ev: "activate", id: node.id, item: item.id });
                } else if (event.key === " ") {
                    event.preventDefault();
                    ctx.emit({ ev: "select", id: node.id, item: item.id });
                }
            }}
        >
            <span className="tsp-picker-check" aria-hidden="true" data-on={selected || current || undefined}>
                {current ? "●" : selected ? "✓" : ""}
            </span>
            {item.mark || item.icon ? (
                <Avatar mark={item.mark} icon={item.icon} fallback={plainText(item.label)} />
            ) : null}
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
                <span
                    key={index}
                    className="tsp-chip"
                    data-on={chip.on || undefined}
                    data-auto={chip.auto || undefined}
                >
                    {chip.dot ? <span className="tsp-dot" data-tone={toneOf(chip.dot)} /> : null}
                    {chip.text}
                </span>
            ))}
            {item.badges?.map((badge, index) => (
                <span key={index} className="tsp-badge" data-tone={toneOf(badge.tone)} title={badge.title}>
                    {badge.text}
                </span>
            ))}
            {columns.map((column) => (
                <span key={column.id} className="tsp-picker-fact" data-format={column.format}>
                    {factValue(column, item.facts?.[column.id], ctx)}
                </span>
            ))}
        </div>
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
                action.end && "tsp-picker-action-end"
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
    const groups: { type: "group"; entry: PickerGroup }[] = order
        ? order
              .filter(
                  (entry): entry is PickerGroup =>
                      typeof entry === "object" && entry !== null && typeof (entry as PickerGroup).group === "string"
              )
              .map((entry) => ({ type: "group", entry }))
        : [];
    const showSearch = props.query !== null;
    const headActions = actions.filter((action) => action.head);
    const bodyActions = actions.filter((action) => !action.head);

    const itemRows: ReactNode[] = [];
    const pushItem = (id: string) => {
        const item = items.get(id);
        if (!item) return;
        itemRows.push(
            <PickerItemRow
                key={id}
                item={{
                    ...item,
                    hits:
                        item.hits ??
                        (props.hits as Readonly<Record<string, readonly (readonly [number, number])[]>> | undefined)?.[
                            id
                        ],
                }}
                node={node}
                ctx={ctx}
                columns={columns}
                selected={selected === id}
                current={current.has(id)}
            />
        );
    };
    if (order) {
        for (const entry of order) {
            if (typeof entry === "string") pushItem(entry);
        }
    } else {
        for (const id of items.keys()) pushItem(id);
    }
    // Group headers are painted in order; this simpler rendering folds them above the rows they head.
    const orderedRows: ReactNode[] = [];
    if (order && groups.length > 0) {
        for (const entry of order) {
            if (typeof entry === "string") {
                const item = items.get(entry);
                if (!item) continue;
                orderedRows.push(
                    <PickerItemRow
                        key={entry}
                        item={{
                            ...item,
                            hits:
                                item.hits ??
                                (
                                    props.hits as
                                        | Readonly<Record<string, readonly (readonly [number, number])[]>>
                                        | undefined
                                )?.[entry],
                        }}
                        node={node}
                        ctx={ctx}
                        columns={columns}
                        selected={selected === entry}
                        current={current.has(entry)}
                    />
                );
            } else if (entry && typeof entry === "object") {
                orderedRows.push(
                    <div key={`g-${entry.group}`} className="tsp-picker-group" role="presentation">
                        <span>
                            <RichText text={entry.label} />
                        </span>
                        {entry.count !== undefined ? (
                            <span className="tsp-picker-group-count">{entry.count}</span>
                        ) : null}
                    </div>
                );
            }
        }
    }

    const showEmpty = state === "ready" && (order ? orderedRows : itemRows).length === 0;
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
            {headActions.map((action) => (
                <PickerActionButton key={action.id} action={action} node={node} ctx={ctx} />
            ))}
            {showSearch && props.search !== "list" ? (
                <input
                    className="tsp-picker-search"
                    type="text"
                    value={query ?? ""}
                    placeholder={asString(props.placeholder) || undefined}
                    aria-label={asString(props.placeholder) || asString(props.title) || ctx.tt("tsp.role.picker")}
                    onChange={(event) =>
                        ctx.emit({ ev: "change", id: node.id, item: "query", value: event.target.value })
                    }
                    onKeyDown={(event) => {
                        if (event.key === "Enter") ctx.emit({ ev: "action", id: node.id, act: "search" });
                    }}
                />
            ) : null}
            {typeof props.query === "string" ? (
                <span className="tsp-picker-count">
                    {shownCount(order, items)} / {total}
                </span>
            ) : null}
        </div>
    );

    return (
        <div
            {...dom}
            className={clsx(
                dom.className,
                "tsp-picker",
                props.size === "lg" && "tsp-picker-lg",
                props.size === "screen" && "tsp-picker-screen",
                props.density === "snug" && "tsp-picker-snug",
                props.anchor === "composer" && "tsp-picker-composer"
            )}
            data-layout={asString(props.layout, "rows")}
            data-focus={asString(props.focus) || undefined}
            data-scope-style={asString(props.scopeStyle, "column")}
            role="dialog"
            aria-label={asString(props.title) || ctx.tt("tsp.role.picker")}
        >
            {head}
            <div className="tsp-picker-body">
                {scopes.length > 0 && props.scopeStyle !== "rail" ? (
                    <div
                        className="tsp-picker-scopes"
                        role="listbox"
                        aria-label={asString(props.title) || ctx.tt("tsp.role.picker")}
                    >
                        {scopes.map((scope) => (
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
                                {scope.count !== undefined ? (
                                    <span className="tsp-picker-count">{scope.count}</span>
                                ) : null}
                            </button>
                        ))}
                    </div>
                ) : null}
                {scopes.length > 0 && props.scopeStyle === "rail" ? (
                    <div className="tsp-picker-rail" role="tablist">
                        {scopes.map((scope) => (
                            <button
                                key={scope.id}
                                type="button"
                                role="tab"
                                aria-selected={scopeId === scope.id}
                                className="tsp-picker-rail-item"
                                disabled={scope.disabled === true || typeof scope.disabled === "string"}
                                title={typeof scope.disabled === "string" ? scope.disabled : plainText(scope.label)}
                                onClick={() => ctx.emit({ ev: "action", id: node.id, act: "scope", value: scope.id })}
                            >
                                {scope.mark || scope.icon ? (
                                    <Avatar mark={scope.mark} icon={scope.icon} fallback={plainText(scope.label)} />
                                ) : null}
                                {scope.dot ? <span className="tsp-dot" data-tone={toneOf(scope.dot)} /> : null}
                            </button>
                        ))}
                    </div>
                ) : null}
                <div className="tsp-picker-main">
                    {showSearch && props.search === "list" ? (
                        <input
                            className="tsp-picker-search"
                            type="text"
                            value={query ?? ""}
                            placeholder={asString(props.placeholder) || undefined}
                            aria-label={asString(props.placeholder) || ctx.tt("tsp.role.picker")}
                            onChange={(event) =>
                                ctx.emit({ ev: "change", id: node.id, item: "query", value: event.target.value })
                            }
                        />
                    ) : null}
                    {tabs.length > 0 ? (
                        <div className="tsp-tabs tsp-picker-tabs" role="tablist">
                            {tabs.map((tab) => (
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
                                    {tab.count !== undefined ? (
                                        <span className="tsp-picker-count">{tab.count}</span>
                                    ) : null}
                                </button>
                            ))}
                        </div>
                    ) : null}
                    {columns.length > 0 ? (
                        <div className="tsp-picker-columns" role="presentation">
                            <span />
                            <span />
                            {columns.map((column) => (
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
                            className="tsp-picker-list"
                            role="listbox"
                            tabIndex={0}
                            onKeyDown={(event) => {
                                const list = event.currentTarget;
                                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                                    event.preventDefault();
                                    const id = movePickerItem(list, event.key === "ArrowDown" ? 1 : -1);
                                    if (id) ctx.emit({ ev: "select", id: node.id, item: id });
                                } else if (event.key === "Home" || event.key === "End") {
                                    event.preventDefault();
                                    const first = list.querySelector<HTMLElement>('[role="option"][data-item-id]');
                                    const all = list.querySelectorAll<HTMLElement>('[role="option"][data-item-id]');
                                    const target = event.key === "Home" ? first : all[all.length - 1];
                                    if (target) {
                                        target.focus();
                                        const id = target.getAttribute("data-item-id");
                                        if (id) ctx.emit({ ev: "select", id: node.id, item: id });
                                    }
                                } else if (event.key === "Enter" && !event.defaultPrevented && selected) {
                                    event.preventDefault();
                                    ctx.emit({ ev: "activate", id: node.id, item: selected });
                                }
                            }}
                        >
                            {order && groups.length > 0 ? orderedRows : itemRows}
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
                {props.preview !== "none" && node.children.length > 0 ? (
                    <div className="tsp-picker-preview">{renderChildren(node, ctx, depth)}</div>
                ) : null}
            </div>
            {strip ? (
                <div className="tsp-picker-strip">
                    {strip.label !== undefined ? (
                        <span className="tsp-picker-strip-label">
                            <RichText text={strip.label} />
                        </span>
                    ) : null}
                    {strip.items.map((item) => (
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
                        {level.steps.map((step) => (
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
                    {bodyActions.map((action) => (
                        <PickerActionButton key={action.id} action={action} node={node} ctx={ctx} />
                    ))}
                </div>
            ) : null}
        </div>
    );
}

/** Move keyboard focus inside a picker list and return the item it landed on. */
function movePickerItem(list: HTMLElement, delta: number): string | undefined {
    const options = Array.from(list.querySelectorAll<HTMLElement>('[role="option"][data-item-id]'));
    if (options.length === 0) return undefined;
    const at = options.indexOf(document.activeElement as HTMLElement);
    const next = at < 0 ? (delta > 0 ? 0 : options.length - 1) : Math.max(0, Math.min(options.length - 1, at + delta));
    const target = options[next];
    if (!target) return undefined;
    target.focus();
    return target.getAttribute("data-item-id") ?? undefined;
}

function shownCount(
    order: readonly (string | PickerGroup)[] | undefined,
    items: ReadonlyMap<string, PickerItem>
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
                        onChange={(event) => change(event.target.value)}
                    >
                        {options.map((option) => (
                            <option key={option.value} value={option.value} title={option.detail}>
                                {option.label}
                            </option>
                        ))}
                    </select>
                );
            }
            return (
                <div className="tsp-segmented" role="group" aria-label={row.label}>
                    {options.map((option) => (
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
                        onChange={(event) => {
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
                    onChange={(event) => change(event.target.value)}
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
                const next = values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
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
                    {options.map((option) => {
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
    const pages = asArray<{ id: string; label?: string; icon?: string; changed?: number; disabled?: string }>(
        props.pages
    );
    const activePage = asString(props.page);
    const sections = asArray<PrefSection>(props.sections);
    const editing = (props.editing as PrefEditing | null | undefined) ?? null;
    const focus = asString(props.focus);
    const query = typeof props.query === "string" ? props.query : undefined;
    const pageLabel = pages.find((page) => page.id === activePage)?.label;
    return (
        <div
            {...dom}
            className={clsx(dom.className, "tsp-prefs")}
            role="dialog"
            aria-label={asString(props.title) || ctx.tt("tsp.role.prefs")}
            onFocusCapture={(event) => {
                const from = event.relatedTarget as Node | null;
                if (!from || !event.currentTarget.contains(from)) ctx.emit({ ev: "focus", id: node.id });
            }}
        >
            <div className="tsp-prefs-head">
                <h2 className="tsp-prefs-title">{asString(props.title)}</h2>
                <input
                    className="tsp-input tsp-prefs-search"
                    type="text"
                    value={query ?? ""}
                    placeholder={asString(props.placeholder) || undefined}
                    aria-label={asString(props.title) || ctx.tt("tsp.role.prefs")}
                    onChange={(event) =>
                        ctx.emit({ ev: "change", id: node.id, item: "query", value: event.target.value })
                    }
                />
            </div>
            <div className="tsp-prefs-body">
                <nav
                    className="tsp-prefs-pages"
                    role="tablist"
                    aria-label={asString(props.title) || ctx.tt("tsp.role.prefs")}
                >
                    {pages.map((page) => (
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
                    {sections.map((section) => (
                        <section key={section.id} className="tsp-prefs-section">
                            {section.title ? <h4 className="tsp-prefs-section-title">{section.title}</h4> : null}
                            <div className="tsp-prefs-rows">
                                {(section.rows ?? []).map((row) => (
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
                                            {row.warning ? (
                                                <span className="tsp-prefs-warning">{row.warning}</span>
                                            ) : null}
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
    const meta = asTextArray(props.meta);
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
    return (
        <article
            {...dom}
            className={clsx(dom.className, "tsp-tool", props.frame === "inline" ? "tsp-tool-inline" : "tsp-tool-card")}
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
                        ? (event) => {
                              event.stopPropagation();
                              toggle(ctx);
                          }
                        : undefined
                }
                onKeyDown={
                    collapsible
                        ? (event) => {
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
                        {actions.map((action) => (
                            <button
                                key={action.id}
                                type="button"
                                className="tsp-icon-button"
                                title={
                                    typeof action.disabled === "string" ? action.disabled : (action.label ?? action.id)
                                }
                                aria-label={action.label ?? action.id}
                                disabled={action.disabled === true || typeof action.disabled === "string"}
                                onClick={(event) => {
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
            {phases.map((phase) => {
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
                                {(phase.items ?? []).map((item) => (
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
                <span className="tsp-agent-name">{asString(props.name)}</span>
                {asString(props.agent) ? <span className="tsp-badge">{asString(props.agent)}</span> : null}
                {asString(props.model) ? (
                    <span className="tsp-agent-model" title={asString(props.model)}>
                        {asString(props.thinking) ? (
                            <span className="tsp-dot" data-tone={toneOf(props.thinking)} />
                        ) : null}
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
                {stats.done !== undefined ? (
                    <span className="tsp-agent-done" title={`${Math.round(stats.done * 100)}%`}>
                        <span style={{ width: `${Math.max(0, Math.min(1, stats.done)) * 100}%` }} />
                    </span>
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

interface ChartSeries {
    label?: string;
    value: number;
    title?: string;
    tone?: string;
}
interface ChartMark {
    value: number;
    tone?: string;
    title?: string;
}

function ChartView({ node, ctx }: NodeProps) {
    const props = node.props;
    const dom = domAttrs(node, ctx, { label: asString(props.summary) || undefined });
    const kind = props.kind === "heatmap" || props.kind === "bars" || props.kind === "spark" ? props.kind : "spark";
    const size = props.size === "sm" || props.size === "lg" ? props.size : "md";
    const summary = asText(props.summary);
    const token = asString(props.token);
    const rootStyle = { ...dom.style, ...(token ? ({ "--tsp-chart-token": `var(--${token})` } as CSSProperties) : {}) };

    if (kind === "heatmap") {
        const cells = asArray<readonly (number | null)[]>(props.cells);
        const rows = asArray<string>(props.rows);
        const cols = asArray<{ at: number; label: string }>(props.cols);
        const tips = asArray<readonly (string | null)[]>(props.tips);
        const columnCount = cells.reduce((max, row) => Math.max(max, row.length), 0);
        return (
            <div
                {...dom}
                style={rootStyle}
                className={clsx(dom.className, "tsp-chart", `tsp-chart-${size}`)}
                data-kind="heatmap"
            >
                {cols.length > 0 ? (
                    <div
                        className="tsp-heatmap-cols"
                        style={{ gridTemplateColumns: `repeat(${Math.max(1, columnCount)}, 1fr)` }}
                    >
                        {cols.map((col) => (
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
                {summary !== undefined ? (
                    <div className="tsp-chart-summary">
                        <RichText text={summary} />
                    </div>
                ) : null}
            </div>
        );
    }

    const series = asArray<ChartSeries>(props.series).filter((item) => item && Number.isFinite(item.value));
    const marks = asArray<ChartMark>(props.marks).filter((mark) => mark && Number.isFinite(mark.value));
    const values = [...series.map((item) => item.value), ...marks.map((mark) => mark.value)];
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
            <div
                {...dom}
                style={rootStyle}
                className={clsx(dom.className, "tsp-chart", `tsp-chart-${size}`)}
                data-kind="spark"
            >
                <div className="tsp-chart-plot">
                    <svg
                        viewBox={`0 0 ${width} ${height}`}
                        preserveAspectRatio="none"
                        role="img"
                        aria-label={asString(props.summary) || undefined}
                    >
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
                                    <title>{mark.title ?? String(mark.value)}</title>
                                </line>
                            );
                        })}
                        {points.length > 1 ? (
                            <polyline points={points.join(" ")} className="tsp-chart-line" />
                        ) : points.length === 1 ? (
                            <circle
                                cx={0}
                                cy={height - ratio(series[0]!.value) * height}
                                r={2}
                                className="tsp-chart-point"
                            />
                        ) : null}
                    </svg>
                </div>
                {summary !== undefined ? (
                    <div className="tsp-chart-summary">
                        <RichText text={summary} />
                    </div>
                ) : null}
            </div>
        );
    }

    return (
        <div
            {...dom}
            style={rootStyle}
            className={clsx(dom.className, "tsp-chart", `tsp-chart-${size}`)}
            data-kind="bars"
        >
            <div className="tsp-chart-plot tsp-chart-bars-plot">
                {marks.map((mark, index) => (
                    <div
                        key={index}
                        className="tsp-chart-mark tsp-chart-mark-horizontal"
                        data-tone={toneOf(mark.tone)}
                        style={{ bottom: `${ratio(mark.value) * 100}%` }}
                        title={mark.title ?? String(mark.value)}
                    />
                ))}
                <div className="tsp-chart-bars">
                    {series.map((item, index) => (
                        <span
                            key={index}
                            className="tsp-chart-bar"
                            data-tone={toneOf(item.tone)}
                            style={{ height: `${Math.max(0.5, ratio(item.value) * 100)}%` }}
                            title={item.title ?? item.label ?? String(item.value)}
                        >
                            <span className="tsp-chart-bar-label">{item.label ?? ""}</span>
                        </span>
                    ))}
                </div>
            </div>
            {summary !== undefined ? (
                <div className="tsp-chart-summary">
                    <RichText text={summary} />
                </div>
            ) : null}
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
    const parts = asArray<MeterPart>(props.parts).filter((part) => part && Number.isFinite(part.value));
    const marks = asArray<MeterMark>(props.marks).filter((mark) => mark && Number.isFinite(mark.at));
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
            <div
                className="tsp-meter-blocks"
                style={{ gridTemplateColumns: `repeat(${steps}, 1fr)` }}
                aria-hidden="true"
            >
                {Array.from({ length: steps }, (_, index) => (
                    <span
                        key={index}
                        className="tsp-meter-block"
                        data-on={index < filled || undefined}
                        data-tone={tone}
                    />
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

function EffortView({ node }: NodeProps) {
    const level = asString(node.props.level);
    const index = EFFORT_LEVELS[level];
    const known = index !== undefined;
    const max = level === "max";
    return (
        <span
            className={clsx("tsp-effort", max && "tsp-effort-max")}
            role="img"
            aria-label={level}
            title={level}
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

function OverlayView({ node, ctx, depth }: NodeProps) {
    const props = node.props;
    const dom = domAttrs(node, ctx, { noClick: true });
    const anchor = props.anchor;
    const anchorName =
        anchor === "center" || anchor === "top" || anchor === "bottom"
            ? anchor
            : typeof anchor === "string"
              ? anchor
              : asRecord(anchor).node !== undefined
                ? "node"
                : "center";
    const size = props.size === "sm" || props.size === "lg" || props.size === "full" ? props.size : "md";
    const modal = props.modal === true;
    const head = asText(props.head);
    return (
        <div
            {...dom}
            className={clsx(dom.className, "tsp-overlay")}
            data-anchor={anchorName}
            data-size={size}
            data-modal={modal || undefined}
        >
            {modal ? <div className="tsp-overlay-backdrop" aria-hidden="true" /> : null}
            <section
                className="tsp-overlay-card"
                role="dialog"
                aria-modal={modal ? true : undefined}
                aria-label={asString(props.aria) || plainText(head) || undefined}
                onClick={commonClickHandler(node, ctx)}
            >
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
        <div
            {...dom}
            className={clsx(dom.className, "tsp-toast")}
            role="status"
            onClick={commonClickHandler(node, ctx)}
        >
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
                    onClick={(event) => {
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
    switch (node.kind) {
        case "col":
            return <ColView node={node} ctx={ctx} depth={depth} />;
        case "row":
            return <RowView node={node} ctx={ctx} depth={depth} />;
        case "text":
            return <TextNodeView node={node} ctx={ctx} depth={depth} />;
        case "md":
            return <MdNodeView node={node} ctx={ctx} depth={depth} />;
        case "code":
            return <CodeView node={node} ctx={ctx} depth={depth} />;
        case "diff":
            return <DiffView node={node} ctx={ctx} depth={depth} />;
        case "ansi":
            return <AnsiView node={node} ctx={ctx} depth={depth} />;
        case "table":
            return <TableView node={node} ctx={ctx} depth={depth} />;
        case "list":
            return <ListView node={node} ctx={ctx} depth={depth} />;
        case "item":
            return <ItemView node={node} ctx={ctx} depth={depth} />;
        case "tabs":
            return <TabsView node={node} ctx={ctx} depth={depth} />;
        case "card":
            return <CardView node={node} ctx={ctx} depth={depth} />;
        case "section":
            return <SectionView node={node} ctx={ctx} depth={depth} />;
        case "rule":
            return <RuleView node={node} ctx={ctx} depth={depth} />;
        case "spacer":
            return <SpacerView node={node} ctx={ctx} depth={depth} />;
        case "badge":
            return <BadgeView node={node} ctx={ctx} depth={depth} />;
        case "kbd":
            return <KbdView node={node} ctx={ctx} depth={depth} />;
        case "icon":
            return <IconView node={node} ctx={ctx} depth={depth} />;
        case "spinner":
            return <SpinnerView node={node} ctx={ctx} depth={depth} />;
        case "progress":
            return <ProgressView node={node} ctx={ctx} depth={depth} />;
        case "status":
            return <StatusView node={node} ctx={ctx} depth={depth} />;
        case "seg":
            return <SegView node={node} ctx={ctx} depth={depth} />;
        case "kv":
            return <KvView node={node} ctx={ctx} depth={depth} />;
        case "elapsed":
            return <ElapsedView node={node} ctx={ctx} depth={depth} />;
        case "shimmer":
            return <ShimmerView node={node} ctx={ctx} depth={depth} />;
        case "rate":
            return <RateView node={node} ctx={ctx} depth={depth} />;
        case "image":
            return <ImageFallbackView node={node} ctx={ctx} depth={depth} />;
        case "media":
            return <MediaFallbackView node={node} ctx={ctx} depth={depth} />;
        case "web":
            return <WebFallbackView node={node} ctx={ctx} depth={depth} />;
        case "editor":
            return <EditorView node={node} ctx={ctx} depth={depth} />;
        case "input":
            return <InputView node={node} ctx={ctx} depth={depth} />;
        case "button":
            return <ButtonView node={node} ctx={ctx} depth={depth} />;
        case "buttons":
            return <ButtonsView node={node} ctx={ctx} depth={depth} />;
        case "menu":
            return <MenuView node={node} ctx={ctx} depth={depth} />;
        case "picker":
            return <PickerView node={node} ctx={ctx} depth={depth} />;
        case "prefs":
            return <PrefsView node={node} ctx={ctx} depth={depth} />;
        case "tool":
            return <ToolView node={node} ctx={ctx} depth={depth} />;
        case "checklist":
            return <ChecklistView node={node} ctx={ctx} depth={depth} />;
        case "agent":
            return <AgentView node={node} ctx={ctx} depth={depth} />;
        case "chart":
            return <ChartView node={node} ctx={ctx} depth={depth} />;
        case "meter":
            return <MeterView node={node} ctx={ctx} depth={depth} />;
        case "effort":
            return <EffortView node={node} ctx={ctx} depth={depth} />;
        case "rows":
            return <RowsView node={node} ctx={ctx} depth={depth} />;
        case "overlay":
            return <OverlayView node={node} ctx={ctx} depth={depth} />;
        case "toast":
            return <ToastView node={node} ctx={ctx} depth={depth} />;
        default:
            return <UnknownView node={node} ctx={ctx} depth={depth} />;
    }
}

/**
 * The nodes the surface lays out. The host document root is a synthetic `col`
 * holding the top-level regions; flatten it so the region layout applies to
 * `main`/`dock`/`layer`/`side` directly. A document that is not region-shaped
 * renders its roots as they are.
 */
function surfaceRoots(roots: readonly TspNode[]): readonly TspNode[] {
    const root = roots.length === 1 ? roots[0] : undefined;
    if (!root || root.kind !== "col" || !root.children.some((child) => SURFACE_REGIONS[child.id])) return roots;
    // The reconciler always describes all four regions, including an empty
    // `side`. The CSS reserves a right column for any side region, so drop an
    // empty one here: a hidden sidebar must leave the single-column layout.
    return root.children.filter((child) => child.id !== "side" || child.children.length > 0);
}

/**
 * Controlled TSP surface. Render it wherever the host wants a document; the
 * component owns no global state and paints exactly the document it is given.
 */
export function TspSurface({ doc, onEvent, onResize, className }: TspSurfaceProps) {
    const { t: tt } = useI18n();
    const ctx = useMemo<RenderContext>(() => ({ doc, emit: onEvent ?? NOOP_EMIT, tt }), [doc, onEvent, tt]);
    const rootRef = useRef<HTMLDivElement | null>(null);
    const directivesRef = useRef<Map<string, string>>(new Map());
    const scrollerRef = useRef<HTMLElement | null>(null);
    const markerElements = useRef<Map<string, HTMLElement>>(new Map());
    const [scrollRail, setScrollRail] = useState<{
        markers: readonly { id: string; pct: number }[];
        canScroll: boolean;
        atBottom: boolean;
    }>({ markers: [], canScroll: false, atBottom: true });

    // A wire reveal/scroll op is a one-shot directive stored on its node. Act on
    // each directive value once, so a re-render or unrelated host revision does
    // not fight the user's own scrolling. A repeated identical op takes the
    // host clearing/re-setting the field (the wire carries no sequence number).
    useLayoutEffect(() => {
        const root = rootRef.current;
        if (!root) return;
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
    }, [doc]);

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
    useEffect(() => {
        const root = rootRef.current;
        if (!root) return;
        const scroller = root.querySelector<HTMLElement>('[data-tsp-region="main"]') ?? root;
        scrollerRef.current = scroller;
        let frame = 0;
        const update = (): void => {
            frame = 0;
            const base = scroller.getBoundingClientRect();
            const height = scroller.scrollHeight;
            const max = Math.max(0, height - scroller.clientHeight);
            const elements = Array.from(scroller.querySelectorAll<HTMLElement>('[role="zeta.user"]'));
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
        scroller.addEventListener("scroll", schedule, { passive: true });
        const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedule);
        resize?.observe(scroller);
        resize?.observe(root);
        const mutation = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(schedule);
        mutation?.observe(scroller, { childList: true, subtree: true });
        return () => {
            scroller.removeEventListener("scroll", schedule);
            resize?.disconnect();
            mutation?.disconnect();
            if (frame !== 0) {
                if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
                else clearTimeout(frame as unknown as ReturnType<typeof setTimeout>);
            }
        };
    }, [doc]);

    const roots = doc.rootIds.map((id) => doc.nodes.get(id)).filter((node): node is TspNode => node !== undefined);
    const laidOut = surfaceRoots(roots);
    return (
        <div ref={rootRef} className={clsx("tsp-surface", className)} data-tsp-surface="">
            {laidOut.map((node) => (
                <NodeView key={node.id} node={node} ctx={ctx} depth={0} />
            ))}
            {scrollRail.markers.length > 0 ? (
                <div className="tsp-scroll-rail" role="navigation" aria-label={tt("tsp.scroll.toMessage")}>
                    {scrollRail.markers.map((marker) => (
                        <button
                            key={marker.id}
                            type="button"
                            className="tsp-scroll-marker"
                            style={{ top: `${(marker.pct * 100).toFixed(3)}%` }}
                            title={tt("tsp.scroll.toMessage")}
                            aria-label={tt("tsp.scroll.toMessage")}
                            onClick={() => {
                                markerElements.current
                                    .get(marker.id)
                                    ?.scrollIntoView({ block: "center", behavior: "smooth" });
                            }}
                        />
                    ))}
                </div>
            ) : null}
            {scrollRail.canScroll && !scrollRail.atBottom ? (
                <button
                    type="button"
                    className="tsp-scroll-bottom"
                    title={tt("tsp.scroll.toBottom")}
                    aria-label={tt("tsp.scroll.toBottom")}
                    onClick={() => {
                        const scroller = scrollerRef.current;
                        scroller?.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
                    }}
                >
                    ↓
                </button>
            ) : null}
        </div>
    );
}
