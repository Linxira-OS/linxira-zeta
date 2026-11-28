// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
    TSP_MAX_MESSAGE_BYTES,
    TspChunkReader,
    TspStreamParser,
    encodeTsp,
    splitTspPayload,
    type RawTspMessage,
} from "./protocol";

const ESC = "\x1b";

function apc(verb: string, body: string, params = ""): string {
    return `${ESC}_tsp;${verb};${params}${body}${ESC}\\`;
}

function osc(verb: string, body: string, params = "", bel = false): string {
    return `${ESC}]877;tsp;${verb};${params}${body}${bel ? "\x07" : `${ESC}\\`}`;
}

function text(bytes: Uint8Array): string {
    return new TextDecoder().decode(bytes);
}

function joinBytes(parts: readonly Uint8Array[]): string {
    let out = "";
    for (const part of parts) {
        out += text(part);
    }
    return out;
}

describe("TspStreamParser", () => {
    it("extracts a complete message and passes surrounding bytes through", () => {
        const parser = new TspStreamParser();
        const body = JSON.stringify({ sf: "main", s: 1, ops: [] });
        const result = parser.accept(`before${apc("f", body)}after`);

        expect(text(result.passthrough)).toBe("beforeafter");
        expect(result.messages).toEqual([{ verb: "f", params: {}, body }]);
        expect(result.dropped).toBe(0);
    });

    it("extracts a message framed as OSC 877 as well as APC", () => {
        const parser = new TspStreamParser();
        const body = JSON.stringify({ ev: "ack", sf: "main", s: 1 });
        const result = parser.accept(`before${osc("e", body)}after`);

        expect(text(result.passthrough)).toBe("beforeafter");
        expect(result.messages).toEqual([{ verb: "e", params: {}, body }]);
        expect(result.dropped).toBe(0);
    });

    it("accepts BEL as an OSC terminator and reassembles OSC split at every byte", () => {
        const full = `pre${osc("e", JSON.stringify({ ev: "theme", dark: true }), "", true)}post`;
        for (let split = 0; split <= full.length; split++) {
            const parser = new TspStreamParser();
            const first = parser.accept(full.slice(0, split));
            const second = parser.accept(full.slice(split));
            const messages = [...first.messages, ...second.messages];
            const passthrough = joinBytes([first.passthrough, second.passthrough]);

            expect(messages, `split ${split}`).toHaveLength(1);
            expect(messages[0]?.verb, `split ${split}`).toBe("e");
            expect(passthrough, `split ${split}`).toBe("prepost");
        }
    });

    it("passes OSC 877 that does not carry TSP through untouched", () => {
        const parser = new TspStreamParser();
        const input = `${ESC}]877;not-tsp;payload${ESC}\\ok`;
        const result = parser.accept(input);

        expect(text(result.passthrough)).toBe(input);
        expect(result.messages).toHaveLength(0);
    });

    it("passes OSC, non-TSP APC and plain escape sequences through", () => {
        const parser = new TspStreamParser();
        const input = `${ESC}]0;window title\x07hello${ESC}_not-tsp;payload${ESC}\\${ESC}[31mred${ESC}[0m`;
        const result = parser.accept(input);

        expect(text(result.passthrough)).toBe(input);
        expect(result.messages).toHaveLength(0);
    });

    it("reassembles a TSP APC split at every byte boundary", () => {
        const full = `pre${apc("q", JSON.stringify({ q: "hello" }))}post`;
        for (let split = 0; split <= full.length; split++) {
            const parser = new TspStreamParser();
            const first = parser.accept(full.slice(0, split));
            const second = parser.accept(full.slice(split));
            const messages = [...first.messages, ...second.messages];
            const passthrough = joinBytes([first.passthrough, second.passthrough]);

            expect(messages, `split ${split}`).toHaveLength(1);
            expect(messages[0]?.verb, `split ${split}`).toBe("q");
            expect(passthrough, `split ${split}`).toBe("prepost");
        }
    });

    it("holds a trailing ESC until the next write", () => {
        const parser = new TspStreamParser();
        const first = parser.accept("hello\x1b");
        expect(text(first.passthrough)).toBe("hello");

        const second = parser.accept("[31mred");
        expect(text(second.passthrough)).toBe("\x1b[31mred");
    });

    it("reassembles c=/m= chunked messages", () => {
        const parser = new TspStreamParser();
        const chunked = `${apc("f", '{"sf":"main","s":1,"ops":', "a=1;c=7;m=1;")}${apc("f", "[]}", "c=7;")}`;
        const parsed = parser.accept(chunked);
        expect(parsed.messages).toHaveLength(2);

        const reader = new TspChunkReader();
        expect(reader.feed(parsed.messages[0]!)).toBeNull();
        expect(reader.pendingCount).toBe(1);
        const whole = reader.feed(parsed.messages[1]!);
        expect(whole).toEqual({
            verb: "f",
            params: { a: "1" },
            body: '{"sf":"main","s":1,"ops":[]}',
        });
        expect(reader.pendingCount).toBe(0);
    });

    it("drops an oversized message instead of buffering it", () => {
        const parser = new TspStreamParser();
        const result = parser.accept(`${ESC}_tsp;f;;${"x".repeat(TSP_MAX_MESSAGE_BYTES)}${ESC}\\`);

        expect(result.messages).toHaveLength(0);
        expect(result.dropped).toBe(1);
        expect(text(result.passthrough)).toBe("");
    });

    it("round-trips an encoded body that needs chunking", () => {
        const body = JSON.stringify({ ev: "error", msg: "x".repeat(4096) });
        const encoded = encodeTsp("e", body, undefined, 100);
        const parser = new TspStreamParser();
        const reader = new TspChunkReader();
        const parsed = parser.accept(encoded);
        expect(parsed.messages.length).toBeGreaterThan(1);

        let whole: RawTspMessage | null = null;
        for (const message of parsed.messages) {
            whole = reader.feed(message);
        }
        expect(whole?.body).toBe(body);
    });
});

describe("splitTspPayload", () => {
    it("rejects a payload without a verb or parameters", () => {
        expect(splitTspPayload("hello")).toBeNull();
        expect(splitTspPayload(";")).toBeNull();
        expect(splitTspPayload("f;body")).toEqual({ verb: "f", params: {}, body: "body" });
        expect(splitTspPayload("f;;body")).toEqual({ verb: "f", params: {}, body: "body" });
    });
});
