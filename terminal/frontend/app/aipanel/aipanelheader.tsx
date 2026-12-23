// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
// Zeta modification; see terminal/ZETA-MODIFICATIONS.md.

import { handleWaveAIContextMenu } from "@/app/aipanel/aipanel-contextmenu";
import { PanelShortcuts } from "@/app/aipanel/panel-shortcuts";
import { ZetaAIIcon } from "@/app/element/zeta-ai-icon";
import { memo } from "react";
import { useI18n } from "../../i18n";

export const AIPanelHeader = memo(() => {
    const { t } = useI18n();

    const handleKebabClick = (e: React.MouseEvent) => {
        handleWaveAIContextMenu(e, false);
    };

    const handleContextMenu = (e: React.MouseEvent) => {
        handleWaveAIContextMenu(e, false);
    };

    return (
        <div
            className="py-2 pl-3 pr-1 @xs:p-2 @xs:pl-4 border-b border-gray-600 flex items-center justify-between min-w-0"
            onContextMenu={handleContextMenu}
        >
            <h2 className="text-white text-sm @xs:text-lg font-semibold flex items-center gap-2 flex-shrink-0 whitespace-nowrap">
                <ZetaAIIcon className="w-4 h-4 text-accent" />
                Zeta Assistant
            </h2>

            <div className="flex items-center flex-shrink-0 whitespace-nowrap">
                <PanelShortcuts />

                <button
                    onClick={handleKebabClick}
                    className="text-gray-400 hover:text-white cursor-pointer transition-colors p-1 rounded flex-shrink-0 ml-2 focus:outline-none"
                    title={t("ai.moreOptions")}
                >
                    <i className="fa fa-ellipsis-vertical"></i>
                </button>
            </div>
        </div>
    );
});

AIPanelHeader.displayName = "AIPanelHeader";
