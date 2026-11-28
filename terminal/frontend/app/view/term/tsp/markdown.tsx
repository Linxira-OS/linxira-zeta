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
    children: MdListItem[];
}

const FENCE = /^\s*(```|~~~)\s*([\w#+.-]*)\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}((\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$/;
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)+\|?\s*$/;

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

function buildListItems(lines: readonly string[]): MdListItem[] {
    const roots: MdListItem[] = [];
    const stack: { depth: number; item: MdListItem }[] = [];
    for (const line of lines) {
        const match = LIST_ITEM.exec(line);
        if (!match) {
            const top = stack.at(-1);
            if (top) top.item.text += ` ${line.trim()}`;
            continue;
        }
        const depth = Math.floor(match[1].replace(/\t/g, "  ").length / 2);
        const item: MdListItem = { text: match[3], depth, children: [] };
        while (stack.length > 0 && stack.at(-1)!.depth >= depth) stack.pop();
        if (stack.length === 0) roots.push(item);
        else stack.at(-1)!.item.children.push(item);
        stack.push({ depth, item });
    }
    return roots;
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
                if (next.trim() === "") break;
                if (LIST_ITEM.test(next) || (next.startsWith(" ") && !RULE.test(next) && !HEADING.test(next))) {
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
        while (index < lines.length) {
            const next = lines[index]!;
            if (next.trim() === "") break;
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
        blocks.push({ type: "paragraph", text: paragraph.join(" ") });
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

function renderEmphasis(inner: string, marks: readonly TspSpan[] | undefined, key: string, kind: string): ReactNode {
    return (
        <span className={`tsp-md-${kind}`} key={key}>
            {parseInline(inner, key, marks)}
        </span>
    );
}

function parseLink(label: string, rawHref: string, marks: readonly TspSpan[] | undefined, key: string): ReactNode {
    const href = safeHref(rawHref);
    if (href === undefined) return <Fragment key={key}>{`[${label}](${rawHref})`}</Fragment>;
    return (
        <a key={key} className="tsp-md-link" {...linkAttrs(href)} onClick={(event) => event.stopPropagation()}>
            {parseInline(label, key, marks)}
        </a>
    );
}

/** Parse one line/run of inline Markdown to React nodes. */
export function parseInline(source: string, keyPrefix: string, marks?: readonly TspSpan[]): ReactNode[] {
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
        if ((match = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/.exec(rest))) {
            flush();
            nodes.push(
                <span key={nextKey()} className="tsp-md-image" role="img" aria-label={match[1]}>
                    {match[1] || "▧"}
                </span>
            );
            index += match[0].length;
            continue;
        }
        if ((match = /^\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/.exec(rest))) {
            flush();
            nodes.push(parseLink(match[1], match[2], marks, nextKey()));
            index += match[0].length;
            continue;
        }
        if ((match = /^<((?:https?|mailto|file):[^>\s]+)>/.exec(rest))) {
            flush();
            nodes.push(parseLink(match[1], match[1], marks, nextKey()));
            index += match[0].length;
            continue;
        }
        if (rest.startsWith("**") && (match = /^\*\*([\s\S]+?)\*\*/.exec(rest))) {
            flush();
            nodes.push(renderEmphasis(match[1], marks, nextKey(), "strong"));
            index += match[0].length;
            continue;
        }
        if (rest.startsWith("__") && (match = /^__([\s\S]+?)__/.exec(rest))) {
            flush();
            nodes.push(renderEmphasis(match[1], marks, nextKey(), "strong"));
            index += match[0].length;
            continue;
        }
        if (rest.startsWith("~~") && (match = /^~~([\s\S]+?)~~/.exec(rest))) {
            flush();
            nodes.push(renderEmphasis(match[1], marks, nextKey(), "del"));
            index += match[0].length;
            continue;
        }
        if (rest[0] === "*" && (match = /^\*([^*\n]+)\*/.exec(rest))) {
            flush();
            nodes.push(renderEmphasis(match[1], marks, nextKey(), "em"));
            index += match[0].length;
            continue;
        }
        if (rest[0] === "_" && (match = /^_([^_\n]+)_/.exec(rest))) {
            flush();
            nodes.push(renderEmphasis(match[1], marks, nextKey(), "em"));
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
}: {
    items: readonly MdListItem[];
    ordered: boolean;
    depth?: number;
}): ReactNode {
    if (items.length === 0) return null;
    const Tag = ordered ? "ol" : "ul";
    return (
        <Tag className="tsp-md-list" data-depth={depth}>
            {items.map((item) => (
                <li key={`${depth}-${item.text}`} className="tsp-md-list-item">
                    {parseInline(item.text, `li-${depth}-${item.text}`)}
                    {item.children.length > 0 ? (
                        <ListItems items={item.children} ordered={ordered} depth={depth + 1} />
                    ) : null}
                </li>
            ))}
        </Tag>
    );
}

function MarkdownBlocks({ blocks, marks }: { blocks: readonly MdBlock[]; marks?: readonly TspSpan[] }): ReactNode {
    return (
        <>
            {blocks.map((block, index) => {
                const key = `b${index}`;
                switch (block.type) {
                    case "code":
                        return (
                            <pre key={key} className="tsp-md-pre" data-lang={block.lang}>
                                <code>{block.text}</code>
                            </pre>
                        );
                    case "heading": {
                        const Tag = `h${Math.min(6, Math.max(1, block.level))}` as "h1";
                        return (
                            <Tag key={key} className="tsp-md-heading" data-level={block.level}>
                                {parseInline(block.text, key, marks)}
                            </Tag>
                        );
                    }
                    case "rule":
                        return <hr key={key} className="tsp-md-rule" />;
                    case "quote":
                        return (
                            <blockquote key={key} className="tsp-md-quote">
                                {parseInline(block.text, key, marks)}
                            </blockquote>
                        );
                    case "list":
                        return <ListItems key={key} items={block.items} ordered={block.ordered} />;
                    case "table":
                        return (
                            <div key={key} className="tsp-md-table-wrap">
                                <table className="tsp-md-table">
                                    <thead>
                                        <tr>
                                            {block.head.map((cell, cellIndex) => (
                                                <th key={cellIndex} style={{ textAlign: block.align[cellIndex] }}>
                                                    {parseInline(cell, `${key}-h${cellIndex}`, marks)}
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {block.rows.map((row, rowIndex) => (
                                            <tr key={rowIndex}>
                                                {row.map((cell, cellIndex) => (
                                                    <td key={cellIndex} style={{ textAlign: block.align[cellIndex] }}>
                                                        {parseInline(cell, `${key}-r${rowIndex}c${cellIndex}`, marks)}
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
                                {parseInline(block.text, key, marks)}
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
}

/** Render Markdown source as safe React nodes. */
export function MarkdownView({ text, marks, streaming }: MarkdownViewProps) {
    const blocks = parseBlocks(text);
    return (
        <div className={streaming ? "tsp-md tsp-md-streaming" : "tsp-md"}>
            <MarkdownBlocks blocks={blocks} marks={marks} />
        </div>
    );
}
