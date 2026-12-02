// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { Terminal } from "@xterm/xterm";
import { describe, expect, it } from "vitest";
import {
    computeKittyCursorAdvance,
    computeKittyPlacementRect,
    KittyGraphicsScanner,
    KittyGraphicsSession,
    kittyMarkerSequence,
    paintKittyPlacements,
    type KittyCellSize,
    type KittyCursorState,
    type KittyGraphicsContext,
    type KittyGraphicsEvent,
    type KittyImage,
    type KittyPlacement,
} from "./kittygraphics";

const APC_START = "\x1b_G";
const ST = "\x1b\\";

function textOf(value: string | Uint8Array): string {
    return typeof value === "string" ? value : new TextDecoder().decode(value);
}

function base64(bytes: number[] | Uint8Array): string {
    const array = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let binary = "";
    for (const byte of array) {
        binary += String.fromCharCode(byte);
    }
    return btoa(binary);
}

function scanEvents(input: string): KittyGraphicsEvent[] {
    return new KittyGraphicsScanner().accept(input).events;
}

function eventFrom(control: string, payload?: string): KittyGraphicsEvent {
    const sequence = `${APC_START}${control}${payload != null ? `;${payload}` : ""}${ST}`;
    const events = scanEvents(sequence);
    expect(events).toHaveLength(1);
    return events[0];
}

function feed(session: KittyGraphicsSession, control: string, payload?: string): void {
    session.handleEvent(eventFrom(control, payload));
}

interface Harness {
    session: KittyGraphicsSession;
    state: {
        cursor: KittyCursorState;
        cell: KittyCellSize;
        moves: [number, number][];
        responses: string[];
        changes: number;
        anchors: { line: number; disposed: boolean; dispose: () => void }[];
    };
}

function createHarness(options: ConstructorParameters<typeof KittyGraphicsSession>[1] = {}): Harness {
    const state: Harness["state"] = {
        cursor: { col: 2, line: 5, viewportY: 0, rows: 24, cols: 80, bufferType: "normal" },
        cell: { width: 10, height: 20 },
        moves: [],
        responses: [],
        changes: 0,
        anchors: [],
    };
    const ctx: KittyGraphicsContext = {
        cursor: () => ({ ...state.cursor }),
        createAnchor: () => {
            const handlers: (() => void)[] = [];
            const anchor = {
                line: state.cursor.line,
                disposed: false,
                onDispose: (handler: () => void) => handlers.push(handler),
                dispose: () => {
                    if (anchor.disposed) {
                        return;
                    }
                    anchor.disposed = true;
                    for (const handler of handlers) {
                        handler();
                    }
                },
            };
            state.anchors.push(anchor);
            return anchor;
        },
        moveCursor: (columns, rows) => state.moves.push([columns, rows]),
        cellSize: () => state.cell,
        changed: () => {
            state.changes++;
        },
        respond: (data) => state.responses.push(data),
    };
    return { session: new KittyGraphicsSession(ctx, options), state };
}

function rgbaImage(width: number, height: number, fill = 0): string {
    return base64(new Uint8Array(width * height * 4).fill(fill));
}

function makePlacement(
    overrides: Partial<KittyPlacement> = {},
    imageOverrides: Partial<KittyImage> = {}
): KittyPlacement {
    const image: KittyImage = {
        internalId: 1,
        publicId: 1,
        width: 40,
        height: 30,
        format: "rgba",
        data: new Uint8Array(40 * 30 * 4),
        pixelBytes: 40 * 30 * 4,
        sequence: 1,
        ...imageOverrides,
    };
    return {
        internalId: 1,
        image,
        placementId: 0,
        source: { x: 0, y: 0, width: 0, height: 0 },
        xOffset: 0,
        yOffset: 0,
        columns: 0,
        rows: 0,
        zIndex: 0,
        col: 0,
        anchor: { line: 0, dispose: () => {} },
        bufferType: "normal",
        ...overrides,
    };
}

