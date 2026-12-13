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

import { Fragment, type ReactNode } from "react";
import { MathTex } from "./math";
import { MermaidDiagram, type MermaidLabels } from "./mermaid";
import type { TspSpan } from "./render-types";

/** URL schemes a rendered link may use. */
const SAFE_PROTOCOLS: Readonly<Record<string, true>> = {
    "http:": true,
    "https:": true,
    "mailto:": true,
    "file:": true,
};

/**
 * Return `href` when it is a link a surface may open, else `undefined`.
 * Rejects control characters and every scheme not in {@link SAFE_PROTOCOLS}.
 */
export function safeHref(href: unknown): string | undefined {
    if (typeof href !== "string" || href.length === 0) return undefined;
    if (/[\u0000-\u001f\u007f]/.test(href)) return undefined;
    if (href.startsWith("#") || href.startsWith("?") || href.startsWith("/")) return href;
    if (href.startsWith("./") || href.startsWith("../")) return href;
    const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(href);
    if (!scheme) return href;
    return SAFE_PROTOCOLS[`${scheme[1].toLowerCase()}:`] === true ? href : undefined;
}

/** A link's stable attributes (`_blank` only for network destinations). */
export function linkAttrs(href: string): Record<string, string> {
    const external = /^https?:/i.test(href);
    return external ? { href, target: "_blank", rel: "noopener noreferrer" } : { href };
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
    | { type: "heading"; level: number; text: string }
    | { type: "rule" }
    | { type: "quote"; text: string }
    | { type: "list"; ordered: boolean; items: MdListItem[] }
    | { type: "table"; head: string[]; align: MdAlign[]; rows: string[][] }
    | { type: "paragraph"; text: string };

interface MdListItem {
    text: string;
    depth: number;
    /** Checkbox state for a task-list item; `undefined` for a plain item. */
    task?: boolean;
    /** Nested block content (indented fenced code, loose paragraphs) in the item. */
    blocks: MdBlock[];
    children: MdListItem[];
}

const FENCE = /^\s*(```|~~~)\s*([\w#+.-]*)\s*$/;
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
        close: RegExp;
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
            if (fence.close.test(line)) finishFence();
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
            const item: MdListItem = { text, depth, blocks: [], children: [] };
            if (task !== undefined) item.task = task;
            while (stack.length > 0 && stack.at(-1)!.depth >= depth) stack.pop();
            if (stack.length === 0) roots.push(item);
            else stack.at(-1)!.item.children.push(item);
            stack.push({ depth, item });
            blank = false;
            continue;
        }
        if (!current) continue;
        const fenceStart = FENCE.exec(line);
        if (fenceStart) {
            flushParagraph();
            const indent = /^\s*/.exec(line)?.[0].length ?? 0;
            fence = {
                lang: fenceStart[2] || undefined,
                indent,
                close: new RegExp(`^\\s*${fenceStart[1]}\\s*$`),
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
    let fence: string | null = null;
    for (const line of lines) {
        if (fence) {
            body.push(line);
            if (line.trim() === fence) fence = null;
            continue;
        }
        const fenceStart = FENCE.exec(line);
        if (fenceStart) {
            fence = fenceStart[1];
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

/** Split Markdown source into simple blocks. */
function parseBlocks(source: string): MdBlock[] {
    const lines = source.replace(/\r\n?/g, "\n").split("\n");
    const blocks: MdBlock[] = [];
    let index = 0;

    while (index < lines.length) {
        const line = lines[index]!;
        if (line.trim() === "") {
            index++;
            continue;
        }

        const fence = FENCE.exec(line);
        if (fence) {
            const marker = fence[1];
            const lang = fence[2] || undefined;
            const body: string[] = [];
            index++;
            while (index < lines.length && !lines[index]!.trim().startsWith(marker)) {
                body.push(lines[index]!);
                index++;
            }
            if (index < lines.length) index++;
            blocks.push({ type: "code", lang, text: body.join("\n") });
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
            blocks.push({ type: "quote", text: quoted.join("\n") });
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
                FENCE.test(next) ||
                HEADING.test(next) ||
                RULE.test(next) ||
                /^\s{0,3}>\s?/.test(next) ||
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
    const href = safeHref(rawHref);
    if (href === undefined) return <Fragment key={key}>{fallback}</Fragment>;
    return (
        <a key={key} className="tsp-md-link" {...linkAttrs(href)} onClick={(event) => event.stopPropagation()}>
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
        if ((match = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/.exec(rest))) {
            flush();
            const alt = match[1];
            const title = match[3];
            nodes.push(
                <span key={nextKey()} className="tsp-md-image" role="img" aria-label={alt || title || "image"}>
                    {alt || title || "▧"}
                    {title && alt ? <span className="tsp-md-image-caption">{title}</span> : null}
                </span>
            );
            index += match[0].length;
            continue;
        }
        if ((match = /^\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/.exec(rest))) {
            flush();
            nodes.push(parseLink(match[1], match[2], marks, nextKey(), refs));
            index += match[0].length;
            continue;
        }
        if ((match = /^<((?:https?|mailto|file):[^>\s]+)>/.exec(rest))) {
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
    const Tag = ordered ? "ol" : "ul";
    return (
        <Tag className="tsp-md-list" data-depth={depth}>
            {items.map((item, itemIndex) => {
                const key = `${depth}-${itemIndex}-${item.text}`;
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
                            <MarkdownBlocks blocks={item.blocks} marks={marks} refs={refs} mermaid={mermaid} />
                        ) : null}
                        {item.children.length > 0 ? (
                            <ListItems
                                items={item.children}
                                ordered={ordered}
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
                                {parseInline(block.text, key, marks, refs)}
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
