// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

// Opt-in trace for diagnosing repeated clipboard insertion. Only event metadata
// belongs here. Keep the trace separate so it can be shared on its own.

import fs from "fs";

const traceFile = process.env.ZETA_PASTE_TRACE;
export const pasteTraceEnabled = Boolean(traceFile);
let traceWriteFailed = false;

export function pasteTrace(viewId: number, event: string): void {
    if (!traceFile || traceWriteFailed) return;
    try {
        fs.appendFileSync(traceFile, JSON.stringify({ time: new Date().toISOString(), viewId, event }) + "\n");
    } catch (error) {
        traceWriteFailed = true;
        console.log("[paste-trace] Failed to write trace:", error);
    }
}
