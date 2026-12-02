// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

/**
 * Kitty graphics protocol support (APC G).
 *
 * Supported subset:
 *
 * - Actions `t` (transmit), `T` (transmit and display), `p` (place), `d` (delete) and `q`
 *   (query/feature query).
 * - Direct transmission (`t=d`) of PNG (`f=100`), RGBA (`f=32`) and RGB (`f=24`) payloads.
 * - Chunked transmissions (`m=1`) with the limits below.
 * - Image ids (`i`) and placement ids (`p`), source rectangles (`x`,`y`,`w`,`h`), destination
 *   cells (`c`,`r`) and pixel offsets (`X`,`Y`), z ordering (`z`) and the cursor movement policy
 *   (`C`).
 * - Quiet levels (`q=0/1/2`) and protocol error responses.
 * - Screen/alternate-buffer/scrollback cleanup through xterm markers, ED 2, buffer switches and
 *   terminal reset.
 *
 * Deliberately unsupported controls are rejected with an ENOTSUP response instead of being
 * silently misinterpreted: file/shared-memory transmission (`t=f/t/s`), compression (`o`),
 * indexed-colour formats (`f=8/16`), image numbers (`I`), Unicode placeholders (`U=1`),
 * relative placements (`P`,`Q`,`H`,`V`) and animation (`a=f/a/c`, `d=f`). Unknown control keys
 * are ignored for forward compatibility.
 *
 * The scanner strips APC G sequences, captures their payload/control data and (when integrated
 * with a terminal) replaces each one with a private CSI marker. The marker is consumed by a CSI
 * handler at exactly the same point in the parsed stream, so image placement sees the cursor
 * position that belongs to the sequence. This is what makes multiple placements in one PTY
 * write and the cursor movement rule reliable.
 */

import type { IDisposable, Terminal } from "@xterm/xterm";

const ESC = 0x1b;
const APC_INTRO = 0x5f; // "_" after ESC
const KITTY_INTRO = 0x47; // "G"
const ST_FINAL = 0x5c; // "\" after ESC
const ST_C1 = 0x9c;
const SEMICOLON = 0x3b;
const EMPTY_BYTES = new Uint8Array(0);

export const DEFAULT_KITTY_MAX_CONTROL_BYTES = 4096;
export const DEFAULT_KITTY_MAX_SEQUENCE_BYTES = 16 * 1024 * 1024;
export const DEFAULT_KITTY_MAX_EVENTS_PER_CHUNK = 64;

/** Decoded payload bytes accepted for one image. */
export const DEFAULT_KITTY_MAX_IMAGE_BYTES = 20 * 1024 * 1024;
/** Pixels accepted for one image (4096 x 4096). */
export const DEFAULT_KITTY_MAX_PIXELS = 16_777_216;
/** Longest image edge accepted, so a 1 x 16M request cannot bypass memory bounds. */
export const DEFAULT_KITTY_MAX_DIMENSION = 16_384;
/** Pixel storage for all retained images (width * height * 4). */
export const DEFAULT_KITTY_STORAGE_LIMIT_BYTES = 64 * 1024 * 1024;
export const DEFAULT_KITTY_MAX_IMAGES = 128;
export const DEFAULT_KITTY_MAX_PLACEMENTS = 512;

const MAX_PENDING_MARKERS = 4096;

export interface KittyGraphicsOptions {
    /** Maximum control-data bytes retained for parsing (default 4096). */
    maxControlBytes?: number;
    /** Maximum bytes in one APC sequence before it is marked truncated (default 16 MiB). */
    maxSequenceBytes?: number;
    /** Maximum events returned by one accept call (default 64). */
    maxEventsPerChunk?: number;
    /**
     * Replacement for a stripped Kitty sequence. The terminal integration uses it to enqueue the
     * event and return a private CSI marker. Omitting it strips the sequence completely.
     */
    replaceSequence?: (event: KittyGraphicsEvent) => string;
}

export interface KittyGraphicsEvent {
    /** Kitty action field (`a`), e.g. `q`, `t`, `T`, `p`, `d`; null when absent. */
    action: string | null;
    imageId: number | null;
    /** Image number (`I`); unsupported by the renderer, parsed for error reporting. */
    imageNumber: number | null;
    placementId: number | null;
    /** Response quiet level (`q`), 0, 1 or 2. */
    quiet: number;
    /** More chunks follow (`m=1`). */
    more: boolean;
    /** Pixel format (`f`), null when absent (32 is the protocol default). */
    format: number | null;
    /** Transmission medium (`t`), null when absent (`d` default). */
    transmission: string | null;
    /** Image width (`s`) for raw formats. */
    width: number | null;
    /** Image height (`v`) for raw formats. */
    height: number | null;
    /** File size (`S`) and offset (`O`), file transmission only. */
    dataSize: number | null;
    dataOffset: number | null;
    /** Compression (`o`), only `z` is defined. */
    compression: string | null;
    /** Source rectangle in image pixels (`x`,`y`,`w`,`h`). */
    sourceX: number;
    sourceY: number;
    sourceWidth: number;
    sourceHeight: number;
    /** Pixel offsets inside the first cell (`X`,`Y`). */
    destinationX: number;
    destinationY: number;
    /** Destination size in terminal cells (`c`,`r`), 0 when unspecified. */
    columns: number;
    rows: number;
    /** Cursor movement policy (`C`): 0 moves, 1 leaves the cursor. */
    cursorPolicy: number;
    /** Stacking order (`z`). */
    zIndex: number;
    /** Unicode placeholder mode (`U=1`); parsed but unsupported. */
    unicodePlaceholder: boolean;
    /** Relative placements (`P`,`Q`,`H`,`V`); parsed but unsupported. */
    parentImageId: number;
    parentPlacementId: number;
    parentOffsetX: number;
    parentOffsetY: number;
    /** Delete selector (`d`). */
    deleteMode: string | null;
    /** Feature query selector (`e`). */
    feature: string | null;
    /** All control keys seen, used to recognize chunk continuations. */
    keys: string[];
    payload: Uint8Array;
    hasPayload: boolean;
    payloadBytes: number;
    controlBytes: number;
    sequenceBytes: number;
    /** Control or sequence exceeded its configured bound. */
    truncated: boolean;
}

export interface KittyGraphicsScanResult<T extends string | Uint8Array = string | Uint8Array> {
    /** Input with complete or partial Kitty APC G sequences removed or replaced by markers. */
    data: T;
    events: KittyGraphicsEvent[];
    /** Kitty sequence bytes removed by this call (spans a sequence completed in this call). */
    droppedBytes: number;
    /** Events beyond maxEventsPerChunk that were counted but not returned. */
    eventsDropped: number;
}

type ScanState = "text" | "esc" | "escApc" | "kitty" | "kittyEsc";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function findKittyStart(data: Uint8Array): number {
    for (let i = 0; i < data.length - 1; i++) {
        const byte = data[i];
        if (byte === ESC && data[i + 1] === APC_INTRO && i + 2 < data.length && data[i + 2] === KITTY_INTRO) {
            return i;
        }
    }
    return -1;
}

function trailingPrefixLength(data: Uint8Array): number {
    const length = data.length;
    if (length === 0) {
        return 0;
    }
    if (length >= 2 && data[length - 2] === ESC && data[length - 1] === APC_INTRO) {
        return 2;
    }
    return data[length - 1] === ESC ? 1 : 0;
}

function parseInteger(value: string): number | null {
    if (!/^[0-9]{1,10}$/.test(value)) {
        return null;
    }
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
}

function parseSignedInteger(value: string): number | null {
    if (!/^-?[0-9]{1,10}$/.test(value)) {
        return null;
    }
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed < -2147483648 || parsed > 2147483647) {
        return null;
    }
    return parsed;
}

interface ParsedControl {
    action: string | null;
    imageId: number | null;
    imageNumber: number | null;
    placementId: number | null;
    quiet: number;
    more: boolean;
    format: number | null;
    transmission: string | null;
    width: number | null;
    height: number | null;
    dataSize: number | null;
    dataOffset: number | null;
    compression: string | null;
    sourceX: number;
    sourceY: number;
    sourceWidth: number;
    sourceHeight: number;
    destinationX: number;
    destinationY: number;
    columns: number;
    rows: number;
    cursorPolicy: number;
    zIndex: number;
    unicodePlaceholder: boolean;
    parentImageId: number;
    parentPlacementId: number;
    parentOffsetX: number;
    parentOffsetY: number;
    deleteMode: string | null;
    feature: string | null;
    keys: string[];
    controlBytes: number;
}

