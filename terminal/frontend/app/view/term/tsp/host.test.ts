// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";
import { TspHost, type TspHostOptions } from "./host";
import { TSP_KINDS, TspStreamParser, type RawTspMessage } from "./protocol";

const ESC = "\x1b";

function guest(verb: string, body: unknown): string {
    return `${ESC}_tsp;${verb};${JSON.stringify(body)}${ESC}\\`;
}

function decodeSent(sent: readonly string[]): RawTspMessage[] {
    const parser = new TspStreamParser();
    const messages: RawTspMessage[] = [];
    for (const chunk of sent) {
        messages.push(...parser.accept(chunk).messages);
    }
    return messages;
}

function bodyOf(message: RawTspMessage | undefined): unknown {
    return message ? (JSON.parse(message.body) as unknown) : undefined;
}

function sentBodies(sent: readonly string[]): unknown[] {
    return decodeSent(sent).map((message) => bodyOf(message));
}

function createHost(overrides: Partial<TspHostOptions> = {}): { host: TspHost; sent: string[] } {
    const sent: string[] = [];
    const host = new TspHost({
        send: (data) => sent.push(data),
        cols: () => 100,
        dark: true,
        reduceMotion: false,
        activationTimeoutMs: 1000,
        ...overrides,
    });
    return { host, sent };
}

function hello(host: TspHost): void {
    host.accept(guest("q", { q: "hello", v: [1], app: "zetacode" }));
}

afterEach(() => {
    vi.useRealTimers();
});

describe("TspHost hello", () => {
    it("answers a hello query with the Zeta v1 capabilities", () => {
        const { host, sent } = createHost();
        hello(host);

        const replies = decodeSent(sent);
        expect(replies).toHaveLength(1);
        expect(replies[0]?.verb).toBe("r");
        expect(bodyOf(replies[0])).toMatchObject({
            r: "hello",
            v: 1,
            term: "zeta",
            features: [],
            apc: 65536,
            credits: 2,
            cols: 100,
            dark: true,
            reduceMotion: false,
            kinds: [...TSP_KINDS],
        });
        expect(host.getSnapshot().helloSeen).toBe(true);
        expect(host.getSnapshot().active).toBe(false);
        host.dispose();
    });

    it("answers a hello query split across writes", () => {
        const encoded = guest("q", { q: "hello", v: [1], app: "zetacode" });
        for (let split = 0; split <= encoded.length; split++) {
            const { host, sent } = createHost();
            host.accept(encoded.slice(0, split));
            host.accept(encoded.slice(split));

            const replies = decodeSent(sent);
            expect(replies, `split ${split}`).toHaveLength(1);
            expect(bodyOf(replies[0]), `split ${split}`).toMatchObject({ r: "hello", v: 1, term: "zeta" });
            host.dispose();
        }
    });

    it("reassembles a chunked hello query", () => {
        const query = JSON.stringify({ q: "hello", v: [1], app: "zetacode" });
        const head = `${ESC}_tsp;q;`;
        const split = Math.floor(query.length / 2);
        const firstChunk = `${head}c=1;m=1;${query.slice(0, split)}${ESC}\\`;
        const secondChunk = `${head}c=1;${query.slice(split)}${ESC}\\`;
        const { host, sent } = createHost();

        host.accept(firstChunk);
        expect(sent).toHaveLength(0);
        host.accept(secondChunk);
        expect(bodyOf(decodeSent(sent)[0])).toMatchObject({ r: "hello", v: 1, term: "zeta" });
        host.dispose();
    });
});

