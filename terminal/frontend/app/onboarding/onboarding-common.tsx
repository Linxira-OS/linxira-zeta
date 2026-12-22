// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
// Zeta modification; see terminal/ZETA-MODIFICATIONS.md.

import { saveAppLanguage } from "@/app/store/app-language";
import { fireAndForget } from "@/util/util";
import { LOCALES, localeLabel, useI18n } from "../../i18n";

export const CurrentOnboardingVersion = "v0.14.5";

export function LocaleSwitcher({ className }: { className?: string }) {
    const { t, locale } = useI18n();
    return (
        <div
            className={`flex items-center gap-0.5 rounded border border-border bg-modalbg/90 p-0.5 text-xs unselectable ${className ?? ""}`}
            role="group"
            aria-label={t("terminal.language")}
        >
            {LOCALES.map((candidate) => (
                <button
                    key={candidate}
                    type="button"
                    aria-pressed={candidate === locale}
                    onClick={() => {
                        if (candidate !== locale) fireAndForget(() => saveAppLanguage(candidate));
                    }}
                    className={`px-2 py-1 rounded transition-colors cursor-pointer ${
                        candidate === locale
                            ? "bg-accent/20 text-primary"
                            : "text-secondary hover:bg-hoverbg hover:text-primary"
                    }`}
                >
                    {localeLabel(candidate)}
                </button>
            ))}
        </div>
    );
}

export function OnboardingGradientBg() {
    return (
        <div
            className="absolute inset-0 pointer-events-none rounded-[10px]"
            style={{
                background:
                    "linear-gradient(135deg, rgba(42, 201, 193, 0.24) 0%, transparent 55%, rgba(243, 111, 93, 0.14) 100%)",
            }}
        />
    );
}
