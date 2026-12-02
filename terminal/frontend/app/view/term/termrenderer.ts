// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

export type TermRendererKind = "webgl" | "dom";

/**
 * GPU policy for xterm:
 *
 * - The DOM renderer is the stable default. WebGL runs only when the user
 *   explicitly opts in with `term:disablewebgl: false` and the WebGL2 probe
 *   succeeds; absent/undefined/invalid settings, or a failed probe, keep DOM.
 * - Zeta never forces Chromium GPU flags (no `--ignore-gpu-blocklist`,
 *   `--enable-unsafe-webgpu`, `--disable-gpu-sandbox`, or similar). The
 *   browser decides whether WebGL is safe on the host GPU/driver.
 * - A WebGL context loss falls back to DOM for that terminal, and a terminal
 *   that fails to create a WebGL renderer also stays on DOM.
 */
export function resolveTermRenderer(webglSupported: boolean, useWebGl: unknown): TermRendererKind {
    return webglSupported && useWebGl === true ? "webgl" : "dom";
}
