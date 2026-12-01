// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import type { TspHost } from "./host";

/** Hosts by owning terminal block, for detached TSP page blocks. */
const hosts = new Map<string, TspHost>();

export function registerTspHost(blockId: string, host: TspHost): void {
	hosts.set(blockId, host);
}

export function unregisterTspHost(blockId: string, host: TspHost): void {
	if (hosts.get(blockId) === host) hosts.delete(blockId);
}

export function getTspHost(blockId: string | undefined): TspHost | undefined {
	return blockId === undefined ? undefined : hosts.get(blockId);
}