function singleChar(value: string): string | null {
    return value.length > 0 ? value.charAt(0) : null;
}

function parseControl(control: Uint8Array, controlBytes: number): ParsedControl {
    const text = textDecoder.decode(control.subarray(0, controlBytes));
    const parsed: ParsedControl = {
        action: null,
        imageId: null,
        imageNumber: null,
        placementId: null,
        quiet: 0,
        more: false,
        format: null,
        transmission: null,
        width: null,
        height: null,
        dataSize: null,
        dataOffset: null,
        compression: null,
        sourceX: 0,
        sourceY: 0,
        sourceWidth: 0,
        sourceHeight: 0,
        destinationX: 0,
        destinationY: 0,
        columns: 0,
        rows: 0,
        cursorPolicy: 0,
        zIndex: 0,
        unicodePlaceholder: false,
        parentImageId: 0,
        parentPlacementId: 0,
        parentOffsetX: 0,
        parentOffsetY: 0,
        deleteMode: null,
        feature: null,
        keys: [],
        controlBytes,
    };
    const saturation = (value: number): number => Math.max(0, Math.min(value, 4294967295));
    for (const part of text.split(",")) {
        const separator = part.indexOf("=");
        if (separator <= 0) {
            continue;
        }
        const key = part.slice(0, separator);
        const value = part.slice(separator + 1);
        parsed.keys.push(key);
        switch (key) {
            case "a":
                parsed.action = singleChar(value);
                break;
            case "i": {
                const parsedValue = parseInteger(value);
                parsed.imageId = parsedValue == null ? null : saturation(parsedValue);
                break;
            }
            case "I": {
                const parsedValue = parseInteger(value);
                parsed.imageNumber = parsedValue == null ? null : saturation(parsedValue);
                break;
            }
            case "p": {
                const parsedValue = parseInteger(value);
                parsed.placementId = parsedValue == null ? null : saturation(parsedValue);
                break;
            }
            case "q": {
                const parsedValue = parseInteger(value);
                parsed.quiet = parsedValue == null ? 0 : Math.min(parsedValue, 2);
                break;
            }
            case "m": {
                const parsedValue = parseInteger(value);
                parsed.more = parsedValue === 1;
                break;
            }
            case "f": {
                const parsedValue = parseInteger(value);
                parsed.format = parsedValue;
                break;
            }
            case "t":
                parsed.transmission = singleChar(value);
                break;
            case "s": {
                const parsedValue = parseInteger(value);
                parsed.width = parsedValue;
                break;
            }
            case "v": {
                const parsedValue = parseInteger(value);
                parsed.height = parsedValue;
                break;
            }
            case "S": {
                const parsedValue = parseInteger(value);
                parsed.dataSize = parsedValue;
                break;
            }
            case "O": {
                const parsedValue = parseInteger(value);
                parsed.dataOffset = parsedValue;
                break;
            }
            case "o":
                parsed.compression = singleChar(value);
                break;
            case "x":
                parsed.sourceX = parseInteger(value) ?? 0;
                break;
            case "y":
                parsed.sourceY = parseInteger(value) ?? 0;
                break;
            case "w":
                parsed.sourceWidth = parseInteger(value) ?? 0;
                break;
            case "h":
                parsed.sourceHeight = parseInteger(value) ?? 0;
                break;
            case "X":
                parsed.destinationX = parseInteger(value) ?? 0;
                break;
            case "Y":
                parsed.destinationY = parseInteger(value) ?? 0;
                break;
            case "c":
                parsed.columns = parseInteger(value) ?? 0;
                break;
            case "r":
                parsed.rows = parseInteger(value) ?? 0;
                break;
            case "C":
                parsed.cursorPolicy = parseInteger(value) ?? 0;
                break;
            case "z":
                parsed.zIndex = parseSignedInteger(value) ?? 0;
                break;
            case "U":
                parsed.unicodePlaceholder = parseInteger(value) === 1;
                break;
            case "P":
                parsed.parentImageId = parseInteger(value) ?? 0;
                break;
            case "Q":
                parsed.parentPlacementId = parseInteger(value) ?? 0;
                break;
            case "H":
                parsed.parentOffsetX = parseSignedInteger(value) ?? 0;
                break;
            case "V":
                parsed.parentOffsetY = parseSignedInteger(value) ?? 0;
                break;
            case "d":
                parsed.deleteMode = singleChar(value);
                break;
            case "e":
                parsed.feature = singleChar(value);
                break;
        }
    }
    return parsed;
}

function isContinuation(keys: string[], action: string | null): boolean {
    if (action != null) {
        return false;
    }
    for (const key of keys) {
        if (key !== "m" && key !== "q") {
            return false;
        }
    }
    return true;
}

export class KittyGraphicsScanner {
    #maxControlBytes: number;
    #maxSequenceBytes: number;
    #maxEventsPerChunk: number;
    #replaceSequence: ((event: KittyGraphicsEvent) => string) | null;
    #state: ScanState = "text";
    #pending: Uint8Array = EMPTY_BYTES;
    #control: Uint8Array;
    #controlLength = 0;
    #payload: Uint8Array = EMPTY_BYTES;
    #payloadLength = 0;
    #sawSeparator = false;
    #payloadBytes = 0;
    #sequenceBytes = 0;
    #sequencePrefixBytes = 0;
    #truncated = false;

