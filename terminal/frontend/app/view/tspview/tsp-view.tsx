// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { atom, useAtomValue, type Atom } from "jotai";
import { useEffect, useMemo, useState } from "react";
import type { TspHost, TspHostSnapshot, TspSurfaceSnapshot } from "../term/tsp/host";
import { getTspHost } from "../term/tsp/host-registry";
import { toTspDocument } from "../term/tsp/mount";
import { TspSurface } from "../term/tsp/renderer";

export class TspViewModel implements ViewModel {
	readonly viewType = "tsp";
	readonly viewIcon = atom("layer-group");
	readonly viewName = atom("TSP page");
	readonly blockAtom: Atom<Block>;
	readonly viewComponent = TspDetachedView as ViewComponent;

	constructor({ blockId, waveEnv }: ViewModelInitType) {
		this.blockAtom = waveEnv.wos.getWaveObjectAtom<Block>(`block:${blockId}`);
	}
}

function TspDetachedView({ model }: { model: TspViewModel }) {
	const block = useAtomValue(model.blockAtom) as Block | undefined;
	const hostBlockId = block?.meta?.["tsp:host"] as string | undefined;
	const surfaceId = block?.meta?.["tsp:surface"] as string | undefined;
	const host: TspHost | undefined = getTspHost(hostBlockId);
	const [snapshot, setSnapshot] = useState<TspHostSnapshot | null>(host?.getSnapshot() ?? null);

	useEffect(() => {
		if (!host) {
			setSnapshot(null);
			return;
		}
		setSnapshot(host.getSnapshot());
		return host.subscribe(setSnapshot);
	}, [host]);

	const surface: TspSurfaceSnapshot | undefined = snapshot?.surfaces.find(item => item.id === surfaceId);
	const doc = useMemo(() => (surface ? toTspDocument(surface) : null), [surface]);

	if (!hostBlockId || !host || !surface || !doc) {
		return (
			<div className="tsp-detached-empty">
				{hostBlockId ? "The detached TSP surface is no longer open." : "This TSP page has no host binding."}
			</div>
		);
	}

	return (
		<div className="tsp-detached">
			<TspSurface
				doc={doc}
				blobs={host.getBlobs()}
				features={snapshot?.features}
				onEvent={event => {
					if (surface.listen === false) return;
					host.sendEvent({ ...event, sf: surface.id });
				}}
				font={surface.font}
				styles={surface.styles}
				closable={surface.closable}
				onClose={() => host.closeSurface(surface.id)}
			/>
		</div>
	);
}
