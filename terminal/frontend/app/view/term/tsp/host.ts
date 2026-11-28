// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/**
 * TSP v1 host model.
 *
 * `TspHost.accept` takes raw pty bytes, strips complete TSP messages and hands
 * back only the bytes xterm should draw. The host owns the document a guest
 * describes: `o` opens a surface, `f` applies an atomic batch of ops, and `x`
 * closes it. Every applied frame is acknowledged so the guest can spend its
 * next credit. A hello query is answered with this terminal's capabilities.
 *
 * The model never renders. It publishes immutable snapshots (new maps and new
 * node objects for every accepted frame) for a React renderer to consume, and
 * exposes the event methods that renderer will call later. Until an `o` or `f`
 * proves a TSP guest is active, the terminal stays an ordinary ANSI terminal.
 */

import {
    encodeTspJson,
    TSP_ACTIVATION_TIMEOUT_MS,
    TSP_APC_ID,
    TSP_DEFAULT_APC_LIMIT,
    TSP_DEFAULT_CREDITS,
    TSP_KINDS,
    TSP_MAX_NODE_DEPTH,
    TSP_MAX_NODES_PER_SURFACE,
    TSP_MAX_OPS_PER_FRAME,
    TSP_MAX_SURFACES,
    TSP_MAX_TEXT_LENGTH,
    TSP_VERSION,
    TspChunkReader,
    TspStreamParser,
    type RawTspMessage,
    type TspKind,
    type TspScrollBy,
} from "./protocol";
import { isRecord } from "./type-guards";

/** One node in a surface document. Props stay opaque to the host. */
export interface TspHostNode {
    readonly id: string;
    readonly k: TspKind;
    readonly p: Readonly<Record<string, unknown>>;
    readonly children: readonly string[];
    readonly parentId: string | null;
    readonly settled: boolean;
    /** Last reveal directive; compare the surface revision to act on it once. */
    readonly reveal?: "start" | "end" | "nearest";
    /** Last scroll directive; compare the surface revision to act on it once. */
    readonly scroll?: TspScrollBy;
}

/** One open surface as the renderer sees it. */
export interface TspSurfaceSnapshot {
    readonly id: string;
    readonly rootId: string;
    readonly mode: "inline" | "screen";
    readonly title?: string;
    readonly role?: string;
    readonly seq: number;
    readonly focusedId: string | null;
    readonly nodes: ReadonlyMap<string, TspHostNode>;
    readonly revision: number;
    readonly suspended: boolean;
    /** Closed with `keep:true`: only `main` stays, and a later open may adopt it. */
    readonly kept: boolean;
}

/** The whole host state, safe to publish through React's `useSyncExternalStore`. */
export interface TspHostSnapshot {
    readonly active: boolean;
    readonly helloSeen: boolean;
    readonly fallback: boolean;
    readonly disposed: boolean;
    readonly revision: number;
    readonly activeSurfaceId: string | null;
    readonly surfaces: readonly TspSurfaceSnapshot[];
    readonly cols: number;
    readonly dark: boolean;
    readonly reduceMotion: boolean;
    readonly visible: boolean;
    readonly features: readonly string[];
}

/** A terminal event sent to the guest. `ev` tells the guest which shape to expect. */
export interface TspHostEvent {
    readonly ev: string;
    readonly [key: string]: unknown;
}

export interface TspHostOptions {
    /** Writes to the guest pty (the existing `ControllerInputCommand` path). */
    readonly send: (data: string) => void;
    /** Current terminal width in columns, read live when hello is answered. */
    readonly cols?: number | (() => number);
    readonly dark?: boolean;
    readonly reduceMotion?: boolean;
    readonly visible?: boolean;
    readonly features?: readonly string[];
    /** How long after hello to wait for an open/frame before declaring fallback. */
    readonly activationTimeoutMs?: number;
    /**
     * Framing of terminal → program messages. `apc` is the TSP standard;
     * `osc` is the ConPTY-safe `ESC ] 877 ; tsp ; … ST` form, which a Windows
     * pty needs because its input parser discards APC. The guest decoder reads
     * both.
     */
    readonly replyFraming?: "apc" | "osc";
}

