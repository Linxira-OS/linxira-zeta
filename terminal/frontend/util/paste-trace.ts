// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { getApi } from "@/store/global";

let enabled: boolean | undefined;

export function isPasteTraceEnabled(): boolean {
    return (enabled ??= typeof window !== "undefined" && Boolean(getApi()?.getEnv?.("ZETA_PASTE_TRACE")));
}

export function pasteTrace(event: string): void {
    console.warn(`[paste-trace] t=${Date.now()} ${event}`);
}
