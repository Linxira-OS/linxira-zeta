// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { localeToAgentLanguage, type Locale } from "../../../i18n";

/** The AgentService methods this helper drives (structural, so tests can stub them). */
export interface AgentLanguageTargets {
    SetConfigOption(blockId: string, configId: string, value: string): Promise<void>;
    PanelSetConfigOption(configId: string, value: string): Promise<void>;
}

export interface AgentLanguageSyncOptions {
    readonly blockId: string;
    /** True when the terminal block itself owns an ACP session (`controller: "agent"`). */
    readonly isAgentBlock: boolean;
    readonly locale: Locale;
}

export type AgentLanguageSyncResult =
    | { readonly ok: true; readonly target: "panel" | "block" | "both" }
    | { readonly ok: false; readonly error: string };

/** The failure text, or null on success (`in` narrowing keeps it locale-tag agnostic). */
export function agentLanguageSyncError(result: AgentLanguageSyncResult): string | null {
    return "error" in result ? result.error : null;
}

function errorText(error: unknown): string {
    if (error instanceof Error && error.message) return error.message;
    const text = String(error ?? "");
    return text || "unknown error";
}

/**
 * Push the terminal locale to every live agent session the block can reach.
 *
 * The process-wide AI panel session is the agent the TSP user talks to; an
 * agent-rendered block owns a separate ACP session and is updated too. A
 * session that is not running is not an error while another accepted the
 * value. If none did, the failure is returned instead of swallowed: a locale
 * the agent never accepted leaves the next session in the previous language,
 * so the caller must surface it.
 */
export async function applyAgentLanguage(
    targets: AgentLanguageTargets,
    options: AgentLanguageSyncOptions,
): Promise<AgentLanguageSyncResult> {
    const language = localeToAgentLanguage(options.locale);
    let panelApplied = false;
    let blockApplied = false;
    let panelError: unknown;
    let blockError: unknown;

    try {
        await targets.PanelSetConfigOption("language", language);
        panelApplied = true;
    } catch (error) {
        panelError = error;
    }

    if (options.isAgentBlock) {
        try {
            await targets.SetConfigOption(options.blockId, "language", language);
            blockApplied = true;
        } catch (error) {
            blockError = error;
        }
    }

    if (panelApplied && blockApplied) return { ok: true, target: "both" };
    if (panelApplied) return { ok: true, target: "panel" };
    if (blockApplied) return { ok: true, target: "block" };
    return { ok: false, error: errorText(blockError ?? panelError) };
}
