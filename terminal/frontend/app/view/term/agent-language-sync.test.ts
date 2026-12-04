// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import {
    agentLanguageSyncError,
    applyAgentLanguage,
    type AgentLanguageTargets,
} from "./agent-language-sync";

function targets(overrides: Partial<AgentLanguageTargets> = {}): AgentLanguageTargets {
    return {
        SetConfigOption: vi.fn(async () => {}),
        PanelSetConfigOption: vi.fn(async () => {}),
        ...overrides,
    };
}

describe("terminal → agent language sync", () => {
    it("pushes the mapped short tag to the live panel session", async () => {
        const services = targets();

        const result = await applyAgentLanguage(services, {
            blockId: "block-1",
            isAgentBlock: false,
            locale: "zh-CN",
        });

        expect(result).toEqual({ ok: true, target: "panel" });
        expect(services.PanelSetConfigOption).toHaveBeenCalledExactlyOnceWith("language", "zh");
        expect(services.SetConfigOption).not.toHaveBeenCalled();
    });

    it("falls back to the block agent when no panel session is running", async () => {
        const panelError = new Error("panel session is not running");
        const services = targets({
            PanelSetConfigOption: vi.fn(async () => {
                throw panelError;
            }),
        });

        const result = await applyAgentLanguage(services, {
            blockId: "block-2",
            isAgentBlock: true,
            locale: "en",
        });

        expect(result).toEqual({ ok: true, target: "block" });
        expect(services.SetConfigOption).toHaveBeenCalledExactlyOnceWith("block-2", "language", "en");
    });

    it("updates an agent block alongside the panel and tolerates one missing session", async () => {
        const blockError = new Error("agent session is not running");
        const services = targets({
            SetConfigOption: vi.fn(async () => {
                throw blockError;
            }),
        });

        const result = await applyAgentLanguage(services, {
            blockId: "block-2",
            isAgentBlock: true,
            locale: "zh-CN",
        });

        expect(result).toEqual({ ok: true, target: "panel" });
        expect(services.PanelSetConfigOption).toHaveBeenCalledWith("language", "zh");
        expect(services.SetConfigOption).toHaveBeenCalledWith("block-2", "language", "zh");
    });

    it("updates both sessions when both are live", async () => {
        const services = targets();

        const result = await applyAgentLanguage(services, {
            blockId: "block-2",
            isAgentBlock: true,
            locale: "en",
        });

        expect(result).toEqual({ ok: true, target: "both" });
        expect(services.PanelSetConfigOption).toHaveBeenCalledExactlyOnceWith("language", "en");
        expect(services.SetConfigOption).toHaveBeenCalledExactlyOnceWith("block-2", "language", "en");
    });

    it("reports failure instead of claiming persistence when no agent session exists", async () => {
        const services = targets({
            PanelSetConfigOption: vi.fn(async () => {
                throw new Error("panel session is not running");
            }),
        });

        const result = await applyAgentLanguage(services, {
            blockId: "block-3",
            isAgentBlock: false,
            locale: "zh-CN",
        });

        expect(agentLanguageSyncError(result)).toContain("panel session is not running");
    });

    it("surfaces the agent's unsupported-locale rejection", async () => {
        const services = targets({
            PanelSetConfigOption: vi.fn(async () => {
                throw new Error("Unsupported language: ja (supported: en, zh)");
            }),
        });

        const result = await applyAgentLanguage(services, {
            blockId: "block-4",
            isAgentBlock: false,
            locale: "zh-CN",
        });

        expect(result).toEqual({ ok: false, error: "Unsupported language: ja (supported: en, zh)" });
    });
});
