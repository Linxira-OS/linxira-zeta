// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { resolveTermFontFamily, TERM_MONO_FONT_STACK } from "./termfonts";

const REQUIRED_FAMILIES = [
    '"Sarasa Mono SC"',
    '"Noto Sans Mono CJK SC"',
    '"Source Han Mono SC"',
    '"Cascadia Code"',
    '"JetBrains Mono"',
    '"Hack"',
];

describe("TERM_MONO_FONT_STACK", () => {
    it("covers the multilingual families in fallback order", () => {
        let previousIndex = -1;
        for (const family of REQUIRED_FAMILIES) {
            const index = TERM_MONO_FONT_STACK.indexOf(family);
            expect(index).toBeGreaterThan(previousIndex);
            previousIndex = index;
        }
    });

    it("ends with a generic monospace fallback", () => {
        expect(TERM_MONO_FONT_STACK.trimEnd().endsWith("monospace")).toBe(true);
        expect(TERM_MONO_FONT_STACK).not.toContain("Hack, monospace");
    });
});

describe("resolveTermFontFamily", () => {
    it("prefers the configured terminal font", () => {
        expect(resolveTermFontFamily('"Iosevka"', '"Fira Code"')).toBe('"Iosevka"');
    });

    it("falls back to the connection font", () => {
        expect(resolveTermFontFamily(undefined, '"Fira Code"')).toBe('"Fira Code"');
    });

    it("uses the multilingual stack when nothing is configured", () => {
        expect(resolveTermFontFamily(undefined, undefined)).toBe(TERM_MONO_FONT_STACK);
        expect(resolveTermFontFamily("   ", "\t")).toBe(TERM_MONO_FONT_STACK);
        expect(resolveTermFontFamily(42, { family: "Hack" })).toBe(TERM_MONO_FONT_STACK);
    });

    it("trims configured values", () => {
        expect(resolveTermFontFamily('  "Hack"  ')).toBe('"Hack"');
    });
});