interface SurfaceState {
    id: string;
    rootId: string;
    mode: "inline" | "screen";
    title?: string;
    role?: string;
    seq: number;
    focusedId: string | null;
    nodes: ReadonlyMap<string, TspHostNode>;
    revision: number;
    suspended: boolean;
    kept: boolean;
}

type SnapshotListener = (snapshot: TspHostSnapshot) => void;
type CellSize = { readonly w: number; readonly h: number };

const TSP_KIND_SET: ReadonlySet<string> = new Set(TSP_KINDS);
const encoder = new TextEncoder();
const APC_REPLY_PREFIX = `\x1b_${TSP_APC_ID};`;
const OSC_REPLY_PREFIX = `\x1b]877;${TSP_APC_ID};`;

/**
 * Reframe one encoded reply for the pty's input side. Bodies are JSON (every
 * control character escaped), so a prefix replacement cannot touch content;
 * the APC terminator ST is also a valid OSC terminator.
 */
function frameReply(message: string, framing: "apc" | "osc"): string {
    return framing === "osc" ? message.split(APC_REPLY_PREFIX).join(OSC_REPLY_PREFIX) : message;
}

function isId(value: unknown): value is string {
    return typeof value === "string" && value.length > 0 && value.length <= 1024;
}

function isCell(value: unknown): value is CellSize {
    return isRecord(value) && typeof value.w === "number" && typeof value.h === "number" && value.w > 0 && value.h > 0;
}

/** The advertised feature list: non-empty strings only, at most 64 entries. */
function normalizeFeatures(features: readonly string[] | undefined): readonly string[] {
    return (features ?? [])
        .filter((feature): feature is string => typeof feature === "string" && feature.length > 0)
        .slice(0, 64);
}

interface BuiltSubtree {
    readonly root: TspHostNode;
    readonly nodes: readonly TspHostNode[];
}

/** Flatten one wire node and its children into host nodes, rejecting a malformed subtree. */
function buildSubtree(raw: unknown, parentId: string | null, depth: number, seen: Set<string>): BuiltSubtree | null {
    if (depth > TSP_MAX_NODE_DEPTH || !isRecord(raw) || !isId(raw.id) || typeof raw.k !== "string") {
        return null;
    }
    if (!TSP_KIND_SET.has(raw.k) || seen.has(raw.id)) {
        return null;
    }
    seen.add(raw.id);
    const children: string[] = [];
    const descendants: TspHostNode[] = [];
    const rawChildren = raw.c;
    if (rawChildren !== undefined && !Array.isArray(rawChildren)) {
        return null;
    }
    const childList: readonly unknown[] = Array.isArray(rawChildren) ? rawChildren : [];
    for (const childRaw of childList) {
        const child = buildSubtree(childRaw, raw.id, depth + 1, seen);
        if (!child) {
            return null;
        }
        children.push(child.root.id);
        descendants.push(...child.nodes);
    }
    const node: TspHostNode = {
        id: raw.id,
        k: raw.k as TspKind,
        p: isRecord(raw.p) ? raw.p : {},
        children,
        parentId,
        settled: false,
    };
    return { root: node, nodes: [node, ...descendants] };
}

/** Every id in the subtree rooted at `id`, including `id`. */
function subtreeIds(nodes: ReadonlyMap<string, TspHostNode>, id: string): Set<string> {
    const found = new Set<string>();
    const stack = [id];
    while (stack.length > 0) {
        const next = stack.pop()!;
        if (found.has(next)) {
            continue;
        }
        const node = nodes.get(next);
        if (!node) {
            continue;
        }
        found.add(next);
        for (const child of node.children) {
            stack.push(child);
        }
    }
    return found;
}

function detachChild(nodes: Map<string, TspHostNode>, parentId: string, childId: string): void {
    const parent = nodes.get(parentId);
    if (!parent || !parent.children.includes(childId)) {
        return;
    }
    nodes.set(parentId, { ...parent, children: parent.children.filter((id) => id !== childId) });
}

function removeSubtree(nodes: Map<string, TspHostNode>, id: string): void {
    const node = nodes.get(id);
    if (!node) {
        return;
    }
    const ids = subtreeIds(nodes, id);
    if (node.parentId !== null) {
        detachChild(nodes, node.parentId, id);
    }
    for (const removed of ids) {
        nodes.delete(removed);
    }
}

