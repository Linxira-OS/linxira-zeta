// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

export interface TerminalFitMetrics {
    parentWidth: number;
    parentHeight: number;
    paddingTop: number;
    paddingBottom: number;
    paddingLeft: number;
    paddingRight: number;
    scrollbarWidth: number;
    cellWidth: number;
    cellHeight: number;
}

export interface TerminalDimensions {
    cols: number;
    rows: number;
}

const MINIMUM_COLS = 2;
const MINIMUM_ROWS = 1;

function finiteOrZero(value: number): number {
    return Number.isFinite(value) ? value : 0;
}

/**
 * Read a computed CSS pixel value without truncating fractions. Browser zoom
 * and non-integer device pixel ratios produce fractional layout sizes; using
 * `parseInt` there under-counts the available space and can drop a terminal
 * column/row at the right or bottom edge.
 */
export function parseCssPixel(value: string | null | undefined): number {
    if (value == null) {
        return Number.NaN;
    }
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
}

/**
 * Compute xterm rows/columns from CSS-pixel metrics. Cell dimensions come from
 * xterm's renderer and are already CSS pixels (the renderer applies the device
 * pixel ratio internally), so no DPR multiplication belongs here.
 */
export function computeProposedDimensions(
    metrics: TerminalFitMetrics,
    minCols = MINIMUM_COLS,
    minRows = MINIMUM_ROWS
): TerminalDimensions | undefined {
    if (!Number.isFinite(metrics.cellWidth) || !Number.isFinite(metrics.cellHeight)) {
        return undefined;
    }
    if (metrics.cellWidth <= 0 || metrics.cellHeight <= 0) {
        return undefined;
    }
    if (!Number.isFinite(metrics.parentWidth) || !Number.isFinite(metrics.parentHeight)) {
        return undefined;
    }
    const paddingHor = finiteOrZero(metrics.paddingLeft) + finiteOrZero(metrics.paddingRight);
    const paddingVer = finiteOrZero(metrics.paddingTop) + finiteOrZero(metrics.paddingBottom);
    const scrollbarWidth = Math.max(0, finiteOrZero(metrics.scrollbarWidth));
    const availableWidth = Math.max(0, metrics.parentWidth - paddingHor - scrollbarWidth);
    const availableHeight = Math.max(0, metrics.parentHeight - paddingVer);
    return {
        cols: Math.max(minCols, Math.floor(availableWidth / metrics.cellWidth)),
        rows: Math.max(minRows, Math.floor(availableHeight / metrics.cellHeight)),
    };
}

export interface MatchMediaListLike {
    addEventListener?: (type: "change", listener: () => void) => void;
    removeEventListener?: (type: "change", listener: () => void) => void;
    addListener?: (listener: () => void) => void;
    removeListener?: (listener: () => void) => void;
}

export interface DprWindowLike {
    devicePixelRatio: number;
    matchMedia?: (query: string) => MatchMediaListLike | null | undefined;
}

/**
 * Watch for device pixel ratio changes, e.g. dragging a window between a
 * HiDPI and a standard display. xterm's glyph atlas and char measurements are
 * built for the DPR that was current when the renderer started, so callers
 * must repaint and re-fit when this fires.
 *
 * Returns a disposer. In environments without `matchMedia` it is a no-op.
 */
export function watchDevicePixelRatio(
    onChange: (devicePixelRatio: number) => void,
    win: DprWindowLike | undefined = typeof window === "undefined" ? undefined : window
): () => void {
    if (win == null || typeof win.matchMedia !== "function") {
        return () => {};
    }
    let disposed = false;
    let mediaQueryList: MatchMediaListLike | null = null;
    let listener: (() => void) | null = null;

    const unsubscribe = () => {
        if (mediaQueryList == null || listener == null) {
            return;
        }
        if (typeof mediaQueryList.removeEventListener === "function") {
            mediaQueryList.removeEventListener("change", listener);
        } else {
            mediaQueryList.removeListener?.(listener);
        }
        mediaQueryList = null;
        listener = null;
    };

    const subscribe = () => {
        if (disposed) {
            return;
        }
        unsubscribe();
        const queryList = win.matchMedia?.(
            `(resolution: ${Number.isFinite(win.devicePixelRatio) ? win.devicePixelRatio : 1}dppx)`
        );
        if (queryList == null) {
            return;
        }
        mediaQueryList = queryList;
        listener = () => {
            if (disposed) {
                return;
            }
            unsubscribe();
            try {
                onChange(Number.isFinite(win.devicePixelRatio) ? win.devicePixelRatio : 1);
            } finally {
                subscribe();
            }
        };
        if (typeof queryList.addEventListener === "function") {
            queryList.addEventListener("change", listener);
        } else {
            queryList.addListener?.(listener);
        }
    };

    subscribe();
    return () => {
        disposed = true;
        unsubscribe();
    };
}
