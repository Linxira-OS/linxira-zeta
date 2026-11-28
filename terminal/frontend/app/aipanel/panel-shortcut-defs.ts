// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Quick-launch block definitions for the ACP panel header. These are pure so
// their commands/URLs stay testable without an Electron window.

/** Zeta project home, not the Terminal-only repository path. */
export const ZetaHomeUrl = "https://linxira-os.github.io";

/** Start `zetaide` in its own terminal block. */
export function zetaIdeBlockDef(): BlockDef {
    return {
        meta: {
            view: "term",
            controller: "cmd",
            cmd: "zetaide",
            "cmd:shell": false,
        },
    };
}

/** Open the local stats dashboard command in its own terminal block. */
export function zetaStatsBlockDef(): BlockDef {
    return {
        meta: {
            view: "term",
            controller: "cmd",
            cmd: "zetacode",
            "cmd:args": ["stats"],
            "cmd:shell": false,
        },
    };
}

/** Open the Zeta project home in the right-side web block. */
export function zetaHomeBlockDef(url: string = ZetaHomeUrl): BlockDef {
    return {
        meta: {
            view: "web",
            url,
        },
    };
}
