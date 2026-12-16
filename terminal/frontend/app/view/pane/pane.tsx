// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { SubBlock } from "@/app/block/block";
import type { BlockNodeModel } from "@/app/block/blocktypes";
import { blockViewToIcon, blockViewToName } from "@/app/block/blockutil";
import { getBlockComponentModel } from "@/app/store/global";
import { globalStore } from "@/app/store/jotaiStore";
import type { TabModel } from "@/app/store/tab-model";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import * as WOS from "@/app/store/wos";
import { fireAndForget, makeIconClass } from "@/util/util";
import { SurfaceVisibilityContext } from "@/app/store/surface-visibility";
import { atom } from "jotai";
import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import { t, useI18n } from "../../../i18n";
import { uxCloseBlock } from "@/app/store/keymodel";
import { addPaneTab, getPaneActiveBlockId, removePaneTab } from "./pane-ops";
import "./pane.scss";

export class PaneViewModel implements ViewModel {
    blockId: string;
    nodeModel: BlockNodeModel;
    tabModel: TabModel;
    viewType = "pane";
    viewIcon = atom("table-columns");
    viewName = atom(() => t("pane.title"));
    viewComponent = PaneView;
    noHeader = atom(true);
    noPadding = atom(true);
    giveFocus?: () => boolean;

    constructor({ blockId, nodeModel, tabModel }: ViewModelInitType) {
        this.blockId = blockId;
        this.nodeModel = nodeModel;
        this.tabModel = tabModel;
    }
}

function paneTabLabel(block: Block | null | undefined): string {
    const meta = block?.meta;
    const explicit = meta?.["display:name"] || meta?.["frame:text"];
    if (typeof explicit === "string" && explicit.trim()) return explicit;
    const view = meta?.view ?? "";
    if (view === "term") {
        const cwd = meta?.["cmd:cwd"];
        if (typeof cwd === "string" && cwd.trim()) {
            const clean = cwd.replace(/[\\/]+$/, "");
            const parts = clean.split(/[\\/]/);
            const leaf = parts[parts.length - 1];
            if (leaf) return leaf;
        }
        return blockViewToName("term");
    }
    return blockViewToName(view);
}

const PaneTab = memo(
    ({
        childId,
        active,
        onSelect,
        onClose,
    }: {
        childId: string;
        active: boolean;
        onSelect: (id: string) => void;
        onClose: (id: string) => void;
    }) => {
        const { t } = useI18n();
        const [block] = WOS.useWaveObjectValue<Block>(WOS.makeORef("block", childId));
        const view = block?.meta?.view ?? "";
        const label = paneTabLabel(block);
        return (
            <div
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                title={label}
                className={`pane-tab ${active ? "pane-tab-active" : ""}`}
                onClick={() => onSelect(childId)}
                onMouseDown={(event) => {
                    if (event.button === 1) {
                        event.preventDefault();
                        onClose(childId);
                    }
                }}
                onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelect(childId);
                    }
                }}
            >
                <i className={`pane-tab-icon ${makeIconClass(blockViewToIcon(view), false)}`} />
                <span className="pane-tab-label">{label}</span>
                <button
                    type="button"
                    className="pane-tab-close"
                    aria-label={t("common.close")}
                    title={t("common.close")}
                    onClick={(event) => {
                        event.stopPropagation();
                        onClose(childId);
                    }}
                >
                    <i className="fa fa-xmark" />
                </button>
            </div>
        );
    }
);

PaneTab.displayName = "PaneTab";

