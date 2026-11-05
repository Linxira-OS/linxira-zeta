/**
 * Zeta → Studio view model.
 *
 * The ported transcript renders `TimelineRow[]`, which is projected from a
 * `ConversationState` of protocol items. Zeta's state machine is
 * `useAgentSession`: it owns the session read, the SSE stream and the optimistic
 * user row. This module is the one place that turns its `AgentMessage[]` /
 * `SessionTreeNode[]` into protocol items, so every ported component keeps
 * rendering the shapes it was written against and no second state machine is
 * introduced.
 *
 * Mapping rules (Zeta message → protocol item):
 *   user                 → message{role:"user"}
 *   assistant            → message{role:"assistant"} with text/thinking/toolCall
 *   toolResult (matched) → toolResult block appended to the call's assistant item
 *   bashExecution        → message{role:"assistant"} with a synthetic `bash`
 *                          toolCall + toolResult pair (Zeta has no bash item kind)
 *   custom (display)     → message{role:"system"}
 *   compaction entry     → compaction item
 *   anything else        → dropped, exactly like Studio's own mapping table
 */

import type { AgentMessage, AssistantContentBlock, SessionEntry, SessionTreeNode } from "@/lib/types";
import type {
  ConversationContentBlock,
  ConversationItem,
  ConversationMessageItem,
  JsonValue,
} from "@/lib/studio-protocol/contract";
import { projectContentBlocks, projectEntries, projectMessageItem } from "@/lib/studio-client/events";
import type {
  ConversationIdentity,
  ConversationState,
  LiveBlock,
  LiveMessage,
  LiveTool,
  ToolStatus,
} from "./conversationViewModel";
import { buildTimeline, type TimelineRow } from "./conversationViewModel";
import { conversationFollowKey } from "./useConversationScroll";

/** What the adapter needs from `useAgentSession`. */
export interface TranscriptInput {
  readonly sessionId: string;
  readonly messages: readonly AgentMessage[];
  /** Session entry id per message, parallel to `messages`. */
  readonly entryIds: readonly string[];
  readonly tree?: readonly SessionTreeNode[];
  readonly leafId?: string | null;
  /** Partial assistant message while a turn streams, if the hook exposes one. */
  readonly streamingMessage?: Partial<AgentMessage> | null;
  readonly isStreaming?: boolean;
  readonly isCompacting?: boolean;
  readonly cwd?: string | null;
}

/** A transcript projection: the rows the pane renders plus its identity. */
export interface ConversationSnapshot {
  readonly state: ConversationState;
  readonly rows: readonly TimelineRow[];
  readonly identityKey: string;
  readonly followKey: string;
}

function isoFromTimestamp(timestamp: number | undefined, fallbackIndex: number): string {
  if (timestamp !== undefined && Number.isFinite(timestamp)) return new Date(timestamp).toISOString();
  // No timestamp on the message: keep a stable, ordered value rather than "now",
  // which would change the row every render.
  return new Date(1_700_000_000_000 + fallbackIndex).toISOString();
}

function imagesOf(content: string | readonly { type: string; source?: unknown }[] | undefined): Array<{ data?: string; url?: string; media_type?: string }> {
  if (typeof content === "string" || content === undefined) return [];
  return content
    .filter((block): block is { type: "image"; source: { data?: string; url?: string; media_type?: string } } => block.type === "image")
    .map((block) => block.source);
}

/** One tool result's protocol block (shared with the event translator's projection). */
function toolResultBlock(message: Extract<AgentMessage, { role: "toolResult" }>): ConversationContentBlock {
  return projectContentBlocks(message)[0] ?? { type: "toolResult", toolCallId: message.toolCallId, isError: message.isError === true };
}

function messageItem(
  itemId: string,
  parentId: string | null,
  createdAt: string,
  message: AgentMessage,
): ConversationMessageItem | undefined {
  // `custom` messages carry a display flag: a hidden one is context, not transcript.
  if (message.role === "custom" && !message.display) return undefined;
  const item = projectMessageItem(itemId, parentId, createdAt, message);
  return item.content.length === 0 ? undefined : item;
}

type BranchEntry = { readonly entry: SessionEntry; readonly index: number };

function branchEntries(tree: readonly SessionTreeNode[] | undefined, leafId: string | null | undefined): BranchEntry[] {
  if (tree === undefined || tree.length === 0 || leafId == null) return [];
  const byId = new Map<string, SessionTreeNode>();
  const walk = (nodes: readonly SessionTreeNode[]): void => {
    for (const node of nodes) {
      byId.set(node.entry.id, node);
      walk(node.children);
    }
  };
  walk(tree);
  const ordered: BranchEntry[] = [];
  let cursor = byId.get(leafId);
  const seen = new Set<string>();
  while (cursor !== undefined && !seen.has(cursor.entry.id)) {
    seen.add(cursor.entry.id);
    ordered.push({ entry: cursor.entry, index: ordered.length });
    cursor = cursor.entry.parentId === null ? undefined : byId.get(cursor.entry.parentId);
  }
  return ordered.reverse();
}

/**
 * Content blocks of a partial (mid-stream) assistant message. The hook publishes
 * the message under construction, so `content` may be absent or a string (user
 * shape) before the first assistant delta arrives.
 */
