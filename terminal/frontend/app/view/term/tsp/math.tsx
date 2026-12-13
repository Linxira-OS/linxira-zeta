// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

/**
 * TeX rendering for TSP `math` nodes and Markdown math fences.
 *
 * KaTeX emits escaped HTML from a restricted TeX subset. `trust: false` keeps
 * \href, \url and \includegraphics out, `maxExpand` bounds macro expansion and
 * `throwOnError: false` renders an inline error instead of throwing at a guest.
 * Importing the stylesheet here keeps the fonts in the same lazy chunk as the
 * engine, so a surface without math pays neither.
 */

import katex from "katex";
import "katex/dist/katex.min.css";

/** Longer sources are shown as code rather than parsed on the render path. */
const MAX_TEX_LENGTH = 8000;

const OPTIONS = {
    throwOnError: false,
    trust: false,
    strict: "ignore",
    maxExpand: 1000,
    maxSize: 50,
    output: "htmlAndMathml",
} as const;

export interface MathTexProps {
    readonly tex: string;
    readonly display?: boolean;
}

/** Render one TeX expression, falling back to escaped source when it is too long. */
export function MathTex({ tex, display = false }: MathTexProps) {
    if (tex.length > MAX_TEX_LENGTH) {
        return (
            <code className="tsp-md-code tsp-md-math" data-math="too-long">
                {tex}
            </code>
        );
    }
    let html: string;
    try {
        html = katex.renderToString(tex, { ...OPTIONS, displayMode: display });
    } catch {
        return (
            <code className="tsp-md-code tsp-md-math" data-math="error">
                {tex}
            </code>
        );
    }
    return (
        <span
            className={display ? "tsp-math tsp-math-display" : "tsp-math"}
            data-math={display ? "display" : "inline"}
            // KaTeX returns escaped markup for a restricted grammar with
            // trust disabled; the renderer never interpolates the source.
            dangerouslySetInnerHTML={{ __html: html }}
        />
    );
}