    constructor(options: KittyGraphicsOptions = {}) {
        this.#maxControlBytes = Math.max(1, options.maxControlBytes ?? DEFAULT_KITTY_MAX_CONTROL_BYTES);
        this.#maxSequenceBytes = Math.max(
            this.#maxControlBytes,
            options.maxSequenceBytes ?? DEFAULT_KITTY_MAX_SEQUENCE_BYTES
        );
        this.#maxEventsPerChunk = Math.max(1, options.maxEventsPerChunk ?? DEFAULT_KITTY_MAX_EVENTS_PER_CHUNK);
        this.#replaceSequence = options.replaceSequence ?? null;
        this.#control = new Uint8Array(this.#maxControlBytes);
    }

    reset(): void {
        this.#state = "text";
        this.#pending = EMPTY_BYTES;
        this.#resetSequence();
    }

    #resetSequence(): void {
        this.#controlLength = 0;
        this.#payloadLength = 0;
        this.#sawSeparator = false;
        this.#payloadBytes = 0;
        this.#sequenceBytes = 0;
        this.#sequencePrefixBytes = 0;
        this.#truncated = false;
    }

    #hasPartial(): boolean {
        return this.#pending.length > 0 || this.#state !== "text";
    }

    #ensurePayloadCapacity(length: number): void {
        if (this.#payload.length >= length) {
            return;
        }
        let capacity = Math.min(this.#maxSequenceBytes, Math.max(length, this.#payload.length * 2, 256));
        while (capacity < length) {
            capacity = Math.min(this.#maxSequenceBytes, capacity * 2);
        }
        const next = new Uint8Array(capacity);
        if (this.#payloadLength > 0) {
            next.set(this.#payload.subarray(0, this.#payloadLength), 0);
        }
        this.#payload = next;
    }

    #consumeSequenceByte(byte: number): void {
        this.#sequenceBytes++;
        if (this.#sequenceBytes > this.#maxSequenceBytes) {
            this.#truncated = true;
        }
        if (!this.#sawSeparator) {
            if (byte === SEMICOLON) {
                this.#sawSeparator = true;
                return;
            }
            if (this.#controlLength < this.#maxControlBytes) {
                this.#control[this.#controlLength++] = byte;
            } else {
                this.#truncated = true;
            }
            return;
        }
        if (this.#payloadBytes < this.#maxSequenceBytes) {
            this.#payloadBytes++;
            if (this.#payloadLength < this.#maxSequenceBytes) {
                this.#ensurePayloadCapacity(this.#payloadLength + 1);
                this.#payload[this.#payloadLength++] = byte;
            }
        }
    }

    #finishSequence(emit: (event: KittyGraphicsEvent) => void): { marker: string | null; dropped: number } {
        const parsed = parseControl(this.#control, this.#controlLength);
        const event: KittyGraphicsEvent = {
            ...parsed,
            hasPayload: this.#payloadBytes > 0,
            payloadBytes: this.#payloadBytes,
            sequenceBytes: this.#sequenceBytes,
            truncated: this.#truncated || this.#sequencePrefixBytes + this.#sequenceBytes > this.#maxSequenceBytes,
            payload: this.#payloadLength > 0 ? this.#payload.slice(0, this.#payloadLength) : EMPTY_BYTES,
        };
        let marker: string | null = null;
        emit(event);
        if (this.#replaceSequence != null) {
            try {
                marker = this.#replaceSequence(event);
            } catch {
                marker = null;
            }
        }
        const dropped = this.#sequencePrefixBytes + this.#sequenceBytes;
        this.#resetSequence();
        return { marker, dropped };
    }

    accept<T extends string | Uint8Array>(data: T): KittyGraphicsScanResult<T | Uint8Array> {
        const original = data;
        let bytes: Uint8Array;
        if (typeof data === "string") {
            if (!this.#hasPartial() && data.indexOf("\x1b") < 0) {
                return { data: original, events: [], droppedBytes: 0, eventsDropped: 0 };
            }
            bytes = textEncoder.encode(data);
        } else {
            bytes = data;
        }

        if (bytes.length === 0) {
            return { data: original, events: [], droppedBytes: 0, eventsDropped: 0 };
        }

        if (!this.#hasPartial() && findKittyStart(bytes) < 0) {
            const hold = trailingPrefixLength(bytes);
            if (hold === 0) {
                return { data: original, events: [], droppedBytes: 0, eventsDropped: 0 };
            }
            this.#pending = bytes.slice(bytes.length - hold);
            return {
                data: bytes.subarray(0, bytes.length - hold),
                events: [],
                droppedBytes: 0,
                eventsDropped: 0,
            };
        }

        const pendingLength = this.#pending.length;
        const totalLength = pendingLength + bytes.length;
        let combined = bytes;
        if (pendingLength > 0) {
            combined = new Uint8Array(totalLength);
            combined.set(this.#pending, 0);
            combined.set(bytes, pendingLength);
            this.#pending = EMPTY_BYTES;
        }

        const events: KittyGraphicsEvent[] = [];
        let eventsDropped = 0;
        let droppedBytes = 0;
        const emit = (event: KittyGraphicsEvent): void => {
            if (events.length < this.#maxEventsPerChunk) {
                events.push(event);
            } else {
                eventsDropped++;
            }
        };

        let output: Uint8Array | null = null;
        let outputLength = 0;
        const ensureOutput = (additional: number): void => {
            const needed = outputLength + additional;
            if (output == null) {
                output = new Uint8Array(Math.max(totalLength, needed));
                return;
            }
            if (needed <= output.length) {
                return;
            }
            let capacity = output.length * 2;
            while (capacity < needed) {
                capacity *= 2;
            }
            const next = new Uint8Array(capacity);
            next.set(output.subarray(0, outputLength), 0);
            output = next;
        };
        const write = (byte: number): void => {
            ensureOutput(1);
            output[outputLength++] = byte;
        };
        const writeString = (text: string): void => {
            ensureOutput(text.length);
            for (let i = 0; i < text.length; i++) {
                output[outputLength++] = text.charCodeAt(i) & 0xff;
            }
        };

        let state = this.#state;
        for (let i = 0; i < combined.length; i++) {
            const byte = combined[i];
            switch (state) {
                case "text":
                    if (byte === ESC) {
                        state = "esc";
                    } else {
                        write(byte);
                    }
                    break;
                case "esc":
                    if (byte === APC_INTRO) {
                        state = "escApc";
                    } else if (byte === ESC) {
                        write(ESC);
                        state = "esc";
                    } else {
                        write(ESC);
                        write(byte);
                        state = "text";
                    }
                    break;
                case "escApc":
                    if (byte === KITTY_INTRO) {
                        this.#sequencePrefixBytes = 3;
                        state = "kitty";
                    } else {
                        write(ESC);
                        write(APC_INTRO);
                        if (byte === ESC) {
                            state = "esc";
                        } else {
                            write(byte);
                            state = "text";
                        }
                    }
                    break;
                case "kitty":
                    if (byte === ESC) {
                        state = "kittyEsc";
                    } else if (byte === ST_C1) {
                        const finished = this.#finishSequence(emit);
                        droppedBytes += finished.dropped + 1;
                        if (finished.marker != null) {
                            writeString(finished.marker);
                        }
                        state = "text";
                    } else {
                        this.#consumeSequenceByte(byte);
                    }
                    break;
                case "kittyEsc":
                    if (byte === ST_FINAL) {
                        const finished = this.#finishSequence(emit);
                        droppedBytes += finished.dropped + 2;
                        if (finished.marker != null) {
                            writeString(finished.marker);
                        }
                        state = "text";
                    } else if (byte === ESC) {
                        this.#consumeSequenceByte(byte);
                        state = "kittyEsc";
                    } else {
                        this.#consumeSequenceByte(byte);
                        state = "kitty";
                    }
                    break;
            }
        }

        let pending: Uint8Array = EMPTY_BYTES;
        if (state === "esc") {
            pending = new Uint8Array([ESC]);
        } else if (state === "escApc") {
            pending = new Uint8Array([ESC, APC_INTRO]);
        }
        this.#pending = pending;
        this.#state = state;

        if (output == null) {
            if (pendingLength > 0 || droppedBytes > 0 || this.#hasPartial()) {
                return {
                    data: EMPTY_BYTES,
                    events,
                    droppedBytes,
                    eventsDropped,
                };
            }
            return { data: original, events, droppedBytes, eventsDropped };
        }

        return {
            data: output.slice(0, outputLength),
            events,
            droppedBytes,
            eventsDropped,
        };
    }
}

export interface KittyCellSize {
    width: number;
    height: number;
}

export interface KittyCursorState {
    col: number;
    /** Absolute line in the active buffer (viewportY + cursorY). */
    line: number;
    viewportY: number;
    rows: number;
    cols: number;
    bufferType: "normal" | "alternate";
}

/** A placement anchor. `line` must update as scrollback trims and -1 means disposed. */
export interface KittyAnchor {
    readonly line: number;
    /** Notified when the terminal trims the anchored line, so the placement can be dropped. */
    onDispose?: (handler: () => void) => void;
    dispose(): void;
}

export interface KittyGraphicsContext {
    cursor(): KittyCursorState;
    /** Anchor the placement to the current line. */
    createAnchor(): KittyAnchor;
    /** Move the terminal cursor right then down. */
    moveCursor(columns: number, rows: number): void;
    cellSize(): KittyCellSize;
    /** The image store changed and the overlay should repaint. */
    changed(): void;
    /** Send protocol response bytes back to the pty. */
    respond(data: string): void;
}

export interface KittySessionOptions {
    maxImageBytes?: number;
    maxPixels?: number;
    maxDimension?: number;
    storageLimitBytes?: number;
    maxImages?: number;
    maxPlacements?: number;
}

export type KittyImageFormat = "png" | "rgba" | "rgb";

export interface KittyImage {
    /** Store-local id; never sent over the wire. */
    internalId: number;
    /** Protocol image id; 0 means the image is not addressable. */
    publicId: number;
    width: number;
    height: number;
    format: KittyImageFormat;
    /** PNG-encoded bytes, or raw RGB/RGBA pixel bytes. */
    data: Uint8Array;
    /** Accounted storage, four bytes per pixel. */
    pixelBytes: number;
    sequence: number;
}

export interface KittyPlacement {
    internalId: number;
    image: KittyImage;
    placementId: number;
    /** Source rectangle in image pixels. */
    source: { x: number; y: number; width: number; height: number };
    xOffset: number;
    yOffset: number;
    columns: number;
    rows: number;
    zIndex: number;
    /** Cell column the placement starts at. */
    col: number;
    anchor: KittyAnchor;
    bufferType: "normal" | "alternate";
}

export interface KittyPlacementRect {
    placement: KittyPlacement;
    image: KittyImage;
    sx: number;
    sy: number;
    sw: number;
    sh: number;
    dx: number;
    dy: number;
    dw: number;
    dh: number;
    zIndex: number;
}

export interface KittyPlacementPainter {
    drawImage(
        image: KittyImage,
        sx: number,
        sy: number,
        sw: number,
        sh: number,
        dx: number,
        dy: number,
        dw: number,
        dh: number
    ): void;
}

class KittyFailure extends Error {
    readonly code: string;

    constructor(code: string, message: string) {
        super(message);
        this.code = code;
    }
}

function fail(code: string, message: string): never {
    throw new KittyFailure(code, message);
}

function failureMessage(error: unknown): string {
    if (error instanceof KittyFailure) {
        return `${error.code}:${error.message}`;
    }
    return "EINVAL:invalid graphics command";
}

function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(value, max));
}

