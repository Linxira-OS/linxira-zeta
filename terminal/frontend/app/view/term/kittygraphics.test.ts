// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
    DEFAULT_KITTY_MAX_SEQUENCE_BYTES,
    KittyGraphicsScanner,
    kittyUnsupportedResponse,
} from "./kittygraphics";

const APC_START = "\x1b_G";
const ST = "\x1b\\";

function textOf(value: string | Uint8Array): string {
    return typeof value === "string" ? value : new TextDecoder().decode(value);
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

    it("strips a Kitty image sequence and reports its control fields", () => {
        const scanner = new KittyGraphicsScanner();
        const sequence = `${APC_START}a=T,i=42,p=7,q=1,m=1;QUJD${ST}`;
        const result = scanner.accept(`before${sequence}after`);
        expect(textOf(result.data)).toBe("beforeafter");
        expect(result.events).toHaveLength(1);
        expect(result.events[0]).toMatchObject({
            action: "T",
            imageId: 42,
            placementId: 7,
            quiet: 1,
            more: true,
            hasPayload: true,
            payloadBytes: 4,
            truncated: false,
        });
        expect(result.droppedBytes).toBeGreaterThan(sequence.length - 4);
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
        // U+4E1F encodes as E4 B8 9F; the last byte followed by "G" must stay text.
        const input = "\u4E1FG  text";
        const result = scanner.accept(input);
        expect(textOf(result.data)).toBe(input);
        expect(result.events).toEqual([]);
        expect(result.droppedBytes).toBe(0);
    });

    it("strips a sequence that never arrives whole", () => {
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

    it("bounds retained control data and counted payload", () => {
        const scanner = new KittyGraphicsScanner({ maxControlBytes: 8, maxSequenceBytes: 32 });
        const sequence = `${APC_START}${"k".repeat(64)};${"A".repeat(200)}${ST}`;
        const result = scanner.accept(sequence);
        expect(result.data).toHaveLength(0);
        expect(result.events).toHaveLength(1);
        expect(result.events[0].controlBytes).toBe(8);
        expect(result.events[0].payloadBytes).toBe(32);
        expect(result.events[0].truncated).toBe(true);
        expect(result.droppedBytes).toBeGreaterThan(200);
    });

    it("does not retain payload-sized buffers between writes", () => {
        const scanner = new KittyGraphicsScanner();
        const start = scanner.accept(`${APC_START}a=t;`);
        expect(start.data).toHaveLength(0);
        const payload = scanner.accept("A".repeat(DEFAULT_KITTY_MAX_SEQUENCE_BYTES));
        expect(payload.data).toHaveLength(0);
        expect(payload.events).toEqual([]);
        const end = scanner.accept(ST);
        expect(end.data).toHaveLength(0);
        expect(end.events).toHaveLength(1);
        expect(end.events[0].truncated).toBe(true);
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

describe("kittyUnsupportedResponse", () => {
    const base = {
        action: "q",
        imageId: 31,
        placementId: null,
        quiet: 0,
        more: false,
        hasPayload: true,
        payloadBytes: 4,
        controlBytes: 20,
        sequenceBytes: 30,
        truncated: false,
    };

    it("answers a support query with ENOTSUP", () => {
        expect(kittyUnsupportedResponse(base)).toBe("\x1b_Gi=31;ENOTSUP\x1b\\");
    });

    it("includes a placement id when the query used one", () => {
        expect(kittyUnsupportedResponse({ ...base, placementId: 4 })).toBe("\x1b_Gi=31,p=4;ENOTSUP\x1b\\");
    });

    it("does not answer non-queries or quiet level 2", () => {
        expect(kittyUnsupportedResponse({ ...base, action: "T" })).toBeNull();
        expect(kittyUnsupportedResponse({ ...base, quiet: 2 })).toBeNull();
        expect(kittyUnsupportedResponse({ ...base, imageId: null })).toBeNull();
        expect(kittyUnsupportedResponse({ ...base, imageId: 0 })).toBeNull();
    });
});
