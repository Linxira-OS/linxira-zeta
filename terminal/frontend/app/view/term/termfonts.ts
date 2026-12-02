// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

/**
 * Terminal monospace font stack.
 *
 * Zeta does not bundle any font files. These families resolve against fonts
 * installed on the host (Sarasa Mono and Source Han Mono are common on Linux
 * and developer machines; Cascadia ships with Windows Terminal/Visual Studio;
 * Hack/JetBrains Mono may be installed by the user), and any missing family
 * falls through to the next entry. The trailing generic `monospace` keeps the
 * terminal usable on a stock machine with none of the preferred fonts.
 *
 * Keep this stack in sync with `--fixed-font` in `app/theme.scss` and
 * `--font-mono` in `tailwindsetup.css`; CSS cannot import a TypeScript
 * constant.
 */
export const TERM_MONO_FONT_STACK = [
    '"Sarasa Mono SC"',
    '"Sarasa Mono TC"',
    '"Sarasa Mono J"',
    '"Sarasa Mono K"',
    '"Noto Sans Mono CJK SC"',
    '"Noto Sans Mono CJK TC"',
    '"Noto Sans Mono CJK JP"',
    '"Noto Sans Mono CJK KR"',
    '"Source Han Mono SC"',
    '"Source Han Mono TC"',
    '"Source Han Mono J"',
    '"Source Han Mono K"',
    '"Cascadia Mono"',
    '"Cascadia Code"',
    '"JetBrains Mono"',
    '"Hack"',
    "ui-monospace",
    '"SFMono-Regular"',
    "Menlo",
    "Consolas",
    '"DejaVu Sans Mono"',
    '"Liberation Mono"',
    "monospace",
].join(", ");

function nonEmptyFontFamily(value: unknown): string | undefined {
    if (typeof value !== "string") {
        return undefined;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Resolve the terminal font family. A block/connection override wins over the
 * global setting; when neither is configured the multilingual stack above is
 * used. Ported from the inline fallback that used to live in `term.tsx` so the
 * default and its tests cannot drift.
 */
export function resolveTermFontFamily(settingsFontFamily?: unknown, connectionFontFamily?: unknown): string {
    return nonEmptyFontFamily(settingsFontFamily) ?? nonEmptyFontFamily(connectionFontFamily) ?? TERM_MONO_FONT_STACK;
}
