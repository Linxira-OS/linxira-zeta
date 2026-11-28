// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { ZetaHomeUrl, zetaHomeBlockDef, zetaIdeBlockDef, zetaStatsBlockDef } from "./panel-shortcut-defs";

describe("ACP panel shortcuts", () => {
    it("opens zetaide as its own command block", () => {
        expect(zetaIdeBlockDef()).toEqual({
            meta: {
                view: "term",
                controller: "cmd",
                cmd: "zetaide",
                "cmd:shell": false,
            },
        });
    });

    it("opens the stats command without a shell", () => {
        expect(zetaStatsBlockDef()).toEqual({
            meta: {
                view: "term",
                controller: "cmd",
                cmd: "zetacode",
                "cmd:args": ["stats"],
                "cmd:shell": false,
            },
        });
    });

    it("uses the Zeta project home instead of the Terminal repository path", () => {
        expect(ZetaHomeUrl).toBe("https://linxira-os.github.io");
        expect(zetaHomeBlockDef()).toEqual({
            meta: { view: "web", url: ZetaHomeUrl },
        });
    });
});
