"use client";

/**
 * Zeta transcript → Studio render model.
 *
 * `useAgentSession` stays the state machine: it owns the session read, the SSE
 * stream, optimistic rows and the abort/compact lifecycle. This hook only
 * projects what it publishes into the shapes the ported transcript renders and
 * memoizes the projection, so a rerender caused by something else (composer
 * typing, tab switch) does not rebuild every row.
 */

import { useMemo } from "react";
import type { AgentMessage, SessionTreeNode } from "@/lib/types";
import type { ConversationSnapshot } from "./adapters";
import { buildConversationSnapshot } from "./adapters";
import type { HydrateStatus } from "./conversationViewModel";

/** The subset of `useAgentSession`'s result this hook reads. */
export interface AgentSessionTranscriptSource {
  readonly data: { readonly sessionId: string; readonly tree: readonly SessionTreeNode[]; readonly leafId: string | null } | null;
  readonly messages: readonly AgentMessage[];
  readonly entryIds: readonly string[];
  readonly activeLeafId: string | null;
  readonly streamState: { readonly isStreaming: boolean; readonly streamingMessage: Partial<AgentMessage> | null };
  readonly isCompacting: boolean;
  readonly loading: boolean;
  readonly error: string | null;
}

function hydrateStatusOf(source: AgentSessionTranscriptSource): Pick<ConversationSnapshot["state"], "hydrateStatus" | "error" | "unavailableReason"> {
  if (source.error !== null) return { hydrateStatus: "error" as HydrateStatus, error: { code: "load_failed", message: source.error } };
  if (source.data === null) {
    return source.loading
      ? { hydrateStatus: "loading" as HydrateStatus }
      : { hydrateStatus: "unavailable" as HydrateStatus, unavailableReason: "当前没有活动会话。" };
  }
  if (source.loading) return { hydrateStatus: "loading" as HydrateStatus };
  return { hydrateStatus: "ready" as HydrateStatus };
}

/**
 * Project the live session into rows.
 *
 * Deliberately keyed on the message array *identities*: `useAgentSession`
 * replaces the array on every stream frame, and an unchanged array means
 * nothing in the transcript moved.
 */
export function useStudioConversation(source: AgentSessionTranscriptSource): ConversationSnapshot {
  const { data, messages, entryIds, activeLeafId, streamState, isCompacting, loading, error } = source;
  const tree = data?.tree;
  const sessionId = data?.sessionId ?? "";
  return useMemo(() => {
    const snapshot = buildConversationSnapshot({
      sessionId,
      messages,
      entryIds,
      ...(tree === undefined ? {} : { tree }),
      leafId: activeLeafId ?? data?.leafId ?? null,
      streamingMessage: streamState.streamingMessage ?? null,
      isStreaming: streamState.isStreaming,
      isCompacting,
    });
    return { ...snapshot, state: { ...snapshot.state, ...hydrateStatusOf({ data, messages, entryIds, activeLeafId, streamState, isCompacting, loading, error }) } };
  }, [sessionId, messages, entryIds, tree, activeLeafId, streamState, isCompacting, loading, error, data]);
}

/**
 * Empty snapshot for a surface with no session yet (first run, before a project
 * is picked). The pane renders its welcome slot instead of a fake transcript.
 */
export function emptyStudioConversation(reason: string): ConversationSnapshot {
  return {
    state: {
      generation: 0,
      identity: null,
      items: [],
      liveMessages: {},
      liveTools: {},
      liveOrder: [],
      hasMoreBefore: false,
      hydrateStatus: "unavailable",
      unavailableReason: reason,
      pendingUsers: [],
      resyncRequired: false,
      lastTurnInterrupted: false,
      userDisplays: {},
      openTurnItems: {},
    },
    rows: [],
    identityKey: "",
    followKey: "",
  };
}
