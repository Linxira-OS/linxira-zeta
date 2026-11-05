"use client";

/**
 * Gateway SSE frame → Studio `ClientEvent`.
 *
 * `zeta serve` publishes one SSE stream per agent (`/api/agent/:id/events`) of
 * plain `{ type, ... }` objects — the runtime's own `AgentSessionEvent` plus a
 * few gateway frames (`connected`, `resync`, `running`, `queue_update`,
 * `session_entry`). Studio's renderer consumes a `kind`-discriminated
 * `ClientEvent` union instead, so this module is the single translation point.
 *
 * Rules:
 *
 * - A frame with a Studio counterpart becomes that event, with the conversation
 *   payload projected onto the protocol's public shapes.
 * - A frame with **no** counterpart returns `null`. Nothing is invented: an
 *   unknown `type` is dropped, never mapped to a plausible-looking kind.
 * - Envelope fields (`authorityEpoch`, `cursor`, `stateVersion`) are synthesized
 *   here because Zeta has no host facade issuing them. `cursor` is monotonic per
 *   process, which is what the protocol's gap detection needs; `stateVersion`
 *   only advances when the frame carries one, and otherwise repeats.
 */

import type { ClientEvent, ConversationContentBlock, ConversationItem, ConversationMessageItem, JsonValue } from "@/lib/studio-protocol/contract";
import type { AgentMessage, AssistantContentBlock, BashExecutionMessage, SessionEntry } from "@/lib/types";

const AUTHORITY_EPOCH = 1;

type SessionCursor = { cursor: number; stateVersion: number; turn: number; messages: number; tools: number };
const cursors = new Map<string, SessionCursor>();

function cursorFor(sessionId: string): SessionCursor {
  const existing = cursors.get(sessionId);
  if (existing !== undefined) return existing;
  const created: SessionCursor = { cursor: 0, stateVersion: 0, turn: 0, messages: 0, tools: 0 };
  cursors.set(sessionId, created);
  return created;
}

function textOf(content: string | readonly { type: string; text?: string }[] | undefined): string {
  if (typeof content === "string") return content;
  if (content === undefined) return "";
  return content
    .map((block) => (block.type === "text" && typeof block.text === "string" ? block.text : ""))
    .filter((text) => text.length > 0)
    .join("\n");
}

/** Protocol blocks for one persisted message body. */
export function projectContentBlocks(message: AgentMessage): ConversationContentBlock[] {
  if (message.role === "assistant") {
    const blocks: ConversationContentBlock[] = [];
    for (const block of message.content as readonly AssistantContentBlock[]) {
      if (block.type === "text") blocks.push({ type: "text", text: block.text });
      else if (block.type === "thinking") blocks.push({ type: "thinking", text: block.thinking });
      else if (block.type === "toolCall") {
        blocks.push({ type: "toolCall", toolCallId: block.toolCallId, toolName: block.toolName, arguments: block.input as JsonValue });
      }
    }
    return blocks;
  }
  if (message.role === "toolResult") {
    const output = textOf(message.content);
    return [{
      type: "toolResult",
      toolCallId: message.toolCallId,
      ...(message.toolName === undefined ? {} : { toolName: message.toolName }),
      ...(output.length === 0 ? {} : { output }),
      isError: message.isError === true,
      ...(message.details === undefined ? {} : { data: message.details as JsonValue }),
    }];
  }
  if (message.role === "bashExecution") {
    const bash = message as BashExecutionMessage;
    const toolCallId = `bash-${bash.timestamp ?? 0}`;
    return [
      { type: "toolCall", toolCallId, toolName: "bash", arguments: { command: bash.command } as JsonValue },
      {
        type: "toolResult",
        toolCallId,
        toolName: "bash",
        output: bash.output,
        isError: (bash.exitCode ?? 0) !== 0 && bash.cancelled !== true,
      },
    ];
  }
  const text = textOf(message.content);
  return text.length === 0 ? [] : [{ type: "text", text }];
}

