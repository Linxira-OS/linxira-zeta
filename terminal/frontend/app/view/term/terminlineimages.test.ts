// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { ImageAddon } from "@xterm/addon-image";
import { Terminal } from "@xterm/xterm";
import { describe, expect, it } from "vitest";
import {
    createInlineImageAddon,
    getInlineImageAddonOptions,
    resolveInlineImagesEnabled,
    type InlineImageAddonCtor,
} from "./terminlineimages";

describe("resolveInlineImagesEnabled", () => {
    it("keeps inline images on for absent and normal values", () => {
        expect(resolveInlineImagesEnabled(undefined)).toBe(true);
        expect(resolveInlineImagesEnabled(null)).toBe(true);
        expect(resolveInlineImagesEnabled(true)).toBe(true);
        expect(resolveInlineImagesEnabled("true")).toBe(true);
    });

    it("honours explicit opt-outs", () => {
        expect(resolveInlineImagesEnabled(false)).toBe(false);
        expect(resolveInlineImagesEnabled(0)).toBe(false);
        for (const value of ["false", "0", "off", "no", "disabled", " FALSE "]) {
            expect(resolveInlineImagesEnabled(value)).toBe(false);
        }
    });
});

describe("inline image addon options", () => {
    it("enables SIXEL and iTerm2 IIP with bounded storage", () => {
        const options = getInlineImageAddonOptions();
        expect(options.sixelSupport).toBe(true);
        expect(options.iipSupport).toBe(true);
        expect(options.storageLimit).toBe(64);
        expect(options.pixelLimit).toBe(16_777_216);
        expect(options.sixelSizeLimit).toBe(25_000_000);
        expect(options.iipSizeLimit).toBe(20_000_000);
        expect(options.enableSizeReports).toBe(false);
    });

    it("does not let callers mutate the shared defaults", () => {
        const options = getInlineImageAddonOptions();
        options.storageLimit = 1;
        expect(getInlineImageAddonOptions().storageLimit).toBe(64);
    });

    it("constructs the real addon shipped against xterm 6", () => {
        const addon = createInlineImageAddon(ImageAddon, true);
        expect(addon).not.toBeNull();
        addon?.dispose();
    });

    it("activates on xterm 6 and answers graphics capability queries", async () => {
        const terminal = new Terminal({ allowProposedApi: true });
        const addon = createInlineImageAddon(ImageAddon, true);
        expect(addon).not.toBeNull();
        terminal.loadAddon(addon);
        let response = "";
        terminal.onData(chunk => {
            response += chunk;
        });
        let resolveWritten!: () => void;
        const written = new Promise<void>(resolve => {
            resolveWritten = resolve;
        });
        terminal.write("\x1b[?1;2S", resolveWritten);
        await written;
        expect(response).toBe("\x1b[?1;0;256S");
        addon.dispose();
        terminal.dispose();
    });

    it("returns null when disabled or when construction fails", () => {
        expect(createInlineImageAddon(ImageAddon, false)).toBeNull();
        const broken: InlineImageAddonCtor = class {
            constructor() {
                throw new Error("no image support");
            }
            dispose(): void {}
        };
        expect(createInlineImageAddon(broken, true)).toBeNull();
    });
});
