// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/**
 * Tern Surface Protocol (TSP) v1 framing for the terminal host.
 *
 * A message travels in-band on the pty as
 *
 *     ESC _ tsp ; <verb> [; <key>=<value>]* ; <body> ESC \
 *
 * Bodies longer than the negotiated APC limit are split into chunks sharing a
 * `c=<id>` parameter; every chunk but the last carries `m=1`, and the message's
 * own parameters ride on the first chunk. This module owns the byte-level
 * scanner that takes those messages out of the pty stream before xterm sees
 * them, plus the small encoder used for replies and events.
 *
 * The vocabulary here is deliberately minimal: only what the host needs to
 * accept a surface, apply a frame and answer a hello. Full component props live
 * in `@linxiraos/pi-wire`; the host keeps them as opaque records so a later
 * renderer can interpret them.
 */

/** Protocol version this build speaks. */
export const TSP_VERSION = 1;
/** APC identifier: every TSP message body starts with `tsp;`. */
export const TSP_APC_ID = "tsp";
/** Largest APC body the host emits before chunking. */
export const TSP_DEFAULT_APC_LIMIT = 65_536;
/** Unacknowledged frames a sender may have in flight unless hello says otherwise. */
export const TSP_DEFAULT_CREDITS = 2;
/** No open/frame after a hello request means the terminal stays ANSI. */
export const TSP_ACTIVATION_TIMEOUT_MS = 1000;

/** A whole message, chunks included, may not exceed this many UTF-16 units. */
export const TSP_MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
/** Concurrent chunked messages the reader keeps before evicting the oldest. */
export const TSP_MAX_PENDING_CHUNKS = 8;
/** Chunks one message may occupy. */
export const TSP_MAX_CHUNK_PARTS = 256;
/** Operations one frame may carry. */
export const TSP_MAX_OPS_PER_FRAME = 8192;
/** Nodes one surface may hold. */
export const TSP_MAX_NODES_PER_SURFACE = 50_000;
/** Surfaces one connection may open at once. */
export const TSP_MAX_SURFACES = 8;
/** Nested children one `add` node may carry. */
export const TSP_MAX_NODE_DEPTH = 64;
/** Primary text an op may grow a node to. */
export const TSP_MAX_TEXT_LENGTH = 4 * 1024 * 1024;

/** Every component kind in the v1 vocabulary. Sent verbatim in the hello reply. */
export const TSP_KINDS = [
    "col",
    "row",
    "card",
    "section",
    "rule",
    "spacer",
    "text",
    "md",
    "code",
    "diff",
    "ansi",
    "math",
    "image",
    "media",
    "web",
    "kv",
    "table",
    "tree",
    "json",
    "badge",
    "kbd",
    "icon",
    "spinner",
    "shimmer",
    "elapsed",
    "progress",
    "rate",
    "list",
    "item",
    "tabs",
    "editor",
    "input",
    "button",
    "buttons",
    "menu",
    "doc",
    "status",
    "seg",
    "overlay",
    "toast",
    "rows",
    "picker",
    "prefs",
    "tool",
    "checklist",
    "agent",
    "chart",
    "meter",
    "effort",
    "shell",
] as const;

export type TspKind = (typeof TSP_KINDS)[number];
export type TspVerb = "q" | "o" | "f" | "b" | "x" | "r" | "e";
export type TspScrollBy = "line-up" | "line-down" | "page-up" | "page-down" | "start" | "end";

/** A node as the wire carries it. Props stay opaque until a renderer reads them. */
export interface TspNode {
    id: string;
    k: TspKind;
    p?: Readonly<Record<string, unknown>>;
    c?: readonly TspNode[];
}

/** One operation inside a frame. */
export type TspOp =
    | readonly [op: "add", id: string, parent: string, before: string | null, node: TspNode]
    | readonly [op: "set", id: string, props: Readonly<Record<string, unknown>>]
    | readonly [op: "text", id: string, mode: "append" | "replace", text: string]
    | readonly [op: "splice", id: string, at: number, del: number, text: string]
    | readonly [op: "move", id: string, parent: string, before: string | null]
    | readonly [op: "del", id: string]
    | readonly [op: "settle", id: string]
    | readonly [op: "focus", id: string | null]
    | readonly [op: "reveal", id: string, where: "start" | "end" | "nearest"]
    | readonly [op: "scroll", id: string, by: TspScrollBy]
    | readonly [op: "suspend"]
    | readonly [op: "resume"];