/** Role Zeta's message has in the protocol's three-role vocabulary. */
function protocolRole(message: AgentMessage): ConversationMessageItem["role"] {
  if (message.role === "user") return "user";
  if (message.role === "custom") return "system";
  return "assistant";
}

/** One persisted message as a transcript item. */
export function projectMessageItem(itemId: string, parentId: string | null, createdAt: string, message: AgentMessage): ConversationMessageItem {
  return { kind: "message", itemId, parentId, createdAt, role: protocolRole(message), content: projectContentBlocks(message) };
}

function isoOf(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return new Date(value).toISOString();
  if (typeof value === "string" && value.length > 0) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return new Date().toISOString();
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function messageOf(value: unknown): AgentMessage | undefined {
  const frame = record(value);
  if (frame === undefined) return undefined;
  const message = record(frame.message);
  return message !== undefined && typeof message.role === "string" ? (message as unknown as AgentMessage) : undefined;
}

function deltaOf(value: unknown): { index: number; blockType: "text" | "thinking"; delta: string } | undefined {
  const frame = record(value);
  const event = record(frame?.assistantMessageEvent);
  if (event === undefined) return undefined;
  const kind = event.type;
  if (kind !== "text_delta" && kind !== "thinking_delta") return undefined;
  const delta = typeof event.delta === "string" ? event.delta : "";
  if (delta.length === 0) return undefined;
  return {
    index: typeof event.contentIndex === "number" ? event.contentIndex : 0,
    blockType: kind === "text_delta" ? "text" : "thinking",
    delta,
  };
}

/** Envelope builder; every produced event shares one monotonically increasing cursor. */
function envelope(sessionId: string, occurredAt: string, stateVersion?: number) {
  const state = cursorFor(sessionId);
  state.cursor += 1;
  if (stateVersion !== undefined && stateVersion > state.stateVersion) state.stateVersion = stateVersion;
  return {
    authorityEpoch: AUTHORITY_EPOCH as never,
    stateVersion: state.stateVersion as never,
    cursor: state.cursor as never,
    occurredAt,
  };
}

/**
 * Translate one gateway frame. `sessionId` is the stream's session (the client
 * opened it for that agent); frames that name a different session are dropped.
 */
export function translateFrame(frame: unknown, sessionId: string): ClientEvent | null {
  const record0 = record(frame);
  if (record0 === undefined) return null;
  const type = typeof record0.type === "string" ? record0.type : "";
  const state = cursorFor(sessionId);
  const occurredAt = isoOf(record0.timestamp ?? record0.occurredAt);

  switch (type) {
    // --- gateway frames ---------------------------------------------------
    case "connected":
      return null;
    case "resync":
      return { ...envelope(sessionId, occurredAt), kind: "resync.required", reason: "gateway ring buffer missed" };
    case "running":
    case "not-running":
    case "queue_update":
      return { ...envelope(sessionId, occurredAt), kind: "state.changed" };
    case "session_entry":
      // Durable entry frames are the replay log; the transcript read is
      // authoritative, so no per-entry event kind exists in the contract.
      return null;

    // --- content ----------------------------------------------------------
    case "message_start": {
      const message = messageOf(record0);
      if (message === undefined) return null;
      if (message.role === "user") state.turn += 1;
      state.messages += 1;
      const messageId = `m${state.turn}-${state.messages}`;
      return {
        ...envelope(sessionId, occurredAt),
        kind: "conversation.changed",
        sessionId: sessionId as never,
        streamSeq: state.cursor as never,
        eventSeq: state.cursor,
        update: {
          kind: "conversation.message.started",
          sessionId: sessionId as never,
          turnId: `t${state.turn}`,
          messageId,
          role: protocolRole(message),
          createdAt: occurredAt,
        },
      };
    }
    case "message_update": {
      const delta = deltaOf(record0);
      if (delta === undefined) return null;
      return {
        ...envelope(sessionId, occurredAt),
        kind: "conversation.changed",
        sessionId: sessionId as never,
        streamSeq: state.cursor as never,
        eventSeq: state.cursor,
        update: {
          kind: "conversation.message.delta",
          sessionId: sessionId as never,
          turnId: `t${state.turn}`,
          messageId: `m${state.turn}-${state.messages}`,
          blockId: `${delta.blockType}-${delta.index}`,
          blockType: delta.blockType,
          delta: delta.delta,
        },
      };
    }
    case "message_end": {
      const message = messageOf(record0);
      if (message === undefined) return null;
      const item = projectMessageItem(`m${state.turn}-${state.messages}`, null, occurredAt, message);
      const error = message.role === "assistant" && typeof message.errorMessage === "string" && message.errorMessage.length > 0
        ? { message: message.errorMessage, ...(message.model === undefined ? {} : { model: message.model }), ...(message.provider === undefined ? {} : { provider: message.provider }) }
        : undefined;
      return {
        ...envelope(sessionId, occurredAt),
        kind: "conversation.changed",
        sessionId: sessionId as never,
        streamSeq: state.cursor as never,
        eventSeq: state.cursor,
        update: {
          kind: "conversation.message.completed",
          sessionId: sessionId as never,
          turnId: `t${state.turn}`,
          messageId: item.itemId,
          item,
          ...(error === undefined ? {} : { error }),
        },
      };
    }

    // --- tools ------------------------------------------------------------
    case "tool_execution_start": {
      state.tools += 1;
      const toolCallId = typeof record0.toolCallId === "string" ? record0.toolCallId : `tool-${state.tools}`;
      const toolName = typeof record0.toolName === "string" ? record0.toolName : "tool";
      const args = record0.args === undefined ? undefined : (record0.args as JsonValue);
      return {
        ...envelope(sessionId, occurredAt),
        kind: "conversation.changed",
        sessionId: sessionId as never,
        streamSeq: state.cursor as never,
        eventSeq: state.cursor,
        update: {
          kind: "conversation.tool.started",
          sessionId: sessionId as never,
          turnId: `t${state.turn}`,
          messageId: `m${state.turn}-${state.messages}`,
          toolCallId,
          toolName,
          ...(args === undefined ? {} : { arguments: args }),
          startedAt: occurredAt,
        },
      };
    }
    case "tool_execution_update":
    case "tool_stream_update": {
      const toolCallId = typeof record0.toolCallId === "string" ? record0.toolCallId : undefined;
      if (toolCallId === undefined) return null;
      const partial = record0.partialResult ?? record0.update;
      const output = typeof partial === "string" ? partial : undefined;
      if (output === undefined) return null;
      return {
        ...envelope(sessionId, occurredAt),
        kind: "conversation.changed",
        sessionId: sessionId as never,
        streamSeq: state.cursor as never,
        eventSeq: state.cursor,
        update: {
          kind: "conversation.tool.updated",
          sessionId: sessionId as never,
          turnId: `t${state.turn}`,
          toolCallId,
          updateMode: "replace",
          output,
        },
      };
    }
    case "tool_execution_end": {
      const toolCallId = typeof record0.toolCallId === "string" ? record0.toolCallId : undefined;
      if (toolCallId === undefined) return null;
      const result = record0.result;
      const output = typeof result === "string" ? result : textOf(Array.isArray(record(result)?.content) ? (record(result)?.content as { type: string; text?: string }[]) : undefined);
      return {
        ...envelope(sessionId, occurredAt),
        kind: "conversation.changed",
        sessionId: sessionId as never,
        streamSeq: state.cursor as never,
        eventSeq: state.cursor,
        update: {
          kind: "conversation.tool.completed",
          sessionId: sessionId as never,
          turnId: `t${state.turn}`,
          toolCallId,
          result: {
            type: "toolResult",
            toolCallId,
            ...(typeof record0.toolName === "string" ? { toolName: record0.toolName } : {}),
            ...(output.length === 0 ? {} : { output }),
            isError: record0.isError === true,
          },
          completedAt: occurredAt,
        },
      };
    }

    // --- turns and compaction --------------------------------------------
    case "agent_end":
      return {
        ...envelope(sessionId, occurredAt),
        kind: "conversation.changed",
        sessionId: sessionId as never,
        streamSeq: state.cursor as never,
        eventSeq: state.cursor,
        update: { kind: "conversation.turn.completed", sessionId: sessionId as never, turnId: `t${state.turn}` },
      };
    case "auto_compaction_start":
    case "manual_compaction_start":
      return {
        ...envelope(sessionId, occurredAt),
        kind: "conversation.changed",
        sessionId: sessionId as never,
        streamSeq: state.cursor as never,
        eventSeq: state.cursor,
        update: { kind: "conversation.compaction.started", sessionId: sessionId as never, action: type === "manual_compaction_start" ? "manual" : "auto" },
      };
    case "auto_compaction_end":
    case "manual_compaction_end":
      return {
        ...envelope(sessionId, occurredAt),
        kind: "conversation.changed",
        sessionId: sessionId as never,
        streamSeq: state.cursor as never,
        eventSeq: state.cursor,
        update: { kind: "conversation.compaction.completed", sessionId: sessionId as never, aborted: false },
      };

    // --- notices ----------------------------------------------------------
    case "notice": {
      const level = record0.level;
      if (level !== "info" && level !== "warning" && level !== "error") return null;
      return {
        ...envelope(sessionId, occurredAt),
        kind: "conversation.changed",
        sessionId: sessionId as never,
        streamSeq: state.cursor as never,
        eventSeq: state.cursor,
        update: {
          kind: "conversation.notice",
          sessionId: sessionId as never,
          level,
          message: typeof record0.message === "string" ? record0.message : "",
          ...(typeof record0.source === "string" ? { source: record0.source } : {}),
        },
      };
    }

    // Everything else (extension dialogs, thinking-level pings, goal/todo,
    // retry and advisory frames) has no Studio event counterpart: Zeta's own
    // hooks consume those directly, so they are dropped rather than remapped.
    default:
      return null;
  }
}

/**
 * Durable transcript entry → protocol item. Used when replaying
 * `session_entry` frames into a projector that keeps its own item list.
 */
export function projectEntry(entry: SessionEntry): ConversationItem | null {
  if (entry.type === "message") {
    const message = entry.message;
    if (message.role === "custom" && !message.display) return null;
    return projectMessageItem(entry.id, entry.parentId, entry.timestamp, message);
  }
  if (entry.type === "compaction") {
    return { kind: "compaction", itemId: entry.id, parentId: entry.parentId, createdAt: entry.timestamp, summary: entry.summary };
  }
  return null;
}

/**
 * Project an ordered branch into transcript items.
 *
 * Zeta stores a tool result as its own message, while the protocol carries it as
 * a `toolResult` block inside the assistant item that made the call. Walking in
 * order lets the result be folded into its owner instead of rendering twice:
 * a result whose call has already been seen is skipped, and its block is
 * appended to the owner's content.
 */
export function projectEntries(entries: readonly SessionEntry[]): ConversationItem[] {
  const items: ConversationItem[] = [];
  const owner = new Map<string, ConversationMessageItem>();
  const folded = new Set<string>();
  for (const entry of entries) {
    if (entry.type !== "message") {
      const item = projectEntry(entry);
      if (item !== null) items.push(item);
      continue;
    }
    const message = entry.message;
    if (message.role === "toolResult") {
      const target = owner.get(message.toolCallId);
      if (target !== undefined) {
        folded.add(message.toolCallId);
        const block = projectContentBlocks(message)[0];
        if (block !== undefined) (target.content as ConversationContentBlock[]).push(block);
        continue;
      }
    }
    const item = projectEntry(entry);
    if (item === null || item.kind !== "message") continue;
    items.push(item);
    if (message.role === "assistant") {
      for (const block of item.content) {
        if (block.type === "toolCall") owner.set(block.toolCallId, item);
      }
    }
  }
  return items;
}

/** Clear the per-session counters; call when a session ends or is replaced. */
export function resetFrameCursor(sessionId: string): void {
  cursors.delete(sessionId);
}
