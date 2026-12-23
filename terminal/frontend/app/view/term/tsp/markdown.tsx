// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

/**
 * A deliberately small, dependency-free Markdown renderer for TSP `md` nodes.
 *
 * It covers the dialect zetacode emits (headings, paragraphs, emphasis,
 * links, inline/fenced code, lists, blockquotes, rules and pipe tables) and
 * returns React nodes only. Nothing is parsed into HTML, so untrusted text
 * cannot inject markup.
 */

import { Fragment, type MouseEvent as ReactMouseEvent, type ReactNode, useState } from "react";
import { t as translate, useI18n } from "../../../../i18n";
import { MathTex } from "./math";
import { MermaidDiagram, type MermaidLabels } from "./mermaid";
import type { TspSpan } from "./render-types";

/** URL schemes a rendered link may use. */
const SAFE_PROTOCOLS: Readonly<Record<string, true>> = {
    "http:": true,
    "https:": true,
    "mailto:": true,
    "file:": true,
    "local:": true,
    "artifact:": true,
};

/**
 * Return `href` when it is a link a surface may open, else `undefined`.
 * Rejects control characters and every scheme not in {@link SAFE_PROTOCOLS}.
 */
export function safeHref(href: unknown): string | undefined {
    if (typeof href !== "string" || href.length === 0) return undefined;
    if (/[\u0000-\u001f\u007f]/.test(href)) return undefined;
    if (href.startsWith("//") || href.startsWith("\\\\")) return undefined;
    if (/^data:image\/(?:png|jpeg|gif|webp|avif);/i.test(href)) return href;
    if (href.startsWith("#") || href.startsWith("?") || href.startsWith("/")) return href;
    if (href.startsWith("./") || href.startsWith("../")) return href;
    const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(href);
    if (!scheme) return href;
    return SAFE_PROTOCOLS[`${scheme[1].toLowerCase()}:`] === true ? href : undefined;
}

/** Classification of a Markdown link destination before it is opened. */
export type MarkdownLinkKind = "external" | "file" | "internal" | "relative" | "anchor";

export interface MarkdownLinkPlan {
    /** What kind of navigation the destination needs. */
    readonly kind: MarkdownLinkKind;
    /** The safe destination exactly as authored. */
    readonly href: string;
    /** Lower-case scheme when the destination has one. */
    readonly scheme?: string;
    /** Filesystem path for `file:`, internal/relative links (line suffix removed). */
    readonly path?: string;
    /** True when `path` is relative to the session/workspace root. */
    readonly relative?: boolean;
    readonly line?: number;
    readonly column?: number;
}

function splitLineSuffix(value: string): { path: string; line?: number; column?: number } {
    const match = /^(.*?)(?::(\d+))(?::(\d+))?$/.exec(value);
    if (!match || !match[1] || /^[A-Za-z]$/.test(match[1])) return { path: value };
    const line = Number(match[2]);
    const column = match[3] === undefined ? undefined : Number(match[3]);
    if (!Number.isFinite(line) || (column !== undefined && !Number.isFinite(column))) return { path: value };
    return {
        path: match[1],
        line,
        ...(column === undefined ? {} : { column }),
    };
}

function parseFileHref(raw: string): { path: string; relative: boolean; line?: number; column?: number } | undefined {
    if (!/^file:/i.test(raw)) return undefined;
    const rest = raw.slice(5);
    let decoded: string;
    let relative: boolean;
    if (rest.startsWith("//")) {
        try {
            const url = new URL(`file:${rest}`);
            const pathname = decodeURIComponent(url.pathname);
            decoded = url.host && url.host.toLowerCase() !== "localhost" ? `//${url.host}${pathname}` : pathname;
            relative = false;
        } catch {
            return undefined;
        }
    } else {
        try {
            decoded = decodeURIComponent(rest);
        } catch {
            return undefined;
        }
        relative = !/^(?:\/|\\\\|[A-Za-z]:[\\/])/.test(decoded);
    }
    if (!decoded || /[\u0000-\u001f\u007f]/.test(decoded)) return undefined;
    if (/^\/[A-Za-z]:[\\/]/.test(decoded)) decoded = decoded.slice(1);
    const suffix = splitLineSuffix(decoded);
    if (!suffix.path) return undefined;
    return {
        path: suffix.path,
        relative,
        ...(suffix.line === undefined ? {} : { line: suffix.line }),
        ...(suffix.column === undefined ? {} : { column: suffix.column }),
    };
}

function parseInternalHref(
    raw: string,
    scheme: "local" | "artifact"
): { path: string; line?: number; column?: number } | undefined {
    const prefix = `${scheme}:`;
    if (!raw.toLowerCase().startsWith(prefix)) return undefined;
    let rest = raw.slice(prefix.length);
    if (!rest.startsWith("//")) return undefined;
    rest = rest.slice(2);
    if (!rest || rest.startsWith("/")) return undefined;
    let decoded: string;
    try {
        decoded = decodeURIComponent(rest);
    } catch {
        return undefined;
    }
    if (/[\u0000-\u001f\u007f]/.test(decoded)) return undefined;
    decoded = decoded.replace(/\\/g, "/");
    if (decoded.split("/").some(segment => segment === "..")) return undefined;
    const suffix = splitLineSuffix(decoded);
    if (!suffix.path) return undefined;
    return {
        path: suffix.path,
        ...(suffix.line === undefined ? {} : { line: suffix.line }),
        ...(suffix.column === undefined ? {} : { column: suffix.column }),
    };
}

/**
 * Classify a Markdown link destination and reject anything a TSP surface must
 * never navigate to (`javascript:`, `data:`, protocol-relative URLs, unknown
 * schemes, control characters).
 */
export function classifyMarkdownHref(raw: unknown): MarkdownLinkPlan | undefined {
    if (typeof raw !== "string" || raw.length === 0) return undefined;
    if (/[\u0000-\u001f\u007f]/.test(raw)) return undefined;
    const href = raw.trim();
    if (!href || /^data:/i.test(href)) return undefined;
    if (href.startsWith("//") || href.startsWith("\\\\")) return undefined;
    if (href.startsWith("#")) return { kind: "anchor", href };
    if (href.startsWith("?") || href.startsWith("/") || href.startsWith("./") || href.startsWith("../")) {
        return { kind: "relative", href, relative: true, path: href };
    }
    const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(href);
    if (!scheme) return { kind: "relative", href, relative: true, path: href };
    const proto = scheme[1].toLowerCase();
    if (proto === "http" || proto === "https" || proto === "mailto") {
        return { kind: "external", href, scheme: proto };
    }
    if (proto === "file") {
        const parsed = parseFileHref(href);
        if (!parsed) return undefined;
        return { kind: "file", href, scheme: proto, ...parsed };
    }
    if (proto === "local" || proto === "artifact") {
        const parsed = parseInternalHref(href, proto);
        if (!parsed) return undefined;
        return { kind: "internal", href, scheme: proto, ...parsed };
    }
    return undefined;
}

/** Safe destination for an inline Markdown link (`data:` is never linkable). */
export function safeLinkHref(raw: unknown): string | undefined {
    return classifyMarkdownHref(raw)?.href;
}

/** A link's stable attributes (`_blank` only for network destinations). */
export function linkAttrs(href: string): Record<string, string> {
    const external = /^https?:/i.test(href);
    return external ? { href, target: "_blank", rel: "noopener noreferrer" } : { href };
}

export interface MarkdownLinkEnvironment {
    readonly openExternal?: (url: string) => void;
    readonly openMarkdownLink?: (href: string) => void;
    readonly openWindow?: (url: string) => void;
}

interface ElectronLinkApi {
    openExternal?: (url: string) => void;
    openMarkdownLink?: (href: string) => void;
}

function readElectronLinkApi(): ElectronLinkApi | undefined {
    if (typeof window === "undefined") return undefined;
    const host = window as Window & { api?: unknown };
    const candidate = host.api;
    if (!candidate || typeof candidate !== "object") return undefined;
    const record: Record<string, unknown> = candidate as Record<string, unknown>;
    const openExternal = typeof record.openExternal === "function" ? record.openExternal : undefined;
    const openMarkdownLink = typeof record.openMarkdownLink === "function" ? record.openMarkdownLink : undefined;
    if (!openExternal && !openMarkdownLink) return undefined;
    return {
        ...(openExternal ? { openExternal: openExternal as (url: string) => void } : {}),
        ...(openMarkdownLink ? { openMarkdownLink: openMarkdownLink as (href: string) => void } : {}),
    };
}

function defaultMarkdownLinkEnvironment(): MarkdownLinkEnvironment {
    const api = readElectronLinkApi();
    return {
        ...(api?.openExternal ? { openExternal: (url: string) => api.openExternal!(url) } : {}),
        ...(api?.openMarkdownLink ? { openMarkdownLink: (href: string) => api.openMarkdownLink!(href) } : {}),
        openWindow: (url: string) => {
            try {
                window.open(url, "_blank", "noopener,noreferrer");
            } catch {
                // ignore popup failures
            }
        },
    };
}