/** An atomic batch of ops for one surface. */
export interface TspFrame {
    /** Surface id. */
    sf: string;
    /** Monotonic per-surface sequence number. */
    s: number;
    ops: readonly TspOp[];
}

/** Verb `o`: open (or adopt) a surface. */
export interface TspOpen {
    id: string;
    mode: "inline" | "screen";
    title?: string;
    role?: string;
    adopt?: boolean;
}

/** Verb `x`: close a surface. */
export interface TspClose {
    id: string;
    keep: boolean;
}

/** A TSP message as it travels: verb, parameters and the still-encoded body. */
export interface RawTspMessage {
    readonly verb: string;
    readonly params: Readonly<Record<string, string>>;
    readonly body: string;
}

const APC_START = 0x1b;
const APC_INTRO = 0x5f;
const OSC_INTRO = 0x5d;
const BEL = 0x07;
const ST_FINAL = 0x5c;
const TSP_PREFIX_BYTES = [0x74, 0x73, 0x70, 0x3b];
/** The characters after OSC's `ESC ]` that introduce a TSP message (`877;tsp;`). */
const TSP_OSC_MARKER_BYTES = [0x38, 0x37, 0x37, 0x3b, ...TSP_PREFIX_BYTES];
const EMPTY = new Uint8Array(0);

const encoder = new TextEncoder();
const decoder = new TextDecoder();
let nextChunkId = 0;

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
    if (a.length === 0) {
        return b;
    }
    if (b.length === 0) {
        return a;
    }
    const out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
}

/** Find the next `ESC _` or `ESC ]` at or after `from`. */
function findIntro(bytes: Uint8Array, from: number): { readonly at: number; readonly osc: boolean } | null {
    for (let i = from; i + 1 < bytes.length; i++) {
        if (bytes[i] !== APC_START) {
            continue;
        }
        if (bytes[i + 1] === APC_INTRO) {
            return { at: i, osc: false };
        }
        if (bytes[i + 1] === OSC_INTRO) {
            return { at: i, osc: true };
        }
    }
    return null;
}

/** Find the next `ESC \` at or after `from`. */
function findSt(bytes: Uint8Array, from: number): number {
    for (let i = from; i + 1 < bytes.length; i++) {
        if (bytes[i] === APC_START && bytes[i + 1] === ST_FINAL) {
            return i;
        }
    }
    return -1;
}

/** The first OSC terminator (BEL or `ESC \`), or -1. */
function findOscEnd(bytes: Uint8Array, from: number): number {
    let bel = -1;
    for (let i = from; i < bytes.length; i++) {
        if (bytes[i] === BEL) {
            bel = i;
            break;
        }
    }
    const st = findSt(bytes, from);
    if (bel < 0) {
        return st;
    }
    if (st < 0) {
        return bel;
    }
    return Math.min(bel, st);
}

/** Whether the bytes at `at` are a complete, partial or absent `prefix`. */
function markerState(bytes: Uint8Array, at: number, prefix: readonly number[]): "full" | "partial" | "none" {
    for (let i = 0; i < prefix.length; i++) {
        if (at + i >= bytes.length) {
            return "partial";
        }
        if (bytes[at + i] !== prefix[i]) {
            return "none";
        }
    }
    return "full";
}

const PARAM = /^([A-Za-z0-9_]+)=([^;]*);/;

/** Split the text after `tsp;` into verb, parameters and body. */
export function splitTspPayload(payload: string): RawTspMessage | null {
    const semi = payload.indexOf(";");
    if (semi <= 0) {
        return null;
    }
    const verb = payload.slice(0, semi);
    if (!/^[a-z]$/.test(verb) && verb !== "t") {
        return null;
    }
    let rest = payload.slice(semi + 1);
    const params: Record<string, string> = {};
    for (;;) {
        const match = PARAM.exec(rest);
        if (!match) {
            break;
        }
        params[match[1]!] = match[2]!;
        rest = rest.slice(match[0].length);
    }
    // The spec writes `verb ; params ; body`; with no parameters that can arrive
    // as `verb;;body`, while the guest encoder emits `verb;body`. Accept both.
    if (Object.keys(params).length === 0 && rest.startsWith(";")) {
        rest = rest.slice(1);
    }
    return { verb, params, body: rest };
}