describe("KittyGraphicsScanner", () => {
    it("passes ordinary terminal output through untouched", () => {
        const scanner = new KittyGraphicsScanner();
        const input = "hello \x1b[31mred\x1b[0m\r\n";
        const result = scanner.accept(input);
        expect(result.data).toBe(input);
        expect(result.events).toEqual([]);
        expect(result.droppedBytes).toBe(0);
    });

    it("passes non-Kitty APC messages through", () => {
        const scanner = new KittyGraphicsScanner();
        const input = `before\x1b_tsp;f;;{"ok":true}\x1b\\after`;
        const result = scanner.accept(input);
        expect(textOf(result.data)).toBe(input);
        expect(result.events).toEqual([]);
    });

    it("leaves SIXEL and iTerm2 image sequences for the image addon", () => {
        const scanner = new KittyGraphicsScanner();
        const sixel = `\x1bPq#0;2;100;0;0!60~-!60~\x1b\\`;
        const iip = `\x1b]1337;File=inline=1;size=4:QUJD\x07`;
        const input = `${sixel}${iip}`;
        const result = scanner.accept(input);
        expect(textOf(result.data)).toBe(input);
        expect(result.events).toEqual([]);
        expect(result.droppedBytes).toBe(0);
    });

    it("strips a Kitty sequence and captures controls and payload", () => {
        const scanner = new KittyGraphicsScanner();
        const sequence = `${APC_START}a=T,i=42,p=7,q=1,m=1,f=24,s=2,v=1,x=1,y=2,w=3,h=4,X=5,Y=6,c=7,r=8,C=1,z=-2;QUJD${ST}`;
        const result = scanner.accept(`before${sequence}after`);
        expect(textOf(result.data)).toBe("beforeafter");
        expect(result.events).toHaveLength(1);
        const event = result.events[0];
        expect(event).toMatchObject({
            action: "T",
            imageId: 42,
            placementId: 7,
            quiet: 1,
            more: true,
            format: 24,
            width: 2,
            height: 1,
            sourceX: 1,
            sourceY: 2,
            sourceWidth: 3,
            sourceHeight: 4,
            destinationX: 5,
            destinationY: 6,
            columns: 7,
            rows: 8,
            cursorPolicy: 1,
            zIndex: -2,
            hasPayload: true,
            payloadBytes: 4,
            truncated: false,
        });
        expect(textOf(event.payload)).toBe("QUJD");
        expect(result.droppedBytes).toBeGreaterThan(sequence.length - 4);
    });

    it("replaces a sequence with a marker at the same stream position", () => {
        let index = 0;
        const scanner = new KittyGraphicsScanner({
            replaceSequence: () => kittyMarkerSequence(index++),
        });
        const first = `${APC_START}a=T,i=1,f=24,s=1,v=1;AAAA${ST}`;
        const second = `${APC_START}a=p,i=1${ST}`;
        const result = scanner.accept(`a${first}b${second}c`);
        expect(textOf(result.data)).toBe(`a${kittyMarkerSequence(0)}b${kittyMarkerSequence(1)}c`);
        expect(result.events).toHaveLength(2);
    });

    it("reassembles a sequence split at every byte boundary", () => {
        const sequence = `${APC_START}a=q,i=31,s=1,v=1,t=d,f=24;AAAA${ST}`;
        const full = `pre${sequence}post`;
        for (let split = 0; split <= full.length; split++) {
            const scanner = new KittyGraphicsScanner();
            const first = scanner.accept(full.slice(0, split));
            const second = scanner.accept(full.slice(split));
            expect(textOf(first.data) + textOf(second.data)).toBe("prepost");
            const events = [...first.events, ...second.events];
            expect(events).toHaveLength(1);
            expect(events[0]).toMatchObject({ action: "q", imageId: 31, payloadBytes: 4 });
        }
    });

    it("keeps a partial prefix that turns out not to be Kitty", () => {
        const scanner = new KittyGraphicsScanner();
        const first = scanner.accept("abc\x1b");
        const second = scanner.accept("[0mdef");
        expect(textOf(first.data) + textOf(second.data)).toBe("abc\x1b[0mdef");
        expect(second.events).toEqual([]);
    });

    it("does not mistake UTF-8 continuation bytes for a C1 APC start", () => {
        const scanner = new KittyGraphicsScanner();
        const input = "\u4E1FG  text";
        const result = scanner.accept(input);
        expect(textOf(result.data)).toBe(input);
        expect(result.events).toEqual([]);
        expect(result.droppedBytes).toBe(0);
    });

    it("reports a sequence that never arrives whole", () => {
        const scanner = new KittyGraphicsScanner();
        const first = scanner.accept(`${APC_START}a=t,i=9;AAAA`);
        expect(first.data).toHaveLength(0);
        expect(first.events).toEqual([]);
        const second = scanner.accept(ST);
        expect(second.data).toHaveLength(0);
        expect(second.events).toHaveLength(1);
        expect(second.events[0]).toMatchObject({ action: "t", imageId: 9, payloadBytes: 4 });
    });

    it("resets a partial sequence", () => {
        const scanner = new KittyGraphicsScanner();
        scanner.accept(`${APC_START}a=t;AAAA`);
        scanner.reset();
        const result = scanner.accept(`plain${ST}`);
        expect(textOf(result.data)).toBe(`plain${ST}`);
        expect(result.events).toEqual([]);
    });

    it("bounds retained control data and payload", () => {
        const scanner = new KittyGraphicsScanner({ maxControlBytes: 8, maxSequenceBytes: 32 });
        const sequence = `${APC_START}${"k".repeat(64)};${"A".repeat(200)}${ST}`;
        const result = scanner.accept(sequence);
        expect(result.data).toHaveLength(0);
        expect(result.events).toHaveLength(1);
        expect(result.events[0].controlBytes).toBe(8);
        expect(result.events[0].payloadBytes).toBe(32);
        expect(result.events[0].payload.length).toBe(32);
        expect(result.events[0].truncated).toBe(true);
        expect(result.droppedBytes).toBeGreaterThan(200);
    });

    it("strips a sequence that exceeds the sequence bound", () => {
        const scanner = new KittyGraphicsScanner({ maxControlBytes: 32, maxSequenceBytes: 64 });
        const result = scanner.accept(`${APC_START}a=t,i=1;${"A".repeat(1024)}${ST}`);
        expect(result.data).toHaveLength(0);
        expect(result.events[0].truncated).toBe(true);
        expect(result.events[0].payload.length).toBeLessThanOrEqual(64);
    });

    it("caps events per chunk without keeping the extra sequences", () => {
        const scanner = new KittyGraphicsScanner({ maxEventsPerChunk: 1 });
        const one = `${APC_START}a=t,i=1;AAAA${ST}`;
        const result = scanner.accept(`${one}${one}${one}`);
        expect(result.data).toHaveLength(0);
        expect(result.events).toHaveLength(1);
        expect(result.eventsDropped).toBe(2);
    });
});