function insertChild(nodes: Map<string, TspHostNode>, parentId: string, childId: string, before: string | null): void {
    const parent = nodes.get(parentId);
    if (!parent) {
        return;
    }
    const rest = parent.children.filter((id) => id !== childId);
    const at = before === null ? -1 : rest.indexOf(before);
    const index = at < 0 ? rest.length : at;
    nodes.set(parentId, {
        ...parent,
        children: [...rest.slice(0, index), childId, ...rest.slice(index)],
    });
}

/** Apply one frame op to the frame-local map; returns an error message when it cannot apply. */
function applyOp(nodes: Map<string, TspHostNode>, op: unknown): string | null {
    if (!Array.isArray(op) || typeof op[0] !== "string") {
        return "malformed op";
    }
    switch (op[0]) {
        case "add": {
            const id = op[1];
            const parentId = op[2];
            const before = op[3];
            if (!isId(id) || !isId(parentId) || (before !== null && !isId(before))) {
                return "malformed add";
            }
            const built = buildSubtree(op[4], parentId, 0, new Set());
            if (!built || built.root.id !== id) {
                return "malformed add node";
            }
            const parent = nodes.get(parentId);
            if (!parent || id === parentId) {
                return "missing add parent";
            }
            if (built.nodes.some((node) => node.id === parentId)) {
                return "add cycle";
            }
            if (before !== null && built.nodes.some((node) => node.id === before)) {
                return "add before own subtree";
            }
            const existing = subtreeIds(nodes, id);
            if (existing.has(parentId)) {
                return "add parent under replaced subtree";
            }
            const duplicate = built.nodes.some(
                (node) => node.id !== built.root.id && nodes.has(node.id) && !existing.has(node.id)
            );
            if (duplicate) {
                return "duplicate add id";
            }
            if (nodes.size - existing.size + built.nodes.length > TSP_MAX_NODES_PER_SURFACE) {
                return "node limit";
            }
            removeSubtree(nodes, id);
            for (const node of built.nodes) {
                nodes.set(node.id, node);
            }
            insertChild(nodes, parentId, id, before);
            return null;
        }
        case "set": {
            const node = isId(op[1]) ? nodes.get(op[1]) : undefined;
            if (!node || !isRecord(op[2])) {
                return "malformed set";
            }
            nodes.set(node.id, { ...node, p: { ...node.p, ...op[2] } });
            return null;
        }
        case "text": {
            const node = isId(op[1]) ? nodes.get(op[1]) : undefined;
            const mode = op[2];
            const text = op[3];
            if (!node || (mode !== "append" && mode !== "replace") || typeof text !== "string") {
                return "malformed text";
            }
            const current = typeof node.p.text === "string" ? node.p.text : "";
            const next = mode === "append" ? current + text : text;
            if (next.length > TSP_MAX_TEXT_LENGTH) {
                return "text limit";
            }
            nodes.set(node.id, { ...node, p: { ...node.p, text: next } });
            return null;
        }
        case "splice": {
            const node = isId(op[1]) ? nodes.get(op[1]) : undefined;
            const at = op[2];
            const del = op[3];
            const text = op[4];
            if (
                !node ||
                typeof at !== "number" ||
                typeof del !== "number" ||
                !Number.isInteger(at) ||
                !Number.isInteger(del) ||
                at < 0 ||
                del < 0 ||
                typeof text !== "string"
            ) {
                return "malformed splice";
            }
            const current = typeof node.p.text === "string" ? node.p.text : "";
            const start = Math.min(at, current.length);
            const next = current.slice(0, start) + text + current.slice(start + del);
            if (next.length > TSP_MAX_TEXT_LENGTH) {
                return "text limit";
            }
            nodes.set(node.id, { ...node, p: { ...node.p, text: next } });
            return null;
        }
        case "move": {
            const node = isId(op[1]) ? nodes.get(op[1]) : undefined;
            const parentId = op[2];
            const before = op[3];
            if (!node || !isId(parentId) || (before !== null && !isId(before))) {
                return "malformed move";
            }
            if (!nodes.has(parentId) || parentId === node.id) {
                return "missing move parent";
            }
            const subtree = subtreeIds(nodes, node.id);
            if (subtree.has(parentId) || (before !== null && subtree.has(before))) {
                return "move cycle";
            }
            if (node.parentId !== null) {
                detachChild(nodes, node.parentId, node.id);
            }
            nodes.set(node.id, { ...node, parentId });
            insertChild(nodes, parentId, node.id, before);
            return null;
        }
        case "del": {
            const id = op[1];
            if (!isId(id) || !nodes.has(id)) {
                return "missing del node";
            }
            if (nodes.get(id)?.parentId === null) {
                return "cannot delete surface root";
            }
            removeSubtree(nodes, id);
            return null;
        }
        case "settle": {
            const node = isId(op[1]) ? nodes.get(op[1]) : undefined;
            if (!node) {
                return "missing settle node";
            }
            nodes.set(node.id, { ...node, settled: true });
            return null;
        }
        case "reveal": {
            const node = isId(op[1]) ? nodes.get(op[1]) : undefined;
            const where = op[2];
            if (!node || (where !== "start" && where !== "end" && where !== "nearest")) {
                return "malformed reveal";
            }
            nodes.set(node.id, { ...node, reveal: where });
            return null;
        }
        case "scroll": {
            const node = isId(op[1]) ? nodes.get(op[1]) : undefined;
            const by = op[2];
            if (
                !node ||
                (by !== "line-up" &&
                    by !== "line-down" &&
                    by !== "page-up" &&
                    by !== "page-down" &&
                    by !== "start" &&
                    by !== "end")
            ) {
                return "malformed scroll";
            }
            nodes.set(node.id, { ...node, scroll: by });
            return null;
        }
        default:
            return `unknown op ${op[0]}`;
    }
}