function decodeBase64(data: Uint8Array, maxBytes: number): Uint8Array {
    const values = new Int16Array(128).fill(-1);
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    for (let i = 0; i < alphabet.length; i++) {
        values[alphabet.charCodeAt(i)] = i;
    }
    let dataChars = 0;
    let padding = 0;
    let sawPadding = false;
    for (const byte of data) {
        if (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d) {
            continue;
        }
        if (byte === 0x3d) {
            sawPadding = true;
            padding++;
            continue;
        }
        if (sawPadding || byte >= 128 || values[byte] < 0) {
            fail("EINVAL", "invalid base64 payload");
        }
        dataChars++;
    }
    if (dataChars === 0) {
        return EMPTY_BYTES;
    }
    const remainder = dataChars % 4;
    if (padding > 2 || remainder === 1 || (padding !== 0 && padding !== (4 - remainder) % 4)) {
        fail("EINVAL", "invalid base64 payload");
    }
    const capacity = Math.floor((dataChars * 3) / 4);
    if (capacity > maxBytes) {
        fail("ENOSPC", "image data too large");
    }
    const output = new Uint8Array(capacity);
    let accumulator = 0;
    let bits = 0;
    let written = 0;
    for (const byte of data) {
        if (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d || byte === 0x3d) {
            continue;
        }
        accumulator = (accumulator << 6) | values[byte];
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            output[written++] = (accumulator >> bits) & 0xff;
        }
    }
    return output.subarray(0, written);
}

function readPngSize(data: Uint8Array): { width: number; height: number } {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (data.length < 33) {
        fail("EINVAL", "invalid PNG payload");
    }
    for (let i = 0; i < signature.length; i++) {
        if (data[i] !== signature[i]) {
            fail("EINVAL", "invalid PNG payload");
        }
    }
    const length = ((data[8] << 24) | (data[9] << 16) | (data[10] << 8) | data[11]) >>> 0;
    const type = String.fromCharCode(data[12], data[13], data[14], data[15]);
    if (length !== 13 || type !== "IHDR") {
        fail("EINVAL", "invalid PNG header");
    }
    const width = ((data[16] << 24) | (data[17] << 16) | (data[18] << 8) | data[19]) >>> 0;
    const height = ((data[20] << 24) | (data[21] << 16) | (data[22] << 8) | data[23]) >>> 0;
    if (width === 0 || height === 0) {
        fail("EINVAL", "invalid PNG dimensions");
    }
    return { width, height };
}

function validateDimensions(
    width: number,
    height: number,
    options: Required<KittySessionOptions>
): { width: number; height: number } {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        fail("EINVAL", "missing image dimensions");
    }
    if (width > options.maxDimension || height > options.maxDimension) {
        fail("ENOSPC", "image dimension too large");
    }
    if (width > Math.floor(options.maxPixels / height)) {
        fail("ENOSPC", "image too large");
    }
    return { width, height };
}

interface ParsedImageData {
    format: KittyImageFormat;
    width: number;
    height: number;
}

function parseImageData(
    event: KittyGraphicsEvent,
    bytes: Uint8Array,
    options: Required<KittySessionOptions>
): ParsedImageData {
    if (bytes.length > options.maxImageBytes) {
        fail("ENOSPC", "image data too large");
    }
    const format = event.format ?? 32;
    if (format === 100) {
        const size = readPngSize(bytes);
        const validated = validateDimensions(size.width, size.height, options);
        return { format: "png", width: validated.width, height: validated.height };
    }
    if (format !== 24 && format !== 32) {
        fail("ENOTSUP", `unsupported image format ${format}`);
    }
    if (event.width == null || event.height == null) {
        fail("EINVAL", "missing raw image dimensions");
    }
    const validated = validateDimensions(event.width, event.height, options);
    const bytesPerPixel = format === 24 ? 3 : 4;
    const expected = validated.width * validated.height * bytesPerPixel;
    if (bytes.length !== expected) {
        fail("EINVAL", "invalid raw image data size");
    }
    return { format: format === 24 ? "rgb" : "rgba", width: validated.width, height: validated.height };
}

function sourceRect(placement: KittyPlacement): { x: number; y: number; width: number; height: number } {
    const image = placement.image;
    const x = clamp(placement.source.x, 0, image.width);
    const y = clamp(placement.source.y, 0, image.height);
    const width = placement.source.width > 0 ? Math.min(placement.source.width, image.width - x) : image.width - x;
    const height = placement.source.height > 0 ? Math.min(placement.source.height, image.height - y) : image.height - y;
    return { x, y, width, height };
}

function placementRows(placement: KittyPlacement, cell: KittyCellSize): number {
    if (placement.rows > 0) {
        return placement.rows;
    }
    const source = sourceRect(placement);
    if (cell.height > 0) {
        return Math.max(1, Math.ceil((placement.yOffset + source.height) / cell.height));
    }
    return 1;
}

/**
 * Convert a placement into viewport pixel coordinates. Returns null when the cell metrics are not
 * known yet, the anchor was disposed, or the source rectangle is empty.
 */
export function computeKittyPlacementRect(
    placement: KittyPlacement,
    viewportY: number,
    cell: KittyCellSize
): KittyPlacementRect | null {
    if (!Number.isFinite(cell.width) || !Number.isFinite(cell.height) || cell.width <= 0 || cell.height <= 0) {
        return null;
    }
    const line = placement.anchor.line;
    if (!Number.isFinite(line) || line < 0) {
        return null;
    }
    const source = sourceRect(placement);
    if (source.width <= 0 || source.height <= 0) {
        return null;
    }
    let targetWidth = source.width;
    let targetHeight = source.height;
    let offsetX = 0;
    let offsetY = 0;
    const columns = Math.max(0, placement.columns);
    const rows = Math.max(0, placement.rows);
    if (columns > 0 && rows > 0) {
        const cellWidth = columns * cell.width;
        const cellHeight = rows * cell.height;
        const scale = Math.min(cellWidth / source.width, cellHeight / source.height);
        targetWidth = source.width * scale;
        targetHeight = source.height * scale;
        offsetX = (cellWidth - targetWidth) / 2;
        offsetY = (cellHeight - targetHeight) / 2;
    } else if (columns > 0) {
        targetWidth = columns * cell.width;
        targetHeight = (source.height * targetWidth) / source.width;
    } else if (rows > 0) {
        targetHeight = rows * cell.height;
        targetWidth = (source.width * targetHeight) / source.height;
    }
    return {
        placement,
        image: placement.image,
        sx: source.x,
        sy: source.y,
        sw: source.width,
        sh: source.height,
        dx: placement.col * cell.width + placement.xOffset + offsetX,
        dy: (line - viewportY) * cell.height + placement.yOffset + offsetY,
        dw: targetWidth,
        dh: targetHeight,
        zIndex: placement.zIndex,
    };
}

/** Cursor advance after a placement: the placement rectangle in cells. */
export function computeKittyCursorAdvance(
    placement: KittyPlacement,
    cell: KittyCellSize
): { columns: number; rows: number } {
    if (placement.columns > 0 || placement.rows > 0) {
        const rect = computeKittyPlacementRect(placement, 0, cell);
        if (rect == null) {
            return { columns: placement.columns, rows: placement.rows };
        }
        return {
            columns:
                placement.columns > 0
                    ? placement.columns
                    : Math.max(1, Math.ceil((placement.xOffset + rect.dw) / cell.width)),
            rows:
                placement.rows > 0
                    ? placement.rows
                    : Math.max(1, Math.ceil((placement.yOffset + rect.dh) / cell.height)),
        };
    }
    const source = sourceRect(placement);
    return {
        columns: cell.width > 0 ? Math.max(1, Math.ceil((placement.xOffset + source.width) / cell.width)) : 1,
        rows: cell.height > 0 ? Math.max(1, Math.ceil((placement.yOffset + source.height) / cell.height)) : 1,
    };
}

/**
 * Paint placements in z order into a painter seam. Tests use a fake painter; production uses the
 * canvas overlay. Placements anchored outside the viewport are still passed to the painter (the
 * canvas clips them), but invalid anchors/source rectangles are skipped.
 */
