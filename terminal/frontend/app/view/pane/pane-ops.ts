// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { globalStore } from "@/app/store/jotaiStore";
import { ObjectService } from "@/app/store/services";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import * as WOS from "@/app/store/wos";
import { getLayoutModelForStaticTab, LayoutTreeActionType, newLayoutNode } from "@/layout/index";
import type { LayoutModel } from "@/layout/lib/layoutModel";
import type {
    LayoutNode,
    LayoutTreeReplaceNodeAction,
    LayoutTreeSplitHorizontalAction,
    LayoutTreeSplitVerticalAction,
} from "@/layout/lib/types";
import { atoms } from "@/app/store/global-atoms";

const PaneView = "pane";
const PaneMetaActive = "pane:active";

function blockORef(blockId: string): string {
    return WOS.makeORef("block", blockId);
}

function splitORefId(oref: string): string {
    const idx = oref?.indexOf(":") ?? -1;
    if (idx < 0) return "";
    return oref.substring(idx + 1);
}

function cachedBlock(blockId: string): Block | null {
    if (!blockId) return null;
    return globalStore.get(WOS.getWaveObjectAtom<Block>(blockORef(blockId))) ?? null;
}

export function getPaneActiveBlockId(block: Block | null | undefined): string | null {
    const subIds = block?.subblockids ?? [];
    if (subIds.length === 0) return null;
    const active = block?.meta?.["pane:active"];
    if (typeof active === "string" && subIds.includes(active)) return active;
    return subIds[0];
}

/**
 * Resolve the visible content block for a layout leaf. Pane blocks expose
 * their active tab; legacy or child blocks resolve to themselves.
 */
export function resolveActiveBlockId(blockId: string | null | undefined): string | null {
    let current = blockId;
    for (let depth = 0; depth < 4 && current; depth++) {
        const block = cachedBlock(current);
        if (block?.meta?.view !== PaneView) return current;
        const active = getPaneActiveBlockId(block);
        if (!active || active === current) return current;
        current = active;
    }
    return current ?? null;
}

export function findLeafForBlock(layoutModel: LayoutModel, blockId: string): LayoutNode | null {
    const root = layoutModel.treeState?.rootNode;
    if (!root) return null;
    const visit = (node: LayoutNode): LayoutNode | null => {
        if (!node.children?.length) {
            const leafBlockId = node.data?.blockId;
            if (!leafBlockId) return null;
            if (leafBlockId === blockId) return node;
            const leafBlock = cachedBlock(leafBlockId);
            if (leafBlock?.meta?.view === PaneView && (leafBlock.subblockids ?? []).includes(blockId)) {
                return node;
            }
            return null;
        }
        for (const child of node.children) {
            const found = visit(child);
            if (found) return found;
        }
        return null;
    };
    return visit(root);
}

const conversionPromises = new Map<string, Promise<string>>();

/**
 * Ensure a layout leaf points to a Pane container. Legacy single-block leaves
 * are converted in place (new node id, same size, focus preserved), and
 * concurrent callers share one conversion promise.
 */
export async function ensurePaneForLeaf(layoutModel: LayoutModel, leaf: LayoutNode): Promise<string> {
    const originalBlockId = leaf?.data?.blockId;
    if (!originalBlockId) return null;
    let block = cachedBlock(originalBlockId);
    if (!block) {
        block = await WOS.loadAndPinWaveObject<Block>(blockORef(originalBlockId));
    }
    if (block?.meta?.view === PaneView) return originalBlockId;

    const existing = conversionPromises.get(originalBlockId);
    if (existing) return existing;

    const conversion = (async () => {
        const tabId = globalStore.get(atoms.staticTabId);
        const paneId = await RpcApi.ConvertBlockToPaneCommand(TabRpcClient, {
            tabid: tabId,
            blockid: originalBlockId,
        });
        if (!paneId) throw new Error("pane conversion returned an empty block id");
        if (paneId !== originalBlockId) {
            const currentLeaf = layoutModel.getNodeByBlockId(originalBlockId);
            if (currentLeaf) {
                const wasFocused = globalStore.get(layoutModel.focusedNode)?.id === currentLeaf.id;
                const replacement = newLayoutNode(undefined, undefined, undefined, { blockId: paneId });
                const action: LayoutTreeReplaceNodeAction = {
                    type: LayoutTreeActionType.ReplaceNode,
                    targetNodeId: currentLeaf.id,
                    newNode: replacement,
                    focused: wasFocused,
                };
                layoutModel.treeReducer(action);
            }
        }
        return paneId;
    })();

    conversionPromises.set(originalBlockId, conversion);
    try {
        return await conversion;
    } finally {
        conversionPromises.delete(originalBlockId);
    }
}

