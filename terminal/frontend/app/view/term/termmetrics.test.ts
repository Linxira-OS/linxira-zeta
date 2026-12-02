// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import {
    computeProposedDimensions,
    type MatchMediaListLike,
    parseCssPixel,
    watchDevicePixelRatio,
} from "./termmetrics";

const BASE_METRICS = {
    parentWidth: 800,
    parentHeight: 400,
    paddingTop: 0,
    paddingBottom: 0,
    paddingLeft: 0,
    paddingRight: 0,
    scrollbarWidth: 0,
    cellWidth: 8,
    cellHeight: 16,
};

describe("parseCssPixel", () => {
    it("keeps fractional CSS pixel values", () => {
        expect(parseCssPixel("12.75px")).toBe(12.75);
        expect(parseCssPixel("800.5")).toBe(800.5);
    });

    it("returns NaN for missing or non-numeric values", () => {
        expect(parseCssPixel(null)).toBeNaN();
        expect(parseCssPixel("")).toBeNaN();
        expect(parseCssPixel("auto")).toBeNaN();
    });
});

describe("computeProposedDimensions", () => {
    it("counts a column that parseInt would drop at fractional widths", () => {
        // 804.5 / 8.045 is exactly 100 columns; truncating the parent width to
        // 804 first would produce 99.
        expect(
            computeProposedDimensions({
                ...BASE_METRICS,
                parentWidth: 804.5,
                cellWidth: 8.045,
            })
        ).toEqual({ cols: 100, rows: 25 });
    });

    it("subtracts fractional padding and scrollbar width", () => {
        expect(
            computeProposedDimensions({
                ...BASE_METRICS,
                parentWidth: 100.8,
                parentHeight: 100.8,
                paddingLeft: 0.4,
                paddingRight: 0.4,
                paddingTop: 0.4,
                paddingBottom: 0.4,
                scrollbarWidth: 0.5,
                cellWidth: 9.95,
                cellHeight: 9.95,
            })
        ).toEqual({ cols: 10, rows: 10 });
    });

    it("clamps to the minimum size in a tiny viewport", () => {
        expect(
            computeProposedDimensions({
                ...BASE_METRICS,
                parentWidth: 1,
                parentHeight: 1,
            })
        ).toEqual({ cols: 2, rows: 1 });
    });

    it("refuses to fit before cell metrics exist", () => {
        expect(computeProposedDimensions({ ...BASE_METRICS, cellWidth: 0 })).toBeUndefined();
        expect(computeProposedDimensions({ ...BASE_METRICS, cellHeight: Number.NaN })).toBeUndefined();
    });

    it("refuses to fit when the parent is not laid out", () => {
        expect(computeProposedDimensions({ ...BASE_METRICS, parentWidth: Number.NaN })).toBeUndefined();
        expect(computeProposedDimensions({ ...BASE_METRICS, parentHeight: Number.NaN })).toBeUndefined();
    });
});

class FakeMediaQueryList implements MatchMediaListLike {
    readonly query: string;
    readonly listeners = new Set<() => void>();

    constructor(query: string) {
        this.query = query;
    }

    addEventListener(_type: "change", listener: () => void): void {
        this.listeners.add(listener);
    }

    removeEventListener(_type: "change", listener: () => void): void {
        this.listeners.delete(listener);
    }

    fire(): void {
        for (const listener of [...this.listeners]) {
            listener();
        }
    }
}

describe("watchDevicePixelRatio", () => {
    it("reports a new DPR and re-arms the media query", () => {
        const queries: FakeMediaQueryList[] = [];
        const win = {
            devicePixelRatio: 1,
            matchMedia: (query: string) => {
                const list = new FakeMediaQueryList(query);
                queries.push(list);
                return list;
            },
        };
        const onChange = vi.fn();
        const dispose = watchDevicePixelRatio(onChange, win);

        expect(queries.map((query) => query.query)).toEqual(["(resolution: 1dppx)"]);
        win.devicePixelRatio = 1.5;
        queries[0].fire();

        expect(onChange).toHaveBeenCalledWith(1.5);
        expect(queries.map((query) => query.query)).toEqual(["(resolution: 1dppx)", "(resolution: 1.5dppx)"]);

        dispose();
        expect(queries[1].listeners.size).toBe(0);
        queries[1].fire();
        expect(onChange).toHaveBeenCalledTimes(1);
    });

    it("supports the legacy addListener API", () => {
        let listener: (() => void) | null = null;
        const win = {
            devicePixelRatio: 2,
            matchMedia: () => ({
                addListener: (callback: () => void) => {
                    listener = callback;
                },
                removeListener: () => {
                    listener = null;
                },
            }),
        };
        const onChange = vi.fn();
        const dispose = watchDevicePixelRatio(onChange, win);

        expect(listener).not.toBeNull();
        dispose();
        expect(listener).toBeNull();
    });

    it("is a no-op without matchMedia", () => {
        const dispose = watchDevicePixelRatio(() => {}, { devicePixelRatio: 1 });
        expect(() => dispose()).not.toThrow();
    });
});
