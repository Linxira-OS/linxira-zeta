// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import type { IImageAddonOptions } from "@xterm/addon-image";

export interface InlineImageAddon {
    dispose(): void;
}

export type InlineImageAddonCtor = new (options?: IImageAddonOptions) => InlineImageAddon;

/**
 * Limits for the upstream image addon. They are deliberately explicit so a
 * terminal cannot be made to allocate arbitrary memory from PTY output.
 *
 * Compatibility: `@xterm/addon-image` 0.9.0 still activates against xterm 6.0
 * (it registers its DCS/OSC handlers and uses the private core services that
 * remain present). The focused test loads the real addon into a real Terminal
 * and checks the XTSMGRAPHICS reply.
 *
 * `enableSizeReports` stays false: the addon would otherwise intercept CSI 14 t,
 * CSI 16 t and CSI 18 t and change window-report behaviour for every program.
 * Inline image rendering does not require those reports.
 */
const BASE_IMAGE_ADDON_OPTIONS: Readonly<IImageAddonOptions> = Object.freeze({
    enableSizeReports: false,
    pixelLimit: 16_777_216, // 4096 x 4096 RGBA pixels per image
    storageLimit: 64, // MB held by the addon's FIFO image cache
    showPlaceholder: true,
    sixelSupport: true,
    sixelScrolling: true,
    sixelPaletteLimit: 256,
    sixelSizeLimit: 25_000_000,
    iipSupport: true,
    iipSizeLimit: 20_000_000,
});

/** A fresh options object; the addon receives and may retain it. */
export function getInlineImageAddonOptions(overrides?: Partial<IImageAddonOptions>): IImageAddonOptions {
    return { ...BASE_IMAGE_ADDON_OPTIONS, ...overrides };
}

/**
 * Reads a user-provided on/off value. Absent or unrecognised values keep the
 * feature enabled; only an explicit false/0/off disables it.
 */
export function resolveInlineImagesEnabled(value: unknown): boolean {
    if (value === false || value === 0) {
        return false;
    }
    if (typeof value === "string") {
        const normalized = value.trim().toLowerCase();
        return !(
            normalized === "false" ||
            normalized === "0" ||
            normalized === "off" ||
            normalized === "no" ||
            normalized === "disabled"
        );
    }
    return true;
}

/**
 * Constructs the addon without letting a broken/incompatible package take the
 * terminal down. The caller still has to load the returned addon and catch
 * load-time failures (the addon registers parser hooks on `activate`).
 */
export function createInlineImageAddon<T extends InlineImageAddon>(
    ctor: new (options?: IImageAddonOptions) => T,
    enabled: boolean,
    overrides?: Partial<IImageAddonOptions>,
): T | null {
    if (!enabled) {
        return null;
    }
    try {
        return new ctor(getInlineImageAddonOptions(overrides));
    } catch {
        return null;
    }
}
