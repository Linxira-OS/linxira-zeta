// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

/**
 * Lazy Mermaid rendering for TSP Markdown fences.
 *
 * The engine is a dynamic import: surfaces without diagrams never load it.
 * `securityLevel: "strict"` keeps links and HTML labels inert, while the
 * bounded text/edge settings stop one fence from monopolizing the renderer.
 * The returned SVG is inserted only after Mermaid has sanitized it.
 */

import type mermaid from "mermaid";
import { useEffect, useRef, useState } from "react";

export interface MermaidLabels {
    readonly label: string;
    readonly loading: string;
    readonly error: string;
}

export interface MermaidDiagramProps {
    readonly code: string;
    readonly labels?: MermaidLabels;
}

type MermaidState = "loading" | "ready" | "error";

type MermaidApi = typeof mermaid;

let mermaidModule: Promise<MermaidApi> | undefined;
let diagramSequence = 0;

function loadMermaid(): Promise<MermaidApi> {
    mermaidModule ??= import("mermaid").then((module) => module.default);
    return mermaidModule;
}

function prefersDark(host: HTMLElement): boolean {
    const scheme = getComputedStyle(host).colorScheme;
    if (scheme.includes("dark")) return true;
    if (scheme.includes("light")) return false;
    return globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
}

/** Render `code` into `host`; returns false when Mermaid rejected the diagram. */
async function renderInto(host: HTMLElement, code: string): Promise<boolean> {
    const mermaid = await loadMermaid();
    mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        suppressErrorRendering: true,
        theme: prefersDark(host) ? "dark" : "default",
        fontFamily: getComputedStyle(host).fontFamily,
        maxTextSize: 20_000,
        maxEdges: 500,
        flowchart: { htmlLabels: false },
    });
    const id = `tsp-mermaid-${++diagramSequence}`;
    const { svg } = await mermaid.render(id, code);
    host.innerHTML = svg;
    return true;
}

/** A Mermaid fence with an escaped source fallback for SSR and errors. */
export function MermaidDiagram({ code, labels }: MermaidDiagramProps) {
    const hostRef = useRef<HTMLDivElement>(null);
    const [state, setState] = useState<MermaidState>("loading");
    const label = labels?.label ?? "mermaid";

    useEffect(() => {
        const host = hostRef.current;
        if (!host || code.trim() === "") {
            setState("error");
            return;
        }
        let cancelled = false;
        setState("loading");
        void renderInto(host, code)
            .then((rendered) => {
                if (!cancelled) setState(rendered ? "ready" : "error");
            })
            .catch(() => {
                if (!cancelled) setState("error");
            });
        return () => {
            cancelled = true;
            host.replaceChildren();
        };
    }, [code]);

    return (
        <figure className="tsp-md-mermaid" data-lang="mermaid" data-state={state}>
            <figcaption className="tsp-md-mermaid-label">{label}</figcaption>
            <div
                ref={hostRef}
                className="tsp-md-mermaid-canvas"
                role="img"
                aria-label={state === "loading" ? (labels?.loading ?? label) : label}
                aria-busy={state === "loading" ? "true" : undefined}
            />
            {state === "ready" ? null : (
                <pre className="tsp-md-pre tsp-md-mermaid-source" data-lang="mermaid">
                    <code>{code}</code>
                </pre>
            )}
            {state === "error" && labels ? <p className="tsp-md-mermaid-error">{labels.error}</p> : null}
        </figure>
    );
}