describe("KittyGraphicsSession transmit and place", () => {
    it("transmits and displays an RGBA image at the cursor", () => {
        const { session, state } = createHarness();
        feed(session, "a=T,i=1,f=32,s=2,v=1", rgbaImage(2, 1, 255));
        expect(session.imageCount).toBe(1);
        expect(session.placementCount).toBe(1);
        const placement = session.getPlacements()[0];
        expect(placement.image.publicId).toBe(1);
        expect(placement.image.format).toBe("rgba");
        expect(placement.col).toBe(2);
        expect(placement.anchor.line).toBe(5);
        expect(state.moves).toEqual([[1, 1]]);
        expect(state.responses).toEqual(["\x1b_Gi=1;OK\x1b\\"]);
    });

    it("honours C=1 by leaving the cursor alone", () => {
        const { session, state } = createHarness();
        feed(session, "a=T,i=1,f=32,s=2,v=1,C=1", rgbaImage(2, 1));
        expect(state.moves).toEqual([]);
    });

    it("transmits an image, then places it with source and destination rectangles", () => {
        const { session, state } = createHarness();
        feed(session, "a=t,i=7,f=24,s=4,v=2", base64(new Uint8Array(4 * 2 * 3).fill(9)));
        expect(session.placementCount).toBe(0);
        feed(session, "a=p,i=7,p=3,x=1,y=1,w=2,h=1,c=3,r=2,C=1");
        expect(session.placementCount).toBe(1);
        const placement = session.getPlacements()[0];
        expect(placement.placementId).toBe(3);
        expect(placement.source).toEqual({ x: 1, y: 1, width: 2, height: 1 });
        expect(placement.columns).toBe(3);
        expect(placement.rows).toBe(2);
        expect(state.moves).toEqual([]);
        expect(state.responses).toEqual(["\x1b_Gi=7;OK\x1b\\", "\x1b_Gi=7,p=3;OK\x1b\\"]);
    });

    it("accepts PNG payloads and reads dimensions from IHDR", () => {
        const { session } = createHarness();
        const png = base64([
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00,
            0x00, 0x02, 0x00, 0x00, 0x00, 0x03, 0x08, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        ]);
        feed(session, "a=T,i=8,f=100", png);
        expect(session.imageCount).toBe(1);
        expect(session.getPlacements()[0].image).toMatchObject({ format: "png", width: 2, height: 3 });
    });

    it("assembles a chunked transmission and places it only at the final chunk", () => {
        const { session, state } = createHarness();
        session.handleEvent(eventFrom("a=T,i=9,f=24,s=2,v=1,m=1", "AAAA"));
        expect(session.placementCount).toBe(0);
        expect(session.pendingUploadBytes).toBe(4);
        session.handleEvent(eventFrom("m=0", "AAAA"));
        expect(session.pendingUploadBytes).toBe(0);
        expect(session.placementCount).toBe(1);
        expect(session.getPlacements()[0].image).toMatchObject({ width: 2, height: 1 });
        expect(state.responses).toEqual(["\x1b_Gi=9;OK\x1b\\"]);
        expect(state.moves).toEqual([[1, 1]]);
    });

    it("replaces a placement with the same image and placement id", () => {
        const { session, state } = createHarness();
        feed(session, "a=t,i=4,f=24,s=1,v=1", "AAAA");
        feed(session, "a=p,i=4,p=2,C=1");
        const firstAnchor = state.anchors[0];
        feed(session, "a=p,i=4,p=2,C=1");
        expect(session.placementCount).toBe(1);
        expect(firstAnchor.disposed).toBe(true);
    });

    it("re-transmitting an id drops the old image and its placements", () => {
        const { session, state } = createHarness();
        feed(session, "a=T,i=5,f=24,s=1,v=1", "AAAA");
        expect(session.placementCount).toBe(1);
        feed(session, "a=T,i=5,f=24,s=1,v=1,C=1", "AAAA");
        expect(session.placementCount).toBe(1);
        expect(session.imageCount).toBe(1);
        expect(state.anchors[0].disposed).toBe(true);
    });

    it("rejects malformed and mismatched payloads", () => {
        const { session, state } = createHarness();
        feed(session, "a=T,i=1,f=24,s=2,v=2", "AAAA");
        expect(state.responses.at(-1)).toContain("EINVAL:invalid raw image data size");
        feed(session, "a=T,i=1,f=100", "not base64!");
        expect(state.responses.at(-1)).toContain("EINVAL:invalid base64 payload");
        feed(session, "a=T,i=1,f=100", base64([1, 2, 3]));
        expect(state.responses.at(-1)).toContain("EINVAL:invalid PNG payload");
    });
});