/** The result of one scanner feed. */
export interface TspParseResult {
    /** Bytes that are not TSP and must reach xterm unchanged. */
    readonly passthrough: Uint8Array;
    /** Complete messages found in this feed (may contain chunks; see {@link TspChunkReader}). */
    readonly messages: readonly RawTspMessage[];
    /** Messages discarded because they were oversized or malformed. */
    readonly dropped: number;
}

/**
 * Byte scanner that removes complete TSP messages from a pty stream while
 * preserving every other byte. It reads both the protocol's APC framing
 * (`ESC _ tsp;…`) and the ConPTY-safe OSC framing (`ESC ] 877 ; tsp ; …`),
 * because a Windows terminal's replies travel as OSC and a test loop may feed
 * them back through the same scanner. An incomplete TSP tail is held until the
 * next feed; a bare trailing `ESC` is held for the same reason. Buffers are
 * bounded, and an oversized message is dropped rather than buffered forever.
 */
export class TspStreamParser {
    #pending: Uint8Array = EMPTY;

    /** Feed one pty chunk; returns non-TSP bytes and any complete messages. */
    accept(chunk: string | Uint8Array): TspParseResult {
        const bytes = typeof chunk === "string" ? encoder.encode(chunk) : chunk;
        const buf = concat(this.#pending, bytes);
        this.#pending = EMPTY;
        const out: Uint8Array[] = [];
        const messages: RawTspMessage[] = [];
        let dropped = 0;
        let i = 0;

        while (i < buf.length) {
            const intro = findIntro(buf, i);
            if (!intro) {
                let flushEnd = buf.length;
                if (buf[flushEnd - 1] === APC_START) {
                    flushEnd--;
                }
                if (flushEnd > i) {
                    out.push(buf.subarray(i, flushEnd));
                }
                if (flushEnd < buf.length) {
                    this.#pending = buf.slice(flushEnd);
                }
                i = buf.length;
                break;
            }
            const start = intro.at;
            if (start > i) {
                out.push(buf.subarray(i, start));
            }
            const marker = intro.osc ? TSP_OSC_MARKER_BYTES : TSP_PREFIX_BYTES;
            const state = markerState(buf, start + 2, marker);
            if (state === "partial") {
                this.#pending = buf.slice(start);
                i = buf.length;
                break;
            }
            if (state === "none") {
                // An APC/OSC for someone else: hand its introducer through and keep scanning.
                out.push(buf.subarray(start, start + 2));
                i = start + 2;
                continue;
            }
            const contentStart = start + 2 + marker.length;
            const end = intro.osc ? findOscEnd(buf, contentStart) : findSt(buf, contentStart);
            if (end < 0) {
                if (buf.length - start > TSP_MAX_MESSAGE_BYTES) {
                    dropped++;
                    this.#pending = EMPTY;
                    i = buf.length;
                    break;
                }
                this.#pending = buf.slice(start);
                i = buf.length;
                break;
            }
            const terminator = intro.osc && buf[end] === BEL ? 1 : 2;
            if (end - start > TSP_MAX_MESSAGE_BYTES) {
                dropped++;
                i = end + terminator;
                continue;
            }
            const payload = decoder.decode(buf.subarray(contentStart, end));
            const message = splitTspPayload(payload);
            if (message) {
                messages.push(message);
            } else {
                dropped++;
            }
            i = end + terminator;
        }

        return { passthrough: concatAll(out), messages, dropped };
    }

    /** Drop a held partial message (a reset or a closed surface). */
    reset(): void {
        this.#pending = EMPTY;
    }
}

function concatAll(parts: readonly Uint8Array[]): Uint8Array {
    if (parts.length === 0) {
        return EMPTY;
    }
    if (parts.length === 1) {
        return parts[0]!;
    }
    let total = 0;
    for (const part of parts) {
        total += part.length;
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const part of parts) {
        out.set(part, at);
        at += part.length;
    }
    return out;
}

interface PendingChunk {
    verb: string;
    params: Readonly<Record<string, string>>;
    parts: string[];
    bytes: number;
}

/**
 * Joins chunked messages (`c=`/`m=1`) back into whole ones. The oldest pending
 * message is evicted when too many are in flight, and one that exceeds the
 * message bound is dropped.
 */
export class TspChunkReader {
    readonly #pending = new Map<string, PendingChunk>();