function partialContent(message: Partial<AgentMessage>): readonly AssistantContentBlock[] {
  if (!("content" in message)) return [];
  const content = message.content;
  if (!Array.isArray(content)) return [];
  // The array's element union is the assistant block union once it is an array;
  // the compiler only loses that because `Partial<AgentMessage>` spans roles.
  return content as readonly AssistantContentBlock[];
}

function liveToolsFrom(message: Partial<AgentMessage>): LiveTool[] {
  const content = partialContent(message);
  const tools: LiveTool[] = [];
  for (const block of content) {
    if (block.type !== "toolCall") continue;
    tools.push({
      toolCallId: block.toolCallId,
      messageId: "live",
      turnId: "live",
      toolName: block.toolName,
      ...(block.input === undefined ? {} : { arguments: block.input as JsonValue }),
      status: "running",
    });
  }
  return tools;
}

function liveBlocksFrom(message: Partial<AgentMessage>): LiveBlock[] {
  const content = partialContent(message);
  const blocks: LiveBlock[] = [];
  for (const [index, block] of content.entries()) {
    if (block.type === "text") blocks.push({ blockId: `text-${index}`, blockType: "text", text: block.text });
    else if (block.type === "thinking") blocks.push({ blockId: `thinking-${index}`, blockType: "thinking", text: block.thinking });
  }
  return blocks;
}

/**
 * Project a session read into the transcript view model.
 *
 * `entryIds` is what makes persisted rows stable: React keys and row-height
 * memo entries are addressed by session entry id, so a re-read of the same
 * branch keeps every measurement.
 */
export function buildConversationState(input: TranscriptInput): ConversationState {
  const identity: ConversationIdentity = {
    sessionId: input.sessionId,
    runtimeEpoch: 1,
    transcriptRevision: input.entryIds.at(-1) ?? "",
  };
  const items: ConversationItem[] = [];
  const branch = branchEntries(input.tree, input.leafId);
  if (branch.length > 0) {
    items.push(...projectEntries(branch.map(({ entry }) => entry)));
  } else {
    let parentId: string | null = null;
    // A tool result whose call already produced an item is folded into that
    // item further down; creating a row for it here would render it twice.
    const seenCalls = new Set<string>();
    input.messages.forEach((message, index) => {
      if (message.role === "toolResult" && seenCalls.has(message.toolCallId)) return;
      const itemId = input.entryIds[index] ?? `${input.sessionId}-${index}`;
      const item = messageItem(itemId, parentId, isoFromTimestamp(message.timestamp, index), message);
      if (item === undefined) return;
      items.push(item);
      parentId = itemId;
      if (message.role === "assistant") {
        for (const block of message.content) {
          if (block.type === "toolCall") seenCalls.add(block.toolCallId);
        }
      }
    });
  }
  // Tool results are separate messages in Zeta; append them to their call's item
  // so the card can show the output it belongs to.
  const callOwner = new Map<string, ConversationMessageItem>();
  for (const item of items) {
    if (item.kind !== "message") continue;
    for (const block of item.content) {
      if (block.type === "toolCall") callOwner.set(block.toolCallId, item);
    }
  }
  const attached = new Set<string>();
  for (const message of input.messages) {
    if (message.role !== "toolResult") continue;
    const owner = callOwner.get(message.toolCallId);
    if (owner === undefined || attached.has(`${owner.itemId}:${message.toolCallId}`)) continue;
    attached.add(`${owner.itemId}:${message.toolCallId}`);
    (owner.content as ConversationContentBlock[]).push(toolResultBlock(message));
  }
  const liveMessage = input.streamingMessage ?? null;
  const liveMessages: Record<string, LiveMessage> = {};
  const liveTools: Record<string, LiveTool> = {};
  const liveOrder: string[] = [];
  if (liveMessage !== null) {
    liveMessages.live = {
      messageId: "live",
      turnId: "live",
      role: "assistant",
      createdAt: new Date().toISOString(),
      blocks: liveBlocksFrom(liveMessage),
      aborted: false,
    };
    liveOrder.push("live");
    for (const tool of liveToolsFrom(liveMessage)) liveTools[tool.toolCallId] = tool;
  }
  return {
    generation: 1,
    identity,
    items,
    liveMessages,
    liveTools,
    liveOrder,
    hasMoreBefore: false,
    hydrateStatus: "ready",
    pendingUsers: [],
    resyncRequired: false,
    lastTurnInterrupted: false,
    userDisplays: {},
    openTurnItems: {},
    ...(input.isCompacting === true ? { compacting: { action: "compact" } } : {}),
  };
}

/** Items plus the rows and follow keys the pane and its scroller need. */
export function buildConversationSnapshot(input: TranscriptInput): ConversationSnapshot {
  const state = buildConversationState(input);
  return {
    state,
    rows: buildTimeline(state),
    identityKey: `${state.identity?.sessionId ?? ""}:${state.identity?.transcriptRevision ?? ""}`,
    followKey: conversationFollowKey(state),
  };
}

/** Status of a live tool, kept in sync with the SSE stream by the hook. */
export function liveToolStatus(message: Partial<AgentMessage>, toolCallId: string): ToolStatus {
  const content = partialContent(message);
  const index = content.findIndex((block) => block.type === "toolCall" && block.toolCallId === toolCallId);
  return index === -1 ? "missing" : "running";
}

/** Images a user message carried, for the composer capsules on a sent bubble. */
export function userMessageImages(message: AgentMessage): Array<{ data?: string; url?: string; media_type?: string }> {
  return message.role === "user" ? imagesOf(message.content) : [];
}
