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
	encodeTsp,
	TSP_ACTIVATION_TIMEOUT_MS,
	TSP_APC_ID,
	TSP_DEFAULT_APC_LIMIT,
	TSP_DEFAULT_CREDITS,
	TSP_KINDS,
	TSP_MAX_BLOB_BYTES,
	TSP_MAX_BLOBS,
	TSP_MAX_BLOB_TOTAL_BYTES,
	TSP_MAX_NODE_DEPTH,
	TSP_MAX_NODES_PER_SURFACE,
	TSP_MAX_OPS_PER_FRAME,
	TSP_MAX_SURFACES,
	TSP_MAX_TEXT_LENGTH,
	TSP_HOST_VERSION,
	TSP_VERSION,
	TspChunkReader,
	TspStreamParser,
	type RawTspMessage,
	type TspKind,
	type TspScrollBy,
} from "./protocol";
import { sha256Hex } from "./sha256";
import {
	TSP_MAX_STYLESHEET_BYTES,
	TSP_MAX_STYLESHEET_TOTAL_BYTES,
	isStylesheetName,
	utf8ByteLength,
} from "./style-scope";
import { isRecord } from "./type-guards";

export const SURFACE_INPUT_FEATURE = "zeta-input";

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
	readonly mode: "inline" | "screen" | "flow";
	readonly title?: string;
	readonly role?: string;
	readonly font?: "sans" | "mono";
	readonly listen?: boolean;
	readonly closable?: boolean;
	readonly styles?: ReadonlyMap<string, string>;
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
	/** One split block per detached live page. The active id still addresses the guest. */
	readonly detached?: ReadonlyMap<string, string>;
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

/** One content-addressed blob held for image nodes, decoded from a `b` upload. */
export interface TspBlob {
	readonly mime: string;
	readonly bytes: Uint8Array<ArrayBuffer>;
}

type ReplyFraming = "apc" | "osc" | "conpty";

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
	/** Local Windows PTYs use OSC 877 with Win32 records for the escape bytes. */
	readonly replyFraming?: ReplyFraming;
}

