// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { createBlock } from "@/app/store/global";
import { fireAndForget } from "@/util/util";
import { useI18n } from "../../i18n";
import { memo } from "react";
import { zetaHomeBlockDef, zetaIdeBlockDef, zetaStatsBlockDef } from "./panel-shortcut-defs";

/** Header shortcuts that open Zeta surfaces in their own blocks. */
export const PanelShortcuts = memo(() => {
    const { t } = useI18n();
    const open = (definition: BlockDef) => fireAndForget(() => createBlock(definition));

    return (
        <div className="flex items-center gap-1 flex-shrink-0">
            <button
                type="button"
                className="text-gray-400 hover:text-white cursor-pointer transition-colors p-1 rounded"
                title={t("ai.openIde")}
                aria-label={t("ai.openIde")}
                onClick={() => open(zetaIdeBlockDef())}
            >
                <i className="fa fa-code"></i>
            </button>
            <button
                type="button"
                className="text-gray-400 hover:text-white cursor-pointer transition-colors p-1 rounded"
                title={t("ai.openStats")}
                aria-label={t("ai.openStats")}
                onClick={() => open(zetaStatsBlockDef())}
            >
                <i className="fa fa-chart-line"></i>
            </button>
            <button
                type="button"
                className="text-gray-400 hover:text-white cursor-pointer transition-colors p-1 rounded"
                title={t("ai.openHome")}
                aria-label={t("ai.openHome")}
                onClick={() => open(zetaHomeBlockDef())}
            >
                <i className="fa fa-house"></i>
            </button>
        </div>
    );
});

PanelShortcuts.displayName = "PanelShortcuts";