export async function addPaneTab(paneBlockId: string, blockDef: BlockDef): Promise<string> {
    const oref = await RpcApi.CreateSubBlockCommand(TabRpcClient, {
        parentblockid: paneBlockId,
        blockdef: blockDef,
    });
    const childId = splitORefId(oref);
    if (!childId) throw new Error("subblock creation returned an invalid block reference");
    await RpcApi.SetMetaCommand(TabRpcClient, {
        oref: blockORef(paneBlockId),
        meta: { [PaneMetaActive]: childId },
    });
    return childId;
}

export async function removePaneTab(paneBlockId: string, childId: string): Promise<void> {
    const paneBlock = cachedBlock(paneBlockId);
    const subIds = paneBlock?.subblockids ?? [];
    if (subIds.includes(childId) && subIds.length > 1) {
        const active = getPaneActiveBlockId(paneBlock);
        if (active === childId) {
            const index = subIds.indexOf(childId);
            const nextId = subIds[index + 1] ?? subIds[index - 1];
            if (nextId) {
                await RpcApi.SetMetaCommand(TabRpcClient, {
                    oref: blockORef(paneBlockId),
                    meta: { [PaneMetaActive]: nextId },
                });
            }
        }
    }
    await RpcApi.DeleteSubBlockCommand(TabRpcClient, { blockid: childId });
}

export async function createPaneWithTab(blockDef: BlockDef, rtOpts: RuntimeOpts): Promise<{ paneId: string; childId: string }> {
    const paneId = await ObjectService.CreateBlock({ meta: { view: PaneView } }, rtOpts);
    const childId = await addPaneTab(paneId, blockDef);
    return { paneId, childId };
}

export async function openBlockInFocusedPane(layoutModel: LayoutModel, blockDef: BlockDef): Promise<string> {
    if (globalStore.get(layoutModel.ephemeralNode)) return null;
    const focusedNode = globalStore.get(layoutModel.focusedNode);
    if (!focusedNode) return null;
    const paneId = await ensurePaneForLeaf(layoutModel, focusedNode);
    await addPaneTab(paneId, blockDef);
    const paneNode = layoutModel.getNodeByBlockId(paneId);
    if (paneNode) {
        layoutModel.focusNode(paneNode.id);
    }
    return paneId;
}

export async function openBlockInSplitPane(
    layoutModel: LayoutModel,
    blockDef: BlockDef,
    targetBlockId: string,
    position: "before" | "after",
    direction: "horizontal" | "vertical"
): Promise<string> {
    const leaf = findLeafForBlock(layoutModel, targetBlockId);
    if (!leaf) {
        throw new Error(`target leaf not found for blockId: ${targetBlockId}`);
    }
    const paneId = await ensurePaneForLeaf(layoutModel, leaf);
    const targetNode = layoutModel.getNodeByBlockId(paneId) ?? findLeafForBlock(layoutModel, paneId);
    if (!targetNode) {
        throw new Error(`target pane node not found for blockId: ${paneId}`);
    }
    const rtOpts: RuntimeOpts = { termsize: { rows: 25, cols: 80 } };
    const { paneId: newPaneId } = await createPaneWithTab(blockDef, rtOpts);
    const newNode = newLayoutNode(undefined, undefined, undefined, { blockId: newPaneId });
    if (direction === "horizontal") {
        const action: LayoutTreeSplitHorizontalAction = {
            type: LayoutTreeActionType.SplitHorizontal,
            targetNodeId: targetNode.id,
            newNode,
            position,
            focused: true,
        };
        layoutModel.treeReducer(action);
    } else {
        const action: LayoutTreeSplitVerticalAction = {
            type: LayoutTreeActionType.SplitVertical,
            targetNodeId: targetNode.id,
            newNode,
            position,
            focused: true,
        };
        layoutModel.treeReducer(action);
    }
    return newPaneId;
}

export function getStaticLayoutModel(): LayoutModel {
    return getLayoutModelForStaticTab();
}