/**
 * Route one TSP Markdown link click through the safe Electron bridge. Returns
 * true when the click was handled (and default navigation should be blocked).
 */
export function activateMarkdownLink(
    href: string,
    environment: MarkdownLinkEnvironment = defaultMarkdownLinkEnvironment(),
    plan: MarkdownLinkPlan | undefined = classifyMarkdownHref(href)
): boolean {
    if (!plan) return false;
    if (plan.kind === "anchor") return false;
    if (plan.kind === "external") {
        if (environment.openExternal) {
            environment.openExternal(plan.href);
            return true;
        }
        if (environment.openWindow && /^https?:/i.test(plan.href)) {
            environment.openWindow(plan.href);
            return true;
        }
        return false;
    }
    if (environment.openMarkdownLink) {
        environment.openMarkdownLink(plan.href);
        return true;
    }
    if (environment.openExternal) {
        environment.openExternal(plan.href);
        return true;
    }
    return false;
}

function linkClickHandler(href: string): (event: ReactMouseEvent<HTMLAnchorElement>) => void {
    return event => {
        event.stopPropagation();
        const plan = classifyMarkdownHref(href);
        if (!plan) {
            event.preventDefault();
            return;
        }
        if (plan.kind === "anchor") return;
        const handled = activateMarkdownLink(href, undefined, plan);
        if (handled || plan.kind !== "external") event.preventDefault();
    };
}

/** Space-separated token classes carried by a `TspSpan`. */
export function spanClasses(span: TspSpan): string {
    const classes = ["tsp-span"];
    for (const token of (span.s ?? "").split(/\s+/)) {
        if (!token) continue;
        if (/^[A-Za-z][\w.-]*$/.test(token)) classes.push(`tsp-tok-${token}`);
    }
    if (span.fx === "shimmer") classes.push("tsp-fx-shimmer");
    else if (span.fx === "pulse") classes.push("tsp-fx-pulse");
    return classes.join(" ");
}

type MdAlign = "start" | "center" | "end";

type MdBlock =
    | { type: "code"; lang?: string; text: string }
    | { type: "svg"; text: string }
    | { type: "diff"; text: string }
    | { type: "tree"; text: string }
    | { type: "heading"; level: number; text: string }
    | { type: "rule" }
    | { type: "quote"; blocks: MdBlock[] }
    | { type: "callout"; kind: string; title?: string; blocks: MdBlock[]; text?: string }
    | { type: "details"; summary?: string; blocks: MdBlock[] }
    | { type: "tabs"; tabs: { label?: string; blocks: MdBlock[] }[] }
    | { type: "columns"; columns: MdBlock[][] }
    | { type: "cards"; cards: { title?: string; blocks: MdBlock[] }[] }
    | { type: "timeline"; steps: { title: string; text: string; status?: string }[] }
    | { type: "stats"; items: { label: string; before?: string; after?: string; value?: string; delta?: string }[] }
    | { type: "list"; ordered: boolean; items: MdListItem[] }
    | { type: "table"; head: string[]; align: MdAlign[]; rows: string[][] }
    | { type: "paragraph"; text: string };

interface MdListItem {
    text: string;
    depth: number;
    /** Whether this item uses an ordered (`1.`) marker at its own list level. */
    ordered: boolean;
    /** Checkbox state for a task-list item; `undefined` for a plain item. */
    task?: boolean;
    /** Nested block content (indented fenced code, loose paragraphs) in the item. */
    blocks: MdBlock[];
    children: MdListItem[];
}

interface FenceOpen {
    readonly marker: "`" | "~";
    readonly length: number;
    readonly lang?: string;
    readonly indent: string;
}

