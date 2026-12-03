// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { atom, useAtomValue, type Atom } from "jotai";
import type { BlockNodeModel } from "@/app/block/blocktypes";
import { t, useI18n } from "../../../i18n";
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef } from "react";
import type { TspSurfaceSnapshot } from "../term/tsp/host";
import { getTspHost, subscribeTspHosts } from "../term/tsp/host-registry";
import { toTspDocument, useTspHostSnapshot } from "../term/tsp/mount";
import { TspSurface } from "../term/tsp/renderer";

export class TspViewModel implements ViewModel {
	readonly viewType = "tsp";
	readonly viewIcon = atom("layer-group");
	readonly viewName = atom(() => t("tsp.page"));
	readonly blockAtom: Atom<Block>;
	readonly focusedAtom: BlockNodeModel["isFocused"];
	readonly viewComponent = TspDetachedView as ViewComponent;
	readonly closePane: () => void;
	/** Set by the mounted view: focuses the page it renders. */
	focusSurface?: () => boolean;

	constructor({ blockId, nodeModel, waveEnv }: ViewModelInitType) {
		this.focusedAtom = nodeModel.isFocused;
		this.closePane = nodeModel.onClose;
		this.blockAtom = waveEnv.wos.getWaveObjectAtom<Block>(`block:${blockId}`);
	}

	giveFocus(): boolean {
		return this.focusSurface?.() ?? false;
	}
}

export function TspDetachedView({ model, blockId }: { model: TspViewModel; blockId: string }) {
	const { t: tt } = useI18n();
	const focused = useAtomValue(model.focusedAtom);
	const block = useAtomValue(model.blockAtom) as Block | undefined;
	const hostBlockId = block?.meta?.["tsp:host"] as string | undefined;
	const surfaceId = block?.meta?.["tsp:surface"] as string | undefined;
	// The owning terminal's host may register after this block first renders.
	const [, refreshHost] = useReducer((value: number) => value + 1, 0);
	useEffect(() => subscribeTspHosts(refreshHost), []);
	const host = getTspHost(hostBlockId);
	const snapshot = useTspHostSnapshot(host);
	const everLive = useRef(false);
	const rootRef = useRef<HTMLDivElement>(null);
	const surface: TspSurfaceSnapshot | undefined = snapshot?.surfaces.find(item => item.id === surfaceId);
	const live = surface !== undefined && !surface.kept;
	const owner = snapshot?.detached?.get(surfaceId ?? "");
	const blocked = owner !== undefined && owner !== blockId;
	useLayoutEffect(() => {
		if (live) everLive.current = true;
	}, [live]);
	useLayoutEffect(() => {
		if (blocked || !host || !surfaceId || !live) return;
		if (!host.attachPagePane(surfaceId, blockId)) return;
		return () => host.releasePagePane(surfaceId, blockId);
	}, [blocked, host, surfaceId, blockId, live]);
	useLayoutEffect(() => {
		model.focusSurface = () => {
			const target = rootRef.current?.querySelector<HTMLElement>(".tsp-surface");
			if (!target) return false;
			target.focus({ preventScroll: true });
			return true;
		};
		return () => {
			model.focusSurface = undefined;
		};
	}, [model]);

	const doc = useMemo(() => (surface ? toTspDocument(surface) : null), [surface]);
	useEffect(() => {
		// A restored split mounts before the guest reopens its page: only a page
		// that was live in this pane and then closed dismisses the split.
		if (host && surfaceId && everLive.current && !live) model.closePane();
	}, [host, surfaceId, live, model]);

	if (!hostBlockId || !host || !surface || !doc || owner !== blockId) {
		return (
			<div className="tsp-detached-empty" ref={rootRef}>
				{tt(hostBlockId ? "tsp.pageClosed" : "tsp.pageUnbound")}
			</div>
		);
	}

	return (
		<div className="tsp-detached" ref={rootRef}>
			<TspSurface
				key={surface.id}
				doc={doc}
				blobs={host.getBlobs()}
				features={snapshot?.features}
				focusedId={surface.focusedId}
				focusEnabled={focused}
				interactive
				pasteToField={surface.listen !== false && host.supportsSurfaceInput()}
				onKeySequence={surface.listen === false ? undefined : seq => host.sendKey(surface.id, seq)}
				onEvent={event => {
					if (surface.listen !== false && event.ev !== "editor") host.sendEvent({ ...event, sf: surface.id });
				}}
				font={surface.font}
				styles={surface.styles}
				closable={surface.closable}
				onClose={() => host.closeSurface(surface.id)}
			/>
		</div>
	);
}