const PaneTabPanel = memo(
    ({
        blockId,
        active,
        model,
        onClose,
    }: {
        blockId: string;
        active: boolean;
        model: PaneViewModel;
        onClose: (id: string) => void;
    }) => {
        const activeAtomRef = useRef(atom(active));
        const activeAtom = activeAtomRef.current;
        useEffect(() => {
            globalStore.set(activeAtom, active);
        }, [active, activeAtom]);
        const isFocusedAtom = useMemo(
            () => atom((get) => get(model.nodeModel.isFocused) && get(activeAtom)),
            [model, activeAtom]
        );
        const nodeModel = useMemo<BlockNodeModel>(
            () => ({
                blockId,
                isFocused: isFocusedAtom,
                isMagnified: model.nodeModel.isMagnified,
                focusNode: () => model.nodeModel.focusNode(),
                toggleMagnify: () => model.nodeModel.toggleMagnify(),
                onClose: () => onClose(blockId),
            }),
            [blockId, isFocusedAtom, model, onClose]
        );
        return (
            <div
                className={`pane-tab-panel ${active ? "" : "pane-tab-panel-inactive"}`}
                data-blockid={blockId}
                aria-hidden={!active}
            >
                <SurfaceVisibilityContext.Provider value={active}>
                    <SubBlock nodeModel={nodeModel} />
                </SurfaceVisibilityContext.Provider>
            </div>
        );
    }
);

PaneTabPanel.displayName = "PaneTabPanel";

const PaneView = memo(({ blockId, model }: ViewComponentProps<PaneViewModel>) => {
    const { t } = useI18n();
    const [paneBlock] = WOS.useWaveObjectValue<Block>(WOS.makeORef("block", blockId));
    const subIds = useMemo(() => paneBlock?.subblockids ?? [], [paneBlock?.subblockids]);
    const subIdsRef = useRef(subIds);
    subIdsRef.current = subIds;
    const activeId = getPaneActiveBlockId(paneBlock);

    const selectTab = useCallback(
        (id: string) => {
            if (!id || id === activeId) return;
            fireAndForget(() =>
                RpcApi.SetMetaCommand(TabRpcClient, {
                    oref: WOS.makeORef("block", blockId),
                    meta: { "pane:active": id },
                })
            );
            model.nodeModel.focusNode();
        },
        [activeId, blockId, model]
    );

    const closeTab = useCallback(
        (id: string) => {
            if (!id) return;
            if (subIdsRef.current.length <= 1) {
                uxCloseBlock(blockId);
                return;
            }
            fireAndForget(() => removePaneTab(blockId, id));
        },
        [blockId]
    );

    const addTab = useCallback(() => {
        fireAndForget(async () => {
            await addPaneTab(blockId, {
                meta: {
                    view: "term",
                    controller: "shell",
                },
            });
        });
    }, [blockId]);

    useEffect(() => {
        const giveFocus = () => {
            if (!activeId) return false;
            const bcm = getBlockComponentModel(activeId);
            if (bcm?.viewModel?.giveFocus?.()) return true;
            const panel = document.querySelector<HTMLElement>(`.pane-tab-panel[data-blockid="${activeId}"]`);
            panel?.focus({ preventScroll: true });
            return panel != null;
        };
        model.giveFocus = giveFocus;
        return () => {
            if (model.giveFocus === giveFocus) {
                model.giveFocus = undefined;
            }
        };
    }, [model, activeId]);

    return (
        <div className="pane-root">
            <div className="pane-tab-bar" role="tablist">
                {subIds.map((childId) => (
                    <PaneTab
                        key={childId}
                        childId={childId}
                        active={childId === activeId}
                        onSelect={selectTab}
                        onClose={closeTab}
                    />
                ))}
                <button
                    type="button"
                    className="pane-tab-add"
                    title={t("pane.newTab")}
                    aria-label={t("pane.newTab")}
                    onClick={addTab}
                >
                    <i className="fa fa-plus" />
                </button>
            </div>
            <div className="pane-tab-panels">
                {subIds.length === 0 ? (
                    <div className="pane-empty">{t("pane.empty")}</div>
                ) : (
                    subIds.map((childId) => (
                        <PaneTabPanel
                            key={childId}
                            blockId={childId}
                            active={childId === activeId}
                            model={model}
                            onClose={closeTab}
                        />
                    ))
                )}
            </div>
        </div>
    );
});

PaneView.displayName = "PaneView";

export { PaneView };
