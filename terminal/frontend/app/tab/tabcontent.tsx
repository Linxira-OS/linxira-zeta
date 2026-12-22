// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
// Zeta modification; see terminal/ZETA-MODIFICATIONS.md.

import { Block } from "@/app/block/block";
import { useI18n } from "../../i18n";
import { CenteredDiv } from "@/element/quickelems";
import { ContentRenderer, getLayoutModelForStaticTab, NodeModel, PreviewRenderer, TileLayout } from "@/layout/index";
import { TileLayoutContents } from "@/layout/lib/types";
import { atoms, getApi } from "@/store/global";
import * as services from "@/store/services";
import * as WOS from "@/store/wos";
import { ensurePaneForLeaf } from "@/app/view/pane/pane-ops";
import { fireAndForget } from "@/util/util";
import { atom, useAtomValue } from "jotai";
import * as React from "react";
import { useEffect, useMemo } from "react";

const tileGapSizeAtom = atom((get) => {
    const settings = get(atoms.settingsAtom);
    return settings["window:tilegapsize"];
});

const TabContent = React.memo(({ tabId, noTopPadding }: { tabId: string; noTopPadding?: boolean }) => {
    const { t } = useI18n();
    const oref = useMemo(() => WOS.makeORef("tab", tabId), [tabId]);
    const loadingAtom = useMemo(() => WOS.getWaveObjectLoadingAtom(oref), [oref]);
    const tabLoading = useAtomValue(loadingAtom);
    const tabAtom = useMemo(() => WOS.getWaveObjectAtom<Tab>(oref), [oref]);
    const tabData = useAtomValue(tabAtom);
    const tileGapSize = useAtomValue(tileGapSizeAtom);
    const layoutModel = getLayoutModelForStaticTab();
    const leafs = useAtomValue(layoutModel.leafs);

    useEffect(() => {
        let cancelled = false;
        const migrate = async () => {
            for (const leaf of leafs ?? []) {
                if (cancelled) return;
                const blockId = leaf?.data?.blockId;
                if (!blockId) continue;
                const block = await WOS.loadAndPinWaveObject<Block>(WOS.makeORef("block", blockId));
                if (cancelled) return;
                if (block && block.meta?.view !== "pane") {
                    await ensurePaneForLeaf(layoutModel, leaf);
                }
            }
        };
        fireAndForget(migrate);
        return () => {
            cancelled = true;
        };
    }, [leafs, layoutModel]);

    const tileLayoutContents = useMemo(() => {
        const renderContent: ContentRenderer = (nodeModel: NodeModel) => {
            return <Block key={nodeModel.blockId} nodeModel={nodeModel} preview={false} />;
        };

        const renderPreview: PreviewRenderer = (nodeModel: NodeModel) => {
            return <Block key={nodeModel.blockId} nodeModel={nodeModel} preview={true} />;
        };

        function onNodeDelete(data: TabLayoutData) {
            return services.ObjectService.DeleteBlock(data.blockId);
        }

        return {
            renderContent,
            renderPreview,
            tabId,
            onNodeDelete,
            gapSizePx: tileGapSize,
        } as TileLayoutContents;
    }, [tabId, tileGapSize]);

    let innerContent;

    if (tabLoading) {
        innerContent = <CenteredDiv>{t("tab.loading")}</CenteredDiv>;
    } else if (!tabData) {
        innerContent = <CenteredDiv>{t("tab.notFound")}</CenteredDiv>;
    } else if (tabData?.blockids?.length == 0) {
        innerContent = null;
    } else {
        innerContent = (
            <TileLayout
                key={tabId}
                contents={tileLayoutContents}
                tabAtom={tabAtom}
                getCursorPoint={getApi().getCursorPoint}
            />
        );
    }

    return (
        <div className={`flex flex-row flex-grow min-h-0 w-full items-center justify-center overflow-hidden relative ${noTopPadding ? "" : "pt-[3px]"} pr-[3px]`}>
            {innerContent}
        </div>
    );
});

export { TabContent };