export function paintKittyPlacements(
    painter: KittyPlacementPainter,
    placements: readonly KittyPlacement[],
    viewportY: number,
    cell: KittyCellSize,
    bufferType?: "normal" | "alternate"
): number {
    const rects: KittyPlacementRect[] = [];
    for (const placement of placements) {
        if (bufferType != null && placement.bufferType !== bufferType) {
            continue;
        }
        const rect = computeKittyPlacementRect(placement, viewportY, cell);
        if (rect != null) {
            rects.push(rect);
        }
    }
    rects.sort((a, b) => {
        if (a.zIndex !== b.zIndex) {
            return a.zIndex - b.zIndex;
        }
        if (a.image.publicId !== b.image.publicId) {
            return a.image.publicId - b.image.publicId;
        }
        return a.placement.internalId - b.placement.internalId;
    });
    for (const rect of rects) {
        painter.drawImage(rect.image, rect.sx, rect.sy, rect.sw, rect.sh, rect.dx, rect.dy, rect.dw, rect.dh);
    }
    return rects.length;
}

interface PendingUpload {
    action: "t" | "T";
    event: KittyGraphicsEvent;
    chunks: Uint8Array[];
    encodedBytes: number;
}

/**
 * Protocol state machine and bounded image store. It is independent of the DOM so placement
 * geometry, deletion, quiet levels and bounds can be tested without a browser.
 */
export class KittyGraphicsSession {
    readonly #ctx: KittyGraphicsContext;
    readonly #options: Required<KittySessionOptions>;
    #images = new Map<number, KittyImage>();
    #imagesByPublicId = new Map<number, KittyImage>();
    #placements: KittyPlacement[] = [];
    #pending: PendingUpload | null = null;
    #nextImageId = 1;
    #nextPlacementId = 1;
    #nextSequence = 1;
    #storageBytes = 0;
    #markerId = 0;
    #markers = new Map<number, KittyGraphicsEvent>();
    #disposed = false;

