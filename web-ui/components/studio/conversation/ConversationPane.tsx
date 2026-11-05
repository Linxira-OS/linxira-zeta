"use client";

/**
 * Ported from OMP Studio (MIT) — see THIRD-PARTY-NOTICES.txt.
 *
 * The pane keeps Studio's fade-through session switch (leaving → waiting →
 * settling → revealing) and its single tail writer. What it no longer keeps is
 * Studio's conversation engine: the snapshot comes from `useStudioConversation`,
 * which projects `useAgentSession` — Zeta's state machine — through
 * `adapters.ts`. There is no paging: the gateway returns a session's whole
 * active branch in one read, so "load earlier" has nothing to fetch.
 */

import { useEffect, useMemo, useReducer, useRef, type ComponentProps, type ReactNode, type RefObject } from "react";
import { Icon } from "@/components/studio/primitives/icons";
import { ActivityLine } from "./ActivityLine";
import { ConvoTranscript } from "./ConvoTranscript";
import { ConversationSkeleton } from "./ConversationSkeleton";
import { ConversationMinimap } from "./ConversationMinimap";
import {
  IDLE_CONVERSATION_SWITCH,
  nextConversationSwitch,
  SWITCH_SETTLE_FRAMES,
  switchPhaseMs,
  switchVeilLeaving,
  type ConversationSwitchPhase,
} from "./conversationSwitchPhase";
import { useConversationScroll } from "./useConversationScroll";
import { tailStreaming, type ConversationState, type TimelineRow, withCompactingRow } from "./conversationViewModel";
import type { ConversationSnapshot } from "./adapters";
import { PlanCreatedCard, type PlanCreatedLink } from "./PlanCreatedCard";
import { useConversationViewLease, type ConversationViewLeases } from "./conversationViews";