/** The terminal side of TSP: framing, document state and guest events. */
export class TspHost {
    #send: (data: string) => void;
    #colsOption: number | (() => number);
    #dark: boolean;
    #reduceMotion: boolean;
    #visible: boolean;
    #features: readonly string[];
    #cols: number;
    #cell: CellSize | null = null;
    #activationTimeoutMs: number;
    #replyFraming: "apc" | "osc";
    #activationTimer: ReturnType<typeof setTimeout> | null = null;
    #fallback = false;
    #helloSeen = false;
    #engaged = false;
    #disposed = false;
    #revision = 0;
    #activeSurfaceId: string | null = null;
    #surfaces = new Map<string, SurfaceState>();
    #parser = new TspStreamParser();
    #chunks = new TspChunkReader();
    #listeners = new Set<SnapshotListener>();
    #snapshot: TspHostSnapshot;

    constructor(options: TspHostOptions) {
        this.#send = options.send;
        this.#colsOption = options.cols ?? 80;
        this.#cols = this.#readCols();
        this.#dark = options.dark ?? false;
        this.#reduceMotion = options.reduceMotion ?? false;
        this.#visible = options.visible ?? true;
        this.#features = normalizeFeatures(options.features);
        const requestedTimeout = options.activationTimeoutMs;
        this.#activationTimeoutMs =
            requestedTimeout !== undefined && Number.isFinite(requestedTimeout)
                ? Math.max(0, requestedTimeout)
                : TSP_ACTIVATION_TIMEOUT_MS;
        this.#replyFraming = options.replyFraming === "osc" ? "osc" : "apc";
        this.#snapshot = this.#buildSnapshot();
    }

    /** Consume raw pty bytes; returns the bytes that are not TSP and belong to xterm. */
    accept(data: string | Uint8Array): Uint8Array {
        if (this.#disposed) {
            return typeof data === "string" ? encoder.encode(data) : data;
        }
        const parsed = this.#parser.accept(data);
        for (const message of parsed.messages) {
            const whole = this.#chunks.feed(message);
            if (whole) {
                this.#onMessage(whole);
            }
        }
        return parsed.passthrough;
    }

    /** Send one event to the guest (once engaged). */
    sendEvent(event: TspHostEvent): void {
        if (this.#disposed || !this.#engaged) {
            return;
        }
        if (typeof event?.ev !== "string" || event.ev.length === 0) {
            return;
        }
        this.#sendJson("e", event);
    }