    constructor(ctx: KittyGraphicsContext, options: KittySessionOptions = {}) {
        this.#ctx = ctx;
        this.#options = {
            maxImageBytes: Math.max(1, options.maxImageBytes ?? DEFAULT_KITTY_MAX_IMAGE_BYTES),
            maxPixels: Math.max(1, options.maxPixels ?? DEFAULT_KITTY_MAX_PIXELS),
            maxDimension: Math.max(1, options.maxDimension ?? DEFAULT_KITTY_MAX_DIMENSION),
            storageLimitBytes: Math.max(1, options.storageLimitBytes ?? DEFAULT_KITTY_STORAGE_LIMIT_BYTES),
            maxImages: Math.max(1, options.maxImages ?? DEFAULT_KITTY_MAX_IMAGES),
            maxPlacements: Math.max(1, options.maxPlacements ?? DEFAULT_KITTY_MAX_PLACEMENTS),
        };
    }

    get storageBytes(): number {
        return this.#storageBytes;
    }

    get imageCount(): number {
        return this.#images.size;
    }

    get placementCount(): number {
        return this.#placements.length;
    }

    get pendingUploadBytes(): number {
        return this.#pending?.encodedBytes ?? 0;
    }

    getPlacements(): readonly KittyPlacement[] {
        return this.#placements;
    }

    getImage(internalId: number): KittyImage | undefined {
        return this.#images.get(internalId);
    }

    getImages(): readonly KittyImage[] {
        return [...this.#images.values()];
    }

    /** Queue an event behind a marker; returns the CSI marker to write in its place. */
    markerFor(event: KittyGraphicsEvent): string {
        const id = ++this.#markerId;
        this.#markers.set(id, event);
        if (this.#markers.size > MAX_PENDING_MARKERS) {
            const oldest = this.#markers.keys().next().value;
            if (oldest != null) {
                this.#markers.delete(oldest);
            }
        }
        return `\x1b[>0;${id}z`;
    }

    /** Consume a marker produced by markerFor. */
    handleMarker(params: (number | number[])[]): void {
        if (this.#disposed || params.length < 2) {
            return;
        }
        const id = params[params.length - 1];
        if (typeof id !== "number") {
            return;
        }
        const event = this.#markers.get(id);
        if (event == null) {
            return;
        }
        this.#markers.delete(id);
        this.handleEvent(event);
    }

    handleEvent(event: KittyGraphicsEvent): void {
        if (this.#disposed) {
            return;
        }
        try {
            this.#dispatch(event);
        } catch (error) {
            this.#respondError(event, error);
        }
    }

    /** Delete placements visible in the viewport (ED 2). */
    clearVisible(): void {
        const cursor = this.#ctx.cursor();
        const cell = this.#ctx.cellSize();
        const removedImages = new Set<KittyImage>();
        const removed: KittyPlacement[] = [];
        this.#placements = this.#placements.filter((placement) => {
            if (placement.bufferType !== cursor.bufferType) {
                return true;
            }
            const rows = placementRows(placement, cell);
            const intersects =
                placement.anchor.line >= 0 &&
                placement.anchor.line + rows - 1 >= cursor.viewportY &&
                placement.anchor.line <= cursor.viewportY + cursor.rows - 1;
            if (!intersects) {
                return true;
            }
            removedImages.add(placement.image);
            removed.push(placement);
            return false;
        });
        for (const placement of removed) {
            placement.anchor.dispose();
        }
        if (removed.length > 0) {
            this.#freeUnusedImages(removedImages);
            this.#ctx.changed();
        }
    }

    /** Clear placements belonging to a buffer (alternate-screen switch). */
    clearBuffer(bufferType: "normal" | "alternate"): void {
        const removedImages = new Set<KittyImage>();
        const removed: KittyPlacement[] = [];
        this.#placements = this.#placements.filter((placement) => {
            if (placement.bufferType !== bufferType) {
                return true;
            }
            removedImages.add(placement.image);
            removed.push(placement);
            return false;
        });
        for (const placement of removed) {
            placement.anchor.dispose();
        }
        if (removed.length > 0) {
            this.#freeUnusedImages(removedImages);
            this.#ctx.changed();
        }
    }

    reset(): void {
        this.#abortPending();
        const placements = this.#placements;
        this.#placements = [];
        for (const placement of placements) {
            placement.anchor.dispose();
        }
        this.#images.clear();
        this.#imagesByPublicId.clear();
        this.#storageBytes = 0;
        this.#markers.clear();
        this.#ctx.changed();
    }

    dispose(): void {
        this.reset();
        this.#disposed = true;
    }

    #abortPending(): void {
        this.#pending = null;
    }

    #dispatch(event: KittyGraphicsEvent): void {
        if (event.truncated) {
            const first = this.#pending?.event;
            this.#abortPending();
            if (first != null) {
                this.#respondError(first, new KittyFailure("EINVAL", "graphics sequence too large"));
                return;
            }
            fail("EINVAL", "graphics sequence too large");
        }
        if (event.imageId != null && event.imageNumber != null) {
            fail("EINVAL", "both i and I were specified");
        }
        const action = event.action;
        if (this.#pending != null) {
            if (isContinuation(event.keys, action)) {
                this.#appendChunk(event);
                return;
            }
            if (action === "q") {
                this.#handleQuery(event);
                return;
            }
            if (action === "d") {
                this.#abortPending();
                this.#handleDelete(event);
                return;
            }
            this.#abortPending();
            fail("EINVAL", "graphics command interrupted a chunked upload");
        }
        if (isContinuation(event.keys, action)) {
            if (event.more) {
                fail("EINVAL", "chunk continuation without an upload");
            }
            return;
        }
        const effectiveAction = action ?? "t";
        switch (effectiveAction) {
            case "t":
            case "T":
                this.#handleTransmit(event, effectiveAction as "t" | "T");
                return;
            case "p":
                this.#handlePlace(event);
                return;
            case "d":
                this.#handleDelete(event);
                return;
            case "q":
                this.#handleQuery(event);
                return;
            case "f":
            case "a":
            case "c":
                fail("ENOTSUP", "animation is not supported");
                break;
            default:
                fail("ENOTSUP", `unsupported action ${action}`);
        }
    }

    #startUpload(event: KittyGraphicsEvent, action: "t" | "T"): void {
        this.#validateTransmissionSupport(event);
        if (!event.more) {
            this.#finishUpload({ action, event, chunks: [event.payload], encodedBytes: event.payload.length });
            return;
        }
        this.#pending = {
            action,
            event,
            chunks: [event.payload],
            encodedBytes: event.payload.length,
        };
    }

    #appendChunk(event: KittyGraphicsEvent): void {
        const pending = this.#pending;
        if (pending == null) {
            fail("EINVAL", "chunk continuation without an upload");
        }
        pending.chunks.push(event.payload);
        pending.encodedBytes += event.payload.length;
        if (event.keys.includes("q")) {
            pending.event.quiet = Math.max(pending.event.quiet, event.quiet);
        }
        const maxEncoded = Math.ceil((this.#options.maxImageBytes * 4) / 3) + 8;
        if (pending.encodedBytes > maxEncoded) {
            this.#abortPending();
            this.#respondError(pending.event, new KittyFailure("ENOSPC", "image data too large"));
            return;
        }
        if (!event.more) {
            this.#pending = null;
            try {
                this.#finishUpload(pending);
            } catch (error) {
                this.#respondError(pending.event, error);
            }
        }
    }

    #handleTransmit(event: KittyGraphicsEvent, action: "t" | "T"): void {
        this.#startUpload(event, action);
    }

    #finishUpload(upload: PendingUpload): void {
        const event = upload.event;
        this.#validateTransmissionSupport(event);
        let encoded: Uint8Array;
        if (upload.chunks.length === 1) {
            encoded = upload.chunks[0];
        } else {
            encoded = new Uint8Array(upload.encodedBytes);
            let offset = 0;
            for (const chunk of upload.chunks) {
                encoded.set(chunk, offset);
                offset += chunk.length;
            }
        }
        const bytes = decodeBase64(encoded, this.#options.maxImageBytes);
        const parsed = parseImageData(event, bytes, this.#options);
        if (upload.action === "t") {
            if (event.imageId != null && event.imageId > 0) {
                this.#storeImage(event, parsed, bytes);
            }
            this.#respondOk(event);
            return;
        }
        const image = this.#storeImage(event, parsed, bytes);
        this.#placeImage(image, event);
        this.#respondOk(event);
    }

    #validateTransmissionSupport(event: KittyGraphicsEvent): void {
        if (event.imageNumber != null) {
            fail("ENOTSUP", "image numbers are not supported");
        }
        if (event.transmission != null && event.transmission !== "d") {
            fail("ENOTSUP", `transmission medium ${event.transmission} is not supported`);
        }
        if (event.compression != null) {
            fail("ENOTSUP", "compression is not supported");
        }
        if (event.unicodePlaceholder) {
            fail("ENOTSUP", "unicode placeholders are not supported");
        }
        if (
            event.parentImageId !== 0 ||
            event.parentPlacementId !== 0 ||
            event.parentOffsetX !== 0 ||
            event.parentOffsetY !== 0
        ) {
            fail("ENOTSUP", "relative placements are not supported");
        }
        if (event.format != null && event.format !== 24 && event.format !== 32 && event.format !== 100) {
            fail("ENOTSUP", `image format ${event.format} is not supported`);
        }
    }

    #storeImage(event: KittyGraphicsEvent, parsed: ParsedImageData, data: Uint8Array): KittyImage {
        const publicId = event.imageId != null && event.imageId > 0 ? event.imageId : 0;
        const pixelBytes = parsed.width * parsed.height * 4;
        if (pixelBytes > this.#options.storageLimitBytes) {
            fail("ENOSPC", "image exceeds the storage limit");
        }
        if (publicId > 0) {
            const existing = this.#imagesByPublicId.get(publicId);
            if (existing != null) {
                this.#removeImage(existing);
            }
        }
        while (
            this.#storageBytes + pixelBytes > this.#options.storageLimitBytes ||
            this.#images.size >= this.#options.maxImages
        ) {
            if (!this.#evictOneImage()) {
                fail("ENOSPC", "image storage is full");
            }
        }
        const image: KittyImage = {
            internalId: this.#nextImageId++,
            publicId,
            width: parsed.width,
            height: parsed.height,
            format: parsed.format,
            data,
            pixelBytes,
            sequence: this.#nextSequence++,
        };
        this.#images.set(image.internalId, image);
        if (publicId > 0) {
            this.#imagesByPublicId.set(publicId, image);
        }
        this.#storageBytes += pixelBytes;
        return image;
    }

    #evictOneImage(): boolean {
        for (const image of this.#images.values()) {
            if (!this.#placements.some((placement) => placement.image === image)) {
                this.#removeImage(image);
                return true;
            }
        }
        const first = this.#images.values().next().value;
        if (first == null) {
            return false;
        }
        this.#removeImage(first);
        return true;
    }

    #removeImage(image: KittyImage): void {
        for (const placement of this.#placements.filter((candidate) => candidate.image === image)) {
            this.#removePlacement(placement);
        }
        if (this.#images.get(image.internalId) === image) {
            this.#images.delete(image.internalId);
            this.#storageBytes = Math.max(0, this.#storageBytes - image.pixelBytes);
        }
        if (image.publicId > 0 && this.#imagesByPublicId.get(image.publicId) === image) {
            this.#imagesByPublicId.delete(image.publicId);
        }
    }

    #freeUnusedImages(images: Set<KittyImage>): void {
        for (const image of images) {
            if (!this.#placements.some((placement) => placement.image === image)) {
                this.#removeImage(image);
            }
        }
    }

    #findImage(event: KittyGraphicsEvent): KittyImage | undefined {
        if (event.imageId == null || event.imageId <= 0) {
            return undefined;
        }
        return this.#imagesByPublicId.get(event.imageId);
    }

    #handlePlace(event: KittyGraphicsEvent): void {
        this.#validateTransmissionSupport(event);
        const image = this.#findImage(event);
        if (image == null) {
            fail("ENOENT", "image not found");
        }
        this.#placeImage(image, event);
        this.#respondOk(event);
    }

    #placeImage(image: KittyImage, event: KittyGraphicsEvent): KittyPlacement {
        const cursor = this.#ctx.cursor();
        const source = sourceRect({
            internalId: 0,
            image,
            placementId: 0,
            source: {
                x: event.sourceX,
                y: event.sourceY,
                width: event.sourceWidth,
                height: event.sourceHeight,
            },
            xOffset: 0,
            yOffset: 0,
            columns: 0,
            rows: 0,
            zIndex: 0,
            col: 0,
            anchor: { line: 0, dispose: () => {} },
            bufferType: cursor.bufferType,
        });
        if (source.width <= 0 || source.height <= 0) {
            fail("EINVAL", "empty source rectangle");
        }
        const placementPublicId = image.publicId > 0 ? (event.placementId != null ? event.placementId : 0) : 0;
        if (placementPublicId > 0) {
            const existing = this.#placements.find(
                (placement) =>
                    placement.image.publicId === image.publicId && placement.placementId === placementPublicId
            );
            if (existing != null) {
                this.#removePlacement(existing);
            }
        }
        const columns = Math.min(Math.max(0, event.columns), Math.max(1, cursor.cols));
        const rows = Math.min(Math.max(0, event.rows), Math.max(1, cursor.rows));
        const placement: KittyPlacement = {
            internalId: this.#nextPlacementId++,
            image,
            placementId: placementPublicId,
            source,
            xOffset: Math.max(0, event.destinationX),
            yOffset: Math.max(0, event.destinationY),
            columns,
            rows,
            zIndex: event.zIndex,
            col: clamp(cursor.col, 0, Math.max(0, cursor.cols - 1)),
            anchor: this.#ctx.createAnchor(),
            bufferType: cursor.bufferType,
        };
        this.#placements.push(placement);
        placement.anchor.onDispose?.(() => {
            const index = this.#placements.indexOf(placement);
            if (index >= 0) {
                this.#placements.splice(index, 1);
                this.#ctx.changed();
            }
        });
        while (this.#placements.length > this.#options.maxPlacements) {
            const oldest = this.#placements[0];
            this.#removePlacement(oldest);
        }
        if (event.cursorPolicy !== 1) {
            const advance = computeKittyCursorAdvance(placement, this.#ctx.cellSize());
            this.#ctx.moveCursor(advance.columns, advance.rows);
        }
        this.#ctx.changed();
        return placement;
    }

    #removePlacement(placement: KittyPlacement): void {
        const index = this.#placements.indexOf(placement);
        if (index >= 0) {
            this.#placements.splice(index, 1);
        }
        placement.anchor.dispose();
    }

    #deleteMatches(
        event: KittyGraphicsEvent,
        mode: string
    ): { placements: Set<KittyPlacement>; images: Set<KittyImage> } {
        const result = {
            placements: new Set<KittyPlacement>(),
            images: new Set<KittyImage>(),
        };
        const cursor = this.#ctx.cursor();
        const cell = this.#ctx.cellSize();
        const intersectsCell = (placement: KittyPlacement, col: number, line: number): boolean => {
            const rect = computeKittyPlacementRect(placement, cursor.viewportY, cell);
            if (rect == null) {
                return false;
            }
            const x = placement.col;
            const y = placement.anchor.line;
            const rows = placementRows(placement, cell);
            const columns = placement.columns > 0 ? placement.columns : Math.max(1, Math.ceil(rect.dw / cell.width));
            return col >= x && col < x + columns && line >= y && line < y + rows;
        };
        switch (mode) {
            case "a":
            case "A":
                for (const placement of this.#placements) {
                    if (placement.bufferType !== cursor.bufferType) {
                        continue;
                    }
                    const rows = placementRows(placement, cell);
                    if (
                        placement.anchor.line >= 0 &&
                        placement.anchor.line + rows - 1 >= cursor.viewportY &&
                        placement.anchor.line <= cursor.viewportY + cursor.rows - 1
                    ) {
                        result.placements.add(placement);
                        result.images.add(placement.image);
                    }
                }
                break;
            case "i":
            case "I": {
                const image = this.#findImage(event);
                if (image == null) {
                    fail("ENOENT", "image not found");
                }
                result.images.add(image);
                for (const placement of this.#placements) {
                    if (placement.image !== image) {
                        continue;
                    }
                    if (event.placementId != null && event.placementId > 0) {
                        if (placement.placementId === event.placementId) {
                            result.placements.add(placement);
                        }
                    } else {
                        result.placements.add(placement);
                    }
                }
                break;
            }
            case "c":
            case "C": {
                for (const placement of this.#placements) {
                    if (
                        placement.bufferType === cursor.bufferType &&
                        intersectsCell(placement, cursor.col, cursor.line)
                    ) {
                        result.placements.add(placement);
                        result.images.add(placement.image);
                    }
                }
                break;
            }
            case "p":
            case "P":
            case "q":
            case "Q": {
                const targetCol = event.sourceX - 1;
                const targetLine = cursor.viewportY + event.sourceY - 1;
                for (const placement of this.#placements) {
                    if (
                        (mode === "q" || mode === "Q" ? placement.zIndex === event.zIndex : true) &&
                        placement.bufferType === cursor.bufferType &&
                        intersectsCell(placement, targetCol, targetLine)
                    ) {
                        result.placements.add(placement);
                        result.images.add(placement.image);
                    }
                }
                break;
            }
            case "x":
            case "X": {
                const targetCol = event.sourceX - 1;
                for (const placement of this.#placements) {
                    const rect = computeKittyPlacementRect(placement, cursor.viewportY, cell);
                    if (rect == null) {
                        continue;
                    }
                    const columns =
                        placement.columns > 0 ? placement.columns : Math.max(1, Math.ceil(rect.dw / cell.width));
                    if (placement.col <= targetCol && targetCol < placement.col + columns) {
                        result.placements.add(placement);
                        result.images.add(placement.image);
                    }
                }
                break;
            }
            case "y":
            case "Y": {
                const targetLine = cursor.viewportY + event.sourceY - 1;
                for (const placement of this.#placements) {
                    const rows = placementRows(placement, cell);
                    if (
                        placement.anchor.line >= 0 &&
                        targetLine >= placement.anchor.line &&
                        targetLine < placement.anchor.line + rows
                    ) {
                        result.placements.add(placement);
                        result.images.add(placement.image);
                    }
                }
                break;
            }
            case "z":
            case "Z": {
                for (const placement of this.#placements) {
                    if (placement.zIndex === event.zIndex) {
                        result.placements.add(placement);
                        result.images.add(placement.image);
                    }
                }
                break;
            }
            case "r":
            case "R": {
                const from = event.sourceX;
                const to = event.sourceY > 0 ? event.sourceY : 4294967295;
                for (const image of this.#images.values()) {
                    if (image.publicId >= from && image.publicId <= to) {
                        result.images.add(image);
                        for (const placement of this.#placements) {
                            if (placement.image === image) {
                                result.placements.add(placement);
                            }
                        }
                    }
                }
                break;
            }
            default:
                fail("ENOTSUP", `unsupported delete selector ${mode}`);
        }
        return result;
    }

    #handleDelete(event: KittyGraphicsEvent): void {
        const mode = event.deleteMode ?? "a";
        if (mode === "f" || mode === "F" || mode === "n" || mode === "N") {
            fail("ENOTSUP", `unsupported delete selector ${mode}`);
        }
        const matched = this.#deleteMatches(event, mode);
        const freeData = mode === mode.toUpperCase();
        for (const placement of matched.placements) {
            this.#removePlacement(placement);
        }
        if (freeData) {
            for (const image of matched.images) {
                if (!this.#placements.some((placement) => placement.image === image)) {
                    this.#removeImage(image);
                }
            }
        }
        if (matched.placements.size > 0 || (freeData && matched.images.size > 0)) {
            this.#ctx.changed();
        }
        if (event.imageId != null && event.imageId > 0) {
            this.#respondOk(event);
        }
    }

    #handleQuery(event: KittyGraphicsEvent): void {
        if (event.feature != null) {
            const feature = event.feature;
            const supported =
                feature === "t" || feature === "T" || feature === "p" || feature === "d" || feature === "q";
            const extras: string[] = [];
            if (supported) {
                extras.push(`e=${feature}`);
                if (event.cursorPolicy !== 0) {
                    extras.push(`C=${event.cursorPolicy}`);
                }
                if (event.zIndex !== 0) {
                    extras.push(`z=${event.zIndex}`);
                }
                if (event.columns !== 0) {
                    extras.push(`c=${event.columns}`);
                }
                if (event.rows !== 0) {
                    extras.push(`r=${event.rows}`);
                }
                if (event.sourceX !== 0) {
                    extras.push(`x=${event.sourceX}`);
                }
                if (event.sourceY !== 0) {
                    extras.push(`y=${event.sourceY}`);
                }
                if (event.sourceWidth !== 0) {
                    extras.push(`w=${event.sourceWidth}`);
                }
                if (event.sourceHeight !== 0) {
                    extras.push(`h=${event.sourceHeight}`);
                }
            }
            this.#respondMessage(event, "OK", extras, true);
            return;
        }
        this.#validateTransmissionSupport(event);
        const hasData = event.payload.length > 0 || event.width != null || event.height != null;
        if (hasData) {
            const bytes = decodeBase64(event.payload, this.#options.maxImageBytes);
            parseImageData(event, bytes, this.#options);
        }
        this.#respondMessage(event, "OK", [], true);
    }

    #respondOk(event: KittyGraphicsEvent): void {
        const identified = event.imageId != null && event.imageId > 0;
        if (!identified) {
            return;
        }
        this.#respondMessage(event, "OK", [], true);
    }

    #respondError(event: KittyGraphicsEvent, error: unknown): void {
        this.#respondMessage(event, failureMessage(error), [], false);
    }

    #respondMessage(event: KittyGraphicsEvent, message: string, extras: string[], ok: boolean): void {
        if (event.quiet >= 2) {
            return;
        }
        if (ok && event.quiet >= 1) {
            return;
        }
        const identified = event.imageId != null && event.imageId > 0;
        // Success replies need an image id so the client can correlate them. Errors are always
        // emitted (except q=2) so a rejected unsupported control is not silent.
        if (ok && !identified && event.action !== "q") {
            return;
        }
        const parts: string[] = [];
        if (event.imageId != null && event.imageId > 0) {
            parts.push(`i=${event.imageId}`);
        }
        if (event.placementId != null && event.placementId > 0) {
            parts.push(`p=${event.placementId}`);
        }
        parts.push(...extras);
        this.#ctx.respond(`\x1b_G${parts.join(",")};${message}\x1b\\`);
    }
}