describe("TspHost frames", () => {
    it("answers hello and acknowledges a frame from one fake-guest write", () => {
        const { host, sent } = createHost();
        host.accept(
            guest("q", { q: "hello", v: [1], app: "zetacode" }) +
                guest("o", { id: "main", mode: "screen" }) +
                guest("f", {
                    sf: "main",
                    s: 1,
                    ops: [["add", "n1", "main", null, { id: "n1", k: "text", p: { text: "hi" } }]],
                })
        );

        const messages = decodeSent(sent);
        expect(messages.some((message) => message.verb === "r")).toBe(true);
        expect(sentBodies(sent)).toContainEqual({ ev: "ack", sf: "main", s: 1 });
        expect(host.getSnapshot().active).toBe(true);
        expect(host.getSnapshot().surfaces[0]?.nodes.get("n1")?.p.text).toBe("hi");
        host.dispose();
    });

    it("applies add/set/move/del/settle/reveal/scroll/focus to an immutable document", () => {
        const { host } = createHost();
        hello(host);
        host.accept(guest("o", { id: "main", mode: "screen", title: "Zeta" }));
        host.accept(
            guest("f", {
                sf: "main",
                s: 1,
                ops: [
                    ["add", "n1", "main", null, { id: "n1", k: "text", p: { text: "one" } }],
                    ["add", "n2", "main", null, { id: "n2", k: "card", p: { title: "two" } }],
                    ["move", "n2", "main", "n1"],
                    ["set", "n1", { text: "hello", tone: "accent" }],
                    ["settle", "n1"],
                    ["reveal", "n1", "end"],
                    ["scroll", "n1", "page-down"],
                    ["focus", "n2"],
                ],
            })
        );

        const snapshot = host.getSnapshot();
        expect(snapshot.active).toBe(true);
        expect(snapshot.activeSurfaceId).toBe("main");
        const surface = snapshot.surfaces[0]!;
        expect(surface.mode).toBe("screen");
        expect(surface.title).toBe("Zeta");
        expect(surface.seq).toBe(1);
        expect(surface.focusedId).toBe("n2");
        expect(surface.nodes.get("main")?.children).toEqual(["n2", "n1"]);
        const node = surface.nodes.get("n1")!;
        expect(node.p).toEqual({ text: "hello", tone: "accent" });
        expect(node.settled).toBe(true);
        expect(node.reveal).toBe("end");
        expect(node.scroll).toBe("page-down");

        host.accept(guest("f", { sf: "main", s: 2, ops: [["del", "n1"]] }));
        const current = host.getSnapshot().surfaces[0]!;
        expect(current.nodes.has("n1")).toBe(false);
        expect(current.nodes.get("main")?.children).toEqual(["n2"]);
        // The snapshot handed out before the delete still owns its own map.
        expect(surface.nodes.has("n1")).toBe(true);
        expect(surface.nodes.get("n1")?.settled).toBe(true);
        host.dispose();
    });

    it("adds the three regions under the surface root", () => {
        const { host } = createHost();
        hello(host);
        host.accept(guest("o", { id: "term-1", mode: "inline" }));
        host.accept(
            guest("f", {
                sf: "term-1",
                s: 1,
                ops: [
                    ["add", "main", "term-1", null, { id: "main", k: "col" }],
                    ["add", "dock", "term-1", null, { id: "dock", k: "col" }],
                    ["add", "layer", "term-1", null, { id: "layer", k: "col" }],
                    ["add", "text-1", "main", null, { id: "text-1", k: "text", p: { text: "hi" } }],
                ],
            })
        );

        const surface = host.getSnapshot().surfaces[0]!;
        expect(surface.rootId).toBe("term-1");
        expect(surface.nodes.get("term-1")?.children).toEqual(["main", "dock", "layer"]);
        expect(surface.nodes.get("main")?.children).toEqual(["text-1"]);
        expect(surface.nodes.get("text-1")?.p.text).toBe("hi");
        host.dispose();
    });

    it("acknowledges every applied frame and reports bad ops", () => {
        const { host, sent } = createHost();
        hello(host);
        host.accept(guest("o", { id: "main", mode: "inline" }));
        sent.length = 0;

        host.accept(guest("f", { sf: "main", s: 4, ops: [["bogus"]] }));
        let events = sentBodies(sent);
        expect(events).toContainEqual(expect.objectContaining({ ev: "error", sf: "main", s: 4, op: 0 }));
        expect(events).toContainEqual({ ev: "ack", sf: "main", s: 4 });

        sent.length = 0;
        host.accept(guest("f", { sf: "main", s: 5, ops: [] }));
        events = sentBodies(sent);
        expect(events).toEqual([{ ev: "ack", sf: "main", s: 5 }]);
        host.dispose();
    });

    it("opens a surface from a frame without an explicit open", () => {
        const { host } = createHost();
        host.accept(guest("f", { sf: "main", s: 1, ops: [] }));

        const snapshot = host.getSnapshot();
        expect(snapshot.active).toBe(true);
        expect(snapshot.surfaces[0]?.rootId).toBe("main");
        expect(snapshot.surfaces[0]?.nodes.get("main")?.k).toBe("col");
        host.dispose();
    });

    it("drops malformed frames without acknowledging them", () => {
        const { host, sent } = createHost();
        hello(host);
        const before = sent.length;

        host.accept(`${ESC}_tsp;f;;not-json${ESC}\\`);
        host.accept(guest("f", { sf: "main" }));
        host.accept(guest("f", { sf: "main", s: 1, ops: "nope" }));

        expect(sent.length).toBe(before);
        expect(host.getSnapshot().active).toBe(false);
        host.dispose();
    });

    it("closes a surface and returns the terminal to ANSI", () => {
        const { host } = createHost();
        host.accept(guest("o", { id: "main", mode: "screen" }));
        expect(host.getSnapshot().active).toBe(true);

        host.accept(guest("x", { id: "main", keep: false }));
        const snapshot = host.getSnapshot();
        expect(snapshot.active).toBe(false);
        expect(snapshot.surfaces).toHaveLength(0);
        host.dispose();
    });

    it("resets documents and framing for a new pty stream", () => {
        const { host } = createHost();
        hello(host);
        host.accept(guest("o", { id: "main", mode: "inline" }));
        host.accept(guest("f", { sf: "main", s: 1, ops: [] }));
        expect(host.getSnapshot().active).toBe(true);

        host.reset();
        const snapshot = host.getSnapshot();
        expect(snapshot.active).toBe(false);
        expect(snapshot.helloSeen).toBe(false);
        expect(snapshot.surfaces).toHaveLength(0);
        host.dispose();
    });
});