const EMPTY_SNAPSHOT: ConversationSnapshot = {
  state: {
    generation: 0,
    identity: null,
    items: [],
    liveMessages: {},
    liveTools: {},
    liveOrder: [],
    hasMoreBefore: false,
    hydrateStatus: "unavailable",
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

/** The screen painted before a switch, kept while it fades out. */
type PaintedBody = {
  readonly node: ReactNode;
  readonly rowCount: number;
  readonly identityKey: string;
  readonly pin: "top" | "bottom";
  readonly welcome: boolean;
  readonly rows: readonly TimelineRow[];
};

function prefersReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function ConversationPane({
  snapshot,
  onRestoreUserMessage,
  onBranchUserMessage,
  userRestoreDisabledReason,
  userBranchDisabledReason,
  onReviewChanges,
  scrollerRef: externalScrollerRef,
  welcome,
  activity,
  planLink,
  compacting,
  jumpToLatestSlot,
  onRetryTurn,
  retryTurnDisabledReason,
  viewLeases,
}: {
  snapshot?: ConversationSnapshot;
  onRestoreUserMessage?: (itemId: string, text: string) => void;
  onBranchUserMessage?: (itemId: string, text: string) => void;
  userRestoreDisabledReason?: string;
  userBranchDisabledReason?: string;
  onReviewChanges?: (turnId: string) => void;
  /** Shared scroller: the minimap and the workbench read the same element. */
  scrollerRef?: RefObject<HTMLElement | null>;
  /** New-conversation surface; replaces the empty transcript. */
  welcome?: ReactNode;
  /** Running activity line, derived by the shell; absent while idle. */
  activity?: ComponentProps<typeof ActivityLine>;
  /** Plan review entry card. */
  planLink?: PlanCreatedLink;
  /** Show the in-progress compaction divider. */
  compacting?: boolean;
  /** Expose the "jump to latest" affordance to the shell. */
  jumpToLatestSlot?: (slot: { readonly visible: boolean; readonly jumpToLatest: () => void }) => void;
  /** "Retry the last turn" on a chain tail that ended in error/abort. */
  onRetryTurn?: () => void;
  retryTurnDisabledReason?: string;
  /** Optional: report which conversation is on screen so the shell can bound streams. */
  viewLeases?: ConversationViewLeases;
}) {
  const localScrollerRef = useRef<HTMLElement | null>(null);
  const scrollerRef = externalScrollerRef ?? localScrollerRef;
  const effective = snapshot ?? EMPTY_SNAPSHOT;
  const { state, identityKey } = effective;
  const rows = effective.rows;
  const showWelcome = Boolean(welcome && rows.length === 0 && compacting !== true);
  const displayRows = withCompactingRow(rows, compacting === true, state.compacting?.action);
  /** Nothing belonging to this conversation is paintable yet. */
  const pending = !showWelcome && displayRows.length === 0
    && (state.hydrateStatus === "idle" || state.hydrateStatus === "loading");
  const paintable = !pending;
  const switchKey = state.identity?.sessionId ?? "";
  const reducedMotion = useMemo(() => prefersReducedMotion(), []);
  const painted = useRef<PaintedBody | null>(null);
  const [switchState, dispatchSwitch] = useReducer(nextConversationSwitch, IDLE_CONVERSATION_SWITCH);
  const canFade = painted.current !== null && !reducedMotion;
  if (switchKey !== switchState.key) {
    if (showWelcome && painted.current?.welcome === true) {
      dispatchSwitch({ type: "adopt", key: switchKey });
    } else {
      dispatchSwitch({ type: "identity", key: switchKey, paintable, canFade });
    }
  } else if (pending && (switchState.phase === "idle" || switchState.phase === "revealing")) {
    dispatchSwitch({ type: "pending", canFade });
  } else if (switchState.phase === "waiting" && paintable) {
    dispatchSwitch({ type: "paintable" });
  }
  const liveRowCount = displayRows.length + (activity === undefined ? 0 : 1);
  const streaming = tailStreaming(displayRows);
  const held = switchState.phase === "leaving" ? painted.current : null;
  useConversationViewLease(
    state.identity,
    scrollerRef,
    viewLeases,
    switchState.phase !== "waiting" && switchState.phase !== "settling",
  );
  const livePin = showWelcome ? "top" as const : "bottom" as const;
  const scroll = useConversationScroll({
    scrollerRef,
    identityKey: held?.identityKey ?? identityKey,
    itemCount: held?.rowCount ?? liveRowCount,
    loadingOlder: false,
    pin: held?.pin ?? livePin,
    contentKey: held?.identityKey ?? effective.followKey,
  });

  // Phase timers. `waiting` has no deadline: it waits for the read.
  useEffect(() => {
    const ms = switchPhaseMs(switchState.phase, reducedMotion);
    if (ms === null) return;
    const seq = switchState.seq;
    const paintableNow = paintable;
    const timer = window.setTimeout(() => dispatchSwitch({ type: "elapsed", seq, paintable: paintableNow }), ms);
    return () => window.clearTimeout(timer);
  }, [reducedMotion, switchState.phase, switchState.seq, paintable]);

  /* Mount the new transcript invisible for two frames so the virtual list can
     measure and stick to the tail before the reader sees it. */
  useEffect(() => {
    if (switchState.phase !== "settling") return;
    const seq = switchState.seq;
    if (typeof requestAnimationFrame !== "function") {
      dispatchSwitch({ type: "settled", seq });
      return;
    }
    let frameId: number | null = null;
    let remaining = SWITCH_SETTLE_FRAMES;
    const next = () => {
      remaining -= 1;
      if (remaining <= 0) {
        frameId = null;
        dispatchSwitch({ type: "settled", seq });
        return;
      }
      frameId = requestAnimationFrame(next);
    };
    frameId = requestAnimationFrame(next);
    return () => { if (frameId !== null) cancelAnimationFrame(frameId); };
  }, [switchState.phase, switchState.seq]);

  const liveBody: ReactNode = showWelcome ? (
    <>
      {welcome}
      {activity === undefined ? null : <ActivityLine {...activity} />}
    </>
  ) : (
    <>
      <StatusBanner state={state} />
      {displayRows.length === 0 ? (
        <>
          {welcome ?? <EmptyConversation state={state} />}
          {planLink === undefined || planLink.attachEvenWithoutPropose !== true ? null : (
            <PlanCreatedCard title={planLink.title ?? "Plan"} onOpen={planLink.onOpen} />
          )}
        </>
      ) : (
        <ConvoTranscript
          scrollerRef={scrollerRef}
          rows={displayRows}
          {...(onRestoreUserMessage === undefined ? {} : { onRestoreUserMessage })}
          {...(onBranchUserMessage === undefined ? {} : { onBranchUserMessage })}
          {...(userRestoreDisabledReason === undefined ? {} : { userRestoreDisabledReason })}
          {...(userBranchDisabledReason === undefined ? {} : { userBranchDisabledReason })}
          {...(onReviewChanges === undefined ? {} : { onReviewChanges })}
          {...(planLink === undefined ? {} : { planLink })}
          {...(onRetryTurn === undefined ? {} : { onRetryTurn })}
          {...(retryTurnDisabledReason === undefined ? {} : { retryTurnDisabledReason })}
        />
      )}
      {activity === undefined ? null : <ActivityLine {...activity} />}
    </>
  );
  const heldBody = switchState.phase === "leaving" ? painted.current : null;
  const keysChanging = switchKey !== switchState.key;
  if (paintable && switchState.phase !== "leaving" && !keysChanging) {
    painted.current = { node: liveBody, rowCount: liveRowCount, identityKey, welcome: showWelcome, pin: livePin, rows: displayRows };
  }
  const body = switchState.phase === "leaving" ? heldBody?.node ?? null : paintable ? liveBody : null;
  const minimapRows = showWelcome
    ? []
    : switchState.phase === "leaving"
      ? heldBody?.rows ?? []
      : paintable
        ? displayRows
        : [];
  const visualStreaming = switchState.phase === "leaving" ? tailStreaming(heldBody?.rows ?? []) : streaming;

  useEffect(() => {
    jumpToLatestSlot?.({ visible: scroll.hasNewContent, jumpToLatest: scroll.jumpToLatest });
  }, [jumpToLatestSlot, scroll.hasNewContent, scroll.jumpToLatest]);

  return (
    <>
      <main
        className="convo-scroll"
        id="convoScroll"
        ref={scrollerRef}
        tabIndex={-1}
        aria-label="对话内容"
        {...(visualStreaming ? { "data-live-stream": "1" } : {})}
        onScroll={scroll.onScroll}
      >
        <div
          className="convo-doc"
          id="convoDoc"
          role="log"
          aria-live="off"
          aria-relevant="additions"
          {...(switchState.phase === "waiting" || switchState.phase === "settling" ? { "aria-busy": true } : {})}
        >
          {switchState.veil ? <ConversationSkeleton {...(switchVeilLeaving(switchState) ? { leaving: true } : {})} /> : null}
          <div className="convo-body" data-phase={switchState.phase}>{body}</div>
        </div>
        <div className="sr-only" aria-live="polite">
          {latestAnnouncement(state, displayRows.length, switchState.phase)}
        </div>
      </main>
      <ConversationMinimap
        rows={minimapRows}
        scrollerRef={scrollerRef}
        busy={visualStreaming}
        onNavigateStart={scroll.detachFromLatest}
        onJumpToLatest={scroll.jumpToLatest}
      />
    </>
  );
}

function StatusBanner({ state }: { state: ConversationState }) {
  if (state.hydrateStatus === "error" && state.error) {
    return (
      <div className="convo-notice error" role="alert">
        加载失败：{state.error.message}
      </div>
    );
  }
  return null;
}

function EmptyConversation({ state }: { state: ConversationState }) {
  if (state.hydrateStatus === "unavailable") {
    return (
      <div className="empty" style={{ paddingTop: 72 }}>
        <Icon name="message" extra="lg" />
        <p>对话不可用</p>
        <p className="muted small">{state.unavailableReason ?? "当前会话无法提供 transcript。"}</p>
      </div>
    );
  }
  if (state.hydrateStatus === "error") {
    return (
      <div className="empty" style={{ paddingTop: 72 }}>
        <Icon name="alert" extra="lg" />
        <p>无法加载对话</p>
        <p className="muted small">{state.error?.message ?? "读取 transcript 失败。"}</p>
      </div>
    );
  }
  if (state.hydrateStatus === "loading" || state.hydrateStatus === "idle") return null;
  return (
    <div className="empty" style={{ paddingTop: 72 }}>
      <Icon name="message" extra="lg" />
      <p>开始一段对话</p>
      <p className="muted small">向当前会话发送消息后，真实 transcript 会显示在这里。</p>
    </div>
  );
}

function latestAnnouncement(state: ConversationState, rowCount: number, phase: ConversationSwitchPhase): string {
  if (phase === "waiting" || phase === "settling") return "正在加载对话";
  if (state.hydrateStatus === "unavailable") return state.unavailableReason ?? "";
  if (state.hydrateStatus === "error") return state.error?.message ?? "";
  const last = Object.values(state.liveMessages).at(-1);
  if (last?.aborted) return "回复已中止";
  return rowCount > 0 ? "" : "";
}