    /** Report a terminal width change; sends one `resize` event per actual change. */
    resize(cols: number, options: { cell?: CellSize } = {}): void {
        if (this.#disposed || !Number.isFinite(cols) || cols < 1) {
            return;
        }
        const next = Math.max(1, Math.min(10_000, Math.floor(cols)));
        let changed = next !== this.#cols;
        this.#cols = next;
        if (options.cell && isCell(options.cell)) {
            if (!this.#cell || this.#cell.w !== options.cell.w || this.#cell.h !== options.cell.h) {
                this.#cell = { w: options.cell.w, h: options.cell.h };
                changed = true;
            }
        }
        if (!changed) {
            return;
        }
        this.#emit();
        const event: TspHostEvent = this.#cell
            ? { ev: "resize", cols: this.#cols, cell: this.#cell }
            : { ev: "resize", cols: this.#cols };
        this.#sendJson("e", event);
    }

    /** Report the terminal's light/dark appearance. */
    setTheme(dark: boolean): void {
        if (this.#disposed || dark === this.#dark) {
            return;
        }
        this.#dark = dark;
        this.#emit();
        this.#sendJson("e", { ev: "theme", dark });
    }

    /** Report a reduced-motion setting change. */
    setReduceMotion(reduce: boolean): void {
        if (this.#disposed || reduce === this.#reduceMotion) {
            return;
        }
        this.#reduceMotion = reduce;
        this.#emit();
        this.#sendJson("e", { ev: "motion", reduce });
    }

    /** Report whether this pane is visible. */
    setVisible(visible: boolean): void {
        if (this.#disposed || visible === this.#visible) {
            return;
        }
        this.#visible = visible;
        this.#emit();
        this.#sendJson("e", { ev: "visible", visible });
    }

    /** Replace the feature list the terminal advertises. */
    setFeatures(features: readonly string[]): void {
        if (this.#disposed) {
            return;
        }
        const next = normalizeFeatures(features);
        if (next.length === this.#features.length && next.every((feature, i) => feature === this.#features[i])) {
            return;
        }
        this.#features = next;
        this.#emit();
        this.#sendJson("e", { ev: "features", features: next });
    }

    /** The current immutable state. */
    getSnapshot(): TspHostSnapshot {
        return this.#snapshot;
    }

    /** Subscribe to state changes; returns an unsubscribe function. */
    subscribe(listener: SnapshotListener): () => void {
        this.#listeners.add(listener);
        return () => {
            this.#listeners.delete(listener);
        };
    }

    /** Reset parsing and documents for a new pty stream, keeping appearance settings. */
    reset(): void {
        if (this.#disposed) {
            return;
        }
        this.#clearActivationTimer();
        this.#parser.reset();
        this.#chunks.clear();
        this.#surfaces.clear();
        this.#activeSurfaceId = null;
        this.#fallback = false;
        this.#helloSeen = false;
        this.#engaged = false;
        this.#emit();
    }

    /** Stop all parsing and events. Safe to call twice. */
    dispose(): void {
        if (this.#disposed) {
            return;
        }
        this.#disposed = true;
        this.#clearActivationTimer();
        this.#parser.reset();
        this.#chunks.clear();
        this.#surfaces.clear();
        this.#activeSurfaceId = null;
        this.#emit();
        this.#listeners.clear();
    }

    #readCols(): number {
        const raw = typeof this.#colsOption === "function" ? this.#colsOption() : this.#colsOption;
        return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 80;
    }

    #onMessage(message: RawTspMessage): void {
        switch (message.verb) {
            case "q":
                this.#onQuery(message.body);
                break;
            case "o":
                this.#onOpen(message.body);
                break;
            case "f":
                this.#onFrame(message.body);
                break;
            case "x":
                this.#onClose(message.body);
                break;
            default:
                break;
        }
    }