describe("KittyGraphicsSession query and quiet levels", () => {
    it("answers a support query without storing the probe image", () => {
        const { session, state } = createHarness();
        feed(session, "a=q,i=31,s=1,v=1,f=24", "AAAA");
        expect(state.responses).toEqual(["\x1b_Gi=31;OK\x1b\\"]);
        expect(session.imageCount).toBe(0);
        expect(session.placementCount).toBe(0);
    });

    it("reports supported feature keys and omits unsupported ones", () => {
        const { state, session } = createHarness();
        feed(session, "a=q,i=32,e=T,U=1,C=1");
        expect(state.responses).toHaveLength(1);
        expect(state.responses[0]).toContain("e=T");
        expect(state.responses[0]).toContain("C=1");
        expect(state.responses[0]).not.toContain("U=1");
        feed(session, "a=q,i=33,e=f");
        expect(state.responses[1]).toContain("OK");
        expect(state.responses[1]).not.toContain("e=f");
    });

    it("applies quiet levels to success and error responses", () => {
        const { session, state } = createHarness();
        feed(session, "a=q,i=1,q=1");
        expect(state.responses).toEqual([]);
        feed(session, "a=T,i=2,q=1,f=8,s=1,v=1", "AAAA");
        expect(state.responses).toHaveLength(1);
        expect(state.responses[0]).toContain("ENOTSUP");
        feed(session, "a=T,i=3,q=2,f=8,s=1,v=1", "AAAA");
        expect(state.responses).toHaveLength(1);
        feed(session, "a=T,i=4,q=2,f=100", "bad!");
        expect(state.responses).toHaveLength(1);
    });

    it("does not answer commands that have no image id", () => {
        const { session, state } = createHarness();
        feed(session, "a=T,f=24,s=1,v=1", "AAAA");
        expect(state.responses).toEqual([]);
        expect(session.placementCount).toBe(1);
    });
});

