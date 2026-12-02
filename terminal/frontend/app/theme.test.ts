// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const themeScss = readFileSync(fileURLToPath(new URL("./theme.scss", import.meta.url)), "utf8");
const tailwindCss = readFileSync(fileURLToPath(new URL("../tailwindsetup.css", import.meta.url)), "utf8");

function cssValue(source: string, name: string): string | undefined {
    return new RegExp(`--${name}:\\s*([\\s\\S]*?);`).exec(source)?.[1].replace(/\s+/g, " ").trim();
}

describe("Zeta chrome palette", () => {
    it("uses Zeta cyan for chrome success/palette slots", () => {
        expect(cssValue(themeScss, "success-color")).toBe("#2ac9c1");
        expect(cssValue(themeScss, "conn-icon-color-8")).toBe("#2ac9c1");
        expect(cssValue(themeScss, "sysinfo-cpu-color")).toBe("#2ac9c1");
        expect(cssValue(tailwindCss, "color-success")).toBe("#2ac9c1");
    });

    it("keeps ANSI terminal greens semantic", () => {
        expect(cssValue(themeScss, "term-green")).toBe("#4e9a06");
        expect(cssValue(themeScss, "term-bright-green")).toBe("#58c142");
        expect(cssValue(tailwindCss, "ansi-green")).toBe("#76c266");
    });

    it("no longer carries the upstream chrome success green", () => {
        expect(themeScss).not.toContain("rgb(78, 154, 6)");
        expect(tailwindCss).not.toContain("rgb(78, 154, 6)");
    });
});

describe("monospace font stack contract", () => {
    const requiredFamilies = [
        "Sarasa Mono SC",
        "Noto Sans Mono CJK SC",
        "Source Han Mono SC",
        "Cascadia Code",
        "JetBrains Mono",
        "Hack",
    ];

    it.each([
        ["theme --fixed-font", cssValue(themeScss, "fixed-font")],
        ["tailwind --font-mono", cssValue(tailwindCss, "font-mono")],
    ])("%s lists every multilingual family and ends with monospace", (_label, stack) => {
        expect(stack).toBeDefined();
        for (const family of requiredFamilies) {
            expect(stack).toContain(`"${family}"`);
        }
        expect(stack?.trimEnd().endsWith("monospace")).toBe(true);
    });
});