const FENCE_OPEN = /^(\s*)(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^\s*(`{3,}|~{3,})\s*$/;

function parseFenceOpen(line: string): FenceOpen | null {
    const match = FENCE_OPEN.exec(line);
    if (!match) return null;
    const run = match[2]!;
    const rest = match[3] ?? "";
    const marker = run[0] as "`" | "~";
    // CommonMark: a backtick fence's info string cannot contain a backtick.
    if (marker === "`" && rest.includes("`")) return null;
    const info = rest.trim();
    const first = info ? info.split(/\s+/)[0] : undefined;
    const lang = first && !first.includes("=") ? first.replace(/^\{\.?|\}$/g, "") || undefined : undefined;
    return { marker, length: run.length, indent: match[1] ?? "", ...(lang ? { lang } : {}) };
}

function isFenceClose(line: string, open: FenceOpen): boolean {
    const match = FENCE_CLOSE.exec(line);
    if (!match) return false;
    const run = match[1]!;
    return run[0] === open.marker && run.length >= open.length;
}
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const SETEXT = /^\s{0,3}(=+|-+)\s*$/;
const RULE = /^\s{0,3}((\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$/;
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TASK_MARKER = /^\[([ xX])\]\s+(.*)$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)+\|?\s*$/;
const REF_DEFINITION = /^\s{0,3}\[([^\]\n]+)\]:\s*<?([^\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*$/;

function splitTableRow(line: string): string[] {
    let body = line.trim();
    if (body.startsWith("|")) body = body.slice(1);
    if (body.endsWith("|")) body = body.slice(0, -1);
    const cells: string[] = [];
    let current = "";
    for (let i = 0; i < body.length; i++) {
        const char = body[i];
        if (char === "\\" && body[i + 1] === "|") {
            current += "|";
            i++;
        } else if (char === "|") {
            cells.push(current.trim());
            current = "";
        } else {
            current += char;
        }
    }
    cells.push(current.trim());
    return cells;
}

function tableAlign(separator: string): MdAlign {
    const body = separator.trim();
    if (body.startsWith(":") && body.endsWith(":")) return "center";
    if (body.endsWith(":")) return "end";
    return "start";
}

function stripIndent(line: string, count: number): string {
    let removed = 0;
    let index = 0;
    while (index < line.length && removed < count) {
        if (line[index] === " ") removed++;
        else if (line[index] === "\t") removed += 2;
        else break;
        index++;
    }
    return line.slice(index);
}

function buildListItems(lines: readonly string[]): MdListItem[] {
    const roots: MdListItem[] = [];
    const stack: { depth: number; item: MdListItem }[] = [];
    let fence: {
        lang?: string;
        indent: number;
        open: FenceOpen;
        body: string[];
        item: MdListItem;
    } | null = null;
    let paragraph: { item: MdListItem; lines: string[] } | null = null;
    let blank = false;

    const flushParagraph = () => {
        if (!paragraph) return;
        const text = paragraph.lines.join(" ").trim();
        if (text) paragraph.item.blocks.push({ type: "paragraph", text });
        paragraph = null;
    };
    const finishFence = () => {
        if (!fence) return;
        const { indent, lang, body, item } = fence;
        item.blocks.push({
            type: "code",
            lang,
            text: body.map((entry) => stripIndent(entry, indent)).join("\n"),
        });
        fence = null;
    };

    for (const line of lines) {
        if (fence) {
            if (isFenceClose(line, fence.open)) finishFence();
            else fence.body.push(line);
            continue;
        }
        if (line.trim() === "") {
            flushParagraph();
            blank = true;
            continue;
        }
        const current = stack.at(-1)?.item;
        const match = LIST_ITEM.exec(line);
        if (match) {
            flushParagraph();
            const depth = Math.floor(match[1].replace(/\t/g, "  ").length / 2);
            let text = match[3];
            let task: boolean | undefined;
            const taskMatch = TASK_MARKER.exec(text);
            if (taskMatch) {
                task = taskMatch[1].toLowerCase() === "x";
                text = taskMatch[2];
            }
            const ordered = /^\d/.test(match[2]);
            const item: MdListItem = { text, depth, ordered, blocks: [], children: [] };
            if (task !== undefined) item.task = task;
            while (stack.length > 0 && stack.at(-1)!.depth >= depth) stack.pop();
            if (stack.length === 0) roots.push(item);
            else stack.at(-1)!.item.children.push(item);
            stack.push({ depth, item });
            blank = false;
            continue;
        }
        if (!current) continue;
        const fenceStart = parseFenceOpen(line);
        if (fenceStart) {
            flushParagraph();
            fence = {
                lang: fenceStart.lang,
                indent: /^\s*/.exec(line)?.[0].length ?? 0,
                open: fenceStart,
                body: [],
                item: current,
            };
            blank = false;
            continue;
        }
        if (paragraph) {
            paragraph.lines.push(line.trim());
        } else if (blank) {
            paragraph = { item: current, lines: [line.trim()] };
        } else {
            current.text += ` ${line.trim()}`;
        }
        blank = false;
    }
    flushParagraph();
    finishFence();
    return roots;
}

function normalizeRefLabel(label: string): string {
    return label.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Pull `[label]: url` definitions out of the source (but never out of a fence). */
function collectReferences(source: string): { body: string; refs: Map<string, string> } {
    const lines = source.replace(/\r\n?/g, "\n").split("\n");
    const body: string[] = [];
    const refs = new Map<string, string>();
    let fence: FenceOpen | null = null;
    for (const line of lines) {
        if (fence) {
            body.push(line);
            if (isFenceClose(line, fence)) fence = null;
            continue;
        }
        const fenceStart = parseFenceOpen(line);
        if (fenceStart) {
            fence = fenceStart;
            body.push(line);
            continue;
        }
        const match = REF_DEFINITION.exec(line);
        if (match) {
            refs.set(normalizeRefLabel(match[1]), match[2]);
            continue;
        }
        body.push(line);
    }
    return { body: body.join("\n"), refs };
}

const CALLOUT_KINDS: Readonly<Record<string, { kind: string; title: string }>> = {
    note: { kind: "note", title: "Note" },
    tip: { kind: "tip", title: "Tip" },
    important: { kind: "important", title: "Important" },
    warning: { kind: "warning", title: "Warning" },
    caution: { kind: "caution", title: "Caution" },
    inference: { kind: "inference", title: "Inference" },
    danger: { kind: "danger", title: "Danger" },
    success: { kind: "success", title: "Success" },
    info: { kind: "info", title: "Info" },
};

function calloutMeta(raw: string | undefined): { kind: string; title: string } {
    const key = (raw ?? "note").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 24) || "note";
    return CALLOUT_KINDS[key] ?? { kind: key, title: key.charAt(0).toUpperCase() + key.slice(1) };
}

/** Elements an inline SVG figure may contain; anything else is dropped with its subtree. */
const SVG_ELEMENTS: Readonly<Record<string, true>> = {
    svg: true,
    g: true,
    defs: true,
    symbol: true,
    use: true,
    marker: true,
    pattern: true,
    mask: true,
    clippath: true,
    lineargradient: true,
    radialgradient: true,
    stop: true,
    filter: true,
    feblend: true,
    fecolormatrix: true,
    fecomponenttransfer: true,
    fecomposite: true,
    feconvolvematrix: true,
    fediffuselighting: true,
    fedisplacementmap: true,
    fedistantlight: true,
    fedropshadow: true,
    feflood: true,
    fefunca: true,
    fefuncb: true,
    fefuncg: true,
    fefuncr: true,
    fegaussianblur: true,
    feimage: true,
    femerge: true,
    femergenode: true,
    femorphology: true,
    feoffset: true,
    fepointlight: true,
    fespecularlighting: true,
    fespotlight: true,
    fetile: true,
    feturbulence: true,
    circle: true,
    ellipse: true,
    rect: true,
    line: true,
    polyline: true,
    polygon: true,
    path: true,
    text: true,
    tspan: true,
    textpath: true,
    title: true,
    desc: true,
    image: true,
};

/**
 * SVG elements removed together with everything they contain: they carry HTML
 * or scripting, so nothing inside them may survive.
 */
const SVG_VOIDED: Readonly<Record<string, true>> = {
    script: true,
    foreignobject: true,
    iframe: true,
    object: true,
    embed: true,
    "annotation-xml": true,
    import: true,
};

/** SVG attributes kept as authored; every other attribute is dropped. */
const SVG_ATTRIBUTES: Readonly<Record<string, true>> = {
    id: true, class: true, style: true, transform: true, viewbox: true, width: true, height: true, x: true, y: true,
    x1: true, y1: true, x2: true, y2: true, cx: true, cy: true, r: true, rx: true, ry: true, d: true, points: true,
    fill: true, "fill-opacity": true, "fill-rule": true, stroke: true, "stroke-width": true, "stroke-opacity": true,
    "stroke-linecap": true, "stroke-linejoin": true, "stroke-dasharray": true, "stroke-dashoffset": true,
    "stroke-miterlimit": true, opacity: true, color: true, "font-family": true, "font-size": true, "font-style": true,
    "font-weight": true, "text-anchor": true, "dominant-baseline": true, "letter-spacing": true,
    "text-decoration": true, offset: true, "stop-color": true, "stop-opacity": true, gradientunits: true,
    gradienttransform: true, patternunits: true, patterntransform: true, spreadmethod: true, clippathunits: true,
    maskunits: true, maskcontentunits: true, preserveaspectratio: true, "clip-path": true, "clip-rule": true,
    mask: true, filter: true, "marker-start": true, "marker-mid": true, "marker-end": true, markerwidth: true,
    markerheight: true, markerunits: true, refx: true, refy: true, orient: true, "paint-order": true,
    "shape-rendering": true, "vector-effect": true, pathlength: true, version: true, role: true, "aria-label": true,
    xmlns: true, "xmlns:xlink": true, "xlink:href": true, href: true, fx: true, fy: true, fr: true, in: true,
    in2: true, result: true, stddeviation: true, values: true, type: true, mode: true, operator: true, k1: true,
    k2: true, k3: true, k4: true, order: true, kernelmatrix: true, divisor: true, bias: true, targetx: true,
    targety: true, edgemode: true, preservealpha: true, surfacescale: true, diffuseconstant: true,
    specularconstant: true, specularexponent: true, limitingconeangle: true, pointsatx: true, pointsaty: true,
    pointsatz: true, z: true, scale: true, xchannelselector: true, ychannelselector: true, basefrequency: true,
    numoctaves: true, seed: true, stitchtiles: true, radius: true, tablevalues: true, slope: true, intercept: true,
    amplitude: true, exponent: true, azimuth: true, elevation: true, lengthadjust: true, textlength: true,
    startoffset: true, method: true, spacing: true, side: true, unselectable: true,
};

/** A CSS `url()` inside an inline `style` may only reference a same-document paint server. */
function sanitizeSvgCss(css: string): string | null {
    if (/@import|javascript:|vbscript:|expression\s*\(|-moz-binding|behavior\s*:|<|>/i.test(css)) return null;
    for (const match of css.matchAll(/url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi)) {
        const target = (match[1] ?? match[2] ?? match[3] ?? "").trim();
        if (!target.startsWith("#")) return null;
    }
    return css;
}

/**
 * Parse one start/end tag at `source[from]`, returning the tag name, its
 * attributes and the index just past the tag. Returns `null` when the tag is
 * malformed; the caller then rejects the whole figure.
 */
function parseSvgTag(
    source: string,
    from: number
): { name: string; attrs: [string, string][]; selfClosing: boolean; end: number } | null {
    // Caller guarantees source[from] === "<".
    let index = from + 1;
    const closing = source[index] === "/";
    if (closing) index++;
    const nameStart = index;
    while (index < source.length && /[A-Za-z0-9_:.-]/.test(source[index]!)) index++;
    if (index === nameStart) return null;
    const name = source.slice(nameStart, index).toLowerCase();
    const attrs: [string, string][] = [];
    for (;;) {
        while (index < source.length && /\s/.test(source[index]!)) index++;
        if (index >= source.length) return null;
        if (source[index] === ">") return { name, attrs, selfClosing: false, end: index + 1 };
        if (source[index] === "/" && source[index + 1] === ">") {
            return { name, attrs, selfClosing: true, end: index + 2 };
        }
        const attrStart = index;
        while (index < source.length && !/[\s=/>]/.test(source[index]!)) index++;
        if (index === attrStart) return null;
        const attrName = source.slice(attrStart, index).toLowerCase();
        while (index < source.length && /\s/.test(source[index]!)) index++;
        if (source[index] !== "=") {
            attrs.push([attrName, ""]);
            continue;
        }
        index++;
        while (index < source.length && /\s/.test(source[index]!)) index++;
        const quote = source[index];
        if (quote === '"' || quote === "'") {
            const valueStart = ++index;
            while (index < source.length && source[index] !== quote) index++;
            if (index >= source.length) return null;
            attrs.push([attrName, source.slice(valueStart, index)]);
            index++;
        } else {
            const valueStart = index;
            while (index < source.length && !/[\s>]/.test(source[index]!)) index++;
            if (index === valueStart) return null;
            attrs.push([attrName, source.slice(valueStart, index)]);
        }
    }
}

/**
 * Escape an attribute value or CDATA body. Text nodes themselves cannot hold
 * `<` (the scanner splits on it), so this covers every value that survives.
 */
function escapeSvgAttribute(value: string): string {
    return value
        .replace(/&(?!(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);)/gi, "&amp;")
        .replace(/[<>"']/g, (char) =>
            char === "<" ? "&lt;" : char === ">" ? "&gt;" : char === '"' ? "&quot;" : "&#39;"
        );
}

/**
 * Sanitize an inline SVG figure by allowlist: only known SVG elements and
 * presentation attributes survive, `href`/`xlink:href` must be same-document
 * fragments, and CSS `url()` references must be same-document paint servers.
 * Anything the allowlist does not recognize is dropped rather than rewritten,
 * and a malformed figure is rejected outright (`null`), which makes the
 * caller fall back to non-executing source text.
 */
export function sanitizeInlineSvg(source: string): string | null {
    const trimmed = source.trim();
    if (trimmed.length === 0 || trimmed.length > 512 * 1024) return null;
    if (!/^<svg(?:\s|>)/i.test(trimmed) || !/<\/svg>\s*$/i.test(trimmed)) return null;
    if (/<!(?:doctype|entity)\b/i.test(trimmed)) return null;
    const lower = trimmed.toLowerCase();
    const open: string[] = [];
    let out = "";
    let index = 0;
    /** Skip to just past the close tag of `name`, or `null` when it never closes. */
    const skipSubtree = (name: string, from: number): number | null => {
        const close = lower.indexOf(`</${name}`, from);
        if (close === -1) return null;
        const closeEnd = lower.indexOf(">", close);
        return closeEnd === -1 ? null : closeEnd + 1;
    };
    while (index < trimmed.length) {
        const char = trimmed[index]!;
        if (char !== "<") {
            const next = trimmed.indexOf("<", index);
            const text = trimmed.slice(index, next === -1 ? trimmed.length : next);
            out += open.length > 0 ? text : "";
            index = next === -1 ? trimmed.length : next;
            continue;
        }
        if (trimmed.startsWith("<!--", index)) {
            const close = trimmed.indexOf("-->", index + 4);
            if (close === -1) return null;
            index = close + 3;
            continue;
        }
        if (trimmed.startsWith("<![CDATA[", index)) {
            const close = trimmed.indexOf("]]>", index + 9);
            if (close === -1) return null;
            out += open.length > 0 ? escapeSvgAttribute(trimmed.slice(index + 9, close)) : "";
            index = close + 3;
            continue;
        }
        const tag = parseSvgTag(trimmed, index);
        if (!tag) return null;
        // Elements that carry HTML or scripting leave no trace, content included.
        if (SVG_VOIDED[tag.name] === true) {
            if (tag.selfClosing) {
                index = tag.end;
                continue;
            }
            const after = skipSubtree(tag.name, tag.end);
            if (after === null) return null;
            index = after;
            continue;
        }
        if (trimmed[index + 1] === "/") {
            // A close tag only pops the element that is actually open; a stray or
            // mismatched close tag means the figure is malformed.
            if (open.at(-1) !== tag.name) return null;
            open.pop();
            out += `</${tag.name}>`;
            index = tag.end;
            continue;
        }
        if (SVG_ELEMENTS[tag.name] !== true) {
            if (tag.selfClosing) {
                index = tag.end;
                continue;
            }
            const after = skipSubtree(tag.name, tag.end);
            if (after === null) return null;
            index = after;
            continue;
        }
        let attrs = "";
        for (const [name, rawValue] of tag.attrs) {
            if (SVG_ATTRIBUTES[name] !== true) continue;
            if (name === "href" || name === "xlink:href") {
                if (!rawValue.trim().startsWith("#")) continue;
                attrs += ` ${name}="${escapeSvgAttribute(rawValue.trim())}"`;
                continue;
            }
            if (name === "style") {
                const css = sanitizeSvgCss(rawValue);
                if (css === null || css.trim() === "") continue;
                attrs += ` style="${escapeSvgAttribute(css)}"`;
                continue;
            }
            // Paint-server references can also appear on presentation attributes
            // (`fill`, `filter`, `clip-path`, `mask`, `marker-*`); they must obey
            // the same same-document rule as an inline `style` value.
            if (/url\s*\(/i.test(rawValue)) {
                const css = sanitizeSvgCss(rawValue);
                if (css === null || css.trim() === "") continue;
                attrs += ` ${name}="${escapeSvgAttribute(css)}"`;
                continue;
            }
            attrs += ` ${name}="${escapeSvgAttribute(rawValue)}"`;
        }
        if (tag.selfClosing) {
            out += `<${tag.name}${attrs}/>`;
            index = tag.end;
            continue;
        }
        out += `<${tag.name}${attrs}>`;
        open.push(tag.name);
        index = tag.end;
    }
    if (open.length !== 0) return null;
    if (!/^<svg(?:\s|>)/i.test(out) || !/<\/svg>\s*$/i.test(out)) return null;
    return out;
}

function parseStatLine(line: string): { label: string; before?: string; after?: string; value?: string; delta?: string } | null {
    const clean = line.replace(/^\s*[-*+]\s+/, "").trim();
    if (!clean) return null;
    const colon = clean.indexOf(":");
    if (colon > 0) {
        const label = clean.slice(0, colon).trim();
        const rest = clean.slice(colon + 1).trim();
        const delta = /\(([^)]+)\)/.exec(rest)?.[1];
        const body = rest.replace(/\s*\([^)]+\)\s*$/, "");
        const arrow = /^(.+?)\s*(?:->|→|=>)\s*(.+)$/.exec(body);
        if (arrow) return { label, before: arrow[1].trim(), after: arrow[2].trim(), ...(delta ? { delta } : {}) };
        return { label, value: body, ...(delta ? { delta } : {}) };
    }
    const arrow = /^(.+?)\s*(?:->|→|=>)\s*(.+)$/.exec(clean);
    if (arrow) return { label: "Metric", before: arrow[1].trim(), after: arrow[2].trim() };
    return null;
}

function parseTimelineItems(lines: readonly string[]): { title: string; text: string; status?: string }[] {
    const steps: { title: string; text: string; status?: string }[] = [];
    for (const line of lines) {
        const match = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
        const raw = match?.[1]?.trim() ?? line.trim();
        if (!raw) continue;
        const statusMatch = /^\[([a-zA-Z-]+)\]\s*(.*)$/.exec(raw);
        const status = statusMatch?.[1]?.toLowerCase();
        const content = (statusMatch?.[2] ?? raw).trim();
        const split = /^(.*?)\s+[—–-]\s+(.*)$/.exec(content);
        steps.push(
            split
                ? { title: split[1].trim(), text: split[2].trim(), ...(status ? { status } : {}) }
                : { title: content, text: "", ...(status ? { status } : {}) }
        );
    }
    return steps;
}

function containerKind(line: string): { name: string; arg?: string; closing: boolean } | null {
    const match = /^\s*:::\s*([a-zA-Z][\w-]*)(?:\s+(.*?))?\s*$/.exec(line);
    if (match) return { name: match[1].toLowerCase(), arg: match[2]?.trim() || undefined, closing: false };
    if (/^\s*:::\s*$/.test(line)) return { name: "", closing: true };
    return null;
}

function stripQuotes(value: string | undefined): string {
    if (!value) return "";
    return value.replace(/^["']|["']$/g, "").trim();
}

function parseCalloutSpec(
    name: string,
    arg: string | undefined
): { kind: string; title: string; customTitle: boolean } {
    const rawArg = (arg ?? "").trim();
    const kindName = name.trim().toLowerCase();
    const titleMatch = /\btitle\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+))/i.exec(rawArg);
    const explicitTitle = titleMatch ? stripQuotes(titleMatch[1] ?? titleMatch[2] ?? titleMatch[3]) : "";
    const remainder = titleMatch ? rawArg.replace(titleMatch[0], " ").trim() : rawArg;
    const tokens: string[] = remainder.match(/"[^"]*"|'[^']*'|[^\s]+/g) ?? [];
    let kind = kindName;
    let titleTokens: string[] = tokens;
    if (!CALLOUT_KINDS[kind]) {
        const firstRaw = tokens[0]?.replace(/[{}]/g, "").replace(/^type=/i, "");
        const firstKind = firstRaw ? stripQuotes(firstRaw).toLowerCase() : "";
        if (firstKind && CALLOUT_KINDS[firstKind]) {
            kind = firstKind;
            titleTokens = tokens.slice(1);
        }
    }
    const meta = calloutMeta(kind);
    const parsedTitle = titleTokens
        .map(token => stripQuotes(token))
        .filter(Boolean)
        .join(" ");
    const custom = explicitTitle || parsedTitle;
    return { kind: meta.kind, title: custom || meta.title, customTitle: Boolean(custom) };
}

function detailsSummary(text: string): { summary: string; body: string } {
    const match = /<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i.exec(text);
    if (!match) return { summary: "", body: text };
    return {
        summary: match[1].replace(/<[^>]+>/g, "").trim(),
        body: text.slice(0, match.index) + text.slice(match.index + match[0].length),
    };
}

function expandInlineDetails(sourceLines: readonly string[]): string[] {
    const out: string[] = [];
    let fence: FenceOpen | null = null;
    let index = 0;
    while (index < sourceLines.length) {
        const line = sourceLines[index++]!;
        if (fence) {
            out.push(line);
            if (isFenceClose(line, fence)) fence = null;
            continue;
        }
        const opening = parseFenceOpen(line);
        if (opening) {
            fence = opening;
            out.push(line);
            continue;
        }
        if (!/<details\b/i.test(line)) {
            out.push(line);
            continue;
        }
        let rest = line;
        while (rest.length > 0) {
            const openMatch = /<details\b[^>]*>/i.exec(rest);
            if (!openMatch) {
                if (rest.trim()) out.push(rest);
                break;
            }
            if (openMatch.index > 0) {
                const before = rest.slice(0, openMatch.index);
                if (before.trim()) out.push(before);
                rest = rest.slice(openMatch.index);
            }
            const openTagLength = openMatch[0].length;
            const afterOpen = rest.slice(openTagLength);
            const closeSame = /<\/details\s*>/i.exec(afterOpen);
            if (closeSame) {
                const end = openTagLength + closeSame.index + closeSame[0].length;
                out.push(rest.slice(0, end));
                rest = rest.slice(end);
                continue;
            }
            const collected = [rest];
            let suffix = "";
            let closed = false;
            let innerFence: FenceOpen | null = null;
            while (index < sourceLines.length) {
                const next = sourceLines[index++]!;
                if (innerFence) {
                    collected.push(next);
                    if (isFenceClose(next, innerFence)) innerFence = null;
                    continue;
                }
                const innerOpen = parseFenceOpen(next);
                if (innerOpen) {
                    innerFence = innerOpen;
                    collected.push(next);
                    continue;
                }
                const close = /<\/details\s*>/i.exec(next);
                if (close) {
                    const end = close.index + close[0].length;
                    collected.push(next.slice(0, end));
                    suffix = next.slice(end);
                    closed = true;
                    break;
                }
                collected.push(next);
            }
            out.push(...collected);
            rest = suffix;
            if (!closed) break;
        }
    }
    return out;
}

function collectContainer(lines: readonly string[], start: number): { body: string[]; next: number } {
    const body: string[] = [];
    let depth = 1;
    let index = start + 1;
    let fence: FenceOpen | null = null;
    while (index < lines.length) {
        const line = lines[index]!;
        if (fence) {
            body.push(line);
            if (isFenceClose(line, fence)) fence = null;
            index++;
            continue;
        }
        const opening = parseFenceOpen(line);
        if (opening) {
            fence = opening;
            body.push(line);
            index++;
            continue;
        }
        const marker = containerKind(line);
        if (marker?.closing) {
            depth--;
            if (depth === 0) return { body, next: index + 1 };
            body.push(line);
        } else if (marker && !marker.closing) {
            depth++;
            body.push(line);
        } else {
            body.push(line);
        }
        index++;
    }
    // Unclosed containers stay tolerant while streaming: treat the remainder as body.
    return { body, next: lines.length };
}

function splitChildContainers(
    lines: readonly string[],
    childName: string
): { arg?: string; lines: string[] }[] {
    const children: { arg?: string; lines: string[] }[] = [];
    let index = 0;
    let fence: FenceOpen | null = null;
    while (index < lines.length) {
        const line = lines[index]!;
        if (fence) {
            if (isFenceClose(line, fence)) fence = null;
            index++;
            continue;
        }
        const openingFence = parseFenceOpen(line);
        if (openingFence) {
            fence = openingFence;
            index++;
            continue;
        }
        const opening = containerKind(line);
        if (opening && !opening.closing && opening.name === childName) {
            const collected = collectContainer(lines, index);
            children.push({ arg: opening.arg, lines: collected.body });
            index = collected.next;
            continue;
        }
        index++;
    }
    return children;
}

function parseRichContainer(name: string, arg: string | undefined, bodyLines: string[]): MdBlock[] {
    if (name === "tabs") {
        const children = splitChildContainers(bodyLines, "tab");
        const tabs =
            children.length > 0
                ? children.map((child, index) => ({
                      ...(stripQuotes(child.arg) ? { label: stripQuotes(child.arg) } : {}),
                      blocks: parseBlocks(child.lines.join("\n")),
                  }))
                : bodyLines.join("\n").trim()
                  ? [{ blocks: parseBlocks(bodyLines.join("\n")) }]
                  : [];
        return tabs.length > 0 ? [{ type: "tabs", tabs }] : [];
    }
    if (name === "columns") {
        const children = splitChildContainers(bodyLines, "column");
        const columns =
            children.length > 0
                ? children.map(child => parseBlocks(child.lines.join("\n")))
                : [parseBlocks(bodyLines.join("\n"))];
        return [{ type: "columns", columns: columns.filter(column => column.length > 0) }];
    }
    if (name === "cards") {
        const children = splitChildContainers(bodyLines, "card");
        const cards =
            children.length > 0
                ? children.map(child => ({
                      ...(stripQuotes(child.arg) ? { title: stripQuotes(child.arg) } : {}),
                      blocks: parseBlocks(child.lines.join("\n")),
                  }))
                : [{ blocks: parseBlocks(bodyLines.join("\n")) }];
        return [{ type: "cards", cards }];
    }
    if (name === "timeline" || name === "steps") {
        return [{ type: "timeline", steps: parseTimelineItems(bodyLines) }];
    }
    if (name === "stats") {
        const items = bodyLines
            .map(parseStatLine)
            .filter((item): item is NonNullable<typeof item> => item !== null);
        return [{ type: "stats", items }];
    }
    if (name === "details") {
        const summary = stripQuotes(arg);
        return [
            {
                type: "details",
                ...(summary ? { summary } : {}),
                blocks: parseBlocks(bodyLines.join("\n")),
            },
        ];
    }
    if (name === "inference") {
        const spec = parseCalloutSpec("inference", arg);
        return [
            {
                type: "callout",
                kind: "inference",
                ...(spec.customTitle ? { title: spec.title } : {}),
                blocks: parseBlocks(bodyLines.join("\n")),
            },
        ];
    }
    const isDirective =
        Boolean(arg) || /^(?:note|tip|important|warning|caution|danger|success|info)$/.test(name);
    if (isDirective) {
        const spec = parseCalloutSpec(name, arg);
        const text = bodyLines.join("\n").trim();
        const blocks = text ? parseBlocks(text) : [];
        return [
            {
                type: "callout",
                kind: spec.kind,
                ...(spec.customTitle ? { title: spec.title } : {}),
                blocks,
                ...(text ? { text } : {}),
            },
        ];
    }
    // Unknown container: keep its body readable rather than emitting directive syntax.
    const blocks = parseBlocks(bodyLines.join("\n"));
    return blocks.length > 0 ? blocks : bodyLines.join("\n").trim() ? [{ type: "paragraph", text: bodyLines.join(" ").trim() }] : [];
}

/** Split Markdown source into simple blocks. */
function parseBlocks(source: string): MdBlock[] {
    const lines = expandInlineDetails(source.replace(/\r\n?/g, "\n").split("\n"));
    const blocks: MdBlock[] = [];
    let index = 0;

    while (index < lines.length) {
        const line = lines[index]!;
        if (line.trim() === "") {
            index++;
            continue;
        }

        const marker = containerKind(line);
        if (marker && !marker.closing) {
            const collected = collectContainer(lines, index);
            blocks.push(...parseRichContainer(marker.name, marker.arg, collected.body));
            index = collected.next;
            continue;
        }

        if (/^\s*<details\b/i.test(line)) {
            const details: string[] = [line];
            if (/<\/details\s*>/i.test(line)) {
                index++;
            } else {
                index++;
                let innerFence: FenceOpen | null = null;
                while (index < lines.length) {
                    const next = lines[index]!;
                    if (innerFence) {
                        details.push(next);
                        index++;
                        if (isFenceClose(next, innerFence)) innerFence = null;
                        continue;
                    }
                    const innerOpen = parseFenceOpen(next);
                    if (innerOpen) {
                        innerFence = innerOpen;
                        details.push(next);
                        index++;
                        continue;
                    }
                    details.push(next);
                    index++;
                    if (/<\/details\s*>/i.test(next)) break;
                }
            }
            const inner = details
                .join("\n")
                .replace(/^[\s\S]*?<details\b[^>]*>/i, "")
                .replace(/<\/details\s*>\s*$/i, "");
            const parsed = detailsSummary(inner);
            blocks.push({
                type: "details",
                ...(parsed.summary ? { summary: parsed.summary } : {}),
                blocks: parseBlocks(parsed.body),
            });
            continue;
        }

        const fence = parseFenceOpen(line);
        if (fence) {
            const lang = fence.lang;
            const body: string[] = [];
            index++;
            while (index < lines.length && !isFenceClose(lines[index]!, fence)) {
                body.push(lines[index]!);
                index++;
            }
            if (index < lines.length) index++;
            const lower = lang?.toLowerCase();
            const text = body.join("\n");
            if (lower === "svg") blocks.push({ type: "svg", text });
            else if (lower === "diff" || lower === "patch") blocks.push({ type: "diff", text });
            else if (lower === "tree") blocks.push({ type: "tree", text });
            else blocks.push({ type: "code", lang, text });
            continue;
        }

        const heading = HEADING.exec(line);
        if (heading) {
            blocks.push({ type: "heading", level: heading[1].length, text: heading[2] });
            index++;
            continue;
        }

        if (RULE.test(line)) {
            blocks.push({ type: "rule" });
            index++;
            continue;
        }

        if (line.includes("|") && index + 1 < lines.length && TABLE_SEPARATOR.test(lines[index + 1]!)) {
            const head = splitTableRow(line);
            const align = splitTableRow(lines[index + 1]!).map(tableAlign);
            const rows: string[][] = [];
            index += 2;
            while (index < lines.length && lines[index]!.trim() !== "" && lines[index]!.includes("|")) {
                const cells = splitTableRow(lines[index]!);
                rows.push(Array.from({ length: head.length }, (_, cell) => cells[cell] ?? ""));
                index++;
            }
            blocks.push({ type: "table", head, align, rows });
            continue;
        }

        if (/^\s{0,3}>\s?/.test(line)) {
            const quoted: string[] = [];
            while (index < lines.length && /^\s{0,3}>\s?/.test(lines[index]!)) {
                quoted.push(lines[index]!.replace(/^\s{0,3}>\s?/, ""));
                index++;
            }
            const alert = /^\[!([A-Za-z0-9_-]+)\]\s*(.*)$/.exec(quoted[0]?.trim() ?? "");
            if (alert) {
                const meta = calloutMeta(alert[1]);
                const title = stripQuotes(alert[2]);
                const body = quoted.slice(1).join("\n");
                blocks.push({
                    type: "callout",
                    kind: meta.kind,
                    ...(title ? { title } : {}),
                    blocks: body.trim() ? parseBlocks(body) : [],
                    ...(body.trim() ? { text: body.trim() } : {}),
                });
            } else {
                blocks.push({ type: "quote", blocks: parseBlocks(quoted.join("\n")) });
            }
            continue;
        }

        if (LIST_ITEM.test(line)) {
            const ordered = /^\s*\d+[.)]/.test(line);
            const listLines: string[] = [];
            while (index < lines.length) {
                const next = lines[index]!;
                if (next.trim() === "") {
                    let look = index + 1;
                    while (look < lines.length && lines[look]!.trim() === "") look++;
                    if (look < lines.length && (LIST_ITEM.test(lines[look]!) || /^[ \t]+\S/.test(lines[look]!))) {
                        listLines.push("");
                        index++;
                        continue;
                    }
                    break;
                }
                if (LIST_ITEM.test(next) || (/^[ \t]+\S/.test(next) && !RULE.test(next) && !HEADING.test(next))) {
                    listLines.push(next);
                    index++;
                    continue;
                }
                break;
            }
            blocks.push({ type: "list", ordered, items: buildListItems(listLines) });
            continue;
        }

        const paragraph: string[] = [];
        let setextLevel = 0;
        while (index < lines.length) {
            const next = lines[index]!;
            if (next.trim() === "") break;
            if (paragraph.length > 0 && SETEXT.test(next)) {
                setextLevel = next.trim().startsWith("=") ? 1 : 2;
                index++;
                break;
            }
            if (
                parseFenceOpen(next) !== null ||
                HEADING.test(next) ||
                RULE.test(next) ||
                /^\s{0,3}>\s?/.test(next) ||
                /^\s{0,3}<details\b/i.test(next) ||
                containerKind(next) !== null ||
                LIST_ITEM.test(next) ||
                (next.includes("|") && index + 1 < lines.length && TABLE_SEPARATOR.test(lines[index + 1]!))
            ) {
                break;
            }
            paragraph.push(next);
            index++;
        }
        if (paragraph.length === 0) {
            // A line that started a construct we do not render: keep it as prose.
            paragraph.push(line);
            index++;
        }
        if (setextLevel > 0) {
            blocks.push({ type: "heading", level: setextLevel, text: paragraph.join(" ") });
        } else {
            blocks.push({ type: "paragraph", text: paragraph.join(" ") });
        }
    }
    return blocks;
}

function renderPlainWithMarks(text: string, marks: readonly TspSpan[] | undefined, key: string): ReactNode {
    const candidates = (marks ?? []).filter((mark) => mark.t.length > 0);
    if (candidates.length === 0) return text;
    const nodes: ReactNode[] = [];
    let cursor = 0;
    let guard = 0;
    while (cursor < text.length && guard++ < 10_000) {
        let bestAt = -1;
        let bestMark: TspSpan | undefined;
        for (const mark of candidates) {
            const at = text.indexOf(mark.t, cursor);
            if (at !== -1 && (bestAt === -1 || at < bestAt)) {
                bestAt = at;
                bestMark = mark;
            }
        }
        if (!bestMark) break;
        if (bestAt > cursor) nodes.push(text.slice(cursor, bestAt));
        nodes.push(
            <span key={`${key}-mark-${nodes.length}`} className={spanClasses({ ...bestMark, fx: bestMark.fx })}>
                {bestMark.t}
            </span>
        );
        cursor = bestAt + bestMark.t.length;
    }
    if (cursor < text.length) nodes.push(text.slice(cursor));
    return nodes;
}

function renderEmphasis(
    inner: string,
    marks: readonly TspSpan[] | undefined,
    key: string,
    kind: string,
    refs?: ReadonlyMap<string, string>
): ReactNode {
    return (
        <span className={`tsp-md-${kind}`} key={key}>
            {parseInline(inner, key, marks, refs)}
        </span>
    );
}

function parseLink(
    label: string,
    rawHref: string,
    marks: readonly TspSpan[] | undefined,
    key: string,
    refs?: ReadonlyMap<string, string>,
    fallback = `[${label}](${rawHref})`
): ReactNode {
    const plan = classifyMarkdownHref(rawHref);
    if (!plan) return <Fragment key={key}>{fallback}</Fragment>;
    return (
        <a key={key} className="tsp-md-link" {...linkAttrs(plan.href)} onClick={linkClickHandler(plan.href)}>
            {parseInline(label, key, marks, refs)}
        </a>
    );
}

/** Parse one line/run of inline Markdown to React nodes. */
export function parseInline(
    source: string,
    keyPrefix: string,
    marks?: readonly TspSpan[],
    refs?: ReadonlyMap<string, string>
): ReactNode[] {
    const nodes: ReactNode[] = [];
    let buffer = "";
    let index = 0;
    let serial = 0;
    const nextKey = () => `${keyPrefix}-i${serial++}`;
    const flush = () => {
        if (!buffer) return;
        nodes.push(renderPlainWithMarks(buffer, marks, nextKey()));
        buffer = "";
    };

    while (index < source.length) {
        const rest = source.slice(index);
        let match: RegExpExecArray | null;

        if (rest[0] === "\\" && rest.length > 1) {
            buffer += rest[1];
            index += 2;
            continue;
        }
        if (rest[0] === "`" && (match = /^`([^`\n]+)`/.exec(rest))) {
            flush();
            nodes.push(
                <code key={nextKey()} className="tsp-md-code">
                    {match[1]}
                </code>
            );
            index += match[0].length;
            continue;
        }
        if (rest[0] === "$" && (match = /^\$(?![\s$])((?:[^\\$\n]|\\.)*[^\\\s$])\$(?!\$)/.exec(rest))) {
            flush();
            nodes.push(<MathTex key={nextKey()} tex={match[1]} />);
            index += match[0].length;
            continue;
        }
        if ((match = /^\[\[inference\]\]/i.exec(rest))) {
            flush();
            nodes.push(
                <span key={nextKey()} className="tsp-md-badge tsp-md-inference" role="note">
                    INFERENCE
                </span>
            );
            index += match[0].length;
            continue;
        }
        if ((match = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/.exec(rest))) {
            flush();
            const alt = match[1];
            const rawSrc = match[2];
            const title = match[3];
            const src = safeHref(rawSrc);
            const imageLabel = translate("tsp.image.label");
            const loadable =
                src !== undefined &&
                (/^data:image\/(?:png|jpeg|gif|webp|avif);/i.test(src) ||
                    /^(?:https?:|file:)/i.test(src) ||
                    !/^[a-z][a-z0-9+.-]*:/i.test(src));
            if (src === undefined) {
                nodes.push(
                    <span key={nextKey()} className="tsp-md-image" role="img" aria-label={alt || title || imageLabel}>
                        {alt || title || "▧"}
                    </span>
                );
            } else if (loadable && /\.(?:mp4|webm|mov|m4v)(?:$|[?#])/i.test(rawSrc)) {
                nodes.push(
                    <video key={nextKey()} className="tsp-md-media" controls src={src} title={title} aria-label={alt || title} />
                );
            } else if (loadable && /\.(?:mp3|wav|ogg|m4a|flac|aac)(?:$|[?#])/i.test(rawSrc)) {
                nodes.push(
                    <audio key={nextKey()} className="tsp-md-media" controls src={src} title={title} aria-label={alt || title} />
                );
            } else if (loadable) {
                nodes.push(
                    <img
                        key={nextKey()}
                        className="tsp-md-image"
                        src={src}
                        alt={alt || title || imageLabel}
                        title={title}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                    />
                );
            } else {
                // `local:`/`artifact:` images have no blob bytes in the Markdown
                // view; keep a readable attachment chip instead of a broken <img>.
                nodes.push(
                    <span
                        key={nextKey()}
                        className="tsp-md-attachment"
                        data-src={src}
                        title={title || src}
                        role="img"
                        aria-label={alt || title || translate("tsp.attachment.label")}
                    >
                        {alt || title || src}
                    </span>
                );
            }
            if (title && alt) nodes.push(<span key={nextKey()} className="tsp-md-image-caption">{title}</span>);
            index += match[0].length;
            continue;
        }
        if ((match = /^\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/.exec(rest))) {
            flush();
            nodes.push(parseLink(match[1], match[2], marks, nextKey(), refs));
            index += match[0].length;
            continue;
        }
        if ((match = /^<((?:https?|mailto|file|local|artifact):[^>\s]+)>/.exec(rest))) {
            flush();
            nodes.push(parseLink(match[1], match[1], marks, nextKey(), refs));
            index += match[0].length;
            continue;
        }
        if ((match = /^\[([^\]\n]+)\]\[([^\]\n]*)\]/.exec(rest))) {
            const label = match[1];
            const id = match[2] || label;
            const href = refs?.get(normalizeRefLabel(id));
            if (href === undefined) {
                buffer += match[0];
            } else {
                flush();
                nodes.push(parseLink(label, href, marks, nextKey(), refs, match[0]));
            }
            index += match[0].length;
            continue;
        }
        if (refs && (match = /^\[([^\]\n]+)\]/.exec(rest))) {
            const href = refs.get(normalizeRefLabel(match[1]));
            if (href !== undefined) {
                flush();
                nodes.push(parseLink(match[1], href, marks, nextKey(), refs, match[0]));
                index += match[0].length;
                continue;
            }
        }
        if (rest.startsWith("**") && (match = /^\*\*([\s\S]+?)\*\*/.exec(rest))) {
            flush();
            nodes.push(renderEmphasis(match[1], marks, nextKey(), "strong", refs));
            index += match[0].length;
            continue;
        }
        if (rest.startsWith("__") && (match = /^__([\s\S]+?)__/.exec(rest))) {
            flush();
            nodes.push(renderEmphasis(match[1], marks, nextKey(), "strong", refs));
            index += match[0].length;
            continue;
        }
        if (rest.startsWith("~~") && (match = /^~~([\s\S]+?)~~/.exec(rest))) {
            flush();
            nodes.push(renderEmphasis(match[1], marks, nextKey(), "del", refs));
            index += match[0].length;
            continue;
        }
        if (rest[0] === "*" && (match = /^\*([^*\n]+)\*/.exec(rest))) {
            flush();
            nodes.push(renderEmphasis(match[1], marks, nextKey(), "em", refs));
            index += match[0].length;
            continue;
        }
        if (rest[0] === "_" && (match = /^_([^_\n]+)_/.exec(rest))) {
            flush();
            nodes.push(renderEmphasis(match[1], marks, nextKey(), "em", refs));
            index += match[0].length;
            continue;
        }

        if (
            (index === 0 || /[\s(,;]/.test(source[index - 1] ?? "")) &&
            (match = /^((?:[A-Za-z]:)?[\w./\\-]+\.[A-Za-z0-9]{1,8}):(\d+)(?::(\d+))?/.exec(rest)) &&
            /[./\\]/.test(match[1])
        ) {
            flush();
            const file = match[1];
            const line = match[2];
            const column = match[3];
            const href = `file:${file}:${line}${column ? `:${column}` : ""}`;
            nodes.push(
                <a
                    key={nextKey()}
                    className="tsp-md-file-link"
                    href={href}
                    data-file={file}
                    data-line={line}
                    {...(column ? { "data-column": column } : {})}
                    title={column ? `${file}:${line}:${column}` : `${file}:${line}`}
                    onClick={linkClickHandler(href)}
                >
                    {match[0]}
                </a>
            );
            index += match[0].length;
            continue;
        }

        buffer += rest[0];
        index++;
    }
    flush();
    return nodes;
}

function ListItems({
    items,
    ordered,
    depth = 0,
    marks,
    refs,
    mermaid,
}: {
    items: readonly MdListItem[];
    ordered: boolean;
    depth?: number;
    marks?: readonly TspSpan[];
    refs?: ReadonlyMap<string, string>;
    mermaid?: MermaidLabels;
}): ReactNode {
    if (items.length === 0) return null;
    const groups: { ordered: boolean; items: MdListItem[] }[] = [];
    for (const item of items) {
        const kind = item.ordered ?? ordered;
        const last = groups[groups.length - 1];
        if (last && last.ordered === kind) last.items.push(item);
        else groups.push({ ordered: kind, items: [item] });
    }
    return (
        <>
            {groups.map((group, groupIndex) => {
                const Tag = group.ordered ? "ol" : "ul";
                return (
                    <Tag key={`${depth}-g${groupIndex}`} className="tsp-md-list" data-depth={depth}>
                        {group.items.map((item, itemIndex) => {
                            const key = `${depth}-${groupIndex}-${itemIndex}-${item.text}`;
                            return (
                                <li key={key} className="tsp-md-list-item">
                                    {item.task !== undefined ? (
                                        <input
                                            type="checkbox"
                                            className="tsp-md-task"
                                            checked={item.task}
                                            disabled
                                            readOnly
                                            aria-label={item.task ? "Completed task" : "Incomplete task"}
                                        />
                                    ) : null}
                                    {item.task !== undefined ? " " : null}
                                    {parseInline(item.text, `li-${key}`, marks, refs)}
                                    {item.blocks.length > 0 ? (
                                        <MarkdownBlocks
                                            blocks={item.blocks}
                                            marks={marks}
                                            refs={refs}
                                            mermaid={mermaid}
                                        />
                                    ) : null}
                                    {item.children.length > 0 ? (
                                        <ListItems
                                            items={item.children}
                                            ordered={item.ordered}
                                            depth={depth + 1}
                                            marks={marks}
                                            refs={refs}
                                            mermaid={mermaid}
                                        />
                                    ) : null}
                                </li>
                            );
                        })}
                    </Tag>
                );
            })}
        </>
    );
}

function DiffBlock({ text }: { text: string }) {
    const lines = text.split("\n");
    return (
        <pre className="tsp-md-diff">
            <code>
                {lines.map((line, index) => {
                    const kind = line.startsWith("+") ? "add" : line.startsWith("-") ? "remove" : /^@@/.test(line) ? "hunk" : "context";
                    return (
                        <span key={index} className={`tsp-md-diff-line tsp-md-diff-${kind}`} data-diff={kind}>
                            {line}
                            {index < lines.length - 1 ? "\n" : ""}
                        </span>
                    );
                })}
            </code>
        </pre>
    );
}

function TabsBlock({
    tabs,
    marks,
    refs,
    mermaid,
}: {
    tabs: readonly { label?: string; blocks: MdBlock[] }[];
    marks?: readonly TspSpan[];
    refs?: ReadonlyMap<string, string>;
    mermaid?: MermaidLabels;
}) {
    const [active, setActive] = useState(0);
    const index = Math.min(Math.max(0, active), Math.max(0, tabs.length - 1));
    const tab = tabs[index];
    if (!tab) return null;
    return (
        <div className="tsp-md-tabs" data-tabs="true">
            <div className="tsp-md-tab-list" role="tablist">
                {tabs.map((entry, entryIndex) => (
                    <button
                        key={`${entry.label ?? ""}-${entryIndex}`}
                        type="button"
                        role="tab"
                        aria-selected={entryIndex === index}
                        className={entryIndex === index ? "tsp-md-tab tsp-md-tab-active" : "tsp-md-tab"}
                        onClick={() => setActive(entryIndex)}
                    >
                        {entry.label || `Tab ${entryIndex + 1}`}
                    </button>
                ))}
            </div>
            <div className="tsp-md-tab-panel" role="tabpanel">
                <MarkdownBlocks blocks={tab.blocks} marks={marks} refs={refs} mermaid={mermaid} />
            </div>
        </div>
    );
}

function CalloutBlock({
    block,
    marks,
    refs,
    mermaid,
}: {
    block: Extract<MdBlock, { type: "callout" }>;
    marks?: readonly TspSpan[];
    refs?: ReadonlyMap<string, string>;
    mermaid?: MermaidLabels;
}) {
    const inference = block.kind === "inference";
    const customTitle = block.title?.trim();
    const showTitle = !inference || (Boolean(customTitle) && !/^inference$/i.test(customTitle ?? ""));
    return (
        <div className={`tsp-md-callout tsp-md-callout-${block.kind}`} data-kind={block.kind} role="note">
            <div className="tsp-md-callout-head">
                {inference ? <span className="tsp-md-badge tsp-md-inference">INFERENCE</span> : null}
                {showTitle ? (
                    <span className="tsp-md-callout-title">
                        {parseInline(customTitle || calloutMeta(block.kind).title, "callout-title", marks, refs)}
                    </span>
                ) : null}
            </div>
            <div className="tsp-md-callout-body">
                {block.blocks.length > 0 ? (
                    <MarkdownBlocks blocks={block.blocks} marks={marks} refs={refs} mermaid={mermaid} />
                ) : (
                    <p className="tsp-md-paragraph">{parseInline(block.text ?? "", "callout", marks, refs)}</p>
                )}
            </div>
        </div>
    );
}

function MarkdownBlocks({
    blocks,
    marks,
    refs,
    mermaid,
}: {
    blocks: readonly MdBlock[];
    marks?: readonly TspSpan[];
    refs?: ReadonlyMap<string, string>;
    mermaid?: MermaidLabels;
}): ReactNode {
    return (
        <>
            {blocks.map((block, index) => {
                const key = `b${index}`;
                switch (block.type) {
                    case "svg": {
                        const sanitized = sanitizeInlineSvg(block.text);
                        if (!sanitized) {
                            return (
                                <pre key={key} className="tsp-md-svg-fallback" data-svg-rejected="true">
                                    <code>{block.text}</code>
                                </pre>
                            );
                        }
                        return (
                            <div
                                key={key}
                                className="tsp-md-svg"
                                role="img"
                                aria-label="inline SVG"
                                dangerouslySetInnerHTML={{ __html: sanitized }}
                            />
                        );
                    }
                    case "diff":
                        return <DiffBlock key={key} text={block.text} />;
                    case "tree":
                        return (
                            <pre key={key} className="tsp-md-tree" data-block="tree">
                                <code>{block.text}</code>
                            </pre>
                        );
                    case "callout":
                        return <CalloutBlock key={key} block={block} marks={marks} refs={refs} mermaid={mermaid} />;
                    case "details":
                        return (
                            <details key={key} className="tsp-md-details" open>
                                <summary className="tsp-md-details-summary">
                                    {parseInline(
                                        block.summary || translate("element.details"),
                                        `${key}-summary`,
                                        marks,
                                        refs
                                    )}
                                </summary>
                                <div className="tsp-md-details-body">
                                    <MarkdownBlocks blocks={block.blocks} marks={marks} refs={refs} mermaid={mermaid} />
                                </div>
                            </details>
                        );
                    case "tabs":
                        return <TabsBlock key={key} tabs={block.tabs} marks={marks} refs={refs} mermaid={mermaid} />;
                    case "columns":
                        return (
                            <div key={key} className="tsp-md-columns" data-columns={block.columns.length}>
                                {block.columns.map((column, columnIndex) => (
                                    <div key={columnIndex} className="tsp-md-column">
                                        <MarkdownBlocks blocks={column} marks={marks} refs={refs} mermaid={mermaid} />
                                    </div>
                                ))}
                            </div>
                        );
                    case "cards":
                        return (
                            <div key={key} className="tsp-md-cards" data-cards={block.cards.length}>
                                {block.cards.map((card, cardIndex) => (
                                    <div key={cardIndex} className="tsp-md-card" data-card="true">
                                        {card.title ? (
                                            <div className="tsp-md-card-title">
                                                {parseInline(card.title, `${key}-card-${cardIndex}`, marks, refs)}
                                            </div>
                                        ) : null}
                                        <MarkdownBlocks blocks={card.blocks} marks={marks} refs={refs} mermaid={mermaid} />
                                    </div>
                                ))}
                            </div>
                        );
                    case "timeline":
                        return (
                            <ol key={key} className="tsp-md-timeline" data-block="timeline">
                                {block.steps.map((step, stepIndex) => (
                                    <li
                                        key={stepIndex}
                                        className="tsp-md-timeline-step"
                                        data-status={step.status ?? "pending"}
                                    >
                                        <div className="tsp-md-timeline-title">
                                            {parseInline(step.title, `${key}-step-${stepIndex}`, marks, refs)}
                                        </div>
                                        {step.text ? (
                                            <div className="tsp-md-timeline-body">
                                                {parseInline(step.text, `${key}-step-${stepIndex}-body`, marks, refs)}
                                            </div>
                                        ) : null}
                                    </li>
                                ))}
                            </ol>
                        );
                    case "stats":
                        return (
                            <div key={key} className="tsp-md-stats" data-block="stats">
                                {block.items.map((item, itemIndex) => (
                                    <div key={itemIndex} className="tsp-md-stat">
                                        <div className="tsp-md-stat-label">{parseInline(item.label, `${key}-stat-${itemIndex}`, marks, refs)}</div>
                                        <div className="tsp-md-stat-value">
                                            {item.before !== undefined && item.after !== undefined ? (
                                                <>
                                                    <span className="tsp-md-stat-before">{item.before}</span>
                                                    <span className="tsp-md-stat-arrow"> → </span>
                                                    <span className="tsp-md-stat-after">{item.after}</span>
                                                </>
                                            ) : (
                                                <span>{item.value ?? ""}</span>
                                            )}
                                        </div>
                                        {item.delta ? <div className="tsp-md-stat-delta">{item.delta}</div> : null}
                                    </div>
                                ))}
                            </div>
                        );
                    case "code": {
                        const lang = block.lang?.toLowerCase();
                        if (lang === "math" || lang === "latex") {
                            return <MathTex key={key} tex={block.text} display />;
                        }
                        if (lang === "mermaid") {
                            return <MermaidDiagram key={key} code={block.text} labels={mermaid} />;
                        }
                        return (
                            <pre key={key} className="tsp-md-pre" data-lang={block.lang}>
                                <code>{block.text}</code>
                            </pre>
                        );
                    }
                    case "heading": {
                        const Tag = `h${Math.min(6, Math.max(1, block.level))}` as "h1";
                        return (
                            <Tag key={key} className="tsp-md-heading" data-level={block.level}>
                                {parseInline(block.text, key, marks, refs)}
                            </Tag>
                        );
                    }
                    case "rule":
                        return <hr key={key} className="tsp-md-rule" />;
                    case "quote":
                        return (
                            <blockquote key={key} className="tsp-md-quote">
                                <MarkdownBlocks blocks={block.blocks} marks={marks} refs={refs} mermaid={mermaid} />
                            </blockquote>
                        );
                    case "list":
                        return (
                            <ListItems
                                key={key}
                                items={block.items}
                                ordered={block.ordered}
                                marks={marks}
                                refs={refs}
                                mermaid={mermaid}
                            />
                        );
                    case "table":
                        return (
                            <div key={key} className="tsp-md-table-wrap">
                                <table className="tsp-md-table">
                                    <thead>
                                        <tr>
                                            {block.head.map((cell, cellIndex) => (
                                                <th key={cellIndex} style={{ textAlign: block.align[cellIndex] }}>
                                                    {parseInline(cell, `${key}-h${cellIndex}`, marks, refs)}
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {block.rows.map((row, rowIndex) => (
                                            <tr key={rowIndex}>
                                                {row.map((cell, cellIndex) => (
                                                    <td key={cellIndex} style={{ textAlign: block.align[cellIndex] }}>
                                                        {parseInline(
                                                            cell,
                                                            `${key}-r${rowIndex}c${cellIndex}`,
                                                            marks,
                                                            refs
                                                        )}
                                                    </td>
                                                ))}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        );
                    case "paragraph":
                        return (
                            <p key={key} className="tsp-md-paragraph">
                                {parseInline(block.text, key, marks, refs)}
                            </p>
                        );
                }
            })}
        </>
    );
}

/** Props of the internal Markdown view (also handy for focused tests). */
export interface MarkdownViewProps {
    text: string;
    marks?: readonly TspSpan[];
    streaming?: boolean;
    /** Localized labels for lazy diagram chrome. */
    mermaid?: MermaidLabels;
}

/** Render Markdown source as safe React nodes. */
export function MarkdownView({ text, marks, streaming, mermaid }: MarkdownViewProps) {
    useI18n();
    const { body, refs } = collectReferences(text);
    const blocks = parseBlocks(body);
    return (
        <div className={streaming ? "tsp-md tsp-md-streaming" : "tsp-md"}>
            <MarkdownBlocks
                blocks={blocks}
                marks={marks}
                refs={refs.size > 0 ? refs : undefined}
                mermaid={mermaid}
            />
        </div>
    );
}