describe("KittyGraphicsSession unsupported controls", () => {
    const cases: [string, string, string][] = [
        ["a=T,i=1,t=f,f=100", "ENOTSUP:transmission medium f", "true"],
        ["a=T,i=1,o=z,f=100", "ENOTSUP:compression", "true"],
        ["a=T,i=1,f=8,s=1,v=1", "ENOTSUP:image format 8", "true"],
        ["a=T,i=1,f=100,U=1", "ENOTSUP:unicode placeholders", "true"],
        ["a=T,i=1,f=100,P=7", "ENOTSUP:relative placements", "true"],
        ["a=T,I=1,f=100", "ENOTSUP:image numbers", "true"],
        ["a=f,i=1", "ENOTSUP:animation", ""],
        ["a=d,d=n,I=1", "ENOTSUP:unsupported delete selector n", ""],
    ];

    for (const [control, message] of cases) {
        it(`returns ${message} for ${control}`, () => {
            const { session, state } = createHarness();
            feed(session, control, control.startsWith("a=T") ? "AAAA" : undefined);
            expect(state.responses).toHaveLength(1);
            expect(state.responses[0]).toContain(message);
        });
    }

    it("rejects both i and I", () => {
        const { session, state } = createHarness();
        feed(session, "a=T,i=1,I=2,f=24,s=1,v=1", "AAAA");
        expect(state.responses.at(-1)).toContain("EINVAL:both i and I");
    });

    it("keeps the command stream alive after a rejected command", () => {
        const { session, state } = createHarness();
        feed(session, "a=T,i=1,f=8,s=1,v=1", "AAAA");
        feed(session, "a=T,i=2,f=24,s=1,v=1,C=1", "AAAA");
        expect(state.responses.at(-1)).toBe("\x1b_Gi=2;OK\x1b\\");
        expect(session.imageCount).toBe(1);
    });
});

