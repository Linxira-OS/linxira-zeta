// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { resolveTermRenderer } from "./termrenderer";

describe("resolveTermRenderer", () => {
    it("uses WebGL only when the user explicitly opts in and the probe succeeds", () => {
        expect(resolveTermRenderer(true, true)).toBe("webgl");
    });

    it("keeps the DOM renderer by default", () => {
        expect(resolveTermRenderer(true, undefined)).toBe("dom");
        expect(resolveTermRenderer(true, false)).toBe("dom");
        expect(resolveTermRenderer(true, "true")).toBe("dom");
        expect(resolveTermRenderer(true, 1)).toBe("dom");
    });

    it("keeps DOM when WebGL2 is unavailable even with an opt-in", () => {
        expect(resolveTermRenderer(false, true)).toBe("dom");
    });
});