interface KittyCoreDimensions {
    css: {
        canvas: { width: number; height: number };
        cell: { width: number; height: number };
    };
}

interface KittyTerminalCore {
    screenElement?: HTMLElement;
    _renderService?: { dimensions?: KittyCoreDimensions };
    _inputHandler?: {
        cursorForward?: (handler: { params: number[] }) => void;
        cursorDown?: (handler: { params: number[] }) => void;
    };
}

function terminalCore(terminal: Terminal): KittyTerminalCore | undefined {
    return (terminal as unknown as { _core?: KittyTerminalCore })._core;
}

function coreDimensions(terminal: Terminal): KittyCoreDimensions | undefined {
    return terminalCore(terminal)?._renderService?.dimensions;
}

/**
 * DOM overlay that paints Kitty placements on a canvas above the text. The layer is
 * pointer-events:none, so xterm keeps selection, link hover and mouse reporting. Placements are
 * anchored to xterm markers and redrawn on render/scroll/resize.
 */
export class KittyImageOverlay {
    readonly #terminal: Terminal;
    readonly #session: KittyGraphicsSession;
    readonly #disposables: IDisposable[] = [];
    #canvas: HTMLCanvasElement | null = null;
    #context: CanvasRenderingContext2D | null = null;
    #frame = 0;
    #disposed = false;
    #sources = new Map<
        number,
        | { kind: "ready"; value: CanvasImageSource }
        | { kind: "loading"; value?: undefined }
        | { kind: "failed"; value?: undefined }
    >();
    #objectUrls = new Map<number, string>();