describe("KittyGraphicsSession delete and cleanup", () => {
    function placeTwo(p: Harness): KittyImage {
        feed(p.session, "a=t,i=10,f=24,s=1,v=1", "AAAA");
        feed(p.session, "a=p,i=10,C=1");
        feed(p.session, "a=p,i=10,C=1");
        const image = p.session.getPlacements()[0].image;
        expect(p.session.placementCount).toBe(2);
        return image;
    }

    it("lowercase delete removes placements but keeps image data", () => {
        const harness = createHarness();
        placeTwo(harness);
        feed(harness.session, "a=d,d=i,i=10");
        expect(harness.session.placementCount).toBe(0);
        expect(harness.session.imageCount).toBe(1);
        expect(harness.state.responses.at(-1)).toBe("\x1b_Gi=10;OK\x1b\\");
    });

    it("uppercase delete frees unreferenced image data", () => {
        const harness = createHarness();
        placeTwo(harness);
        feed(harness.session, "a=d,d=I,i=10");
        expect(harness.session.placementCount).toBe(0);
        expect(harness.session.imageCount).toBe(0);
    });

    it("deletes by z-index and by column", () => {
        const { session } = createHarness();
        feed(session, "a=t,i=20,f=24,s=1,v=1", "AAAA");
        feed(session, "a=p,i=20,z=-1,C=1");
        feed(session, "a=p,i=20,z=2,C=1");
        expect(session.placementCount).toBe(2);
        feed(session, "a=d,d=Z,z=-1");
        expect(session.placementCount).toBe(1);
        feed(session, "a=d,d=x,x=3");
        expect(session.placementCount).toBe(0);
    });

    it("ED 2 clears only placements visible in the viewport", () => {
        const { session, state } = createHarness();
        feed(session, "a=T,i=1,f=24,s=1,v=1,C=1", "AAAA");
        state.cursor.line = 30;
        feed(session, "a=T,i=2,f=24,s=1,v=1,C=1", "AAAA");
        expect(session.placementCount).toBe(2);
        state.cursor.viewportY = 0;
        session.clearVisible();
        expect(session.placementCount).toBe(1);
        expect(session.getPlacements()[0].image.publicId).toBe(2);
    });

    it("alternate-buffer switches clear alternate placements only", () => {
        const { session, state } = createHarness();
        feed(session, "a=T,i=1,f=24,s=1,v=1,C=1", "AAAA");
        state.cursor.bufferType = "alternate";
        state.cursor.line = 0;
        feed(session, "a=T,i=2,f=24,s=1,v=1,C=1", "AAAA");
        expect(session.placementCount).toBe(2);
        session.clearBuffer("alternate");
        expect(session.placementCount).toBe(1);
        expect(session.getPlacements()[0].image.publicId).toBe(1);
        expect(session.imageCount).toBe(1);
    });

    it("drops a placement when its scrollback anchor is disposed", () => {
        const { session, state } = createHarness();
        feed(session, "a=T,i=1,f=24,s=1,v=1,C=1", "AAAA");
        expect(session.placementCount).toBe(1);
        state.anchors[0].dispose();
        expect(session.placementCount).toBe(0);
    });

    it("reset clears images, placements, pending uploads and markers", () => {
        const { session, state } = createHarness();
        feed(session, "a=T,i=1,f=24,s=1,v=1", "AAAA");
        session.handleEvent(eventFrom("a=T,i=2,f=100,m=1", "AAAA"));
        expect(session.pendingUploadBytes).toBeGreaterThan(0);
        session.reset();
        expect(session.imageCount).toBe(0);
        expect(session.placementCount).toBe(0);
        expect(session.pendingUploadBytes).toBe(0);
        expect(state.anchors[0].disposed).toBe(true);
    });
});