describe("TspHost events", () => {
    it("sends resize/theme/motion/visible/features only when the value changes", () => {
        const { host, sent } = createHost();
        hello(host);
        sent.length = 0;

        host.resize(120);
        host.resize(120);
        host.setTheme(false);
        host.setTheme(false);
        host.setReduceMotion(true);
        host.setReduceMotion(true);
        host.setVisible(false);
        host.setVisible(false);
        host.setFeatures(["alpha", "beta"]);
        host.setFeatures(["alpha", "beta"]);

        expect(sentBodies(sent)).toEqual([
            { ev: "resize", cols: 120 },
            { ev: "theme", dark: false },
            { ev: "motion", reduce: true },
            { ev: "visible", visible: false },
            { ev: "features", features: ["alpha", "beta"] },
        ]);
        host.dispose();
    });

    it("reports the live width in hello and in resize afterwards", () => {
        const { host, sent } = createHost();
        host.resize(120);
        expect(host.getSnapshot().cols).toBe(120);
        expect(sent).toHaveLength(0);

        hello(host);
        expect(bodyOf(decodeSent(sent)[0])).toMatchObject({ cols: 120 });

        sent.length = 0;
        host.resize(100);
        expect(sentBodies(sent)).toEqual([{ ev: "resize", cols: 100 }]);
        host.dispose();
    });
});

describe("TspHost fallback", () => {
    it("stays ANSI when no open/frame follows hello", () => {
        vi.useFakeTimers();
        const { host, sent } = createHost();
        hello(host);
        expect(host.getSnapshot().fallback).toBe(false);

        vi.advanceTimersByTime(999);
        expect(host.getSnapshot().fallback).toBe(false);
        vi.advanceTimersByTime(1);
        expect(host.getSnapshot().fallback).toBe(true);
        expect(host.getSnapshot().active).toBe(false);
        expect(decodeSent(sent)).toHaveLength(1);

        host.accept(guest("o", { id: "main", mode: "inline" }));
        expect(host.getSnapshot().active).toBe(true);
        expect(host.getSnapshot().fallback).toBe(false);
        host.dispose();
    });

    it("passes ordinary ANSI through untouched without sending anything", () => {
        const { host, sent } = createHost();
        const input = "\x1b[1;31mred\x1b[0m\r\nplain text\n";

        expect(new TextDecoder().decode(host.accept(input))).toBe(input);
        expect(sent).toHaveLength(0);
        expect(host.getSnapshot().active).toBe(false);
        host.dispose();
    });
});
