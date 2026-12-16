// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { TabRpcClient } from "@/app/store/wshrpcutil";
import type { WaveConfigViewModel } from "@/app/view/waveconfig/waveconfig-model";
import type { WaveConfigEnv } from "@/app/view/waveconfig/waveconfigenv";
import { useWaveEnv } from "@/app/waveenv/waveenv";
import { ConnectionsModel } from "@/app/store/connections-model";
import { saveAppLanguage } from "@/app/store/app-language";
import { getApi } from "@/store/global";
import { isWindows } from "@/util/platformutil";
import { useAtomValue } from "jotai";
import { memo, useEffect, useState } from "react";
import { LOCALES, localeLabel, t, useI18n, type Locale } from "../../../i18n";

const posixShellPresets = [
    { id: "nu", labelKey: "shell.nu" as const, path: "nu" },
    { id: "bash", labelKey: "shell.bash" as const, path: "/bin/bash" },
    { id: "zsh", labelKey: "shell.zsh" as const, path: "/bin/zsh" },
    { id: "fish", labelKey: "shell.fish" as const, path: "fish" },
];

const ShellSettings = memo(({ model }: { model: WaveConfigViewModel }) => {
    const { t, locale } = useI18n();
    const env = useWaveEnv<WaveConfigEnv>();
    const fullConfig = useAtomValue(env.atoms.fullConfigAtom);
    const configured = fullConfig?.settings?.["term:localshellpath"] ?? "";
    const agentRenderer = fullConfig?.settings?.["agent:renderer"] ?? "tui";
    const gitBashPath = useAtomValue(ConnectionsModel.getInstance().gitBashPathAtom);
    const shellPresets = isWindows()
        ? [
              { id: "nu", labelKey: "shell.nu" as const, path: "nu" },
              ...(gitBashPath ? [{ id: "gitbash", labelKey: "shell.gitbash" as const, path: gitBashPath }] : []),
              { id: "pwsh", labelKey: "shell.pwsh" as const, path: "pwsh" },
          ]
        : posixShellPresets;
    const [shellPath, setShellPath] = useState(configured);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [languageSaving, setLanguageSaving] = useState(false);
    const [languageSaved, setLanguageSaved] = useState(false);
    const [languageError, setLanguageError] = useState<string | null>(null);
    const [rendererSaving, setRendererSaving] = useState(false);
    const [rendererError, setRendererError] = useState<string | null>(null);
    const [engineInfo, setEngineInfo] = useState<BrowserEngineInfo | null>(null);

    useEffect(() => {
        setShellPath(configured);
    }, [configured]);

    useEffect(() => {
        const api = getApi();
        if (!api?.isMyGoHost?.()) {
            setEngineInfo({ engine: "electron", name: "Electron webview", available: true, platform: "" });
            return;
        }
        if (!api.browserEngineInfo) return;
        let cancelled = false;
        api.browserEngineInfo()
            .then((info) => {
                if (!cancelled) setEngineInfo(info);
            })
            .catch((err) => {
                if (!cancelled) {
                    setEngineInfo({ engine: "unknown", name: String(err), available: false, platform: "" });
                }
            });
        return () => {
            cancelled = true;
        };
    }, []);

    const changeLanguage = async (candidate: Locale) => {
        if (candidate === locale || languageSaving) return;
        setLanguageSaving(true);
        setLanguageSaved(false);
        setLanguageError(null);
        const syncError = await saveAppLanguage(candidate);
        if (syncError) {
            setLanguageError(t("settings.languageError", { error: syncError }));
        } else {
            setLanguageSaved(true);
        }
        setLanguageSaving(false);
    };

    const changeAgentRenderer = async (value: "tui" | "tsp") => {
        if (value === agentRenderer || rendererSaving) return;
        setRendererSaving(true);
        setRendererError(null);
        try {
            await env.rpc.SetConfigCommand(TabRpcClient, { "agent:renderer": value });
        } catch (err) {
            setRendererError(
                t("settings.configUpdateError", { error: err instanceof Error ? err.message : String(err) })
            );
        } finally {
            setRendererSaving(false);
        }
    };

    const save = async () => {
        setSaving(true);
        setError(null);
        try {
            await env.rpc.SetConfigCommand(TabRpcClient, {
                "term:localshellpath": shellPath.trim(),
            });
            setSaved(true);
            model.clearError();
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="flex flex-col gap-5 p-5 max-w-[720px] overflow-y-auto">
            <div>
                <div className="text-lg font-semibold">{t("shell.title")}</div>
                <div className="text-secondary text-sm mt-1">{t("settings.shellDescription")}</div>
            </div>

            <div className="flex flex-col gap-2">
                <div className="text-sm font-medium">{t("terminal.language")}</div>
                <div className="text-secondary text-sm">{t("settings.languageDescription")}</div>
                <div className="flex flex-wrap gap-2 mt-1" role="group" aria-label={t("terminal.language")}>
                    {LOCALES.map((candidate) => (
                        <button
                            key={candidate}
                            type="button"
                            aria-pressed={candidate === locale}
                            disabled={languageSaving}
                            onClick={() => void changeLanguage(candidate)}
                            className={`px-3 py-1.5 rounded border text-sm transition-colors disabled:opacity-50 ${
                                candidate === locale
                                    ? "border-accent/70 bg-accent/15 text-primary"
                                    : "border-border hover:bg-hoverbg"
                            }`}
                        >
                            {localeLabel(candidate)}
                        </button>
                    ))}
                </div>
                {languageSaved && <div className="text-sm text-success">{t("settings.saved")}</div>}
                {languageError && (
                    <div className="px-3 py-2 rounded border border-error/40 bg-error/10 text-error text-sm">
                        {languageError}
                    </div>
                )}
            </div>

            <div className="border-t border-border" />

            <div className="flex flex-col gap-2">
                <div className="text-sm font-medium">{t("settings.agentRenderer")}</div>
                <div className="text-secondary text-sm">{t("settings.agentRendererDesc")}</div>
                <div
                    className="flex flex-wrap gap-2 mt-1"
                    role="group"
                    aria-label={t("settings.agentRenderer")}
                >
                    {(["tui", "tsp"] as const).map((value) => (
                        <button
                            key={value}
                            type="button"
                            aria-pressed={agentRenderer === value}
                            disabled={rendererSaving}
                            onClick={() => void changeAgentRenderer(value)}
                            className={`px-3 py-1.5 rounded border text-sm transition-colors disabled:opacity-50 ${
                                agentRenderer === value
                                    ? "border-accent/70 bg-accent/15 text-primary"
                                    : "border-border hover:bg-hoverbg"
                            }`}
                        >
                            {value === "tui"
                                ? t("settings.agentRendererTui")
                                : t("settings.agentRendererTsp")}
                        </button>
                    ))}
                </div>
                {rendererError && (
                    <div className="px-3 py-2 rounded border border-error/40 bg-error/10 text-error text-sm">
                        {rendererError}
                    </div>
                )}
            </div>

            <div className="border-t border-border" />

            <div className="flex flex-col gap-2">
                <div className="text-sm font-medium">{t("settings.browserEngine")}</div>
                <div className="text-secondary text-sm">{t("settings.browserEngineDesc")}</div>
                {engineInfo && (
                    <div className="text-sm flex items-center gap-2">
                        <span>{engineInfo.name}</span>
                        <span className={engineInfo.available ? "text-success" : "text-error"}>
                            {engineInfo.available
                                ? t("settings.browserEngineAvailable")
                                : t("settings.browserEngineUnavailable")}
                        </span>
                    </div>
                )}
            </div>

            <div className="border-t border-border" />

            <div className="flex flex-col gap-2">
                <div className="text-sm font-medium">{t("shell.default")}</div>
                <div className="flex flex-wrap gap-2">
                    {shellPresets.map((preset) => (
                        <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                                setShellPath(preset.path);
                                setSaved(false);
                            }}
                            className={`px-3 py-1.5 rounded border text-sm transition-colors ${
                                shellPath === preset.path
                                    ? "border-accent/70 bg-accent/15 text-primary"
                                    : "border-border hover:bg-hoverbg"
                            }`}
                        >
                            {t(preset.labelKey)}
                        </button>
                    ))}
                </div>
                <input
                    value={shellPath}
                    onChange={(event) => {
                        setShellPath(event.target.value);
                        setSaved(false);
                    }}
                    placeholder="nu"
                    className="w-full mt-1 px-3 py-2 rounded border border-border bg-background font-mono text-sm outline-none focus:border-accent/60"
                />
                <div className="text-xs text-muted-foreground">{t("settings.shellHint")}</div>
            </div>

            {error && (
                <div className="px-3 py-2 rounded border border-error/40 bg-error/10 text-error text-sm">{error}</div>
            )}

            <div className="flex items-center gap-3">
                <button
                    type="button"
                    onClick={save}
                    disabled={saving || shellPath === configured}
                    className="px-4 py-1.5 rounded bg-accent/80 text-primary text-sm hover:bg-accent disabled:opacity-50 disabled:cursor-not-allowed"
                >
                    {saving ? t("settings.saving") : t("settings.save")}
                </button>
                {saved && <span className="text-sm text-success">{t("settings.shellSaved")}</span>}
            </div>

            <div className="border-t border-border pt-4 flex flex-col gap-2 text-sm">
                <div className="font-medium">{t("settings.installShell")}</div>
                <a
                    className="text-accent hover:underline"
                    href="https://www.nushell.sh/"
                    target="_blank"
                    rel="noopener noreferrer"
                >
                    Nushell — https://www.nushell.sh/
                </a>
                <a
                    className="text-accent hover:underline"
                    href="https://learn.microsoft.com/powershell/scripting/install/installing-powershell-on-windows"
                    target="_blank"
                    rel="noopener noreferrer"
                >
                    {t("settings.pwshGuide")}
                </a>
                <div className="text-muted-foreground text-xs mt-1">{t("shell.unsupported")}</div>
            </div>
        </div>
    );
});

ShellSettings.displayName = "ShellSettings";

export { ShellSettings };