describe("KittyGraphicsSession bounds", () => {
    it("enforces the per-image byte and pixel limits", () => {
        const bytes = createHarness({ maxImageBytes: 3 });
        feed(bytes.session, "a=T,i=1,f=24,s=2,v=1", "AAAAAAAA");
        expect(bytes.state.responses.at(-1)).toContain("ENOSPC");

        const pixels = createHarness({ maxPixels: 1 });
        feed(pixels.session, "a=T,i=1,f=24,s=2,v=1", "AAAAAA");
        expect(pixels.state.responses.at(-1)).toContain("ENOSPC:image too large");
    });

    it("evicts the oldest image when the image count is reached", () => {
        const { session } = createHarness({ maxImages: 1 });
        feed(session, "a=t,i=1,f=24,s=1,v=1", "AAAA");
        feed(session, "a=t,i=2,f=24,s=1,v=1", "AAAA");
        expect(session.imageCount).toBe(1);
        feed(session, "a=p,i=2,C=1");
        expect(session.getPlacements()).toHaveLength(1);
    });

    it("caps placements and keeps the newest ones", () => {
        const { session } = createHarness({ maxPlacements: 2 });
        feed(session, "a=t,i=1,f=24,s=1,v=1", "AAAA");
        for (let i = 0; i < 3; i++) {
            feed(session, "a=p,i=1,C=1");
        }
        expect(session.placementCount).toBe(2);
    });

    it("bounds chunked uploads at the image byte limit", () => {
        const { session, state } = createHarness({ maxImageBytes: 3 });
        session.handleEvent(eventFrom("a=T,i=1,f=24,s=1,v=1,m=1", "AAAA"));
        session.handleEvent(eventFrom("m=0", "AAAA"));
        expect(state.responses.at(-1)).toContain("ENOSPC:image data too large");
        expect(session.pendingUploadBytes).toBe(0);
    });
});

describe("Kitty rendering seam", () => {
    const cell = { width: 10, height: 20 };

    it("computes natural-size placement pixels", () => {
        const placement = makePlacement({
            col: 2,
            xOffset: 5,
            yOffset: 4,
            anchor: { line: 3, dispose: () => {} },
        });
        const rect = computeKittyPlacementRect(placement, 1, cell);
        expect(rect).toMatchObject({
            sx: 0,
            sy: 0,
            sw: 40,
            sh: 30,
            dx: 25,
            dy: 44,
            dw: 40,
            dh: 30,
        });
    });

    it("letterboxes a source rectangle into c x r cells", () => {
        const placement = makePlacement({
            col: 2,
            columns: 4,
            rows: 2,
        });
        const rect = computeKittyPlacementRect(placement, 0, cell);
        expect(rect).toMatchObject({ dx: 20, dy: 5, dw: 40, dh: 30 });
    });

    it("computes the missing dimension from the aspect ratio", () => {
        const placement = makePlacement({ rows: 2 });
        const rect = computeKittyPlacementRect(placement, 0, cell);
        expect(rect?.dh).toBe(40);
        expect(rect?.dw).toBeCloseTo(53.333, 2);
    });

    it("clamps the source rectangle to the image", () => {
        const placement = makePlacement({ source: { x: 30, y: 0, width: 100, height: 10 } });
        const rect = computeKittyPlacementRect(placement, 0, cell);
        expect(rect).toMatchObject({ sx: 30, sy: 0, sw: 10, sh: 10 });
        const past = makePlacement({ source: { x: 40, y: 0, width: 10, height: 10 } });
        expect(computeKittyPlacementRect(past, 0, cell)).toBeNull();
        const empty = makePlacement({ source: { x: 0, y: 30, width: 10, height: 10 } });
        expect(computeKittyPlacementRect(empty, 0, cell)).toBeNull();
    });

    it("skips placements without usable metrics or anchors", () => {
        const placement = makePlacement();
        expect(computeKittyPlacementRect(placement, 0, { width: 0, height: 20 })).toBeNull();
        const disposed = makePlacement({ anchor: { line: -1, dispose: () => {} } });
        expect(computeKittyPlacementRect(disposed, 0, cell)).toBeNull();
    });

    it("advances the cursor by the placement rectangle", () => {
        expect(computeKittyCursorAdvance(makePlacement(), cell)).toEqual({ columns: 4, rows: 2 });
        expect(computeKittyCursorAdvance(makePlacement({ columns: 3, rows: 2 }), cell)).toEqual({
            columns: 3,
            rows: 2,
        });
    });

    it("paints in z order and filters the active buffer", () => {
        const low = makePlacement({ internalId: 1, zIndex: -1, anchor: { line: 0, dispose: () => {} } });
        const high = makePlacement({
            internalId: 2,
            zIndex: 5,
            anchor: { line: 0, dispose: () => {} },
            image: { ...low.image, internalId: 2, publicId: 2 },
        });
        const other = makePlacement({
            internalId: 3,
            bufferType: "alternate",
            anchor: { line: 0, dispose: () => {} },
        });
        const draws: { image: KittyImage; dx: number; dy: number; dw: number; dh: number }[] = [];
        const count = paintKittyPlacements(
            {
                drawImage: (image, _sx, _sy, _sw, _sh, dx, dy, dw, dh) => {
                    draws.push({ image, dx, dy, dw, dh });
                },
            },
            [high, other, low],
            0,
            cell,
            "normal"
        );
        expect(count).toBe(2);
        expect(draws.map((draw) => draw.image.publicId)).toEqual([1, 2]);
        expect(draws[0]).toMatchObject({ dx: 0, dy: 0, dw: 40, dh: 30 });
    });
});