    /** Feed one APC message; returns the whole message once its last chunk arrived. */
    feed(message: RawTspMessage): RawTspMessage | null {
        const id = message.params.c;
        if (id === undefined) {
            // `m=1` without a chunk id is a malformed partial message.
            return message.params.m === "1" ? null : message;
        }
        let entry = this.#pending.get(id);
        if (!entry) {
            if (this.#pending.size >= TSP_MAX_PENDING_CHUNKS) {
                const oldest = this.#pending.keys().next().value;
                if (oldest !== undefined) {
                    this.#pending.delete(oldest);
                }
            }
            const { c: _c, m: _m, ...params } = message.params;
            entry = { verb: message.verb, params, parts: [], bytes: 0 };
            this.#pending.set(id, entry);
        }
        entry.parts.push(message.body);
        entry.bytes += message.body.length;
        if (entry.bytes > TSP_MAX_MESSAGE_BYTES || entry.parts.length > TSP_MAX_CHUNK_PARTS) {
            this.#pending.delete(id);
            return null;
        }
        if (message.params.m === "1") {
            return null;
        }
        this.#pending.delete(id);
        return { verb: entry.verb, params: entry.params, body: entry.parts.join("") };
    }

    /** Number of messages waiting for more chunks. */
    get pendingCount(): number {
        return this.#pending.size;
    }

    /** Drop partial messages (a connection reset). */
    clear(): void {
        this.#pending.clear();
    }
}

/** Whether the bytes at `at` read as a `key=value;` parameter segment. */
function paramShapedAt(bytes: Uint8Array, at: number): boolean {
    let i = at;
    while (i < bytes.length) {
        const byte = bytes[i]!;
        if (
            !(
                (byte >= 0x30 && byte <= 0x39) ||
                (byte >= 0x41 && byte <= 0x5a) ||
                (byte >= 0x61 && byte <= 0x7a) ||
                byte === 0x5f
            )
        ) {
            break;
        }
        i++;
    }
    if (i === at || bytes[i] !== 0x3d) {
        return false;
    }
    for (i++; i < bytes.length; i++) {
        if (bytes[i] === 0x3b) {
            return true;
        }
    }
    return false;
}

/** Whether a chunk may end before `at`: on a code point boundary, with no parameter-shaped remainder. */
function canCut(bytes: Uint8Array, at: number): boolean {
    return (bytes[at]! & 0xc0) !== 0x80 && !paramShapedAt(bytes, at);
}

function header(verb: string, params: Readonly<Record<string, string>> | undefined): string {
    let out = `\x1b_${TSP_APC_ID};${verb};`;
    if (params) {
        for (const key in params) {
            out += `${key}=${params[key]};`;
        }
    }
    return out;
}

/**
 * Encode one message, chunked to `limit` body bytes. Parameter keys must be
 * `[A-Za-z0-9_]+` and values must not contain `;`.
 */
export function encodeTsp(
    verb: TspVerb,
    body: string,
    params?: Readonly<Record<string, string>>,
    limit = TSP_DEFAULT_APC_LIMIT
): string {
    // Every UTF-16 unit is at most 3 UTF-8 bytes: short bodies skip the byte count.
    if (body.length * 3 <= limit) {
        return `${header(verb, params)}${body}\x1b\\`;
    }
    const bytes = encoder.encode(body);
    if (bytes.length <= limit) {
        return `${header(verb, params)}${body}\x1b\\`;
    }
    const id = (nextChunkId++).toString(36);
    const step = Math.max(1, Math.floor(limit));
    let out = "";
    let start = 0;
    let first = true;
    while (start < bytes.length) {
        let end = bytes.length;
        if (bytes.length - start > step) {
            end = start + step;
            while (end > start && !canCut(bytes, end)) {
                end--;
            }
            if (end === start) {
                end = start + step + 1;
                while (end < bytes.length && !canCut(bytes, end)) {
                    end++;
                }
            }
        }
        const last = end >= bytes.length;
        const chunkParams: Record<string, string> = first && params ? { ...params, c: id } : { c: id };
        if (!last) {
            chunkParams.m = "1";
        }
        out += `${header(verb, chunkParams)}${decoder.decode(bytes.subarray(start, end))}\x1b\\`;
        first = false;
        start = end;
    }
    return out;
}

/** Encode `value` as a JSON-bodied message. */
export function encodeTspJson(
    verb: TspVerb,
    value: unknown,
    params?: Readonly<Record<string, string>>,
    limit?: number
): string {
    return encodeTsp(verb, JSON.stringify(value), params, limit);
}