    constructor(terminal: Terminal, session: KittyGraphicsSession) {
        this.#terminal = terminal;
        this.#session = session;
        this.#disposables.push(terminal.onRender(() => this.requestRedraw()));
        this.#disposables.push(terminal.onResize(() => this.requestRedraw()));
        this.#disposables.push(terminal.onScroll(() => this.requestRedraw()));
        this.#disposables.push(terminal.onWriteParsed(() => this.requestRedraw()));
        this.#disposables.push(
            terminal.buffer.onBufferChange(() => {
                this.#session.clearBuffer("alternate");
                this.requestRedraw();
            })
        );
        this.requestRedraw();
    }

    /** Repaint on the next animation frame. */
    requestRedraw(): void {
        if (this.#disposed || this.#frame !== 0) {
            return;
        }
        if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
            this.#frame = window.requestAnimationFrame(() => {
                this.#frame = 0;
                this.#paint();
            });
        } else {
            this.#frame = setTimeout(() => {
                this.#frame = 0;
                this.#paint();
            }, 0) as unknown as number;
        }
    }

    /** ED 2: drop placements visible on screen. */
    clearVisible(): void {
        this.#session.clearVisible();
        this.requestRedraw();
    }

    /** Full reset (file truncate/terminal reset). */
    clear(): void {
        this.#session.reset();
        this.requestRedraw();
    }

    dispose(): void {
        this.#disposed = true;
        if (this.#frame !== 0) {
            if (typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
                window.cancelAnimationFrame(this.#frame);
            } else {
                clearTimeout(this.#frame);
            }
            this.#frame = 0;
        }
        for (const disposable of this.#disposables) {
            try {
                disposable.dispose();
            } catch {
                /* already disposed */
            }
        }
        this.#disposables.length = 0;
        for (const url of this.#objectUrls.values()) {
            URL.revokeObjectURL(url);
        }
        this.#objectUrls.clear();
        for (const entry of this.#sources.values()) {
            if (entry.kind === "ready" && typeof (entry.value as ImageBitmap).close === "function") {
                (entry.value as ImageBitmap).close();
            }
        }
        this.#sources.clear();
        this.#canvas?.remove();
        this.#canvas = null;
        this.#context = null;
    }

    #ensureCanvas(): HTMLCanvasElement | null {
        if (this.#canvas != null) {
            return this.#canvas;
        }
        const screen = terminalCore(this.#terminal)?.screenElement;
        if (screen == null || typeof document === "undefined") {
            return null;
        }
        const canvas = document.createElement("canvas");
        canvas.className = "xterm-kitty-image-layer";
        screen.appendChild(canvas);
        const context = canvas.getContext("2d", { alpha: true, desynchronized: true });
        if (context == null) {
            canvas.remove();
            return null;
        }
        this.#canvas = canvas;
        this.#context = context;
        return canvas;
    }

    #paint(): void {
        if (this.#disposed) {
            return;
        }
        const placements = this.#session.getPlacements();
        const prune = this.#session.getImages();
        this.#pruneSources(prune);
        if (placements.length === 0) {
            if (this.#canvas != null) {
                this.#context?.clearRect(0, 0, this.#canvas.width, this.#canvas.height);
            }
            return;
        }
        const canvas = this.#ensureCanvas();
        const context = this.#context;
        const dimensions = coreDimensions(this.#terminal);
        if (canvas == null || context == null || dimensions == null) {
            return;
        }
        const width = Math.max(1, Math.round(dimensions.css.canvas.width));
        const height = Math.max(1, Math.round(dimensions.css.canvas.height));
        const dpr = typeof window !== "undefined" && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
        const pixelWidth = Math.max(1, Math.round(width * dpr));
        const pixelHeight = Math.max(1, Math.round(height * dpr));
        if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
            canvas.width = pixelWidth;
            canvas.height = pixelHeight;
            canvas.style.width = `${width}px`;
            canvas.style.height = `${height}px`;
        }
        context.setTransform(dpr, 0, 0, dpr, 0, 0);
        context.clearRect(0, 0, width, height);
        const buffer = this.#terminal.buffer.active;
        const painter: KittyPlacementPainter = {
            drawImage: (image, sx, sy, sw, sh, dx, dy, dw, dh) => {
                const source = this.#sourceFor(image);
                if (source != null) {
                    context.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
                }
            },
        };
        paintKittyPlacements(
            painter,
            placements,
            buffer.viewportY,
            { width: dimensions.css.cell.width, height: dimensions.css.cell.height },
            buffer.type === "alternate" ? "alternate" : "normal"
        );
    }

    #pruneSources(images: readonly KittyImage[]): void {
        const live = new Set(images.map((image) => image.internalId));
        for (const [id, entry] of this.#sources) {
            if (live.has(id)) {
                continue;
            }
            if (entry.kind === "ready" && typeof (entry.value as ImageBitmap).close === "function") {
                (entry.value as ImageBitmap).close();
            }
            this.#sources.delete(id);
            const url = this.#objectUrls.get(id);
            if (url != null) {
                URL.revokeObjectURL(url);
                this.#objectUrls.delete(id);
            }
        }
    }

    #sourceFor(image: KittyImage): CanvasImageSource | null {
        const cached = this.#sources.get(image.internalId);
        if (cached?.kind === "ready") {
            return cached.value;
        }
        if (cached?.kind === "loading" || cached?.kind === "failed") {
            return null;
        }
        if (image.format === "png") {
            this.#sources.set(image.internalId, { kind: "loading" });
            this.#decodePng(image);
            return null;
        }
        const canvas = this.#rawSource(image);
        if (canvas == null) {
            this.#sources.set(image.internalId, { kind: "failed" });
            return null;
        }
        this.#sources.set(image.internalId, { kind: "ready", value: canvas });
        return canvas;
    }

    #rawSource(image: KittyImage): HTMLCanvasElement | null {
        if (typeof document === "undefined") {
            return null;
        }
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d");
        if (context == null) {
            return null;
        }
        const imageData = context.createImageData(image.width, image.height);
        if (image.format === "rgba") {
            if (image.data.length !== image.width * image.height * 4) {
                return null;
            }
            imageData.data.set(image.data);
        } else {
            if (image.data.length !== image.width * image.height * 3) {
                return null;
            }
            for (let source = 0, target = 0; target < imageData.data.length; source += 3, target += 4) {
                imageData.data[target] = image.data[source];
                imageData.data[target + 1] = image.data[source + 1];
                imageData.data[target + 2] = image.data[source + 2];
                imageData.data[target + 3] = 255;
            }
        }
        context.putImageData(imageData, 0, 0);
        return canvas;
    }

    #decodePng(image: KittyImage): void {
        const data = image.data.slice();
        if (typeof createImageBitmap === "function") {
            const blob = new Blob([data], { type: "image/png" });
            createImageBitmap(blob)
                .then((bitmap) => {
                    if (this.#disposed) {
                        bitmap.close();
                        return;
                    }
                    this.#sources.set(image.internalId, { kind: "ready", value: bitmap });
                    this.requestRedraw();
                })
                .catch(() => {
                    this.#sources.set(image.internalId, { kind: "failed" });
                });
            return;
        }
        if (typeof Image === "function" && typeof URL !== "undefined") {
            const url = URL.createObjectURL(new Blob([data], { type: "image/png" }));
            this.#objectUrls.set(image.internalId, url);
            const img = new Image();
            img.onload = () => {
                if (this.#disposed) {
                    return;
                }
                this.#sources.set(image.internalId, { kind: "ready", value: img });
                this.requestRedraw();
            };
            img.onerror = () => {
                this.#sources.set(image.internalId, { kind: "failed" });
            };
            img.src = url;
            return;
        }
        this.#sources.set(image.internalId, { kind: "failed" });
    }
}

/** Create the CSI marker that preserves a Kitty sequence's parse position. */
export function kittyMarkerSequence(index: number): string {
    return `\x1b[>0;${index}z`;
}

/** Text decoder helper for tests and diagnostics. */
export function kittyTextOf(value: string | Uint8Array): string {
    return typeof value === "string" ? value : textDecoder.decode(value);
}