describe("Kitty marker integration with xterm", () => {
    it("sees the cursor position at the sequence and moves it before following text", async () => {
        const terminal = new Terminal({ allowProposedApi: true });
        const responses: string[] = [];
        const session: KittyGraphicsSession = new KittyGraphicsSession({
            cursor: () => {
                const buffer = terminal.buffer.active;
                return {
                    col: buffer.cursorX,
                    line: buffer.baseY + buffer.cursorY,
                    viewportY: buffer.viewportY,
                    rows: terminal.rows,
                    cols: terminal.cols,
                    bufferType: buffer.type === "alternate" ? "alternate" : "normal",
                };
            },
            createAnchor: () => {
                const marker = terminal.registerMarker(0);
                if (marker == null) {
                    const line = terminal.buffer.active.baseY + terminal.buffer.active.cursorY;
                    return { line, dispose: () => {} };
                }
                return {
                    get line() {
                        return marker.line;
                    },
                    onDispose: (handler) => marker.onDispose(handler),
                    dispose: () => marker.dispose(),
                };
            },
            moveCursor: (columns, rows) => {
                const inputHandler = (
                    terminal as unknown as {
                        _core?: {
                            _inputHandler?: {
                                cursorForward?: (handler: { params: number[] }) => void;
                                cursorDown?: (handler: { params: number[] }) => void;
                            };
                        };
                    }
                )._core?._inputHandler;
                if (columns > 0) {
                    inputHandler?.cursorForward?.({ params: [columns] });
                }
                if (rows > 0) {
                    inputHandler?.cursorDown?.({ params: [rows] });
                }
            },
            cellSize: () => ({ width: 10, height: 20 }),
            changed: () => {},
            respond: (data) => responses.push(data),
        });
        terminal.parser.registerCsiHandler({ prefix: ">", final: "z" }, (params) => {
            session.handleMarker(params);
            return true;
        });
        const scanner = new KittyGraphicsScanner({ replaceSequence: (event) => session.markerFor(event) });
        const sequence = `${APC_START}a=T,i=1,f=24,s=1,v=1;AAAA${ST}`;
        const data = scanner.accept(`ab${sequence}cd`).data;
        let resolveWritten!: () => void;
        const written = new Promise<void>(resolve => {
            resolveWritten = resolve;
        });
        terminal.write(data, resolveWritten);
        await written;
        expect(responses).toEqual(["\x1b_Gi=1;OK\x1b\\"]);
        expect(session.placementCount).toBe(1);
        expect(session.getPlacements()[0].col).toBe(2);
        expect(terminal.buffer.active.cursorX).toBe(5);
        expect(terminal.buffer.active.getLine(0)?.translateToString(true)).toBe("ab");
        expect(terminal.buffer.active.getLine(1)?.translateToString(true)).toBe("   cd");
        session.dispose();
        terminal.dispose();
    });
});
