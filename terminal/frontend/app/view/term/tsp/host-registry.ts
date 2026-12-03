// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import type { TspHost } from "./host";

/** Hosts by owning terminal block, for detached TSP page blocks. */
const hosts = new Map<string, TspHost>();
const listeners = new Set<() => void>();

function changed(): void {
	for (const listener of listeners) listener();
}

/** Notifies when a terminal host registers or leaves, so restored splits can bind late. */
export function subscribeTspHosts(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function registerTspHost(blockId: string, host: TspHost): void {
	hosts.set(blockId, host);
	changed();
}

export function unregisterTspHost(blockId: string, host: TspHost): void {
	if (hosts.get(blockId) !== host) return;
	hosts.delete(blockId);
	changed();
}

export function getTspHost(blockId: string | undefined): TspHost | undefined {
	return blockId === undefined ? undefined : hosts.get(blockId);
}
