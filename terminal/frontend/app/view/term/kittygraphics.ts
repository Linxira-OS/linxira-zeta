// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

/**
 * Kitty graphics protocol (APC G) scanner.
 *
 * The terminal's image addon does not implement Kitty graphics, and xterm 6.0
 * has no APC parser hook. Rather than dropping the bytes into xterm's parser
 * and pretending they rendered, this scanner detects APC G sequences in the
 * PTY stream, strips them (xterm would ignore them anyway) and reports a small,
 * bounded summary. A query (`a=q`) can be answered with ENOTSUP so compliant
 * programs fall back instead of waiting for a display that never happens.
 *
 * No image data is retained: control data is capped, payload bytes are only
 * counted, and a sequence that exceeds the configured bound is discarded up to
 * its terminator. This is detection and safe fallback, not Kitty support.
 */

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

export interface KittyGraphicsOptions {
    /** Maximum control-data bytes retained for parsing (default 4096). */
    maxControlBytes?: number;
    /** Maximum bytes in one APC sequence before it is marked truncated (default 16 MiB). */
    maxSequenceBytes?: number;
    /** Maximum events returned by one accept call (default 64). */
    maxEventsPerChunk?: number;
}

export interface KittyGraphicsEvent {
    /** Kitty action field (`a`), e.g. `q`, `t`, `T`, `p`; null when absent. */
    action: string | null;
    imageId: number | null;
    placementId: number | null;
    /** Response quiet level (`q`), 0, 1 or 2. */
    quiet: number;
    /** More chunks follow (`m=1`). */
    more: boolean;
    hasPayload: boolean;
    payloadBytes: number;
    controlBytes: number;
    sequenceBytes: number;
    /** Control or sequence exceeded its configured bound. */
    truncated: boolean;
}

export interface KittyGraphicsScanResult<T extends string | Uint8Array = string | Uint8Array> {
    /** Input with complete or partial Kitty APC G sequences removed. */
    data: T;
    events: KittyGraphicsEvent[];
    /** Bytes removed by this call (spans a sequence completed in this call). */
    droppedBytes: number;
    /** Events beyond maxEventsPerChunk that were counted but not returned. */
    eventsDropped: number;
}

type ScanState = "text" | "esc" | "escApc" | "kitty" | "kittyEsc";

const textEncoder = new TextEncoder();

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

function decodeControl(data: Uint8Array, length: number): string {
    let out = "";
    for (let i = 0; i < length; i++) {
        out += String.fromCharCode(data[i]);
    }
    return out;
}

function parseInteger(value: string): number | null {
    if (!/^[0-9]{1,10}$/.test(value)) {
        return null;
    }
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
}

function parseControl(
    control: Uint8Array,
    controlBytes: number,
): Omit<KittyGraphicsEvent, "truncated" | "sequenceBytes" | "hasPayload" | "payloadBytes"> {
    const text = decodeControl(control, controlBytes);
    let action: string | null = null;
    let imageId: number | null = null;
    let placementId: number | null = null;
    let quiet = 0;
    let more = false;

    for (const part of text.split(",")) {
        const separator = part.indexOf("=");
        if (separator <= 0) {
            continue;
        }
        const key = part.slice(0, separator);
        const value = part.slice(separator + 1);
        switch (key) {
            case "a":
                action = value.length > 0 ? value.slice(0, 16) : null;
                break;
            case "i":
                imageId = parseInteger(value);
                break;
            case "p":
                placementId = parseInteger(value);
                break;
            case "q": {
                const parsed = parseInteger(value);
                quiet = parsed == null ? 0 : Math.min(parsed, 2);
                break;
            }
            case "m":
                more = parseInteger(value) === 1;
                break;
        }
    }

    return { action, imageId, placementId, quiet, more, controlBytes };
}

export class KittyGraphicsScanner {
    #maxControlBytes: number;
    #maxSequenceBytes: number;
    #maxEventsPerChunk: number;
    #state: ScanState = "text";
    #pending: Uint8Array = EMPTY_BYTES;
    #control: Uint8Array;
    #controlLength = 0;
    #sawSeparator = false;
    #payloadBytes = 0;
    #sequenceBytes = 0;
    #sequencePrefixBytes = 0;
    #truncated = false;

    constructor(options: KittyGraphicsOptions = {}) {
        this.#maxControlBytes = Math.max(1, options.maxControlBytes ?? DEFAULT_KITTY_MAX_CONTROL_BYTES);
        this.#maxSequenceBytes = Math.max(
            this.#maxControlBytes,
            options.maxSequenceBytes ?? DEFAULT_KITTY_MAX_SEQUENCE_BYTES,
        );
        this.#maxEventsPerChunk = Math.max(1, options.maxEventsPerChunk ?? DEFAULT_KITTY_MAX_EVENTS_PER_CHUNK);
        this.#control = new Uint8Array(this.#maxControlBytes);
    }

    reset(): void {
        this.#state = "text";
        this.#pending = EMPTY_BYTES;
        this.#resetSequence();
    }

    #resetSequence(): void {
        this.#controlLength = 0;
        this.#sawSeparator = false;
        this.#payloadBytes = 0;
        this.#sequenceBytes = 0;
        this.#sequencePrefixBytes = 0;
        this.#truncated = false;
    }

    #hasPartial(): boolean {
        return this.#pending.length > 0 || this.#state !== "text";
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
        }
    }

    /** Emits the event, then returns the number of stripped bytes. */
    #finishSequence(
        events: KittyGraphicsEvent[],
        emit: (event: KittyGraphicsEvent) => void,
        terminatorBytes: number,
    ): number {
        const event: KittyGraphicsEvent = {
            ...parseControl(this.#control, this.#controlLength),
            hasPayload: this.#payloadBytes > 0,
            payloadBytes: this.#payloadBytes,
            sequenceBytes: this.#sequenceBytes,
            truncated: this.#truncated || this.#sequencePrefixBytes + this.#sequenceBytes > this.#maxSequenceBytes,
        };
        emit(event);
        const dropped = this.#sequencePrefixBytes + this.#sequenceBytes + terminatorBytes;
        this.#resetSequence();
        return dropped;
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
        const write = (byte: number): void => {
            if (output == null) {
                output = new Uint8Array(totalLength);
            }
            output[outputLength++] = byte;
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
                        droppedBytes += this.#finishSequence(events, emit, 1);
                        state = "text";
                    } else {
                        this.#consumeSequenceByte(byte);
                    }
                    break;
                case "kittyEsc":
                    if (byte === ST_FINAL) {
                        droppedBytes += this.#finishSequence(events, emit, 2);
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

/**
 * Response for a Kitty support query. Returns null for non-queries, missing
 * image ids, and quiet level 2 (which suppresses even errors).
 */
export function kittyUnsupportedResponse(event: KittyGraphicsEvent): string | null {
    if (event.action !== "q" || event.imageId == null || event.imageId <= 0 || event.quiet >= 2) {
        return null;
    }
    const placement = event.placementId != null && event.placementId > 0 ? `,p=${event.placementId}` : "";
    return `\x1b_Gi=${event.imageId}${placement};ENOTSUP\x1b\\`;
}