    #parseObject(body: string): Record<string, unknown> | null {
        try {
            const value: unknown = JSON.parse(body);
            return isRecord(value) ? value : null;
        } catch {
            return null;
        }
    }

    #onQuery(body: string): void {
        const query = this.#parseObject(body);
        if (!query || typeof query.q !== "string") {
            return;
        }
        if (query.q === "hello") {
            this.#engaged = true;
            this.#helloSeen = true;
            this.#sendJson("r", {
                r: "hello",
                v: TSP_VERSION,
                term: "zeta",
                kinds: TSP_KINDS,
                features: this.#features,
                apc: TSP_DEFAULT_APC_LIMIT,
                credits: TSP_DEFAULT_CREDITS,
                cols: this.#cols,
                ...(this.#cell ? { cell: this.#cell } : {}),
                dark: this.#dark,
                reduceMotion: this.#reduceMotion,
            });
            this.#emit();
            this.#scheduleActivationTimeout();
        } else if (query.q === "blobs") {
            this.#engaged = true;
            this.#sendJson("r", { r: "blobs", have: [] });
        }
    }

    #onOpen(body: string): void {
        const open = this.#parseObject(body);
        if (!open || !isId(open.id)) {
            return;
        }
        const mode =
            open.mode === undefined
                ? "inline"
                : open.mode === "screen"
                  ? "screen"
                  : open.mode === "inline"
                    ? "inline"
                    : null;
        if (!mode) {
            return;
        }
        const title = typeof open.title === "string" ? open.title : undefined;
        const role = typeof open.role === "string" ? open.role : undefined;
        const existing = this.#surfaces.get(open.id);
        if (existing && open.adopt === true) {
            this.#surfaces.set(open.id, {
                ...existing,
                mode,
                title: title ?? existing.title,
                role: role ?? existing.role,
                kept: false,
            });
        } else {
            const created = this.#createSurface(open.id, mode, title, role, true);
            if (!created) {
                return;
            }
        }
        this.#activate(open.id);
        this.#emit();
    }

    #onClose(body: string): void {
        const close = this.#parseObject(body);
        if (!close || !isId(close.id)) {
            return;
        }
        const surface = this.#surfaces.get(close.id);
        if (!surface) {
            return;
        }
        if (close.keep === true) {
            // `keep` leaves the inline surface's main region behind: dock/layer
            // are live UI and go away, and a later `o adopt` takes the surface
            // over with the main document intact.
            const nodes = new Map(surface.nodes);
            for (const live of ["dock", "layer"]) {
                if (nodes.has(live)) {
                    removeSubtree(nodes, live);
                }
            }
            this.#surfaces.set(close.id, {
                ...surface,
                nodes,
                focusedId: null,
                suspended: false,
                kept: true,
                revision: surface.revision + 1,
            });
        } else {
            this.#surfaces.delete(close.id);
        }
        if (this.#activeSurfaceId === close.id) {
            this.#activeSurfaceId = this.#nextActiveSurface(close.id);
        }
        this.#emit();
    }

    /** The surface that should own the viewport after `closedId` leaves it. */
    #nextActiveSurface(closedId: string): string | null {
        for (const [id, surface] of this.#surfaces) {
            if (id !== closedId && !surface.kept) {
                return id;
            }
        }
        return null;
    }

    #onFrame(body: string): void {
        const frame = this.#parseObject(body);
        if (
            !frame ||
            !isId(frame.sf) ||
            typeof frame.s !== "number" ||
            !Number.isFinite(frame.s) ||
            !Array.isArray(frame.ops)
        ) {
            return;
        }
        const sf = frame.sf;
        const seq = frame.s;
        if (frame.ops.length > TSP_MAX_OPS_PER_FRAME) {
            this.#sendError(sf, seq, undefined, "frame op limit");
            return;
        }
        let surface = this.#surfaces.get(sf);
        if (!surface) {
            surface = this.#createSurface(sf, "inline", undefined, undefined, false) ?? undefined;
            if (!surface) {
                this.#sendError(sf, seq, undefined, "surface limit");
                return;
            }
        } else if (surface.kept) {
            surface = { ...surface, kept: false };
            this.#surfaces.set(sf, surface);
        }
        // A page's screen surface covers the inline one. An inline frame still
        // in flight when the page opened must not pull the viewport back down;
        // it is applied to its document, but the screen keeps the viewport.
        const shown = this.#activeSurfaceId ? this.#surfaces.get(this.#activeSurfaceId) : undefined;
        if (surface.mode === "screen" || shown?.mode !== "screen") {
            this.#activate(sf);
        } else {
            this.#engaged = true;
            this.#fallback = false;
            this.#clearActivationTimer();
        }
        const nodes = new Map<string, TspHostNode>(surface.nodes);
        let focusedId = surface.focusedId;
        let suspended = surface.suspended;
        for (let index = 0; index < frame.ops.length; index++) {
            const op: unknown = frame.ops[index];
            const name = Array.isArray(op) && typeof op[0] === "string" ? op[0] : null;
            if (name === "suspend") {
                suspended = true;
                continue;
            }
            if (name === "resume") {
                suspended = false;
                continue;
            }
            if (name === "focus") {
                const target = Array.isArray(op) ? op[1] : undefined;
                if (target === null) {
                    focusedId = null;
                } else if (isId(target) && nodes.has(target)) {
                    focusedId = target;
                } else {
                    this.#sendError(sf, seq, index, "invalid focus");
                }
                continue;
            }
            const error = applyOp(nodes, op);
            if (error) {
                this.#sendError(sf, seq, index, error);
            }
        }
        if (focusedId !== null && !nodes.has(focusedId)) {
            focusedId = null;
        }
        this.#surfaces.set(sf, {
            ...surface,
            seq,
            focusedId,
            suspended,
            nodes,
            revision: surface.revision + 1,
        });
        this.#emit();
        this.#sendJson("e", { ev: "ack", sf, s: seq });
    }

    #createSurface(
        id: string,
        mode: "inline" | "screen",
        title: string | undefined,
        role: string | undefined,
        allowReplace: boolean
    ): SurfaceState | null {
        if (!this.#surfaces.has(id) && this.#surfaces.size >= TSP_MAX_SURFACES) {
            return null;
        }
        if (this.#surfaces.has(id) && !allowReplace) {
            return this.#surfaces.get(id)!;
        }
        const root: TspHostNode = {
            id,
            k: "col",
            p: {},
            children: [],
            parentId: null,
            settled: false,
        };
        const surface: SurfaceState = {
            id,
            rootId: id,
            mode,
            title,
            role,
            seq: 0,
            focusedId: null,
            nodes: new Map([[id, root]]),
            revision: 0,
            suspended: false,
            kept: false,
        };
        this.#surfaces.set(id, surface);
        return surface;
    }

    #activate(id: string): void {
        this.#engaged = true;
        this.#fallback = false;
        this.#activeSurfaceId = id;
        this.#clearActivationTimer();
    }

    #scheduleActivationTimeout(): void {
        this.#clearActivationTimer();
        if (this.#disposed || this.#surfaces.size > 0) {
            return;
        }
        this.#activationTimer = setTimeout(() => {
            this.#activationTimer = null;
            if (this.#disposed || this.#surfaces.size > 0) {
                return;
            }
            this.#fallback = true;
            this.#emit();
        }, this.#activationTimeoutMs);
    }

    #clearActivationTimer(): void {
        if (this.#activationTimer !== null) {
            clearTimeout(this.#activationTimer);
            this.#activationTimer = null;
        }
    }

    #sendJson(verb: "r" | "e", value: unknown): void {
        if (this.#disposed || !this.#engaged) {
            return;
        }
        try {
            this.#send(frameReply(encodeTspJson(verb, value), this.#replyFraming));
        } catch (error) {
            console.warn("[tsp] failed to write to the guest", error);
        }
    }

    #sendError(sf: string, s: number, op: number | undefined, msg: string): void {
        const event: Record<string, unknown> = { ev: "error", sf, s, msg };
        if (op !== undefined) {
            event.op = op;
        }
        this.#sendJson("e", event);
    }

    #buildSnapshot(): TspHostSnapshot {
        const surfaces = [...this.#surfaces.values()];
        return {
            active: this.#activeSurfaceId !== null && surfaces.length > 0,
            helloSeen: this.#helloSeen,
            fallback: this.#fallback,
            disposed: this.#disposed,
            revision: this.#revision,
            activeSurfaceId: this.#activeSurfaceId,
            surfaces,
            cols: this.#cols,
            dark: this.#dark,
            reduceMotion: this.#reduceMotion,
            visible: this.#visible,
            features: this.#features,
        };
    }

    #emit(): void {
        this.#revision++;
        this.#snapshot = this.#buildSnapshot();
        for (const listener of this.#listeners) {
            try {
                listener(this.#snapshot);
            } catch (error) {
                console.error("[tsp] snapshot listener failed", error);
            }
        }
    }
}