interface SurfaceState {
	id: string;
	rootId: string;
	mode: "inline" | "screen" | "flow";
	title?: string;
	role?: string;
	font?: "sans" | "mono";
	listen?: boolean;
	closable?: boolean;
	styles: ReadonlyMap<string, string>;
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
const CONPTY_ESCAPE = "\x1b[0;0;27;1;0;1_";

/**
 * Stock ConPTY can discard bare OSC, even between bracketed paste markers.
 * Its input parser forwards Unicode key records, letting the guest reconstruct
 * the OSC without interpreting it in the PTY. JSON has no literal escape bytes.
 */
function frameReply(message: string, framing: ReplyFraming): string {
	if (framing === "apc") return message;
	const osc = message.split(APC_REPLY_PREFIX).join(OSC_REPLY_PREFIX);
	return framing === "conpty" ? osc.replace(/\x1b/g, CONPTY_ESCAPE) : osc;
}

function isId(value: unknown): value is string {
	return typeof value === "string" && value.length > 0 && value.length <= 1024;
}

function isCell(value: unknown): value is CellSize {
	return isRecord(value) && typeof value.w === "number" && typeof value.h === "number" && value.w > 0 && value.h > 0;
}

/** A blob id from the wire: the SDK's sha256 hex, kept permissive for other producers. */
const BLOB_ID = /^[A-Za-z0-9._:-]{1,128}$/;
/** `type/subtype`, with no parameters (the data URL the renderer builds needs a bare mime). */
const BLOB_MIME = /^[A-Za-z0-9][A-Za-z0-9.+-]*\/[A-Za-z0-9][A-Za-z0-9.+-]*$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Decode one base64 upload body, rejecting malformed or oversized input. */
function decodeBlob(body: string): Uint8Array<ArrayBuffer> | null {
	if (body.length === 0 || body.length % 4 !== 0 || body.length > Math.ceil(TSP_MAX_BLOB_BYTES / 3) * 4 + 4) {
		return null;
	}
	if (!BASE64.test(body)) {
		return null;
	}
	try {
		const binary = atob(body);
		if (binary.length > TSP_MAX_BLOB_BYTES) {
			return null;
		}
		const bytes = new Uint8Array(binary.length);
		for (let index = 0; index < binary.length; index++) {
			bytes[index] = binary.charCodeAt(index);
		}
		return bytes;
	} catch {
		return null;
	}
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
	nodes.set(parentId, { ...parent, children: parent.children.filter(id => id !== childId) });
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
	const rest = parent.children.filter(id => id !== childId);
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
			if (built.nodes.some(node => node.id === parentId)) {
				return "add cycle";
			}
			if (before !== null && built.nodes.some(node => node.id === before)) {
				return "add before own subtree";
			}
			const existing = subtreeIds(nodes, id);
			if (existing.has(parentId)) {
				return "add parent under replaced subtree";
			}
			const duplicate = built.nodes.some(
				node => node.id !== built.root.id && nodes.has(node.id) && !existing.has(node.id),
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
	#replyFraming: ReplyFraming;
	#activationTimer: ReturnType<typeof setTimeout> | null = null;
	#fallback = false;
	#helloSeen = false;
	#guestSurfaceInput = false;
	#engaged = false;
	#disposed = false;
	#revision = 0;
	#activeSurfaceId: string | null = null;
	#surfaces = new Map<string, SurfaceState>();
	#detached = new Map<string, string>();
	#blobs = new Map<string, TspBlob>();
	#blobBytes = 0;
	#acceptDepth = 0;
	#flushing = false;
	#pendingReplies: Array<{ verb: "r" | "e"; value: unknown }> = [];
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
		this.#replyFraming = options.replyFraming ?? "apc";
		this.#snapshot = this.#buildSnapshot();
	}

	/** Consume raw pty bytes; returns the bytes that are not TSP and belong to xterm. */
	accept(data: string | Uint8Array): Uint8Array {
		if (this.#disposed) {
			return typeof data === "string" ? encoder.encode(data) : data;
		}
		this.#acceptDepth++;
		try {
			const parsed = this.#parser.accept(data);
			for (const message of parsed.messages) {
				const whole = this.#chunks.feed(message);
				if (whole) {
					this.#onMessage(whole);
				}
			}
			return parsed.passthrough;
		} finally {
			this.#acceptDepth--;
			if (this.#acceptDepth === 0) this.#flushReplies();
		}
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

	/** Whether both peers speak the addressed surface input events. */
	supportsSurfaceInput(): boolean {
		return this.#guestSurfaceInput && this.#features.includes(SURFACE_INPUT_FEATURE);
	}

	sendKey(id: string, seq: string): void {
		const surface = this.#surfaces.get(id);
		if (!surface || surface.kept || surface.listen === false) return;
		if (this.supportsSurfaceInput()) this.sendEvent({ ev: "key", sf: id, seq });
		else if (id === this.#activeSurfaceId) this.#send(seq);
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

	/** Blobs held for image nodes, keyed by their content address. */
	getBlobs(): ReadonlyMap<string, TspBlob> {
		return new Map(this.#blobs);
	}

	/** Bring one live surface to the viewport (the mount's surface tabs). */
	activateSurface(id: string): void {
		const surface = this.#surfaces.get(id);
		if (!surface || surface.kept || this.#detached.has(id) || this.#activeSurfaceId === id) return;
		// A split owns its page while it is open, and a live screen covers the
		// inline conversation: neither can be swapped from the source tabs.
		if (this.#detached.size > 0) return;
		if (surface.mode === "inline" && [...this.#surfaces.values()].some(item => !item.kept && item.mode === "screen")) return;
		this.#activate(id);
		this.#emit();
	}

	/** Claim the page for one split, leaving the source conversation as context. */
	attachPagePane(id: string, blockId: string): boolean {
		const surface = this.#surfaces.get(id);
		if (!surface || surface.kept || surface.mode === "inline") return false;
		const owner = this.#detached.get(id);
		if (owner) return owner === blockId;
		this.#detached.set(id, blockId);
		this.#activate(id);
		this.#emit();
		return true;
	}

	/** Closing the split returns a live page to the original terminal. */
	releasePagePane(id: string, blockId: string): void {
		if (this.#detached.get(id) !== blockId) return;
		this.#detached.delete(id);
		this.#emit();
	}

	/** Close a closable surface from the host chrome and tell the guest. */
	closeSurface(id: string): void {
		const surface = this.#surfaces.get(id);
		if (!surface?.closable || surface.kept) return;
		this.#surfaces.delete(id);
		this.#detached.delete(id);
		if (this.#activeSurfaceId === id) {
			this.#activeSurfaceId = this.#nextActiveSurface(id);
		}
		this.#emit();
		this.sendEvent({ ev: "gone", sf: id, ids: [id] });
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
		this.#detached.clear();
		this.#blobs.clear();
		this.#blobBytes = 0;
		this.#pendingReplies = [];
		this.#activeSurfaceId = null;
		this.#fallback = false;
		this.#helloSeen = false;
		this.#guestSurfaceInput = false;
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
		this.#detached.clear();
		this.#blobs.clear();
		this.#blobBytes = 0;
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
			case "s":
				this.#onStylesheet(message.body);
				break;
			case "b":
				this.#onBlob(message);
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
			this.#guestSurfaceInput = Array.isArray(query.features) && query.features.includes(SURFACE_INPUT_FEATURE);
			this.#sendJson("r", {
				r: "hello",
				v: TSP_VERSION,
				term: "zeta",
				ver: TSP_HOST_VERSION,
				kinds: TSP_KINDS,
				features: this.#features,
				apc: TSP_DEFAULT_APC_LIMIT,
				credits: TSP_DEFAULT_CREDITS,
				cols: this.#cols,
				cell: this.#cell ?? { w: 8, h: 16 },
				dark: this.#dark,
				reduceMotion: this.#reduceMotion,
				hour12: false,
			});
			this.#emit();
			this.#scheduleActivationTimeout();
		} else if (query.q === "blobs") {
			this.#engaged = true;
			const have: string[] = [];
			const seen = new Set<string>();
			for (const id of Array.isArray(query.ids) ? query.ids : []) {
				if (typeof id !== "string" || seen.has(id) || !this.#blobs.has(id)) {
					continue;
				}
				seen.add(id);
				have.push(id);
			}
			this.#sendJson("r", { r: "blobs", have });
		}
	}

	/**
	 * Verb `b`: body is base64 image bytes, parameters name the content
	 * address and mime. Bytes are bounded and the oldest blob is evicted when
	 * the store is full; a malformed or oversized upload is ignored so the
	 * guest's next `q blobs` asks it to resend.
	 */
	#onBlob(message: RawTspMessage): void {
		const mime = message.params.mime;
		if (!mime || mime.length > 128 || !BLOB_MIME.test(mime)) {
			return;
		}
		const sentId = message.params.id;
		if (sentId !== undefined && this.#blobs.has(sentId)) {
			return;
		}
		const bytes = decodeBlob(message.body);
		if (!bytes) {
			return;
		}
		// The SDK sends no `id` (wire.ts: "the host hashes them itself"); producers that do send one keep it.
		const id = sentId ?? sha256Hex(bytes);
		if (!BLOB_ID.test(id) || this.#blobs.has(id)) {
			return;
		}
		while (
			this.#blobs.size > 0 &&
			(this.#blobs.size >= TSP_MAX_BLOBS || this.#blobBytes + bytes.length > TSP_MAX_BLOB_TOTAL_BYTES)
		) {
			const oldest = this.#blobs.keys().next().value;
			if (oldest === undefined) {
				break;
			}
			const evicted = this.#blobs.get(oldest);
			this.#blobs.delete(oldest);
			this.#blobBytes -= evicted?.bytes.length ?? 0;
		}
		if (this.#blobBytes + bytes.length > TSP_MAX_BLOB_TOTAL_BYTES) {
			return;
		}
		this.#blobs.set(id, { mime, bytes });
		this.#blobBytes += bytes.length;
		this.#emit();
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
						: open.mode === "flow"
							? "flow"
							: null;
		if (!mode) {
			return;
		}
		const title = typeof open.title === "string" ? open.title : undefined;
		const role = typeof open.role === "string" ? open.role : undefined;
		const font = open.font === "sans" || open.font === "mono" ? open.font : undefined;
		const listen = open.listen === false ? false : open.listen === true ? true : undefined;
		const closable = open.closable === true ? true : undefined;
		const existing = this.#surfaces.get(open.id);
		if (existing && open.adopt === true) {
			this.#surfaces.set(open.id, {
				...existing,
				mode,
				title: title ?? existing.title,
				role: role ?? existing.role,
				font: font ?? existing.font,
				listen: listen ?? existing.listen,
				closable: closable ?? existing.closable,
				kept: false,
			});
		} else {
			const created = this.#createSurface(open.id, mode, title, role, true);
			if (!created) {
				return;
			}
			if (font || listen !== undefined || closable !== undefined) {
				this.#surfaces.set(open.id, {
					...created,
					...(font ? { font } : {}),
					...(listen !== undefined ? { listen } : {}),
					...(closable !== undefined ? { closable } : {}),
				});
			}
		}
		this.#activate(open.id);
		this.#emit();
	}

	#onStylesheet(body: string): void {
		const sheet = this.#parseObject(body);
		if (!sheet || !isStylesheetName(sheet.name)) {
			return;
		}
		const sf = typeof sheet.sf === "string" ? sheet.sf : this.#activeSurfaceId;
		const surface = sf ? this.#surfaces.get(sf) : undefined;
		if (!sf || !surface) {
			return;
		}
		let css: string | undefined;
		if (typeof sheet.css === "string" && sheet.css !== "") {
			const bytes = utf8ByteLength(sheet.css);
			// Drop an oversized update whole. Truncating CSS would leave a
			// syntactically broken tail in the document and still spend the
			// surface's budget on it.
			if (bytes > TSP_MAX_STYLESHEET_BYTES) return;
			let total = 0;
			for (const [name, value] of surface.styles) {
				if (name !== sheet.name) total += utf8ByteLength(value);
			}
			if (total + bytes > TSP_MAX_STYLESHEET_TOTAL_BYTES) return;
			css = sheet.css;
		}
		const styles = new Map(surface.styles);
		if (css === undefined) styles.delete(sheet.name);
		else styles.set(sheet.name, css);
		this.#surfaces.set(sf, { ...surface, styles, revision: surface.revision + 1 });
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
		this.#detached.delete(close.id);
		if (close.keep === true) {
			// `keep` leaves the inline surface's main region behind: dock/layer
			// are live UI and go away, and a later `o adopt` takes the surface
			// over with the main document intact.
			const nodes = new Map(surface.nodes);
			for (const live of ["dock", "layer", "side", "header"]) {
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
			if (id !== closedId && !surface.kept && !this.#detached.has(id)) {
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
			// First-frame adoption only before the handshake. A later frame for a
			// closed page must not recreate it as an inline surface; report it so
			// the guest reopens with its real mode and flags.
			if (this.#surfaces.size >= TSP_MAX_SURFACES) {
				this.#sendError(sf, seq, undefined, "surface limit");
				return;
			}
			if (this.#helloSeen) {
				this.#sendError(sf, seq, undefined, `unknown surface ${sf}`);
				return;
			}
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
		if (this.#detached.size === 0 && (surface.mode === "screen" || shown?.mode !== "screen")) {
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
		mode: "inline" | "screen" | "flow",
		title: string | undefined,
		role: string | undefined,
		allowReplace: boolean,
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
			styles: new Map(),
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
		// A guest can answer a reply synchronously (the SDK's input parser feeds
		// another frame back through `accept`). Queue while a parse is active so
		// the call stack stays bounded; the outermost accept flushes in order.
		if (this.#acceptDepth > 0 || this.#flushing) {
			this.#pendingReplies.push({ verb, value });
			return;
		}
		this.#writeJson(verb, value);
	}

	#flushReplies(): void {
		if (this.#flushing) return;
		this.#flushing = true;
		try {
			while (this.#pendingReplies.length > 0) {
				const pending = this.#pendingReplies;
				this.#pendingReplies = [];
				for (const reply of pending) this.#writeJson(reply.verb, reply.value);
			}
		} finally {
			this.#flushing = false;
		}
	}

	#writeJson(verb: "r" | "e", value: unknown): void {
		try {
			let body = JSON.stringify(value);
			if (this.#replyFraming === "conpty") {
				// ConPTY treats raw DEL as a console editing key and loses surrogate units.
				body = body.replace(/[\u007f-\u009f\uD800-\uDFFF]/g, unit => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`);
			}
			this.#send(frameReply(encodeTsp(verb, body), this.#replyFraming));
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
			detached: new Map(this.#detached),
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
