"use client";

/**
 * Ported from OMP Studio (MIT) — see THIRD-PARTY-NOTICES.txt.
 *
 * Tracks which conversations are actually on screen. Studio reported this to
 * its Electron host so only visible conversations kept a live stream. Zeta has
 * the same constraint — browsers cap same-origin connections at six under
 * HTTP/1.1, and `useAgentSession` takes a `streamActive` flag for exactly this
 * — so the report is a callback the shell supplies instead of a host bridge.
 */

import { useEffect, type RefObject } from "react";
import type { ConversationIdentity } from "./conversationViewModel";

export type ConversationViewState = {
  readonly runtimeEpoch: number;
  readonly visibleSessionIds: readonly string[];
  readonly blockedSessionIds?: readonly string[];
};

export class ConversationViewLeases {
  readonly #leases = new Map<object, { epoch: number; id: string }>();
  readonly #blockers = new Map<object, { epoch: number; id: string }>();
  #ownerKnown = false;
  #epoch: number | undefined;
  #scheduled = false;
  constructor(readonly report: (state: ConversationViewState) => void) {}
  setEpoch(epoch: number | undefined): void { this.#epoch = epoch; this.#schedule(); }
  acquire(epoch: number, id: string): () => void {
    const token = {};
    this.#leases.set(token, { epoch, id }); this.#schedule();
    return () => { this.#leases.delete(token); this.#schedule(); };
  }
  setOwnerKnown(): void { this.#ownerKnown = true; this.#schedule(); }
  block(epoch: number, id: string): () => void {
    const token = {}; this.#blockers.set(token, { epoch, id }); this.#schedule();
    return () => { this.#blockers.delete(token); this.#schedule(); };
  }
  #schedule(): void {
    if (this.#scheduled) return;
    this.#scheduled = true;
    queueMicrotask(() => {
      this.#scheduled = false;
      const epoch = this.#epoch;
      if (epoch === undefined) return;
      const ids = [...new Set([...this.#leases.values()].filter((lease) => lease.epoch === epoch).map((lease) => lease.id))];
      const blocked = [...new Set([...this.#blockers.values()].filter(lease => lease.epoch === epoch).map(lease => lease.id))];
      if (ids.length <= 8 && blocked.length <= 8) {
        this.report({ runtimeEpoch: epoch, visibleSessionIds: ids, ...(this.#ownerKnown ? { blockedSessionIds: blocked } : {}) });
      }
    });
  }
}

/**
 * Create one reporter for the whole shell. The caller reuses it across
 * conversations; each pane registers its own lease through the hook below.
 */
export function createConversationViewLeases(report: (state: ConversationViewState) => void): ConversationViewLeases {
  return new ConversationViewLeases(report);
}

export function useConversationViewLease(
  identity: ConversationIdentity | null,
  host: RefObject<HTMLElement | null>,
  leases: ConversationViewLeases | undefined,
  enabled = true,
): void {
  const epoch = identity?.runtimeEpoch, id = identity?.sessionId;
  useEffect(() => {
    if (leases === undefined || !enabled || epoch === undefined || id === undefined || host.current === null) return;
    let release: (() => void) | undefined;
    const update = (visible: boolean) => {
      if (visible && release === undefined) release = leases.acquire(Number(epoch), id);
      if (!visible) { release?.(); release = undefined; }
    };
    if (typeof IntersectionObserver === "undefined") update(true);
    const observer = typeof IntersectionObserver === "undefined" ? undefined : new IntersectionObserver((entries) => update(entries.some((entry) => entry.isIntersecting)));
    observer?.observe(host.current);
    return () => { observer?.disconnect(); release?.(); };
  }, [epoch, id, enabled, host, leases]);
}
