// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { localeToAgentLanguage, setLocale, type Locale } from "../../i18n";
import { AgentService } from "./services";
import { RpcApi } from "./wshclientapi";
import { TabRpcClient } from "./wshrpcutil";

function errorText(error: unknown): string {
    if (error instanceof Error && error.message) return error.message;
    return String(error ?? "unknown error");
}

/**
 * Switch the global terminal language, persist it to `app:language`, and push
 * it to every running agent session. Returns an error message when either
 * persistence or agent sync failed; the UI locale is still applied first.
 */
export async function saveAppLanguage(locale: Locale): Promise<string | null> {
    setLocale(locale);
    let configError: unknown = null;
    let agentError: unknown = null;
    try {
        await RpcApi.SetConfigCommand(TabRpcClient, { "app:language": locale });
    } catch (error) {
        configError = error;
    }
    try {
        await AgentService.SetAllConfigOption("language", localeToAgentLanguage(locale));
    } catch (error) {
        agentError = error;
    }
    if (configError) return errorText(configError);
    if (agentError) return errorText(agentError);
    return null;
}
